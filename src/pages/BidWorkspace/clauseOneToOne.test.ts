// P0-1 收口：条款↔响应「一对一」检查（纯函数）。
//
// 与既有检查的分工（三件合起来才叫「覆盖、写超、一对一」都查了）：
//   · clauseCoverageAudit → 条款在正文里有没有落点（覆盖）
//   · clauseAlignment.detectScopeOverreach → 正文里有没有多写（写超）
//   · 本模块 → 一行响应是否只对应它自己那条条款（一对一）
//
// 判据刻意保守：只在响应「明显更像别的条款」时才报，避免条款间正常引用被误判成合并。
import { describe, expect, it } from "vitest"
import {
  ONE_TO_ONE_FOREIGN_MARGIN,
  checkClauseOneToOne,
  oneToOneIssues,
  oneToOneSummary,
} from "./clauseOneToOne"
import type { DeviationRow, RequirementClause } from "./bidTypes"

const CLAUSES: RequirementClause[] = [
  { id: "c1", no: "2.1.1", text: "系统应支持门诊挂号、收费、退费全流程，挂号与收费数据须实时同步。", source: "技术和服务要求" },
  { id: "c2", no: "2.1.2", text: "系统应支持住院入出转管理，床位状态应实时更新。", source: "技术和服务要求" },
  { id: "c3", no: "2.2.1", text: "系统应按等级保护 2.0 第三级要求设计，接口须符合医院信息互联互通标准。", source: "技术和服务要求" },
]

function row(patch: Partial<DeviationRow> & { clause_id: string; clause_no: string; clause_text: string }): DeviationRow {
  return {
    source: "技术和服务要求",
    response_node: "",
    response_level: "full",
    response_summary: "",
    bid_ref: "",
    ...patch,
  } as DeviationRow
}

describe("checkClauseOneToOne：一条条款一段响应", () => {
  it("响应只写自己那条 → aligned", () => {
    const r = checkClauseOneToOne(
      [
        row({
          clause_id: "c1",
          clause_no: "2.1.1",
          clause_text: CLAUSES[0].text,
          response_text: "我公司系统支持门诊挂号、收费、退费全流程，挂号与收费数据实时同步。",
        }),
      ],
      CLAUSES,
    )
    expect(r.aligned).toBe(1)
    expect(r.foreign).toBe(0)
    expect(r.rows[0].state).toBe("aligned")
  })

  it("响应把住院要求也写进 2.1.1 那一行 → 报 foreign，并指出更像哪条", () => {
    const r = checkClauseOneToOne(
      [
        row({
          clause_id: "c1",
          clause_no: "2.1.1",
          clause_text: CLAUSES[0].text,
          // 一行里塞了住院入出转与床位状态（那是 2.1.2 的要求）
          response_text: "我公司系统支持住院入出转管理，床位状态实时更新，入出转流程与床位状态保持一致。",
        }),
      ],
      CLAUSES,
    )
    expect(r.foreign).toBe(1)
    expect(r.rows[0].foreignNo).toBe("2.1.2")
    expect(r.rows[0].foreignScore).toBeGreaterThan(r.rows[0].ownScore)
  })

  it("响应与本条款关系很弱 → weak（不是 foreign）", () => {
    const r = checkClauseOneToOne(
      [
        row({
          clause_id: "c1",
          clause_no: "2.1.1",
          clause_text: CLAUSES[0].text,
          response_text: "我公司高度重视本项目，将安排专人跟进。",
        }),
      ],
      CLAUSES,
    )
    expect(r.weak).toBe(1)
    expect(r.foreign).toBe(0)
    expect(r.rows[0].state).toBe("weak")
  })

  it("没有响应内容 → 计入 blank，不计入其他三类", () => {
    const r = checkClauseOneToOne(
      [row({ clause_id: "c1", clause_no: "2.1.1", clause_text: CLAUSES[0].text })],
      CLAUSES,
    )
    expect(r.blank).toBe(1)
    expect(r.aligned + r.weak + r.foreign).toBe(0)
    expect(r.rows).toHaveLength(0)
  })

  it("回退读取 response_summary（存量数据没有 response_text）", () => {
    const r = checkClauseOneToOne(
      [
        row({
          clause_id: "c1",
          clause_no: "2.1.1",
          clause_text: CLAUSES[0].text,
          response_summary: "支持门诊挂号、收费、退费全流程，挂号与收费数据实时同步。",
        }),
      ],
      CLAUSES,
    )
    expect(r.aligned).toBe(1)
  })

  it("条款之间正常引用不误判（安全条款提到功能，不应被判成混入）", () => {
    const r = checkClauseOneToOne(
      [
        row({
          clause_id: "c3",
          clause_no: "2.2.1",
          clause_text: CLAUSES[2].text,
          response_text:
            "系统按等级保护 2.0 第三级要求设计，接口符合医院信息互联互通标准；门诊挂号与住院业务均纳入安全审计范围。",
        }),
      ],
      CLAUSES,
    )
    expect(r.foreign).toBe(0)
    expect(["aligned"]).toContain(r.rows[0].state)
  })

  it("不是偏离表行就没有判定（不凭空报问题）", () => {
    const r = checkClauseOneToOne([], CLAUSES)
    expect(r.rows).toHaveLength(0)
    expect(oneToOneSummary(r)).toContain("还没有可核对")
  })

  it("空输入 / null 不崩", () => {
    expect(checkClauseOneToOne(null, null).rows).toHaveLength(0)
    expect(checkClauseOneToOne(undefined, CLAUSES).rows).toHaveLength(0)
  })

  it("阈值常量是保守值（margin 越大越不容易误报）", () => {
    expect(ONE_TO_ONE_FOREIGN_MARGIN).toBeGreaterThanOrEqual(0.1)
  })
})

describe("结论文案", () => {
  it("全对时不邀功，如实说查了哪些", () => {
    const r = checkClauseOneToOne(
      [
        row({ clause_id: "c1", clause_no: "2.1.1", clause_text: CLAUSES[0].text, response_text: "支持门诊挂号、收费、退费全流程，挂号与收费数据实时同步。" }),
      ],
      CLAUSES,
    )
    expect(oneToOneSummary(r)).toContain("每条响应都对得上自己那条条款")
    expect(oneToOneSummary(r)).toContain("已核 1 行")
  })

  it("有问题时分别报「疑似混入」与「关系偏弱」并给下一步", () => {
    const r = checkClauseOneToOne(
      [
        row({
          clause_id: "c1",
          clause_no: "2.1.1",
          clause_text: CLAUSES[0].text,
          response_text: "我公司系统支持住院入出转管理，床位状态实时更新，入出转流程与床位状态保持一致。",
        }),
      ],
      CLAUSES,
    )
    const s = oneToOneSummary(r)
    expect(s).toContain("疑似把别的条款要求写进了同一条响应")
    expect(s).toContain("拆分或补写")
  })

  it("只有空行时如实说无法判断", () => {
    const r = checkClauseOneToOne(
      [row({ clause_id: "c1", clause_no: "2.1.1", clause_text: CLAUSES[0].text })],
      CLAUSES,
    )
    expect(oneToOneSummary(r)).toContain("无法判断")
  })

  it("oneToOneIssues 只返回非 aligned 行", () => {
    const r = checkClauseOneToOne(
      [
        row({ clause_id: "c1", clause_no: "2.1.1", clause_text: CLAUSES[0].text, response_text: "支持门诊挂号、收费、退费全流程，挂号与收费数据实时同步。" }),
        row({ clause_id: "c2", clause_no: "2.1.2", clause_text: CLAUSES[1].text, response_text: "我公司高度重视本项目，将安排专人跟进。" }),
      ],
      CLAUSES,
    )
    const issues = oneToOneIssues(r)
    expect(issues).toHaveLength(1)
    expect(issues[0].no).toBe("2.1.2")
  })
})
