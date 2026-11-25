/**
 * 2026-11-25 正文串章修复的回归网（纯函数，零 AI、不触网）。
 *
 * 背景（真实数据实测）：某项目「售后服务方案」章的正文本被整段写成「项目实施方案」的内容，
 * 快照 label 仍是售后服务方案。两处不变量缺失：
 *   ① 取章用 idx、写回用 nodeId——两条索引来源不一致时正文串章（resolveChapterIndex 兜底）；
 *   ② 小节提示词里「章标题/章号」取自 chapters[chapterIndex]，而「小节名/小节号」取自 opts，
 *      两个来源不同步时提示词自相矛盾（模型按章号写成了别章正文）。
 */
import { describe, expect, it } from "vitest"
import { resolveChapterIndex } from "./bidTypes"
import { buildBidSectionMessages } from "./prompts/bidSection"
import type { Chapter } from "@/pages/SolutionStudio/solutionTypes"

const chapters = [
  { node_id: "n-biz", title: "、商务技术文件", sections: ["投标函", "技术补充"], content: "商务正文" },
  { node_id: "n-impl", title: "项目实施方案", sections: ["实施总体思路与技术路线设计", "项目进度计划"], content: "实施正文" },
  {
    node_id: "n-after",
    title: "售后服务方案",
    sections: ["售后服务响应体系", "故障处置与应急保障", "巡检维护与安全保障"],
    content: "售后正文",
  },
]

const outline = [{ id: "o1", title: "技术标", children: [], part: "tech" as const }]

describe("resolveChapterIndex：生成用的章必须与写回的 nodeId 是同一章", () => {
  it("idx 与 nodeId 一致时原样返回（正常路径零影响）", () => {
    expect(resolveChapterIndex(chapters, "n-after", 2)).toBe(2)
  })

  it("idx 指向别的章时按 nodeId 重新定位（历史串章场景自愈）", () => {
    // 写回目标是售后章，但调用方传进来的 idx 指到了实施章
    expect(resolveChapterIndex(chapters, "n-after", 1)).toBe(2)
  })

  it("nodeId 不在本章清单里返回 -1（交调用方走「章节不存在」）", () => {
    expect(resolveChapterIndex(chapters, "n-missing", 0)).toBe(-1)
  })

  it("idx 越界或清单为空时不抛错", () => {
    expect(resolveChapterIndex(chapters, "n-impl", 99)).toBe(1)
    expect(resolveChapterIndex([], "n-impl", 0)).toBe(-1)
    expect(resolveChapterIndex(null, "n-impl", 0)).toBe(-1)
  })
})

function promptText(chapterIndex: number, opts: { sectionName: string; sectionNo: string; sectionIndex: number }): string {
  return buildBidSectionMessages(
    "医院统一支付平台",
    "钦州市第一人民医院",
    null,
    outline,
    chapters as unknown as Chapter[],
    chapterIndex,
    (nodes: { title: string }[]) => (nodes ?? []).map((n) => n.title).join("\n"),
    { globalFacts: "【全局事实】工期：90 天", wordBudget: 1500, figures: false, sectionCount: 3, ...opts },
  )
    .map((m) => m.content)
    .join("\n")
}

describe("buildBidSectionMessages：章号与小节名必须同源", () => {
  it("小节名属于本章时，章号与小节号原样使用", () => {
    const text = promptText(2, { sectionName: "故障处置与应急保障", sectionNo: "3.2", sectionIndex: 1 })
    expect(text).toContain("第3章「售后服务方案」")
    expect(text).toContain("「3.2 故障处置与应急保障」")
  })

  it("小节名来自别章时，回落为本章对应小节名，提示词不再自相矛盾", () => {
    // 历史上这里传的是实施章的小节名（4.1），章却是本章售后服务方案
    const text = promptText(2, { sectionName: "实施总体思路与技术路线设计", sectionNo: "4.1", sectionIndex: 0 })
    expect(text).toContain("第3章「售后服务方案」")
    expect(text).toContain("「3.1 售后服务响应体系」")
    expect(text).not.toContain("实施总体思路与技术路线设计")
  })
})
