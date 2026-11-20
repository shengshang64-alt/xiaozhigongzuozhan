// P0-2：结构自检面板的确定性修复建议（纯函数，不依赖渲染）。
//
// 用户口径：生成后结构自检要「能看见、能就地改」——缺架构页/流程页、纯文字超比例、
// 声明结构化却没画出来，都要逐页点名并给出下一步，而不是只弹一句"不达标"。
import { describe, expect, it } from "vitest"
import { buildStructureFixSuggestions } from "@/pages/PptQuote/deckStructureFixes"
import type { Slide } from "@/pages/PptQuote/pptQuoteTypes"

function slide(patch: Partial<Slide> & { id: string; title: string }): Slide {
  return { bullets: [], notes: "", ...patch } as Slide
}

describe("buildStructureFixSuggestions", () => {
  it("声明 architecture 但没有图示 → 报「没有图示」", () => {
    const fixes = buildStructureFixSuggestions([
      slide({ id: "a", title: "分层架构页", kind: "architecture", layout: "image-right" }),
    ])
    expect(fixes.some((f) => f.kind === "missingFigure" && f.page === 1)).toBe(true)
  })

  it("有 architecture 图示数据 → 不再报缺图（可由原生形状画出）", () => {
    const fixes = buildStructureFixSuggestions([
      slide({
        id: "a",
        title: "分层架构页",
        kind: "architecture",
        layout: "image-right",
        figures: [{ type: "architecture", title: "架构", layers: [{ name: "业务层", modules: ["HIS"] }] }],
      }),
    ])
    expect(fixes.filter((f) => f.kind === "missingFigure")).toHaveLength(0)
  })

  it("空白页点名为「空白页」", () => {
    const fixes = buildStructureFixSuggestions([slide({ id: "b", title: "空白内容页", kind: "bullets" })])
    expect(fixes.some((f) => f.kind === "textOnly" && f.page === 1)).toBe(true)
  })

  it("标了缺本地架构图且无图示 → 报缺图，并提示可改用原生形状", () => {
    const fixes = buildStructureFixSuggestions([
      slide({
        id: "c",
        title: "总体架构",
        kind: "bullets",
        bullets: ["平台分三层", "统一接入", "数据共享"],
        pendingFields: ["缺本地架构图"],
      }),
    ])
    const hit = fixes.find((f) => f.kind === "missingLocalImage")
    expect(hit).toBeTruthy()
    expect(hit!.hint).toContain("原生形状")
    // 口径：只用本地 01_架构图或原生形状，明确不联网、不生图
    expect(hit!.hint).toContain("不用网图")
  })

  it("健康页不产生建议", () => {
    const fixes = buildStructureFixSuggestions([
      slide({ id: "d", title: "结论页", kind: "bullets", bullets: ["要点一", "要点二"] }),
    ])
    expect(fixes).toHaveLength(0)
  })

  it("建议里的「去这页」页码是 1 基，与界面一致", () => {
    const fixes = buildStructureFixSuggestions([
      slide({ id: "e", title: "空一", kind: "bullets" }),
      slide({ id: "f", title: "空二", kind: "bullets" }),
    ])
    expect(fixes.map((f) => f.page)).toEqual([1, 2])
  })
})
