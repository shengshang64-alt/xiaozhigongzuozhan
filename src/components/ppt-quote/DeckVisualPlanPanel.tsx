// ---------------------------------------------------------------------------
// PPT 视觉计划面板（2026-10-30 补齐 6；2026-11-19 配图来源收口）
//
// 需求（§六.1）：「用户确认大纲和视觉计划后，才能逐页生成或搜索图片，
//   避免无效调用。」
//
// 这个面板把「每页配什么类型的视觉、为什么这么判断」摊开给用户看：
//   · 全册视觉基调（2026-11-19 后只剩 diagrammatic / mixed 两种）
//   · 每页 visualType + 决策理由（可审计，用户能看出判断对错）
//   · 按类型统计（一眼看出多少页要取本地架构图、多少页自绘）
//
// 2026-11-19 口径变化：配图来源只剩「本地 01_架构图」与「系统自绘」。
// 网图实拍与 AI 插画已停用，面板相应改为提示"配不上会标缺"。
// ---------------------------------------------------------------------------

import { useMemo, useState } from "react"
import { ChevronDown, ChevronRight, Image as ImageIcon, Sparkles } from "lucide-react"
import {
  VISUAL_TYPES,
  VISUAL_TYPE_LABEL,
  VISUAL_TONE_LABEL,
  groupByVisualType,
  type DeckVisualPlan,
  type VisualType,
} from "@/pages/PptQuote/deckVisualPlan"

const TYPE_TONE: Record<VisualType, string> = {
  none: "bg-muted text-muted-foreground",
  companyAsset: "bg-success/15 text-success",
  vectorDiagram: "bg-primary/15 text-primary",
  chart: "bg-primary/15 text-primary",
  localArchitecture: "bg-primary/15 text-primary",
  aiIllustration: "bg-muted text-muted-foreground",
  stockPhoto: "bg-muted text-muted-foreground",
  productScreenshot: "bg-success/15 text-success",
}

export function DeckVisualPlanPanel({
  plan,
  onJumpToPage,
}: {
  plan: DeckVisualPlan | null
  onJumpToPage: (index: number) => void
}) {
  const [expanded, setExpanded] = useState<VisualType | null>(null)
  const grouped = useMemo(() => (plan ? groupByVisualType(plan) : null), [plan])

  if (!plan || !plan.slides.length) {
    return (
      <p className="text-xs text-muted-foreground">生成完成后这里会显示全册配图计划（每页配什么类型的图、为什么）。</p>
    )
  }

  const needAssets = VISUAL_TYPES.filter((vt) => vt === "localArchitecture").reduce(
    (n, vt) => n + plan.stats[vt],
    0,
  )

  return (
    <div className="space-y-2.5">
      {/* 基调与摘要 */}
      <div className="rounded-md bg-muted/50 px-3 py-2">
        <p className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <Sparkles className="h-3.5 w-3.5 text-primary" />
          {VISUAL_TONE_LABEL[plan.tone]}
        </p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{plan.summary}</p>
      </div>

      {/* 按类型统计（可展开看具体页） */}
      <div className="space-y-1">
        {VISUAL_TYPES.filter((vt) => plan.stats[vt] > 0).map((vt) => {
          const open = expanded === vt
          const items = grouped?.[vt] ?? []
          return (
            <div key={vt} className="rounded border border-border/60">
              <button
                type="button"
                onClick={() => setExpanded(open ? null : vt)}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left"
              >
                {open ? (
                  <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                )}
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${TYPE_TONE[vt]}`}>
                  {VISUAL_TYPE_LABEL[vt]}
                </span>
                <span className="text-[11px] text-muted-foreground">{plan.stats[vt]} 页</span>
                {vt === "none" && (
                  <span className="ml-auto text-[10px] text-muted-foreground">内容本身有视觉，不配图</span>
                )}
              </button>
              {open && (
                <ul className="divide-y divide-border/40 border-t border-border/40">
                  {items.map((it) => (
                    <li key={it.page} className="flex items-start gap-2 px-2.5 py-1.5">
                      <button
                        type="button"
                        onClick={() => onJumpToPage(it.page - 1)}
                        className="shrink-0 font-mono text-[11px] text-muted-foreground hover:text-primary"
                        title="跳转到该页"
                      >
                        P{it.page}
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] text-foreground">{it.purpose}</p>
                        <p className="text-[10px] leading-relaxed text-muted-foreground">{it.reason}</p>
                        {it.query && (
                          <p className="mt-0.5 text-[10px] text-primary">
                            检索词：{it.query}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )
        })}
      </div>

      {/* 提示：需要本地架构图的页 */}
      {needAssets > 0 && (
        <p className="flex items-start gap-1.5 rounded-md border border-warning/40 bg-warning/5 px-2.5 py-1.5 text-[10px] leading-relaxed text-warning">
          <ImageIcon className="mt-0.5 h-3 w-3 shrink-0" />
          {needAssets} 页要从素材库「01_架构图」取图。配不上会标「缺本地架构图」，
          不会用网图、AI 插画或环境照片顶替；产品界面/Logo/资质需你上传原始素材。
        </p>
      )}

      {/* 缺素材提示 */}
      {plan.missingSources.length > 0 && (
        <p className="text-[10px] text-muted-foreground">
          第 {plan.missingSources.join("、")} 页缺可用素材，建议补充后重新配图。
        </p>
      )}
    </div>
  )
}
