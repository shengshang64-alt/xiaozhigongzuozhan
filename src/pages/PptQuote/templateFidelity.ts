import { strFromU8, strToU8, unzipSync, zipSync } from "fflate"
import { detectQuadrantSlots, fitsQuadrant, splitQuadrantText, type ShapeInfo } from "./deckQuadrant"
// P0-2 补完：把原生图示规划写成可注入 spTree 的形状 XML（模板通道也能出可编辑图示）
import type { NativeOp } from "./deckNativeFigures"
import { nativeFigureToXml } from "./deckNativeFigureXml"

// ---------------------------------------------------------------------------
// R182（r169 三切片计划·切片一）：公司模板母版/版式级保真引擎。
// 蓝本＝R181 评估 PoC-2（.loop/reports/2026-10-06-r181-ppt-template-fidelity-eval.md）：
// 克隆模板『版式样张页』→ 改写占位文本 → 重打包，母版/版式/主题/媒体原样携带
// （byte-identical），使导出 PPT 真正复用模板的 slideMaster/slideLayout/占位位置。
// 纯函数零 UI 依赖，只用项目既有 fflate，node 下单测；不新增任何第三方引擎。
// v1 边界（诚实降级，返回 { ok:false } 由调用方回退 pptxgenjs 现通道）：
//  - 样张页含 notes/图表/嵌入 OLE 等跨页共享部件关系时跳过该样张；
//  - 正文行需要 body 占位（type=body|subTitle|obj）或第二个文字形状承载；
//  - 原模板样张页不进产物（产物只含生成页），notesSlides 对旧页的引用被清理。
// R189（切片二·引擎扩展）：spec.notes 讲稿备注写入 notesSlide（对模板既有 notesSlide 顺延编号、
// 挂回对应生成页）；备注非空但模板无 notesMaster 时返回 ok:false，由调用方回退现通道，保证讲稿不静默丢失。
// ---------------------------------------------------------------------------

export type FidelitySlideSpec = {
  /** 标题文本（必填） */
  title: string
  /** 正文行；为空/省略时该页使用标题样张页 */
  lines?: string[]
  /** R189：演讲者备注；逐行成段写入 notesSlide，备注非空要求模板含 notesMaster */
  notes?: string
  /**
   * 2026-10-07 用户需求「图文并茂×模板」：本页配图（base64，去 data: 前缀）。
   * 注入为右侧半栏图片（正文加右内边距避让），模板母版/版式原样保留。
   */
  image?: { base64: string; ext: string }
  /**
   * 2026-11-05：本页应使用的**版式文件名**（如 `slideLayout3.xml`）。
   * 缺省时按「有无正文行」退回标题/正文样张页（旧行为，逐字不变）。
   */
  layoutFile?: string
  /**
   * 2026-11-17（方案 C·A 线）：本页是否按「两列卡片式目录」填充。
   * 置 true 且有 lines 时，按 skill 目录规范把 items 填进模板的「序号 / 项标题」形状
   * （1/3/5 左列、2/4/6 右列），而不是走通用「清空其余文字」路径——
   * 通用路径会把目录卡片的序号与项标题全部清空，导致目录变空卡片。
   */
  agendaCards?: boolean
  /**
   * 2026-11-17（方案 C·A 线）：内容页副标题（skill 规范：左对齐 + 色值 #4E5969）。
   * 仅在有明确副标题时传入；写入后与主标题安全区左对齐。缺省不写副标题（不猜测）。
   */
  subtitle?: string
  /**
   * 2026-11-17（方案 C·A 线）：目录项序号起始值（1 基），用于拆页时序号连续
   * （第一张 01–05、第二张 06–10）。缺省 1。
   */
  agendaStartNo?: number
  /**
   * P0-2 补完（2026-11-21）：本页结构化图示规划（planNativeFigure 的结果）。
   *
   * 为什么放在 spec 上、而不是在引擎里重新规划：标准通道与保真通道必须用**同一份**规划，
   * 否则「套模板」与「不套模板」会得到两个样子的架构图。导出侧规划一次、两条通道共用。
   * 缺省 = 该页无原生图示，行为与旧版逐字一致。
   */
  nativeOps?: NativeOp[]
}

export type FidelityTemplateSlide = {
  /** slide 部件序号（slideN.xml 的 N） */
  idx: number
  titlePh: boolean
  bodyPh: boolean
  /** 可承载正文的文字形状数（排除页脚/页码/日期占位与非文本形状） */
  textShapes: number
  /** 关系引用了不可复制的部件（notes/charts/embeddings 等）时不可用 */
  usable: boolean
  reject?: string
}

export type FidelityOutcome =
  | { ok: true; bytes: Uint8Array; titleSample: number; bodySample: number; slideCount: number; notesCount: number }
  | { ok: false; reason: string }

const SLIDE_CT = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml"
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
const SLIDE_RE = /^ppt\/slides\/slide(\d+)\.xml$/
const NOTES_MASTER_RE = /^ppt\/notesMasters\/notesMaster\d+\.xml$/
const NOTES_CT = "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"
// 样张页关系黑名单：这些部件与某一页一一绑定或存在级联关系，克隆共享会坏
const FORBID_REL_RE = /Target="[^"]*(notesSlides|charts|diagrams|embeddings|oleObject)[^"]*"/

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function slideIdx(name: string): number {
  return Number(SLIDE_RE.exec(name)?.[1] ?? NaN)
}

function spBlocks(xml: string): string[] {
  return xml.match(/<p:sp>[\s\S]*?<\/p:p>/g) || xml.match(/<p:sp>[\s\S]*?<\/p:sp>/g) || []
}

const TITLE_PH_RE = /<p:ph\b[^>]*type="(ctrTitle|title)"/
const BODY_PH_RE = /<p:ph\b[^>]*type="(body|subTitle|obj)"/
const SKIP_PH_RE = /<p:ph\b[^>]*type="(sldNum|ftr|dt)"/
// ECMA-376：`<p:ph>` 的 type 属性缺省即 body。从版式克隆正文占位符时常常只写
// `<p:ph idx="1"/>`（python-pptx 与 PowerPoint 继承版式占位符都是这一形态），
// 只认显式 type 会把最常见的内容页误判成「没有正文框」，故补认裸 ph。
const BARE_PH_RE = /<p:ph\b(?![^>]*\btype=)[^>]*\/?>/

/** 是否带正文占位符：显式 body/subTitle/obj，或 type 缺省（规范默认 body） */
function hasBodyPlaceholder(xml: string): boolean {
  return BODY_PH_RE.test(xml) || BARE_PH_RE.test(xml)
}

function classifySlide(name: string, xml: string, rels: string | null): FidelityTemplateSlide {
  const blocks = spBlocks(xml)
  const textish = blocks.filter((b) => /<p:txBody>/.test(b) && !SKIP_PH_RE.test(b))
  let reject: string | undefined
  if (!rels) reject = "missing rels"
  else if (!/slideLayouts\/slideLayout\d+\.xml/.test(rels)) reject = "no layout relation"
  else if (FORBID_REL_RE.test(rels)) reject = "forbidden relation part"
  return {
    idx: slideIdx(name),
    titlePh: TITLE_PH_RE.test(xml),
    bodyPh: hasBodyPlaceholder(xml),
    textShapes: textish.length,
    usable: reject === undefined,
    reject,
  }
}

type Ctx = {
  entries: Record<string, Uint8Array>
  slides: FidelityTemplateSlide[]
  /** idx -> slide xml 文本 */
  xmls: Map<number, string>
  /** idx -> slide rels 文本（缺省空串） */
  relss: Map<number, string>
  /** 2026-11-05：idx -> 该样张页绑定的版式文件名（如 slideLayout3.xml），供按版式选样张 */
  layouts: Map<number, string>
  pres: string
  presRels: string
  ct: string
}

function readCtx(entries: Record<string, Uint8Array>): { ctx?: Ctx; reason?: string } {
  const presU = entries["ppt/presentation.xml"]
  const presRelU = entries["ppt/_rels/presentation.xml.rels"]
  const ctU = entries["[Content_Types].xml"]
  if (!presU || !presRelU || !ctU) return { reason: "template is not a valid pptx package" }
  const names = Object.keys(entries).filter((n) => SLIDE_RE.test(n)).sort((a, b) => slideIdx(a) - slideIdx(b))
  const slides: FidelityTemplateSlide[] = []
  const xmls = new Map<number, string>()
  const relss = new Map<number, string>()
  // 2026-11-05：记录每个样张页绑定的版式，供「按 kind 分配版式」时挑对样张页
  const layouts = new Map<number, string>()
  for (const n of names) {
    const xml = strFromU8(entries[n])
    const relName = `ppt/slides/_rels/slide${slideIdx(n)}.xml.rels`
    const rels = entries[relName] ? strFromU8(entries[relName]) : null
    const info = classifySlide(n, xml, rels)
    slides.push(info)
    xmls.set(info.idx, xml)
    if (rels !== null) {
      relss.set(info.idx, rels)
      const lay = /Target="[^"]*?(slideLayout\d+\.xml)"/.exec(rels)?.[1]
      if (lay) layouts.set(info.idx, lay)
    }
  }
  if (!slides.length) return { reason: "no slides in template" }
  return {
    ctx: {
      entries,
      slides,
      xmls,
      relss,
      layouts,
      pres: strFromU8(presU),
      presRels: strFromU8(presRelU),
      ct: strFromU8(ctU),
    },
  }
}

/**
 * 按角色挑样张页的真源口径（R190 抽出）：先认占位符类型，再退到「有可填文字的形状」。
 * 渲染与事前探测共用本函数，保证『体检说能保真』与『导出真走保真』选同一张样张页。
 */
export function pickFidelitySamples(slides: FidelityTemplateSlide[]): { title: number | null; body: number | null } {
  const usable = slides.filter((s) => s.usable)
  const title = usable.find((s) => s.titlePh)?.idx ?? usable.find((s) => s.textShapes >= 1)?.idx ?? null
  const body = usable.find((s) => s.bodyPh)?.idx ?? usable.find((s) => s.textShapes >= 2)?.idx ?? null
  return { title, body }
}

function pickSample(ctx: Ctx, role: "title" | "body"): FidelityTemplateSlide | null {
  const picked = pickFidelitySamples(ctx.slides)[role]
  if (picked === null) return null
  return ctx.slides.find((s) => s.idx === picked) ?? null
}

/**
 * 按指定版式挑一张可用样张页（2026-11-05，v4 起支持「按内容形态择优」）。
 *
 * 用途：让封面/目录/章节/内页/封底各自复用**自己那个版式**的样张页，
 * 而不是整册都克隆同一张。找不到该版式的样张页时返回 null，调用方回退到默认样张。
 *
 * 2026-11-05 v4：同一版式下有 12 张结构不同的样例页（信息位 2~12 个不等）。
 * `prefer` 参数指定本页内容形态，用它挑最匹配的样例页：
 *   · "quadrant"：本页有 4 条并列要点 → 优先挑能被 detectQuadrantSlots 识别的四象限页
 *     （实测只有 slide12 合格；其余页塞进去会溢出重叠或全挤一个框）。
 *   · 未指定或挑不到 → 维持原行为（第一张有标题占位符的），保证不倒退。
 */
function pickSampleByLayout(
  ctx: Ctx,
  layoutFile: string,
  prefer?: "quadrant",
): FidelityTemplateSlide | null {
  const target = layoutFile.replace(/^.*?((?:slide)?layout\d+\.xml)$/, "$1")
  const cands = ctx.slides.filter((s) => s.usable && ctx.layouts.get(s.idx) === target)
  if (!cands.length) return null
  const titled = cands.filter((s) => s.titlePh)
  const pool = titled.length ? titled : cands

  if (prefer === "quadrant") {
    // 逐张试识别，取第一张能当四象限用的
    for (const s of pool) {
      const xml = ctx.xmls.get(s.idx)
      if (!xml) continue
      if (detectQuadrantSlots(shapeInfosFromXml(xml))) return s
    }
  }
  return pool[0]
}

/**
 * 从整页 XML 抽出形状几何清单（供 detectQuadrantSlots 使用）。
 * 与 injectSlideText 里的抽取口径保持一致（同名形状、同一套偏移/字号解析）。
 */
function shapeInfosFromXml(xml: string): ShapeInfo[] {
  const blocks = xml.match(/<p:sp>[\s\S]*?<\/p:sp>/g) || []
  return blocks.map((b, i) => {
    const off = /<a:off x="(-?\d+)" y="(-?\d+)"\/>/.exec(b)
    const ext = /<a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(b)
    const szm = /<a:rPr[^>]*\bsz="(\d+)"/.exec(b)
    const txt = [...b.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((x) => x[1]).join("")
    return {
      idx: i,
      x: off ? Number(off[1]) : 0,
      y: off ? Number(off[2]) : 0,
      cx: ext ? Number(ext[1]) : 0,
      cy: ext ? Number(ext[2]) : 0,
      fontSize: szm ? Number(szm[1]) / 100 : 0,
      text: txt,
    }
  })
}

// ---------------------------- 文本注入 -------------------------------------

/**
 * 取出从第一个 `<tag ...>` 开始的**完整元素**文本（正确处理自闭合与同名嵌套）。
 *
 * 2026-11-05 修（真实模板暴露）：原来这里用
 *   `firstMatch(/<a:rPr\b[\s\S]*?(?:\/>|<\/a:rPr>)/, run)`
 * 这类**非贪婪 + `/>` 或收尾**的写法。当 rPr 内部嵌套自闭合子元素时（公司官方模板
 * zoe-light-internal 的 rPr 含 `<a:ln w="12700"><a:noFill/></a:ln>`），
 * 惰性匹配会先撞上 `<a:noFill/>` 的 `/>`，于是截到
 *   `<a:rPr ...><a:ln w="12700"><a:noFill/>`
 * ——`ln` 与 `rPr` 都没闭合。把它拼回新段落 → 产出的 slide1.xml 全部**标签不匹配**，
 * 用 python-pptx / PowerPoint 打开直接报 "Opening and ending tag mismatch: ln ... and r"。
 * 症状是「导出成功但文件打不开」，属于最坏的一类失败（静默产出坏文件）。
 *
 * 现改为扫描配对：同级自闭合立即返回、同名嵌套按深度计数，保证取出的是完整元素。
 */
function balancedElement(s: string, tag: string, from = 0): { text: string; end: number } | null {
  // 只匹配「开标签」与「闭标签」，属性值里含 > 的情况在 OOXML 中不会出现（会被转义）
  const re = new RegExp(`<${tag}\\b[^>]*?(?:/)?>|</${tag}>`, "g")
  re.lastIndex = from
  let depth = 0
  let start = -1
  let m: RegExpExecArray | null
  while ((m = re.exec(s)) !== null) {
    const tok = m[0]
    const isClose = tok.startsWith("</")
    const isSelfClose = !isClose && tok.endsWith("/>")
    if (isClose) {
      depth -= 1
      if (depth === 0 && start >= 0) {
        return { text: s.slice(start, m.index + tok.length), end: m.index + tok.length }
      }
      if (depth < 0) return null
      continue
    }
    if (isSelfClose) {
      // 顶层自闭合即为完整元素；作为子元素时不改变深度
      if (depth === 0) return { text: tok, end: m.index + tok.length }
      continue
    }
    if (depth === 0) start = m.index
    depth += 1
  }
  return null
}

/** 从 txBody 里挖出可复用的样式骨架（bodyPr/lstStyle/首段 pPr/首 run rPr） */
function styleSkeleton(block: string): { txIndex: number; txLen: number; bodyPr: string; lstStyle: string; pPr: string; rPr: string } | null {
  const tx = /<p:txBody>[\s\S]*?<\/p:txBody>/.exec(block)
  if (!tx) return null
  const inner = tx[0].slice("<p:txBody>".length, -"</p:txBody>".length)
  // 这四者都可能是「带自闭合子元素的容器」（bodyPr 含 normAutofit、lstStyle 含 lvl1pPr、
  // pPr 含 spcBef/buFont、rPr 含 ln/fill），必须用配对扫描，不能用惰性正则（见 balancedElement 注释）。
  const bodyPr = balancedElement(inner, "a:bodyPr")?.text || '<a:bodyPr/>'
  const lstStyle = balancedElement(inner, "a:lstStyle")?.text ?? ""
  const firstPara = /<a:p\b[^>]*>[\s\S]*?<\/a:p>/.exec(inner)
  const pPr = firstPara ? (balancedElement(firstPara[0], "a:pPr")?.text ?? "") : ""
  const firstRun = firstPara ? /<a:r\b[^>]*>[\s\S]*?<\/a:r>/.exec(firstPara[0]) : null
  const rPr = firstRun ? (balancedElement(firstRun[0], "a:rPr")?.text ?? "") : ""
  return { txIndex: tx.index, txLen: tx[0].length, bodyPr, lstStyle, pPr, rPr }
}

/** 用给定文本行重建一个形状块的 txBody，保留 bodyPr/lstStyle 与首段 pPr/首 run rPr 样式模板 */
function rewriteShapeTxBody(block: string, texts: string[]): string | null {
  const sk = styleSkeleton(block)
  if (!sk) return null
  let paras = ""
  for (const t of texts) {
    paras += `<a:p>${sk.pPr}<a:r>${sk.rPr}<a:t>${xmlEscape(t)}</a:t></a:r></a:p>`
  }
  const newTx = `<p:txBody>${sk.bodyPr}${sk.lstStyle}${paras}</p:txBody>`
  return block.slice(0, sk.txIndex) + newTx + block.slice(sk.txIndex + sk.txLen)
}

/**
 * 清空一个形状块里的示例文字，但保留形状、样式与段落属性（2026-11-05）。
 *
 * 用于模板样例页：装饰卡片的形状要留着（版面结构靠它们），但卡片里的
 * 模板作者示例文案（「直播观看次数 7000W+」之类）必须抹掉，不能冒充本页内容。
 * 保留 bodyPr/lstStyle/pPr（含项目符号与间距），只是不再有 <a:r> 文字节点。
 */
function clearShapeText(block: string): string | null {
  const sk = styleSkeleton(block)
  if (!sk) return null
  const newTx = `<p:txBody>${sk.bodyPr}${sk.lstStyle}<a:p>${sk.pPr}</a:p></p:txBody>`
  return block.slice(0, sk.txIndex) + newTx + block.slice(sk.txIndex + sk.txLen)
}

/**
 * 在整页 XML 上按形状顺序做标题/正文注入。
 *
 * 2026-11-05 修（渲染实测暴露的严重缺陷）：
 * 原来只在「找得到 body 占位符或第二个文字形状」时替换正文，**其余文字形状原样保留**。
 * 而公司模板的「内页1」样张页没有 body 占位符（是一堆装饰卡片，16 个文字形状装的是
 * 模板作者的示例文案）——结果导出后正文区全是模板自带的「直播带货：新生代妈妈消费新风尚」
 * 「直播观看次数 7000W+」这类与医院毫无关系的内容，且多页完全相同，只有标题被换掉。
 * 这是"看起来套上了模板、实际交付了错误内容"，比不套模板更糟。
 *
 * 现在的口径：
 *   · 标题形状 = 标题占位符，其次第一个有文字的形状（不变）；
 *   · 正文形状 = body 占位符，其次除标题外第一个有文字的形状（不变）；
 *   · **其余所有「承载业务文案」的文字形状一律清空文字**（形状本身保留，装饰卡片/图标不受影响），
 *     避免模板示例文案冒充本页内容；
 *   · 页码/页脚/日期占位符（SKIP_PH_RE）不动。
 *
 * 返回 null 表示该样张无法承载指定文本（调用方回退）。
 */
function injectSlideText(xml: string, title: string, lines: string[]): string | null {
  const re = /<p:sp>[\s\S]*?<\/p:sp>/g
  const blocks: { start: number; end: number; text: string }[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) {
    blocks.push({ start: m.index, end: m.index + m[0].length, text: m[0] })
  }
  if (!blocks.length) return null
  const hasText = (b: string) => /<p:txBody>/.test(b) && !SKIP_PH_RE.test(b)
  let tIdx = blocks.findIndex((b) => TITLE_PH_RE.test(b.text))
  if (tIdx < 0) tIdx = blocks.findIndex((b) => hasText(b.text))

  // ---------------------------------------------------------------------
  // 2026-11-05 修（第二层，渲染实测暴露）：
  // 正文原来按「第一个有文字的非标题形状」挑，实测挑中了「矩形 5」——
  // 它是一块 **带 accent5 填充 + 整页宽** 的色块，而它上方还有一层全页渐变「矩形 44」，
  // 于是文字注入成功、却**被上层色块完全盖住**：渲染出来是"标题 + 空白大色板"。
  //
  // 现在按「可见性」挑正文承载形状，顺序：
  //   ① 真·正文占位符（type=body/subTitle/obj 或无 type 的裸 ph）
  //   ② 纯文本框（不带填充）：模板里的「文本框 N」就是这种，文字天然可见
  //   ③ 兜底：任意有文字的非标题形状
  // 「纯文本框」判定 = 形状有 txBody 且 spPr 里没有 solidFill/gradFill/pattFill/blipFill。
  // 带填充的大色块会被排除，避免"文字写进被盖住的色块"。
  // ---------------------------------------------------------------------
  const isFilledShape = (b: string) => /<p:spPr\b[\s\S]*?<\/p:spPr>/.test(b) && /<a:(solidFill|gradFill|pattFill|blipFill)\b/.test(/<p:spPr\b[\s\S]*?<\/p:spPr>/.exec(b)?.[0] ?? "")
  const isFramelessText = (b: string) => hasText(b) && !isFilledShape(b) && !/<p:ph\b[^>]*type="(sldNum|ftr|dt)"/.test(b)

  let bIdx = -1
  if (lines.length) {
    bIdx = blocks.findIndex((b, i) => i !== tIdx && hasBodyPlaceholder(b.text))
    if (bIdx < 0) bIdx = blocks.findIndex((b, i) => i !== tIdx && isFramelessText(b.text))
    if (bIdx < 0) bIdx = blocks.findIndex((b, i) => i !== tIdx && hasText(b.text))
    if (bIdx < 0) return null
  }
  if (tIdx < 0) return null
  const tRewrite = rewriteShapeTxBody(blocks[tIdx].text, [title])
  if (tRewrite === null) return null

  // ---------------------------------------------------------------------
  // 2026-11-05 v4（手工小样验证过的方案）：四象限填充。
  //
  // 前几轮把要点塞进格子全都失败，根因是没搞清模板格子的语义分层。
  // 实测公司模板 slide12 是唯一结构规整、且恰好适合 4 条并列要点的版式：
  //   胶囊标签 / 40pt 主标题 / 2×2 四象限（每格 14pt 小标题 + 12pt 说明）/ 底部 4 标签。
  // 我手工把 4 条医院要点注入这 8 个格子，渲染结果版面整洁、无溢出、无留白
  // （.scratch/render/png_proto/page03.png）。
  //
  // 触发条件严格（宁可普通也不做坏）：恰好 4 条要点、每条都能拆出非空小标题、
  // 且该样张页确实是四象限结构。任一不满足就走下面的「单正文框」老路。
  // ---------------------------------------------------------------------
  const writes = new Map<number, string>()
  let quadrantUsed = false
  if (fitsQuadrant(lines)) {
    const shapeInfos = blocks.map((b, i) => {
      const off = /<a:off x="(-?\d+)" y="(-?\d+)"\/>/.exec(b.text)
      const ext = /<a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(b.text)
      const szm = /<a:rPr[^>]*\bsz="(\d+)"/.exec(b.text)
      const txt = [...b.text.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((x) => x[1]).join("")
      return {
        idx: i,
        x: off ? Number(off[1]) : 0,
        y: off ? Number(off[2]) : 0,
        cx: ext ? Number(ext[1]) : 0,
        cy: ext ? Number(ext[2]) : 0,
        fontSize: szm ? Number(szm[1]) / 100 : 0,
        text: txt,
      }
    })
    const slots = detectQuadrantSlots(shapeInfos)
    if (slots) {
      const items = lines.map((l) => splitQuadrantText(l))
      const put = (idx: number, text: string) => {
        if (!text) return
        const r = rewriteShapeTxBody(blocks[idx].text, [text])
        if (r !== null) writes.set(idx, r)
      }
      // 主标题
      put(slots.headline, title)
      // 四象限：每格小标题 + 说明
      slots.cells.forEach(([tIdx2, bIdx2], ci) => {
        const it = items[ci]
        if (!it) return
        put(tIdx2, it.title)
        put(bIdx2, it.body)
      })
      // 底部标签：用各条要点的小标题（最贴近"一句话标签"语义）
      slots.footerTags.forEach((idx, i) => {
        const it = items[i]
        if (it) put(idx, it.title)
      })
      quadrantUsed = true
    }
  }

  let bRewrite = ""
  if (!quadrantUsed && bIdx >= 0) {
    const r = rewriteShapeTxBody(blocks[bIdx].text, lines)
    if (r === null) return null
    bRewrite = r
  }
  // 其余文字形状：清空文字（只留形状与样式），防模板示例文案冒充本页内容
  const cleared = new Map<number, string>()
  blocks.forEach((b, i) => {
    if (i === tIdx || i === bIdx || writes.has(i)) return
    if (!hasText(b.text)) return
    const empty = clearShapeText(b.text)
    if (empty !== null) cleared.set(i, empty)
  })
  let out = ""
  let last = 0
  for (let i = 0; i < blocks.length; i++) {
    out += xml.slice(last, blocks[i].start)
    out += i === tIdx ? tRewrite : (writes.get(i) ?? (i === bIdx ? bRewrite : (cleared.get(i) ?? blocks[i].text)))
    last = blocks[i].end
  }
  out += xml.slice(last)
  return out
}

// ---------------------------- 目录两列卡片填充 -------------------------------

/**
 * 目录页「两列卡片」精确填充器（2026-11-17，方案 C·A 线，对齐 GordenPPTSkill 规范）。
 *
 * 为什么必须单独实现：通用 injectSlideText 是「写标题 + 写正文 + 清空其余文字」口径，
 * 用在智业目录样张页上会把 6 个卡片的「序号 01/03/05」与「项标题」全部清空——
 * 目录变成 6 个空卡片，等于丢失目录信息（实测确认）。
 *
 * skill 规范（SKILL.md「目录页构建规则」）：
 *   · 标题固定「目录」；两列卡片；1/3/5 左列、2/4/6 右列；每项 = 两位序号 + 目录标题；
 *   · 1–6 项用 2 列 × 3 行；7–12 项用紧凑双列；超过 12 项必须拆页（此处超限则截断并上报）。
 *
 * 实现口径（不猜坐标，只按形状名与几何配对，模板换版式也不至于错位）：
 *   ① 标题占位符写「目录」；
 *   ② 找所有名为「序号」/含「序号」的形状，按几何排序（先列后行）编号；
 *   ③ 找所有名为「项标题」/含「项标题」的形状，按几何排序；
 *   ④ 第 k 个目录项 → 第 k 个序号形状写 `01`、第 k 个项标题形状写标题文本；
 *   ⑤ 序号与项标题数量不足时，仅填充可配对的项（不越界、不猜测），返回 filled 与实际 capacity 供上层自行拆页；
 *   ⑥ 剩余未配对的序号/项标题形状清空文字（防模板示例文案冒充内容），形状本身保留。
 *
 * @param xml 目录样张页 XML
 * @param items 目录项标题（按顺序）
 * @param startNo 序号起始值（1 基，拆页时保证连续）
 * @returns {{xml:string, filled:number, capacity:number} | null} null = 该样张不是卡片式目录
 */
function fillAgendaCards(xml: string, items: string[], startNo = 1): { xml: string; filled: number; capacity: number } | null {
  const re = /<p:sp>[\s\S]*?<\/p:sp>/g
  const blocks: { start: number; end: number; text: string }[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) blocks.push({ start: m.index, end: m.index + m[0].length, text: m[0] })
  if (!blocks.length) return null

  /** 从形状块取名字（<p:cNvPr name="...">） */
  const nameOf = (b: string) => /<p:cNvPr\b[^>]*\bname="([^"]*)"/.exec(b)?.[1] ?? ""
  /** 从形状块取几何（EMU），取不到按 0 处理 */
  const geomOf = (b: string) => {
    const off = /<a:off x="(-?\d+)" y="(-?\d+)"\/>/.exec(b)
    const ext = /<a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(b)
    return { x: off ? Number(off[1]) : 0, y: off ? Number(off[2]) : 0, cx: ext ? Number(ext[1]) : 0, cy: ext ? Number(ext[2]) : 0 }
  }

  // ① 标题占位符：写「目录」
  const titleIdx = blocks.findIndex((b) => TITLE_PH_RE.test(b.text))
  // ②③ 收集序号 / 项标题形状索引
  const seqIdxs: number[] = []
  const itemIdxs: number[] = []
  blocks.forEach((b, i) => {
    if (i === titleIdx) return
    const nm = nameOf(b.text)
    if (/序号/.test(nm)) seqIdxs.push(i)
    else if (/项标题/.test(nm)) itemIdxs.push(i)
  })
  // 必须同时有标题 + 至少一个序号 + 至少一个项标题，才认定为卡片式目录
  if (titleIdx < 0 || !seqIdxs.length || !itemIdxs.length) return null

  // 按几何排序：先按 y（行）再按 x（列），保证 1/3/5 左列、2/4/6 右列的自然阅读序
  const byRowThenCol = (idxs: number[]) =>
    [...idxs].sort((a, b) => {
      const ga = geomOf(blocks[a].text)
      const gb = geomOf(blocks[b].text)
      // 行容差：同一行的 y 差值小于该形状高度一半视为同行
      const rowTol = Math.max(ga.cy, gb.cy) / 2 || 1
      if (Math.abs(ga.y - gb.y) > rowTol) return ga.y - gb.y
      return ga.x - gb.x
    })
  const seqOrdered = byRowThenCol(seqIdxs)
  const itemOrdered = byRowThenCol(itemIdxs)

  const capacity = Math.min(seqOrdered.length, itemOrdered.length, items.length)
  const writes = new Map<number, string>()

  // ① 标题
  const tRewrite = rewriteShapeTxBody(blocks[titleIdx].text, ["目录"])
  if (tRewrite !== null) writes.set(titleIdx, tRewrite)

  // ④ 逐项填充：序号两位 + 项标题（序号从 startNo 起，拆页时保持连续）
  for (let k = 0; k < capacity; k++) {
    const seqNo = String(startNo + k).padStart(2, "0")
    const seqWrite = rewriteShapeTxBody(blocks[seqOrdered[k]].text, [seqNo])
    if (seqWrite !== null) writes.set(seqOrdered[k], seqWrite)
    const itemWrite = rewriteShapeTxBody(blocks[itemOrdered[k]].text, [items[k]])
    if (itemWrite !== null) writes.set(itemOrdered[k], itemWrite)
  }

  // ⑥ 未配对的序号/项标题：清空文字（保留形状与样式），防模板示例文案冒充内容
  for (const i of [...seqOrdered.slice(capacity), ...itemOrdered.slice(capacity)]) {
    if (writes.has(i)) continue
    const empty = clearShapeText(blocks[i].text)
    if (empty !== null) writes.set(i, empty)
  }

  // 重组 XML
  let out = ""
  let last = 0
  for (let i = 0; i < blocks.length; i++) {
    out += xml.slice(last, blocks[i].start)
    out += writes.get(i) ?? blocks[i].text
    last = blocks[i].end
  }
  out += xml.slice(last)
  return { xml: out, filled: capacity, capacity: Math.min(seqOrdered.length, itemOrdered.length) }
}

/** 标准 notesSlide 部件：body 占位 + 备注逐行成段，每行 XML 转义 */
function notesDoc(text: string): string {
  const paras = text
    .split(/\r?\n/)
    .map((line) => `<a:p><a:r><a:t>${xmlEscape(line)}</a:t></a:r></a:p>`)
    .join("")
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
    "<p:cSld><p:spTree>" +
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes Placeholder"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>' +
    '<p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr><p:spPr/>' +
    `<p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody></p:sp>` +
    "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>"
  )
}

/** 备注页 rels：rId1 指向对应生成页、rId2 指向模板 notesMaster */
function notesRelsXml(slideNo: number, notesMasterPart: string): string {
  const masterName = notesMasterPart.split("/").pop() ?? "notesMaster1.xml"
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    `<Relationship Id="rId1" Type="${REL_NS}/slide" Target="../slides/slide${slideNo}.xml"/>` +
    `<Relationship Id="rId2" Type="${REL_NS}/notesMaster" Target="../notesMasters/${masterName}"/>` +
    "</Relationships>"
  )
}

// ---------------------------- 重打包 ---------------------------------------

function repackage(
  ctx: Ctx,
  generated: { xml: string; rels: string; notes?: string }[],
  titleSample: number,
  bodySample: number,
  notesMasterPart: string | null,
  extras?: {
    media: Record<string, Uint8Array>
    ctDefaults: string
    /** 生成页序号 → 需注入 spTree 的 <p:pic> XML */
    slidePics: Record<number, string>
  },
): FidelityOutcome {
  const k = generated.length
  // 1) presentation rels：摘除旧 slide 关系，新增 K 条（rId 从现有最大值续排）；保留 <Relationships> 包裹标签
  const relTags = ctx.presRels.match(/<Relationship\b[^>]*\/>/g) || []
  let maxRid = 0
  for (const tag of relTags) {
    const idm = /\bId="rId(\d+)"/.exec(tag)
    if (idm) maxRid = Math.max(maxRid, Number(idm[1]))
  }
  const rids: number[] = []
  for (let i = 0; i < k; i++) rids.push(maxRid + 1 + i)
  let addRels = ""
  for (let i = 0; i < k; i++) {
    addRels += `<Relationship Id="rId${rids[i]}" Type="${REL_NS}/slide" Target="slides/slide${i + 1}.xml"/>`
  }
  // 只摘 slide 类型关系（/slide" 精确匹配，不误删 slideMaster/slideLayout），保留包裹标签
  let presRels = ctx.presRels.replace(/<Relationship\b[^>]*Type="[^"]*\/slide"[^>]*\/>/g, "")
  if (!presRels.includes("</Relationships>")) {
    return { ok: false, reason: "template presentation rels malformed" }
  }
  presRels = presRels.replace("</Relationships>", addRels + "</Relationships>")

  // 2) presentation.xml：整体重建 sldIdLst（兼容自闭空标签）
  const idList = rids.map((r, i) => `<p:sldId id="${256 + i}" r:id="rId${r}"/>`).join("")
  let pres = ctx.pres
  if (/<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/.test(pres)) {
    pres = pres.replace(/<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/, `<p:sldIdLst>${idList}</p:sldIdLst>`)
  } else if (pres.includes("<p:sldIdLst/>")) {
    pres = pres.replace("<p:sldIdLst/>", `<p:sldIdLst>${idList}</p:sldIdLst>`)
  } else {
    return { ok: false, reason: "template presentation.xml missing sldIdLst" }
  }

  // 3) [Content_Types].xml：摘除旧 slide Override，加入 K 条
  let ct = ctx.ct.replace(/<Override PartName="\/ppt\/slides\/slide\d+\.xml"[^>]*\/>/g, "")
  let addCt = ""
  for (let i = 0; i < k; i++) {
    addCt += `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${SLIDE_CT}"/>`
  }
  if (!ct.includes("</Types>")) return { ok: false, reason: "template [Content_Types].xml malformed" }
  ct = ct.replace("</Types>", addCt + "</Types>")

  // 3.5) R189 讲稿备注：对模板既有 notesSlide 顺延编号避免覆盖孤部件，新增部件逐个补 Override
  let notesSeq = 0
  for (const name of Object.keys(ctx.entries)) {
    const nm = /^ppt\/notesSlides\/notesSlide(\d+)\.xml$/.exec(name)
    if (nm) notesSeq = Math.max(notesSeq, Number(nm[1]))
  }
  const notesParts: Record<string, string> = {}
  const notesRelParts: Record<string, string> = {}
  let addNotesCt = ""
  let notesCount = 0
  generated.forEach((g, i) => {
    const text = (g.notes ?? "").trim()
    if (!text) return
    notesSeq += 1
    notesCount += 1
    const part = `notesSlide${notesSeq}`
    notesParts[`ppt/notesSlides/${part}.xml`] = notesDoc(text)
    notesRelParts[`ppt/notesSlides/_rels/${part}.xml.rels`] = notesRelsXml(i + 1, notesMasterPart ?? "")
    addNotesCt += `<Override PartName="/ppt/notesSlides/${part}.xml" ContentType="${NOTES_CT}"/>`
  })
  if (addNotesCt) ct = ct.replace("</Types>", addNotesCt + "</Types>")
  // 2026-10-07 图文并茂：补媒体扩展名 Default（缺失时）
  if (extras?.ctDefaults) ct = ct.replace("</Types>", extras.ctDefaults + "</Types>")

  // 4) 复制其余部件；清理 notesSlides rels 中指向已删除旧页的关系
  const out: Record<string, Uint8Array> = {}
  out["[Content_Types].xml"] = strToU8(ct)
  for (const name of Object.keys(ctx.entries)) {
    if (name === "[Content_Types].xml" || name === "ppt/presentation.xml" || name === "ppt/_rels/presentation.xml.rels") continue
    if (SLIDE_RE.test(name) || name.startsWith("ppt/slides/_rels/")) continue
    if (name.startsWith("ppt/notesSlides/_rels/")) {
      const cleaned = strFromU8(ctx.entries[name]).replace(
        /<Relationship\b[^>]*Target="[^"]*slides\/slide\d+\.xml"[^>]*\/>/g,
        "",
      )
      out[name] = strToU8(cleaned)
      continue
    }
    out[name] = ctx.entries[name]
  }
  out["ppt/presentation.xml"] = strToU8(pres)
  out["ppt/_rels/presentation.xml.rels"] = strToU8(presRels)
  for (let i = 0; i < k; i++) {
    out[`ppt/slides/slide${i + 1}.xml`] = strToU8(generated[i].xml)
    out[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = strToU8(generated[i].rels)
  }
  for (const name of Object.keys(notesParts)) out[name] = strToU8(notesParts[name])
  for (const name of Object.keys(notesRelParts)) out[name] = strToU8(notesRelParts[name])
  // 2026-10-07 图文并茂：新增配图媒体部件与逐页 <p:pic> 注入
  for (const [name, bytes] of Object.entries(extras?.media ?? {})) out[name] = bytes
  const slidePics = extras?.slidePics ?? {}
  for (const [i, pic] of Object.entries(slidePics)) {
    const slideName = `ppt/slides/slide${Number(i) + 1}.xml`
    const xml = strFromU8(out[slideName])
    const close = xml.lastIndexOf("</p:spTree>")
    if (close >= 0) out[slideName] = strToU8(xml.slice(0, close) + pic + xml.slice(close))
  }

  try {
    return { ok: true, bytes: zipSync(out, { level: 6 }), titleSample, bodySample, slideCount: k, notesCount }
  } catch (e) {
    return { ok: false, reason: `zip pack failed: ${e instanceof Error ? e.message : String(e)}` }
  }
}

// ---------------------------- 对外 API -------------------------------------

/** 模板体检（详细版，R190 切片三）：附 notesMaster 有无与不可读归因，供事前探测展示 */
export function inspectFidelityTemplateDetailed(
  template: Uint8Array,
): { slides: FidelityTemplateSlide[]; hasNotesMaster: boolean; failure: string | null } {
  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(template)
  } catch {
    return { slides: [], hasNotesMaster: false, failure: "template is not a valid zip package" }
  }
  const { ctx, reason } = readCtx(entries)
  if (!ctx) return { slides: [], hasNotesMaster: false, failure: reason ?? "template unreadable" }
  return {
    slides: ctx.slides,
    hasNotesMaster: Object.keys(ctx.entries).some((n) => NOTES_MASTER_RE.test(n)),
    failure: null,
  }
}

/** 模板体检：逐样张页可保真性目录（供切片三样张选择交互与失败归因展示） */
export function inspectFidelityTemplate(template: Uint8Array): { slides: FidelityTemplateSlide[] } | null {
  const r = inspectFidelityTemplateDetailed(template)
  return r.failure === null ? { slides: r.slides } : null
}

/**
 * 以公司模板为底，按 specs 生成保真 .pptx 字节。
 * 母版/版式/主题/媒体原样保留；产物只含生成页（原样张页不进产物）。
 * 任何不满足前提的情形返回 { ok:false, reason }，调用方按契约回退现通道。
 */
export function buildFidelityDeck(template: Uint8Array, specs: FidelitySlideSpec[]): FidelityOutcome {
  if (!specs.length) return { ok: false, reason: "no slides to generate" }
  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(template)
  } catch {
    return { ok: false, reason: "template is not a valid zip package" }
  }
  const r = readCtx(entries)
  if (!r.ctx) return { ok: false, reason: r.reason ?? "template unreadable" }
  const ctx = r.ctx
  // R189：讲稿备注不得静默丢失——任一页有备注时模板必须含 notesMaster，否则 ok:false 回退现通道
  const needNotes = specs.some((s) => (s.notes ?? "").trim() !== "")
  const notesMasterPart = needNotes
    ? Object.keys(ctx.entries).filter((n) => NOTES_MASTER_RE.test(n)).sort()[0] ?? null
    : null
  if (needNotes && !notesMasterPart) return { ok: false, reason: "template has no notesMaster for speaker notes" }
  const titleSample = pickSample(ctx, "title")
  if (!titleSample) return { ok: false, reason: "no usable title sample slide in template" }
  const anyLines = specs.some((s) => (s.lines ?? []).some((t) => t.trim() !== ""))
  const bodySampleOpt = anyLines ? pickSample(ctx, "body") : null
  if (anyLines && !bodySampleOpt) return { ok: false, reason: "no usable body sample slide in template" }
  const bodySample = bodySampleOpt ?? titleSample

  const generated: { xml: string; rels: string; notes?: string }[] = []
  // 2026-10-07 图文并茂：带图页的媒体部件/关系/图片元素在此收集，repackage 统一落包
  const mediaParts: Record<string, Uint8Array> = {}
  const ctDefaults: string[] = []
  const slidePics: Record<number, string> = {}
  let mediaSeq = 0
  for (const name of Object.keys(entries)) {
    const nm = /^ppt\/media\/image(\d+)\./.exec(name)
    if (nm) mediaSeq = Math.max(mediaSeq, Number(nm[1]))
  }
  const CT_EXT: Record<string, string> = { png: "image/png", jpeg: "image/jpeg", jpg: "image/jpeg", gif: "image/gif" }

  for (const spec of specs) {
    const lines = (spec.lines ?? []).filter((t) => t.trim() !== "")
    let useImage = !!spec.image && !!spec.image.base64
    let ext = "png"
    if (useImage) {
      const bytes = bytesFromBase64(spec.image!.base64)
      if (!bytes.length) useImage = false
      else ext = spec.image!.ext === "jpeg" ? "jpeg" : spec.image!.ext === "gif" ? "gif" : "png"
    }
    // 2026-11-05：优先用它专属版式的样张页，让封面/目录/章节/内页/封底各自套自己的版式；
    // 该版式没有可用样张页时退回「有无正文行」的默认样张（旧行为）。
    const byLayout = spec.layoutFile ? pickSampleByLayout(ctx, spec.layoutFile, fitsQuadrant(lines) ? "quadrant" : undefined) : null
    const sample = byLayout ?? (lines.length || (useImage && bodySample) ? bodySample : titleSample)
    const src = ctx.xmls.get(sample.idx) ?? ""

    // -------------------------------------------------------------------
    // 2026-11-17（方案 C·A 线）：目录页走「两列卡片精确填充」通道。
    // 为什么不走 injectSlideText：通用口径会把目录卡片的序号/项标题当「其余文字」
    // 全部清空 → 目录变 6 个空卡片（实测确认）。卡片式目录必须按形状名配对填充。
    // 填充失败（该样张不是卡片式目录）时回退通用通道，保证不倒退。
    // -------------------------------------------------------------------
    let xml: string
    if (spec.agendaCards && lines.length) {
      const filled = fillAgendaCards(src, lines, spec.agendaStartNo ?? 1)
      if (filled) {
        xml = filled.xml
      } else {
        const inj = injectSlideText(src, spec.title, lines)
        if (inj === null) return { ok: false, reason: `sample slide ${sample.idx} cannot host agenda text` }
        xml = inj
      }
    } else {
      // 带图页：正文限 3 行避让右侧图（正文加右内边距，不与图重叠）
      const effLines = useImage ? lines.slice(0, 3) : lines
      const inj = injectSlideText(src, spec.title, effLines)
      if (inj === null) return { ok: false, reason: `sample slide ${sample.idx} cannot host title/body text` }
      xml = inj
      // 2026-11-17（方案 C·A 线）：内容页副标题 —— skill 规范：左对齐 + 色值 #4E5969
      if (spec.subtitle && spec.subtitle.trim()) {
        xml = appendSubtitleShape(xml, spec.subtitle.trim(), ctx.pres)
      }
    }
    let rels = ctx.relss.get(sample.idx) ?? ""
    if (useImage) {
      mediaSeq += 1
      const mediaName = `image${mediaSeq}.${ext}`
      mediaParts[`ppt/media/${mediaName}`] = bytesFromBase64(spec.image!.base64)
      if (!ctDefaults.some((x) => x.includes(`Extension="${ext}"`))) {
        ctDefaults.push(`<Default Extension="${ext}" ContentType="${CT_EXT[ext] ?? "image/" + ext}"/>`)
      }
      let maxR = 0
      for (const t of rels.match(/Id="rId(\d+)"/g) || []) {
        const nm = /rId(\d+)/.exec(t)
        if (nm) maxR = Math.max(maxR, Number(nm[1]))
      }
      const rid = `rId${maxR + 1}`
      rels = rels.replace(
        "</Relationships>",
        `<Relationship Id="${rid}" Type="${REL_NS}/image" Target="../media/${mediaName}"/></Relationships>`,
      )
      // 版面：右半栏放图；从 presentation.xml 读版心尺寸（缺省 16:9）
      const szm = /<p:sldSz cx="(\d+)" cy="(\d+)"/.exec(ctx.pres)
      const CW = Number(szm?.[1]) || 12192000
      const CH = Number(szm?.[2]) || 6858000
      const px = Math.round(CW * 0.54)
      const pw = Math.round(CW * 0.4)
      const py = Math.round(CH * 0.24)
      const ph = Math.round(CH * 0.64)
      const picId = 990
      slidePics[specs.indexOf(spec)] =
        `<p:pic><p:nvPicPr><p:cNvPr id="${picId}" name="配图"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
        `<p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
        `<p:spPr><a:xfrm><a:off x="${px}" y="${py}"/><a:ext cx="${pw}" cy="${ph}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
      // 正文形状加右内边距避让图片（EMU）
      xml = withBodyRightInset(xml, Math.round(pw * 0.92))
    }
    // P0-2 补完：结构化图示 → 可编辑形状，注入同一 spTree。
    //
    // 为什么要单独一段而不是复用配图通道：配图是位图（<p:pic>），客户改不了里面的模块名；
    // 这里写的是真形状（<p:sp>/<p:cxnSp>/表格），在 PowerPoint/WPS 里可以直接改字、挪盒子。
    // 几何：规划按 13.333×7.5 英寸版心产出，这里按模板实际版心宽高比整体缩放并右移留边，
    // 避免在 4:3 或窄版心模板上溢出到页面外。
    if (spec.nativeOps?.length) {
      const szm2 = /<p:sldSz cx="(\d+)" cy="(\d+)"/.exec(ctx.pres)
      const CW2 = Number(szm2?.[1]) || 12192000
      const CH2 = Number(szm2?.[2]) || 6858000
      const IN2EMU = 914400
      // 规划坐标系：宽 12.03 英寸、版心起始 y=1.45（见 NATIVE_AREA），按可用区等比缩放
      const scale = Math.min((CW2 * 0.94) / (12.03 * IN2EMU), (CH2 * 0.72) / (5.45 * IN2EMU))
      const dx = Math.round((CW2 - 12.03 * IN2EMU * scale) / 2)
      const topAligned = spec.nativeOps.map((op) => {
        if (op.op === "table") return { ...op, x: op.x * scale + dx / IN2EMU, y: op.y * scale, w: op.w * scale }
        return {
          ...op,
          x: op.x * scale + dx / IN2EMU,
          y: op.y * scale,
          w: op.w * scale,
          h: op.h * scale,
        }
      })
      const { xml: figXml, count } = nativeFigureToXml(topAligned, 1200 + specs.indexOf(spec) * 400)
      if (count > 0 && figXml) {
        const close = xml.lastIndexOf("</p:spTree>")
        if (close >= 0) xml = xml.slice(0, close) + figXml + xml.slice(close)
      }
    }
    generated.push({ xml, rels, notes: spec.notes })
  }
  const extras = {
    media: mediaParts,
    ctDefaults: ctDefaults.join(""),
    slidePics,
  }
  return repackage(ctx, generated, titleSample.idx, bodySample.idx, notesMasterPart, extras)
}

/** base64（可带 data: 前缀）→ 字节；非法输入返回空 */
function bytesFromBase64(b64: string): Uint8Array {
  const clean = String(b64 ?? "").replace(/^data:[^;]*;base64,/, "").trim()
  if (!clean) return new Uint8Array()
  try {
    const bin = atob(clean)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return new Uint8Array()
  }
}

/**
 * 追加内容页副标题形状（2026-11-17，方案 C·A 线，对齐 GordenPPTSkill 规范）。
 *
 * skill 规范：副标题「左对齐 + 色值 #4E5969」，位于主标题下方的副标题带。
 * 实现口径：
 *   · 从 presentation.xml 读版心尺寸（与幻灯片同宽），按主标题占位符几何定位：
 *     x/宽度 = 标题占位符的 x 与宽度（即「标题安全区」），y = 标题底边 + 少量间距；
 *   · 字号 14pt、颜色 #4E5969、左对齐，不加描边；
 *   · 插入为独立 <p:sp>（不占用母版已有形状，清理后模板无残留）。
 * 失败（找不到标题占位符几何）时原样返回，不写副标题（不猜测位置）。
 *
 * @param xml 页面 XML（已注入标题/正文）
 * @param text 副标题文本
 * @param pres presentation.xml 文本（取版心尺寸）
 * @returns 追加副标题后的 XML
 */
function appendSubtitleShape(xml: string, text: string, pres: string): string {
  // 取标题占位符几何作为「标题安全区」；样张页标题无 xfrm 时按版心比例推导安全区
  // （内页1 样张的标题几何继承自版式，样张 XML 里没有 <a:off>，因此必须允许推导）。
  const spRe = /<p:sp>[\s\S]*?<\/p:sp>/g
  let titleBlock: string | null = null
  let m: RegExpExecArray | null
  while ((m = spRe.exec(xml)) !== null) {
    if (TITLE_PH_RE.test(m[0])) {
      titleBlock = m[0]
      break
    }
  }
  if (!titleBlock) return xml

  const szm = /<p:sldSz cx="(\d+)" cy="(\d+)"/.exec(pres)
  const CW = Number(szm?.[1]) || 12192000
  const CH = Number(szm?.[2]) || 6858000

  const off = /<a:off x="(-?\d+)" y="(-?\d+)"\/>/.exec(titleBlock)
  const ext = /<a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(titleBlock)
  // 标题安全区：有显式几何就用它；没有则按智业内页惯例推导（左边距 5%、宽 90%）
  const titleX = off ? Number(off[1]) : Math.round(CW * 0.05)
  const titleY = off ? Number(off[2]) : Math.round(CH * 0.03)
  const titleCx = ext ? Number(ext[1]) : Math.round(CW * 0.9)
  const titleCy = ext ? Number(ext[2]) : Math.round(CH * 0.1)

  // 副标题几何：与标题同 x/同宽（左对齐到标题安全区），紧贴标题下方
  const gap = Math.round(titleCy * 0.12)
  const subY = titleY + titleCy + gap
  const subCy = Math.max(Math.round(titleCy * 0.62), Math.round(CH * 0.045))
  // 越界保护：副标题底部不进入业务内容区（顶部 22% 之后，与 skill QA 口径一致）
  if (subY + subCy > Math.round(CH * 0.22)) return xml

  const shapeId = 850
  const sp =
    `<p:sp><p:nvSpPr><p:cNvPr id="${shapeId}" name="副标题"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${titleX}" y="${subY}"/><a:ext cx="${titleCx}" cy="${subCy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>` +
    `<p:txBody><a:bodyPr wrap="square" lIns="0" rIns="0"/><a:lstStyle/>` +
    // 字号 14pt=1400、颜色 #4E5969（skill 规范）、左对齐
    `<a:p><a:pPr algn="l"/><a:r><a:rPr lang="zh-CN" sz="1400" b="0"><a:solidFill><a:srgbClr val="4E5969"/></a:solidFill></a:rPr>` +
    `<a:t>${xmlEscape(text)}</a:t></a:r></a:p></p:txBody></p:sp>`
  const close = xml.lastIndexOf("</p:spTree>")
  if (close < 0) return xml
  return xml.slice(0, close) + sp + xml.slice(close)
}

/** 给正文形状的 bodyPr 补右内边距（EMU），把要点文字从右侧图片区推开 */
function withBodyRightInset(xml: string, insetEmu: number): string {
  const spRe = /<p:sp>[\s\S]*?<\/p:sp>/g
  const blocks: { start: number; end: number; text: string }[] = []
  let m: RegExpExecArray | null
  while ((m = spRe.exec(xml)) !== null) blocks.push({ start: m.index, end: m.index + m[0].length, text: m[0] })
  // 第一个形状为标题占位，其后的第一个带 txBody 形状为正文
  let bodyIdx = -1
  for (let i = 1; i < blocks.length; i++) {
    if (/<p:txBody>/.test(blocks[i].text)) { bodyIdx = i; break }
  }
  if (bodyIdx < 0) return xml
  const block = blocks[bodyIdx].text
  let patched = block
  if (/<a:bodyPr[^>]*\/>/.test(block)) {
    patched = block.replace(/<a:bodyPr([^>]*?)\/>/, `<a:bodyPr$1 rIns="${insetEmu}"/>`)
  } else if (/<a:bodyPr[^>]*>/.test(block)) {
    patched = block.replace(/<a:bodyPr([^>]*?)>/, `<a:bodyPr$1 rIns="${insetEmu}">`)
  }
  if (patched === block) return xml
  return xml.slice(0, blocks[bodyIdx].start) + patched + xml.slice(blocks[bodyIdx].end)
}
