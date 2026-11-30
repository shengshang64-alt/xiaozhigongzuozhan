import { describe, expect, it } from "vitest"
import { draftDeliveryConclusion } from "./draftDeliveryConclusion"
import type { CoverageSummary } from "./clauseCoverageAudit"
import type { ScoreCheckup } from "./scoreCoverageCheckup"

const emptyScore: ScoreCheckup = {
  hasScoring: false,
  techTotal: 0,
  techLanded: 0,
  techMissing: 0,
  rows: [],
  missingRows: [],
}

const emptyClauses: CoverageSummary = { total: 0, covered: 0, weak: 0, missing: 0, gaps: [] }

describe("draftDeliveryConclusion", () => {
  it("尚未建章时明确还不能交卷", () => {
    const out = draftDeliveryConclusion({
      writtenChapters: 0,
      totalChapters: 0,
      score: emptyScore,
      clauses: emptyClauses,
    })
    expect(out.clear).toBe(false)
    expect(out.headline).toContain("尚未建章")
  })

  it("有空章、评分点缺口和未响应条款时，一句话说还差什么，并分开注明口径", () => {
    const score: ScoreCheckup = {
      hasScoring: true,
      techTotal: 40,
      techLanded: 28,
      techMissing: 12,
      rows: [],
      missingRows: [],
    }
    const clauses: CoverageSummary = { total: 20, covered: 15, weak: 0, missing: 5, gaps: [] }
    const out = draftDeliveryConclusion({
      writtenChapters: 4,
      totalChapters: 7,
      score,
      clauses,
      uncoveredTechParams: 2,
    })
    expect(out.clear).toBe(false)
    expect(out.headline).toContain("还差 3 章正文未写")
    expect(out.headline).toContain("评分点还差 12 分")
    expect(out.headline).toContain("技术条款还有 5 条未响应")
    expect(out.headline).toContain("2 项技术参数")
    expect(out.notes.some((n) => n.includes("按大纲章节承接"))).toBe(true)
    expect(out.notes.some((n) => n.includes("按正文落点"))).toBe(true)
  })

  it("暂无缺口时不说已经能交卷，而是引导去第 6 步体检", () => {
    const score: ScoreCheckup = {
      hasScoring: true,
      techTotal: 40,
      techLanded: 40,
      techMissing: 0,
      rows: [],
      missingRows: [],
    }
    const clauses: CoverageSummary = { total: 10, covered: 10, weak: 0, missing: 0, gaps: [] }
    const out = draftDeliveryConclusion({
      writtenChapters: 5,
      totalChapters: 5,
      score,
      clauses,
    })
    expect(out.clear).toBe(true)
    expect(out.headline).toContain("正文页检查暂无缺口")
    expect(out.headline).toContain("第 6 步")
    expect(out.headline).not.toContain("可以交卷")
  })
})
