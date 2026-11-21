// ---------------------------------------------------------------------------
// 同主题纯文字页的「建议合并」提示（P0-2，纯函数零 AI）。
//
// 为什么需要：页型达标率的根治问题是**同主题拆成多页纯文字**——模型常把一个论点拆成
// 「现状 A / 现状 B / 现状 C」三四页 bullets，纯文字页超额就是这么来的。旧配额校正
// 曾试图把它们硬改成对照表（已废），正确做法是合并成一页。
//
// 口径（刻意保守）：
//   · **只提示，不自动合并**——合并要删页，删错比不删更糟；页面上有现成的「删除页」按钮，
//     用户看完理由自己动手；
//   · 只考虑**相邻**的两页纯文字：隔页合并会打乱叙事顺序，风险高于收益；
//   · 相似度用 deviationClauseTree.bigramScore（全仓同一把尺子），阈值取高不取低；
//   · 有可视化载体（图示/图表/配图）的页不参与——它们不是「纯文字墙」；
//   · 缺项页不参与——那是要补素材的页，不是要合并的页。
// ---------------------------------------------------------------------------

import { bigramScore } from "@/pages/BidWorkspace/deviationClauseTree"

/**
 * 参与判定的最小页面结构：`Slide`（生成后）与 `SlidePlan`（大纲确认步）都满足，
 * 所以大纲确认步和结构自检面板可以共用同一套合并候选判定。
 */
export type MergeablePage = {
  title?: string
  /** 大纲确认步的 SlidePlan 只有意图说明没有正文要点（normalizeSlidePlan 白名单式归一化） */
  intent?: string
  bullets?: readonly string[]
  notes?: string
  kind?: string
  figures?: readonly unknown[]
  chart?: unknown
  kpi?: readonly unknown[]
  image?: string
}

/** 相似度阈值：标题+首条要点的 bigram 重合度达到此值才算「同主题」 */
export const MERGE_SIMILARITY_MIN = 0.42

/** 缺项页正文固定文案（GAP_SLIDE_BODY 的判据副本，避免引入 standardChaptersToDeckPlan 的模型依赖） */
const GAP_BODY_HEAD = "知识库暂无足够依据"

export type MergeSuggestion = {
  /** 两页的 0 基下标（紧邻，j = i + 1） */
  firstIndex: number
  secondIndex: number
  firstTitle: string
  secondTitle: string
  /** 相似度（0-1，两位小数） */
  score: number
  /** 给用户看的理由 */
  reason: string
}

function isMergeable(s: MergeablePage): boolean {
  const kind = s.kind ?? "bullets"
  if (kind !== "bullets") return false
  if (s.figures?.length || s.chart || s.kpi?.length || s.image) return false
  const text = `${s.notes ?? ""}${(s.bullets ?? []).join("")}${s.intent ?? ""}`
  if (text.includes(GAP_BODY_HEAD)) return false
  // deck 侧的 Slide 靠 bullets 判「有实质内容」；大纲确认步的 SlidePlan 没有 bullets
  // （normalizeSlidePlan 白名单式归一化），靠 intent 说明参与——否则合并建议在大纲步永远不触发。
  const hasBullet = (s.bullets ?? []).some((b) => (b ?? "").trim())
  const hasIntent = (s.intent ?? "").trim() !== ""
  return hasBullet || hasIntent
}

/** 参与相似度比对的页面文本（标题 + 意图 + 要点，压空白） */
function pageText(s: MergeablePage): string {
  return [s.title ?? "", s.intent ?? "", ...(s.bullets ?? [])].filter(Boolean).join(" ").replace(/\s+/g, " ").trim()
}

/**
 * 找出「相邻两页同主题纯文字」的合并候选。
 *
 * @param slides 整册页面（按当前顺序）
 * @param limit 最多返回几条（默认 3，避免刷屏）
 */
export function suggestMergeCandidates(slides: readonly MergeablePage[] | null | undefined, limit = 3): MergeSuggestion[] {
  const list = slides ?? []
  const out: MergeSuggestion[] = []
  for (let i = 0; i + 1 < list.length && out.length < limit; i += 1) {
    const a = list[i]
    const b = list[i + 1]
    if (!isMergeable(a) || !isMergeable(b)) continue
    const score = bigramScore(pageText(a), pageText(b))
    if (score < MERGE_SIMILARITY_MIN) continue
    out.push({
      firstIndex: i,
      secondIndex: i + 1,
      firstTitle: (a.title ?? "").trim() || `第 ${i + 1} 页`,
      secondTitle: (b.title ?? "").trim() || `第 ${i + 2} 页`,
      score: Math.round(score * 100) / 100,
      reason: `两页标题与要点高度同主题（相似度 ${(score * 100).toFixed(0)}%），合并成一页比拆成两页纯文字更有说服力；页面上有「删除页」按钮，合并后手动删掉多余那页即可`,
    })
  }
  return out
}

/** 一句话结论（配额条直接展示） */
export function mergeSuggestionsSummary(list: readonly MergeSuggestion[]): string {
  const n = list?.length ?? 0
  if (!n) return ""
  const pair = list[0]
  return `第 ${pair.firstIndex + 1}/${pair.secondIndex + 1} 页（${pair.firstTitle} / ${pair.secondTitle}）高度同主题${n > 1 ? `，另有 ${n - 1} 组` : ""}——建议合并成一页再生成`
}
