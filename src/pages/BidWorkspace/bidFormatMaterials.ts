// 按招标「投标文件格式」生成完整材料，以及在已导入的商务框架里补全技术部分。
// 纯函数、零 AI：格式类文件逐字套用招标原文，空位留【待填】，不编造承诺、报价、联系人、
// 法定代表人或公司全称。技术章把「技术和服务要求」原文写入对应章节，不调用模型。
import type { OutlineNode, OutlinePart } from "@/pages/SolutionStudio/solutionTypes"
import { classifyBizChapter, bizSkeletonSectionTitles, buildBizSkeleton } from "./bidBizSkeleton"
import {
  attachBizSkeletonHeadings,
  inferOutlinePart,
  parseCatalogTree,
  draftsToOutline,
  clipFramework,
} from "./bidBizOutline"
import { normalizeTitle, type DraftChapter } from "./bidDraftMerge"
import {
  locateTechRequirementSection,
  parseNumberedClauseTree,
  type NumberedClauseNode,
} from "./deviationClauseTree"

const TECH_HEADING_RE = /采购内容及要求|采购需求|技术和服务要求|技术规格|技术要求|技术规范|技术参数/

export type FillBlankKind =
  | "name"
  | "amount"
  | "date"
  | "legal_rep"
  | "contact"
  | "company"
  | "other"

export type FormatDocTemplate = {
  title: string
  kind: ReturnType<typeof classifyBizChapter>
  /** 套用招标原文并将空位规范为【待填：…】后的完整正文 */
  body: string
  /** 用于对照的招标原文（未改固定条款） */
  source: string
  blanks: { kind: FillBlankKind; label: string }[]
  hasSignatureBlock: boolean
}

export type MaterialSource = "tender-template" | "tech-requirements" | "framework-kept" | "placeholder"

export type MaterialChapter = {
  title: string
  part: OutlinePart
  content: string
  source: MaterialSource
  /** 框架或已建章节里已有的正文；技术章在 keep 模式下沿用，replace 时才改用 content */
  existingContent?: string
}

export type MaterialPack = {
  outline: OutlineNode[]
  chapters: MaterialChapter[]
  formatDocs: FormatDocTemplate[]
  styleNotes: string[]
  formatSectionFound: boolean
  techSectionFound: boolean
}

export type ApplyBodyMode = "keep" | "replace"

export type ChapterLike = {
  node_id: string
  title: string
  content?: string
  part?: string
  gen_status?: string
  sections?: string[]
}

// 泛型化（2026-11-21 tsc 收敛）：调用方传 Chapter[] 时 chapters 应原样返回 Chapter[]——
// 函数体只返回原对象或 {...ch} 扩展，不重建窄化对象，T 直通安全。
export type ApplyMaterialsResult<T extends ChapterLike = ChapterLike> = {
  chapters: T[]
  applied: string[]
  keptBiz: string[]
  keptTech: string[]
  skippedUnmatched: string[]
}

const FORMAT_HEADING_RE =
  /(?:投标|响应|磋商)文件格式|(?:投标|响应)文件组成及格式|响应文件格式要求/

const DOC_TITLE_RE =
  /磋商函|投标函|响应函|报价函|报名函|授权委托书|法定代表人授权书|法定代表人身份证明|授权书|资格证明|营业执照|开标一览表|分项报价|报价表|保证金|偏离表|商务响应表|资格声明|承诺函|廉洁|诚信声明|投标文件组成|文件组成清单/

const SIGN_HINT_RE = /盖章|签字|签名|印/

const HINT_KIND: Array<{ re: RegExp; kind: FillBlankKind }> = [
  { re: /法定代表人|授权代表|委托人|被授权人/, kind: "legal_rep" },
  { re: /联系人|电话|手机|传真|邮箱|电子邮箱|通讯地址|联系方式|联系电话/, kind: "contact" },
  { re: /金额|报价|总价|单价|人民币|万元|大写/, kind: "amount" },
  { re: /日期|年\s*月\s*日|签字日期|投标日期/, kind: "date" },
  { re: /投标人名称|供应商名称|单位名称|公司名称|企业名称|投标人/, kind: "company" },
  { re: /项目名称|采购人|招标人|采购单位|采购人名称/, kind: "name" },
]

const BLANK_TOKEN_RE = /[＿_]{3,}|（[ \u3000]{2,}）|（[＿_]{2,}）|□{2,}|×{3,}|X{3,}|…{2,}/g

function blankLabel(kind: FillBlankKind, hint?: string): string {
  const cleaned = (hint ?? "").replace(/^[待请填]+[：:]?/, "").trim()
  if (cleaned) return `【待填：${cleaned}】`
  switch (kind) {
    case "legal_rep":
      return "【待填：法定代表人】"
    case "contact":
      return "【待填：联系方式】"
    case "amount":
      return "【待填：金额】"
    case "date":
      return "【待填：日期】"
    case "company":
      return "【待填：投标人名称】"
    case "name":
      return "【待填：名称】"
    default:
      return "【待填】"
  }
}

function classifyFromText(text: string, fallback: FillBlankKind = "other"): FillBlankKind {
  const s = text.replace(/\s+/g, "")
  for (const item of HINT_KIND) {
    if (item.re.test(s)) return item.kind
  }
  return fallback
}

function isFormatHeadingLine(line: string): boolean {
  const t = (line ?? "").trim()
  if (!t || t.length > 60) return false
  if (/[。！？；，]/.test(t)) return false
  return FORMAT_HEADING_RE.test(t)
}

function majorHeadingLevel(line: string): number {
  const t = (line ?? "").trim()
  if (/^第\s*[0-9一二三四五六七八九十百]+\s*[章篇部分]/.test(t)) return 1
  if (/^附件\s*[0-9一二三四五六七八九十]+/.test(t) && t.length <= 40) return 1
  return 0
}

/** 从招标原文中截出「投标/响应文件格式」整章。找不到则返回空串。 */
export function extractBidFormatSection(tenderText: string | null | undefined): { heading: string; body: string } {
  const text = String(tenderText ?? "")
  if (!text.trim()) return { heading: "", body: "" }
  const lines = text.split(/\r?\n/)
  let best: { heading: string; body: string; rank: number } | null = null
  for (let i = 0; i < lines.length; i += 1) {
    const t = lines[i].trim()
    if (!t || !isFormatHeadingLine(t)) continue
    const level = majorHeadingLevel(t) || 1
    const body: string[] = []
    for (let j = i + 1; j < lines.length; j += 1) {
      const lv = majorHeadingLevel(lines[j])
      if (lv > 0 && lv <= level && !isFormatHeadingLine(lines[j])) break
      body.push(lines[j])
    }
    const joined = body.join("\n").trim()
    const rank = majorHeadingLevel(t) === 1 ? 2 : 1
    if (!best || rank > best.rank || (rank === best.rank && joined.length > best.body.length)) {
      best = { heading: t, body: joined, rank }
    }
  }
  return best ? { heading: best.heading, body: best.body } : { heading: "", body: "" }
}


/** 定位技术和服务要求。先走偏离表同口径定位；原文过短未过门槛时再按标题宽松截取，避免合成夹具或短章落空。 */
export function extractTechRequirementSection(tenderText: string | null | undefined): { heading: string; body: string } {
  const located = locateTechRequirementSection(tenderText)
  if (located.body.trim()) return { heading: located.heading, body: located.body }
  const text = String(tenderText ?? "")
  if (!text.trim()) return { heading: "", body: "" }
  const lines = text.split(/\r?\n/)
  let best: { heading: string; body: string; rank: number } | null = null
  for (let i = 0; i < lines.length; i += 1) {
    const tline = lines[i].trim()
    if (!tline || tline.length > 60 || /[。！？；，]/.test(tline) || !TECH_HEADING_RE.test(tline)) continue
    if (/投标文件格式|评分办法|商务条款/.test(tline)) continue
    const level = majorHeadingLevel(tline) || (/^[一二三四五六七八九十]+\s*[、.]/.test(tline) ? 2 : 1)
    const body: string[] = []
    for (let j = i + 1; j < lines.length; j += 1) {
      const raw = lines[j]
      const lv = majorHeadingLevel(raw)
      if (lv > 0 && lv <= level && !TECH_HEADING_RE.test(raw.trim())) break
      if (isFormatHeadingLine(raw)) break
      body.push(raw)
    }
    const joined = body.join("\n").trim()
    const rank = /技术和服务要求|技术规格|技术要求/.test(tline) ? 2 : 1
    if (!best || rank > best.rank || (rank === best.rank && joined.length > best.body.length)) {
      best = { heading: tline, body: joined, rank }
    }
  }
  return best ? { heading: best.heading, body: best.body } : { heading: "", body: "" }
}

function isDocHeadingLine(line: string): boolean {
  const t = (line ?? "").trim()
  if (!t || t.length > 40 || /[。！？；，]/.test(t)) return false
  if (!DOC_TITLE_RE.test(t)) return false
  // 目录/组成清单里的一行标题也符合，但后面若几乎没有正文会被丢掉
  return /^(?:\d+\s*[、.．]|[（(][一二三四五六七八九十]+[)）]|[一二三四五六七八九十]+[、.．]|附[件录]?\s*[0-9一二三四五六七八九十]+[、.．:：]?|格式\s*[0-9]+[、.．:：]?|$)/.test(
    t,
  ) || /^(?:磋商函|投标函|响应函|授权委托书|法定代表人授权书|法定代表人身份证明|资格证明文件|开标一览表)\s*$/.test(t)
}

function cleanDocTitle(raw: string): string {
  return (raw ?? "")
    .replace(/^(?:\d+\s*[、.．]|[（(][一二三四五六七八九十]+[)）]|[一二三四五六七八九十]+[、.．]|附[件录]?\s*[0-9一二三四五六七八九十]+[、.．:：]?|格式\s*[0-9]+[、.．:：]?)\s*/, "")
    .replace(/[：:]\s*$/, "")
    .trim()
}

/**
 * 把空位规范成【待填：…】，固定条款一字不改。
 * 紧跟空位的「（采购人名称）」类填写说明会收进占位标签；「（盖章）（签字）」原样保留。
 */
export function normalizeTemplateBlanks(source: string): { body: string; blanks: { kind: FillBlankKind; label: string }[] } {
  const blanks: { kind: FillBlankKind; label: string }[] = []
  const body = String(source ?? "")
  const re = new RegExp(BLANK_TOKEN_RE.source, "g")
  const pieces: string[] = []
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(body))) {
    pieces.push(body.slice(last, m.index))
    // 只看当前行的前缀分类，避免上一字段（法定代表人/联系电话）污染本行
    const lineStart = body.lastIndexOf('\n', m.index - 1)
    const before = body.slice(lineStart + 1, m.index)
    const after = body.slice(m.index + m[0].length, m.index + m[0].length + 30)
    const hintMatch = after.match(/^[ \t]*[（(]([^）)]{1,20})[)）]/)
    const hint = hintMatch?.[1]?.trim() ?? ""
    const isSign = hint ? SIGN_HINT_RE.test(hint) : false
    const kind = classifyFromText(`${before}${isSign ? "" : hint}`)
    const label = blankLabel(kind, isSign ? undefined : hint || undefined)
    blanks.push({ kind, label })
    pieces.push(label)
    last = m.index + m[0].length
    if (hint && !isSign && hintMatch) {
      last += hintMatch[0].length
      re.lastIndex = last
    }
  }
  pieces.push(body.slice(last))
  return { body: pieces.join(""), blanks }
}

/** 是否掺入了金额数字、手机号等编造痕迹（占位说明里的「金额」「电话」字样允许存在）。 */
export function materialLooksSafe(text: string): boolean {
  const s = String(text ?? "")
  if (/(?:人民币)?[¥￥]\s*\d/.test(s)) return false
  if (/\d{1,3}(?:,\d{3})+(?:\.\d+)?\s*元/.test(s)) return false
  if (/1[3-9]\d{9}/.test(s)) return false
  return true
}

function hasSignatureBlock(text: string): boolean {
  return /盖章|签字|签名/.test(text)
}

/** 将「投标文件格式」章拆成一份份格式模板（磋商函、授权委托书等）。目录行（无正文）会被丢掉。 */
export function splitFormatDocuments(sectionBody: string): FormatDocTemplate[] {
  const text = String(sectionBody ?? "").trim()
  if (!text) return []
  const lines = text.split(/\r?\n/)
  const heads: { index: number; title: string }[] = []
  for (let i = 0; i < lines.length; i += 1) {
    if (isDocHeadingLine(lines[i])) {
      const title = cleanDocTitle(lines[i])
      if (title.length >= 2) heads.push({ index: i, title })
    }
  }
  const out: FormatDocTemplate[] = []
  for (let i = 0; i < heads.length; i += 1) {
    const start = heads[i].index + 1
    const end = i + 1 < heads.length ? heads[i + 1].index : lines.length
    const source = lines.slice(start, end).join("\n").trim()
    // 组成清单里只有标题、几乎没有模板正文的项丢掉
    if (source.length < 24 && !BLANK_TOKEN_RE.test(source) && !/致[:：]|盖章|签字/.test(source)) continue
    const { body, blanks } = normalizeTemplateBlanks(source)
    const title = heads[i].title
    const content = `# ${title}\n\n${body}`.trim()
    out.push({
      title,
      kind: classifyBizChapter(title),
      body: content,
      source,
      blanks,
      hasSignatureBlock: hasSignatureBlock(source),
    })
  }
  return out
}

function walkClauses(nodes: NumberedClauseNode[]): string[] {
  const lines: string[] = []
  const walk = (list: NumberedClauseNode[]) => {
    for (const n of list) {
      const head = [n.no, n.title].filter(Boolean).join(" ")
      if (head) lines.push(head)
      if (n.body.trim()) lines.push(n.body.trim())
      if (n.children.length) walk(n.children)
    }
  }
  walk(nodes)
  return lines
}

function clauseTextOf(node: NumberedClauseNode): string {
  const parts = [[node.no, node.title].filter(Boolean).join(" "), node.body.trim()].filter(Boolean)
  const kids = node.children.map(clauseTextOf).filter(Boolean)
  return [...parts, ...kids].join("\n")
}

function tokensOf(title: string): string[] {
  return normalizeTitle(title)
    .split(/[及与和的]/)
    .join("")
    .match(/[\u4e00-\u9fa5]{2,}/g) ?? []
}

function clauseMatchesChapter(chapterTitle: string, node: NumberedClauseNode): boolean {
  const ct = normalizeTitle(chapterTitle)
  const nt = normalizeTitle(`${node.no}${node.title}`)
  if (!ct || !nt) return false
  if (ct.includes(nt) || nt.includes(ct)) return true
  const toks = tokensOf(chapterTitle).filter((t) => t.length >= 2)
  return toks.some((t) => nt.includes(t) || normalizeTitle(node.body).includes(t))
}

const GENERAL_TECH_RE = /总体|方案|需求理解|项目概述|技术文件|技术部分|实施方案|系统设计|建设方案/

/** 按章节标题挑选技术和服务要求原文（含子条），写入技术章，不编造方案叙述。 */
export function buildTechMaterialFromClauses(
  chapterTitle: string,
  techBody: string,
  extras?: { constructionList?: string; solutionDraft?: string },
): string {
  const tree = parseNumberedClauseTree(techBody)
  let picked = tree.filter((n) => clauseMatchesChapter(chapterTitle, n))
  if (!picked.length && GENERAL_TECH_RE.test(chapterTitle)) picked = tree
  const clauseLines = picked.length ? picked.map(clauseTextOf).filter(Boolean) : walkClauses(tree)
  const lines: string[] = []
  lines.push(`# ${chapterTitle}`)
  lines.push("")
  lines.push("## 招标技术要求（原文）")
  lines.push("")
  if (clauseLines.length) {
    lines.push(clauseLines.join("\n"))
  } else if (techBody.trim()) {
    lines.push(techBody.trim())
  } else {
    lines.push("【待填：未在招标原文中定位到本章对应的技术和服务要求】")
  }
  if (extras?.constructionList?.trim()) {
    lines.push("")
    lines.push("## 建设清单")
    lines.push("")
    lines.push(extras.constructionList.trim())
  }
  if (extras?.solutionDraft?.trim()) {
    lines.push("")
    lines.push("## 方案底稿")
    lines.push("")
    lines.push(extras.solutionDraft.trim())
  }
  lines.push("")
  lines.push("## 响应说明")
  lines.push("")
  lines.push(
    "本章已按招标「技术和服务要求」对应条款写入原文，供对照编写。方案扩写、建设清单细化与本地架构图请在「④ 正文编写」中补充或插入；不使用网图或 AI 插画。",
  )
  return lines.join("\n").trim()
}

function findTemplate(title: string, docs: FormatDocTemplate[]): FormatDocTemplate | undefined {
  const key = normalizeTitle(title)
  return docs.find((d) => normalizeTitle(d.title) === key || key.includes(normalizeTitle(d.title)) || normalizeTitle(d.title).includes(key))
}

function flattenOutline(nodes: OutlineNode[]): OutlineNode[] {
  const out: OutlineNode[] = []
  const walk = (list: OutlineNode[]) => {
    for (const n of list) {
      out.push(n)
      if (n.children?.length) walk(n.children)
    }
  }
  walk(nodes)
  return out
}

function attachFormatBodies(nodes: OutlineNode[], docs: FormatDocTemplate[]): OutlineNode[] {
  return nodes.map((n) => {
    const part: OutlinePart = n.part ?? inferOutlinePart(n.title)
    let description = n.description
    if (part === "biz") {
      const doc = findTemplate(n.title, docs)
      if (doc) description = doc.body
      else if (!description) description = "【待填】"
    }
    return {
      ...n,
      part,
      ...(description ? { description } : {}),
      children: attachFormatBodies(n.children ?? [], docs),
    }
  })
}

export type BuildMaterialsInput = {
  catalogText?: string
  tenderText?: string
  extras?: { constructionList?: string; solutionDraft?: string }
  makeId?: () => string
}

/**
 * 路径 A：无商务框架时，按招标「投标文件格式」生成完整材料。
 * 格式件套用原文；技术章写入技术和服务要求原文。不调用模型。
 */
export function buildCompleteMaterialsFromTender(input: BuildMaterialsInput): MaterialPack {
  const makeId = input.makeId
  const formatSec = extractBidFormatSection(input.tenderText)
  const formatDocs = splitFormatDocuments(formatSec.body)
  const techSec = extractTechRequirementSection(input.tenderText)
  const catalog = (input.catalogText ?? "").trim() || formatSec.body
  let outline = parseCatalogTree(catalog, makeId)
  if (!outline.length && formatDocs.length) {
    outline = formatDocs.map((d) => ({
      id: makeId ? makeId() : `fmt-${normalizeTitle(d.title)}`,
      title: d.title,
      children: [],
      part: "biz" as const,
      origin: "tender" as const,
      description: d.body,
    }))
  }
  // 格式章若未出现在目录树里，补到商务侧，避免漏掉磋商函等模板
  const existing = new Set(flattenOutline(outline).map((n) => normalizeTitle(n.title)))
  for (const d of formatDocs) {
    if (existing.has(normalizeTitle(d.title))) continue
    outline.unshift({
      id: makeId ? makeId() : `fmt-${normalizeTitle(d.title)}`,
      title: d.title,
      children: [],
      part: "biz",
      origin: "tender",
      description: d.body,
    })
    existing.add(normalizeTitle(d.title))
  }
  // 目录里的技术分组若缺失，用技术和服务要求补一棵技术树
  const hasTech = flattenOutline(outline).some((n) => (n.part ?? inferOutlinePart(n.title)) !== "biz")
  if (!hasTech && techSec.body.trim()) {
    const tree = parseNumberedClauseTree(techSec.body)
    const techKids = (tree.length ? tree : []).slice(0, 8).map((n) => ({
      id: makeId ? makeId() : `tech-${n.no || normalizeTitle(n.title)}`,
      title: [n.no, n.title].filter(Boolean).join(" ") || "技术要求",
      children: [],
      part: "tech" as const,
      origin: "tender" as const,
    }))
    outline.push({
      id: makeId ? makeId() : "tech-root",
      title: techSec.heading || "技术文件",
      children: techKids,
      part: "tech",
      origin: "tender",
    })
  }
  outline = attachFormatBodies(outline, formatDocs)
  const chapters: MaterialChapter[] = []
  for (const n of flattenOutline(outline)) {
    const part: OutlinePart = n.part ?? inferOutlinePart(n.title)
    if (part === "biz") {
      const doc = findTemplate(n.title, formatDocs)
      if (doc) {
        chapters.push({ title: n.title, part: "biz", content: doc.body, source: "tender-template" })
      } else if (classifyBizChapter(n.title) !== "generic" || /函$|授权|证明|声明|一览表|报价/.test(n.title)) {
        // 认出是格式类但招标原文没有对应模板：退回【待填】骨架，绝不编造
        const sk = buildBizSkeleton(n.title)
        chapters.push({ title: n.title, part: "biz", content: sk.content, source: "placeholder" })
      }
    } else {
      // 技术分组标题（如「技术文件」）若只作为容器、自身无实质要求，仍写入对应要求原文
      const content = buildTechMaterialFromClauses(n.title, techSec.body, input.extras)
      chapters.push({ title: n.title, part: "tech", content, source: "tech-requirements" })
    }
  }
  const styleNotes: string[] = []
  if (formatSec.heading) styleNotes.push(`已识别招标格式章节「${formatSec.heading}」，格式件按原文层级保留标题与签字盖章位置。`)
  styleNotes.push("页眉页脚、字体需从商务框架 Word 中识别后写入版式设置；仅有招标纯文本时无法复制Word样式。")
  return {
    outline,
    chapters,
    formatDocs,
    styleNotes,
    formatSectionFound: Boolean(formatSec.body.trim()),
    techSectionFound: Boolean(techSec.body.trim()),
  }
}

export type CompleteFrameworkInput = {
  drafts: DraftChapter[]
  tenderText?: string
  extras?: { constructionList?: string; solutionDraft?: string }
  makeId?: () => string
}

/**
 * 路径 B：已有商务框架时，保留商务章节/已写内容，只补全技术部分。
 * 已有技术正文不会出现在 pack 的「待写入」里（由 apply 层按 keep/replace 处理）。
 */
export function completeTechInFramework(input: CompleteFrameworkInput): MaterialPack {
  const outline = draftsToOutline(input.drafts, input.makeId)
  const formatSec = extractBidFormatSection(input.tenderText)
  const formatDocs = splitFormatDocuments(formatSec.body)
  const techSec = extractTechRequirementSection(input.tenderText)
  const chapters: MaterialChapter[] = []
  for (const n of flattenOutline(outline)) {
    const part: OutlinePart = n.part ?? inferOutlinePart(n.title)
    if (part === "biz") {
      const kept = (n.description && n.description !== "【待填】" ? n.description : "") || findDraftContent(input.drafts, n.title)
      if (kept) {
        chapters.push({ title: n.title, part: "biz", content: kept, source: "framework-kept" })
      } else {
        const doc = findTemplate(n.title, formatDocs)
        chapters.push({
          title: n.title,
          part: "biz",
          content: doc ? doc.body : buildBizSkeleton(n.title).content,
          source: doc ? "tender-template" : "placeholder",
        })
      }
    } else {
      const existing = findDraftContent(input.drafts, n.title)
      // 技术补全正文始终按招标要求生成；已有正文记在 existingContent，apply 在 keep 时沿用、replace 时才替换
      chapters.push({
        title: n.title,
        part: "tech",
        content: buildTechMaterialFromClauses(n.title, techSec.body, input.extras),
        source: "tech-requirements",
        ...(existing ? { existingContent: existing } : {}),
      })
    }
  }
  return {
    outline,
    chapters,
    formatDocs,
    styleNotes: [
      "商务章节与已写内容按框架原文保留，不覆盖。",
      "技术部分按招标技术和服务要求写入空缺章；已有技术正文默认保留，需确认才替换。",
      "Word 框架的字体、标题样式、页眉页脚可识别后写入版式设置，复杂分节与图文页眉无法逐像素复制。",
    ],
    formatSectionFound: Boolean(formatSec.body.trim()),
    techSectionFound: Boolean(techSec.body.trim()),
  }
}

function findDraftContent(drafts: DraftChapter[], title: string): string {
  const key = normalizeTitle(title)
  const hit = (drafts ?? []).find((d) => normalizeTitle(d.title) === key || normalizeTitle(d.title).includes(key) || key.includes(normalizeTitle(d.title)))
  return (hit?.content ?? "").trim()
}

/**
 * 把完整材料写入已建章节：商务已有正文永不覆盖；技术空章写入，已有技术正文仅在 replace 时替换。
 */
export function applyMaterialsToChapters<T extends ChapterLike>(
  chapters: T[],
  materials: MaterialChapter[],
  opts?: { techMode?: ApplyBodyMode },
): ApplyMaterialsResult<T> {
  const techMode: ApplyBodyMode = opts?.techMode ?? "keep"
  const byKey = new Map<string, MaterialChapter>()
  for (const m of materials) byKey.set(normalizeTitle(m.title), m)
  const applied: string[] = []
  const keptBiz: string[] = []
  const keptTech: string[] = []
  const used = new Set<string>()
  const next = (chapters ?? []).map((ch) => {
    const key = normalizeTitle(ch.title)
    const mat = byKey.get(key)
    if (!mat) return ch
    used.add(key)
    const existing = String(ch.content ?? "").trim() || String(mat.existingContent ?? "").trim()
    const part = (ch.part as OutlinePart | undefined) ?? mat.part
    if (part === "biz") {
      if (existing) {
        keptBiz.push(ch.title)
        return existing === String(ch.content ?? "").trim() ? ch : { ...ch, content: existing, part: part || "biz" }
      }
      applied.push(ch.title)
      return { ...ch, content: mat.content, gen_status: "done", part: part || "biz" }
    }
    if (existing && techMode !== "replace") {
      keptTech.push(ch.title)
      return String(ch.content ?? "").trim() ? ch : { ...ch, content: existing, part: part || "tech" }
    }
    applied.push(ch.title)
    return { ...ch, content: mat.content, gen_status: "done", part: part || "tech" }
  })
  const skippedUnmatched = materials.filter((m) => !used.has(normalizeTitle(m.title))).map((m) => m.title)
  return { chapters: next, applied, keptBiz, keptTech, skippedUnmatched }
}

/** 把识别到的版式字段汇总成可读说明（不宣称未映射的样式已被复制）。 */
export function describeExtractedStyle(fields: { label: string; value: string }[]): string {
  if (!fields.length) return "未从框架中识别到可写入版式设置的字体、页边距或页眉页脚。"
  return `已识别：${fields.map((f) => `${f.label} ${f.value}`).join("；")}。可写入本项目版式设置；复杂分节、页眉图与未映射的字符间距无法复制。`
}

export function packPreview(pack: MaterialPack): {
  formatDocTitles: string[]
  techChapterTitles: string[]
  keptBizTitles: string[]
  keptTechTitles: string[]
  placeholderTitles: string[]
  formatSectionFound: boolean
  techSectionFound: boolean
  styleNotes: string[]
} {
  return {
    formatDocTitles: pack.formatDocs.map((d) => d.title),
    techChapterTitles: pack.chapters.filter((c) => c.part === "tech" && c.source === "tech-requirements").map((c) => c.title),
    keptBizTitles: pack.chapters.filter((c) => c.source === "framework-kept" && c.part === "biz").map((c) => c.title),
    keptTechTitles: pack.chapters.filter((c) => c.part === "tech" && c.existingContent?.trim()).map((c) => c.title),
    placeholderTitles: pack.chapters.filter((c) => c.source === "placeholder").map((c) => c.title),
    formatSectionFound: pack.formatSectionFound,
    techSectionFound: pack.techSectionFound,
    styleNotes: pack.styleNotes,
  }
}

export type MaterialPackPreview = ReturnType<typeof packPreview>

// 供骨架小节标题复用，避免调用方再从 bidBizSkeleton 拉一层
export { bizSkeletonSectionTitles, attachBizSkeletonHeadings, clipFramework }
