// @vitest-environment jsdom
// P0-2：大纲确认步的页型配额预览——确认时就看到「架构/流程/对照还差几页、纯文字超几页」。
//
// 任务书流程「确认大纲 → 选择/预览页型配额 → 生成」：此前确认步只显示页型分布（架构 1、
// 流程 1……），没有配额对照，用户要到生成后的确定性校正 toast 才知道不达标。
import { afterEach, describe, expect, it, vi } from "vitest"
import "@testing-library/jest-dom/vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { DeckOutlineStep } from "./DeckOutlineStep"
import type { SlidePlan } from "@/pages/PptQuote/pptQuoteTypes"

afterEach(cleanup)

const noop = () => {}
const plan = (title: string, kind: SlidePlan["kind"]): SlidePlan => ({
  id: `s${Math.random().toString(36).slice(2)}`,
  title,
  intent: "",
  kind,
})

const onChangeSpy = vi.fn()

function renderOutline(plans: SlidePlan[]) {
  return render(
    <DeckOutlineStep
      outline={plans}
      onChange={onChangeSpy}
      onGenerate={noop}
      onBack={noop}
      generating={false}
      progress=""
    />,
  )
}

describe("大纲确认步 · 页型配额预览", () => {
  it("10 页全 bullets → 显示未达标，点名纯文字超上限", () => {
    renderOutline([
      plan("封面", "cover"),
      plan("现状一", "bullets"),
      plan("现状二", "bullets"),
      plan("要点一", "bullets"),
      plan("要点二", "bullets"),
      plan("要点三", "bullets"),
      plan("要点四", "bullets"),
      plan("要点五", "bullets"),
      plan("更多要点", "bullets"),
      plan("谢谢聆听", "summary"),
    ])
    const strip = screen.getByText(/页型配额/).closest("[data-quota-preview]")!
    expect(strip.textContent).toContain("未达标")
    expect(strip.textContent).toContain("纯文字")
    // 给出可执行的调整出路
    expect(strip.textContent).toContain("architecture")
    expect(strip.textContent).toContain("flow")
  })

  it("页型齐全 → 显示达标，可生成", () => {
    renderOutline([
      plan("封面", "cover"),
      plan("评级目标是硬指标", "kpi"),
      plan("平台分三层承载全部业务", "architecture"),
      plan("分三期落地先试点后推广", "flow"),
      plan("现状与目标能力对照", "table"),
      plan("主索引统一数据标准", "bullets"),
      plan("谢谢聆听", "summary"),
    ])
    const strip = screen.getByText(/页型配额/).closest("[data-quota-preview]")!
    expect(strip.textContent).toContain("达标，可生成")
  })

  it("小册子（内容页 < 4 页）配额为 0，不误报缺口", () => {
    renderOutline([plan("封面", "cover"), plan("核心结论", "bullets"), plan("谢谢聆听", "summary")])
    const strip = screen.getByText(/页型配额/).closest("[data-quota-preview]")!
    expect(strip.textContent).toContain("达标，可生成")
  })
})
