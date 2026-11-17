/**
 * R303：技术条款覆盖自检的行为网。
 *
 * 实测背景（厦门市妇幼保健院 HIS 维保）：36 条技术条款、
 * 写完 10 章 4.5 万字后仍有 7 条「4.x 技术响应要求」零响应、2 条疑似覆盖，
 * 而界面只显示「已写 10/15 章」。本自检把缺口点名。
 *
 * 本文件不依赖真实数据库（离线可跑），用合成数据钉住判定口径。
 */
import { describe, expect, it } from "vitest"
import {
  COVERAGE_STRONG,
  COVERAGE_WEAK,
  classifyClauseCoverage,
  coverageSummary,
  coverageSummaryText,
  globalClauseBlock,
} from "./clauseCoverageAudit"
import type { RequirementClause } from "./bidTypes"

const clause = (no: string, text: string, source = "2 项目维保范围"): RequirementClause => ({
  id: `c${no}`,
  text,
  source,
  no,
})

/**
 * 合成项目：3 条功能条款（正文都写了）+ 3 条 4.x 通用约束（正文都没写）。
 * 这是真实项目分布的缩影——通用约束最容易整节漏掉。
 */
const CLAUSES: RequirementClause[] = [
  clause("2.1.1", "2 项目维保范围\n2.1.1 采购人在用 HIS 系统相关软件功能维护。"),
  clause("2.1.2", "2 项目维保范围\n2.1.2 保证 HIS 系统及其相关接口的正常运行。"),
  clause("3.1.1", "3 服务 要求\n3.1.1 定期巡检与收集：每月至少一次现场巡检并提交巡检报告。"),
  clause(
    "4.3",
    "4 技术响应要求\n4.3 供应商应根据服务要求及评分条款的要求明确成交后投入本项目的管理人员、服务人员、技术人员等信息，并提供相应的佐证材料。",
    "4 技术响应要求",
  ),
  clause(
    "4.4",
    "4 技术响应要求\n4.4 若要求提供人员社保证明的，应提供提交响应文件截止时间前六个月内任一月份供应商为人员缴纳社保的凭据。",
    "4 技术响应要求",
  ),
  clause("4.6", "4 技术响应要求\n4.6 供应商成交后不得将本项目转包，否则采购人有权终止合同。", "4 技术响应要求"),
]

const CHAPTERS = [
  {
    title: "软件功能完善性维护服务方案",
    content:
      "我方向采购人在用 HIS 系统提供相关软件功能维护，覆盖门急诊与住院主流程。\n保证 HIS 系统及其相关接口的正常运行，配合集成平台接口维护。",
  },
  {
    title: "巡检方案",
    content: "每月至少一次现场巡检，巡检结束后提交现场巡检报告，并对发现的问题跟踪闭环。",
  },
]

describe("classifyClauseCoverage：逐条判定正文落点", () => {
  const rows = classifyClauseCoverage(CLAUSES, CHAPTERS)

  it("每条条款都产出一行，顺序与条款一致", () => {
    expect(rows.map((r) => r.no)).toEqual(["2.1.1", "2.1.2", "3.1.1", "4.3", "4.4", "4.6"])
  })

  it("正文写了的功能条款判「已响应」，并记录命中章", () => {
    const r = rows.find((x) => x.no === "2.1.1")!
    expect(r.state).toBe("covered")
    expect(r.hitChapter).toBe("软件功能完善性维护服务方案")
    expect(r.score).toBeGreaterThanOrEqual(COVERAGE_STRONG)
  })

  it("正文没写的 4.x 通用约束判「未响应」，且不给假章名", () => {
    for (const no of ["4.3", "4.4", "4.6"]) {
      const r = rows.find((x) => x.no === no)!
      expect(r.state, `${no} 应为未响应`).toBe("missing")
      expect(r.hitChapter).toBe("")
      expect(r.score).toBeLessThan(COVERAGE_WEAK)
    }
  })

  it("空正文章节不参与匹配（不会因为标题命中就算写了）", () => {
    const emptyChapter = [{ title: "4 技术响应要求", content: "" }]
    const r = classifyClauseCoverage([CLAUSES[3]], emptyChapter)[0]
    expect(r.state).toBe("missing")
  })

  it("无条款或无章节时安全返回", () => {
    expect(classifyClauseCoverage([], CHAPTERS)).toEqual([])
    expect(classifyClauseCoverage(CLAUSES, [])).toHaveLength(CLAUSES.length)
    expect(classifyClauseCoverage(CLAUSES, []).every((r) => r.state === "missing")).toBe(true)
  })
})

describe("coverageSummary：缺口排序与统计", () => {
  it("统计四类计数", () => {
    const s = coverageSummary(classifyClauseCoverage(CLAUSES, CHAPTERS))
    expect(s.total).toBe(6)
    expect(s.covered).toBe(3)
    expect(s.missing).toBe(3)
    expect(s.weak).toBe(0)
  })

  it("缺口按分数升序（最可能没写的排最前，用户先看最严重的）", () => {
    const s = coverageSummary(classifyClauseCoverage(CLAUSES, CHAPTERS))
    const scores = s.gaps.map((g) => g.score)
    expect(scores).toEqual([...scores].sort((a, b) => a - b))
  })

  it("缺口不只包含 missing，weak 也要出现（都是需人看的）", () => {
    const s = coverageSummary(classifyClauseCoverage(CLAUSES, CHAPTERS))
    expect(s.gaps.length).toBe(s.missing + s.weak)
  })
})

describe("coverageSummaryText：给人看的一句话", () => {
  it("全绿时明确说全部有落点", () => {
    const rows = classifyClauseCoverage([CLAUSES[0]], CHAPTERS)
    expect(coverageSummaryText(coverageSummary(rows))).toContain("全部在正文中有落点")
  })

  it("有缺口时点名未响应条数", () => {
    const text = coverageSummaryText(coverageSummary(classifyClauseCoverage(CLAUSES, CHAPTERS)))
    expect(text).toContain("未响应 3 条")
  })

  it("无条款时给明确文案", () => {
    expect(coverageSummaryText(coverageSummary([]))).toContain("未抽到技术条款")
  })
})

describe("globalClauseBlock：把无章可归的通用条款注入每章", () => {
  const rows = classifyClauseCoverage(CLAUSES, CHAPTERS)

  it("把未覆盖的 4.x 通用约束选出来", () => {
    const block = globalClauseBlock(rows)
    expect(block).toContain("招标通用约束条款")
    expect(block).toContain("4.3")
    expect(block).toContain("管理人员、服务人员、技术人员")
    expect(block).toContain("社保证明")
  })

  it("已响应的条款不再进通用块（避免重复占篇幅）", () => {
    const block = globalClauseBlock(rows)
    expect(block).not.toContain("2.1.1")
    expect(block).not.toContain("软件功能维护")
  })

  it("明确要求整篇都要体现，不能以「不属于本章」为由跳过", () => {
    const block = globalClauseBlock(rows)
    expect(block).toContain("全篇性要求")
    expect(block).toContain("不得因为")
  })

  it("没有缺口时返回空串（prompt 与现状一致）", () => {
    const allCovered = classifyClauseCoverage([CLAUSES[0]], CHAPTERS)
    expect(globalClauseBlock(allCovered)).toBe("")
  })

  it("遵守 limit 上限，避免 prompt 膨胀", () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      clause(
        `4.${i + 10}`,
        `4 技术响应要求\n4.${i + 10} 本项目应提供人员社保证明材料第 ${i} 项。`,
        "4 技术响应要求",
      ),
    )
    const block = globalClauseBlock(classifyClauseCoverage(many, CHAPTERS), { limit: 5 })
    const bullets = block.split("\n").filter((l) => l.startsWith("- "))
    expect(bullets.length).toBeLessThanOrEqual(5)
  })
})
