/**
 * 整册 PPT 配图：优先命中本地在用 01_架构图；配不上则标缺，不用网图/插画/氛围图顶上。
 * 纯决策函数，供 usePptQuote.runAutoFigure 与单测共用。
 */
import { matchArchitectureMaterials, MISSING_LOCAL_ARCHITECTURE } from "@/pages/MaterialLibrary/architectureMatch"
import type { MaterialItem } from "@/pages/MaterialLibrary/materialTypes"
import type { Slide } from "./pptQuoteTypes"

export type LocalArchDecision =
  | { action: "skip"; reason: string }
  | { action: "use-local"; materialId: string; name: string; score: number }
  | { action: "mark-missing"; reason: string }

/**
 * 已有真实配图则不动；否则按标题/imageHint 匹配在用架构图；
 * 没有匹配就标缺。调用方不得再走 Pexels/Unsplash/Pixabay 或氛围图；AI 生图由配图管线在本地未命中后另行决定。
 */
export function decideLocalArchitectureAction(
  slide: Pick<Slide, "title" | "bullets" | "image" | "imageHint" | "imageAlt">,
  materials: MaterialItem[] | null | undefined,
): LocalArchDecision {
  if ((slide.image ?? "").trim()) {
    return { action: "skip", reason: "该页已有图片" }
  }
  const pick = matchArchitectureMaterials(
    { title: slide.title ?? "", hint: slide.imageHint ?? "", keywords: slide.bullets?.[0] ?? "" },
    materials,
    1,
  )[0]
  if (pick) {
    return { action: "use-local", materialId: pick.item.id, name: pick.item.name, score: pick.score }
  }
  return { action: "mark-missing", reason: MISSING_LOCAL_ARCHITECTURE }
}

/** 给幻灯片标「缺本地架构图」，不写入任何图片数据 */
export function markSlideMissingArchitecture<T extends Slide>(slide: T): T {
  const pending = [...new Set([...(slide.pendingFields ?? []), MISSING_LOCAL_ARCHITECTURE])]
  return {
    ...slide,
    image: undefined,
    imageAlt: MISSING_LOCAL_ARCHITECTURE,
    pendingFields: pending,
  }
}

export function localArchitectureAlt(name: string): string {
  return `本地架构图 · ${name}`
}

export { MISSING_LOCAL_ARCHITECTURE }
