// 按修改意见重新生成某一页或选中的几页（2026-12-01）
// 不是无说明地再出一版；模版页默认保留原版式和模版图，除非意见明确要换。

import type { DeckFillMode } from "./deckFillMode"
import type { ImageSource } from "./deckImagePipeline"
import type { LibrarySceneInfo, Slide } from "./pptQuoteTypes"

export type RegenIntent = {
  comment: string
  hasComment: boolean
  wantsLayoutChange: boolean
  wantsImageChange: boolean
}

const LAYOUT_CHANGE_RE = /换版式|改版式|不要这个版式|重新排版|换成纯文字|改成文左|改成图左|改成图右|换一种布局/
const IMAGE_CHANGE_RE = /换图|换配图|重新配图|不要这张图|换一张|另配图|生成新图|去掉这张图|不要用模版图|不要用模板图/

export function parseRegenIntent(comment: string | null | undefined): RegenIntent {
  const text = String(comment ?? "").trim()
  return {
    comment: text,
    hasComment: text.length > 0,
    wantsLayoutChange: LAYOUT_CHANGE_RE.test(text),
    wantsImageChange: IMAGE_CHANGE_RE.test(text),
  }
}

export type RegenPolicy = {
  keepTemplateLayout: boolean
  keepTemplateImage: boolean
  useTemplateFill: boolean
  guidance: string
}

export function decideRegenPolicy(input: {
  fillMode?: DeckFillMode | null
  libraryScene?: LibrarySceneInfo
  imageSource?: ImageSource
  comment?: string | null
}): RegenPolicy {
  const intent = parseRegenIntent(input.comment)
  const isTemplatePage = input.fillMode === "template" && input.libraryScene?.status === "matched"
  const keepTemplateLayout = isTemplatePage && !intent.wantsLayoutChange
  const keepTemplateImage = isTemplatePage && !intent.wantsImageChange && (input.imageSource === "template" || !intent.wantsImageChange)
  const useTemplateFill = keepTemplateLayout
  const bits: string[] = []
  if (intent.hasComment) {
    bits.push(`必须按用户修改意见调整本页标题、要点、讲稿和配图，意见是：${intent.comment}`)
    bits.push("不要无视这些意见另出一版无关内容。")
  } else {
    bits.push("在保持原意和原结构的前提下改进表达，不要无故改题或更换版式。")
  }
  if (keepTemplateLayout) bits.push("本页按模版填写，继续保留原版式和结构。")
  if (keepTemplateImage) bits.push("继续保留模版自带图，不要另配一张，除非版式需要补图。")
  if (intent.wantsLayoutChange) bits.push("用户明确要求更换版式，可以调整布局。")
  if (intent.wantsImageChange) bits.push("用户明确要求换图：先看模版是否仍适用，否则按本地素材再 AI 生图补。")
  return { keepTemplateLayout, keepTemplateImage, useTemplateFill, guidance: bits.join("") }
}

export function buildRegenMessagesPrefix(slide: Pick<Slide, "title" | "bullets" | "notes">, policy: RegenPolicy): string {
  return [
    policy.guidance,
    `【当前标题】${slide.title}`,
    `【当前要点】${(slide.bullets ?? []).join("；") || "（空）"}`,
    `【当前讲稿】${slide.notes || "（空）"}`,
  ].join("\n")
}

export function selectedSlidesForRegen<T extends { id: string }>(slides: T[], selectedIds: string[] | null | undefined): T[] {
  const ids = new Set((selectedIds ?? []).filter(Boolean))
  if (!ids.size) return []
  return slides.filter((s) => ids.has(s.id))
}
