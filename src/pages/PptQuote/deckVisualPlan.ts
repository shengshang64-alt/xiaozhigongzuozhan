// ---------------------------------------------------------------------------
// PPT 全册视觉计划（2026-10-30 补齐 6；2026-11-19 收口配图来源）
//
// 配图来源口径（2026-11-19 用户拍板）：
//   · 整册配图**只从本地素材库「01_架构图」取**；配不上就标「缺本地架构图」；
//   · 不用网图、AI 插画、医院外景/病房氛围图顶替；
//   · 产品界面、资质、Logo 不走生图；自绘架构/流程/表格/图表仍由系统确定性绘制。
//
// 所以本模块的 per-page 决策只有四类落点：
//   localArchitecture（本地架构图，执行时去 01_架构图 匹配）/ vectorDiagram（自绘）/
//   chart（数据图表）/ none（不配图）。
//   决策**不再产出 stockPhoto / aiIllustration**——这两类来源已停用（类型保留仅为兼容）。
//
// 不做的事：不生成图片、不调 API——只做决策。执行由 usePptQuote 按计划进行。
// ---------------------------------------------------------------------------

import type { Slide } from "./pptQuoteTypes"
import type { SlideKindZ as KindZ } from "./deckSchema"
import { KIND_LABEL } from "./deckSchema"

// ===========================================================================
// 一、视觉类型（7 种，对应需求 §六.1）
// ===========================================================================

export const VISUAL_TYPES = [
  "none", // 不配图（纯论述页，强行配图反而干扰）
  "companyAsset", // 已有真实图片（用户上传/已配）
  "vectorDiagram", // 自绘矢量图（架构/流程/时间线/对比）
  "chart", // 数据图表（必须来自可靠数据）
  "localArchitecture", // 本地素材库「01_架构图」（整册配图唯一来源）
  "aiIllustration", // 已停用：保留类型仅为兼容存量数据，决策不再产出
  "stockPhoto", // 已停用：保留类型仅为兼容存量数据，决策不再产出
  "productScreenshot", // 真实产品界面（只能用用户上传的）
] as const
export type VisualType = (typeof VISUAL_TYPES)[number]

export const VISUAL_TYPE_LABEL: Record<VisualType, string> = {
  none: "不配图",
  companyAsset: "已有真实图片",
  vectorDiagram: "自绘图示",
  chart: "数据图表",
  localArchitecture: "本地架构图",
  aiIllustration: "AI 插画（已停用）",
  stockPhoto: "实拍照片（已停用）",
  productScreenshot: "产品截图",
}

/** 全册视觉基调（2026-11-19：配图只剩本地架构图与自绘图示，基调收敛为两类） */
export const VISUAL_TONES = ["diagrammatic", "mixed"] as const
export type VisualTone = (typeof VISUAL_TONES)[number]

export const VISUAL_TONE_LABEL: Record<VisualTone, string> = {
  diagrammatic: "图示为主（架构/流程/图表，技术、清晰）",
  mixed: "混合（结构化页自绘，其余以文字论述为主）",
}

// ===========================================================================
// 二、单页视觉决策
// ===========================================================================

export type SlideVisualPlan = {
  /** 1 基页码 */
  page: number
  /** 该页 visualType */
  visualType: VisualType
  /** 视觉用途（一句话说明"这张图要起什么作用"） */
  purpose: string
  /** 图片/图示放在哪（决定版式） */
  placement: "none" | "right" | "left" | "banner" | "background" | "inline"
  /** 搜索/生成用的关键词（已结合全册主题，不是照抄标题） */
  query?: string
  /** 为什么选这个类型（可审计，用户能看出 AI 是否判断错了） */
  reason: string
  /** 是否有可用素材支撑（无则标 false，界面提示需人工补） */
  hasSource: boolean
}

export type DeckVisualPlan = {
  /** 全册视觉基调 */
  tone: VisualTone
  /** 计划摘要（一句话） */
  summary: string
  /** 每页计划 */
  slides: SlideVisualPlan[]
  /** 统计 */
  stats: Record<VisualType, number>
  /** 哪些页需要但缺素材（界面提示用户补） */
  missingSources: number[]
}

/**
 * 单页视觉决策（核心逻辑）。
 *
 * 决策顺序（2026-11-19 收口后的口径）：
 *   1. 已有真实配图 → companyAsset（保持不动）
 *   2. 已有结构化图示 → vectorDiagram（架构/流程/表格/图标矩阵，系统自绘）
 *   3. 有真实图表数据 → chart（不额外配图）
 *   4. KPI 数字页 / 章节页 / 封面 → none（数字与大字本身即视觉主体）
 *   5. 该页要"讲系统结构"（imageHint 或标题自带架构语义）→ localArchitecture
 *      ——执行时只去本地素材库「01_架构图」匹配，配不上标「缺本地架构图」
 *   6. 其余论述页 → none（不再按标题推导网图检索词）
 *
 * 明确不再产出：stockPhoto（网图实拍）、aiIllustration（AI 插画）。
 */
export function decideSlideVisual(slide: Slide, tone: VisualTone): SlideVisualPlan {
  // 基调只影响摘要文案，不再影响配图来源（来源已固定为本地架构图 / 自绘）
  void tone
  const page = 0 // 由调用方填
  const hasImage = Boolean(slide.image)
  const figures = slide.figures ?? []
  const figTypes = figures.map((f) => f.type)
  const hasChart = Boolean(slide.chart)
  const hasKpi = Boolean(slide.kpi?.length)

  // 1) 已经有真实配图 → 保持
  if (hasImage) {
    return {
      page,
      visualType: "companyAsset",
      purpose: "已配的真实图片",
      placement: "right",
      reason: "该页已有配图，沿用",
      hasSource: true,
    }
  }

  // 2) 已有结构化图示（架构/流程/表格）→ 自绘，不需要再配位图
  if (figTypes.includes("architecture")) {
    return {
      page,
      visualType: "vectorDiagram",
      purpose: "展示系统分层与技术组成",
      placement: "right",
      reason: "内容含分层结构，用自绘架构图最准确（比照片更能说明系统关系）",
      hasSource: true,
    }
  }
  if (figTypes.includes("flow")) {
    return {
      page,
      visualType: "vectorDiagram",
      purpose: "展示实施步骤与业务流转",
      placement: "right",
      reason: "内容含步骤/流程，用自绘流程图",
      hasSource: true,
    }
  }
  if (figTypes.includes("table")) {
    return {
      page,
      visualType: "vectorDiagram",
      purpose: "并列对照或指标表",
      placement: "inline",
      reason: "内容是对照关系，用表格而非配图",
      hasSource: true,
    }
  }
  if (figTypes.includes("iconGrid")) {
    return {
      page,
      visualType: "vectorDiagram",
      purpose: "并列要点视觉化",
      placement: "right",
      reason: "并列论点用图标矩阵",
      hasSource: true,
    }
  }

  // 3) 有真实图表数据 → chart（不额外配图）
  if (hasChart) {
    return {
      page,
      visualType: "chart",
      purpose: "用图表呈现数据趋势/比例",
      placement: "inline",
      reason: "该页已有可靠数据，图表本身即视觉主体",
      hasSource: true,
    }
  }

  // 4) KPI 数字页 → 不需要配位图
  if (hasKpi) {
    return {
      page,
      visualType: "none",
      purpose: "关键数字本身就是视觉焦点",
      placement: "none",
      reason: "数字亮点页再配图会分散注意力",
      hasSource: true,
    }
  }

  // 5) 封面/章节页 → 不配位图。2026-11-19：整册不再用网图/插画做氛围背景，
  //    章节页靠大字与色块过渡；真要背景图由用户自己上传。
  const lay = slide.layout ?? "auto"
  if (lay === "section") {
    return {
      page,
      visualType: "none",
      purpose: "章节过渡以大字与色块为主",
      placement: "none",
      reason: "整册配图只取本地架构图，章节页不再用网图/插画做氛围背景",
      hasSource: true,
    }
  }

  const hint = (slide.imageHint ?? "").trim()

  // 6) 有 imageHint：只可能是"这页画什么结构"的说明 → 走本地架构图匹配。
  //    模型被要求 imageHint 只写系统/架构主题；即使它写了实景词，也只是拿去做
  //    本地 01_架构图 的标题匹配，不会因此联网。
  if (hint) {
    const place: SlideVisualPlan["placement"] =
      lay === "banner" ? "banner" : lay === "image-left" ? "left" : "right"
    return {
      page,
      visualType: "localArchitecture",
      purpose: "用本地架构图说明系统结构",
      placement: place,
      query: hint,
      reason: `关键词「${hint}」指向结构/架构说明页，按本地 01_架构图 匹配；配不上标「缺本地架构图」`,
      hasSource: true,
    }
  }

  // 6b) 无 imageHint 但标题自带架构语义（分层/平台/中台/蓝图…）→ 同样去本地架构图匹配
  const title = (slide.title ?? "").trim()
  if (lay === "bullets" || lay === "auto" || lay === "image-right" || lay === "image-left") {
    if (ARCH_TITLE_HINT_RE.test(title)) {
      return {
        page,
        visualType: "localArchitecture",
        purpose: "用本地架构图说明系统结构",
        placement: "right",
        query: title,
        reason: "标题是架构/分层主题，按本地 01_架构图 匹配；配不上标「缺本地架构图」",
        hasSource: true,
      }
    }
  }

  // 7) 其余论述页：不配图。不再按「标题+首条要点」推导网图检索词
  //    （2026-11-19：那条推导只会拉来与页面语义无关的实景图）。
  return {
    page,
    visualType: "none",
    purpose: "以文字论述为主",
    placement: "none",
    reason: "论述页不配位图；整册配图只取本地 01_架构图，不做网图/AI 插画补充",
    hasSource: true,
  }
}

/** 标题里出现这些词，说明该页在讲系统结构，值得去本地架构图库找 */
const ARCH_TITLE_HINT_RE = /(架构|分层|层级|技术栈|总体设计|总体蓝图|系统组成|平台|中台|蓝图|建设内容|集成|数据底座)/

/**
 * 判断关键词是否偏"具体场景"（医院/门诊/病房/设备这类实景）。
 *
 * 2026-11-19 起**不再用于配图选型**（实拍照片已停用），保留导出是因为
 * 「这个标题是不是在讲现场场景」仍可用于提示用户：这类页没有本地架构图可配。
 */
export function isConcreteScene(text: string): boolean {
  const concreteWords = [
    "医院", "门诊", "病房", "手术", "机房", "服务器", "设备", "大厅", "走廊",
    "医生", "护士", "患者", "办公", "会议室", "药房", "检验", "影像", "CT", "MRI",
    "大楼", "院区", "窗口", "导诊", "自助机", "查房", "护理站",
  ]
  if (concreteWords.some((w) => text.includes(w))) return true
  const abstractWords = ["数字化", "转型", "赋能", "生态", "未来", "协同", "闭环", "智能", "云化", "一体化", "体系", "架构"]
  if (abstractWords.some((w) => text.includes(w))) return false
  // 拿不准时：短词偏具体，长句偏抽象
  return text.length <= 8
}

// ===========================================================================
// 三、全册基调决策
// ===========================================================================

/**
 * 根据 deck 类型与内容特征决定全册视觉基调。
 *
 * 原则（2026-11-19 收口后只剩两项可选）：
 *   · 结构化页（架构/流程/表格）占比高 → diagrammatic（图示为主，技术听众要看结构）
 *   · 其余 → mixed（结构化页自绘，论述页以文字为主）
 */
export function decideTone(deckType: string, slides: Slide[]): VisualTone {
  void deckType // 基调不再随汇报类型漂移：配图来源已收口为本地架构图/自绘，与"实拍 vs 插画"无关
  const kindCounts = countKinds(slides)
  const diagramHeavy = (kindCounts.architecture ?? 0) + (kindCounts.flow ?? 0) + (kindCounts.table ?? 0)
  if (diagramHeavy >= slides.length * 0.3) return "diagrammatic"
  return "mixed"
}

function countKinds(slides: Slide[]): Partial<Record<KindZ, number>> {
  const out: Partial<Record<KindZ, number>> = {}
  for (const s of slides) {
    const k = kindOf(s)
    out[k] = (out[k] ?? 0) + 1
  }
  return out
}

function kindOf(s: Slide): KindZ {
  if (s.kind) return s.kind as KindZ
  if (s.chart) return "chart"
  if (s.kpi?.length) return "kpi"
  const ft = s.figures?.map((f) => f.type) ?? []
  if (ft.includes("table")) return "table"
  if (ft.includes("flow")) return "flow"
  if (ft.includes("architecture")) return "architecture"
  if (s.image) return "image"
  if (s.layout === "section") return "section"
  return "bullets"
}

// ===========================================================================
// 四、生成全册计划
// ===========================================================================

/**
 * 生成全册视觉计划。
 *
 * @param deck 整份 deck（含 slides）
 * @param opts.deckType 汇报类型（决定基调）
 */
export function buildDeckVisualPlan(
  deck: { deck_type?: string; audience?: string; slides?: Slide[] },
  opts?: { deckType?: string; maxImageRatio?: number },
): DeckVisualPlan {
  const slides = deck.slides ?? []
  const deckType = opts?.deckType ?? deck.deck_type ?? "general"
  const tone = decideTone(deckType, slides)

  const plans: SlideVisualPlan[] = slides.map((s, i) => {
    const p = decideSlideVisual(s, tone)
    return { ...p, page: i + 1 }
  })

  // -------------------------------------------------------------------------
  // 2026-11-19 配额口径（沿用 10-30 的"别每页都配图"，但对象换成本地架构图）
  //
  //   · 模型明确给了 imageHint 的页 → 必试（它点名这页要讲结构）
  //   · 靠标题推导出的架构页 → 只试前 N 页（N = 页数 × maxImageRatio，默认 35%）
  //   · 被裁掉的回归 none，理由写明"按配额让位"（用户可看到原因）
  //
  // 注意：被配额裁掉 ≠ 标缺。标缺只发生在"试过匹配但没有本地架构图"的页上，
  // 由执行层（usePptQuote）写进 pendingFields。
  // -------------------------------------------------------------------------
  const maxRatio = Math.max(0, Math.min(1, opts?.maxImageRatio ?? 0.35))
  const quota = Math.max(1, Math.round(slides.length * maxRatio))

  const explicitPages = new Set<number>()
  slides.forEach((s, i) => {
    if ((s.imageHint ?? "").trim()) explicitPages.add(i + 1)
  })

  let derivedUsed = 0
  const finalPlans = plans.map((p) => {
    const isDerived = !explicitPages.has(p.page) && p.visualType === "localArchitecture"
    if (!isDerived) return p
    if (derivedUsed < quota) {
      derivedUsed += 1
      return p
    }
    return {
      ...p,
      visualType: "none" as VisualType,
      placement: "none" as const,
      query: undefined,
      purpose: "按配额让位，保持图文节奏",
      reason: `该页架构图为标题推导所得（非模型点名），本册本地架构图配额 ${quota} 页已用满，此页保留文字版式`,
    }
  })

  const stats = {} as Record<VisualType, number>
  for (const vt of VISUAL_TYPES) stats[vt] = 0
  for (const p of finalPlans) stats[p.visualType] += 1

  const missingSources = finalPlans.filter((p) => !p.hasSource).map((p) => p.page)

  const parts: string[] = [`基调：${VISUAL_TONE_LABEL[tone]}`]
  const used = VISUAL_TYPES.filter((vt) => stats[vt] > 0 && vt !== "none")
  if (used.length) parts.push(used.map((vt) => `${VISUAL_TYPE_LABEL[vt]} ${stats[vt]} 页`).join("、"))
  if (stats.none > 0) parts.push(`${stats.none} 页不配图`)
  if (missingSources.length) parts.push(`${missingSources.length} 页需补齐素材`)

  return { tone, summary: parts.join("；"), slides: finalPlans, stats, missingSources }
}

/** 把计划压成给用户看的一段话 */
export function visualPlanSummary(plan: DeckVisualPlan): string {
  return plan.summary
}

/** 需要执行配图动作的页：只剩「本地架构图」与「已有真实图片」两类（网图/AI 插画已停用） */
export function pagesNeedingAssets(plan: DeckVisualPlan): SlideVisualPlan[] {
  return plan.slides.filter((p) => p.visualType === "localArchitecture" || p.visualType === "companyAsset")
}

/** 该页是否在等本地架构图（执行层据此标缺） */
export function isLocalArchitecturePage(p: SlideVisualPlan): boolean {
  return p.visualType === "localArchitecture"
}

/** 按 visualType 分组（界面按类型批量确认用） */
export function groupByVisualType(plan: DeckVisualPlan): Record<VisualType, SlideVisualPlan[]> {
  const out = {} as Record<VisualType, SlideVisualPlan[]>
  for (const vt of VISUAL_TYPES) out[vt] = []
  for (const p of plan.slides) out[p.visualType].push(p)
  return out
}

/** kind 的中文名（界面展示） */
export function visualKindLabel(k: string): string {
  return KIND_LABEL[k as KindZ] ?? k
}
