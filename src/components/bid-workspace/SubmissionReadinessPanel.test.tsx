// @vitest-environment jsdom
// 交卷自查清单的页面级验收：知识库未覆盖却写长的提示真的出现在列表里、能点「去处理」。
//
// 为什么补这一层：纯函数测试证明判定对，但「用户能不能看见」要渲染才知道。
// 该面板是本轮唯一新增交卷提示的落点，缺这一层就等于只改了数据没改界面。
import { afterEach, describe, expect, it, vi } from "vitest"
import "@testing-library/jest-dom/vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { SubmissionReadinessPanel } from "./SubmissionReadinessPanel"
import type { BidProjectRecord } from "@/pages/BidWorkspace/bidTypes"

afterEach(() => cleanup())

const LONG_BODY =
  "本方案充分考虑本项目的实际业务场景，结合行业最佳实践与同类项目建设经验，从总体设计、实施路径、服务保障等方面进行了系统性安排，确保各项要求得到有效落实。".repeat(6)

const project = (kbGrounding: unknown) =>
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
    bid_chapters: [
      {
        node_id: "n1",
        title: "总体技术解决方案",
        sections: [],
        content: LONG_BODY,
        gen_status: "done",
        part: "tech",
        ...(kbGrounding ? { kb_grounding: kbGrounding } : {}),
      },
    ],
    response_map: { rows: [{ clause_id: "c1" }] },
    void_check: { items: [{ clause: "未盖章无效", status: "compliant", severity: "minor", review_status: "pending" }], checked_at: "" },
    submission_check: { items: [{ index: 0 }], checked_at: "", format_report: { hits: [], checked_at: "" } },
    dup_report: { items: [] },
    ai_review: { summary: "ok" },
    gen_options: { scope: "tech" },
  }) as unknown as BidProjectRecord

const NONE_LEDGER = { status: "none", sources: [], uncoveredClauseNos: ["2.1.1"], note: "知识库未覆盖" }

describe("SubmissionReadinessPanel · 知识库未覆盖提示", () => {
  it("命中风险时清单里出现该标题，并可跳到正文步", () => {
    const onGo = vi.fn()
    render(<SubmissionReadinessPanel project={project(NONE_LEDGER)} onGo={onGo} />)
    const title = screen.getByText("知识库未覆盖的章需人工确认")
    expect(title).toBeInTheDocument()
    const row = title.closest("li")!
    expect(row.textContent).toContain("人工确认")
    fireEvent.click(row.querySelector("button")!)
    expect(onGo).toHaveBeenCalledWith(4)
  })

  it("没有台账时不出现这一项", () => {
    render(<SubmissionReadinessPanel project={project(null)} onGo={() => {}} />)
    expect(screen.queryByText("知识库未覆盖的章需人工确认")).not.toBeInTheDocument()
  })
})
