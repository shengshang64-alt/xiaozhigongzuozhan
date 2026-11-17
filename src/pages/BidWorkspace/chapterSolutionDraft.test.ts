import { describe, expect, it } from "vitest"
import {
  findCorrespondingSolutionChapter,
  linkedSolutionFromOpportunity,
  normalizeChapterTitle,
  scoreChapterTitle,
} from "./chapterSolutionDraft"

describe("normalizeChapterTitle", () => {
  it("去掉章序号再比较", () => {
    expect(normalizeChapterTitle("第三章 总体架构")).toBe("总体架构")
    expect(normalizeChapterTitle("3. 总体架构")).toBe("总体架构")
    expect(normalizeChapterTitle("（一）总体架构")).toBe("总体架构")
  })
})

describe("findCorrespondingSolutionChapter", () => {
  const sol = [
    { title: "项目背景", content: "背景底稿" },
    { title: "总体架构", content: "架构底稿全文" },
    { title: "实施计划", content: "计划底稿" },
  ]

  it("只引入标题对应的那一章", () => {
    const hit = findCorrespondingSolutionChapter("第2章 总体架构", sol)
    expect(hit?.title).toBe("总体架构")
    expect(hit?.content).toBe("架构底稿全文")
    expect(hit?.score).toBeGreaterThanOrEqual(80)
  })

  it("对不上就返回 null，不拿其它章凑", () => {
    expect(findCorrespondingSolutionChapter("售后服务与培训", sol)).toBeNull()
    expect(findCorrespondingSolutionChapter("总体架构", [])).toBeNull()
  })

  it("对应章没有正文时仍然命中，content 为空串（由 UI 说明尚无底稿）", () => {
    const hit = findCorrespondingSolutionChapter("总体架构", [{ title: "总体架构", content: "  " }])
    expect(hit).not.toBeNull()
    expect(hit?.content).toBe("")
  })

  it("弱包含（过短重合）不命中", () => {
    expect(scoreChapterTitle("方案", "实施方案与保障措施").score).toBeLessThan(70)
  })
})

describe("linkedSolutionFromOpportunity", () => {
  it("商机 ref 指向方案时返回 id 与名称", () => {
    expect(
      linkedSolutionFromOpportunity({ ref_type: "solution", ref_id: "sol1", ref_name: "方案甲" }),
    ).toEqual({ id: "sol1", name: "方案甲" })
  })

  it("未关联或指向标书项目时如实返回 null", () => {
    expect(linkedSolutionFromOpportunity(null)).toBeNull()
    expect(linkedSolutionFromOpportunity({ ref_type: "bid", ref_id: "p1", ref_name: "项目 A" })).toBeNull()
    expect(linkedSolutionFromOpportunity({ ref_type: "solution", ref_id: "", ref_name: "方案甲" })).toBeNull()
  })
})
