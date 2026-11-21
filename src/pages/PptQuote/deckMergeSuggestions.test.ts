// P0-2：同主题纯文字页「建议合并」提示（纯函数）。
//
// 口径：只提示不自动合并；只考虑相邻两页；有可视化载体或缺项页不参与；
// 相似度阈值取高不取低（误报一次用户就不信了）。
import { describe, expect, it } from "vitest"
import { MERGE_SIMILARITY_MIN, mergeSuggestionsSummary, suggestMergeCandidates } from "./deckMergeSuggestions"
import type { Slide } from "./pptQuoteTypes"

function slide(patch: Partial<Slide> & { id: string; title: string }): Slide {
  return { bullets: [], notes: "", kind: "bullets", ...patch } as Slide
}

describe("suggestMergeCandidates：同主题相邻纯文字页", () => {
  it("相邻两页高度同主题 → 报候选，页码 1 基展示用但下标 0 基", () => {
    // 真实形态：模型把同一论点拆成两页近似重复的纯文字
    const list = [
      slide({ id: "a", title: "现状：数据孤岛制约业务协同", bullets: ["各系统数据分散，口径不一致", "跨系统共享困难"] }),
      slide({ id: "b", title: "现状：数据孤岛制约业务协同", bullets: ["各系统数据分散，口径不统一", "跨系统共享难"] }),
      slide({ id: "c", title: "平台分三层承载全部业务", bullets: ["业务层", "平台层"] }),
    ]
    const r = suggestMergeCandidates(list)
    expect(r).toHaveLength(1)
    expect(r[0].firstIndex).toBe(0)
    expect(r[0].secondIndex).toBe(1)
    expect(r[0].score).toBeGreaterThanOrEqual(MERGE_SIMILARITY_MIN)
    expect(r[0].reason).toContain("合并成一页")
  })

  it("不同主题的相邻页不报（阈值取高防误报）", () => {
    const list = [
      slide({ id: "a", title: "现状：数据孤岛制约业务协同", bullets: ["各系统数据分散"] }),
      slide({ id: "b", title: "安全体系按等保三级设计", bullets: ["等级保护 2.0", "审计与权限"] }),
    ]
    expect(suggestMergeCandidates(list)).toHaveLength(0)
  })

  it("有可视化载体的页不参与（不是纯文字墙）", () => {
    const list = [
      slide({ id: "a", title: "现状：数据孤岛制约业务协同", bullets: ["各系统数据分散"] }),
      slide({
        id: "b",
        title: "现状：数据孤岛导致报表低效",
        bullets: ["报表口径分散"],
        figures: [{ type: "table", title: "对照", columns: ["现状"], rows: [["低效"]] }],
      }),
    ]
    expect(suggestMergeCandidates(list)).toHaveLength(0)
  })

  it("缺项页不参与（那是要补素材的页）", () => {
    const list = [
      slide({ id: "a", title: "现状：数据孤岛", bullets: ["各系统数据分散"] }),
      slide({
        id: "b",
        title: "现状：数据孤岛续",
        bullets: ["知识库暂无足够依据，需补齐素材后再生成该页。未用模型编造正文。"],
        notes: "知识库暂无足够依据，需补齐素材后再生成该页。未用模型编造正文。",
      }),
    ]
    expect(suggestMergeCandidates(list)).toHaveLength(0)
  })

  it("非 bullets 页型不参与（架构/流程页不是合并对象）", () => {
    const list = [
      slide({ id: "a", title: "平台分三层", kind: "architecture", bullets: ["业务层"] }),
      slide({ id: "b", title: "平台分三层续", kind: "architecture", bullets: ["平台层"] }),
    ]
    expect(suggestMergeCandidates(list)).toHaveLength(0)
  })

  it("隔页不同主题打断候选（只找相邻对）", () => {
    const list = [
      slide({ id: "a", title: "现状：数据孤岛制约业务协同", bullets: ["各系统数据分散"] }),
      slide({ id: "mid", title: "平台分三层承载全部业务", bullets: ["业务层", "平台层"] }),
      slide({ id: "b", title: "现状：数据孤岛导致报表低效", bullets: ["报表口径分散"] }),
    ]
    expect(suggestMergeCandidates(list)).toHaveLength(0)
  })

  it("limit 生效（最多返回 N 条）", () => {
    const mk = (t: string) => slide({ id: t, title: `现状：数据孤岛${t}`, bullets: ["各系统数据分散"] })
    const list = [mk("一"), mk("二"), mk("三"), mk("四")]
    const r = suggestMergeCandidates(list, 1)
    expect(r).toHaveLength(1)
    expect(r[0].firstIndex).toBe(0)
  })

  it("空册 / null 不崩", () => {
    expect(suggestMergeCandidates([])).toHaveLength(0)
    expect(suggestMergeCandidates(null)).toHaveLength(0)
  })

  it("阈值常量 ≥0.4（防误报的第一道闸）", () => {
    expect(MERGE_SIMILARITY_MIN).toBeGreaterThanOrEqual(0.4)
  })

  it("summary 文案带页码与页题", () => {
    const list = [
      slide({ id: "a", title: "现状：数据孤岛制约业务协同", bullets: ["各系统数据分散，口径不一致"] }),
      slide({ id: "b", title: "现状：数据孤岛制约业务协同", bullets: ["各系统数据分散，口径不统一"] }),
    ]
    const s = mergeSuggestionsSummary(suggestMergeCandidates(list))
    expect(s).toContain("第 1/2 页")
    expect(s).toContain("高度同主题")
  })

  it("无候选时 summary 为空串（不渲染空提示）", () => {
    expect(mergeSuggestionsSummary([])).toBe("")
  })
})

describe("大纲确认步的 plan 形态（无 bullets，有 intent）", () => {
  it("同题+同意图两页 → 报候选（大纲步的合并建议真实可用，不因缺 bullets 变死代码）", () => {
    // 真实形态：normalizeSlidePlan 白名单归一化，SlidePlan 只有 title/intent/kind
    const mk = (t: string) => ({ title: t, intent: "同一论点被拆成两页", kind: "bullets" })
    const r = suggestMergeCandidates([mk("现状：数据孤岛制约业务协同"), mk("现状：数据孤岛制约业务协同")])
    expect(r).toHaveLength(1)
    expect(r[0].score).toBeGreaterThanOrEqual(MERGE_SIMILARITY_MIN)
  })

  it("光秃标题（无 bullets 无 intent）不参与——通用标题撞车不误报", () => {
    const r = suggestMergeCandidates([
      { title: "总结", kind: "bullets" },
      { title: "总结", kind: "bullets" },
    ])
    expect(r).toHaveLength(0)
  })

  it("intent 不同且标题不同 → 不报（plan 形态的负例）", () => {
    const r = suggestMergeCandidates([
      { title: "现状：数据孤岛制约业务协同", intent: "描述系统割裂现状", kind: "bullets" },
      { title: "平台分三层承载全部业务", intent: "介绍总体架构", kind: "bullets" },
    ])
    expect(r).toHaveLength(0)
  })
})
