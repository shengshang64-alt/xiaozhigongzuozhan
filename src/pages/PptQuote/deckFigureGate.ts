// ---------------------------------------------------------------------------
// 整册配图计划（原「配图能力门」，2026-11-04 引入；2026-11-19 收口来源）
//
// 2026-11-19 用户拍板的口径：
//   · 整册配图**只从本地素材库「01_架构图」取**；
//   · 配不上就标「缺本地架构图」，不用网图 / AI 插画 / 医院外景病房氛围图顶上；
//   · 产品界面、资质、Logo 不走生图。
//
// 于是本模块只剩两件事：
//   ① 把视觉计划翻成「每页要不要去本地架构图库找匹配」；
//   ② 给用户一句人话摘要（多少页待匹配、多少页靠自绘图示、多少页不配图）。
//
// 明确不再做的事：探测图库 Key / AI 生图 Key、排联网搜图与生图动作。
// 那两类动作已从整册生成链路移除——留着只能排出一堆不会执行的计划。
//
// 历史背景（保留，说明为什么这里曾经有"能力门"）：
//   原实现 runAutoFigure 无论有没有 Key 都逐页发起搜图/生图请求，缺 Key 时 12 页各失败
//   一次；本模块曾因此先探能力再排计划。现在整册根本不发远程请求，那层探测随之作废。
// ---------------------------------------------------------------------------

import type { Slide } from "./pptQuoteTypes"
import type { SlideVisualPlan } from "./deckVisualPlan"

/** 配图模式（与向导开关一致；2026-11-19 后 "search"/"search+ai" 均等价于"只查本地架构图"） */
export type FigureMode = "off" | "search" | "search+ai"

/** 每页的配图动作（只剩三种） */
export type FigureAction = "skip" | "local"

export interface FigurePageAction {
  /** 0 基页序（与 slides 数组对齐） */
  index: number
  /** 1 基页码（展示用） */
  page: number
  title: string
  action: FigureAction
  /** 去本地架构图库匹配用的 query（skip 时为空串） */
  query: string
  /** 为什么是这个动作（中文，可审计） */
  reason: string
}

export interface FigurePlan {
  actions: FigurePageAction[]
  /** 会去本地架构图库匹配的页数 */
  localCount: number
  /** 一句话人话摘要（可直接 toast） */
  summary: string
  /** 计划本身是否可执行（没有待匹配页时为 false，调用方给出说明后返回） */
  canProceed: boolean
}

/**
 * 单次自动配图的页数上限（按册大小自适应）。
 *
 * 2026-11-04 实测调整：原实现硬编码 12 页。真实方案汇报「含图页占 82%」，
 * 12 页上限意味着 100 页里只有 12% 能配上。新口径：小册（≤20 页）全配；
 * 大册按 50% 推算，封顶 60 页。
 *
 * 2026-11-19：上限保留。现在每页只是查一次本地素材列表（无网络往返），
 * 但"整册一半页面配同一批架构图"仍然不好看，配额继续当节奏阀用。
 */
export function autoFigurePageBudget(slideCount: number): number {
  const n = Math.max(0, Math.floor(Number(slideCount) || 0))
  if (n <= 20) return n // 小册全配（含封面/章节页会自动 skip）
  // 大册：按 50% 比例，封顶 60 页
  return Math.min(60, Math.max(12, Math.ceil(n * 0.5)))
}

/**
 * 按视觉计划排出每页是否去本地架构图库匹配。
 *
 * 规则（宁可标缺，不可瞎配）：
 *   · mode=off → 全 skip（不自动配图，用户逐页手动）
 *   · 已有 image → skip（不动用户已有的图）
 *   · visualType 不是 localArchitecture → skip（自绘图示/图表/论述页不需要位图）
 *   · localArchitecture → local（由执行层去 01_架构图 匹配，配不上标缺）
 */
export function planFigureActions(input: {
  slides: Slide[]
  visualPlan: SlideVisualPlan[]
  mode: FigureMode
  /** 最多给多少页配图；不传则按 autoFigurePageBudget(slides.length) 自适应 */
  maxPages?: number
}): FigurePlan {
  const { slides, visualPlan, mode } = input
  const maxPages = input.maxPages ?? autoFigurePageBudget(slides.length)
  const planByPage = new Map(visualPlan.map((p) => [p.page - 1, p]))
  const actions: FigurePageAction[] = []

  for (let i = 0; i < slides.length; i += 1) {
    const s = slides[i]
    const p = planByPage.get(i)
    const page = i + 1
    const title = s?.title ?? ""

    const push = (action: FigureAction, reason: string, query = ""): void => {
      actions.push({ index: i, page, title, action, query, reason })
    }

    if (mode === "off") {
      push("skip", "自动配图已关闭")
      continue
    }
    if (!p) {
      push("skip", "该页不在视觉计划内")
      continue
    }
    if (s.image) {
      push("skip", "该页已有图片")
      continue
    }
    // 缺项页只标缺：不配架构图，避免"配了图看起来像已补齐"
    if (/缺项/.test(title) || (s.pendingFields ?? []).some((f) => /缺项|待补充/.test(f))) {
      push("skip", "缺项页只标缺，不配图")
      continue
    }
    if (p.visualType !== "localArchitecture") {
      push(
        "skip",
        p.visualType === "none" ? "该页无需配图" : "该页用系统自绘图示/图表，不需要位图",
      )
      continue
    }

    const query = (p.query || s.title || "").trim()
    // 排队上限：超出不记账（避免用户以为"这页失败了"）
    if (actions.filter((a) => a.action === "local").length >= maxPages) {
      push("skip", `超过单次自动配图上限 ${maxPages} 页`)
      continue
    }
    push("local", "按视觉计划去本地 01_架构图 匹配，配不上标「缺本地架构图」", query)
  }

  const localCount = actions.filter((a) => a.action === "local").length
  return {
    actions,
    localCount,
    canProceed: localCount > 0,
    summary: summarizeFigurePlan(actions, mode),
  }
}

/** 把计划压成一句人话（可直接 toast；不写英文错误码） */
export function summarizeFigurePlan(actions: FigurePageAction[], mode: FigureMode): string {
  if (mode === "off") return "自动配图已关闭，逐页手动选图"
  const local = actions.filter((a) => a.action === "local").length
  const noNeed = actions.filter((a) => a.action === "skip" && /无需配图|自绘图示/.test(a.reason)).length
  const bits: string[] = []
  if (local) bits.push(`${local} 页去本地架构图库匹配`)
  if (noNeed) bits.push(`${noNeed} 页自带图示无需配图`)
  if (!bits.length) return "没有需要配图的页"
  return `配图计划：${bits.join("，")}（先本地，找不到再 AI 生图；不用网图或氛围图）`
}

/**
 * 整册配图的一句人话口径（旧签名保留，供既有调用点平滑迁移）。
 *
 * 2026-11-19：不再区分"缺图库 Key / 缺 AI 生图 Key"——整册配图不发远程请求，
 * 因此永远只有一句话：去本地架构图库匹配，配不上标缺。
 */
export function figureCapabilityNotice(mode: FigureMode): string {
  if (mode === "off") return ""
  return "整册配图先用模版自带图和本地「01_架构图」，找不到再走 AI 生图；不用网图或氛围图顶上。"
}
