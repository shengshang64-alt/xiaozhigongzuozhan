// P0-3 收口：知识库未覆盖却写长的交卷前提示（纯函数）。
//
// 验收口径：
//   · 台账「未覆盖」+ 正文写长 + 无占位标记 → 报出来（但只做提示，不阻断）；
//   · 已标【待填】/「需人工补写」→ 视为按规则处理，不报；
//   · 正文很短 → 不报（一句话说明本来可以没依据）；
//   · skipped（本次没检索）/ hit → 不参与判断（不能拿「没检索」当「未覆盖」）；
//   · 商务骨架章不参与；没有台账的存量章不参与（不推断）。
import { describe, expect, it } from "vitest"
import { KB_GAP_MIN_CHARS, scanKbGapRisks } from "./kbGapRisk"
import type { Chapter } from "@/pages/SolutionStudio/solutionTypes"

const LONG = "本方案充分考虑本项目的实际业务场景，结合行业最佳实践与同类项目建设经验，从总体设计、实施路径、服务保障等方面进行了系统性安排，确保各项要求得到有效落实。".repeat(6)

function ch(patch: Partial<Chapter> & { node_id: string }): Chapter {
  return {
    title: "技术章",
    sections: [],
    content: "",
    gen_status: "done",
    ...patch,
  } as Chapter
}

const NONE_LEDGER = {
  status: "none" as const,
  sources: [],
  uncoveredClauseNos: ["2.1.1"],
  note: "知识库未覆盖",
}

describe("scanKbGapRisks：未覆盖却写长才报", () => {
  it("未覆盖 + 写长 + 无标记 → 报出该章", () => {
    const risk = scanKbGapRisks([ch({ node_id: "n1", title: "第二章 系统功能", content: LONG, kb_grounding: NONE_LEDGER })])
    expect(risk.chapters).toHaveLength(1)
    expect(risk.chapters[0].title).toContain("系统功能")
    expect(risk.chapters[0].charCount).toBeGreaterThanOrEqual(KB_GAP_MIN_CHARS)
    expect(risk.evaluatedCount).toBe(1)
    expect(risk.summary).toContain("知识库未覆盖")
    expect(risk.summary).toContain("人工确认")
  })

  it("正文里标了【待填】→ 视为已处理，不报", () => {
    const risk = scanKbGapRisks([
      ch({ node_id: "n1", content: `${LONG}\n【待填：本章服务响应时限】`, kb_grounding: NONE_LEDGER }),
    ])
    expect(risk.chapters).toHaveLength(0)
    expect(risk.handledCount).toBe(1)
    expect(risk.summary).toContain("标了占位")
  })

  it("标「需人工补写」/「待人工确认」同样算已处理", () => {
    for (const mark of ["此处需人工补写", "具体指标待人工确认"]) {
      const risk = scanKbGapRisks([ch({ node_id: `n-${mark}`, content: `${LONG}\n${mark}`, kb_grounding: NONE_LEDGER })])
      expect(risk.chapters, mark).toHaveLength(0)
    }
  })

  it("正文很短（不足门槛）→ 不报", () => {
    const short = "本章按招标要求响应，具体措施见下表。"
    const risk = scanKbGapRisks([ch({ node_id: "n1", content: short, kb_grounding: NONE_LEDGER })])
    expect(risk.chapters).toHaveLength(0)
    expect(risk.handledCount).toBe(1)
  })

  it("空库 / 检索失败也算未覆盖，同样参与判断", () => {
    for (const status of ["empty-library", "error"] as const) {
      const risk = scanKbGapRisks([
        ch({ node_id: `n-${status}`, content: LONG, kb_grounding: { ...NONE_LEDGER, status } }),
      ])
      expect(risk.chapters, status).toHaveLength(1)
    }
  })

  it("命中 / 未检索（skipped）→ 不参与判断", () => {
    const hit = { status: "hit" as const, sources: [{ title: "合成-A", snippet: "x", clauseNos: ["2.1.1"] }], uncoveredClauseNos: [], note: "命中" }
    const skipped = { status: "skipped" as const, sources: [], uncoveredClauseNos: [], note: "未检索" }
    const risk = scanKbGapRisks([
      ch({ node_id: "a", content: LONG, kb_grounding: hit }),
      ch({ node_id: "b", content: LONG, kb_grounding: skipped }),
    ])
    expect(risk.chapters).toHaveLength(0)
    expect(risk.handledCount).toBe(0)
  })

  it("没有台账的存量章不参与，结论如实说「未记录、无法判断」而不是「没问题」", () => {
    const risk = scanKbGapRisks([ch({ node_id: "n1", content: LONG })])
    expect(risk.chapters).toHaveLength(0)
    expect(risk.evaluatedCount).toBe(0)
    expect(risk.summary).toContain("还没有记录知识库台账")
    expect(risk.summary).toContain("无法判断")
    // 不能把「没检查」说成「没有未覆盖」
    expect(risk.summary).not.toContain("都已在正文里标了占位")
  })

  it("商务骨架章不参与", () => {
    const risk = scanKbGapRisks([ch({ node_id: "biz1", content: LONG, part: "biz", kb_grounding: NONE_LEDGER })])
    expect(risk.chapters).toHaveLength(0)
  })

  it("空章不参与（没写就没有「写长」）", () => {
    const risk = scanKbGapRisks([ch({ node_id: "n1", content: "   ", kb_grounding: NONE_LEDGER })])
    expect(risk.chapters).toHaveLength(0)
  })

  it("多章时只列前两章名，其余用「等」收尾", () => {
    const risk = scanKbGapRisks([
      ch({ node_id: "1", title: "甲章", content: LONG, kb_grounding: NONE_LEDGER }),
      ch({ node_id: "2", title: "乙章", content: LONG, kb_grounding: NONE_LEDGER }),
      ch({ node_id: "3", title: "丙章", content: LONG, kb_grounding: NONE_LEDGER }),
    ])
    expect(risk.chapters).toHaveLength(3)
    expect(risk.summary).toContain("甲章、乙章")
    expect(risk.summary).toContain("等")
    expect(risk.summary).not.toContain("丙章")
  })

  it("空输入 / null 不崩", () => {
    expect(scanKbGapRisks(null).chapters).toHaveLength(0)
    expect(scanKbGapRisks([]).chapters).toHaveLength(0)
  })
})
