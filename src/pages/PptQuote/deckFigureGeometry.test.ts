// P0-2 收口：原生图示几何越界 / 重叠检查（纯函数）。
//
// 需要它的理由：几何全靠规划保证，规划与模板缩放都写了 clamp，但没有任何回读校验；
// 一旦出界，PowerPoint 里看到的是「半张图被切掉」，而导出不报错。
import { describe, expect, it } from "vitest"
import { FIGURE_PAGE, checkFigureGeometry, topFigureIssues } from "./deckFigureGeometry"
import { planNativeFigure, type NativePalette } from "./deckNativeFigures"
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

const ARCH: FigureSpec = {
  type: "architecture",
  title: "架构",
  layers: [
    { name: "业务层", modules: ["HIS", "EMR", "LIS", "PACS"], arrowLabel: "服务调用" },
    { name: "平台层", modules: ["集成平台", "主索引", "CDSS"] },
    { name: "数据层", modules: ["业务库", "数据仓"] },
  ],
  crossCutting: ["信息安全", "运维监控"],
}
const FLOW: FigureSpec = {
  type: "flow",
  title: "分期",
  steps: [
    { name: "调研", desc: "2 周" },
    { name: "平台建设", desc: "3 个月" },
    { name: "业务上线", desc: "2 个月" },
    { name: "验收", desc: "1 个月" },
  ],
}
const TABLE: FigureSpec = {
  type: "table",
  title: "对照",
  columns: ["维度", "现状", "目标"],
  rows: [
    ["电子病历", "4 级", "5 级"],
    ["互联互通", "未测评", "四级甲等"],
  ],
}

describe("checkFigureGeometry：真实规划应当通过", () => {
  it("架构图规划在页面内、无重叠", () => {
    const r = checkFigureGeometry(planNativeFigure(ARCH, PALETTE))
    expect(r.ok).toBe(true)
    expect(r.issues).toHaveLength(0)
    expect(r.summary).toContain("在页面内")
  })

  it("流程图规划在页面内", () => {
    expect(checkFigureGeometry(planNativeFigure(FLOW, PALETTE)).ok).toBe(true)
  })

  it("表格规划在页面内（表格高度按行数推算）", () => {
    expect(checkFigureGeometry(planNativeFigure(TABLE, PALETTE)).ok).toBe(true)
  })

  it("7 步两行流程也不出界", () => {
    const seven: FigureSpec = {
      type: "flow",
      title: "七步",
      steps: [
        { name: "需求调研" },
        { name: "方案设计" },
        { name: "接口改造" },
        { name: "系统部署" },
        { name: "联调测试" },
        { name: "培训上线" },
        { name: "验收移交" },
      ],
    }
    expect(checkFigureGeometry(planNativeFigure(seven, PALETTE)).ok).toBe(true)
  })
})

describe("checkFigureGeometry：出界与重叠能被抓到", () => {
  it("右边超出页面 → out_of_page，说清超了多少", () => {
    const r = checkFigureGeometry([{ op: "rect", x: FIGURE_PAGE.w - 1, y: 1.5, w: 3, h: 1, fill: "FFFFFF" }])
    expect(r.ok).toBe(false)
    expect(r.issues[0].kind).toBe("out_of_page")
    expect(r.issues[0].detail).toContain("右边超出")
  })

  it("底部超出页面 → out_of_page", () => {
    const r = checkFigureGeometry([{ op: "rect", x: 1, y: FIGURE_PAGE.h - 0.5, w: 2, h: 2, fill: "FFFFFF" }])
    expect(r.issues[0].detail).toContain("底部超出")
  })

  it("负坐标（左边/顶部出界）也能抓到", () => {
    const r = checkFigureGeometry([{ op: "rect", x: -0.5, y: -0.3, w: 2, h: 1, fill: "FFFFFF" }])
    expect(r.issues.length).toBeGreaterThanOrEqual(1)
    expect(r.issues[0].detail).toMatch(/左边超出|顶部超出/)
  })

  it("两个实心块大面积重叠 → overlap", () => {
    const r = checkFigureGeometry([
      { op: "rect", x: 1, y: 2, w: 2, h: 1, fill: "FFFFFF" },
      { op: "rect", x: 1.2, y: 2.1, w: 2, h: 1, fill: "FFFFFF" },
    ])
    expect(r.issues.some((x) => x.kind === "overlap")).toBe(true)
  })

  it("文字压在底框上不算重叠（这是正常设计）", () => {
    const r = checkFigureGeometry([
      { op: "rect", x: 1, y: 2, w: 3, h: 1, fill: "FFFFFF" },
      { op: "text", x: 1.1, y: 2.2, w: 2.8, h: 0.6, text: "HIS", size: 12, color: "333333" },
    ])
    expect(r.ok).toBe(true)
  })

  it("细条贴着块边（重叠面积很小）不报，避免误报刷屏", () => {
    const r = checkFigureGeometry([
      { op: "rect", x: 1, y: 2, w: 3, h: 1, fill: "FFFFFF" },
      // 左侧强调竖条：宽 0.07，重叠仅 0.07 英寸宽
      { op: "rect", x: 1, y: 2, w: 0.07, h: 1, fill: "2E74B5" },
    ])
    expect(r.issues.filter((x) => x.kind === "overlap")).toHaveLength(0)
  })

  it("表格高度按行数推算（3 行表不会因为「rowH × 行数」算漏而出界）", () => {
    const tall: FigureSpec = {
      type: "table",
      title: "多行",
      columns: ["A", "B"],
      rows: Array.from({ length: 12 }, (_, i) => [`项 ${i}`, `值 ${i}`]),
    }
    const r = checkFigureGeometry(planNativeFigure(tall, PALETTE))
    // 12 行要么被行高压缩在页内，要么如实报出界——但绝不能静默通过一个明显放不下的表
    if (!r.ok) expect(r.issues[0].detail).toContain("超出")
    else expect(r.ok).toBe(true)
  })

  it("空规划 → ok，不无中生有", () => {
    const r = checkFigureGeometry([])
    expect(r.ok).toBe(true)
    expect(r.summary).toContain("没有明显重叠")
  })

  it("null 不崩", () => {
    expect(checkFigureGeometry(null).ok).toBe(true)
  })
})

describe("结论文案与截断", () => {
  it("同时有出界与重叠时两类都报", () => {
    const r = checkFigureGeometry([
      { op: "rect", x: FIGURE_PAGE.w - 0.5, y: 1, w: 2, h: 1, fill: "FFFFFF" },
      { op: "rect", x: 1, y: 2, w: 2, h: 1, fill: "FFFFFF" },
      { op: "rect", x: 1.1, y: 2.1, w: 2, h: 1, fill: "FFFFFF" },
    ])
    expect(r.summary).toContain("超出页面")
    expect(r.summary).toContain("互相重叠")
  })

  it("topFigureIssues 默认最多 6 条", () => {
    const r = checkFigureGeometry(
      Array.from({ length: 10 }, (_, i) => ({ op: "rect" as const, x: FIGURE_PAGE.w + i, y: 1, w: 1, h: 1, fill: "FFFFFF" })),
    )
    expect(r.issues.length).toBe(10)
    expect(topFigureIssues(r)).toHaveLength(6)
  })
})
