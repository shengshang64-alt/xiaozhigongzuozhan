// 按场景模版页填字：调用 sidecar 抽页并取出模版自带图（2026-12-01）

import { sidecarFetch, describeSidecarUnavailable } from "@/lib/sidecarBase"
import { shouldFillTemplatePage, type DeckFillMode } from "./deckFillMode"
import { markSlideImageSource } from "./deckImagePipeline"
import type { Slide } from "./pptQuoteTypes"

export type LibraryFillRequest = {
  fileName: string
  pageNo: number
  title: string
  bullets: string[]
  notes?: string
}

export type LibraryFillResult =
  | { ok: true; hasPictures: boolean; imageDataUrl?: string }
  | { ok: false; reason: string }

export async function fillLibraryTemplatePage(req: LibraryFillRequest): Promise<LibraryFillResult> {
  try {
    const res = await sidecarFetch(
      "/ppt/library-fill-page",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      },
      { timeoutMs: 60_000 },
    )
    if (!res.ok) return { ok: false, reason: `填模版返回 HTTP ${res.status}` }
    const data = (await res.json()) as LibraryFillResult & { imageB64?: string }
    if (!data.ok) return { ok: false, reason: data.reason || "未能按模版填页" }
    const imageDataUrl =
      data.imageDataUrl || (data.imageB64 ? `data:image/png;base64,${data.imageB64}` : undefined)
    return { ok: true, hasPictures: Boolean(data.hasPictures), ...(imageDataUrl ? { imageDataUrl } : {}) }
  } catch (e) {
    return { ok: false, reason: describeSidecarUnavailable(e instanceof Error ? e.message : String(e)) }
  }
}

export function activeTemplateRef(slide: Pick<Slide, "refPages" | "activeRefPageId" | "libraryScene">): { fileName: string; pageNo: number } | null {
  const fileName = slide.libraryScene?.fileName
  const ref = (slide.refPages ?? []).find((p) => p.id === slide.activeRefPageId) ?? slide.refPages?.[0]
  const name = (ref?.sourceFile || fileName || "").trim()
  const pageNo = Number(ref?.pageNo) || 0
  if (!name || pageNo < 1) return null
  return { fileName: name, pageNo }
}

export async function applyTemplateImagesToSlides(
  slides: Slide[],
  fillMode: DeckFillMode,
  fill: (req: LibraryFillRequest) => Promise<LibraryFillResult> = fillLibraryTemplatePage,
): Promise<Slide[]> {
  const out = [...slides]
  for (let i = 0; i < out.length; i += 1) {
    const slide = { ...out[i], fillMode: out[i].fillMode ?? fillMode }
    if (!shouldFillTemplatePage(slide.fillMode, slide.libraryScene?.status)) {
      out[i] = slide
      continue
    }
    if ((slide.image ?? "").trim() && slide.imageSource === "template") {
      out[i] = slide
      continue
    }
    const ref = activeTemplateRef(slide)
    if (!ref) {
      out[i] = slide
      continue
    }
    const got = await fill({
      fileName: ref.fileName,
      pageNo: ref.pageNo,
      title: slide.title,
      bullets: slide.bullets ?? [],
      notes: slide.notes,
    })
    if (got.ok && got.imageDataUrl) {
      out[i] = markSlideImageSource(slide, "template", {
        image: got.imageDataUrl,
        imageAlt: `模版图 · ${ref.fileName}`,
      })
    } else {
      out[i] = slide
    }
  }
  return out
}
