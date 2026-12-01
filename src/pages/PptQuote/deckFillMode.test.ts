import { describe, expect, it } from "vitest"
import {
  FILL_MODE_LABEL,
  FILL_MODE_REQUIRED_HINT,
  isDeckFillMode,
  mustAttachLibraryScenes,
  inferEditorFillMode, requireFillMode,
  shouldFillTemplatePage,
} from "./deckFillMode"

describe("requireFillMode", () => {
  it("未选择时拒绝，不默默走一条路径", () => {
    expect(requireFillMode(null).ok).toBe(false)
    expect(requireFillMode(undefined).ok).toBe(false)
    expect(requireFillMode("").ok).toBe(false)
    if (!requireFillMode(null).ok) {
      expect(requireFillMode(null).reason).toBe(FILL_MODE_REQUIRED_HINT)
    }
  })

  it("只接受按照模版生成或生成别的", () => {
    expect(requireFillMode("template")).toEqual({ ok: true, mode: "template" })
    expect(requireFillMode("free")).toEqual({ ok: true, mode: "free" })
    expect(isDeckFillMode("search")).toBe(false)
    expect(FILL_MODE_LABEL.template).toBe("按照模版生成")
    expect(FILL_MODE_LABEL.free).toBe("生成别的")
  })
})

describe("mustAttachLibraryScenes", () => {
  it("一键直出不超过 10 页且单发全册成功时也不能跳过抽模版", () => {
    expect(mustAttachLibraryScenes({ pageCount: 8, singleCallSucceeded: true, fillMode: "template" })).toBe(true)
    expect(mustAttachLibraryScenes({ pageCount: 8, singleCallSucceeded: true, fillMode: "free" })).toBe(true)
    expect(mustAttachLibraryScenes({ pageCount: 16, singleCallSucceeded: false })).toBe(true)
  })
})

describe("shouldFillTemplatePage", () => {
  it("只有按模版且命中现成页才套原版式", () => {
    expect(shouldFillTemplatePage("template", "matched")).toBe(true)
    expect(shouldFillTemplatePage("template", "missing")).toBe(false)
    expect(shouldFillTemplatePage("free", "matched")).toBe(false)
    expect(shouldFillTemplatePage(null, "matched")).toBe(false)
  })
})

describe("inferEditorFillMode", () => {
  it("优先用该页自己记下的方式", () => {
    expect(inferEditorFillMode({ fillMode: "template" }, "free")).toBe("template")
    expect(inferEditorFillMode({ fillMode: "free" }, "template")).toBe("free")
  })

  it("对上模版的旧页，即使没有 fillMode 也按模版填来重生", () => {
    expect(inferEditorFillMode({ libraryScene: { status: "matched" } })).toBe("template")
  })

  it("没有记录的旧页退回另行生成，不挡住编辑器里的生成本页", () => {
    expect(inferEditorFillMode({ title: "结论" } as { fillMode?: null })).toBe("free")
  })
})
