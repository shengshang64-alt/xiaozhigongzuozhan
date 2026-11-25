import { describe, expect, it } from "vitest"
import {
  buildDeckVisualPlan,
  decideSlideVisual,
  decideTone,
  groupByVisualType,
  isConcreteScene,
  pagesNeedingAssets,
  VISUAL_TYPES,
  type VisualTone,
} from "./deckVisualPlan"
import type { Slide } from "./pptQuoteTypes"

// ---------------------------------------------------------------------------
// 全册视觉计划验收测试（2026-11-19 按配图来源收口改写）
//
// 用户口径：整册配图只从本地素材库「01_架构图」取；配不上标「缺本地架构图」，
// 不用网图、AI 插画、医院外景/病房氛围图顶上。
//
// 本测试锁住：
//   ① 决策**不再产出 stockPhoto / aiIllustration**；
//   ② 架构语义页 → localArchitecture（执行层去本地库匹配）；
//   ③ 产品界面/Logo 绝不 AI 编（决策不会选 productScreenshot）；
//   ④ 不硬凑配图：论述页/章节页/KPI 页 → none。
// ---------------------------------------------------------------------------

function mk(p: Partial<Slide> & { title?: string }): Slide {
  return { id: p.title ?? "s", title: p.title ?? "页", bullets: [], notes: "", ...p
  } as Slide
}

/** 决策允许产出的全部类型（网图/AI 插画已停用） */
const DECIDABLE: string[] = ["none", "companyAsset", "vectorDiagram", "chart", "localArchitecture", "productScreenshot"]

describe("decideSlideVisual：单页决策按内容语义", () => {
  const tone: VisualTone = "mixed"

  it("架构页 → 自绘图示（不能配照片，照片说不清系统关系）", () => {
    const s = mk({
      title: "技术架构分层设计",
      figures: [{ type: "architecture", title: "架构", layers: [] } as never],
    })
    const p = decideSlideVisual(s, tone)
    expect(p.visualType).toBe("vectorDiagram")
    expect(p.reason).toContain("架构图")
  })

  it("流程页 → 自绘流程图", () => {
    const s = mk({ title: "实施路径", figures: [{ type: "flow", title: "流程", steps: [] } as never] })
    expect(decideSlideVisual(s, tone).visualType).toBe("vectorDiagram")
  })

  it("有真实图表数据 → chart（图表本身即视觉主体，不再配位图）", () => {
    const s = mk({
      title: "年度指标趋势",
      chart: { type: "bar", title: "t", categories: ["a", "b"], series: [{ name: "s", data: [1, 2] }] },
    })
    expect(decideSlideVisual(s, tone).visualType).toBe("chart")
  })

  it("KPI 数字页 → none（数字已是焦点，配图分散注意力）", () => {
    const s = mk({ title: "关键成效", kpi: [{ value: "5级", label: "病历" }] })
    const p = decideSlideVisual(s, tone)
    expect(p.visualType).toBe("none")
    expect(p.reason).toContain("分散注意力")
  })

  it("有 imageHint 的架构主题页 → localArchitecture（不再按实景/抽象二分）", () => {
    const s = mk({ title: "总体架构", imageHint: "一体化平台总体架构", layout: "image-right" })
    const p = decideSlideVisual(s, tone)
    expect(p.visualType).toBe("localArchitecture")
    expect(p.query).toBe("一体化平台总体架构")
    expect(p.reason).toContain("01_架构图")
  })

  it("即使 imageHint 写了实景词，也只去本地架构图库匹配（不生成网图意图）", () => {
    const s = mk({ title: "走进现场", imageHint: "医院门诊大厅", layout: "image-right" })
    const p = decideSlideVisual(s, tone)
    expect(p.visualType).toBe("localArchitecture")
    expect(p.reason).toContain("缺本地架构图")
  })

  it("无 imageHint 但标题是架构语义 → localArchitecture", () => {
    const s = mk({ title: "一体化平台总体蓝图", bullets: ["渠道层：门户、自助机", "数据层：主索引、数据仓"] })
    const p = decideSlideVisual(s, tone)
    expect(p.visualType).toBe("localArchitecture")
    expect(p.query).toBe("一体化平台总体蓝图")
  })

  it("论述页不再按标题推导检索词 → none（不拉无关实景图）", () => {
    const s = mk({ title: "我们的三个坚持", bullets: ["以患者为中心", "以数据为驱动", "以质量为底线"] })
    const p = decideSlideVisual(s, tone)
    expect(p.visualType).toBe("none")
    expect(p.query).toBeUndefined()
    expect(p.reason).toContain("本地 01_架构图")
  })

  it("章节页 → none（不再用网图/插画做氛围背景）", () => {
    const s = mk({ title: "第一部分 现状分析", layout: "section" })
    const p = decideSlideVisual(s, tone)
    expect(p.visualType).toBe("none")
    expect(p.placement).toBe("none")
    expect(p.reason).toContain("氛围背景")
  })

  it("已有配图的页 → 保持不动", () => {
    const s = mk({ title: "已有图", image: "data:image/png;base64,xxx" })
    expect(decideSlideVisual(s, tone).visualType).toBe("companyAsset")
  })

  it("任何输入都不会产出 stockPhoto / aiIllustration", () => {
    const cases: Slide[] = [
      mk({ title: "走进医院", imageHint: "医院门诊大厅", layout: "image-right" }),
      mk({ title: "数字化转型", imageHint: "数字化未来", layout: "image-right" }),
      mk({ title: "我们的三个坚持", bullets: ["以患者为中心", "以数据为驱动"] }),
      mk({ title: "第一部分 现状分析", layout: "section" }),
      mk({ title: "机房服务器", imageHint: "CT 设备", layout: "banner" }),
    ]
    for (const s of cases) {
      expect(["stockPhoto", "aiIllustration"]).not.toContain(decideSlideVisual(s, tone).visualType)
    }
  })

  it("配额控制保证不会每页都去取架构图", () => {
    const slides = Array.from({ length: 20 }, (_, i) => mk({ title: `要点页 ${i}`, bullets: ["内容"] }))
    const plan = buildDeckVisualPlan({ deck_type: "planning", slides })
    const localPages = plan.slides.filter((x) => x.visualType === "localArchitecture").length
    expect(localPages).toBeLessThanOrEqual(Math.round(20 * 0.35) + 1)
  })

  it("每页决策都带 reason（可审计，用户能看出判断对错）", () => {
    const cases = [
      mk({ title: "a", figures: [{ type: "flow", title: "f", steps: [] } as never] }),
      mk({ title: "b", kpi: [{ value: "1", label: "l" }] }),
      mk({ title: "c", bullets: ["x"] }),
      mk({ title: "d", imageHint: "机房" , layout: "image-right" }),
    ]
    for (const s of cases) {
      expect(decideSlideVisual(s, tone).reason.length).toBeGreaterThan(5)
    }
  })
})

describe("isConcreteScene：具体场景 vs 抽象概念（仅保留判断能力，不再驱动配图）", () => {
  it("医院/设备/人物等具体词 → true", () => {
    expect(isConcreteScene("医院门诊大厅")).toBe(true)
    expect(isConcreteScene("机房服务器")).toBe(true)
    expect(isConcreteScene("护士站")).toBe(true)
    expect(isConcreteScene("CT 设备")).toBe(true)
  })

  it("数字化/赋能/生态等抽象词 → false", () => {
    expect(isConcreteScene("数字化转型")).toBe(false)
    expect(isConcreteScene("赋能生态")).toBe(false)
    expect(isConcreteScene("一体化体系")).toBe(false)
  })

  it("短词偏具体，长句偏抽象（兜底规则）", () => {
    expect(isConcreteScene("大厅")).toBe(true) // 短词
    expect(isConcreteScene("通过数字化手段实现全院业务协同与数据共享的完整体系")).toBe(false)
  })
})

describe("decideTone：全册基调只剩两类", () => {
  it("架构/流程页占比高 → diagrammatic", () => {
    const slides = [
      mk({ title: "a", figures: [{ type: "architecture", title: "x", layers: [] } as never] }),
      mk({ title: "b", figures: [{ type: "flow", title: "y", steps: [] } as never] }),
      mk({ title: "c", bullets: ["x"] }),
    ]
    expect(decideTone("planning", slides)).toBe("diagrammatic")
  })

  it("其余一律 mixed（不再按汇报类型分出实拍/插画基调）", () => {
    const slides = [mk({ title: "a", bullets: ["x"] }), mk({ title: "b", bullets: ["y"] })]
    expect(decideTone("planning", slides)).toBe("mixed")
    expect(decideTone("topic", slides)).toBe("mixed")
    expect(decideTone("general", slides)).toBe("mixed")
  })
})

describe("buildDeckVisualPlan：全册计划", () => {
  const slides = [
    mk({ title: "封面", layout: "section" }),
    mk({ title: "技术架构", figures: [{ type: "architecture", title: "x", layers: [] } as never] }),
    mk({ title: "年度趋势", chart: { type: "bar", title: "t", categories: ["a", "b"], series: [{ name: "s", data: [1, 2] }] } }),
    mk({ title: "关键成效", kpi: [{ value: "5级", label: "病历" }] }),
    mk({ title: "我们的理念", bullets: ["以患者为中心", "以数据为驱动"] }),
    mk({ title: "总体架构", imageHint: "一体化平台总体架构", layout: "image-right" }),
  ]

  it("生成每页计划且页码连续", () => {
    const plan = buildDeckVisualPlan({ deck_type: "planning", slides })
    expect(plan.slides).toHaveLength(6)
    plan.slides.forEach((p, i) => expect(p.page).toBe(i + 1))
  })

  it("统计各 visualType 数量，总和等于页数", () => {
    const plan = buildDeckVisualPlan({ deck_type: "planning", slides })
    const total = VISUAL_TYPES.reduce((n, vt) => n + plan.stats[vt], 0)
    expect(total).toBe(slides.length)
  })

  it("全册计划里不会出现实拍照片与 AI 插画", () => {
    const plan = buildDeckVisualPlan({ deck_type: "planning", slides })
    expect(plan.stats.stockPhoto).toBe(0)
    expect(plan.stats.aiIllustration).toBe(0)
  })

  it("摘要说明基调与各类配图数量", () => {
    const plan = buildDeckVisualPlan({ deck_type: "planning", slides })
    expect(plan.summary).toContain("基调")
    expect(plan.summary.length).toBeGreaterThan(10)
  })

  it("需要执行配图的页只剩本地架构图 / 已有图片", () => {
    const plan = buildDeckVisualPlan({ deck_type: "planning", slides })
    const need = pagesNeedingAssets(plan)
    for (const p of need) {
      expect(["localArchitecture", "companyAsset"]).toContain(p.visualType)
    }
    expect(need.some((p) => p.visualType === "localArchitecture")).toBe(true)
  })

  it("按类型分组可用（界面批量确认）", () => {
    const plan = buildDeckVisualPlan({ deck_type: "planning", slides })
    const grouped = groupByVisualType(plan)
    const total = VISUAL_TYPES.reduce((n, vt) => n + grouped[vt].length, 0)
    expect(total).toBe(slides.length)
  })

  it("空 deck 不崩", () => {
    const plan = buildDeckVisualPlan({ slides: [] })
    expect(plan.slides).toHaveLength(0)
    expect(plan.summary).toContain("基调")
  })

  it("所有决策结果都落在可产出类型集合内", () => {
    const plan = buildDeckVisualPlan({ deck_type: "planning", slides })
    for (const p of plan.slides) expect(DECIDABLE).toContain(p.visualType)
  })
})

describe("关键约束：绝不 AI 编造真实界面/Logo", () => {
  it("productScreenshot 类型只可能来自用户上传（决策引擎不会自动选它）", () => {
    const s = mk({ title: "系统界面展示", imageHint: "HIS 系统界面", layout: "image-right" })
    const p = decideSlideVisual(s, "mixed")
    expect(p.visualType).not.toBe("productScreenshot")
  })
})
