// 正文页顶部三条状态条的样式一致性守卫（UI 增量打磨，2026-11-20）。
//
// 背景：篇幅预算 / 疑似越界 / 知识库依据这三条是同一种东西（当前章状态 + 一句解释 + 展开动作），
// 之前各长成一样：8px 与 6px 圆角混用、有阴影与无阴影混用、10px 与 12px 内边距混用、
// 14px 与 11.5px 字号混用，右侧动作三种写法。三条并排时明显不像一个系统。
//
// 本测试断在源码上（走 hookSources 单一入口），锁住四条口径：
//   ① 三条都从 editorStrip 取外壳与标题行类，不各自手写圆角/内边距；
//   ② 组件自身不再带 mx-/mt- 外边距（间距由父容器统一 8px）；
//   ③ 父容器用 space-y-2 + px-3 统一收口；
//   ④ 越界条的删除动作独立成行（不再与正文同行挤压）。
import { sourceText } from "@/testing/hookSources"
import { describe, expect, it } from "vitest"

const BUDGET = sourceText("src/components/bid-workspace/ChapterBudgetBar.tsx")
const OVERREACH = sourceText("src/components/bid-workspace/OverreachCheckBar.tsx")
const KB = sourceText("src/components/bid-workspace/KbGroundingCard.tsx")
const COMPOSE = sourceText("src/components/bid-workspace/ComposeStep.tsx")
const STRIP = sourceText("src/components/bid-workspace/editorStrip.ts")

describe("正文页三条状态条：同一套外壳", () => {
  it("editorStrip 提供统一外壳且口径写死（6px 圆角、8px 内边距、12px 文字）", () => {
    expect(STRIP).toContain("export function editorStripClass")
    expect(STRIP).toContain("rounded-md border")
    expect(STRIP).toContain("px-2 py-2")
    expect(STRIP).toContain("text-xs")
    // 行内状态条不加阴影（规范：静态卡片才有 sh-1）
    expect(STRIP).not.toContain("shadow")
  })

  it("三条都引用统一外壳，不再各自手写圆角与阴影", () => {
    for (const [name, src] of [
      ["篇幅条", BUDGET],
      ["越界条", OVERREACH],
      ["知识库条", KB],
    ] as const) {
      expect(src, `${name}未使用 editorStripClass`).toContain("editorStripClass(")
      expect(src, `${name}仍在手写圆角`).not.toMatch(/rounded-(lg|md)\b[\s\S]{0,40}border border-border bg-card px-/)
      expect(src, `${name}仍带阴影`).not.toContain("shadow-md")
    }
  })

  it("组件自身不再带外边距（间距由父容器统一）", () => {
    for (const [name, src] of [
      ["越界条", OVERREACH],
      ["知识库条", KB],
    ] as const) {
      expect(src, `${name}仍在自定外边距`).not.toMatch(/className="mx-3 mt-2/)
    }
  })

  it("父容器用 8px 间距 + 统一左右内边距收口三条", () => {
    expect(COMPOSE).toContain('className="space-y-2 px-3 pt-2"')
    const seg = COMPOSE.slice(COMPOSE.indexOf('className="space-y-2 px-3 pt-2"'))
    const body = seg.slice(0, seg.indexOf("（下方为正文编辑区）") >= 0 ? 4000 : 2600)
    expect(body).toContain("<ChapterBudgetBar")
    expect(body).toContain("<OverreachCheckBar")
    expect(body).toContain("<KbGroundingCard")
  })

  it("越界条的删除动作独立成行靠右（不与正文同行挤压）", () => {
    expect(OVERREACH).toContain("mt-1 flex items-center justify-end gap-1")
    expect(OVERREACH).toContain("确认删这句")
  })

  it("篇幅条进度条留出内边距（不被圆角裁切）", () => {
    expect(BUDGET).toContain("mx-2 mb-2 h-1")
  })

  // 2026-11-28（目视评审 P8）：篇幅条曾写死 500 字/页，与页头 formatCharsPerPage（默认 950）不同源，
  // 同屏出现「本章约 21 页 / 全文约 11 页」。现在页数必须走 estimatePagesFromChars + 传入的每页字数。
  it("篇幅条页数与页头同源：走 estimatePagesFromChars，不再写死 500 字/页", () => {
    expect(BUDGET).not.toContain("charCount / 500")
    expect(BUDGET).toContain("estimatePagesFromChars(charCount, charsPerPage)")
    expect(BUDGET).toContain("charsPerPage = DEFAULT_CHARS_PER_PAGE")
    expect(COMPOSE).toContain("charsPerPage={formatCharsPerPage(proj.format_settings)}")
  })
})
