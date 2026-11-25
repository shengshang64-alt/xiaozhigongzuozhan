// ---------------------------------------------------------------------------
// 整册配图计划单测（原「配图能力门」，2026-11-04；2026-11-19 按来源收口改写）
//
// 用户口径（2026-11-19）：
//   · 整册配图只从本地素材库「01_架构图」取；
//   · 配不上标「缺本地架构图」，不用网图 / AI 插画 / 医院外景病房氛围图顶上；
//   · 产品界面、资质、Logo 不走生图。
//
// 所以本测试要钉住的重点不是"能不能搜到图"，而是：
//   ① 计划里**不再出现联网搜图 / AI 生图动作**（这类远程请求已从整册链路移除）；
//   ② 只有 localArchitecture 页会进入本地匹配队列；
//   ③ 已有图片、自绘图示、论述页一律 skip，且理由可读。
// ---------------------------------------------------------------------------
import { describe, expect, it } from "vitest"
import type { Slide } from "./pptQuoteTypes"
import type { SlideVisualPlan, VisualType } from "./deckVisualPlan"
import {
  autoFigurePageBudget,
  figureCapabilityNotice,
  planFigureActions,
  summarizeFigurePlan,
} from "./deckFigureGate"

function slide(title: string, extra: Partial<Slide> = {}): Slide {
  return { id: title, title, bullets: [], notes: "", ...extra }
}

function vp(page: number, visualType: VisualType, query = "查询词"): SlideVisualPlan {
  return { page, visualType, purpose: "p", placement: "right", query, reason: "r", hasSource: false }
}

describe("planFigureActions · 只排本地架构图匹配", () => {
  const slides = [
    slide("封面"),
    slide("总体架构分层"),
    slide("实施路径"),
    slide("已有图片的页", { image: "data:image/png;base64,xx" }),
    slide("论述页"),
  ]
  const plan = [
    vp(1, "none"),
    vp(2, "localArchitecture", "总体架构"),
    vp(3, "vectorDiagram"),
    vp(4, "localArchitecture", "总体架构"),
    vp(5, "none"),
  ]

  it("只有 localArchitecture 页进入本地匹配队列，其余全 skip", () => {
    const r = planFigureActions({ slides, visualPlan: plan, mode: "search+ai" })
    expect(r.localCount).toBe(1)
    expect(r.canProceed).toBe(true)
    const local = r.actions.filter((a) => a.action === "local")
    expect(local.map((a) => a.index)).toEqual([1])
    expect(local[0].query).toBe("总体架构")
    // 已有图片的页（index 3）即使计划是 localArchitecture 也要 skip
    expect(r.actions.find((a) => a.index === 3)?.action).toBe("skip")
    expect(r.actions.find((a) => a.index === 3)?.reason).toContain("已有图片")
  })

  it("计划里不再有远程动作（search / ai / fallback 均已退场）", () => {
    const r = planFigureActions({ slides, visualPlan: plan, mode: "search+ai" })
    const kinds = new Set(r.actions.map((a) => a.action))
    expect([...kinds].sort()).toEqual(["local", "skip"])
  })

  it("mode=off：全部 skip，一页都不匹配", () => {
    const r = planFigureActions({ slides, visualPlan: plan, mode: "off" })
    expect(r.localCount).toBe(0)
    expect(r.canProceed).toBe(false)
    expect(r.actions.every((a) => a.action === "skip")).toBe(true)
  })

  it("自绘图示 / 论述页 skip 且理由可读", () => {
    const r = planFigureActions({ slides, visualPlan: plan, mode: "search" })
    expect(r.actions.find((a) => a.index === 2)?.reason).toContain("自绘图示")
    expect(r.actions.find((a) => a.index === 4)?.reason).toContain("无需配图")
  })

  it("skip 页不带 query（不进匹配队列）", () => {
    const r = planFigureActions({ slides, visualPlan: plan, mode: "search" })
    for (const a of r.actions.filter((x) => x.action === "skip")) expect(a.query).toBe("")
  })

  it("maxPages 上限生效：拦截的页按 skip 记账，不算失败", () => {
    const many = Array.from({ length: 20 }, (_, i) => slide(`页${i}`))
    const manyPlan = many.map((_, i) => vp(i + 1, "localArchitecture"))
    const r = planFigureActions({ slides: many, visualPlan: manyPlan, mode: "search", maxPages: 5 })
    expect(r.localCount).toBe(5)
    expect(r.actions.filter((a) => /超过单次自动配图上限/.test(a.reason)).length).toBe(15)
  })

  it("无视觉计划的页 skip（不按标题瞎猜）", () => {
    const r = planFigureActions({ slides: [slide("无计划页")], visualPlan: [], mode: "search" })
    expect(r.actions[0].action).toBe("skip")
    expect(r.localCount).toBe(0)
  })
})

describe("summarizeFigurePlan / figureCapabilityNotice · 人话提示", () => {
  it("摘要说清几页去本地架构图库、几页自带图示，并写明不联网不生图", () => {
    const actions = planFigureActions({
      slides: [slide("a"), slide("b")],
      visualPlan: [vp(1, "localArchitecture"), vp(2, "vectorDiagram")],
      mode: "search+ai",
    }).actions
    const text = summarizeFigurePlan(actions, "search+ai")
    expect(text).toContain("本地架构图库")
    expect(text).toContain("不联网")
    expect(text).not.toMatch(/Error|undefined|null/)
  })

  it("模式开启时就一句口径：只取本地架构图、配不上标缺", () => {
    const notice = figureCapabilityNotice("search+ai")
    expect(notice).toContain("01_架构图")
    expect(notice).toContain("缺本地架构图")
    // 不再提 Key / 生图配置（整册链路不发远程请求）
    expect(notice).not.toContain("API Key")
  })

  it("模式关闭 → 不需要提示（空串）", () => {
    expect(figureCapabilityNotice("off")).toBe("")
  })
})

// ---------------------------------------------------------------------------
// 配图页数预算（2026-11-04 实测调整；2026-11-19 保留为节奏阀）
// ---------------------------------------------------------------------------
describe("autoFigurePageBudget · 配图预算随册大小自适应", () => {
  it("小册（≤20 页）全配", () => {
    expect(autoFigurePageBudget(0)).toBe(0)
    expect(autoFigurePageBudget(10)).toBe(10)
    expect(autoFigurePageBudget(20)).toBe(20)
  })

  it("大册按 50% 推算，且远高于原来的 12 页", () => {
    expect(autoFigurePageBudget(40)).toBe(20)
    expect(autoFigurePageBudget(100)).toBe(50)
    expect(autoFigurePageBudget(100)).toBeGreaterThan(12)
  })

  it("封顶 60 页（保留防跑太久的安全阀）", () => {
    expect(autoFigurePageBudget(200)).toBe(60)
    expect(autoFigurePageBudget(1000)).toBe(60)
  })

  it("脏入参不炸、不返回负数", () => {
    expect(autoFigurePageBudget(-5)).toBe(0)
    expect(autoFigurePageBudget(Number.NaN)).toBe(0)
  })

  it("planFigureActions 不传 maxPages 时用自适应预算（而非写死 12）", () => {
    const slides = Array.from({ length: 40 }, (_, i) => slide(`第${i + 1}页`))
    const plans = Array.from({ length: 40 }, (_, i) => vp(i + 1, "localArchitecture"))
    const plan = planFigureActions({ slides, visualPlan: plans, mode: "search" })
    const local = plan.actions.filter((a) => a.action === "local")
    expect(local.length).toBe(20)
    expect(local.length).toBeGreaterThan(12)
  })
})
