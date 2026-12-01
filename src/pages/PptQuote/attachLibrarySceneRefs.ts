// 大纲页按场景文件抽取现成参考页（2026-12-01）
// 先匹配场景文件，再在该文件内选最多 3 页；匹配不到就标「缺现成页」，不编造。
// 只作为生成起点，不把旧页原样拼进新文件。

import { matchLibraryScenes, type LibraryIndexPage, type LibrarySceneMatch } from "@/pages/PptQuote/deckLibraryIndex"
import type { OutlineRefPageZ } from "@/pages/PptQuote/deckSchema"
import type { LibrarySceneInfo, SlidePlan } from "@/pages/PptQuote/pptQuoteTypes"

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
