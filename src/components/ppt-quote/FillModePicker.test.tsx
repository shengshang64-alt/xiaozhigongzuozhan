// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import "@testing-library/jest-dom/vitest"
import { FillModePicker } from "./FillModePicker"
import { FILL_MODE_REQUIRED_HINT } from "@/pages/PptQuote/deckFillMode"

afterEach(() => cleanup())

describe("FillModePicker", () => {
  it("未选择时提示必选，不会预勾某一项", () => {
    render(<FillModePicker value={null} onChange={() => {}} />)
    expect(screen.getByText(FILL_MODE_REQUIRED_HINT)).toBeInTheDocument()
    expect(screen.getByTestId("fill-mode-template")).toBeInTheDocument()
    expect(screen.getByTestId("fill-mode-free")).toBeInTheDocument()
  })

  it("点击后才选定按照模版生成或生成别的", () => {
    const seen: string[] = []
    render(<FillModePicker value={null} onChange={(m) => seen.push(m)} />)
    fireEvent.click(screen.getByTestId("fill-mode-template"))
    expect(seen).toEqual(["template"])
  })
})
