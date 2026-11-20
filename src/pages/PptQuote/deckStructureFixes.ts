// ---------------------------------------------------------------------------
// PPT 结构自检的「逐页修复建议」（P0-2，纯函数）
//
// 从 DeckStructurePanel 抽出来的原因：组件文件只导出组件才符合 react-refresh 约束；
// 这些建议本身与 React 无关，单独放可以把「缺什么、怎么补」直接单测。
//
// 建议全部是确定性规则（不调模型、不写内容）：
//   · 声明了 architecture/flow/table 但没有可视化载体 → 「缺图示」；
//   · 既无要点也无图示 → 「空白页」；
//   · 标了「缺本地架构图」且又没有可原生绘制的图示 → 提示补本地图或改用原生形状。
// ---------------------------------------------------------------------------
import type { Slide } from "./pptQuoteTypes"
import { buildStructureReport, type StructureReport } from "./deckStructureReport"
import { canRenderNativeFigure } from "./deckNativeFigures"

export type StructureFixSuggestion = {
  page: number
  kind: "missingFigure" | "textOnly" | "missingLocalImage"
  label: string
  hint: string
}

/** 该页能否用原生形状补出图示（决定「缺图」是真缺还是可以用形状画） */
function canDrawNative(s: Slide): boolean {
  return (s.figures ?? []).some((f) => canRenderNativeFigure(f))
}

/** 逐页给出确定性修复建议（纯函数，便于单测） */
export function buildStructureFixSuggestions(slides: Slide[]): StructureFixSuggestion[] {
  const report: StructureReport = buildStructureReport(slides)
  const out: StructureFixSuggestion[] = []
  const noFigure = new Set(report.noFigurePages)
  const empty = new Set(report.emptyPages)
  slides.forEach((s, i) => {
    const page = i + 1
    const kind = s.kind ?? ""
    if (noFigure.has(page)) {
      out.push({
        page,
        kind: "missingFigure",
        label: `${kind === "architecture" ? "架构页" : kind === "flow" ? "流程页" : "对照表页"}没有图示`,
        hint: canDrawNative(s)
          ? "这页已有结构化图示数据，可用原生形状绘制（导出即成可编辑形状）；若仍空白，检查 figures 数据是否为空层/空步骤。"
          : "这页声明了结构化页型却没有图示数据。补 figures（architecture/flow/table）后会按原生形状绘制；没有可靠内容就改回纯文字或换成对照表。",
      })
    } else if (empty.has(page)) {
      out.push({
        page,
        kind: "textOnly",
        label: "空白页",
        hint: "既无要点也无图示。补 2-4 条要点，或按该页主题改成架构/流程/对照页。",
      })
    }
    const missingLocal = (s.pendingFields ?? []).some((f) => f.includes("缺本地架构图"))
    if (missingLocal && !s.image && !canDrawNative(s)) {
      out.push({
        page,
        kind: "missingLocalImage",
        label: "缺本地架构图",
        hint: "素材库「01_架构图」里没有匹配图。可补一张本地架构图，或给这页补 architecture 图示数据（原生形状绘制，不用网图）。",
      })
    }
  })
  return out
}


