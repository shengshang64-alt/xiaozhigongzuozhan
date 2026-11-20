// ---------------------------------------------------------------------------
// 原生图示 → OOXML 形状片段（P0-2 补完：套公司模板的保真通道也能出可编辑图示）
//
// 背景：原生形状此前只在标准通道（pptxgenjs）生效；用户套了公司模板后走保真通道，
// 该通道按模板样张页填文本，架构页就退化成「模板版式 + 一堆文字」——上一份验收报告
// 列的第 6 条风险，也是「PPT 能不能上会讲标」剩下的唯一硬缺口。
//
// 做法：沿用保真通道既有的 <p:spTree> 注入点（原本用于贴配图），把**同一份**规划结果
// （planNativeFigure）写成 <p:sp> / <p:cxnSp> / 表格 graphicFrame。因此两条通道
// 出的图在几何与文本上完全同源，不会出现「套模板和没套模板两个样子」。
//
// 口径：
//   · 只输出形状 XML，不碰模板母版/版式（母版仍由模板决定）；
//   · 几何由英寸换算 EMU，注入前由调用方按版心比例整体缩放；
//   · 文本只取 FigureSpec 里已有的模块名（不新增内容、不编造指标）。
// ---------------------------------------------------------------------------

import type { NativeOp } from "./deckNativeFigures"

/** 英寸 → EMU（1 英寸 = 914400 EMU） */
const EMU_PER_INCH = 914400

function emu(v: number): number {
  return Math.round(v * EMU_PER_INCH)
}

function xmlText(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

/** 一个矩形/圆角矩形形状（可选带文本） */
function spXml(opts: {
  id: number
  name: string
  x: number
  y: number
  w: number
  h: number
  fill?: string
  line?: string
  radius?: number
  text?: string
  size?: number
  bold?: boolean
  color?: string
  align?: "l" | "ctr" | "r"
  valign?: "t" | "ctr" | "b"
  vert?: boolean
}): string {
  const geom = opts.radius ? "roundRect" : "rect"
  const fill = opts.fill ? `<a:solidFill><a:srgbClr val="${opts.fill}"/></a:solidFill>` : "<a:noFill/>"
  const line = opts.line
    ? `<a:ln w="12700"><a:solidFill><a:srgbClr val="${opts.line}"/></a:solidFill></a:ln>`
    : "<a:ln><a:noFill/></a:ln>"
  const algn = opts.align === "ctr" ? "ctr" : opts.align === "r" ? "r" : "l"
  const anchor = opts.valign === "t" ? "t" : opts.valign === "b" ? "b" : "ctr"
  const body = opts.text
    ? `<p:txBody><a:bodyPr wrap="square" lIns="45720" rIns="45720" tIns="18288" bIns="18288" anchor="${anchor}"${
        opts.vert ? ' vert="vert270"' : ""
      }/><a:lstStyle/><a:p><a:pPr algn="${algn}"/><a:r><a:rPr lang="zh-CN" sz="${Math.round(
        (opts.size ?? 11) * 100,
      )}" b="${opts.bold ? "1" : "0"}"><a:solidFill><a:srgbClr val="${opts.color ?? "333333"}"/></a:solidFill></a:rPr><a:t>${xmlText(
        opts.text,
      )}</a:t></a:r></a:p></p:txBody>`
    : ""
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${opts.id}" name="${xmlText(opts.name)}"/><p:cNvSpPr txBox="${
      opts.text ? "1" : "0"
    }"/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${emu(opts.x)}" y="${emu(opts.y)}"/><a:ext cx="${emu(opts.w)}" cy="${emu(
      opts.h,
    )}"/></a:xfrm><a:prstGeom prst="${geom}"><a:avLst/></a:prstGeom>${fill}${line}</p:spPr>${body}</p:sp>`
  )
}

/** 一条直线连接符（带箭头时 tailEnd=triangle） */
function cxnXml(opts: {
  id: number
  name: string
  x: number
  y: number
  w: number
  h: number
  color: string
  width: number
  arrow?: boolean
}): string {
  const flipH = opts.w < 0
  const flipV = opts.h < 0
  const absW = Math.abs(opts.w)
  const absH = Math.abs(opts.h)
  const flip = `${flipH ? ' flipH="1"' : ""}${flipV ? ' flipV="1"' : ""}`
  return (
    `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${opts.id}" name="${xmlText(
      opts.name,
    )}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>` +
    `<p:spPr><a:xfrm${flip}><a:off x="${emu(Math.min(opts.x, opts.x + opts.w))}" y="${emu(
      Math.min(opts.y, opts.y + opts.h),
    )}"/><a:ext cx="${emu(absW)}" cy="${emu(absH)}"/></a:xfrm>` +
    `<a:prstGeom prst="line"><a:avLst/></a:prstGeom>` +
    `<a:ln w="${Math.round(opts.width * 12700)}"><a:solidFill><a:srgbClr val="${opts.color}"/></a:solidFill>${
      opts.arrow ? '<a:tailEnd type="triangle" w="med" len="med"/>' : ""
    }</a:ln></p:spPr></p:cxnSp>`
  )
}

/** 原生表格（模板通道用 graphicFrame；单元格文本与规划一致） */
function tableXml(opts: {
  id: number
  name: string
  x: number
  y: number
  w: number
  columns: string[]
  rows: string[][]
  headerFill: string
  headerColor: string
  bodyColor: string
  fontSize: number
  rowH: number
}): string {
  const cols = opts.columns.length
  if (!cols) return ""
  const totalH = opts.rowH * (opts.rows.length + 1)
  const colW = opts.w / cols
  const border = (side: string) =>
    `<a:${side} w="6350"><a:solidFill><a:srgbClr val="D6DCE5"/></a:solidFill></a:${side}>`
  const cell = (text: string, header: boolean): string =>
    `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="l"/><a:r><a:rPr lang="zh-CN" sz="${Math.round(
      opts.fontSize * 100,
    )}" b="${header ? "1" : "0"}"><a:solidFill><a:srgbClr val="${
      header ? opts.headerColor : opts.bodyColor
    }"/></a:solidFill></a:rPr><a:t>${xmlText(text)}</a:t></a:r></a:p></a:txBody>` +
    `<a:tcPr anchor="ctr"><a:solidFill><a:srgbClr val="${
      header ? opts.headerFill : "FFFFFF"
    }"/></a:solidFill>${border("lnL")}${border("lnR")}${border("lnT")}${border("lnB")}</a:tcPr></a:tc>`
  // 说明：anchor 是 tcPr 的**属性**（不是子元素，写错会让该页打不开），已并入上面的 cell。
  const rowXml = (cells: string[], header: boolean): string =>
    `<a:tr h="${Math.round(opts.rowH * EMU_PER_INCH)}">${cells.map((c) => cell(c, header)).join("")}</a:tr>`
  const grid = Array.from({ length: cols }, () => `<a:gridCol w="${Math.round(colW * EMU_PER_INCH)}"/>`).join("")
  const trs = [rowXml(opts.columns, true), ...opts.rows.map((r) => rowXml(r, false))].join("")
  return (
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${opts.id}" name="${xmlText(
      opts.name,
    )}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
    `<p:xfrm><a:off x="${emu(opts.x)}" y="${emu(opts.y)}"/><a:ext cx="${emu(opts.w)}" cy="${emu(
      totalH,
    )}"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">` +
    `<a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${grid}</a:tblGrid>${trs}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
  )
}

export type NativeFigureXml = {
  /** 可直接插进 <p:spTree> 的片段；无形状时为空串 */
  xml: string
  /** 真实产出的形状数（调用方据此判断是否采用） */
  count: number
  /** 本次用到的最大形状 id（后续注入接着往后排） */
  maxId: number
}

/**
 * 把图示规划写成可注入 spTree 的 XML 片段。
 *
 * @param ops planNativeFigure 的结果（与标准通道同一份规划）
 * @param startId 形状 id 起点（避免与模板既有形状 id 撞车）
 */
export function nativeFigureToXml(ops: NativeOp[], startId: number): NativeFigureXml {
  let id = startId
  const parts: string[] = []
  for (const op of ops) {
    id += 1
    let piece = ""
    try {
      if (op.op === "rect") {
        piece = spXml({
          id,
          name: `形状 ${id}`,
          x: op.x,
          y: op.y,
          w: op.w,
          h: op.h,
          fill: op.fill,
          line: op.line,
          radius: op.radius,
        })
      } else if (op.op === "text") {
        piece = spXml({
          id,
          name: `文本 ${id}`,
          x: op.x,
          y: op.y,
          w: op.w,
          h: op.h,
          text: op.text,
          size: op.size,
          bold: op.bold,
          color: op.color,
          align: op.align === "center" ? "ctr" : op.align === "right" ? "r" : "l",
          valign: op.valign === "top" ? "t" : op.valign === "bottom" ? "b" : "ctr",
          vert: op.vert === "vert270",
        })
      } else if (op.op === "line") {
        piece = cxnXml({
          id,
          name: `连线 ${id}`,
          x: op.x,
          y: op.y,
          w: op.w,
          h: op.h,
          color: op.color,
          width: op.width,
          arrow: op.arrow,
        })
      } else if (op.op === "table") {
        piece = tableXml({
          id,
          name: `表格 ${id}`,
          x: op.x,
          y: op.y,
          w: op.w,
          columns: op.columns,
          rows: op.rows,
          headerFill: op.headerFill,
          headerColor: op.headerColor,
          bodyColor: op.bodyColor,
          fontSize: op.fontSize,
          rowH: op.rowH,
        })
      }
    } catch {
      /* 单形状失败不影响其余；count 即真实产出数 */
    }
    if (piece) parts.push(piece)
  }
  return { xml: parts.join(""), count: parts.length, maxId: id }
}
