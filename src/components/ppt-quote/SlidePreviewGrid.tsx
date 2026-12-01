import { useMemo, useState } from "react"
import { Eye, Image as ImageIcon, Network, Pencil } from "lucide-react"
import { SLIDE_ROLE_LABEL, type Slide, type SlideRole } from "@/pages/PptQuote/pptQuoteTypes"
import { librarySceneTag } from "@/pages/PptQuote/attachLibrarySceneRefs"
import { buildFigureSvg, tokenPalette } from "@/components/bid-workspace/bidFigureSvg"

type SlidePreviewGridProps = {
  slides: Slide[]
  deckName: string
  onEdit: (index: number) => void
  onRegenerateSelected?: (ids: string[], comment: string) => void
}

/** 图示缩略：把首个结构化图示渲染为内联 SVG 预览 */
function FigureThumb({ slide }: { slide: Slide }) {
  const markup = useMemo(
    () => (slide.figures?.[0] ? buildFigureSvg(slide.figures[0], tokenPalette()) : ""),
    [slide.figures],
  )
  if (!markup) return null
  return <span className="block [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: markup }} />
}

const LAYOUT_LABEL: Record<string, string> = {
  auto: "自动",
  bullets: "纯文字",
  section: "章节页",
  "image-right": "文左图右",
  "image-left": "图左文右",
  banner: "横幅图",
  chart: "数据图表",
  kpi: "数字亮点",
}

/**
 * P0-2：页型徽标。大纲阶段定的 kind 必须在这张卡片上看得见——
 * 用户要能一眼扫出「这册有几个架构页/流程页、多少纯文字页」，而不是点进去才知道。
 * 只认 kind（不按 layout 猜）；没有 kind 时退回既有视觉载体徽标。
 */
const KIND_BADGE: Record<string, { text: string; tone: string }> = {
  architecture: { text: "分层架构", tone: "border-primary/40 bg-primary/10 text-primary" },
  flow: { text: "流程/分期", tone: "border-primary/40 bg-primary/10 text-primary" },
  table: { text: "对照表", tone: "border-sky-500/40 bg-sky-500/10 text-sky-600" },
  kpi: { text: "指标页", tone: "border-violet-500/40 bg-violet-500/10 text-violet-600" },
  chart: { text: "图表", tone: "border-sky-500/40 bg-sky-500/10 text-sky-600" },
  bullets: { text: "纯文字", tone: "border-border bg-muted text-muted-foreground" },
  section: { text: "章节页", tone: "border-border bg-muted text-muted-foreground" },
  cover: { text: "封面", tone: "border-border bg-muted text-muted-foreground" },
  agenda: { text: "目录", tone: "border-border bg-muted text-muted-foreground" },
  summary: { text: "结尾", tone: "border-border bg-muted text-muted-foreground" },
}

/** 该页有没有可编辑图示载体（原生形状 / 图表 / KPI / 表格都算，位图不算） */
function hasEditableFigure(slide: Slide): boolean {
  return Boolean(slide.figures?.some((f) => f.type !== "image") || slide.chart || slide.kpi?.length)
}

/** 叙事角色徽章配色（与导出色语义一致：痛点赭石/主张蓝/价值绿/计划紫） */
const ROLE_TONE: Record<SlideRole, string> = {
  context: "border-slate-400/40 bg-slate-500/10 text-slate-600",
  problem: "border-amber-500/40 bg-amber-500/10 text-amber-700",
  question: "border-amber-600/40 bg-amber-600/10 text-amber-700",
  answer: "border-primary/40 bg-primary/10 text-primary",
  evidence: "border-teal-500/40 bg-teal-500/10 text-teal-700",
  approach: "border-primary/40 bg-primary/10 text-primary",
  plan: "border-violet-500/40 bg-violet-500/10 text-violet-700",
  value: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
  close: "border-slate-400/40 bg-slate-500/10 text-slate-600",
}

function visualBadge(slide: Slide): { text: string; tone: string } | null {
  if (slide.chart) return { text: `图表 · ${slide.chart.type}`, tone: "border-sky-500/40 bg-sky-500/10 text-sky-600" }
  if (slide.kpi?.length) return { text: `数字亮点 · ${slide.kpi.length}`, tone: "border-violet-500/40 bg-violet-500/10 text-violet-600" }
  if (slide.image) return { text: "已配图", tone: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600" }
  if (slide.figures?.length) return { text: `AI 图示 · ${slide.figures[0].type === "architecture" ? "架构图" : slide.figures[0].type === "flow" ? "流程图" : "界面示意"}`, tone: "border-teal-500/40 bg-teal-500/10 text-teal-600" }
  const layout = slide.layout && slide.layout !== "auto" && slide.layout !== "bullets" ? slide.layout : ""
  if (layout) return { text: LAYOUT_LABEL[layout] ?? layout, tone: "border-amber-500/40 bg-amber-500/10 text-amber-600" }
  return null
}

/**
 * 该页的来源标记（知识库 / 本地架构图 / 用户素材）。没有任何来源时返回 null——不编一条「AI 生成」充数。
 *
 * 为什么在预览卡片上显示：任务书要求「PPT 预览里页型、缺图、知识库/本地图来源要看得出」。
 * 用户扫一遍缩略图就能知道「哪几页有本地依据、哪几页是空的」，不必逐页点开。
 */
function sourceTagOf(slide: Slide): { text: string; tone: string; title: string } | null {
  const refs = slide.sourceRefs ?? []
  const kb = refs.find((r) => (r.chunkId ?? "").startsWith("kb-atom:") || (r.materialName ?? "").startsWith("知识库"))
  if (kb) {
    return {
      text: "知识库",
      tone: "border-primary/40 bg-primary/10 text-primary",
      title: kb.materialName || "知识库命中",
    }
  }
  const local = refs.find((r) => /01_架构图|本地架构图/.test(`${r.materialName ?? ""} ${r.chunkId ?? ""}`))
  if (local) {
    return {
      text: "本地架构图",
      tone: "border-primary/40 bg-primary/10 text-primary",
      title: local.materialName || "本地 01_架构图",
    }
  }
  if (refs.length) {
    return { text: "素材", tone: "border-border bg-muted text-muted-foreground", title: refs[0]?.materialName || "已上传素材" }
  }
  if (slide.libraryScene) {
    const tag = librarySceneTag(slide.libraryScene)
    return {
      text: tag.text,
      tone: slide.libraryScene.status === "matched" ? "border-primary/40 bg-primary/10 text-primary" : "border-amber-500/40 bg-amber-500/10 text-amber-700",
      title: tag.detail,
    }
  }
  return null
}

export function SlidePreviewGrid({ slides, deckName, onEdit, onRegenerateSelected }: SlidePreviewGridProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [regenComment, setRegenComment] = useState("")
  const toggleSelected = (id: string) => {
    setSelectedIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))
  }
  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Eye className="h-4 w-4 text-primary" />
          页面预览
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">
            共 {slides.length} 页
          </span>
        </h3>
        <p className="text-xs text-muted-foreground">预览仅供参考，点击任意页卡片进入编辑，改标题、要点、讲稿</p>
      </header>
      {onRegenerateSelected ? (
        <div className="space-y-2 rounded-lg border border-border bg-card px-3 py-2" data-testid="preview-regen-bar">
          <p className="text-xs text-muted-foreground">
            勾选不满意的页，写下修改意见后再重新生成。按模版填的页默认保留原版式和模版图，除非意见里明确要换。
          </p>
          <textarea
            value={regenComment}
            onChange={(e) => setRegenComment(e.target.value)}
            rows={2}
            placeholder="修改意见，例如：标题再短一点，补一条落地路径，换一张分层架构图"
            className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs"
            aria-label="所选页的修改意见"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="rounded-md border border-primary bg-primary/10 px-2.5 py-1.5 text-xs text-primary disabled:opacity-50"
              disabled={!selectedIds.length || !regenComment.trim()}
              onClick={() => onRegenerateSelected(selectedIds, regenComment)}
            >
              按意见重新生成所选页{selectedIds.length ? `（${selectedIds.length}）` : ""}
            </button>
            <button
              type="button"
              className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs disabled:opacity-50"
              disabled={!slides.length}
              onClick={() => setSelectedIds(slides.map((s) => s.id))}
            >
              全选
            </button>
            <button
              type="button"
              className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs disabled:opacity-50"
              disabled={!selectedIds.length}
              onClick={() => setSelectedIds([])}
            >
              清除选择
            </button>
          </div>
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {slides.map((slide, index) => {
          const badge = visualBadge(slide)
          const sourceTag = sourceTagOf(slide)
          const missingLocal = (slide.pendingFields ?? []).some((f) => f.includes("缺本地架构图")) && !slide.image
          const selected = selectedIds.includes(slide.id)
          return (
          <article
            key={slide.id}
            className={`group relative flex flex-col overflow-hidden rounded-lg border bg-card text-left shadow-md transition-all hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-lg ${selected ? "border-primary" : "border-border"}`}
          >
            {onRegenerateSelected ? (
              <label className="absolute left-2 top-2 z-10 flex items-center gap-1 rounded bg-background/90 px-1.5 py-0.5 text-[11px] text-muted-foreground shadow-sm">
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={() => toggleSelected(slide.id)}
                  aria-label={`选择第 ${index + 1} 页重新生成`}
                />
                重选
              </label>
            ) : null}
          <button
            type="button"
            onClick={() => onEdit(index)}
            className="group flex flex-1 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span className="block border-b border-border bg-muted/50 px-4 py-2.5">
              {/* P18：标题单独占一行、可折到两行；徽标下移一行。
                  原实现把标题与 3-5 个 shrink-0 徽标放在同一行，17 字的正常标题被挤成
                  「4 级靠人工补录，数…」这种半句，且 truncate 没有 title 属性可以悬停看全，
                  扫预览时反而认不出这页讲什么。 */}
              <span className="flex items-start gap-2">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                  {index + 1}
                </span>
                <span
                  className="line-clamp-2 min-w-0 flex-1 text-sm font-semibold text-foreground"
                  title={slide.title || undefined}
                >
                  {slide.title || "（未命名页）"}
                </span>
                <span className="flex shrink-0 items-center gap-1 rounded-full border border-primary/40 bg-background px-2 py-0.5 text-xs text-primary opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                  <Pencil className="h-3 w-3" />
                  点击编辑
                </span>
              </span>
              {slide.role || badge || (slide.kind && KIND_BADGE[slide.kind]) || sourceTag || missingLocal ? (
                <span className="mt-1.5 flex flex-wrap items-center gap-1 pl-7">
                  {/* 2026-10-30 叙事角色徽章：让全册的 SCQA 推进一目了然 */}
                  {slide.role ? (
                    <span
                      className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${ROLE_TONE[slide.role] ?? "border-border bg-muted text-muted-foreground"}`}
                    >
                      {SLIDE_ROLE_LABEL[slide.role]}
                    </span>
                  ) : null}
                  {badge ? (
                    <span className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${badge.tone}`}>{badge.text}</span>
                  ) : null}
                  {/* P0-2：大纲页型徽标（与结构自检同源，用户一眼看出这册的页型分布） */}
                  {slide.kind && KIND_BADGE[slide.kind] ? (
                    <span className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${KIND_BADGE[slide.kind]!.tone}`}>
                      {KIND_BADGE[slide.kind]!.text}
                    </span>
                  ) : null}
                  {/* P0-2：声明结构化页型却没有可编辑图示 → 直接标缺，不靠用户点进去才发现 */}
                  {slide.kind && ["architecture", "flow", "table"].includes(slide.kind) && !hasEditableFigure(slide) ? (
                    <span className="rounded-full border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-[10px] font-medium text-warning">
                      缺图示
                    </span>
                  ) : null}
                  {/* 来源与缺图：任务书要求「页型、缺图、知识库/本地图来源要看得出」。
                      来源分三类显示——知识库、本地架构图、用户素材；没有来源就不显示（不编）。 */}
                  {sourceTag ? (
                    <span
                      className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${sourceTag.tone}`}
                      title={sourceTag.title}
                    >
                      {sourceTag.text}
                    </span>
                  ) : null}
                  {missingLocal ? (
                    <span
                      className="rounded-full border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-[10px] font-medium text-warning"
                      title="素材库「01_架构图」里没有匹配图；可补本地图或改用原生形状绘制"
                    >
                      缺本地架构图
                    </span>
                  ) : null}
                </span>
              ) : null}
            </span>
            {slide.image ? (
              <span className="block px-4 pt-3">
                <span className="relative flex h-20 items-center justify-center overflow-hidden rounded-md border border-border bg-muted">
                  <img src={slide.image} alt={slide.imageAlt || "配图"} loading="lazy" className="h-full w-full object-cover" />
                  <ImageIcon className="absolute bottom-1 right-1 h-3 w-3 rounded bg-background/70 p-0.5 text-primary" />
                </span>
              </span>
            ) : slide.figures?.length ? (
              <span className="block px-4 pt-3">
                <span className="relative flex h-24 items-center justify-center overflow-hidden rounded-md border border-border bg-background p-1">
                  <FigureThumb slide={slide} />
                  <Network className="absolute bottom-1 right-1 h-3 w-3 rounded bg-background/70 p-0.5 text-teal-600" />
                </span>
              </span>
            ) : null}
            <span className="block flex-1 space-y-1.5 px-4 py-3">
              {(slide.bullets.length ? slide.bullets : ["—"]).slice(0, 5).map((bullet, bi) => (
                <span key={bi} className="flex gap-2 text-xs leading-relaxed text-muted-foreground">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary" />
                  <span className="line-clamp-2">{bullet}</span>
                </span>
              ))}
              {slide.bullets.length > 5 && (
                <span className="block text-xs text-muted-foreground/70">…等 {slide.bullets.length} 条要点</span>
              )}
            </span>
            {slide.notes && (
              <span className="block border-t border-dashed border-border px-4 py-2">
                <span className="line-clamp-1 text-xs text-muted-foreground">讲稿：{slide.notes}</span>
              </span>
            )}
            <span className="block bg-muted/30 px-4 py-1.5 text-right text-xs text-muted-foreground">
              {deckName} · {index + 1} / {slides.length}
            </span>
          </button>
          </article>
          )
        })}
      </div>
    </section>
  )
}
