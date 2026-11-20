/**
 * 原生图示几何越界检查（P0-2 收口，纯函数零依赖）。
 *
 * 为什么需要：原生形状的几何由 `planNativeFigure` 按 13.333×7.5 英寸版心规划，
 * 模板通道再按实际版心等比缩放。规划与缩放都写了 clamp，但**没有任何地方回读校验**：
 *   · 规划层 clamp 的是「单个 op 不超 13/7.4 英寸」，两个 op 叠起来仍可能出界；
 *   · 模板通道的缩放比例基于 12.03×5.45 的可用区，若模板给了异常 sldSz，
 *     缩放后仍可能把形状推到页面外。
 * 形状一旦出界，PowerPoint/WPS 里看到的就是「半张图被切掉」，而导出流程不会报错。
 *
 * 本模块只回答一件事：**这页的图示，有没有形状落在页面外，或彼此压在一起**。
 * 只报不拦（不阻断导出）：几何是确定性的、可以人工挪；但用户必须知道哪页要看。
 *
 * 刻意不做的事：
 *   · 不判「好不好看」，只判「出界 / 重叠」这类能机械判定的事；
 *   · 不把文字块之间的轻微覆盖算重叠（文本块常与底框叠放，这是设计意图）；
 *   · 不改任何几何（自动挪动会把正确的排版改坏）。
 */

import type { NativeOp } from "./deckNativeFigures"

/** 判定用的版心（英寸）。与 deckNativeFigures.NATIVE_AREA 同源，留一点容差给描边 */
export const FIGURE_PAGE = { w: 13.333, h: 7.5 } as const
/** 允许的出界容差（英寸）：描边宽度与取整误差 */
export const FIGURE_TOLERANCE = 0.06

export type FigureGeometryIssue = {
  /** 出界或重叠的形状描述（人话，界面直接展示） */
  what: string
  /** out_of_page（出界） / overlap（重叠） */
  kind: "out_of_page" | "overlap"
  /** 具体数值说明（哪个方向超了多少） */
  detail: string
}

export type FigureGeometryReport = {
  ok: boolean
  issues: FigureGeometryIssue[]
  /** 一句话结论（界面直接展示） */
  summary: string
}

type Box = { label: string; x: number; y: number; w: number; h: number }

function opLabel(op: NativeOp): string {
  if (op.op === "text") return `文字「${op.text.slice(0, 12)}」`
  if (op.op === "table") return "表格"
  if (op.op === "line") return "连线"
  return "形状块"
}

function boxOf(op: NativeOp): Box | null {
  if (op.op === "table") {
    const h = op.rowH * (op.rows.length + 1)
    return { label: opLabel(op), x: op.x, y: op.y, w: op.w, h }
  }
  if (op.w === 0 && op.h === 0) return null
  // 连线可能是「起点 + 有向长度」：换算成绝对框
  const x = Math.min(op.x, op.x + op.w)
  const y = Math.min(op.y, op.y + op.h)
  return { label: opLabel(op), x, y, w: Math.abs(op.w), h: Math.abs(op.h) }
}

function overlapArea(a: Box, b: Box): number {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  if (ox <= 0 || oy <= 0) return 0
  return ox * oy
}

/**
 * 检查一页的图示规划。
 *
 * @param ops 该页的 NativeOp 列表（规划结果或缩放后的结果都行）
 */
export function checkFigureGeometry(ops: readonly NativeOp[] | null | undefined): FigureGeometryReport {
  const list = ops ?? []
  const issues: FigureGeometryIssue[] = []

  // ① 出界
  for (const op of list) {
    const box = boxOf(op)
    if (!box) continue
    const overRight = box.x + box.w - (FIGURE_PAGE.w - FIGURE_TOLERANCE)
    const overBottom = box.y + box.h - (FIGURE_PAGE.h - FIGURE_TOLERANCE)
    const overLeft = FIGURE_TOLERANCE - box.x
    const overTop = FIGURE_TOLERANCE - box.y
    const parts: string[] = []
    if (overRight > 0) parts.push(`右边超出 ${overRight.toFixed(2)} 英寸`)
    if (overBottom > 0) parts.push(`底部超出 ${overBottom.toFixed(2)} 英寸`)
    if (overLeft > 0) parts.push(`左边超出 ${overLeft.toFixed(2)} 英寸`)
    if (overTop > 0) parts.push(`顶部超出 ${overTop.toFixed(2)} 英寸`)
    if (parts.length) {
      issues.push({ what: box.label, kind: "out_of_page", detail: parts.join("，") })
    }
  }

  // ② 重叠：只查「实心块被另一个实心块盖住」这类真问题。
  //
  // 关键口径（实测教训）：分层架构里**层带本身就是一块大底色，模块盒画在它上面**——
  // 这是设计意图，不是重叠。第一版把「任意两实心块重叠 > 35%」都算问题，结果每一页
  // 架构图都报十几条 100% 重叠（层带包住所有模块盒）。
  //
  // 所以这里区分两类关系：
  //   · 包含（一个块 80% 以上落在另一个块内）→ 视为「背景容器 + 内容」，不报；
  //   · 部分重叠（两者都不是对方容器）→ 才是真的压在一起。
  const solid = list
    .filter((op) => op.op === "rect" && op.w > 0 && op.h > 0)
    .map((op) => boxOf(op))
    .filter((b): b is Box => Boolean(b))
  for (let i = 0; i < solid.length; i += 1) {
    for (let j = i + 1; j < solid.length; j += 1) {
      const a = solid[i]
      const b = solid[j]
      const area = overlapArea(a, b)
      if (area <= 0) continue
      const areaA = a.w * a.h
      const areaB = b.w * b.h
      const smaller = Math.min(areaA, areaB)
      if (smaller <= 0) continue
      const ratioSmall = area / smaller
      // 包含关系：小块的 80% 以上在大块里 → 背景容器包内容，不报。
      // 但**两者尺寸接近**（较小块 > 较大块的 60%）时不是「容器+内容」，
      // 而是两个同级块几乎重合（典型：复制粘贴重影），必须报。
      const ratioSize = smaller / Math.max(areaA, areaB)
      if (ratioSmall >= 0.8 && ratioSize <= 0.6) continue
      // 细条/贴边：重叠不足较小块的 35% → 边框贴合或强调条压边，不报
      if (ratioSmall < 0.35) continue
      issues.push({
        what: `${a.label} 与 ${b.label}`,
        kind: "overlap",
        detail: `互相压住约 ${(ratioSmall * 100).toFixed(0)}%`,
      })
    }
  }

  return { ok: issues.length === 0, issues, summary: summarize(issues) }
}

function summarize(issues: FigureGeometryIssue[]): string {
  if (!issues.length) return "图示几何在页面内，形状之间没有明显重叠"
  const out = issues.filter((x) => x.kind === "out_of_page").length
  const over = issues.length - out
  const bits: string[] = []
  if (out) bits.push(`${out} 处形状超出页面`)
  if (over) bits.push(`${over} 处形状互相重叠`)
  return `图示几何有 ${issues.length} 处问题（${bits.join("、")}），导出后可能被切掉或压字`
}

/** 只取前 N 条（界面展示用，避免长清单刷屏） */
export function topFigureIssues(r: FigureGeometryReport, n = 6): FigureGeometryIssue[] {
  return r.issues.slice(0, Math.max(1, n))
}
