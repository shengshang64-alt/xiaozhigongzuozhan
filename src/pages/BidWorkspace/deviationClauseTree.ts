/**
 * 技术偏离表：按招标技术部分编号树抽取条款，并默认走「前导语 + 原文」响应（纯本地、零模型）。
 *
 * 条款只从「采购内容及要求 / 采购需求」中的「技术和服务要求」（或同等技术章节）抽取，
 * 按招标原有编号层级成行（2 / 2.1 / 2.1.1），上级标题带进招标要求列，保留原文。
 * 不按分号或句号拆碎一条编号要求，也不回退解析报告碎片。
 */
import {
  deviationResponseText,
  type ClauseGranularity,
  type DeviationRow,
  type RequirementClause,
  type ResponseLevel,
} from "./bidTypes"
import { locateTenderSection, DEVIATION_MIN_SECTION_CHARS } from "./techParamResponse"

export const DEFAULT_DEVIATION_PREAMBLE = "完全响应招标文件内容，具体如下："

export const DEVIATION_VERBATIM_NODE = "原文响应"

export type DeviationGenMode = "grounded" | "verbatim" | "evidence"

/**
 * R301：新增并默认 `grounded`（正文摘录）。
 *
 * 三种口径的实际差别只在「响应内容那一列写什么」：
 *  · grounded —— 写**投标正文里的逐字原文**（本地检索，零费用），找不到就判部分响应+待核对。
 *                这是 R52 定下的唯一合规口径，也是评标专家真正要看的东西。
 *  · verbatim —— 写「前导语 + 招标要求原文」。审核合规但**不构成应答**（等于把招标文件抄一遍），
 *                仅保留给「正文还没写、只需一张形式表」的场景。
 *  · evidence —— 调模型对照正文逐条判定，最贵也最细，适合定稿前深核。
 */
export const DEVIATION_GEN_MODE_LABEL: Record<DeviationGenMode, string> = {
  grounded: "摘录正文原文",
  verbatim: "完全响应（不摘正文）",
  evidence: "AI 逐条深核",
}

export const DEVIATION_GEN_MODE_HINT: Record<DeviationGenMode, string> = {
  grounded: "默认：每条响应 = 投标正文里对应段落的逐字原文；正文没写到的判「部分响应」并标待核对，不调用模型。",
  verbatim: "响应 = 下方前导语 + 该条招标要求原文，全部判完全响应。不调用模型，但响应列内容来自招标文件而非你的投标文件。",
  evidence: "用模型对照已写正文逐条判定并摘原文，最细但最贵，需先有正文。",
}

/** 存量兼容：老表没有 gen_mode（旧默认即 verbatim 行为）时按 verbatim 对待 */
export function normalizeDeviationGenMode(raw: unknown): DeviationGenMode {
  if (raw === "grounded" || raw === "evidence" || raw === "verbatim") return raw
  return "grounded"
}

export const DEVIATION_GRANULARITY_HINT: Record<ClauseGranularity, string> = {
  system: "按招标技术部分一级编号（如「2 项目维保范围」）整段成行，含子条原文，不按分号或句号拆碎",
  l2: "按二级编号（如「2.1 软件功能完善性维护」）整段成行，含子条原文，不按分号或句号拆碎",
  l3: "按最细编号条款成行（如 2.1.1、2.1.2 各一行），上级标题带入招标要求列，不按分号或句号拆碎",
}

/** 优先定位的技术章节标题（先章后节） */
const TECH_CHAPTER_HINTS = [
  "采购内容及要求",
  "采购需求",
  "技术和服务要求",
  "技术规格",
  "技术要求",
  "技术规范",
  "技术参数",
] as const

/** 章内再收窄到技术和服务要求（或同等标题） */
const TECH_SUBSECTION_HINTS = [
  "技术和服务要求",
  "技术规格",
  "技术要求",
  "技术参数及要求",
  "技术参数",
] as const

const REJECT_HEADING_RE = /评分办法|评标办法|评分标准|商务条款|合同条款|投标人须知|资格要求|投标文件格式|符合性审查/

/** 裸数字后紧跟数量单位时不是条款号（「3 年质保」），「2 项目维保范围」要保留，故不用「项」作单位 */
const QUANTITY_REST_RE = /^(年|个月|个|套|台|人|次|天|小时|日|周|名)(\s|$|质保|免费)/

export type TechReqSection = {
  heading: string
  body: string
  label: string
  how: "custom" | "heading" | "none"
}

function isRejectedHeading(heading: string): boolean {
  return REJECT_HEADING_RE.test((heading ?? "").trim())
}

/**
 * 章/节标题层级：只认「第X章/节」与「一、二、」这类分节标题。
 * 2 / 2.1 / 2.1.1 是技术和服务要求里的条款编号，不能当章节边界，
 * 否则 locate 到「二、技术和服务要求」时会被下一条「2 项目维保范围」立刻截断。
 */
function sectionHeadingLevel(line: string): number {
  const t = (line ?? "").trim()
  if (!t || t.length > 60) return 0
  if (/^第\s*[0-9一二三四五六七八九十百]+\s*[章篇部分]/.test(t)) return 1
  if (/^第\s*[0-9一二三四五六七八九十百]+\s*节/.test(t)) return 3
  if (/^[一二三四五六七八九十]+\s*[、.．]/.test(t)) return 2
  return 0
}

function isTopicBoundary(line: string): boolean {
  const t = (line ?? "").trim()
  return t.length > 0 && t.length <= 40 && REJECT_HEADING_RE.test(t)
}

/** 句读标点：章节标题不会带这些，正文句子才会 */
const SENTENCE_PUNCT_RE = /[。！？；，]/

/**
 * 这一行是不是「真章节标题」。
 *
 * R301（2026-11-16，实测事故）：原实现只按「是否含关键词」筛命中行，于是招标正文里
 * 任何一句提到「技术参数要求」「采购需求」的话都会被当成章节标题。厦门妇幼 HIS
 * 维保项目（46k 字）里，「第五章 4.5 为了更加准确清楚地说明服务项目所需设备设施的
 * 技术标准和要求，技术参数要求、采购文件附件…」这一整句被选中，`locateNamedSection`
 * 还因为「取正文最长」把它排到真正的「二、技术和服务要求」之前——偏离表 34 条全是
 * 4.6 转包 / 5.1 服务地点 / 9 违约责任这类商务条款，技术条款「2.1.1~3.1.4」一条都没进表。
 *
 * 判据（宁严不漏）：真标题是短句、以结构编号开头或为纯标题词、且**不含句读标点**。
 * 正文引用句必然带「，」或「。」，据此一刀切开。
 */
function isSectionHeadingLine(line: string): boolean {
  const t = (line ?? "").trim()
  if (!t || t.length > 60) return false
  // 带句读标点 → 是正文句子，不是标题
  if (SENTENCE_PUNCT_RE.test(t)) return false
  // 纯结构标题：第X章 / 第X节 / 一、二、
  if (/^第\s*[0-9一二三四五六七八九十百]+\s*[章篇部分]/.test(t)) return true
  if (/^第\s*[0-9一二三四五六七八九十百]+\s*节/.test(t)) return true
  if (/^[一二三四五六七八九十]+\s*[、.．]/.test(t)) return true
  // 标题词本身（无编号）：短、且以常见章节名词结尾
  return t.length <= 30 && /(要求|规格|规范|需求|清单|内容|标准|参数|一览表|附件)$/.test(t)
}

function locateNamedSection(text: string, hint: string): { heading: string; body: string } | null {
  const key = (hint ?? "").trim()
  if (!key) return null
  const lines = (text ?? "").split(/\r?\n/)
  let best: { heading: string; body: string } | null = null
  /** 标题命中的得分：真标题优先于正文引用句（同长度也压过），避免 R301 的引用句抢位 */
  let bestRank = -1
  for (let i = 0; i < lines.length; i += 1) {
    const t = lines[i].trim()
    if (!t || !t.includes(key) || isRejectedHeading(t)) continue
    const isHeading = isSectionHeadingLine(t)
    // 正文引用句（非标题）仍然接受，但排名永远低于任何真标题——
    // 否则「取最长」会让一句冗长的正文压过真正的章节标题（R301 实测事故）。
    const rank = isHeading ? 1 : 0
    const level = sectionHeadingLevel(t) || 1
    const body: string[] = []
    for (let j = i + 1; j < lines.length; j += 1) {
      const lv = sectionHeadingLevel(lines[j])
      if (lv > 0 && lv <= level) break
      if (isTopicBoundary(lines[j])) break
      body.push(lines[j])
    }
    const joined = body.join("\n").trim()
    const better = rank > bestRank || (rank === bestRank && (!best || joined.length > best.body.length))
    if (!best || better) {
      best = { heading: t, body: joined }
      bestRank = rank
    }
  }
  return best
}

function pickBestSection(text: string, hint: string, minChars: number): { heading: string; body: string } | null {
  const hit = locateNamedSection(text, hint)
  if (!hit || !hit.body.trim()) return null
  if (isRejectedHeading(hit.heading)) return null
  if (hit.body.trim().length < minChars) return null
  return hit
}

function narrowToTechServiceSubsection(body: string): { heading: string; body: string } | null {
  let best: { heading: string; body: string } | null = null
  for (const hint of TECH_SUBSECTION_HINTS) {
    // R301：收窄只认**真标题行**。原实现复用 locateNamedSection，于是在已经定位好的
    // 「二、技术和服务要求」正文里又命中了「4.5 …技术参数要求」这句引用，把 2324 字的
    // 技术正文缩成 431 字的商务尾巴（实测厦门妇幼项目）。收窄的语义是「找子节」，
    // 子节必须本身是标题；退化成正文片段就不再收窄，直接沿用上级章节。
    const hit = pickSectionHeading(body, hint, 40)
    if (!hit) continue
    if (!best || hit.body.length > best.body.length) best = hit
  }
  return best
}

/**
 * 只在**真标题行**上找章节（收窄专用）。
 * 与 locateNamedSection 的区别：不接受正文引用句命中，避免把上级章节缩成一句正文。
 */
function pickSectionHeading(text: string, hint: string, minChars: number): { heading: string; body: string } | null {
  const key = (hint ?? "").trim()
  if (!key) return null
  const lines = (text ?? "").split(/\r?\n/)
  let best: { heading: string; body: string } | null = null
  for (let i = 0; i < lines.length; i += 1) {
    const t = lines[i].trim()
    if (!t || !t.includes(key) || isRejectedHeading(t)) continue
    if (!isSectionHeadingLine(t)) continue
    const level = sectionHeadingLevel(t) || 1
    const body: string[] = []
    for (let j = i + 1; j < lines.length; j += 1) {
      const lv = sectionHeadingLevel(lines[j])
      if (lv > 0 && lv <= level) break
      if (isTopicBoundary(lines[j])) break
      body.push(lines[j])
    }
    const joined = body.join("\n").trim()
    if (joined.length < minChars) continue
    if (!best || joined.length > best.body.length) best = { heading: t, body: joined }
  }
  return best
}

/**
 * 在招标原文里定位「采购内容及要求」中的「技术和服务要求」（或同等技术章节）。
 * 不回退解析报告分区。
 */
export function locateTechRequirementSection(
  tenderText: string | null | undefined,
  customHint?: string,
): TechReqSection {
  const tender = (tenderText ?? "").trim()
  const hint = (customHint ?? "").trim()
  if (tender && hint) {
    const hit = locateNamedSection(tender, hint) ?? locateTenderSection(tender, hint)
    if (hit && hit.body.trim()) {
      const sub = narrowToTechServiceSubsection(hit.body)
      if (sub) {
        return {
          heading: sub.heading,
          body: sub.body,
          label: `按你的描述定位：${hit.heading} → ${sub.heading}`,
          how: "custom",
        }
      }
      return { heading: hit.heading, body: hit.body, label: `按你的描述定位：${hit.heading}`, how: "custom" }
    }
  }
  if (!tender) {
    return { heading: "", body: "", label: hint ? `未在招标原文里找到「${hint}」` : "未找到招标技术部分", how: "none" }
  }
  const miss = hint ? `未在招标原文里找到「${hint}」，` : ""
  for (const key of TECH_CHAPTER_HINTS) {
    const hit = pickBestSection(tender, key, DEVIATION_MIN_SECTION_CHARS)
    if (!hit) continue
    const sub = narrowToTechServiceSubsection(hit.body)
    if (sub && sub.heading !== hit.heading) {
      return {
        heading: sub.heading,
        body: sub.body,
        label: `${miss}按招标原文标题定位：${hit.heading} → ${sub.heading}`,
        how: "heading",
      }
    }
    return {
      heading: hit.heading,
      body: hit.body,
      label: `${miss}按招标原文标题定位：${hit.heading}`,
      how: "heading",
    }
  }
  // F3 定性（2026-11-21 E2E）：主循环全失败时，先区分「没找到标题」与「标题命中但正文过短」——
  // 合成夹具技术章仅 168 字时就是后者。把原因讲清（章节名 + 实际字数 + 阈值），失败才可解释：
  // 用户能判断该补原文、还是该走人工确认，而不是面对笼统的「未找到」。
  for (const key of TECH_CHAPTER_HINTS) {
    const hit = locateNamedSection(tender, key)
    if (!hit || !hit.body.trim() || isRejectedHeading(hit.heading)) continue
    if (hit.body.trim().length < DEVIATION_MIN_SECTION_CHARS) {
      return {
        heading: "",
        body: "",
        label: `已按标题定位到「${hit.heading}」，但该章正文仅 ${hit.body.trim().length} 字（低于 ${DEVIATION_MIN_SECTION_CHARS} 字可信阈值）——请核对原文是否确为技术要求章节，或走人工确认条款`,
        how: "none",
      }
    }
  }
  return {
    heading: "",
    body: "",
    label: hint ? `${miss}且原文里没有可用的技术和服务要求章节` : "未找到招标技术部分（采购内容及要求 / 技术和服务要求）",
    how: "none",
  }
}

export type NumberedClauseNode = {
  no: string
  /** 编号行标题或该行正文（不含编号本身） */
  title: string
  /** 编号行之后、下一条编号之前的原文（含括号子项，不拆碎） */
  body: string
  level: number
  children: NumberedClauseNode[]
}

function isPageFooterLine(s: string): boolean {
  return /^第\s*\d+\s*页(\s*共\s*\d+\s*页)?$/.test((s ?? "").trim())
}

/**
 * PDF 转文本会在版面宽度处硬换行，把一句话切成两行（实测：
 * 「…以实现互联互通业务交互」+ 换行 + 「。」，或「…系统修」+ 换行 + 「改）功能维护。」）。
 * 直接拼回原文时这些断点会变成正文里的空格/换行，既污染偏离表的招标要求列，
 * 也会让导出 Word 出现半句一行的排版。这里把「明显未说完的行」与下一行缝回去。
 *
 * 判据（只缝明显断点，不赌语义）：
 *  · 本行不以句末标点结尾（。！？；：）」』 等），且
 *  · 下一行不是新的编号条款 / 页脚 / 表格行，且
 *  · 本行长度接近版面宽度（≥20 字）——短行通常是标题或独立短句，不该缝。
 */
function shouldStitchLine(line: string, next: string): boolean {
  const cur = (line ?? "").trim()
  const nxt = (next ?? "").trim()
  if (!cur || !nxt) return false
  if (/[。！？；：)）」』】]$/.test(cur)) return false
  if (isPageFooterLine(nxt) || isTableRowLine(nxt)) return false
  if (parseNumberedHead(nxt)) return false
  // 标题行（短且无标点）不缝
  if (cur.length < 20) return false
  return true
}

/** 把同一段落的硬换行缝成一行（保留段落边界，不跨编号条款缝合） */
function stitchWrappedLines(sectionText: string): string {
  const lines = (sectionText ?? "").split(/\r?\n/)
  const out: string[] = []
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) {
      out.push("")
      continue
    }
    const prevIdx = out.length - 1
    if (prevIdx >= 0 && shouldStitchLine(out[prevIdx], line)) {
      // 中文不需要空格：直接接上
      const prev = out[prevIdx]
      const needSpace = /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(line)
      out[prevIdx] = prev + (needSpace ? " " : "") + line
      continue
    }
    out.push(line)
  }
  return out.join("\n")
}

function isTableRowLine(s: string): boolean {
  const t = (s ?? "").trim()
  if (!t) return false
  if (t.startsWith("|")) return true
  const compact = t.replace(/\s/g, "")
  if (!compact) return false
  const bars = (compact.match(/\|/g) ?? []).length
  return bars >= 3 && bars / compact.length > 0.3
}

/** 识别 2 / 2.1 / 2.1.1 或「2、标题」——不把「3 年质保」当条款号 */
export function parseNumberedHead(line: string): { no: string; level: number; rest: string } | null {
  const t = (line ?? "").trim()
  if (!t) return null
  const m = t.match(/^(\d+(?:\.\d+)*)(?:[、.．](?=\s*\S)|(?=\s)|$)(?:\s*)(.*)$/)
  if (!m) return null
  const no = m[1]
  const rest = (m[2] ?? "").trim()
  if (!rest && !no.includes(".")) return null
  if (!no.includes(".") && QUANTITY_REST_RE.test(rest)) return null
  return { no, level: no.split(".").length, rest }
}

function formatNodeHead(node: NumberedClauseNode): string {
  return node.title ? `${node.no} ${node.title}` : node.no
}

function formatNodeBlock(node: NumberedClauseNode): string {
  const head = formatNodeHead(node)
  const body = (node.body ?? "").trim()
  return body ? `${head}\n${body}` : head
}

function formatSubtree(node: NumberedClauseNode): string {
  const self = formatNodeBlock(node)
  if (!node.children.length) return self
  return [self, ...node.children.map(formatSubtree)].join("\n")
}

/**
 * 把技术章节正文解析成编号树。未编号行并入当前节点正文，不按分号或句号拆行。
 */
export function parseNumberedClauseTree(sectionText: string): NumberedClauseNode[] {
  const roots: NumberedClauseNode[] = []
  const stack: NumberedClauseNode[] = []
  // R301：先缝掉 PDF 版面硬换行，否则一条条款会被切成「…业务交互」+「。」两行，
  // 招标要求列与导出 Word 都会出现半句断行（实测厦门妇幼项目 2.1.2 / 2.1.9 / 2.2.1 均中招）。
  for (const raw of stitchWrappedLines(sectionText).split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || isPageFooterLine(line) || isTableRowLine(line)) continue
    const head = parseNumberedHead(line)
    if (!head) {
      if (!stack.length) continue
      const cur = stack[stack.length - 1]
      cur.body = cur.body ? `${cur.body}\n${line}` : line
      continue
    }
    const node: NumberedClauseNode = { no: head.no, title: head.rest, body: "", level: head.level, children: [] }
    while (stack.length && stack[stack.length - 1].level >= node.level) stack.pop()
    if (!stack.length) roots.push(node)
    else stack[stack.length - 1].children.push(node)
    stack.push(node)
  }
  return roots
}

function collectAncestors(path: NumberedClauseNode[]): string[] {
  return path.map(formatNodeHead)
}

function emitAtLevel(
  nodes: NumberedClauseNode[],
  targetLevel: number,
  ancestors: NumberedClauseNode[],
  sourceFallback: string,
  limit: number,
  out: RequirementClause[],
): void {
  for (const node of nodes) {
    if (out.length >= limit) return
    const path = [...ancestors, node]
    const isTarget = node.level === targetLevel || (node.level < targetLevel && node.children.length === 0)
    const deeper = node.children.some((c) => c.level > targetLevel || c.level === targetLevel)
    if (isTarget && (node.level === targetLevel || !deeper)) {
      const ancestorHeads = ancestors.map(formatNodeHead)
      const block = node.level < targetLevel || node.children.length === 0 ? formatSubtree(node) : formatSubtree(node)
      const text = [...ancestorHeads, block].filter(Boolean).join("\n")
      const source = ancestors[0] ? formatNodeHead(ancestors[0]) : sourceFallback
      out.push({
        id: `c${out.length + 1}`,
        text,
        source: source || sourceFallback || "招标技术要求",
        no: node.no,
      })
      continue
    }
    if (node.level < targetLevel && node.children.length) {
      emitAtLevel(node.children, targetLevel, path, sourceFallback, limit, out)
    } else if (node.level > targetLevel) {
      // 缺失上级时仍按本节点成行，避免漏条
      const text = formatSubtree(node)
      out.push({
        id: `c${out.length + 1}`,
        text,
        source: sourceFallback || "招标技术要求",
        no: node.no,
      })
    }
  }
}

function emitFinest(
  nodes: NumberedClauseNode[],
  ancestors: NumberedClauseNode[],
  sourceFallback: string,
  limit: number,
  out: RequirementClause[],
): void {
  for (const node of nodes) {
    if (out.length >= limit) return
    const path = [...ancestors, node]
    if (!node.children.length) {
      const text = [...collectAncestors(ancestors), formatNodeBlock(node)].filter(Boolean).join("\n")
      const source = ancestors[0] ? formatNodeHead(ancestors[0]) : sourceFallback
      out.push({
        id: `c${out.length + 1}`,
        text,
        source: source || sourceFallback || "招标技术要求",
        no: node.no,
      })
      continue
    }
    emitFinest(node.children, path, sourceFallback, limit, out)
  }
}

/**
 * 按编号层级从技术章节正文抽条款。
 * - l3（默认）：最细编号各一行，上级标题进入招标要求列
 * - l2：二级编号整段（含子条原文）一行
 * - system：一级编号整段（含子条原文）一行
 */
export function extractNumberedClauseTree(
  sectionText: string,
  opts?: { granularity?: ClauseGranularity; limit?: number; sourceLabel?: string },
): RequirementClause[] {
  const granularity = opts?.granularity ?? "l3"
  const limit = Math.max(1, opts?.limit ?? 200)
  const sourceLabel = opts?.sourceLabel ?? "招标技术要求"
  const tree = parseNumberedClauseTree(sectionText)
  const out: RequirementClause[] = []
  if (granularity === "l3") emitFinest(tree, [], sourceLabel, limit, out)
  else if (granularity === "l2") emitAtLevel(tree, 2, [], sourceLabel, limit, out)
  else emitAtLevel(tree, 1, [], sourceLabel, limit, out)
  return out
}

export type DeviationClauseTreeResolution = {
  clauses: RequirementClause[]
  label: string
  how: TechReqSection["how"]
}

/**
 * 偏离表条款的统一来源（条数预告与生成必须同调此函数）：
 * 只从招标原文技术部分按编号树抽取，不回退解析报告。
 */
export function resolveDeviationClauseTree(
  tenderText: string | null | undefined,
  opts?: { limit?: number; granularity?: ClauseGranularity; customHint?: string },
): DeviationClauseTreeResolution {
  const src = locateTechRequirementSection(tenderText, opts?.customHint)
  if (src.how === "none" || !src.body.trim()) {
    return { clauses: [], label: src.label, how: "none" }
  }
  const clauses = extractNumberedClauseTree(src.body, {
    granularity: opts?.granularity ?? "l3",
    limit: opts?.limit ?? 200,
    sourceLabel: src.heading || src.label,
  })
  return {
    clauses,
    label: clauses.length ? src.label : `${src.label}；未抽到带编号的技术条款`,
    how: clauses.length ? src.how : "none",
  }
}

export function composeDeviationResponse(preamble: string, clauseText: string): string {
  const head = String(preamble ?? "").trim()
  const body = String(clauseText ?? "").trim()
  if (!head) return body
  if (!body) return head
  return `${head}\n${body}`
}

/**
 * 「原文响应」行（旧口径）：响应内容 = 前导语 + 招标要求原文。
 *
 * 保留此函数仅为兼容存量数据与手工兜底（`isAutoVerbatimResponse` 仍按这个形状识别），
 * **不再作为默认生成路径**——它把招标要求抄进「响应内容」列，与 R52 定的
 * 「响应必须是投标文件正文的逐字摘录」正面冲突（见 buildGroundedDeviationRows）。
 */
export function buildVerbatimDeviationRows(
  clauses: RequirementClause[],
  preamble: string,
): DeviationRow[] {
  return (clauses ?? []).map((c) => ({
    clause_id: c.id,
    clause_text: c.text,
    clause_no: c.no ?? "",
    source: c.source || "招标技术要求",
    response_node: DEVIATION_VERBATIM_NODE,
    response_level: "full" as ResponseLevel,
    response_text: composeDeviationResponse(preamble, c.text),
    response_summary: "",
    bid_ref: "",
  }))
}

/**
 * 「正文摘录」行（R301 新默认口径）：响应内容 = 投标文件正文里的逐字原文。
 *
 * 为什么必须改：旧「原文响应」把**招标要求本身**写进响应列，34 行全判「完全响应」。
 * 评标专家看到的是「招标文件抄了招标文件」，既拿不到任何实质响应信息，也不构成对
 * 招标要求的应答；对外交付物（Word 偏离表表头还写着「响应内容（投标文件原文）」）
 * 属于事实性错误。R52 已把口径定为「必须是投标正文逐字摘录」，但只有 evidence 模式
 * （调模型）遵守，默认的 verbatim 模式一直在违反。
 *
 * 本函数纯本地、零 AI、零费用：
 *   · 对每条招标要求，用 bigram 重合度在投标正文里找最相关的句子；
 *   · 命中且重合度达阈值 → 摘录该句逐字原文，判「完全响应」；
 *   · 未达阈值 → 判「部分响应」+ needs_review，响应内容留空说明待补，
 *     **绝不**回退成抄招标要求（那样等于伪造应答）。
 *
 * 2026-11-28（目视评审 P1）两条口径补充：
 *   · **共享句不算专属应答**：一句正文同时命中 ≥2 条条款（典型是「（2）某系统对应
 *     3.1.1、3.1.2 两条…」这种总述句），说明它答的是一组而不是某一条。把它摘给其中
 *     一条就是「写超」，摘给同组每一条就是「两行响应逐字雷同」。故共享句一律不参与
 *     单条摘录；只被共享句覆盖的条款按「部分响应 + 待人工核对 + 响应留空」处理，
 *     交给人补专属应答，不静默吞掉。
 *   · **摘句按正文出现顺序拼接**：选句按得分排序（挑最相关的），拼接按句子在正文里
 *     的先后顺序——否则会出现行内「（2）」排在「（1）」前面这种与条款号对不上的乱序。
 *
 * @param clauses    招标要求条款
 * @param bidSentences 投标正文拆成的句子（由 splitBidSentences 产出，数组顺序即正文顺序）
 * @param opts       阈值与前导语
 */
export const DEVIATION_GROUND_MIN_SCORE = 0.34
export const DEVIATION_GROUND_MAX_PER_CLAUSE = 2
/**
 * 「共享句」判定比：一句对另一条条款的得分 ≥ 最高分 × 本值，就算同时答了多条，不再归属任何单条。
 * 0.7 由合成项目实测标定（双覆盖总述句实测次高/最高比 0.77 / 0.92 / 0.93 / 0.96，专属细则句远低于此）。
 */
export const DEVIATION_GROUND_SHARE_RATIO = 0.7

export type GroundedRowStats = {
  matched: number
  partial: number
  missing: number
}

export function buildGroundedDeviationRows(
  clauses: RequirementClause[],
  bidSentences: readonly { text: string; chapter: string; chapterId?: string }[],
  opts?: { minScore?: number; preamble?: string; maxPerClause?: number },
): { rows: DeviationRow[]; stats: GroundedRowStats } {
  const minScore = opts?.minScore ?? DEVIATION_GROUND_MIN_SCORE
  const maxPerClause = Math.max(1, opts?.maxPerClause ?? DEVIATION_GROUND_MAX_PER_CLAUSE)
  const preamble = String(opts?.preamble ?? "").trim()
  const sentences = Array.isArray(bidSentences) ? bidSentences : []
  const stats: GroundedRowStats = { matched: 0, partial: 0, missing: 0 }
  const clauseList = clauses ?? []
  const clauseTexts = clauseList.map((c) => String(c.text ?? "").trim())
  // 一次性算全量分数矩阵：一句对每条条款各得多少分。行=条款，列=句子（列序=正文顺序）
  const scoreMatrix = clauseTexts.map((t) => sentences.map((s) => bigramScore(t, s.text)))

  // 每句至多归属一条条款；被多条条款高分同时命中的句子视为「共享句」，谁都不给。
  //
  // 为什么不是「取最高分的那条」：总述句（如「（2）临床信息系统对应 3.1.1、3.1.2 两条…」）
  // 对多条条款的得分往往只差几分之一，按最高分归属仍会把整句塞给其中一条，观感上就是「写超」。
  // 判据改为「另有一条条款也拿到 ≥DEVIATION_GROUND_SHARE_RATIO×最高分 的命中」——
  // 说明这句确实同时在答多条。0.7 取自合成项目实测：典型双覆盖总述句的次高/最高分比为
  // 0.77 / 0.92 / 0.93 / 0.96，全在 0.7 之上；专属细则句的比值远低于此。
  const ownerOf: number[] = sentences.map((_, si) => {
    const hits: { ci: number; score: number }[] = []
    for (let ci = 0; ci < scoreMatrix.length; ci += 1) {
      const sc = scoreMatrix[ci][si]
      if (sc >= minScore) hits.push({ ci, score: sc })
    }
    if (!hits.length) return -1
    hits.sort((a, b) => b.score - a.score)
    if (hits.length >= 2 && hits[1].score >= hits[0].score * DEVIATION_GROUND_SHARE_RATIO) return -1
    return hits[0].ci
  })

  const rows: DeviationRow[] = clauseList.map((c, ci) => {
    const clauseText = clauseTexts[ci]
    // 只取「归属本条」的句子：共享句已被别的条款认领，不再重复进本条响应
    const candidates: { s: { text: string; chapter: string; chapterId?: string }; score: number; index: number }[] = []
    for (let si = 0; si < sentences.length; si += 1) {
      if (ownerOf[si] !== ci) continue
      const score = scoreMatrix[ci][si]
      if (score < minScore) continue
      candidates.push({ s: sentences[si], score, index: si })
    }
    const scored = candidates
      .slice()
      .sort((a, b) => b.score - a.score)
      .slice(0, maxPerClause)

    if (!scored.length) {
      // 正文里找不到可引用的应答：判部分响应并要求人工核对，
      // 响应内容**留空**（不抄招标要求、不编造承诺）。
      stats.missing += 1
      return {
        clause_id: c.id,
        clause_text: clauseText,
        clause_no: c.no ?? "",
        source: c.source || "招标技术要求",
        response_node: "",
        response_level: "partial" as ResponseLevel,
        response_text: "",
        response_summary: "",
        bid_ref: "",
        needs_review: true,
      }
    }

    // 命中：摘录正文逐字原文。挑句按得分（挑最相关的），**拼接按正文出现顺序**——
    // 否则会出现行内「（2）」排在「（1）」前面、与招标条款号对不上的乱序（P1 实测）。
    const picked = scored
      .map((x) => x)
      .sort((a, b) => a.index - b.index)
    const bodyText = picked.map((x) => x.s.text).join("\n")
    const responseText = preamble ? `${preamble}\n${bodyText}` : bodyText
    // 章节归属仍取得分最高那句所在章（它最能代表本条应答的落点）
    const top = scored[0].s
    const strong = scored[0].score >= minScore * 1.6
    stats.matched += strong ? 1 : 0
    if (!strong) stats.partial += 1
    return {
      clause_id: c.id,
      clause_text: clauseText,
      clause_no: c.no ?? "",
      source: c.source || "招标技术要求",
      response_node: top.chapter || "",
      response_level: (strong ? "full" : "partial") as ResponseLevel,
      response_text: responseText,
      response_summary: "",
      bid_ref: top.chapterId ?? "",
      // 弱命中要人过目：可能是「说到了但没说全」
      ...(strong ? {} : { needs_review: true }),
    }
  })

  return { rows, stats }
}

/** 归一化后只留汉字/字母/数字（与逐字校验同一套口径） */
function groundNormalize(s: string): string {
  return String(s ?? "").replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, "")
}

/** 条款与正文句的 bigram 重合度（以条款为分母：条款里的关键信息在正文里出现了多少） */
export function bigramScore(clause: string, sentence: string): number {
  const c = groundNormalize(clause)
  const s = groundNormalize(sentence)
  if (c.length < 4 || s.length < 4) return 0
  const grams = new Set<string>()
  for (let i = 0; i + 2 <= c.length; i += 1) grams.add(c.slice(i, i + 2))
  if (!grams.size) return 0
  let hit = 0
  for (const g of grams) if (s.includes(g)) hit += 1
  return hit / grams.size
}

export function isAutoVerbatimResponse(row: DeviationRow, preamble: string): boolean {
  if (row.response_edited === true) return false
  return deviationResponseText(row) === composeDeviationResponse(preamble, row.clause_text)
}

/**
 * 统一更新前导语：只改仍等于「旧前导语 + 该条招标要求原文」的行，不覆盖已手改的响应正文。
 */
export function applyPreambleToDeviationRows(
  rows: DeviationRow[],
  oldPreamble: string,
  newPreamble: string,
): DeviationRow[] {
  return (rows ?? []).map((r) => {
    if (!isAutoVerbatimResponse(r, oldPreamble)) return r
    return {
      ...r,
      response_text: composeDeviationResponse(newPreamble, r.clause_text),
      response_summary: "",
    }
  })
}

export function patchDeviationRow(
  rows: DeviationRow[],
  clauseId: string,
  patch: { response_text?: string; response_level?: ResponseLevel },
): DeviationRow[] {
  return (rows ?? []).map((r) => {
    if (r.clause_id !== clauseId) return r
    const next: DeviationRow = { ...r }
    if (typeof patch.response_text === "string") {
      next.response_text = patch.response_text
      next.response_summary = ""
      // R301：只有**改响应正文**才算「人工编辑过」，才该挡住前导语批量更新。
      // 旧实现无条件置 true，于是「只改符合情况（下拉）」的行也被永久排除在
      // applyPreambleToDeviationRows 之外——用户改前导语时那几行静默不更新。
      next.response_edited = true
      // R301：人工改了内容，之前的「非原文」结论就失效了，清掉等下次核对重判
      // （否则改回原文后红标永远挂着，提示失去可信度）。
      if (next.not_verbatim !== undefined) delete next.not_verbatim
    }
    if (patch.response_level !== undefined) next.response_level = patch.response_level
    return next
  })
}
