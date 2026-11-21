// 大纲编制：按招标「投标文件格式 / 目录要求」生成本地商务骨架，以及导入底稿落成目录。
// 纯函数、零 AI：只出标题与【待填】占位，不编造承诺、价格、联系人或实质内容。
import type { OutlineNode, OutlinePart } from "@/pages/SolutionStudio/solutionTypes"
import { BID_OUTLINE_REQ_KEY, sectionText, type ParseReport } from "./bidTypes"
import { classifyBizChapter } from "./bidBizSkeleton"
import { classifyCatalogItem } from "./composeGates"
import { normalizeTitle, type DraftChapter } from "./bidDraftMerge"

export type OutlineGenScope = "tech" | "biz" | "both"
export type OutlineMergeMode = "keep" | "replace"

let seq = 0
export function resetBizOutlineIdSeq(): void {
  seq = 0
}

function defaultId(): string {
  seq += 1
  return `biz-ol-${seq}`
}

/** 统计顶层章数与全部小节数（含子节及更深一层） */
export function countOutlineTree(nodes: OutlineNode[] | null | undefined): { chapters: number; sections: number } {
  const list = nodes ?? []
  let sections = 0
  const walk = (items: OutlineNode[]) => {
    for (const n of items) {
      const kids = n.children ?? []
      sections += kids.length
      if (kids.length) walk(kids)
    }
  }
  walk(list)
  return { chapters: list.length, sections }
}

export function groupOutlineByPart(nodes: OutlineNode[] | null | undefined): { biz: OutlineNode[]; tech: OutlineNode[] } {
  const biz: OutlineNode[] = []
  const tech: OutlineNode[] = []
  for (const n of nodes ?? []) {
    if (n.part === "biz") biz.push(n)
    else tech.push(n)
  }
  return { biz, tech }
}

const TECH_PART_RE = /技术部分|技术文件|技术标书|技术标|技术响应文件/
const BIZ_PART_RE = /商务部分|商务文件|商务标书|商务标|资格证明文件|资格审查|报价文件|资信文件|商务响应文件/
const BIZ_DOC_RE = /函$|一览表|报价表|授权|证明|声明|营业执照|保证金|偏离表|响应表|身份证/
const TECH_TITLE_RE = /总体设计|系统功能|实施方案|售后服务|培训方案|技术方案|项目实施|系统架构|建设方案|需求理解|项目概述/

/** 按标题与父级归属判断商务 / 技术，禁止凭空编章。 */
export function inferOutlinePart(title: string, inherited?: OutlinePart): OutlinePart {
  const t = String(title ?? "").replace(/\s+/g, "")
  if (!t) return inherited ?? "tech"
  if (TECH_PART_RE.test(t)) return "tech"
  if (BIZ_PART_RE.test(t)) return "biz"
  const catalogKind = classifyCatalogItem(title)
  if (catalogKind === "biz_fixed") return "biz"
  if (catalogKind === "tech_required") return "tech"
  if (classifyBizChapter(title) !== "generic") return "biz"
  if (TECH_TITLE_RE.test(t)) return "tech"
  if (BIZ_DOC_RE.test(t)) return "biz"
  return inherited ?? "tech"
}

const PLACEHOLDER_REQ_RE = /原文未提及|未解析到|暂无内容|未抽取/

export function isEmptyOutlineReq(text: string | null | undefined): boolean {
  const s = String(text ?? "").trim()
  if (!s) return true
  if (s.length < 40 && PLACEHOLDER_REQ_RE.test(s)) return true
  return false
}

export function readOutlineReqText(report: ParseReport | null | undefined): string {
  return sectionText(report ?? null, BID_OUTLINE_REQ_KEY).trim()
}

type CatalogLine = { indent: number; depthHint: number; title: string }

function stripCatalogPrefix(raw: string): { title: string; depthHint: number } {
  let s = (raw ?? "").replace(/\u3000/g, " ")
  const indent = s.length - s.trimStart().length
  s = s.trim()
  let depthHint = 0
  if (/^[（(][一二三四五六七八九十百]+[)）]/.test(s) || /^[（(]\d+/.test(s)) depthHint = 1
  else if (/^\d+\s*[.．]\s*\d+/.test(s)) depthHint = 2
  else if (/^\d+[、.．]/.test(s) || /^第[0-9一二三四五六七八九十百]+[章节条]/.test(s)) depthHint = 1
  else if (/^[一二三四五六七八九十百]+[、.．]/.test(s)) depthHint = 0
  s = s
    .replace(/^[（(][一二三四五六七八九十百]+[)）][、.．\s]*/, "")
    .replace(/^[（(]\d+(?:\s*[.．]\s*\d+)*[)）][、.．\s]*/, "")
    .replace(/^第[0-9一二三四五六七八九十百]+[章节条][、.．\s]*/, "")
    .replace(/^[一二三四五六七八九十百]+[、.．\s]+/, "")
    .replace(/^\d+(?:\s*[.．]\s*\d+)*[、.．\s]+/, "")
    .replace(/[：:].*$/, "")
    .trim()
  return { title: s, depthHint: indent >= 2 ? Math.max(depthHint, 1) : depthHint }
}

/**
 * 把「投标文件格式 / 目录要求」原文解成树。只保留标题，不编实质内容。
 * 空输入或占位解析结果返回空数组。
 */
export function parseCatalogTree(catalogText: string, makeId: () => string = defaultId): OutlineNode[] {
  if (isEmptyOutlineReq(catalogText)) return []
  const lines: CatalogLine[] = []
  for (const raw of String(catalogText).split(/[\n;；]+/)) {
    if (!raw.trim()) continue
    const { title, depthHint } = stripCatalogPrefix(raw)
    if (title.length < 2 || title.length > 80) continue
    const indent = raw.replace(/\u3000/g, " ").length - raw.replace(/\u3000/g, " ").trimStart().length
    lines.push({ indent, depthHint, title })
  }
  if (!lines.length) return []

  const roots: OutlineNode[] = []
  const stack: { depth: number; node: OutlineNode; part: OutlinePart }[] = []
  for (const line of lines) {
    const depth = Math.max(line.indent > 0 ? 1 : 0, line.depthHint)
    while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop()
    const inherited = stack.length ? stack[stack.length - 1].part : undefined
    const part = inferOutlinePart(line.title, inherited)
    const node: OutlineNode = {
      id: makeId(),
      title: line.title,
      children: [],
      part,
      origin: "tender",
    }
    if (!stack.length || depth === 0) {
      roots.push(node)
      stack.length = 0
      stack.push({ depth: 0, node, part })
    } else {
      stack[stack.length - 1].node.children.push(node)
      stack.push({ depth, node, part })
    }
  }
  return roots
}

function filterTreeByPart(nodes: OutlineNode[], part: OutlinePart): OutlineNode[] {
  const out: OutlineNode[] = []
  for (const n of nodes) {
    if (n.part === part) {
      out.push({ ...n, children: filterTreeByPart(n.children ?? [], part) })
      continue
    }
    // 技术分组标题下可能挂了商务附件，或相反：只保留匹配侧的子树，且若自身不匹配则把匹配的子节点提升
    const keptKids = filterTreeByPart(n.children ?? [], part)
    if (keptKids.length && n.part !== part) {
      // 分组标题本身是另一侧时，若子节点属于本侧则保留该分组（归属改为本侧）以免丢掉结构
      if ((n.part === "tech" && part === "biz") || (n.part === "biz" && part === "tech")) {
        // 不提升到根，避免「技术文件」出现在商务组；只提升子节点
        out.push(...keptKids)
      }
    }
  }
  return out
}

/** 为没有子节的商务章挂上骨架小节标题，正文一律【待填】。已有子节只补描述、不覆盖标题。 */
export function attachBizSkeletonHeadings(
  nodes: OutlineNode[],
  sectionTitles: (chapterTitle: string) => string[],
  makeId: () => string = defaultId,
): OutlineNode[] {
  return nodes.map((n) => {
    if (n.part !== "biz") {
      return { ...n, children: attachBizSkeletonHeadings(n.children ?? [], sectionTitles, makeId) }
    }
    const kids = n.children ?? []
    if (kids.length) {
      return {
        ...n,
        children: attachBizSkeletonHeadings(
          kids.map((c) => ({
            ...c,
            part: c.part ?? "biz",
            description: c.description?.trim() ? c.description : "【待填】",
          })),
          sectionTitles,
          makeId,
        ),
      }
    }
    const headings = sectionTitles(n.title).filter((t) => t.trim())
    return {
      ...n,
      children: headings.map((title) => ({
        id: makeId(),
        title,
        children: [],
        description: "【待填】",
      })),
    }
  })
}

export function buildBizOutlineFromCatalog(
  catalogText: string,
  sectionTitles: (chapterTitle: string) => string[],
  makeId: () => string = defaultId,
): OutlineNode[] {
  const tree = parseCatalogTree(catalogText, makeId)
  if (!tree.length) return []
  const biz = filterTreeByPart(tree, "biz")
  return attachBizSkeletonHeadings(biz, sectionTitles, makeId)
}

export function buildBizOutlineFromReport(
  report: ParseReport | null | undefined,
  sectionTitles: (chapterTitle: string) => string[],
  makeId: () => string = defaultId,
): OutlineNode[] {
  return buildBizOutlineFromCatalog(readOutlineReqText(report), sectionTitles, makeId)
}

/** 把导入底稿的章节落成大纲树：商务章保留框架/原文（写入 description），技术章只留标题。 */
export function draftsToOutline(drafts: DraftChapter[], makeId: () => string = defaultId): OutlineNode[] {
  const roots: OutlineNode[] = []
  let current: OutlineNode | null = null
  for (const d of drafts ?? []) {
    const title = String(d.title ?? "").trim() || "未命名章"
    const level = d.level ?? 1
    const part = inferOutlinePart(title, current?.part)
    const description = part === "biz" ? clipFramework(d.content) : undefined
    if (level <= 1 || !current) {
      current = { id: makeId(), title, children: [], part, origin: "tender", ...(description ? { description } : {}) }
      roots.push(current)
    } else {
      current.children = current.children ?? []
      current.children.push({
        id: makeId(),
        title,
        children: [],
        ...(description ? { description } : {}),
      })
    }
  }
  return roots
}

/** 只保留来源文本作框架，截断过长正文；不改写、不补造。 */
export function clipFramework(content: string | null | undefined, max = 4000): string | undefined {
  // \u0000 剥离改走 split/join：no-control-regex 禁止正则字面量里的控制字符，语义不变
  const s = String(content ?? "").split("\u0000").join("").trim()
  if (!s) return undefined
  return s.length > max ? `${s.slice(0, max)}\n…` : s
}

export function nodeInScope(node: OutlineNode, scope: OutlineGenScope): boolean {
  if (scope === "both") return true
  if (scope === "biz") return node.part === "biz"
  return node.part !== "biz"
}

/**
 * 合并大纲。keep：只补入本范围内标题尚未存在的章，已有章（含正文对应大纲）一律保留。
 * replace：用 incoming 替换本范围内的顶层章，另一侧原样保留。
 */
export function mergeOutlineByScope(
  existing: OutlineNode[],
  incoming: OutlineNode[],
  scope: OutlineGenScope,
  mode: OutlineMergeMode,
): OutlineNode[] {
  const prev = existing ?? []
  const next = incoming ?? []
  if (mode === "replace") {
    if (scope === "both") return next.slice()
    const kept = prev.filter((n) => !nodeInScope(n, scope))
    const replaced = next.filter((n) => nodeInScope(n, scope))
    return scope === "biz" ? [...replaced, ...kept] : [...kept, ...replaced]
  }
  const seen = new Set(prev.map((n) => normalizeTitle(n.title)))
  const added = next.filter((n) => nodeInScope(n, scope) && !seen.has(normalizeTitle(n.title)))
  return added.length ? [...prev, ...added] : prev.slice()
}

export function outlineNeedsConfirm(existing: OutlineNode[], scope: OutlineGenScope): boolean {
  if (!existing.length) return false
  return existing.some((n) => nodeInScope(n, scope))
}

export function hasChapterBody(chapters: { content?: string }[] | null | undefined): boolean {
  return (chapters ?? []).some((c) => String(c.content ?? "").trim().length > 0)
}

/** 骨架文本是否只含占位、未编造实质承诺/价格/联系人 */
export function skeletonLooksPlaceholder(text: string): boolean {
  const s = String(text ?? "")
  if (!s.includes("【待填】")) return false
  // 不允许出现像真实填写值的金额或电话（占位说明里的「金额」「电话」字样可以有）
  if (/(?:人民币)?[¥￥]\s*\d/.test(s)) return false
  if (/1[3-9]\d{9}/.test(s)) return false
  return true
}
