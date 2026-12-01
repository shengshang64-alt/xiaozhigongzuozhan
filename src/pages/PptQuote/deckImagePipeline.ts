// 配图顺序：模版自带图 → 本地 01_架构图 → 找不到再 AI 生图（2026-12-01）
// 仍禁止用网图/氛围图顶上；产品界面、资质、Logo 不走生图。

import { canUseAiFor } from "./aiImageProvider"
import { decideLocalArchitectureAction, MISSING_LOCAL_ARCHITECTURE } from "./deckLocalArchitecture"
import type { MaterialItem } from "@/pages/MaterialLibrary/materialTypes"
import type { Slide, SlideLayout } from "./pptQuoteTypes"

export type ImageSource = "template" | "local" | "ai" | "none"

export type ImagePipelineDecision =
  | { action: "keep-template"; reason: string }
  | { action: "keep-existing"; reason: string }
  | { action: "use-local"; materialId: string; name: string; score: number }
  | { action: "generate-ai"; prompt: string; reason: string }
  | { action: "downgrade-layout"; reason: string }
  | { action: "mark-missing"; reason: string }

const IMAGE_LAYOUTS: SlideLayout[] = ["image-right", "image-left", "banner"]

export function hasBitmap(slide: Pick<Slide, "image">): boolean {
  return Boolean((slide.image ?? "").trim())
}

export function needsBitmapLayout(layout: Slide["layout"] | undefined): boolean {
  return Boolean(layout && IMAGE_LAYOUTS.includes(layout))
}

export function imagePromptFor(slide: Pick<Slide, "title" | "imageHint" | "kind">): string {
  const hint = (slide.imageHint ?? "").trim()
  const title = (slide.title ?? "").trim()
  if (slide.kind === "architecture") return hint || `${title} 分层架构示意图，干净专业，不要文字`
  if (slide.kind === "flow") return hint || `${title} 分期流程图示，干净专业，不要文字`
  return hint || `${title} 专业示意图，干净简约，不要文字`
}

/**
 * 决定这一页该怎么配图。
 * allowAi 默认 true（用户 2026-12-01 更正：找不到素材再走 AI 生图）。
 * 已有模版图且 keepTemplateImage 时直接保留。
 */
export function decideSlideImageAction(
  slide: Pick<Slide, "title" | "bullets" | "image" | "imageHint" | "imageAlt" | "layout" | "kind" | "figures" | "chart" | "kpi"> & {
    imageSource?: ImageSource
  },
  materials: MaterialItem[] | null | undefined,
  opts?: { allowAi?: boolean; keepTemplateImage?: boolean },
): ImagePipelineDecision {
  const allowAi = opts?.allowAi !== false
  const keepTemplate = opts?.keepTemplateImage !== false
  if (keepTemplate && hasBitmap(slide) && slide.imageSource === "template") {
    return { action: "keep-template", reason: "保留模版自带图" }
  }
  if (hasBitmap(slide)) {
    return { action: "keep-existing", reason: "该页已有图片" }
  }
  // 自绘架构/流程/表格/图表已有视觉，不必再贴位图
  if (slide.figures?.length || slide.chart || (slide.kpi?.length ?? 0) > 0) {
    if (needsBitmapLayout(slide.layout)) {
      return { action: "downgrade-layout", reason: "该页已有自绘图示，取消空的位图版式" }
    }
    return { action: "mark-missing", reason: "该页以自绘图示呈现，不需要位图" }
  }
  const local = decideLocalArchitectureAction(slide, materials)
  if (local.action === "use-local") {
    return { action: "use-local", materialId: local.materialId, name: local.name, score: local.score }
  }
  if (allowAi) {
    const guard = canUseAiFor({ query: slide.imageHint, title: slide.title })
    if (guard.ok) {
      return { action: "generate-ai", prompt: imagePromptFor(slide), reason: "模版与本地素材都未命中，回退 AI 生图" }
    }
  }
  if (needsBitmapLayout(slide.layout)) {
    return { action: "downgrade-layout", reason: "文左图右等版式没有位图，降回纯文字，避免看起来像生图失败" }
  }
  return { action: "mark-missing", reason: MISSING_LOCAL_ARCHITECTURE }
}

export function downgradeImagelessLayout<T extends Slide>(slide: T): T {
  if (hasBitmap(slide) || slide.figures?.length || slide.chart || slide.kpi?.length) return slide
  if (!needsBitmapLayout(slide.layout)) return slide
  const pending = [...new Set([...(slide.pendingFields ?? []), "缺配图：已改为纯文字版式"])]
  return {
    ...slide,
    layout: "bullets",
    pendingFields: pending,
  }
}

export function markSlideImageSource<T extends Slide>(slide: T, source: ImageSource, extra?: Partial<Slide>): T {
  const pending = (slide.pendingFields ?? []).filter((f) => !f.includes(MISSING_LOCAL_ARCHITECTURE) && !f.includes("缺配图"))
  return {
    ...slide,
    ...extra,
    imageSource: source,
    ...(pending.length ? { pendingFields: pending } : { pendingFields: undefined }),
  }
}

export function markSlideAiImageFailed<T extends Slide>(slide: T, reason: string): T {
  const pending = [...new Set([...(slide.pendingFields ?? []), `AI 生图未完成：${reason}`.slice(0, 80)])]
  return downgradeImagelessLayout({
    ...slide,
    imageSource: "none",
    pendingFields: pending,
  })
}
