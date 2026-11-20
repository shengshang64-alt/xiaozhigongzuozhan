// ---------------------------------------------------------------------------
// 结构化图示的原生 PPT 形状渲染（P0-2，2026-11-20）
//
// 用户口径：架构页、流程页优先用 PowerPoint **可编辑形状 / 连线**，不依赖搜图；
// 本地 01_架构图配不上时，也要尽量用原生形状把该页画出来，而不是退化成一页文字。
//
// 旧实现的问题（实测）：`deckExports.figureSpecToDataUrl` 把 BuildFigureSvg 的 SVG
// 栅格化成 PNG 再贴到页面 —— 结构上确实"有图"，但在 PowerPoint / WPS 里整张图是**一个位图**，
// 客户要改一个模块名就得回系统重生成。本模块改成直接输出 OOXML 形状：
//   · 架构图 = 层带（矩形）+ 模块盒（圆角矩形）+ 层间连线（带箭头）+ 横切关注点竖条；
//   · 流程图 = 步骤块（圆角矩形/箭头形）+ 连接线 + 分支说明；
//   · 表格 = 原生表格（可改单元格）；
//   · 图标矩阵 = 圆角矩形网格。
//
// 设计取向：
//   · **纯规划**：`planNativeFigure` 只算几何与文本（零 DOM、零 pptxgenjs 依赖），可单测；
//   · **执行分离**：`applyNativeFigure` 才接触 slide 对象；
//   · 几何全部 clamp 在版心内，溢出时缩字号/减行，不把字挤到页面外；
//   · 文本一律取自 FigureSpec（模型/用户给的模块名），**不新增**任何模块名。
//
// 不做的事：不做真实 `<p:grpSp>` 分组（需改写 OOXML 部件，出错会损坏交付文件；
// 形状本身已可单独选中/编辑/移动，分组留作后续增强）。
// ---------------------------------------------------------------------------

import type { FigureSpec } from "@/pages/SolutionStudio/solutionTypes"

/** 版心（英寸，LAYOUT_WIDE 13.333 × 7.5） */
export const NATIVE_AREA = { x: 0.65, y: 1.45, w: 12.03, h: 5.45 } as const

/**
 * 图文页右半栏版心：页上还有要点要写时，图示让出左半栏（原「左文右图」版式的几何）。
 * 这样「有要点的架构页」也能用原生形状画，不必退回整张位图。
 */
export const NATIVE_AREA_RIGHT = { x: 6.95, y: 1.5, w: 5.7, h: 4.95 } as const

export type NativeArea = { x: number; y: number; w: number; h: number }

export type NativeColor = string

export type NativePalette = {
  /** 层带/模块底色 */
  layerFill: NativeColor
  /** 模块盒底色（比层带深一档） */
  moduleFill: NativeColor
  /** 主色（强调条、箭头） */
  accent: NativeColor
  /** 深色（层名、标题） */
  dark: NativeColor
  /** 正文色 */
  body: NativeColor
  /** 弱化色 */
  muted: NativeColor
  /** 卡片白底 */
  card: NativeColor
}

export type NativeOp =
  | {
      op: "rect"
      x: number
      y: number
      w: number
      h: number
      fill?: NativeColor
      line?: NativeColor
      radius?: number
    }
  | {
      op: "text"
      x: number
      y: number
      w: number
      h: number
      text: string
      size: number
      bold?: boolean
      color: NativeColor
      align?: "left" | "center" | "right"
      valign?: "top" | "middle" | "bottom"
      /** 竖排（横切关注点用 vert270） */
      vert?: "vert270"
    }
  | {
      op: "line"
      x: number
      y: number
      w: number
      h: number
      color: NativeColor
      width: number
      arrow?: boolean
    }
  | {
      op: "table"
      x: number
      y: number
      w: number
      columns: string[]
      rows: string[][]
      headerFill: NativeColor
      headerColor: NativeColor
      bodyColor: NativeColor
      fontSize: number
      rowH: number
    }

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

/** 几何夹取：任何坐标/尺寸都留在版心内，避免字号缩到不可读或盒子跑到页面外 */
export function clampOp(op: NativeOp): NativeOp {
  if (op.op === "table") {
    return { ...op, x: clamp(op.x, 0, 13), y: clamp(op.y, 0, 7.4) }
  }
  return {
    ...op,
    x: clamp(op.x, 0, 13),
    y: clamp(op.y, 0, 7.4),
    w: clamp(op.w, 0, 13),
    h: clamp(op.h, 0, 7.4),
  }
}

/** 文本按可用宽度估算一行能放多少字（中文按 1 字、西文按 0.56 字宽折算） */
export function fitFontSize(text: string, boxW: number, boxH: number, max: number, min: number): number {
  // 西文按 0.56 字宽折算、中文按 1；用码点判断（不在正则里写控制字符区间）
  const chars = [...String(text ?? "")].reduce((n, ch) => n + ((ch.codePointAt(0) ?? 0) < 0x80 ? 0.56 : 1), 0)
  if (chars <= 0) return max
  // 一行字数 ≈ boxW(英寸) * 72 / (字号 * 1.05)；可容行数 ≈ boxH * 72 / (字号 * 1.35)
  for (let size = max; size > min; size -= 1) {
    const perLine = Math.max(1, Math.floor((boxW * 72) / (size * 1.05)))
    const lines = Math.ceil(chars / perLine)
    if (lines * size * 1.35 <= boxH * 72) return size
  }
  return min
}

// ---------------------------------------------------------------------------
// 架构图
// ---------------------------------------------------------------------------

function planArchitecture(spec: Extract<FigureSpec, { type: "architecture" }>, p: NativePalette, area: NativeArea): NativeOp[] {
  const layers = (spec.layers ?? []).filter((l) => (l.name ?? "").trim() || (l.modules ?? []).length).slice(0, 6)
  const ops: NativeOp[] = []
  if (!layers.length) return ops
  const hasCross = (spec.crossCutting ?? []).filter((s) => (s ?? "").trim()).length > 0
  const crossW = hasCross ? 0.62 : 0
  const labelW = 1.25
  const innerX = area.x + labelW
  const innerW = area.w - labelW - crossW - (hasCross ? 0.12 : 0)
  const gapY = 0.16
  const bandH = (area.h - gapY * (layers.length - 1)) / layers.length
  if (bandH <= 0.2) return ops

  layers.forEach((layer, li) => {
    const y = area.y + li * (bandH + gapY)
    // 层带
    ops.push({ op: "rect", x: area.x + labelW, y, w: innerW, h: bandH, fill: p.layerFill, line: p.layerFill, radius: 0.06 })
    // 左侧层名
    ops.push({
      op: "text",
      x: area.x,
      y,
      w: labelW - 0.08,
      h: bandH,
      text: (layer.name ?? "").trim(),
      size: fitFontSize(layer.name ?? "", labelW - 0.08, bandH, 13, 9),
      bold: true,
      color: p.dark,
      align: "left",
      valign: "middle",
    })
    const modules = (layer.modules ?? []).filter((m) => (m ?? "").trim()).slice(0, 6)
    if (modules.length) {
      const padX = 0.12
      const gapX = 0.12
      const boxH = Math.min(bandH - 0.2, 0.62)
      const boxW = (innerW - padX * 2 - gapX * (modules.length - 1)) / modules.length
      modules.forEach((m, mi) => {
        const bx = innerX + padX + mi * (boxW + gapX)
        const by = y + (bandH - boxH) / 2
        ops.push({ op: "rect", x: bx, y: by, w: boxW, h: boxH, fill: p.moduleFill, line: p.accent, radius: 0.1 })
        ops.push({
          op: "text",
          x: bx + 0.04,
          y: by,
          w: boxW - 0.08,
          h: boxH,
          text: m,
          size: fitFontSize(m, boxW - 0.08, boxH, 11, 8),
          color: p.dark,
          align: "center",
          valign: "middle",
        })
      })
    }
    // 层间连线（带箭头）：上一层底边中点 → 下一层顶边中点
    if (li < layers.length - 1) {
      const cx = innerX + innerW / 2
      const y1 = y + bandH + 0.01
      ops.push({ op: "line", x: cx, y: y1, w: 0, h: Math.max(0.02, gapY - 0.02), color: p.accent, width: 1.5, arrow: true })
      const label = (layer.arrowLabel ?? "").trim()
      if (label) {
        ops.push({
          op: "text",
          x: cx + 0.1,
          y: y1 - 0.02,
          w: 2.2,
          h: Math.max(0.18, gapY),
          text: label,
          size: 7.5,
          color: p.muted,
          align: "left",
          valign: "middle",
        })
      }
    }
  })

  if (hasCross) {
    const xs = area.x + area.w - crossW
    ops.push({ op: "rect", x: xs, y: area.y, w: crossW, h: area.h, fill: p.card, line: p.accent, radius: 0.06 })
    const list = (spec.crossCutting ?? []).filter((s) => (s ?? "").trim()).slice(0, 4)
    const each = area.h / list.length
    list.forEach((c, i) => {
      ops.push({
        op: "text",
        x: xs,
        y: area.y + i * each,
        w: crossW,
        h: each,
        text: c,
        size: fitFontSize(c, crossW, each, 10, 8),
        color: p.accent,
        align: "center",
        valign: "middle",
        vert: "vert270",
      })
    })
  }
  return ops
}

// ---------------------------------------------------------------------------
// 流程图
// ---------------------------------------------------------------------------

function planFlow(spec: Extract<FigureSpec, { type: "flow" }>, p: NativePalette, area: NativeArea): NativeOp[] {
  const steps = (spec.steps ?? []).filter((s) => (s.name ?? "").trim()).slice(0, 7)
  const ops: NativeOp[] = []
  if (!steps.length) return ops
  const branches = (spec.branches ?? []).filter((b) => (b ?? "").trim())
  const branchH = branches.length ? 0.5 : 0
  const flowH = area.h - branchH
  const perRow = steps.length <= 4 ? steps.length : Math.ceil(steps.length / 2)
  const rows = Math.ceil(steps.length / perRow)
  const gapX = 0.3
  const gapY = 0.34
  const cellW = (area.w - gapX * (perRow - 1)) / perRow
  const cellH = (flowH - gapY * (rows - 1)) / rows
  // 单行（最常见：3-4 步分期）把步骤块做成「卡片」撑满版心高度的六成左右，
  // 否则一行小方块居中会留下大片空白（实测渲染 60% 页面是空的）。
  // 单行步骤做成 1.9 英寸左右的卡片并整组垂直居中：太高的空盒子比留白更显空。
  const blockH = Math.min(cellH, rows === 1 ? Math.min(1.75, flowH * 0.42) : 1.5)
  const startY = area.y + Math.max(0, (flowH - (rows * blockH + gapY * (rows - 1))) / 2)
  const bigCards = blockH > 2

  steps.forEach((s, i) => {
    const r = Math.floor(i / perRow)
    const c = i % perRow
    const x = area.x + c * (cellW + gapX)
    const y = startY + r * (cellH + gapY)
    // 步骤块：圆角矩形 + 左侧色条（避免用图标库）
    ops.push({ op: "rect", x, y, w: cellW, h: blockH, fill: p.card, line: p.accent, radius: 0.08 })
    ops.push({ op: "rect", x, y, w: 0.07, h: blockH, fill: p.accent, line: p.accent, radius: 0.02 })
    // 「序号+名称」与说明按固定行高紧排成一小段，整段在卡片内垂直居中：
    // 大卡片里不会出现名称与说明被拉开半个盒子的空洞。
    const nameH = Math.min(0.46, blockH * 0.4)
    const descH = s.desc ? Math.min(0.4, blockH * 0.3) : 0
    const textH = nameH + descH
    const textTop = y + (blockH - textH) / 2
    ops.push({
      op: "text",
      x: x + 0.14,
      y: textTop,
      w: cellW - 0.22,
      h: nameH,
      text: `${i + 1}. ${s.name}`.trim(),
      size: fitFontSize(`${i + 1}. ${s.name}`, cellW - 0.22, nameH, bigCards ? 19 : 13, bigCards ? 12 : 9),
      bold: true,
      color: p.dark,
      align: "left",
      valign: "middle",
    })
    if (s.desc) {
      ops.push({
        op: "text",
        x: x + 0.14,
        y: textTop + nameH,
        w: cellW - 0.22,
        h: descH,
        text: s.desc,
        size: fitFontSize(s.desc, cellW - 0.22, descH, bigCards ? 13 : 10, 9),
        color: p.body,
        align: "left",
        valign: "middle",
      })
    }
    // 同行相邻步骤之间的连接线（带箭头）
    if (c < perRow - 1 && i < steps.length - 1) {
      const ax = x + cellW + 0.03
      const ay = y + blockH / 2
      ops.push({ op: "line", x: ax, y: ay, w: Math.max(0.05, gapX - 0.06), h: 0, color: p.accent, width: 1.5, arrow: true })
    }
  })
  // 换行处：从本行最后一格的**下边缘**折到下一行第一格的**上边缘**，
  // 走「下行 → 左折 → 进入下一行」三段折线，箭头落在下一行第一格顶上。
  // 旧实现只从块底画一条悬空的竖线，箭头停在两行中间（渲染实测像断头线）。
  for (let r = 0; r < rows - 1; r += 1) {
    const lastIdx = Math.min((r + 1) * perRow, steps.length) - 1
    const cLast = lastIdx % perRow
    const lastX = area.x + cLast * (cellW + gapX) + cellW / 2
    const nextX = area.x + cellW / 2
    const yStart = startY + r * (cellH + gapY) + blockH
    const yEnd = startY + (r + 1) * (cellH + gapY)
    const midY = (yStart + yEnd) / 2
    // ① 从最后一格向下走到两行之间
    ops.push({ op: "line", x: lastX, y: yStart, w: 0, h: Math.max(0.04, midY - yStart), color: p.accent, width: 1.5 })
    // ② 横向折回到下一行第一格的正上方
    if (Math.abs(lastX - nextX) > 0.02) {
      ops.push({
        op: "line",
        x: Math.min(lastX, nextX),
        y: midY,
        w: Math.abs(lastX - nextX),
        h: 0,
        color: p.accent,
        width: 1.5,
      })
    }
    // ③ 向下进入下一行第一格，箭头落在块顶
    ops.push({ op: "line", x: nextX, y: midY, w: 0, h: Math.max(0.04, yEnd - midY), color: p.accent, width: 1.5, arrow: true })
  }

  if (branches.length) {
    const y = area.y + area.h - branchH + 0.05
    ops.push({ op: "rect", x: area.x, y, w: area.w, h: branchH - 0.05, fill: p.layerFill, line: p.layerFill, radius: 0.05 })
    ops.push({
      op: "text",
      x: area.x + 0.15,
      y,
      w: area.w - 0.3,
      h: branchH - 0.05,
      text: `分支：${branches.join("；")}`,
      size: fitFontSize(branches.join("；"), area.w - 0.3, branchH - 0.05, 10, 8),
      color: p.body,
      align: "left",
      valign: "middle",
    })
  }
  return ops
}

// ---------------------------------------------------------------------------
// 表格
// ---------------------------------------------------------------------------

function planTable(spec: Extract<FigureSpec, { type: "table" }>, p: NativePalette, area: NativeArea): NativeOp[] {
  const columns = (spec.columns ?? []).filter((c) => (c ?? "").trim()).slice(0, 6)
  const rows = (spec.rows ?? []).filter((r) => (r ?? []).some((c) => (c ?? "").toString().trim())).slice(0, 9)
  const ops: NativeOp[] = []
  if (!columns.length || !rows.length) return ops
  // 行高按内容规模取值（0.44–0.8 英寸），整表在版心里垂直居中：
  // 少行不贴顶、多行不会撑出页面；表格下方不再留出半页空白。
  const rowH = Math.max(0.44, Math.min(0.8, (area.h - 0.2) / (rows.length + 1)))
  const tableH = rowH * (rows.length + 1)
  const tableY = area.y + Math.max(0, (area.h - tableH) / 2)
  const fontSize = columns.length >= 5 ? 9.5 : 11
  ops.push({
    op: "table",
    x: area.x,
    y: tableY,
    w: area.w,
    columns,
    rows: rows.map((r) => columns.map((_, ci) => String(r[ci] ?? ""))),
    headerFill: p.accent,
    headerColor: "#FFFFFF",
    bodyColor: p.body,
    fontSize,
    rowH,
  })
  return ops
}

// ---------------------------------------------------------------------------
// 图标矩阵
// ---------------------------------------------------------------------------

function planIconGrid(spec: Extract<FigureSpec, { type: "iconGrid" }>, p: NativePalette, area: NativeArea): NativeOp[] {
  const items = (spec.items ?? []).filter((it) => (it.label ?? "").trim()).slice(0, 6)
  const ops: NativeOp[] = []
  if (!items.length) return ops
  const cols = items.length <= 3 ? items.length : items.length === 4 ? 2 : 3
  const rows = Math.ceil(items.length / cols)
  const gapX = 0.24
  const gapY = 0.24
  const cellW = (area.w - gapX * (cols - 1)) / cols
  const cellH = Math.min(2.0, (area.h - gapY * (rows - 1)) / rows)
  const startY = area.y + Math.max(0, (area.h - (rows * cellH + gapY * (rows - 1))) / 2)
  items.forEach((it, i) => {
    const r = Math.floor(i / cols)
    const c = i % cols
    const x = area.x + c * (cellW + gapX)
    const y = startY + r * (cellH + gapY)
    ops.push({ op: "rect", x, y, w: cellW, h: cellH, fill: p.card, line: p.layerFill, radius: 0.1 })
    ops.push({ op: "rect", x, y, w: 0.07, h: cellH, fill: p.accent, line: p.accent, radius: 0.02 })
    ops.push({
      op: "text",
      x: x + 0.16,
      y: y + 0.12,
      w: cellW - 0.3,
      h: 0.5,
      text: it.label,
      size: fitFontSize(it.label, cellW - 0.3, 0.5, 14, 10),
      bold: true,
      color: p.dark,
      align: "left",
      valign: "middle",
    })
    if (it.desc) {
      ops.push({
        op: "text",
        x: x + 0.16,
        y: y + 0.62,
        w: cellW - 0.3,
        h: Math.max(0.3, cellH - 0.72),
        text: it.desc,
        size: fitFontSize(it.desc, cellW - 0.3, Math.max(0.3, cellH - 0.72), 11, 8),
        color: p.body,
        align: "left",
        valign: "top",
      })
    }
  })
  return ops
}

/**
 * 把结构化图示规划成原生形状操作序列。
 *
 * 支持 architecture / flow / table / iconGrid（demo/mermaid/image 不走本通道：
 * demo 是有意为之的界面示意、mermaid 依赖渲染库、image 是位图）。
 */
export function planNativeFigure(
  spec: FigureSpec,
  palette: NativePalette,
  area: NativeArea = NATIVE_AREA,
): NativeOp[] {
  try {
    switch (spec.type) {
      case "architecture":
        return planArchitecture(spec, palette, area).map(clampOp)
      case "flow":
        return planFlow(spec, palette, area).map(clampOp)
      case "table":
        return planTable(spec, palette, area).map(clampOp)
      case "iconGrid":
        return planIconGrid(spec, palette, area).map(clampOp)
      default:
        return []
    }
  } catch {
    return []
  }
}

/** 该图示能否用原生形状画（决定导出走原生还是退回位图） */
export function canRenderNativeFigure(spec: FigureSpec | null | undefined): boolean {
  if (!spec) return false
  if (spec.type === "architecture") return (spec.layers ?? []).length > 0
  if (spec.type === "flow") return (spec.steps ?? []).length > 0
  if (spec.type === "table") return (spec.columns ?? []).length > 0 && (spec.rows ?? []).length > 0
  if (spec.type === "iconGrid") return (spec.items ?? []).length > 0
  return false
}

/** 执行器需要的最小 slide 能力（便于单测注入替身） */
export type NativeSlideLike = {
  addShape: (shape: unknown, opts: Record<string, unknown>) => unknown
  addText: (text: unknown, opts: Record<string, unknown>) => unknown
  addTable?: (rows: unknown, opts: Record<string, unknown>) => unknown
}

/**
 * 把规划应用到 slide 上。
 *
 * @param shapes pptxgenjs 的 ShapeType 枚举（由调用方传入，本模块不依赖 pptxgenjs 依赖图）
 * @returns 实际落下的形状数（0 = 未画出，调用方可退回位图/文字）
 */
export function applyNativeFigure(
  slide: NativeSlideLike,
  ops: NativeOp[],
  shapes: { roundRect: unknown; rect: unknown; line: unknown },
): number {
  let n = 0
  for (const op of ops) {
    try {
      if (op.op === "rect") {
        slide.addShape(op.radius ? shapes.roundRect : shapes.rect, {
          x: op.x,
          y: op.y,
          w: op.w,
          h: op.h,
          fill: { color: op.fill ?? "#FFFFFF" },
          line: { color: op.line ?? op.fill ?? "#FFFFFF", width: 0.75 },
          ...(op.radius ? { rectRadius: op.radius } : {}),
        })
        n += 1
      } else if (op.op === "text") {
        slide.addText(op.text, {
          x: op.x,
          y: op.y,
          w: op.w,
          h: op.h,
          fontSize: op.size,
          bold: op.bold === true,
          color: op.color,
          align: op.align ?? "left",
          valign: op.valign ?? "top",
          fit: "shrink",
          ...(op.vert ? { vert: op.vert } : {}),
          margin: 0,
        })
        n += 1
      } else if (op.op === "line") {
        slide.addShape(shapes.line, {
          x: op.x,
          y: op.y,
          w: op.w,
          h: op.h,
          line: { color: op.color, width: op.width, ...(op.arrow ? { endArrowType: "triangle" } : {}) },
        })
        n += 1
      } else if (op.op === "table" && slide.addTable) {
        const rows = [
          op.columns.map((c) => ({
            text: c,
            options: { bold: true, color: op.headerColor, fill: { color: op.headerFill }, fontSize: op.fontSize },
          })),
          ...op.rows.map((r) =>
            r.map((c) => ({ text: c, options: { color: op.bodyColor, fontSize: op.fontSize } })),
          ),
        ]
        slide.addTable(rows, {
          x: op.x,
          y: op.y,
          w: op.w,
          rowH: op.rowH,
          border: { type: "solid", color: "D6DCE5", pt: 0.75 },
          valign: "middle",
          autoPage: false,
        })
        n += 1
      }
    } catch {
      /* 单个形状失败不影响其余；返回值即真实落下数量 */
    }
  }
  return n
}
