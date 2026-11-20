// P0-3 收口接线：知识库未覆盖却写长 → 交卷清单出「需人工确认」提示（nice 级，不阻断交卷）。
//
// 锁三件事：
//   ① 命中风险时清单里出现该项，且是 nice 级 / step 4（去正文页核对）；
//   ② 它**不**让 ready 变 false（缺依据不等于写错，不能拿它当废标条件）；
//   ③ 没有台账的项目根本不生成这一项（不假装检查过）。
import { describe, expect, it } from "vitest"
import { buildSubmissionReadiness } from "./submissionReadiness"
import type { BidProjectRecord } from "./bidTypes"

const LONG_BODY =
  "本方案充分考虑本项目的实际业务场景，结合行业最佳实践与同类项目建设经验，从总体设计、实施路径、服务保障等方面进行了系统性安排，确保各项要求得到有效落实。".repeat(6)

const base = (chapters: unknown[]) =>
  ({
    tender_text: "项目编号：SYN-001\n预算金额（最高限价）：100 万元\n第一章 招标公告",
    parse_report: {
      scope: "full",
      sections: [
        { key: "tech_score", title: "技术评分", content: "总体技术解决方案（5 分）：现状与痛点理解" },
        { key: "response_req", title: "响应", content: "签字盖章" },
        { key: "biz_score", title: "商务评分", content: "价格分（10 分）" },
        { key: "void_items", title: "废标", content: "未盖章的投标无效" },
        { key: "qualification", title: "资格", content: "[强制] 营业执照" },
        { key: "compliance", title: "符合性", content: "★负偏离无效" },
        { key: "bid_outline_req", title: "目录", content: "一 投标函" },
      ],
    },
    bid_outline: [{ id: "n1", title: "总体技术解决方案", children: [] }],
    bid_chapters: chapters,
    response_map: { rows: [{ clause_id: "c1" }] },
    void_check: {
      items: [{ clause: "未盖章无效", status: "compliant", severity: "minor", review_status: "pending" }],
      checked_at: "",
    },
    submission_check: { items: [{ index: 0 }], checked_at: "", format_report: { hits: [], checked_at: "" } },
    dup_report: { items: [] },
    ai_review: { summary: "ok" },
    gen_options: { scope: "tech" },
  }) as unknown as Partial<BidProjectRecord>

const NONE_LEDGER = {
  status: "none",
  sources: [],
  uncoveredClauseNos: ["2.1.1"],
  note: "知识库未覆盖",
}

describe("交卷清单 · 知识库未覆盖却写长", () => {
  it("未覆盖且正文写长、无占位标记 → 出提示项，且是 nice 级不阻断", () => {
    const rec = base([
      {
        node_id: "n1",
        title: "总体技术解决方案",
        sections: [],
        content: LONG_BODY,
        gen_status: "done",
        part: "tech",
        kb_grounding: NONE_LEDGER,
      },
    ])
    const r = buildSubmissionReadiness(rec)
    const item = r.items.find((i) => i.id === "kb-gap-risk")
    expect(item).toBeTruthy()
    expect(item!.level).toBe("nice")
    expect(item!.step).toBe(4)
    expect(item!.detail).toContain("人工确认")
    // 关键：不能因此把「可交卷」判成否
    expect(r.ready).toBe(true)
    expect(r.blocked).toBe(0)
  })

  it("已标【待填】→ 该项判为已完成（不再提示）", () => {
    const rec = base([
      {
        node_id: "n1",
        title: "总体技术解决方案",
        sections: [],
        content: `${LONG_BODY}\n【待填：本章服务响应时限】`,
        gen_status: "done",
        part: "tech",
        kb_grounding: NONE_LEDGER,
      },
    ])
    const r = buildSubmissionReadiness(rec)
    const item = r.items.find((i) => i.id === "kb-gap-risk")
    expect(item?.status).toBe("done")
    expect(r.ready).toBe(true)
  })

  it("没有台账 → 不生成该项（不假装查过）", () => {
    const rec = base([
      {
        node_id: "n1",
        title: "总体技术解决方案",
        sections: [],
        content: LONG_BODY,
        gen_status: "done",
        part: "tech",
      },
    ])
    const r = buildSubmissionReadiness(rec)
    expect(r.items.find((i) => i.id === "kb-gap-risk")).toBeUndefined()
  })

  it("不进废标级规则集（放行口径不变）", async () => {
    const { GATE_FATAL_RULES } = await import("./bidTypes")
    expect(GATE_FATAL_RULES.has("kb_gap_risk" as never)).toBe(false)
  })
})
