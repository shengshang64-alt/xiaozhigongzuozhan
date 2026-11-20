import { useMemo } from "react"
import { AlertTriangle, CheckCircle2, Layers, Lightbulb } from "lucide-react"
import type { Slide } from "@/pages/PptQuote/pptQuoteTypes"
import { buildStructureReport, type StructureReport } from "@/pages/PptQuote/deckStructureReport"
import { canRenderNativeFigure } from "@/pages/PptQuote/deckNativeFigures"

// ---------------------------------------------------------------------------
// PPT 结构自检面板（P0-2）
//
// 用户口径：生成后要能看见「有没有架构页、有没有流程/分期页、纯文字比例多少、
// 配不上的图有没有标缺」，不通过时要能就地改页型/补图示，而不是再堆文字。
//
// 数据全部来自既有纯函数（buildStructureReport → deckLint + deckOutlineQuota），
// 这里只做呈现与「这页应该怎么补」的确定性建议：
//   · 声明了 architecture/flow/table 但没有可视化载体 → 「缺图示」+ 建议改用原生形状画出；
//   · 页上只有 bullets 且配额超额 → 「纯文字」+ 建议改成架构/流程/对照；
//   · 标了「缺本地架构图」→ 说明没有配图，但若图示能原生绘制则不算缺。
// 不给「自动生成内容」按钮——补内容要走逐页生成/人工编辑，避免本面板成为第二套生成链路。
// ---------------------------------------------------------------------------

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

/** 页型分布徽标（架构 / 流程 / 对照 / KPI / 纯文字） */
function kindChips(report: StructureReport): { label: string; count: number; tone: string }[] {
  const k = report.kinds
  const chip = (label: string, count: number, tone: string) => ({ label, count, tone })
  return [
    chip("架构", k.architecture ?? 0, "bg-primary/10 text-primary"),
    chip("流程", k.flow ?? 0, "bg-primary/10 text-primary"),
    chip("对照/图表", (k.table ?? 0) + (k.kpi ?? 0) + (k.chart ?? 0), "bg-primary/10 text-primary"),
    chip("纯文字", k.bullets ?? 0, (k.bullets ?? 0) > 0 ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground"),
  ]
}

export function DeckStructurePanel({
  slides,
  onJumpToPage,
}: {
  slides: Slide[]
  onJumpToPage: (index: number) => void
}) {
  const report = useMemo(() => buildStructureReport(slides), [slides])
  const fixes = useMemo(() => buildStructureFixSuggestions(slides), [slides])
  const chips = kindChips(report)
  const pct = Math.round(report.textOnlyRatio * 100)

  if (!slides.length) {
    return (
      <p className="rounded-md border border-dashed border-border bg-background px-3 py-6 text-center text-xs text-muted-foreground">
        还没有页面。生成大纲并逐页生成后，这里给出结构自检（架构页 / 流程页 / 纯文字比例 / 缺图）。
      </p>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
            report.ok ? "bg-primary/10 text-primary" : "bg-warning/15 text-warning"
          }`}
        >
          {report.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
          {report.ok ? "结构自检通过" : "结构自检待改"}
        </span>
        {chips.map((c) => (
          <span key={c.label} className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${c.tone}`}>
            {c.label} {c.count}
          </span>
        ))}
        <span
          className={`ml-auto text-[11px] tabular-nums ${pct > 30 ? "text-warning" : "text-muted-foreground"}`}
          title="纯文字页占内容页比例（任务书要求 ≤30%）"
        >
          纯文字 {pct}%（{report.textOnlyPages}/{report.contentPages || 0} 页）
        </span>
      </div>

      {report.missingQuota.length ? (
        <p className="rounded-md border border-warning/30 bg-warning/5 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-foreground">
          页型配额：{report.missingQuota.join("；")}。改页型请到大纲里给该页标 architecture/flow/table，或在该页补 figures。
        </p>
      ) : null}

      {fixes.length ? (
        <ul className="space-y-1.5">
          {fixes.slice(0, 12).map((f) => (
            <li key={`${f.page}-${f.kind}`} className="rounded-md border border-border/60 bg-background px-2.5 py-1.5">
              <div className="flex items-start gap-1.5">
                <Layers className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="text-[11.5px] text-foreground">
                    第 {f.page} 页 · <span className="font-medium">{f.label}</span>
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{f.hint}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onJumpToPage(f.page - 1)}
                  className="shrink-0 rounded border border-primary/40 px-1.5 py-0.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  去这页
                </button>
              </div>
            </li>
          ))}
          {fixes.length > 12 ? (
            <li className="text-[11px] text-muted-foreground">另有 {fixes.length - 12} 处，先改上面这些。</li>
          ) : null}
        </ul>
      ) : (
        <p className="flex items-start gap-1.5 rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-[11.5px] leading-relaxed text-muted-foreground">
          <Lightbulb className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
          没有空白页、没有声明了结构化页型却没画的页；纯文字比例在配额内。
        </p>
      )}
      <p className="text-[10.5px] leading-relaxed text-muted-foreground">
        架构/流程/对照页在导出时用 PowerPoint 原生形状绘制（可编辑文字、盒子、连线），不是整张截图；配图只取本地「01_架构图」，配不上标缺，不联网、不生图。
      </p>
    </div>
  )
}
