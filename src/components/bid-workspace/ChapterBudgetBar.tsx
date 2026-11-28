import { Loader2 } from "lucide-react"
import type { Chapter } from "@/pages/SolutionStudio/solutionTypes"
import { DEFAULT_CHARS_PER_PAGE, estimatePagesFromChars } from "@/pages/BidWorkspace/bidTypes"
import { editorStripClass } from "./editorStrip"

// ---------------------------------------------------------------------------
// 改造 1：章节篇幅进度条——「本章 X 字 / 预算 Y 字 · 约 Z 页」+ 自动补足进行中徽标
// ---------------------------------------------------------------------------

type ChapterBudgetBarProps = {
  activeChapter: Chapter | null
  charCount: number
  budget: number
  supplementState: { nodeId: string; round: number } | null
  /** 每页字数（与正文页头同一口径，来自 formatCharsPerPage；不传用默认 950） */
  charsPerPage?: number
}

export function ChapterBudgetBar({ activeChapter, charCount, budget, supplementState, charsPerPage = DEFAULT_CHARS_PER_PAGE }: ChapterBudgetBarProps) {
  if (!activeChapter || budget <= 0) return null
  // 页数换算与页头「正文实际 ≈N 页」同源（estimatePagesFromChars）：此前这里写死 500 字/页，
  // 同一屏会出现「本章约 21 页 / 全文约 11 页」两套口径。
  const pages = estimatePagesFromChars(charCount, charsPerPage)
  const pct = Math.min(100, Math.round((charCount / budget) * 100))
  const reached = charCount >= budget * 0.9
  const supplementing = supplementState?.nodeId === activeChapter.node_id
  // 与「疑似越界」「知识库依据」两条统一外观：6px 圆角、无阴影、8px 内边距、12px 文字。
  // 数字仍用 13px 加粗保持可读（规范正文档），但不再用 14px 把这一条顶成卡片标题。
  return (
    <div className={editorStripClass("neutral")}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-2 pb-1.5 pt-2">
        <p className="flex flex-wrap items-center gap-x-1 text-xs leading-relaxed text-muted-foreground">
          <span>
            本章 <span className="text-[13px] font-semibold tabular-nums text-foreground">{charCount}</span> 字 / 预算{" "}
            <span className="text-[13px] font-semibold tabular-nums text-foreground">{budget}</span> 字 · 约{" "}
            <span className="text-[13px] font-semibold tabular-nums text-foreground">{pages}</span> 页
          </span>
          {!reached && !supplementing && (
            <span className="text-muted-foreground">未达预算 90% 时生成后自动续写补足（最多 6 轮）</span>
          )}
        </p>
        {supplementing ? (
          <span className="flex shrink-0 items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
            <Loader2 className="h-3 w-3 animate-spin" />
            补足中 第 {supplementState?.round} 轮
          </span>
        ) : reached ? (
          <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">篇幅达标</span>
        ) : null}
      </div>
      {/* 进度条与上面一行留 8px、下方留 8px 内边距：贴着卡片底边会被圆角裁掉一截，看起来像没收口 */}
      <div className="mx-2 mb-2 h-1 overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full transition-all duration-500 ${reached ? "bg-primary" : "bg-primary/60"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}
