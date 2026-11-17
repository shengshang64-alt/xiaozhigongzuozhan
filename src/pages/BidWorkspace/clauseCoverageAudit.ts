/**
 * 技术条款覆盖自检（R303，纯本地零 AI）。
 *
 * 实测背景（厦门市妇幼保健院 HIS 维保）：36 条技术条款里，
 *  · 28 条属「2.x 维保范围 / 3.x 服务要求」——能被章节标题匹配到，正文覆盖率 25/28；
 *  · 8 条属「4.x 技术响应要求」（4.1 制定服务方案、4.3 明确投入人员、4.4 社保证明…）——
 *    **一章都对不上**，因为它们是「全篇通用约束」而不是某个功能模块的要求。
 *
 * 旧实现的两个问题：
 *  ① `mapClausesToChapters` 每章上限 15 条，超出静默丢弃，且 4.x 这类条款在
 *     `assignClausesToChapters` 相似度匹配里对不上任何章 → 永远不进任何章的 prompt；
 *  ② 没有任何地方告诉用户「这 8 条没人接」。用户在 ④ 看到「已写 10/15 章」，
 *     以为写完了，其实招标要求里有 8 条从头到尾没有响应过。
 *
 * 本模块只做三件事（都不调模型、不改数据）：
 *  · `classifyClauseCoverage`：逐条判定「已响应 / 疑似覆盖 / 未响应」；
 *  · `globalClauseBlock`：把「无章可归的通用条款」组装成**全章注入块**（每章都带）；
 *  · `coverageSummary`：给人看的一句话结论。
 */
import { bigramScore } from "./deviationClauseTree"
import type { RequirementClause } from "./bidTypes"

export type ClauseCoverageState = "covered" | "weak" | "missing"

export type ClauseCoverageRow = {
  id: string
  /** 招标原编号（4.1 / 2.1.1）；无编号为空串 */
  no: string
  /** 条款原文（已压缩空白） */
  text: string
  /** 条款所属来源章节（2 项目维保范围 / 4 技术响应要求） */
  source: string
  state: ClauseCoverageState
  /** 命中的正文所在章标题（未命中为空串） */
  hitChapter: string
  /** 最高相关度（0-1，供排序与人工判断） */
  score: number
}

/** 判定阈值：≥ strong 视为已响应；≥ weak 视为疑似覆盖需人确认；否则未响应 */
export const COVERAGE_STRONG = 0.34
export const COVERAGE_WEAK = 0.18

/** 条款正文里去掉编号，只留实质内容（编号本身在正文里出现不算响应） */
function clauseBodyNoNo(text: string): string {
  return String(text ?? "")
    .replace(/^\s*\d+(?:\.\d+)*\s*[、.．)）]?\s*/, "")
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * 逐条判定技术条款在投标正文里的覆盖情况。
 *
 * @param clauses 技术条款（来自 resolveDeviationClauseTree 或同源编号树）
 * @param chapters 章节（title + content）
 */
export function classifyClauseCoverage(
  clauses: readonly RequirementClause[],
  chapters: readonly { title?: string; content?: string }[],
): ClauseCoverageRow[] {
  const usable = (chapters ?? []).filter((c) => (c.content ?? "").trim().length > 0)
  return (clauses ?? []).map((c) => {
    const body = clauseBodyNoNo(c.text)
    let best = { score: 0, chapter: "" }
    for (const ch of usable) {
      const content = (ch.content ?? "").trim()
      if (!content) continue
      // 按句比对取最高分：整章比对会被长度稀释，条款只要有一句对应上就算响应
      let localBest = 0
      for (const sent of content.split(/(?<=[。；！？\n])/)) {
        const s = BigramNormalizeSent(sent)
        if (s.length < 8) continue
        const sc = bigramScore(body, s)
        if (sc > localBest) localBest = sc
      }
      if (localBest > best.score) best = { score: localBest, chapter: (ch.title ?? "").trim() }
    }
    const state: ClauseCoverageState =
      best.score >= COVERAGE_STRONG ? "covered" : best.score >= COVERAGE_WEAK ? "weak" : "missing"
    return {
      id: c.id,
      no: c.no ?? "",
      text: String(c.text ?? "").replace(/\s+/g, " ").trim(),
      source: c.source ?? "",
      state,
      hitChapter: state === "missing" ? "" : best.chapter,
      score: Math.round(best.score * 100) / 100,
    }
  })
}

/** 句子规整（只压空白，不做别的，避免影响 bigram） */
function BigramNormalizeSent(s: string): string {
  return String(s ?? "").replace(/\s+/g, " ").trim()
}

export type CoverageSummary = {
  total: number
  covered: number
  weak: number
  missing: number
  /** 未响应/疑似覆盖的行（按分数升序：最可能没写的在前） */
  gaps: ClauseCoverageRow[]
}

export function coverageSummary(rows: readonly ClauseCoverageRow[]): CoverageSummary {
  const list = rows ?? []
  const gaps = list
    .filter((r) => r.state !== "covered")
    .sort((a, b) => a.score - b.score)
  return {
    total: list.length,
    covered: list.filter((r) => r.state === "covered").length,
    weak: list.filter((r) => r.state === "weak").length,
    missing: list.filter((r) => r.state === "missing").length,
    gaps,
  }
}

/** 给人看的一句话结论（面板/提示条用） */
export function coverageSummaryText(s: CoverageSummary): string {
  if (!s.total) return "未抽到技术条款"
  if (!s.weak && !s.missing) return `技术条款 ${s.total} 条已全部在正文中有落点`
  return (
    `技术条款 ${s.total} 条：已响应 ${s.covered} 条` +
    (s.weak ? `、疑似覆盖 ${s.weak} 条（需人工确认）` : "") +
    (s.missing ? `、**未响应 ${s.missing} 条**` : "")
  )
}

/**
 * 识别「无章可归的通用条款」——每一条都对不上具体章节，但整份方案都必须遵守。
 *
 * 典型样本：4.1「应根据服务要求制定相应的服务方案」、4.3「应明确投入的管理人员、
 * 服务人员、技术人员等信息并提供佐证材料」、4.4「人员社保证明」。
 * 这类条款的共性：条文里出现「本项目 / 全篇 / 响应文件 / 根据服务要求」这类全篇性措辞，
 * 且相似度对不上任何单章。
 *
 * @returns 需要**每章都注入**的条款（最多 limit 条，避免 prompt 膨胀）
 */
export function globalClauseBlock(
  rows: readonly ClauseCoverageRow[],
  opts?: { limit?: number },
): string {
  const limit = Math.max(1, opts?.limit ?? 8)
  const globalish =
    /(本项目|全篇|响应文件|根据服务要求|投标文件|整体|统一|管理人员|服务人员|技术人员|社保|证明材料|报价)/
  const picked = (rows ?? [])
    .filter((r) => r.state !== "covered" && globalish.test(r.text))
    .slice(0, limit)
  if (!picked.length) return ""
  return [
    "【招标通用约束条款（不属于某一功能模块，但整份技术方案都必须体现）】",
    ...picked.map((r) => `- ${r.no ? `[${r.no}] ` : ""}${r.text}`),
    "写作要求：以上条款是全篇性要求，本章也必须体现其中与本章主题相关的部分（例如人员投入、佐证材料、报价口径）；不得因为「不属于本章功能范围」而完全不提。",
  ].join("\n")
}
