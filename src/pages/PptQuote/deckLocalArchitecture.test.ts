import { describe, expect, it } from "vitest"
import { decideLocalArchitectureAction, markSlideMissingArchitecture, MISSING_LOCAL_ARCHITECTURE } from "./deckLocalArchitecture"
import type { MaterialItem } from "@/pages/MaterialLibrary/materialTypes"
import type { Slide } from "./pptQuoteTypes"

function material(over: Partial<MaterialItem>): MaterialItem {
  return {
    id: over.id ?? "a1",
    name: over.name ?? "HIS 总体架构图",
    category: over.category ?? "01_架构图",
    tags: over.tags ?? ["HIS", "总体架构"],
    source: over.source ?? "manual",
    sourceUrl: "",
    license: "",
    licenseChecked: true,
    width: 800,
    height: 600,
    bytes: 10,
    sha256: "x",
    orientation: "landscape",
    photographer: "",
    usage: 2,
    note: "",
    created: "2026-01-01",
    ...over,
  }
}

const slide = (over: Partial<Slide> = {}): Slide => ({
  id: "s1",
  title: over.title ?? "HIS 总体架构",
  bullets: over.bullets ?? ["分层架构说明"],
  notes: "",
  ...over,
})

describe("decideLocalArchitectureAction · 整册配图来源", () => {
  const lib = [
    material({}),
    material({ id: "web", name: "医院外景", category: "03_现场照片", source: "pexels", tags: ["外景"] }),
  ]

  it("命中在用 01_架构图", () => {
    const d = decideLocalArchitectureAction(slide(), lib)
    expect(d).toMatchObject({ action: "use-local", materialId: "a1", name: "HIS 总体架构图" })
  })

  it("没有匹配时标缺，而不是建议搜网图", () => {
    const d = decideLocalArchitectureAction(slide({ title: "实施计划", bullets: ["进度安排"], imageHint: "医院外景病房" }), lib)
    expect(d).toEqual({ action: "mark-missing", reason: MISSING_LOCAL_ARCHITECTURE })
  })

  it("已有图片则跳过，不覆盖", () => {
    const d = decideLocalArchitectureAction(slide({ image: "data:image/png;base64,xx" }), lib)
    expect(d.action).toBe("skip")
  })
})

describe("markSlideMissingArchitecture", () => {
  it("只标缺、不写入图片", () => {
    const next = markSlideMissingArchitecture(slide({ imageHint: "架构" }))
    expect(next.image).toBeUndefined()
    expect(next.imageAlt).toBe(MISSING_LOCAL_ARCHITECTURE)
    expect(next.pendingFields).toContain(MISSING_LOCAL_ARCHITECTURE)
  })
})
