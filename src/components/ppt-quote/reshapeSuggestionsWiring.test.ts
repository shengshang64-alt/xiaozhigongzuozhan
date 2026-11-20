// P0-2 收口接线守卫：整册「形态优化建议」必须有读取与应用入口。
//
// 背景：生成落库前的自动整形（autoReshapeSlides）已恢复，但整形后仍无视觉形态的残余页
// 会由 suggestReshape 出**可选建议**并写进 localStorage `pp_reshape_suggestions_<deckId>`——
// 此前全仓没有任何读取/应用入口，建议永远落不了地（与 2026-10-30 那次同类断链）。
// 这类「写了没人读」单看写入侧或读取侧都「没问题」，必须断在源码上。
import { sourceText } from "@/testing/hookSources"
import { describe, expect, it } from "vitest"

const PPT_HOOK = sourceText("src/pages/PptQuote/usePptQuote.ts")
const EDITOR = sourceText("src/components/ppt-quote/DeckEditorWorkspace.tsx")
const PAGE = sourceText("src/pages/PptQuote/PptQuotePage.tsx")
const RESHAPE = sourceText("src/pages/PptQuote/deckReshape.ts")

describe("整形建议：写进去必须有人读、有人应用", () => {
  it("hook 事件驱动读取：打开 deck 与生成落库两个点都会同步建议", () => {
    // 读取器（openDeck 切册时调用）+ 生成写入点同步 setState（不用 effect 里同步 setState）
    expect(PPT_HOOK).toContain("const readReshapeSuggestions = useCallback")
    expect(PPT_HOOK).toContain("readReshapeSuggestions(clean.id)")
    const writes = PPT_HOOK.split("setReshapeSuggestions(reshapeSuggestions)").length - 1
    expect(writes, "两条生成路径写键后都同步 setState").toBe(2)
  })

  it("应用回调：按 slideIndex 落 patch、清建议键、不调模型", () => {
    const start = PPT_HOOK.indexOf("const applyReshapeSuggestions = useCallback")
    expect(start).toBeGreaterThan(0)
    const body = PPT_HOOK.slice(start, PPT_HOOK.indexOf("}, [reshapeSuggestions"))
    expect(body).toContain("sug.patch ?? {}")
    expect(body).toContain("pp_reshape_suggestions_${rec.id}")
    expect(body).not.toContain("llmGenerate")
    // 应用成功即清键（避免重复应用）
    expect(body).toContain("removeItem")
  })

  it("越界 slideIndex 跳过不崩（页面顺序可能已变）", () => {
    const start = PPT_HOOK.indexOf("const applyReshapeSuggestions = useCallback")
    const body = PPT_HOOK.slice(start, PPT_HOOK.indexOf("}, [reshapeSuggestions"))
    expect(body).toContain("idx < 0 || idx >= slides.length")
  })

  it("界面在检查页签渲染建议面板，点「一键应用」才写入", () => {
    expect(EDITOR).toContain("reshapeSuggestions.length ? (")
    expect(EDITOR).toContain("一键应用")
    expect(EDITOR).toContain("不重调模型、不编内容")
  })

  it("页面显式补传（props 链不缺环）", () => {
    expect(PAGE).toContain("reshapeSuggestions={p.reshapeSuggestions}")
    expect(PAGE).toContain("onApplyReshapeSuggestions={() => void p.applyReshapeSuggestions()}")
  })

  it("建议 patch 只换形态：suggestReshape 不生成正文文案", () => {
    // 建议的 patch 来自 tryXxx（只产出 layout/figures/kpi 等形态字段），不允许塞 bullets 正文
    expect(RESHAPE).toContain("export type ReshapeSuggestion")
    expect(RESHAPE).toContain("patch: Partial<Slide>")
  })
})
