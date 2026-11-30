/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import "@testing-library/jest-dom/vitest"
import { WorkspaceTabs } from "./WorkspaceTabs"
import { HOME_PATH, ROUTES } from "@/lib/routeRegistry"
import type { WorkspaceTabsState } from "@/lib/workspaceTabs"

const paths = ROUTES.map((r) => r.path)
const labelOf = (p: string) => ROUTES.find((r) => r.path === p)?.label ?? p

const tabsOf = (items: string[], active = items[items.length - 1]): WorkspaceTabsState => ({
  items,
  active,
  touched: items,
})

afterEach(() => cleanup())

describe("WorkspaceTabs 展示", () => {
  it("只有一个标签时不渲染标签栏", () => {
    const { container } = render(
      <WorkspaceTabs
        tabs={tabsOf([HOME_PATH], HOME_PATH)}
        onActivate={vi.fn()}
        onClose={vi.fn()}
        onCloseOthers={vi.fn()}
        onCloseRight={vi.fn()}
        onCloseAll={vi.fn()}
      />,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it("不超过 5 个时全部露出，不出现「更多」", () => {
    const items = paths.slice(0, 5)
    render(
      <WorkspaceTabs
        tabs={tabsOf(items, items[0])}
        onActivate={vi.fn()}
        onClose={vi.fn()}
        onCloseOthers={vi.fn()}
        onCloseRight={vi.fn()}
        onCloseAll={vi.fn()}
      />,
    )
    expect(screen.queryByRole("button", { name: "更多已打开的页面" })).not.toBeInTheDocument()
    for (const p of items) {
      expect(screen.getByRole("tab", { name: labelOf(p) })).toBeInTheDocument()
    }
  })

  it("超过 5 个时栏内露出 5 个，「更多」里保留其余且可切换", async () => {
    const user = userEvent.setup()
    const items = paths.slice(0, 6)
    const onActivate = vi.fn()
    render(
      <WorkspaceTabs
        tabs={tabsOf(items, items[0])}
        onActivate={onActivate}
        onClose={vi.fn()}
        onCloseOthers={vi.fn()}
        onCloseRight={vi.fn()}
        onCloseAll={vi.fn()}
      />,
    )
    expect(screen.getByRole("tab", { name: labelOf(items[0]) })).toBeInTheDocument()
    expect(screen.queryByRole("tab", { name: labelOf(items[5]) })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "更多已打开的页面" }))
    expect(screen.getByRole("menuitem", { name: labelOf(items[5]) })).toBeInTheDocument()
    await user.click(screen.getByRole("menuitem", { name: labelOf(items[5]) }))
    expect(onActivate).toHaveBeenCalledWith(items[5])
  })
})
