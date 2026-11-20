// P0-3 接线守卫：知识库检索必须真的进入生成主流程，且来源/未覆盖在界面上看得见。
//
// 断在源码上（hookSources 单一入口）的原因：本仓反复出现「纯函数写好了、调用链没接」，
// 这类缺失运行时测试抓不到（生成要走真实模型），但源码里缺一行就永久失效。
import { sourceText } from "@/testing/hookSources"
import { describe, expect, it } from "vitest"

const HOOK = sourceText("src/pages/BidWorkspace/useBidWorkspace.ts")
const CHAPTER_PROMPT = sourceText("src/pages/BidWorkspace/prompts/bidChapter.ts")
const SECTION_PROMPT = sourceText("src/pages/BidWorkspace/prompts/bidSection.ts")
const COMPOSE = sourceText("src/components/bid-workspace/ComposeStep.tsx")
const KB_CARD = sourceText("src/components/bid-workspace/KbGroundingCard.tsx")
const ATOM = sourceText("src/pages/PptQuote/deckAtomInject.ts")
const PPT_HOOK = sourceText("src/pages/PptQuote/usePptQuote.ts")
const PAGE_GEN = sourceText("src/pages/PptQuote/deckPageGen.ts")

describe("P0-3 正文/主观材料：先检索再写", () => {
  it("生成链路用 kbGroundingFor 同时产出注入块与台账（不是只拼素材字符串）", () => {
    expect(HOOK).toContain("const kbGroundingFor = async")
    expect(HOOK).toContain("buildKbGroundingLedger({")
    expect(HOOK).toContain("kbGrounding: kbGroundingPromptBlock(")
  })

  it("章级与节级都注入诚实写作规则", () => {
    expect(CHAPTER_PROMPT).toContain("opts.kbGrounding")
    expect(SECTION_PROMPT).toContain("opts.kbGrounding")
  })

  it("台账随章节落库（单章 / 批量 / 断点续跑三个写回点都有）", () => {
    const spots = HOOK.split("kb_grounding: chapterKbGrounding(out.kbGrounding)!").length - 1
    expect(spots, "单章 + 批量 + 续跑三处").toBeGreaterThanOrEqual(3)
  })

  it("素材注入关闭 / 空库 / 检索失败各有独立状态（不假装检索过）", () => {
    expect(HOOK).toContain("librarySize: null")
    expect(HOOK).toContain("librarySize: 0")
    expect(HOOK).toContain("kbError")
  })
})

describe("P0-3 界面：来源与未覆盖可见", () => {
  it("正文页渲染知识库依据卡", () => {
    expect(COMPOSE).toContain("<KbGroundingCard")
    expect(COMPOSE).toContain("chapter={p.activeChapter}")
  })

  it("依据卡明确区分命中 / 未覆盖 / 空库 / 失败 / 未记录", () => {
    for (const label of ["知识库已命中", "知识库未覆盖", "知识库为空", "知识库检索失败", "未检索知识库", "未记录知识库依据"]) {
      expect(KB_CARD).toContain(label)
    }
  })

  it("未命中时明确要求标【待填】，并列出未覆盖条款", () => {
    expect(KB_CARD).toContain("【待填】")
    expect(KB_CARD).toContain("uncoveredClauseNos")
  })

  it("不做第二套生成链路（卡片只显示依据，不自己调模型/写正文）", () => {
    // 注释里可以说明「不做一键补全」，但不得真的引入生成入口或写正文的调用
    expect(KB_CARD).not.toContain("generateChapter")
    expect(KB_CARD).not.toContain("llmGenerate")
    expect(KB_CARD).not.toContain("updateChapter")
    expect(KB_CARD).not.toMatch(/onClick=\{[^}]*生成/)
  })
})

describe("P0-3 PPT：架构/流程页的检索来源可追溯", () => {
  it("知识原子命中会写成 sourceRefs（PPT 里能看到来自哪篇笔记）", () => {
    expect(ATOM).toContain("export function atomSourceRefsForPage")
    expect(ATOM).toContain("kb-atom:")
    expect(ATOM).toContain("materialName")
  })

  it("逐页生成把原子来源并进 slide.sourceRefs（与上传素材合并、不覆盖）", () => {
    expect(PAGE_GEN).toContain("atomRefs?: Slide[\"sourceRefs\"]")
    expect(PAGE_GEN).toContain("...(atomRefs ?? []).filter(")
  })

  it("两条 PPT 生成路径都接入 atomRefsFor", () => {
    const n = PPT_HOOK.split("atomRefsFor: (one) => atomSourceRefsForPage(pageAtoms, one.title)").length - 1
    expect(n, "一键直出 + 大纲确认后生成").toBe(2)
  })

  it("PPT 没有来源时如实说明，不假装有素材", () => {
    const panel = sourceText("src/components/ppt-quote/DeckSourcePanel.tsx")
    expect(panel).toContain("知识库未覆盖")
    expect(panel).toContain("整册没有任何素材引用")
  })
})

describe("P0-3 收口：检索失败可重试，且只动台账", () => {
  it("hook 提供只重跑检索的方法，且只写 kb_grounding 一个字段", () => {
    expect(HOOK).toContain("const retryChapterKbGrounding = useCallback")
    const seg = HOOK.slice(HOOK.indexOf("const retryChapterKbGrounding = useCallback"))
    const depMark = "[blockIfArchived, updateChapter, userId]"
    const body = seg.slice(0, seg.indexOf(depMark))
    // 只更新台账：不允许改正文 / 配图 / 状态
    expect(body).toContain("kb_grounding:")
    expect(body).not.toContain("content:")
    expect(body).not.toContain("figures:")
    expect(body).not.toContain("gen_status")
  })

  it("重试不调模型（不花钱）", () => {
    const seg = HOOK.slice(HOOK.indexOf("const retryChapterKbGrounding = useCallback"))
    const depMark = "[blockIfArchived, updateChapter, userId]"
    const body = seg.slice(0, seg.indexOf(depMark))
    expect(body).not.toContain("llmGenerate")
    expect(body).not.toContain("buildBidChapterMessages")
  })

  it("失败记 error、关闭素材注入记 skipped（语义不混）", () => {
    const seg = HOOK.slice(HOOK.indexOf("const retryChapterKbGrounding = useCallback"))
    const depMark = "[blockIfArchived, updateChapter, userId]"
    const body = seg.slice(0, seg.indexOf(depMark))
    expect(body).toContain("...(error ? { error } : {})")
    expect(body).toContain("librarySize: null")
    expect(body).toContain("素材注入当前是关闭的")
  })

  it("界面与页面都接线（组件 props + 页面两屏显式传入）", () => {
    expect(COMPOSE).toContain("retryChapterKbGrounding")
    expect(COMPOSE).toContain("kbRetryBusy")
    const PAGE = sourceText("src/pages/BidWorkspace/BidWorkspacePage.tsx")
    const n = PAGE.split("retryChapterKbGrounding={p.retryChapterKbGrounding}").length - 1
    expect(n, "③ 大纲屏与 ④ 正文屏各传一次").toBe(2)
  })
})
