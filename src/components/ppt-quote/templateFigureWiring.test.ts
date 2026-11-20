// P0-2 补完接线守卫：模板（保真）通道必须把原生图示接进去，不能退回「模板版式 + 文字」。
//
// 背景：上一份验收报告把「套公司模板后架构页仍是模板文字」列为 P0-2 唯一未闭环风险。
// 本轮的修法是：导出侧规划一次 → 同一份 nativeOps 同时交给标准通道与保真通道。
// 缺任何一环（spec 字段、导出侧规划、引擎注入），套模板的册子就退回纯文字，而且
// 单看任何一侧都「没问题」——所以断在源码上。
import { sourceText } from "@/testing/hookSources"
import { describe, expect, it } from "vitest"

const EXPORTS = sourceText("src/pages/PptQuote/deckExports.ts")
const FIDELITY = sourceText("src/pages/PptQuote/templateFidelity.ts")
const XML = sourceText("src/pages/PptQuote/deckNativeFigureXml.ts")
const FIGURES = sourceText("src/pages/PptQuote/deckNativeFigures.ts")

describe("模板通道接入原生图示", () => {
  it("spec 有 nativeOps 字段（缺省=旧行为）", () => {
    expect(FIDELITY).toContain("nativeOps?: NativeOp[]")
  })

  it("引擎按 nativeOps 生成形状并注入 spTree", () => {
    expect(FIDELITY).toContain("nativeFigureToXml(")
    expect(FIDELITY).toContain("spec.nativeOps?.length")
    // 注入点是 spTree（与配图同一处），不改母版/版式
    expect(FIDELITY).toMatch(/lastIndexOf\("<\/p:spTree>"\)/)
  })

  it("导出侧规划一次并传给模板通道（与标准通道同源）", () => {
    expect(EXPORTS).toContain("planNativeFigure(nativeFig, TEMPLATE_FIGURE_PALETTE)")
    expect(EXPORTS).toContain("...(nativeOps?.length ? { nativeOps } : {})")
    // 有配图或有要点的页不交给模板通道，避免图示与文字/图叠在一起
    expect(EXPORTS).toContain("s.image || bodyBullets.length ? null :")
  })

  it("XML 序列化覆盖四类操作，且 anchor 合规", () => {
    for (const op of ['op === "rect"', 'op === "text"', 'op === "line"', 'op === "table"']) {
      expect(XML).toContain(op)
    }
    expect(XML).toContain('<a:tcPr anchor="ctr">')
    expect(XML).not.toContain('<a:anchor="ctr"/>')
  })

  it("几何按模板版心等比缩放（4:3/窄版心不溢出）", () => {
    expect(FIDELITY).toContain("Math.min((CW2 * 0.94)")
    expect(FIDELITY).toContain("const dx = Math.round")
  })

  it("规划层不新增模块名（只搬运 FigureSpec 里已有的）", () => {
    // 规划函数只读 spec.layers/steps/columns/items 的文本，不出现自造模块名的常量表
    expect(FIGURES).not.toMatch(/const\s+MODULE_NAMES\s*=/)
    expect(FIGURES).toContain("layer.modules")
  })
})
