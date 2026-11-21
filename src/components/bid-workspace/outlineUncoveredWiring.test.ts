// P0-1 收口接线：大纲页必须能把「未落点条款」点开看，并补入大纲。
//
// 背景：原来大纲页「条款覆盖」只显示一行「差 N 条」——用户不知道该补哪几条、
// 看不到原文、也没有入口。任务书要求「失败和缺项要可见、可补确认、可重试」。
//
// 断在源码上（与仓内其它 wiring 守卫同口径）：ComposeStep 依赖链太重，
// 为一行交互挂整页渲染成本过高；这里锁住「数据 → 渲染 → 回调」三段都在。
import { HOOK_PATH, sourceText } from "@/testing/hookSources"
import { describe, expect, it } from "vitest"

const COMPOSE = sourceText("src/components/bid-workspace/ComposeStep.tsx")
const HOOK = sourceText(HOOK_PATH)

describe("大纲页 · 未落点条款可查看可补入", () => {
  it("点得开：条款覆盖行在有条款未落点时是按钮，不是静态文字", () => {
    expect(COMPOSE).toContain("看未落点 {p.uncoveredClauses.length} 条")
    expect(COMPOSE).toContain("setUncoveredOpen((v) => !v)")
  })

  it("看得见：列出编号 + 原文首段，并说明还有多少条", () => {
    expect(COMPOSE).toContain("p.uncoveredClauses.slice(0, 10)")
    expect(COMPOSE).toContain("{c.no || c.id}")
    expect(COMPOSE).toContain("另有 {p.uncoveredClauses.length - 10} 条")
  })

  it("补得进：逐条补入与全部补入都接的是既有回调", () => {
    expect(COMPOSE).toContain("p.addClauseToOutline(c.id)")
    expect(COMPOSE).toContain("p.addAllClausesToOutline()")
  })

  it("说清后果：补入只新增节点、不改正文，补完再确认大纲", () => {
    expect(COMPOSE).toContain("补入只新增大纲节点，不改已有章节与正文")
    expect(COMPOSE).toContain("补完后再点「确认大纲」")
  })

  it("没有未落点条款时不渲染这块（不制造空面板）", () => {
    expect(COMPOSE).toContain("uncoveredOpen && p.uncoveredClauses.length > 0")
  })

  it("补入走的是「只增不删」的实现（不做破坏性重建）", () => {
    const seg = HOOK.slice(HOOK.indexOf("const addAllClausesToOutline"))
    const body = seg.slice(0, 1400)
    expect(body).toContain("applyOutlineWithChapters")
    expect(body).not.toContain("content: \"\"")
  })
})

describe("大纲页 · 未落点条款可回原文对读", () => {
  it("每行带「看原文」，用 ParseOriginalDialog 本地定位", () => {
    expect(COMPOSE).toContain("setClauseLocate({ title: `${c.no || c.id}`, excerpt: c.text })")
    expect(COMPOSE).toContain("<ParseOriginalDialog")
    expect(COMPOSE).toContain("tenderText={proj.tender_text}")
  })

  it("没传招标原文时不渲染入口（不做点了没反应的按钮）", () => {
    expect(COMPOSE).toContain("proj.tender_text?.trim() ? (")
  })

  it("看原文与补入并存（先核对原文再决定补入）", () => {
    expect(COMPOSE).toContain("p.addClauseToOutline(c.id)")
  })
})
