// P0-2 验收：架构页 / 流程页在导出的 PPTX 里必须是**原生可编辑形状**，不能整页位图或纯文字。
//
// 口径（用户任务书）：架构图、流程图优先用 PPT 可编辑形状/连线，或插入本地 01_架构图；
// 配不上就标缺并尽量改用原生形状把该页画出来；禁止网图 / AI 插画。
//
// 本测试走真实导出管线（exportDeckPptx → pptxgenjs → ZIP），解包后直接看 slide XML：
//   · 架构页必须有圆角矩形（模块盒）与连线（层间箭头）；
//   · 流程页必须有步骤块 + 带箭头连线；
//   · 这些形状里要有真实模块名文本（不是占位词）；
//   · 整页不得只由一张 <p:pic> 位图承载。
import { describe, expect, it } from "vitest"
import { unzipSync, strFromU8 } from "fflate"
import {
  NATIVE_AREA,
  applyNativeFigure,
  canRenderNativeFigure,
  fitFontSize,
  planNativeFigure,
  type NativePalette,
  type NativeOp,
} from "./deckNativeFigures"
import type { FigureSpec } from "@/pages/SolutionStudio/solutionTypes"

const PALETTE: NativePalette = {
  layerFill: "F5F7FA",
  moduleFill: "FFFFFF",
  accent: "2E74B5",
  dark: "1F3864",
  body: "333333",
  muted: "9AA7B5",
  card: "FFFFFF",
}

const SYNTH_ARCH: FigureSpec = {
  type: "architecture",
  title: "一体化平台总体架构",
  layers: [
    { name: "业务层", modules: ["HIS", "EMR", "LIS", "PACS"], arrowLabel: "服务调用" },
    { name: "平台层", modules: ["集成平台", "主索引", "CDSS"] },
    { name: "数据层", modules: ["业务库", "数据仓"] },
  ],
  crossCutting: ["信息安全", "运维监控"],
}

const SYNTH_FLOW: FigureSpec = {
  type: "flow",
  title: "分期建设路径",
  steps: [
    { name: "调研", desc: "2 周" },
    { name: "平台建设", desc: "3 个月" },
    { name: "业务上线", desc: "2 个月" },
    { name: "验收", desc: "1 个月" },
  ],
  branches: ["一期试点", "二期推广"],
}

const SYNTH_TABLE: FigureSpec = {
  type: "table",
  title: "能力对照",
  columns: ["维度", "现状", "目标"],
  rows: [
    ["电子病历", "4 级", "5 级"],
    ["互联互通", "未测评", "四级甲等"],
  ],
  variant: "compare",
}

describe("planNativeFigure：几何与文本都来自图示本身", () => {
  it("架构图：每层一个层带 + 每个模块一个盒子 + 层间带箭头连线", () => {
    const ops = planNativeFigure(SYNTH_ARCH, PALETTE)
    const rects = ops.filter((o) => o.op === "rect")
    const lines = ops.filter((o) => o.op === "line")
    // 3 层带 + (4+3+2) 个模块盒 + 1 条横切关注点竖带 = 13 个矩形
    expect(rects.length).toBe(3 + 9 + 1)
    // 3 层之间 2 条层间箭头
    expect(lines.filter((l) => l.op === "line" && l.arrow).length).toBe(2)
  })

  it("架构图：层名与真实模块名作为文本落入（没有占位词）", () => {
    const ops = planNativeFigure(SYNTH_ARCH, PALETTE)
    const texts = ops.filter((o) => o.op === "text").map((o) => (o.op === "text" ? o.text : ""))
    for (const name of ["业务层", "平台层", "数据层", "HIS", "EMR", "集成平台", "主索引", "数据仓", "信息安全"]) {
      expect(texts, `缺少 ${name}`).toContain(name)
    }
    expect(texts.join("")).not.toMatch(/模块A|步骤1|功能模块二|系统模块/)
  })

  it("架构图的层间协议标注保留在连线上", () => {
    const ops = planNativeFigure(SYNTH_ARCH, PALETTE)
    const texts = ops.filter((o) => o.op === "text").map((o) => (o.op === "text" ? o.text : ""))
    expect(texts).toContain("服务调用")
  })

  it("流程图：步骤块 + 同行箭头 + 分支说明", () => {
    const ops = planNativeFigure(SYNTH_FLOW, PALETTE)
    const lines = ops.filter((o) => o.op === "line")
    expect(lines.length).toBeGreaterThanOrEqual(3)
    expect(lines.every((l) => l.op !== "line" || l.arrow === true)).toBe(true)
    const texts = ops.filter((o) => o.op === "text").map((o) => (o.op === "text" ? o.text : ""))
    expect(texts.some((t) => t.includes("1. 调研"))).toBe(true)
    expect(texts.some((t) => t.includes("分支：一期试点"))).toBe(true)
  })

  it("表格：走原生表格操作，列与行不被截断", () => {
    const ops = planNativeFigure(SYNTH_TABLE, PALETTE)
    expect(ops).toHaveLength(1)
    const table = ops[0]
    expect(table.op).toBe("table")
    if (table.op !== "table") return
    expect(table.columns).toEqual(["维度", "现状", "目标"])
    expect(table.rows).toEqual([
      ["电子病历", "4 级", "5 级"],
      ["互联互通", "未测评", "四级甲等"],
    ])
  })

  it("所有几何落在版心内（不出页面、不出现负尺寸）", () => {
    for (const spec of [SYNTH_ARCH, SYNTH_FLOW, SYNTH_TABLE]) {
      for (const op of planNativeFigure(spec, PALETTE)) {
        if (op.op === "table") {
          expect(op.x).toBeGreaterThanOrEqual(0)
          expect(op.y).toBeGreaterThanOrEqual(0)
          continue
        }
        expect(op.w).toBeGreaterThanOrEqual(0)
        expect(op.h).toBeGreaterThanOrEqual(0)
        expect(op.x + op.w).toBeLessThanOrEqual(13.34)
        expect(op.y + op.h).toBeLessThanOrEqual(7.51)
      }
    }
  })

  it("架构区不与标题带重叠（标题在 y<1.45）", () => {
    const ops = planNativeFigure(SYNTH_ARCH, PALETTE)
    for (const op of ops) {
      if (op.op === "table") continue
      expect(op.y, "图示不得压到标题").toBeGreaterThanOrEqual(NATIVE_AREA.y - 0.001)
    }
  })

  it("退化输入不崩、不产假形状", () => {
    expect(planNativeFigure({ type: "architecture", title: "空", layers: [] }, PALETTE)).toHaveLength(0)
    expect(planNativeFigure({ type: "flow", title: "空", steps: [] }, PALETTE)).toHaveLength(0)
    expect(planNativeFigure({ type: "table", title: "空", columns: [], rows: [] }, PALETTE)).toHaveLength(0)
    expect(canRenderNativeFigure(null)).toBe(false)
  })

  it("哪些图型走原生、哪些不走（mermaid/demo/image 不抢）", () => {
    expect(canRenderNativeFigure(SYNTH_ARCH)).toBe(true)
    expect(canRenderNativeFigure(SYNTH_FLOW)).toBe(true)
    expect(canRenderNativeFigure(SYNTH_TABLE)).toBe(true)
    expect(canRenderNativeFigure({ type: "mermaid", title: "m", code: "graph TD;A-->B" })).toBe(false)
    expect(canRenderNativeFigure({ type: "image", title: "i", url: "x" })).toBe(false)
  })

  it("字号会按盒子宽度收缩，长模块名不会溢出（但不会小于下限）", () => {
    expect(fitFontSize("HIS", 1.2, 0.6, 11, 8)).toBeGreaterThanOrEqual(8)
    expect(fitFontSize("很长的模块名称超过一行放不下了", 1.0, 0.4, 11, 8)).toBe(8)
  })
})

describe("applyNativeFigure：单形状失败不影响其余，返回值是真实落下数", () => {
  it("全部成功时返回操作数", () => {
    const slide = {
      addShape: () => {},
      addText: () => {},
      addTable: () => {},
    }
    const ops = planNativeFigure(SYNTH_FLOW, PALETTE)
    expect(applyNativeFigure(slide, ops, { roundRect: "rr", rect: "r", line: "l" })).toBe(ops.length)
  })

  it("addShape 抛错时不抛到调用方，且只计入成功的数量", () => {
    let texts = 0
    const slide = {
      addShape: () => {
        throw new Error("boom")
      },
      addText: () => {
        texts += 1
      },
    }
    const ops: NativeOp[] = [
      { op: "rect", x: 0, y: 0, w: 1, h: 1, fill: "FFFFFF" },
      { op: "text", x: 0, y: 0, w: 1, h: 1, text: "A", size: 10, color: "333333" },
    ]
    const applied = applyNativeFigure(slide, ops, { roundRect: "rr", rect: "r", line: "l" })
    expect(applied).toBe(1)
    expect(texts).toBe(1)
  })
})

// 真实导出走完整 pptxgenjs 打包（含 ZIP 压缩），单跑约 1–2s；与其它 PPT 测试并行时
// 首跑要等模块转译，实测会顶到 vitest 默认 5s 上限（与本断言内容无关，纯机器时间）。
// 显式给 20s 上限——只放宽超时，断言一字不改。
describe("真实导出：架构页/流程页在 PPTX 里是原生形状，不是一张位图", () => {
  it("导出的 slide xml 含模块盒、连线箭头与真实模块名（含「有要点的架构页」右半栏）", { timeout: 20000 }, async () => {
    const { exportDeckPptx } = await import("./deckExports")
    let bytes: Uint8Array | null = null
    await exportDeckPptx(
      {
        id: "synthetic-deck",
        deck_name: "合成验收册",
        deck_type: "general",
        audience: "院领导",
        duration_min: 15,
        slides: [
          {
            id: "p1",
            title: "平台分三层承载全部临床业务",
            bullets: [],
            kind: "architecture",
            layout: "image-right",
            figures: [SYNTH_ARCH],
          },
          {
            id: "p2",
            title: "分三期落地，先试点后推广",
            bullets: [],
            kind: "flow",
            layout: "image-right",
            figures: [SYNTH_FLOW],
          },
          {
            id: "p3",
            title: "对照现状与目标能力",
            bullets: [],
            kind: "table",
            layout: "image-right",
            figures: [SYNTH_TABLE],
          },
          {
            // 有要点的架构页：图示走右半栏原生形状，要点仍写在左侧（不丢内容）
            id: "p4",
            title: "平台能力覆盖全部临床业务",
            bullets: ["统一主数据", "接口标准化", "临床数据闭环"],
            kind: "architecture",
            layout: "image-right",
            figures: [SYNTH_ARCH],
          },
        ],
      } as never,
      { skipDownload: true, onBytes: (b) => { bytes = b } },
    )
    expect(bytes).not.toBeNull()
    const zip = unzipSync(bytes as unknown as Uint8Array)
    const slideNames = Object.keys(zip).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k)).sort()
    expect(slideNames.length).toBeGreaterThanOrEqual(4) // 封面 + 3 内容页
    const xmls = slideNames.map((n) => strFromU8(zip[n]!))
    const all = xmls.join("\n")

    // 模块名与层名以文本形式存在于形状里（可编辑）
    for (const name of ["HIS", "EMR", "集成平台", "主索引", "业务层", "数据层", "信息安全"]) {
      expect(all, `导出里找不到 ${name}`).toContain(name)
    }
    // 流程步骤与分支
    expect(all).toContain("1. 调研")
    expect(all).toContain("一期试点")
    // 层间箭头（原生线条 + 箭头端）
    expect(all).toContain("tailEnd")
    // 形状必须是自选图形（有 sp 元素），而不是整页只有一张位图
    expect((all.match(/<p:sp>/g) ?? []).length).toBeGreaterThan(20)
    // 有要点的架构页：左侧要点与右侧可编辑模块盒同时存在
    expect(all).toContain("统一主数据")
    expect(all).toContain("接口标准化")
  })
})
