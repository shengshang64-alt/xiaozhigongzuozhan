// P0-2 补完接线守卫：模板（保真）通道必须把原生图示接进去，不能退回「模板版式 + 文字」。
//
// 背景：上一份验收报告把「套公司模板后架构页仍是模板文字」列为 P0-2 唯一未闭环风险。
// 本轮的修法是：导出侧规划一次 → 同一份 nativeOps 同时交给标准通道与保真通道。
// 缺任何一环（spec 字段、导出侧规划、引擎注入），套模板的册子就退回纯文字，而且
// 单看任何一侧都「没问题」——所以断在源码上。
import { sourceText } from "@/testing/hookSources"
import { describe, expect, it } from "vitest"
import { planMappedFidelityExport } from "@/pages/PptQuote/deckExports"
import type { Slide } from "@/pages/PptQuote/pptQuoteTypes"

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

describe("映射通道表格页：原生图形与文本行不并存（渲染冒烟 2026-11-21 回归）", () => {
  // 功能级回归：表格页此前「文字版（lines 拼列行）+ 图形版（nativeOps）」双重渲染，
  // 套模板导出后同一张表出现两遍（渲染冒烟 p7 实测）。修法：nativeOps 存在时不拼表格文本行。
  const slide = (patch: Partial<Slide> & { id: string; title: string }): Slide => ({
    bullets: [],
    notes: "",
    ...patch,
  })

  const MAPPING = {
    cover: "layout1",
    agenda: "layout2",
    section: "layout3",
    bullets: "layout4",
    kpi: "layout4",
    chart: "layout4",
    table: "layout4",
    flow: "layout4",
    architecture: "layout4",
    image: "layout4",
    summary: "layout6",
  }

  it("纯表格页：nativeOps 出表格形状，lines 不再拼表格文本行", () => {
    const deck = {
      deck_name: "冒烟",
      deck_type: "presale",
      audience: "评审",
      duration_min: 15,
      slides: [
        slide({
          id: "t1",
          title: "现状与目标能力对照",
          kind: "table",
          figures: [
            { type: "table", title: "对照", columns: ["维度", "现状", "目标"], rows: [["电子病历", "4 级", "5 级"]] },
          ],
        }),
      ],
    }
    const planned = planMappedFidelityExport(deck, "2026-11-21", MAPPING)
    expect(planned).not.toBeNull()
    // specs[0] 是自动插入的封面页——按标题找到表格页本体
    const spec = planned!.specs.find((s) => s.title === "现状与目标能力对照")!
    expect(spec.nativeOps?.length).toBeGreaterThan(0)
    expect(spec.nativeOps?.some((op) => op.op === "table")).toBe(true)
    for (const line of spec.lines ?? []) expect(line).not.toContain("|")
    expect((spec.lines ?? []).join("")).not.toContain("电子病历")
  })

  it("纯要点页：无 nativeOps，lines 照常带要点（不误伤）", () => {
    const deck = {
      deck_name: "冒烟",
      deck_type: "presale",
      audience: "评审",
      duration_min: 15,
      slides: [slide({ id: "b1", title: "三道闸门", kind: "bullets", bullets: ["全程留痕", "逐条响应"] })],
    }
    const planned = planMappedFidelityExport(deck, "2026-11-21", MAPPING)
    const spec = planned!.specs.find((s) => s.title === "三道闸门")!
    expect(spec.nativeOps ?? []).toHaveLength(0)
    expect(spec.lines).toContain("全程留痕")
  })

  // subtitle 的字段声明在方案 C（templateFidelity WIP）里，deckExports 以 spread 写入
  // 不触发 HEAD 的多余属性检查；测试侧用类型化访问读取，运行时行为随方案 C 落库。
  const subtitleOf = (spec: unknown): string | undefined => (spec as { subtitle?: string }).subtitle

  it("并列清单（各条长度相近）不提升副标题——首条留在正文（渲染冒烟 p9 回归）", () => {
    const deck = {
      deck_name: "冒烟",
      deck_type: "presale",
      audience: "评审",
      duration_min: 15,
      slides: [
        slide({
          id: "p1",
          title: "质量保障：三道闸门",
          kind: "bullets",
          bullets: ["解析、生成、导出全程留痕可回溯", "条款逐条响应，禁止扩大范围", "知识库未覆盖如实标注"],
        }),
      ],
    }
    const planned = planMappedFidelityExport(deck, "2026-11-21", MAPPING)
    const spec = planned!.specs.find((s) => s.title === "质量保障：三道闸门")!
    // 首条不再被抽走当副标题：三条并列要点全部留在正文行
    expect(subtitleOf(spec)).toBeUndefined()
    expect(spec.lines).toContain("解析、生成、导出全程留痕可回溯")
    expect(spec.lines).toHaveLength(3)
  })

  it("总述+分述（首条与其余长度差异大）仍设副标题（不误伤真副标题）", () => {
    const deck = {
      deck_name: "冒烟",
      deck_type: "presale",
      audience: "评审",
      duration_min: 15,
      slides: [
        slide({
          id: "p2",
          title: "实施方案",
          kind: "bullets",
          bullets: ["四阶段推进保障按期上线", "第一阶段完成现状调研与蓝图设计并输出确认文档", "第二阶段完成平台部署与接口联调测试", "第三阶段试点科室上线并双轨运行一个月"],
        }),
      ],
    }
    const planned = planMappedFidelityExport(deck, "2026-11-21", MAPPING)
    const spec = planned!.specs.find((s) => s.title === "实施方案")!
    expect(subtitleOf(spec)).toBe("四阶段推进保障按期上线")
    expect(spec.lines).not.toContain("四阶段推进保障按期上线")
  })

  it("末页已是 summary 时不再追加第二张封底（渲染冒烟 p10/p11 双封底回归）", () => {
    const deck = {
      deck_name: "冒烟",
      deck_type: "presale",
      audience: "评审",
      duration_min: 15,
      slides: [
        slide({ id: "c1", title: "要点页", kind: "bullets", bullets: ["一条要点"] }),
        slide({ id: "s7", title: "谢谢聆听", kind: "summary" }),
      ],
    }
    const planned = planMappedFidelityExport(deck, "2026-11-21", MAPPING)
    const summaries = planned!.specs.filter((s) => s.title === "谢谢聆听")
    expect(summaries).toHaveLength(1)
  })

  it("末页非 summary 时仍补自动封底（不误伤）", () => {
    const deck = {
      deck_name: "冒烟",
      deck_type: "presale",
      audience: "评审",
      duration_min: 15,
      slides: [slide({ id: "c2", title: "要点页", kind: "bullets", bullets: ["一条要点"] })],
    }
    const planned = planMappedFidelityExport(deck, "2026-11-21", MAPPING)
    const summaries = planned!.specs.filter((s) => s.title === "谢谢聆听")
    expect(summaries).toHaveLength(1)
  })
})
