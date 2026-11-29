/**
 * 知识库覆盖台账（P0-3，纯本地零 AI）。
 *
 * 要解决的问题：正文/主观材料/PPT 架构页以前「看起来像通用作文」——检索到了素材也不会说，
 * 没检索到更不会说，用户无法区分「有依据」和「模型自己编的」。
 *
 * 本模块只做三件事：
 *   · `buildKbGroundingLedger`：把一次检索的文档命中 / 知识原子命中 + 本次要响应的条款，
 *     压成一份可展示、可落库的台账（命中来源、覆盖了哪几条条款、未覆盖哪几条）；
 *   · `kbGroundingPromptBlock`：给模型的诚实写作规则——命中只能用于响应已列条款，
 *     未命中必须写【待填】/「需人工补写」，不得用通用套话填满；
 *   · `chapterKbGrounding`：把台账裁成可随章节 JSON 持久化的最小形态。
 *
 * 硬口径：
 *   · 台账里的来源只用「文档标题 + 小节路径 + 片段」，不写真实医院/项目名；
 *   · 库为空、检索失败、用户关闭素材注入，都如实记状态，**不假装检索过**；
 *   · 未命中就是未命中，不用「行业通用知识」冒充知识库覆盖。
 */
import { bigramScore } from "./deviationClauseTree"
import type { RequirementClause } from "./bidTypes"

export type KbGroundingStatus = "hit" | "none" | "empty-library" | "error" | "skipped"

export const KB_GROUNDING_LABEL: Record<KbGroundingStatus, string> = {
  hit: "知识库已命中",
  none: "知识库未覆盖",
  "empty-library": "知识库为空",
  error: "知识库检索失败",
  skipped: "本次未检索知识库",
}

/** 一条可展示的来源 */
export type KbGroundingSource = {
  /** 文档/笔记标题（脱敏展示，只用标题本身） */
  title: string
  /** 命中块的小节路径（有则带） */
  headingPath?: string
  /** 片段摘要（≤220 字） */
  snippet: string
  /** 该来源能对上的条款编号（无编号时为空） */
  clauseNos: string[]
}

/** 可随章节 JSON 持久化的最小台账 */
export type ChapterKbGrounding = {
  status: KbGroundingStatus
  sources: { title: string; headingPath?: string; snippet: string; clauseNos: string[] }[]
  /** 本次要响应但知识库没覆盖的条款编号（无编号时用「第N条」） */
  uncoveredClauseNos: string[]
  /**
   * 本次**被来源覆盖到**的条款编号。
   *
   * 为什么要落库：原来只存「未覆盖」，界面只能显示「命中 2 条来源、覆盖 1/2 条」这种计数，
   * 用户无法知道「命中的到底是哪一条条款」。落库后可以和条款树/偏离表按编号对照。
   */
  coveredClauseNos: string[]
  /** 一句话结论（界面直接展示） */
  note: string
}

export type KbGroundingLedger = ChapterKbGrounding & {
  /** 检索语句（供排障/报告，不展示给客户） */
  query: string
  /** 库内可用文档数（null = 没查） */
  librarySize: number | null
  /** 覆盖到的条款编号 */
  coveredClauseNos: string[]
}

export const KB_COVER_MIN_SCORE = 0.22
export const KB_MAX_SOURCES = 6
const SNIPPET_MAX = 220

/** 条款展示编号：无编号时用「第N条」 */
function clauseLabel(c: Pick<RequirementClause, "no" | "id">, index: number): string {
  const no = (c.no ?? "").trim()
  return no || `第${index + 1}条`
}

function clip(s: string, n = SNIPPET_MAX): string {
  const t = String(s ?? "").replace(/\s+/g, " ").trim()
  return t.length > n ? `${t.slice(0, n)}…` : t
}

export type KbRawDocHit = { title: string; headingPath?: string; snippet: string }
export type KbRawAtomHit = { title: string; body: string; sourceQuote?: string }

export type BuildKbLedgerInput = {
  query: string
  /** 库内文档数；0 = 空库；null = 没查（如素材注入关闭） */
  librarySize: number | null
  docHits?: KbRawDocHit[]
  atomHits?: KbRawAtomHit[]
  /** 本次要响应的条款（用于判断「知识库覆盖了哪几条」） */
  clauses?: readonly RequirementClause[]
  /** 检索抛错时的错误信息（有值即判 error，不把失败当空库） */
  error?: string | null
}

/**
 * 生成台账。
 *
 * 条款覆盖判定：来源文本（标题 + 小节 + 片段）与该条款原文的 bigram 重合度 ≥ 阈值即算覆盖。
 * 这个判据与正文覆盖自检（clauseCoverageAudit）同源，避免两处口径不同。
 */
export function buildKbGroundingLedger(input: BuildKbLedgerInput): KbGroundingLedger {
  const clauses = (input.clauses ?? []).filter((c) => String(c.text ?? "").trim())
  const docs = (input.docHits ?? []).filter((h) => (h.title ?? "").trim() || (h.snippet ?? "").trim())
  const atoms = (input.atomHits ?? []).filter((h) => (h.title ?? "").trim() || (h.body ?? "").trim())

  const sources: KbGroundingSource[] = []
  for (const h of docs) {
    if (sources.length >= KB_MAX_SOURCES) break
    const text = `${h.title ?? ""} ${h.headingPath ?? ""} ${h.snippet ?? ""}`
    sources.push({
      title: (h.title ?? "").trim() || "未命名笔记",
      ...(h.headingPath ? { headingPath: h.headingPath } : {}),
      snippet: clip(h.snippet ?? ""),
      clauseNos: clauses
        .filter((c) => bigramScore(c.text, text) >= KB_COVER_MIN_SCORE)
        .map((c, i) => clauseLabel(c, i)),
    })
  }
  for (const h of atoms) {
    if (sources.length >= KB_MAX_SOURCES) break
    const text = `${h.title ?? ""} ${h.body ?? ""} ${h.sourceQuote ?? ""}`
    sources.push({
      title: (h.title ?? "").trim() || "知识原子",
      snippet: clip(h.body ?? ""),
      clauseNos: clauses
        .filter((c) => bigramScore(c.text, text) >= KB_COVER_MIN_SCORE)
        .map((c, i) => clauseLabel(c, i)),
    })
  }

  const covered = new Set(sources.flatMap((s) => s.clauseNos))
  const coveredClauseNos = clauses.map((c, i) => clauseLabel(c, i)).filter((n) => covered.has(n))
  const uncoveredClauseNos = clauses.map((c, i) => clauseLabel(c, i)).filter((n) => !covered.has(n))

  const status: KbGroundingStatus = input.error
    ? "error"
    : input.librarySize === null
      ? "skipped"
      : input.librarySize === 0
        ? "empty-library"
        : sources.length
          ? "hit"
          : "none"

  const note = noteFor(status, sources.length, coveredClauseNos.length, clauses.length, input.error)

  return {
    status,
    query: (input.query ?? "").slice(0, 200),
    librarySize: input.librarySize,
    sources: sources.slice(0, KB_MAX_SOURCES),
    coveredClauseNos,
    uncoveredClauseNos,
    note,
  }
}

function noteFor(
  status: KbGroundingStatus,
  sourceCount: number,
  coveredCount: number,
  clauseCount: number,
  error?: string | null,
): string {
  switch (status) {
    case "hit":
      return clauseCount
        ? `知识库命中 ${sourceCount} 条来源，覆盖 ${coveredCount}/${clauseCount} 条条款${coveredCount < clauseCount ? "；其余条款需人工补写或标【待填】" : ""}`
        : `知识库命中 ${sourceCount} 条来源，可引用并标注来源`
    case "none":
      return clauseCount
        ? `知识库未覆盖：本次检索没有命中可引用资料（${clauseCount} 条条款需人工补写或标【待填】）`
        : "知识库未覆盖：本次检索没有命中可引用资料"
    case "empty-library":
      return "知识库为空：没有可引用资料，相关段落需人工补写或标【待填】"
    case "error":
      return `知识库检索失败${error ? `（${clip(error, 60)}）` : ""}：不视为已覆盖，相关段落需人工核对`
    case "skipped":
      return "本次未检索知识库（素材注入已关闭）：不得用通用套话填满，缺依据处标【待填】"
  }
}

/**
 * 给模型的诚实写作规则块。
 *
 * 命中：只允许把来源用于响应已列条款；来源里即使有更多能力，也不得写进招标未要求的范围。
 * 未命中/空库/失败：明确要求标【待填】或「需人工补写」，禁止用通用套话凑篇幅。
 */
export function kbGroundingPromptBlock(ledger: KbGroundingLedger | null | undefined): string {
  if (!ledger) return ""
  const where = "本章/本节"
  if (ledger.status === "hit") {
    const lines = ledger.sources.map((s, i) => {
      const src = s.headingPath ? `《${s.title}》 · ${s.headingPath}` : `《${s.title}》`
      const cl = s.clauseNos.length ? `（可用于响应：${s.clauseNos.join("、")}）` : "（未对上具体条款，仅作背景参考）"
      return `[${i + 1}] ${src}${cl}\n${s.snippet}`
    })
    return [
      "【知识库检索结果（生成前已按本章/本节与条款检索，命中如下）】",
      ...lines,
      "",
      "知识库使用硬规则：",
      "1. 来源里的产品能力、模块名、指标、案例只能用于响应上面已列出的条款；条款没要求的建设内容、模块、服务承诺、人与工期一律不写；",
      "2. 来源与招标原文冲突时以招标原文为准；来源没写的具体数值不要补，缺依据处写【待填】或「需人工补写」；",
      `3. ${where}没对上来源的条款，不得用通用套话写满——明确标【待填】/「需人工补写」，让评标专家看出这是待补项；`,
      "4. 正文不要出现「知识库」「素材」「来源文档」等字样（来源只在工作台界面展示）。",
    ].join("\n")
  }
  const head =
    ledger.status === "empty-library"
      ? "【知识库为空（生成前已检索）】"
      : ledger.status === "error"
        ? "【知识库检索失败（生成前已尝试）】"
        : ledger.status === "skipped"
          ? "【本次未检索知识库（素材注入已关闭）】"
          : "【知识库未覆盖（生成前已按本章/本节与条款检索，没有命中）】"
  const uncovered = ledger.uncoveredClauseNos.length
    ? `未覆盖条款：${ledger.uncoveredClauseNos.join("、")}。`
    : ""
  return [
    head,
    uncovered,
    "硬规则：不得用通用行业套话、虚构的产品能力或案例把篇幅写满；缺依据的段落写【待填】或「需人工补写」，并保持与招标原文一致。",
    "不要写「知识库」「素材」等字样；不要因为缺资料而扩大或缩小招标要求的响应范围。",
  ]
    .filter(Boolean)
    .join("\n")
}

/** 台账 → 可随章节 JSON 持久化的最小形态（去掉 query/librarySize 这类排障字段） */
export function chapterKbGrounding(ledger: KbGroundingLedger | null | undefined): ChapterKbGrounding | null {
  if (!ledger) return null
  return {
    status: ledger.status,
    sources: ledger.sources.map((s) => ({
      title: s.title,
      ...(s.headingPath ? { headingPath: s.headingPath } : {}),
      snippet: s.snippet,
      clauseNos: s.clauseNos,
    })),
    uncoveredClauseNos: ledger.uncoveredClauseNos,
    coveredClauseNos: ledger.coveredClauseNos,
    note: ledger.note,
  }
}

/**
 * 多段（章 + 各小节）台账合并成章级台账：
 * 来源按「标题 + 小节」去重，未覆盖条款取各段未覆盖的并集再扣掉任一段覆盖过的条款。
 */
export function mergeKbGrounding(ledgers: readonly KbGroundingLedger[]): KbGroundingLedger | null {
  const list = (ledgers ?? []).filter(Boolean)
  if (!list.length) return null
  if (list.length === 1) return list[0]
  const seen = new Set<string>()
  const sources: KbGroundingSource[] = []
  for (const l of list) {
    for (const s of l.sources) {
      const key = `${s.title}|${s.headingPath ?? ""}`
      if (seen.has(key)) continue
      seen.add(key)
      sources.push(s)
    }
  }
  const covered = new Set(list.flatMap((l) => l.coveredClauseNos))
  const uncovered = new Set(list.flatMap((l) => l.uncoveredClauseNos).filter((n) => !covered.has(n)))
  const status: KbGroundingStatus = sources.length
    ? "hit"
    : list.some((l) => l.status === "error")
      ? "error"
      : list.some((l) => l.status === "empty-library")
        ? "empty-library"
        : list.every((l) => l.status === "skipped")
          ? "skipped"
          : "none"
  // 口径：note 的「N 条来源」必须与真正落库 / 注入模型的条数一致。
  // 去重后可能超过 KB_MAX_SOURCES，截断后就只剩 6 条；若仍按截断前的总数报数，
  // 界面会出现「命中 10 条来源」与徽标「6 条来源」并列，且夸大了真正参与生成的来源数。
  // 超出部分如实写「另有 N 条来源未列出」，不隐去。
  const kept = sources.slice(0, KB_MAX_SOURCES)
  const hidden = sources.length - kept.length
  const baseNote = noteFor(status, kept.length, covered.size, covered.size + uncovered.size)
  const merged: KbGroundingLedger = {
    status,
    query: list.map((l) => l.query).filter(Boolean).slice(0, 3).join(" | "),
    librarySize: list.find((l) => l.librarySize !== null)?.librarySize ?? null,
    sources: kept,
    coveredClauseNos: [...covered],
    uncoveredClauseNos: [...uncovered],
    note: hidden > 0 ? `${baseNote}（另有 ${hidden} 条来源未列出）` : baseNote,
  }
  return merged
}

/**
 * 台账 note 里的「命中 N 条来源」与实际列出的来源条数对齐。
 *
 * 为什么需要：note 在合并/落库时算，存量台账可能记的是合并前总数（如 10 条），
 * 而真正落库、真正参与生成的只有 KB_MAX_SOURCES 条（如 6 条）。直接展示会造成
 * 「左边说 10 条、展开只数出 6 条」的口径分裂，所以按实际条数改写并说明差额。
 */
export function syncNoteSourceCount(note: string, actualCount: number): string {
  const m = note.match(/命中 (\d+) 条来源/)
  if (!m) return note
  const stated = Number(m[1])
  if (stated === actualCount) return note
  const rest = note.replace(/另有 \d+ 条来源未列出/, "").replace(/（\s*）/g, "")
  const fixed = rest.replace(/命中 (\d+) 条来源/, `命中 ${actualCount} 条来源`)
  return stated > actualCount ? `${fixed}（另有 ${stated - actualCount} 条来源未列出）` : fixed
}

/** 章节落库前把台账挂上去（不动其余字段） */
export function withKbGrounding<T extends object>(
  chapter: T,
  ledger: KbGroundingLedger | null | undefined,
): T & { kb_grounding?: ChapterKbGrounding } {
  const compact = chapterKbGrounding(ledger)
  return compact ? { ...chapter, kb_grounding: compact } : chapter
}
