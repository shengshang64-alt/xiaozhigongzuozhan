// @vitest-environment jsdom
// 大纲确认步：每页可挂/替换/清除参考页。可从共享库索引选择，也可手动挂接；测试只用假数据。
import { afterEach, describe, expect, it, vi } from "vitest"
import "@testing-library/jest-dom/vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { DeckOutlineStep } from "./DeckOutlineStep"
import type { SlidePlan } from "@/pages/PptQuote/pptQuoteTypes"

afterEach(cleanup)

const noop = () => {}

function basePlan(over: Partial<SlidePlan> = {}): SlidePlan {
  return {
    id: "s-arch",
    title: "平台分三层承载全部业务",
    intent: "讲清分层",
    kind: "architecture",
    ...over,
  }
}

describe("大纲确认步 · 参考页挂接", () => {
  it("未挂参考页时显示「挂参考页」，提交后回写到该页", () => {
    const onChange = vi.fn()
    render(
      <DeckOutlineStep
        outline={[basePlan()]}
        onChange={onChange}
        onGenerate={noop}
        onBack={noop}
        generating={false}
        progress=""
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: "挂参考页" }))
    expect(screen.getByRole("option", { name: /从共享库索引选择/ })).toBeEnabled()
    expect(screen.getByText(/只借鉴版式与叙述结构/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("参考页标题"), { target: { value: "总体架构示意页" } })
    fireEvent.change(screen.getByLabelText("源文件页码"), { target: { value: "4" } })
    fireEvent.click(screen.getByRole("button", { name: "确认挂接" }))
    expect(onChange).toHaveBeenCalled()
    const next = onChange.mock.calls.at(-1)?.[0] as SlidePlan[]
    expect(next[0].refPages?.[0].title).toBe("总体架构示意页")
    expect(next[0].refPages?.[0].pageNo).toBe(4)
    expect(next[0].refPages?.[0].source).toBe("manual")
    expect(next[0].activeRefPageId).toBe(next[0].refPages?.[0].id)
  })

  it("已挂参考页可替换或清除", () => {
    const onChange = vi.fn()
    render(
      <DeckOutlineStep
        outline={[
          basePlan({
            refPages: [{ id: "ref-old", source: "manual", title: "旧示意页", pageNo: 2 }],
            activeRefPageId: "ref-old",
          }),
        ]}
        onChange={onChange}
        onGenerate={noop}
        onBack={noop}
        generating={false}
        progress=""
      />,
    )
    expect(screen.getByTestId("outline-ref-page").textContent).toContain("旧示意页")
    fireEvent.click(screen.getByRole("button", { name: "手动替换当前" }))
    fireEvent.change(screen.getByLabelText("参考页标题"), { target: { value: "新的分期路径示意" } })
    fireEvent.click(screen.getByRole("button", { name: "确认挂接" }))
    const replaced = onChange.mock.calls.at(-1)?.[0] as SlidePlan[]
    expect(replaced[0].refPages?.[0].title).toBe("新的分期路径示意")
    expect(replaced[0].refPages?.[0].id).not.toBe("ref-old")

    onChange.mockClear()
    fireEvent.click(screen.getByRole("button", { name: "清除参考页" }))
    const cleared = onChange.mock.calls.at(-1)?.[0] as SlidePlan[]
    expect(cleared[0].refPages).toBeUndefined()
    expect(cleared[0].activeRefPageId).toBeUndefined()
  })

  it("仍需点「确认大纲」才生成，没有第三条旁路", () => {
    render(
      <DeckOutlineStep
        outline={[basePlan()]}
        onChange={noop}
        onGenerate={noop}
        onBack={noop}
        generating={false}
        progress=""
      />,
    )
    expect(screen.getByRole("button", { name: /确认大纲，生成 1 页内容/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /跳过确认|直接生成内容/ })).not.toBeInTheDocument()
  })
})

describe("大纲确认步 · 共享库索引入口", () => {
  it("「从共享库索引选择」可点，不再禁用", () => {
    render(
      <DeckOutlineStep
        outline={[basePlan()]}
        onChange={noop}
        onGenerate={noop}
        onBack={noop}
        generating={false}
        progress=""
      />,
    )
    const btn = screen.getByRole("button", { name: "从共享库索引选择" })
    expect(btn).toBeEnabled()
    fireEvent.click(btn)
    expect(screen.getByTestId("library-ref-picker")).toBeInTheDocument()
  })
})
