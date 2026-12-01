// @vitest-environment jsdom
// 旧稿换装预览：假数据，不含真实机构/人物/金额。
import { afterEach, describe, expect, it, vi } from "vitest"
import "@testing-library/jest-dom/vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { RestylePreviewStep } from "./RestylePreviewStep"
import type { RestylePage } from "@/pages/PptQuote/deckRestyle"

afterEach(cleanup)

const pages: RestylePage[] = [
  {
    index: 0,
    role: "cover",
    roleLabel: "封面",
    title: "平台分三层承载全部业务",
    flags: [],
    warnings: [],
    agendaItemCount: 0,
    agendaSplitPages: 0,
    hasUnmovedObject: false,
  },
  {
    index: 1,
    role: "agenda",
    roleLabel: "目录",
    title: "目录",
    flags: [],
    warnings: ["目录 8 项，将按 5 个卡位拆成 2 页，不会丢条目。"],
    agendaItemCount: 8,
    agendaSplitPages: 2,
    hasUnmovedObject: false,
  },
]

describe("RestylePreviewStep", () => {
  it("展示预估拆页，确认后才回调生成，没有无确认旁路", () => {
    const onConfirm = vi.fn()
    render(
      <RestylePreviewStep
        pages={pages}
        onRoleChange={() => {}}
        onConfirm={onConfirm}
        onBack={() => {}}
        applying={false}
        error=""
        result={null}
      />,
    )
    expect(screen.getByTestId("restyle-preview-step")).toBeInTheDocument()
    expect(screen.getByText(/目录超出卡位/)).toBeInTheDocument()
    expect(screen.getByText("平台分三层承载全部业务")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /跳过确认|直接生成/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "确认换装，生成稿件" }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it("可改页角色", () => {
    const onRoleChange = vi.fn()
    render(
      <RestylePreviewStep
        pages={pages}
        onRoleChange={onRoleChange}
        onConfirm={() => {}}
        onBack={() => {}}
        applying={false}
        error=""
        result={null}
      />,
    )
    fireEvent.change(screen.getByLabelText("第 1 页角色"), { target: { value: "content" } })
    expect(onRoleChange).toHaveBeenCalledWith(0, "content")
  })
})
