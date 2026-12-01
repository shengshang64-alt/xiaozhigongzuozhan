// 售前共享 PPT 库页级索引 · 前端客户端（2026-12-01）
// 只向 sidecar 拉检索结果与缩略图，不把共享库原件读进仓库。
// 场景主键是共享库里的独立文件，不把相近主题并成一个检索桶。

import { describeSidecarUnavailable, sidecarFetch, sidecarUrl } from "@/lib/sidecarBase"

export type LibraryIndexPage = {
  id: string
  fileName: string
  pageNo: number
  title: string
  chapter: string
  chapterLabel: string
  sceneId?: string
  sceneLabel?: string
  sceneKind?: string
  fileKind: string
  role: string
  layoutTag: string
  year: number | null
  flags: string[]
  warnings: string[]
  hasThumb: boolean
}

export type LibraryIndexFacet = { value: string | number; label?: string; fileName?: string; n: number }

export type LibraryIndexQuery = {
  q?: string
  chapter?: string
  scene?: string
  layoutTag?: string
  year?: string
  role?: string
  fileKind?: string
  limit?: number
}

export type LibraryIndexResult =
  | {
      ok: true
      state: string
      builtAt?: string | null
      pageCount: number
      fileCount: number
      returned: number
      facets: Record<string, LibraryIndexFacet[]>
      pages: LibraryIndexPage[]
    }
  | { ok: false; reason: string; state?: string; capabilityMissing: boolean }

export type LibrarySceneMatch = {
  id: string
  status: "matched" | "missing"
  sceneId?: string | null
  sceneLabel?: string | null
  fileName?: string | null
  activeRefPageId?: string | null
  pages: LibraryIndexPage[]
}

export type LibrarySceneMatchResult =
  | { ok: true; results: LibrarySceneMatch[] }
  | { ok: false; reason: string; results: []; capabilityMissing?: boolean }

export async function probeLibraryIndex(): Promise<{ ok: boolean; ready: boolean; hint: string; pageCount: number }> {
  try {
    const res = await sidecarFetch("/health/ppt-library", { method: "GET" }, { timeoutMs: 8000 })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = (await res.json()) as { ok?: boolean; ready?: boolean; reason?: string; pageCount?: number; state?: string }
    if (!data.ok) {
      return { ok: false, ready: false, hint: data.reason || "共享库页级索引尚未就绪", pageCount: 0 }
    }
    return { ok: true, ready: Boolean(data.ready), hint: data.ready ? `已索引 ${data.pageCount ?? 0} 页` : "索引尚未建立", pageCount: data.pageCount ?? 0 }
  } catch (e) {
    return { ok: false, ready: false, hint: describeSidecarUnavailable(e instanceof Error ? e.message : String(e)), pageCount: 0 }
  }
}

export async function searchLibraryIndex(query: LibraryIndexQuery = {}): Promise<LibraryIndexResult> {
  const params = new URLSearchParams()
  if (query.q) params.set("q", query.q)
  if (query.chapter) params.set("chapter", query.chapter)
  if (query.scene) params.set("scene", query.scene)
  if (query.layoutTag) params.set("layoutTag", query.layoutTag)
  if (query.year) params.set("year", query.year)
  if (query.role) params.set("role", query.role)
  if (query.fileKind) params.set("fileKind", query.fileKind)
  if (query.limit) params.set("limit", String(query.limit))
  const qs = params.toString()
  const path = qs ? `/ppt/library-index?${qs}` : "/ppt/library-index"
  try {
    const res = await sidecarFetch(path, { method: "GET" }, { timeoutMs: 20_000 })
    if (!res.ok) return { ok: false, reason: `索引服务返回 HTTP ${res.status}`, capabilityMissing: false }
    const data = (await res.json()) as LibraryIndexResult & { reason?: string }
    if (!data.ok) {
      return { ok: false, reason: data.reason || "索引不可用", state: data.state, capabilityMissing: false }
    }
    return data
  } catch (e) {
    return { ok: false, reason: describeSidecarUnavailable(e instanceof Error ? e.message : String(e)), capabilityMissing: true }
  }
}

export async function matchLibraryScenes(
  pages: Array<{ id: string; title: string; intent?: string; kind?: string }>,
): Promise<LibrarySceneMatchResult> {
  try {
    const res = await sidecarFetch(
      "/ppt/library-match",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pages }),
      },
      { timeoutMs: 20_000 },
    )
    if (!res.ok) return { ok: false, reason: `场景匹配服务返回 HTTP ${res.status}`, results: [] }
    const data = (await res.json()) as { ok?: boolean; reason?: string; results?: LibrarySceneMatch[] }
    if (!data.ok) {
      return { ok: false, reason: data.reason || "共享库索引不可用", results: [], capabilityMissing: false }
    }
    return { ok: true, results: Array.isArray(data.results) ? data.results : [] }
  } catch (e) {
    return {
      ok: false,
      reason: describeSidecarUnavailable(e instanceof Error ? e.message : String(e)),
      results: [],
      capabilityMissing: true,
    }
  }
}

export function libraryThumbUrl(id: string): string {
  return sidecarUrl(`/ppt/library-thumb?id=${encodeURIComponent(id)}`)
}

export async function requestLibraryIndexRebuild(): Promise<{ ok: boolean; started?: boolean; reason?: string }> {
  try {
    const res = await sidecarFetch("/ppt/library-index/rebuild", { method: "POST" }, { timeoutMs: 15_000 })
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` }
    return (await res.json()) as { ok: boolean; started?: boolean; reason?: string }
  } catch (e) {
    return { ok: false, reason: describeSidecarUnavailable(e instanceof Error ? e.message : String(e)) }
  }
}
