import { describe, expect, it } from "vitest"
import { OutlineRefPageSchema, activeRefPage, parseRefPages } from "./deckSchema"
import { normalizeSlidePlan, type SlidePlan } from "./pptQuoteTypes"

describe("大纲参考页模型", () => {
  it("接受手动指定的参考页，并预留索引字段", () => {
    const r = OutlineRefPageSchema.safeParse({
      id: "ref-1",
      source: "manual",
      title: "总体架构示意页",
      sourceFile: "demo-outline.pptx",
      pageNo: 4,
      layoutTag: "architecture",
      year: 2024,
      note: "只借鉴分层版式",
    })
    expect(r.success).toBe(true)
    if (r.success) {
      expect(r.data.source).toBe("manual")
      expect(r.data.pageNo).toBe(4)
      expect(r.data.thumbPath).toBeUndefined()
    }
  })

  it("拒绝空标题；库索引来源也必须带标题（不伪造库数据）", () => {
    expect(OutlineRefPageSchema.safeParse({ id: "r1", source: "manual", title: "" }).success).toBe(false)
    const idx = OutlineRefPageSchema.safeParse({
      id: "r2",
      source: "library-index",
      title: "实施路径示意",
      pageNo: 2,
    })
    expect(idx.success).toBe(true)
  })

  it("parseRefPages 丢掉非法项，最多保留 3 条", () => {
    const pages = parseRefPages([
      { id: "a", source: "manual", title: "页甲" },
      { id: "", title: "坏的" },
      { id: "b", source: "manual", title: "页乙" },
      { id: "c", source: "manual", title: "页丙" },
      { id: "d", source: "manual", title: "页丁" },
    ])
    expect(pages.map((p) => p.id)).toEqual(["a", "b", "c"])
  })

  it("activeRefPage 优先返回选中项，否则第一项", () => {
    const pages = parseRefPages([
      { id: "a", source: "manual", title: "页甲" },
      { id: "b", source: "manual", title: "页乙" },
    ])
    expect(activeRefPage({ refPages: pages })?.id).toBe("a")
    expect(activeRefPage({ refPages: pages, activeRefPageId: "b" })?.id).toBe("b")
    expect(activeRefPage({ refPages: pages, activeRefPageId: "missing" })?.id).toBe("a")
    expect(activeRefPage({})).toBeUndefined()
  })
})

describe("normalizeSlidePlan 保留参考页", () => {
  it("合法 refPages / activeRefPageId 不被丢弃", () => {
    const out = normalizeSlidePlan(
      {
        slides: [
          {
            id: "s1",
            title: "平台分三层承载全部业务",
            kind: "architecture",
            intent: "讲清分层",
            refPages: [{ id: "ref-1", source: "manual", title: "总体架构示意页", pageNo: 3 }],
            activeRefPageId: "ref-1",
          },
        ],
      },
      1,
    )
    expect(out).toHaveLength(1)
    expect(out[0].activeRefPageId).toBe("ref-1")
    expect(out[0].refPages).toEqual([
      expect.objectContaining({ id: "ref-1", title: "总体架构示意页", pageNo: 3, source: "manual" }),
    ])
  })

  it("没有参考页的旧大纲仍然可归一化", () => {
    const out: SlidePlan[] = normalizeSlidePlan({ slides: [{ title: "分三期落地先试点后推广", kind: "flow" }] }, 1)
    expect(out[0].kind).toBe("flow")
    expect(out[0].refPages).toBeUndefined()
    expect(out[0].activeRefPageId).toBeUndefined()
  })
})
