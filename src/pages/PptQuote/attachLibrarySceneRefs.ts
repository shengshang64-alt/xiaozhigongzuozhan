// 大纲页按场景文件抽取现成参考页（2026-12-01）
// 先匹配场景文件，再在该文件内选最多 3 页；匹配不到就标「缺现成页」，不编造。
// 只作为生成起点，不把旧页原样拼进新文件。

import { matchLibraryScenes, type LibraryIndexPage, type LibrarySceneMatch } from "@/pages/PptQuote/deckLibraryIndex"
import type { OutlineRefPageZ } from "@/pages/PptQuote/deckSchema"
import type { LibrarySceneInfo, Slide, SlidePlan } from "@/pages/PptQuote/pptQuoteTypes"

export const LIBRARY_REF_LIMIT = 3

export function toOutlineRefPage(page: LibraryIndexPage): OutlineRefPageZ {
  return {
    id: page.id,
    source: "library-index",
    title: page.title,
    sourceFile: page.fileName,
    pageNo: page.pageNo,
    layoutTag: page.layoutTag,
    year: page.year ?? undefined,
  }
}

export function applySceneMatches(
  plan: SlidePlan[],
  results: LibrarySceneMatch[],
  opts?: { overwriteRefs?: boolean },
): SlidePlan[] {
  const byId = new Map(results.map((r) => [r.id, r]))
  return plan.map((page) => {
    const hit = byId.get(page.id)
    if (!hit) {
      return { ...page, libraryScene: { status: "missing" } satisfies LibrarySceneInfo }
    }
    const matched = hit.status === "matched" && (hit.pages?.length ?? 0) > 0
    const libraryScene: LibrarySceneInfo = {
      status: matched ? "matched" : "missing",
      sceneId: hit.sceneId ?? null,
      sceneLabel: hit.sceneLabel ?? null,
      fileName: hit.fileName ?? null,
    }
    if (!matched) {
      return { ...page, libraryScene }
    }
    const keepExisting = Boolean(page.refPages?.length) && !opts?.overwriteRefs
    if (keepExisting) {
      return { ...page, libraryScene }
    }
    const refPages = hit.pages.slice(0, LIBRARY_REF_LIMIT).map(toOutlineRefPage)
    const active =
      hit.activeRefPageId && refPages.some((r) => r.id === hit.activeRefPageId)
        ? hit.activeRefPageId
        : refPages[0]?.id
    return { ...page, libraryScene, refPages, activeRefPageId: active }
  })
}

export function markScenesUnavailable(plan: SlidePlan[]): SlidePlan[] {
  return plan.map((page) => ({
    ...page,
    libraryScene: { status: "unavailable" } satisfies LibrarySceneInfo,
  }))
}

export async function attachLibrarySceneRefs(
  plan: SlidePlan[],
  opts?: { overwriteRefs?: boolean },
): Promise<SlidePlan[]> {
  if (!plan.length) return plan
  const res = await matchLibraryScenes(
    plan.map((p) => ({ id: p.id, title: p.title, intent: p.intent, kind: p.kind })),
  )
  if (!res.ok) return markScenesUnavailable(plan)
  return applySceneMatches(plan, res.results, opts)
}

export function applyPlanProvenanceToSlides(slides: Slide[], plan: SlidePlan[]): Slide[] {
  return slides.map((slide, i) => {
    const hit =
      plan.find((p) => p.id && slide.id && p.id === slide.id) ||
      plan.find((p) => p.title && p.title === slide.title) ||
      plan[i]
    if (!hit) {
      return { ...slide, libraryScene: slide.libraryScene ?? ({ status: "missing" } satisfies LibrarySceneInfo) }
    }
    return {
      ...slide,
      kind: slide.kind ?? hit.kind,
      libraryScene: hit.libraryScene ?? slide.libraryScene ?? ({ status: "missing" } satisfies LibrarySceneInfo),
      ...(hit.refPages?.length
        ? { refPages: hit.refPages, activeRefPageId: hit.activeRefPageId ?? slide.activeRefPageId }
        : slide.refPages?.length
          ? { refPages: slide.refPages, activeRefPageId: slide.activeRefPageId }
          : {}),
    }
  })
}

export function planFromSlides(slides: Slide[]): SlidePlan[] {
  return slides.map((s, i) => ({
    id: s.id || `s${i + 1}`,
    title: s.title,
    intent: "",
    kind: s.kind ?? "bullets",
    ...(s.sourceRefs?.length ? { sourceRefs: s.sourceRefs } : {}),
    ...(s.refPages?.length ? { refPages: s.refPages, activeRefPageId: s.activeRefPageId } : {}),
    ...(s.libraryScene ? { libraryScene: s.libraryScene } : {}),
    ...(s.imageHint ? { imageHint: s.imageHint } : {}),
  }))
}

export function librarySceneTag(scene: LibrarySceneInfo | undefined): { text: string; detail: string } {
  if (!scene) return { text: "缺现成页", detail: "尚未抽取场景模版" }
  if (scene.status === "matched") {
    const name = scene.fileName ? `（${scene.fileName}）` : ""
    return { text: `模版：${scene.sceneLabel || "已匹配"}${name}`, detail: scene.fileName || scene.sceneLabel || "已匹配场景模版" }
  }
  if (scene.status === "unavailable") return { text: "缺现成页", detail: "共享库暂不可用，未抽到现成页" }
  return {
    text: "缺现成页",
    detail: scene.sceneLabel ? `未在「${scene.sceneLabel}」中抽到合适页` : "未抽到现成模版页",
  }
}
