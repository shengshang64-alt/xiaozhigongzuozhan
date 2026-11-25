// bidVersionDiff.ts — 标书版本对比（章节级差异报告）
//
// 缘起（2026-11-17）：标书工作台已有 bid_stage_snapshots 通道留档历次成果，但只能「恢复某版」，
// 没有「这一版和上一版到底改了什么」。改稿多轮后，改错了只能靠人眼回溯，也无法回答
// 「这版比投标前删了哪些承诺」「金额/工期改过没有」这类复盘问题。
//
// 设计原则：
// 1. **纯函数**，不碰网络、不碰 React——快照 payload 传进来，差异报告出去，好测也好复用；
// 2. **按 node_id 对齐章节**，不按标题对齐：标题可以被改写，node_id 是稳定身份。
//    标题变了记「标题变更」，不会误报成「删一章 + 加一章」；
// 3. **数字变化单独拎出来**：正文改了哪些字是次要的，金额/工期/数量改了才是要人复核的（照
//    「格式对了不等于内容对了」的口径，关键数据必须能被单独指出来）；
// 4. 只产出**事实**，不下「改得好不好」的结论——评标判断留给人。

import type { Chapter } from "@/pages/SolutionStudio/solutionTypes"

/** 单个章节的变更类型 */
export type ChapterChangeKind = "added" | "removed" | "modified" | "unchanged"

/** 正文里被改动的一处数字（金额/工期/数量/比例等） */
export interface NumericChange {
  /** 旧值原文，如 "1200000"；该数字为新增时为空串 */
  before: string
  /** 新值原文；该数字被删除时为空串 */
  after: string
  /** 命中的上下文片段（约 20 字），便于人定位 */
  context: string
  /**
   * 变化类型：
   *   value  = 同一位置的数字被改值（30 天 → 45 天）——**最需要人复核**
   *   added  = 新增的数字（扩写时引入的指标/参数）
   *   removed= 被删掉的数字
   */
  kind: "value" | "added" | "removed"
}

/** 单个章节的差异 */
export interface ChapterDiff {
  nodeId: string
  /** 采用新版本标题（新增/未变）或旧版本标题（删除） */
  title: string
  kind: ChapterChangeKind
  /** 变更前的标题（仅标题改动时给出） */
  titleBefore?: string
  /** 章归属（biz/tech），仅当两侧不一致时给出 */
  partBefore?: string
  partAfter?: string
  /** 正文字数变化：after - before（未变章为 0） */
  charDelta: number
  /** 正文字符数（便于 UI 直接展示「从 X 字到 Y 字」） */
  charBefore: number
  charAfter: number
  /** 小节标题的增删（sections 数组的集合差） */
  sectionsAdded: string[]
  sectionsRemoved: string[]
  /** 正文里的数字变化（最多 20 条，防报告膨胀） */
  numericChanges: NumericChange[]
  /** 新增/删除章被截取的一段正文预览（约 120 字） */
  preview: string
}

/** 整体差异报告 */
export interface VersionDiffReport {
  /** 两个版本各自的标题（快照 label），供报告抬头使用 */
  labelBefore: string
  labelAfter: string
  /** 参与比对的章数 */
  totalBefore: number
  totalAfter: number
  chapters: ChapterDiff[]
  /**
   * 无法对比的原因（有值 = 报告不成立，UI 应展示原因而不是空报告）。
   *
   * 场景：两条都是「单章正文」快照但 chapter_id 不同——它们是**两个不同的章节**。
   * 拿它们算「新增 1 + 删除 1」在数学上没错、在业务上毫无意义（用户要看的是「同一章改了啥」），
   * 还会让人误以为「这章被删了」。这种情况必须明说。
   */
  blockedReason: string | null
  /** 汇总计数 */
  summary: {
    added: number
    removed: number
    modified: number
    unchanged: number
    /** 有数字变化的章数（比 modified 更值得看） */
    withNumericChange: number
    totalCharDelta: number
  }
}

const PREVIEW_LEN = 120
const MAX_NUMERIC_CHANGES = 20
/** 数字上下文取改动位置前后各这么多字 */
const NUMERIC_CONTEXT_PAD = 12
/**
 * 「改值」的可信阈值：只对**同一语义位置的数字**报改值，靠相似度判断。
 *
 * 实测（2026-11-17，真实库「服务承诺函」4 版）：LCS 对齐后若直接把未匹配段两两配对，
 * 会产出 `6 → 199`、`2026 → 1`、`14 → 8` 这类明显错位的「改值」——它们其实是
 * 「旧版某处的 6 被删、新版别处的 199 被加」，LCS 把它们挤到了同一个未匹配段里。
 * 这种噪声会淹没真正的改值（30 天 → 45 天），让人不再信任报告。
 *
 * 判据：两个数字若「相等、或一方是另一方的前缀/倍数关系」才可能同源；量化指标要求同量级
 * （数量级相差 > 100 倍的一律视为不同位置的数字，不报改值）。宁可漏报存疑项，
 * 也不让报告被假改值污染——漏掉的会在「新增/删除」里如实出现，人仍能看见。
 */
function plausibleSameSlot(before: string, after: string): boolean {
  const a = Number(before)
  const b = Number(after)
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return false
  const hi = Math.max(a, b)
  const lo = Math.min(a, b)
  return hi / lo <= 100
}

/**
 * 两个数字是否处在「相近的上下文」里——同位置改值的最强判据。
 *
 * 实测动机：「服务承诺函」改稿里残留的 `8 → 1`、`36 → 1` 这类假改值，量级过滤挡不住
 * （8 和 1 只差 8 倍），但它们所在句子完全不同（「每月巡检 8 次」vs「第 1 条承诺」）。
 * 真正的改值（30 天 → 45 天）前后文几乎一致，只差了那一个数字。所以比较两侧数字
 * 的**邻域文字**：把数字本身抹掉后，两段邻域按字符重合度打分，低于阈值就不认。
 *
 * 阈值 0.35 是实测标定：真实改值（30→45 天）邻域重合度普遍 > 0.5；
 * 跨句子错配普遍 < 0.15。取中间值留出容错，宁可漏报也不制造假改值。
 */
const NEIGHBOR_CHARS = 16
const MIN_NEIGHBOR_SIMILARITY = 0.35

function neighborSimilarity(beforeText: string, beforeTok: string, afterText: string, afterTok: string): number {
  const ctxOf = (text: string, tok: string) => {
    const idx = text.indexOf(tok)
    if (idx < 0) return ""
    const start = Math.max(0, idx - NEIGHBOR_CHARS)
    const end = Math.min(text.length, idx + tok.length + NEIGHBOR_CHARS)
    return text.slice(start, end).replace(tok, "\u0000")
  }
  const x = ctxOf(beforeText, beforeTok)
  const y = ctxOf(afterText, afterTok)
  if (!x || !y) return 0
  // 用「字符出现次数向量的余弦相似度」，对插入/删除不敏感，比编辑距离更适合长短不一的句子
  const count = (s: string) => {
    const m = new Map<string, number>()
    for (const ch of s) m.set(ch, (m.get(ch) ?? 0) + 1)
    return m
  }
  const cx = count(x)
  const cy = count(y)
  let dot = 0
  for (const [ch, n] of cx) dot += n * (cy.get(ch) ?? 0)
  const norm = (m: Map<string, number>) => Math.sqrt([...m.values()].reduce((s, v) => s + v * v, 0))
  const denom = norm(cx) * norm(cy)
  return denom === 0 ? 0 : dot / denom
}

/** 从快照 payload 里取章节数组；结构不对一律当空（快照可能只有检查报告，没有 chapters） */
export function chaptersFromPayload(payload: Record<string, unknown> | null | undefined): Chapter[] {
  const raw = payload?.chapters
  if (!Array.isArray(raw)) return []
  return raw.filter((c): c is Chapter => !!c && typeof c === "object" && typeof (c as Chapter).node_id === "string")
}

/**
 * 把快照 payload 归一成「章节列表」，兼容现网两种真实形态。
 *
 * 实测 2026-11-17 的真实库（200 条快照）只有两种 payload：
 *   ① 章节正文单章快照：`{ chapter_id, title, content }`——**绝大多数**（139/200 条）；
 *   ② 全量/大纲快照：`chapters` 数组（reset 备份）或 `outline` 节点树。
 * 最初的实现只认 ② 的 `chapters`，结果在真实数据上「对比两版」永远显示「没有章节正文」——
 * 功能看着在、实际全不可用。故这里把 ① 也转成单元素章节数组，两种形态统一进 diff。
 *
 * `chapter_id` 就是 Chapter.node_id 的稳定身份，直接沿用，保证跨版本能对齐同一章。
 */
export function chaptersOfSnapshot(payload: Record<string, unknown> | null | undefined): Chapter[] {
  const arr = chaptersFromPayload(payload)
  if (arr.length > 0) return arr
  const p = payload ?? {}
  const id = p.chapter_id
  if (typeof id === "string" && id.trim()) {
    return [
      {
        node_id: id,
        title: typeof p.title === "string" ? p.title : "",
        sections: [],
        content: typeof p.content === "string" ? p.content : "",
        gen_status: "done",
      } as Chapter,
    ]
  }
  return []
}

/**
 * 章节的展示标题。
 *
 * 真实数据的 title 常常为空（旧快照只存了 chapter_id + content），而正文首行就是「第13章 巡检方案」。
 * 标题空时退到正文首行，比 UI 上显示一长串 chapter_id 有用；都没有才标「（未命名章节）」。
 */
export function chapterDisplayTitle(ch: Chapter): string {
  const t = String(ch.title ?? "").trim()
  if (t) return t
  const firstLine = String(ch.content ?? "").split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0)
  if (firstLine) return firstLine.slice(0, 40)
  return "（未命名章节）"
}

/**
 * 正文归一：比对前抹平「纯排版差异」。
 *
 * 只做四件事，且都不改变语义：统一换行、去掉行尾空白、压缩连续空白、把连续空行压成单个换行。
 * 最后一条是必要的——同一段正文在编辑器里多敲一个空行、或被 Word 粘贴带进双换行，
 * 都会让「未改一章」误报成「改过」。段落间隔是排版，不是内容。
 *
 * 刻意**不**去掉标点或全半角——「。」改「；」在这种文档里是实质性改动（影响条款断句），
 * 抹掉就会漏报。宁可多报一点，让人自己判断。
 */
export function normalizeBodyText(text: string | null | undefined): string {
  return String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\u3000]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim()
}

/** 提取文本里的数字串（含小数、千分位逗号，保持原文可比对） */
const NUMBER_RE = /\d[\d,]*(?:\.\d+)?/g

/** 把一段正文里的数字按出现顺序抽出来 */
function extractNumbers(text: string): string[] {
  return (text.match(NUMBER_RE) ?? []).map((s) => s.replace(/,/g, ""))
}

/**
 * 数字串列表的最长公共子序列对齐。
 *
 * 返回「未变化」的数字下标对。用 LCS 而不是逐位比较的原因是实测踩到的：
 * 真实库「技术部分」第 1 版 8948 字 → 第 4 版 19841 字（页数补齐扩写），逐位比较时
 * 中段插入一个数字，后面所有数字全部错位，112 个数字被误报成「变化」——报告彻底不可用。
 * LCS 能识别出「这些是原有数字、那些是新增的」，只把真正改值的报出来。
 *
 * 复杂度 O(n×m)，n/m 是单章数字个数（实测最大 201），完全够用。
 */
function lcsPairs(a: string[], b: string[]): Array<[number, number]> {
  const n = a.length
  const m = b.length
  if (n === 0 || m === 0) return []
  // dp[i][j] = a[i..] 与 b[j..] 的 LCS 长度
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const pairs: Array<[number, number]> = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairs.push([i, j])
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++
    } else {
      j++
    }
  }
  return pairs
}

/**
 * 找两段正文里的数字变化。
 *
 * 先把两侧数字序列做 LCS 对齐（认出哪些是原有数字），未对齐的部分再按顺序两两配成
 * 「改值」/「新增」/「删除」三类。这样「扩写时新增了一堆数字」不会再污染成上百条假变化。
 */
export function diffNumbers(before: string, after: string): NumericChange[] {
  const a = extractNumbers(before)
  const b = extractNumbers(after)
  if (a.length === 0 && b.length === 0) return []

  const matched = lcsPairs(a, b)
  const changed: NumericChange[] = []

  // 沿 LCS 的匹配点切开，处理每段「未匹配区间」
  let ai = 0
  let bi = 0
  const flushSegment = (aEnd: number, bEnd: number) => {
    const aSeg = a.slice(ai, aEnd)
    const bSeg = b.slice(bi, bEnd)
    // 先按「疑似同位置」把两侧配对：量级相符的算改值，其余一律归为新增/删除。
    // 不按顺序硬配对的原因见 plausibleSameSlot 注释（会把无关数字凑成假改值）。
    const usedA = new Set<number>()
    const usedB = new Set<number>()
    for (let k = 0; k < bSeg.length && changed.length < MAX_NUMERIC_CHANGES; k++) {
      for (let j = 0; j < aSeg.length; j++) {
        if (usedA.has(j)) continue
        if (!plausibleSameSlot(aSeg[j], bSeg[k])) continue
        // 结构性序号（第6章/第199条/14.1 这类）变动不算业务数值改值，直接跳过配对
        if (isStructuralNumber(after, bSeg[k]) || isStructuralNumber(before, aSeg[j])) continue
        // 邻域上下文必须相近，否则是跨句子错配（8 次 vs 第 1 条），不是同位置改值
        if (neighborSimilarity(before, aSeg[j], after, bSeg[k]) < MIN_NEIGHBOR_SIMILARITY) continue
        changed.push({
          before: aSeg[j],
          after: bSeg[k],
          context: contextAround(after, bSeg[k]) || contextAround(before, aSeg[j]),
          kind: "value",
        })
        usedA.add(j)
        usedB.add(k)
        break
      }
    }
    // 余下的分别记为删除/新增
    for (let j = 0; j < aSeg.length && changed.length < MAX_NUMERIC_CHANGES; j++) {
      if (usedA.has(j)) continue
      changed.push({ before: aSeg[j], after: "", context: contextAround(before, aSeg[j]), kind: "removed" })
    }
    for (let k = 0; k < bSeg.length && changed.length < MAX_NUMERIC_CHANGES; k++) {
      if (usedB.has(k)) continue
      changed.push({ before: "", after: bSeg[k], context: contextAround(after, bSeg[k]), kind: "added" })
    }
  }
  for (const [pa, pb] of matched) {
    flushSegment(pa, pb)
    ai = pa + 1
    bi = pb + 1
  }
  flushSegment(a.length, b.length)
  return changed
}

/** 取某个数字串在文本中首次出现处的上下文片段 */
function contextAround(text: string, token: string): string {
  if (!token) return ""
  const idx = text.indexOf(token)
  if (idx < 0) return ""
  const start = Math.max(0, idx - NUMERIC_CONTEXT_PAD)
  const end = Math.min(text.length, idx + token.length + NUMERIC_CONTEXT_PAD)
  return text.slice(start, end).replace(/\n/g, " ").trim()
}

/**
 * 该数字是否是「章节/条款/条号」这类结构性序号（而不是业务数值）。
 *
 * 实测动机：真实库「服务承诺函」改稿里出现过 `6 → 199`、`14 → 1` 这种假改值，
 * 追查发现它们是「第6章」「第199条」「14.1」之类的**编号**——编号变动不代表承诺内容变了，
 * 报成「数字改值」只会制造噪音。业务数值（金额/工期/人数/比例）才会真正影响废标与报价。
 */
const STRUCTURAL_NUMBER_RE = /(?:第\s*)?(\d+(?:\.\d+)*)\s*(?:章|节|条|款|项|部分|页|行)|^(\d+(?:\.\d+)+)$/

function isStructuralNumber(text: string, token: string): boolean {
  if (!token) return false
  const idx = text.indexOf(token)
  if (idx < 0) return false
  // 取该数字连同前后紧邻的少量字符一起判断（避免把「第 6 章」拆开）
  const before = text.slice(Math.max(0, idx - 4), idx)
  const after = text.slice(idx + token.length, Math.min(text.length, idx + token.length + 4))
  return STRUCTURAL_NUMBER_RE.test(`${before}${token}${after}`)
}

/** 集合差：inB 中不在 inA 里的项（保持 inB 顺序、去重） */
function setDiff(inA: string[], inB: string[]): string[] {
  const setA = new Set(inA)
  const out: string[] = []
  const seen = new Set<string>()
  for (const x of inB) {
    if (setA.has(x) || seen.has(x)) continue
    seen.add(x)
    out.push(x)
  }
  return out
}

/** 取正文前 N 字作预览（换行压成空格，避免 UI 里撑开） */
function previewOf(text: string): string {
  return normalizeBodyText(text).slice(0, PREVIEW_LEN).replace(/\n/g, " ")
}

/** 这条 payload 是不是「单章正文」形态（有 chapter_id 且没有 chapters 数组） */
function isSingleChapterPayload(payload: Record<string, unknown> | null | undefined): boolean {
  const p = payload ?? {}
  return typeof p.chapter_id === "string" && String(p.chapter_id).trim() !== "" && !Array.isArray(p.chapters)
}

/**
 * 判断这两条快照是否根本没法对比，返回给人看的原因（可对比则返回 null）。
 *
 * 核心场景：两条都是单章正文快照，但 chapter_id 不同 —— 那是两个不同章节，
 * 算成「新增一章 + 删除一章」会让人误读成「这章被删了」。这种情况宁可拒绝并说清，也不给假报告。
 */
function explainIncomparable(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
  oldChapters: Chapter[],
  newChapters: Chapter[],
): string | null {
  // 一侧完全没有正文：不是「全量新增/删除」，而是选错了记录
  if (oldChapters.length === 0 && newChapters.length === 0) {
    return "两条记录里都没有章节正文，无法对比。请选「章节正文」类的记录，或含 chapters 的全量备份。"
  }
  if (oldChapters.length === 0 || newChapters.length === 0) {
    return "其中一条记录没有章节正文（多数是解析/检查/大纲类的留档），无法与另一条对比。请两条都选「章节正文」记录。"
  }
  // 两条都是单章快照，但章不同
  if (isSingleChapterPayload(before) && isSingleChapterPayload(after)) {
    const a = oldChapters[0]
    const b = newChapters[0]
    if (a.node_id !== b.node_id) {
      return `这是两个不同章节的留档（「${chapterDisplayTitle(a)}」与「${chapterDisplayTitle(b)}」），不是同一章的前后两版，无法对比。请选择同一章的两次留档。`
    }
  }
  return null
}

/**
 * 生成版本差异报告。
 *
 * 章节按 node_id 对齐。两条快照若都是「单章」形态（真实库的主流），则**只有 chapter_id 相同才有得比**；
 * 不同章之间给出 blockedReason 而不是硬算成「新增 1 + 删除 1」——后者会让人误读成「这章被删了」。
 */
export function diffBidVersions(
  before: { label?: string; payload: Record<string, unknown> | null | undefined },
  after: { label?: string; payload: Record<string, unknown> | null | undefined },
): VersionDiffReport {
  // 用 chaptersOfSnapshot 而非 chaptersFromPayload：真实快照多为「单章 {chapter_id,title,content}」形态
  const oldChapters = chaptersOfSnapshot(before.payload)
  const newChapters = chaptersOfSnapshot(after.payload)

  const blockedReason = explainIncomparable(before.payload, after.payload, oldChapters, newChapters)

  const oldMap = new Map(oldChapters.map((c) => [c.node_id, c]))
  const newMap = new Map(newChapters.map((c) => [c.node_id, c]))

  const diffs: ChapterDiff[] = []

  // 先按新版本顺序走一遍（新增/修改/未变），再补上只在旧版本里存在的（删除）
  for (const n of newChapters) {
    const o = oldMap.get(n.node_id)
    if (!o) {
      const body = normalizeBodyText(n.content)
      diffs.push({
        nodeId: n.node_id,
        title: chapterDisplayTitle(n),
        kind: "added",
        charDelta: body.length,
        charBefore: 0,
        charAfter: body.length,
        sectionsAdded: Array.isArray(n.sections) ? [...n.sections] : [],
        sectionsRemoved: [],
        numericChanges: [],
        preview: previewOf(n.content),
      })
      continue
    }

    const oldBody = normalizeBodyText(o.content)
    const newBody = normalizeBodyText(n.content)
    const oldSections = Array.isArray(o.sections) ? o.sections : []
    const newSections = Array.isArray(n.sections) ? n.sections : []
    const sectionsAdded = setDiff(oldSections, newSections)
    const sectionsRemoved = setDiff(newSections, oldSections)
    const titleChanged = (o.title ?? "") !== (n.title ?? "")
    const partChanged = (o.part ?? "") !== (n.part ?? "")
    const bodyChanged = oldBody !== newBody
    const changed = titleChanged || partChanged || bodyChanged || sectionsAdded.length > 0 || sectionsRemoved.length > 0

    if (!changed) {
      diffs.push({
        nodeId: n.node_id,
        title: chapterDisplayTitle(n),
        kind: "unchanged",
        charDelta: 0,
        charBefore: oldBody.length,
        charAfter: newBody.length,
        sectionsAdded: [],
        sectionsRemoved: [],
        numericChanges: [],
        preview: "",
      })
      continue
    }

    diffs.push({
      nodeId: n.node_id,
      title: chapterDisplayTitle(n) || chapterDisplayTitle(o),
      kind: "modified",
      ...(titleChanged ? { titleBefore: o.title ?? "" } : {}),
      ...(partChanged ? { partBefore: o.part ?? "", partAfter: n.part ?? "" } : {}),
      charDelta: newBody.length - oldBody.length,
      charBefore: oldBody.length,
      charAfter: newBody.length,
      sectionsAdded,
      sectionsRemoved,
      numericChanges: bodyChanged ? diffNumbers(oldBody, newBody) : [],
      preview: "",
    })
  }

  for (const o of oldChapters) {
    if (newMap.has(o.node_id)) continue
    const body = normalizeBodyText(o.content)
    diffs.push({
      nodeId: o.node_id,
      title: chapterDisplayTitle(o),
      kind: "removed",
      charDelta: -body.length,
      charBefore: body.length,
      charAfter: 0,
      sectionsAdded: [],
      sectionsRemoved: Array.isArray(o.sections) ? [...o.sections] : [],
      numericChanges: [],
      preview: previewOf(o.content),
    })
  }

  const summary = {
    added: diffs.filter((d) => d.kind === "added").length,
    removed: diffs.filter((d) => d.kind === "removed").length,
    modified: diffs.filter((d) => d.kind === "modified").length,
    unchanged: diffs.filter((d) => d.kind === "unchanged").length,
    withNumericChange: diffs.filter((d) => d.numericChanges.length > 0).length,
    totalCharDelta: diffs.reduce((sum, d) => sum + d.charDelta, 0),
  }

  return {
    labelBefore: String(before.label ?? ""),
    labelAfter: String(after.label ?? ""),
    totalBefore: oldChapters.length,
    totalAfter: newChapters.length,
    chapters: diffs,
    blockedReason,
    summary,
  }
}

/** 报告里「有实际变化」的章节（报告默认只展示这些，未变章折叠） */
export function changedChapters(report: VersionDiffReport): ChapterDiff[] {
  return report.chapters.filter((d) => d.kind !== "unchanged")
}

/**
 * 只看「改值」的数字（kind=value）。
 *
 * 这是整个报告里唯一必须人工过一遍的清单：30 天改成 45 天、500 万改成 480 万，
 * 这类改动会直接影响废标判定与报价，而「扩写时新增了多少个指标数字」不需要逐条核。
 */
export function valueChangedChapters(report: VersionDiffReport): ChapterDiff[] {
  return report.chapters.filter((d) => d.numericChanges.some((n) => n.kind === "value"))
}

/** 变更类型 → 中文标签（UI 与导出共用，避免两处措辞不一致） */
export const CHANGE_KIND_LABEL: Record<ChapterChangeKind, string> = {
  added: "新增",
  removed: "删除",
  modified: "修改",
  unchanged: "未变",
}
