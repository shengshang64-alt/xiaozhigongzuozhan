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
import { canRenderNativeFigure, planNativeFigure, NATIVE_AREA, type NativePalette } from "./deckNativeFigures"
import { checkFigureGeometry } from "./deckFigureGeometry"

export type StructureFixSuggestion = {
  page: number
  kind: "missingFigure" | "textOnly" | "missingLocalImage" | "geometry"
  label: string
  hint: string
}

/**
 * 自检面板用的固定调色板。
 *
 * 调色板只影响形状配色，不影响几何——越界/重叠检查与配色无关，所以这里用固定值就够，
 * 不需要把导出时的主题令牌传进自检面板（避免自检依赖导出状态）。
 */
const STRUCTURE_PALETTE: NativePalette = {
  layerFill: "F5F7FA",
  moduleFill: "FFFFFF",
  accent: "2E74B5",
  dark: "1F3864",
  body: "333333",
  muted: "9AA7B5",
  card: "FFFFFF",
}


/** 规划层的容量上限（与 deckNativeFigures 里的 slice 上限保持同一组数字） */
const PLANNER_CAPS = { layers: 6, modulesPerLayer: 6, steps: 7, columns: 6, rows: 9 } as const

/**
 * 列出「会被规划层静默截掉」的内容。
 *
 * 为什么必须单列：几何检查基于**截断后**的规划结果，所以 20 层的架构图会显示「几何正常」，
 * 而用户看不到那 14 层。这类「悄悄丢内容」比排版出界严重得多，必须点名。
 */
function droppedByPlanner(fig: import("@/pages/SolutionStudio/solutionTypes").FigureSpec): string[] {
  const notes: string[] = []
  if (fig.type === "architecture") {
    const layers = (fig.layers ?? []).filter((l) => (l.name ?? "").trim() || (l.modules ?? []).length)
    if (layers.length > PLANNER_CAPS.layers) {
      notes.push(`架构图有 ${layers.length} 层，页面只画前 ${PLANNER_CAPS.layers} 层`)
    }
    const fatLayers = layers.filter((l) => (l.modules ?? []).filter((m) => (m ?? "").trim()).length > PLANNER_CAPS.modulesPerLayer)
    if (fatLayers.length) {
      notes.push(`${fatLayers.length} 个层超过 ${PLANNER_CAPS.modulesPerLayer} 个模块（如「${fatLayers[0].name}」），多出的模块不显示`)
    }
  } else if (fig.type === "flow") {
    const steps = (fig.steps ?? []).filter((x) => (x.name ?? "").trim())
    if (steps.length > PLANNER_CAPS.steps) {
      notes.push(`流程有 ${steps.length} 步，页面只画前 ${PLANNER_CAPS.steps} 步`)
    }
  } else if (fig.type === "table") {
    const cols = (fig.columns ?? []).filter((c) => (c ?? "").trim())
    const rows = (fig.rows ?? []).filter((r) => (r ?? []).some((c) => (c ?? "").toString().trim()))
    if (cols.length > PLANNER_CAPS.columns) notes.push(`表格 ${cols.length} 列，页面只显示前 ${PLANNER_CAPS.columns} 列`)
    if (rows.length > PLANNER_CAPS.rows) notes.push(`表格 ${rows.length} 行，页面只显示前 ${PLANNER_CAPS.rows} 行`)
  } else if (fig.type === "iconGrid") {
    const items = (fig.items ?? []).filter((x) => (x.label ?? "").trim())
    if (items.length > 6) notes.push(`要点矩阵 ${items.length} 项，页面只显示前 6 项`)
  }
  return notes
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
  const gaps = new Set(report.gapPages)
  slides.forEach((s, i) => {
    const page = i + 1
    const kind = s.kind ?? ""
    // 缺项页：生成时已明确「知识库暂无足够依据」，是故意留白。
    // 不当缺图示报（那会让用户去「修」一个该留着待补的页），单独给「补素材」出路。
    if (gaps.has(page)) {
      out.push({
        page,
        kind: "textOnly",
        label: "缺项页待补素材",
        hint: "这页生成时已判定知识库依据不足，正文只留了说明、没有编造内容。补素材（知识库笔记或本地上传）后重新生成这一页即可；也可以先保留，交卷前按缺项清单处理。",
      })
      return
    }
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
    // 有原生图示数据的页：导出前先算一遍几何，出界/重叠直接点名。
    // 只报不拦——几何是确定性、可人工挪的；但用户必须在导出前知道哪页要看。
    const nativeFig = (s.figures ?? []).find((f) => canRenderNativeFigure(f))
    if (nativeFig && !s.image) {
      // ① 规划层的容量上限：架构最多 6 层、每层最多 6 个模块；流程最多 7 步；表最多 6 列 9 行。
      // 超出会被**静默截断**——20 层的架构图只会画 6 层，另外 14 层在页面上凭空消失，
      // 而几何检查（基于截断后的结果）会显示「一切正常」。这是比出界更严重的问题：
      // 用户以为画全了。所以先单独报「内容被截断」，让人知道要拆页或精简。
      const dropped = droppedByPlanner(nativeFig)
      if (dropped.length) {
        out.push({
          page,
          kind: "geometry",
          label: `图示内容被截断 ${dropped.length} 项`,
          hint: `${dropped.join("；")}。一页放不下时请拆页或精简，不要指望导出时自动缩排——被截断的部分不会出现在页面上。`,
        })
      }
      const geo = checkFigureGeometry(planNativeFigure(nativeFig, STRUCTURE_PALETTE, NATIVE_AREA))
      if (!geo.ok) {
        out.push({
          page,
          kind: "geometry",
          label: `图示几何 ${geo.issues.length} 处需看`,
          hint: `${geo.summary}。到该页检查分层的模块盒是否被切掉或互相压住；导出后可再点「渲染质检」看实际效果。`,
        })
      }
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


