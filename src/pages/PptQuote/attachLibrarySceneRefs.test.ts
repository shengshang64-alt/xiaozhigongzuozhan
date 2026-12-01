// 场景抽取结果落到大纲页（全部假数据，不含真实机构/人物/金额）
import { describe, expect, it } from "vitest"
import { applySceneMatches, applyPlanProvenanceToSlides, librarySceneTag, markScenesUnavailable, toOutlineRefPage } from "./attachLibrarySceneRefs"
import type { SlidePlan } from "@/pages/PptQuote/pptQuoteTypes"
import type { LibrarySceneMatch } from "@/pages/PptQuote/deckLibraryIndex"

function plan(partial: Partial<SlidePlan> & { id: string; title: string }): SlidePlan {
  return {
    kind: "bullets",
    intent: "",
    bullets: ["示意要点"],
    ...partial,
  }
}

const archPage = {
  id: "demo-arch-1",
  fileName: "04-总体架构.pptx",
  pageNo: 1,
  title: "平台分三层承载全部业务",
  chapter: "architecture",
  chapterLabel: "总体架构",
  sceneId: "04-overall-architecture",
  sceneLabel: "总体架构",
  sceneKind: "content",
  fileKind: "content",
  role: "content",
  layoutTag: "architecture",
  year: 2024,
  flags: [],
  warnings: [],
  hasThumb: true,
}

describe("applySceneMatches", () => {
  it("命中场景时挂上该文件内的现成页，并指定当前参考", () => {
    const results: LibrarySceneMatch[] = [
      {
        id: "s1",
        status: "matched",
        sceneId: "04-overall-architecture",
        sceneLabel: "总体架构",
        fileName: "04-总体架构.pptx",
        activeRefPageId: "demo-arch-1",
        pages: [archPage],
      },
    ]
    const next = applySceneMatches([plan({ id: "s1", title: "平台总体架构分三层", kind: "architecture" })], results)
    expect(next[0].libraryScene?.status).toBe("matched")
    expect(next[0].libraryScene?.fileName).toBe("04-总体架构.pptx")
    expect(next[0].refPages).toHaveLength(1)
    expect(next[0].refPages?.[0].source).toBe("library-index")
    expect(next[0].activeRefPageId).toBe("demo-arch-1")
  })

  it("匹配不到时标缺现成页，不编造参考页", () => {
    const results: LibrarySceneMatch[] = [
      { id: "s2", status: "missing", pages: [] },
    ]
    const next = applySceneMatches([plan({ id: "s2", title: "谢谢聆听", kind: "summary" })], results)
    expect(next[0].libraryScene?.status).toBe("missing")
    expect(next[0].refPages).toBeUndefined()
  })

  it("用户已挂参考页时默认保留，只补场景信息", () => {
    const existing = {
      id: "manual-1",
      source: "manual" as const,
      title: "手工指定的示意页",
    }
    const next = applySceneMatches(
      [plan({ id: "s1", title: "平台总体架构分三层", refPages: [existing], activeRefPageId: "manual-1" })],
      [
        {
          id: "s1",
          status: "matched",
          sceneId: "04-overall-architecture",
          sceneLabel: "总体架构",
          fileName: "04-总体架构.pptx",
          activeRefPageId: "demo-arch-1",
          pages: [archPage],
        },
      ],
    )
    expect(next[0].refPages?.[0].id).toBe("manual-1")
    expect(next[0].activeRefPageId).toBe("manual-1")
    expect(next[0].libraryScene?.status).toBe("matched")
  })

  it("sidecar 不可用时标暂不可用，不假装抽到了某页", () => {
    const next = markScenesUnavailable([plan({ id: "s1", title: "平台总体架构分三层" })])
    expect(next[0].libraryScene?.status).toBe("unavailable")
    expect(next[0].refPages).toBeUndefined()
  })

  it("toOutlineRefPage 使用 library-index 来源，不把 excerpt 写进参考页", () => {
    const ref = toOutlineRefPage(archPage)
    expect(ref.source).toBe("library-index")
    expect("excerpt" in ref).toBe(false)
  })
})

describe("applyPlanProvenanceToSlides", () => {
  it("把抽到的模版来源写回生成后的页，sanitize 前就能看见来源或缺现成页", () => {
    const slides: import("@/pages/PptQuote/pptQuoteTypes").Slide[] = [
      { id: "s1", title: "平台总体架构分三层", bullets: ["渠道层"], notes: "讲分层" },
      { id: "s2", title: "谢谢聆听", bullets: ["请提问"], notes: "" },
    ]
    const next = applyPlanProvenanceToSlides(slides, [
      plan({ id: "s1", title: "平台总体架构分三层", kind: "architecture", libraryScene: { status: "matched", fileName: "04-总体架构.pptx" }, refPages: [{ id: "demo-arch-1", source: "library-index", title: "平台分三层承载全部业务", sourceFile: "04-总体架构.pptx", pageNo: 1 }], activeRefPageId: "demo-arch-1" }),
      plan({ id: "s2", title: "谢谢聆听", kind: "summary", libraryScene: { status: "missing" } }),
    ])
    expect(next[0].libraryScene?.status).toBe("matched")
    expect(next[0].refPages?.[0].sourceFile).toBe("04-总体架构.pptx")
    expect(next[0].kind).toBe("architecture")
    expect(librarySceneTag(next[0].libraryScene).text).toContain("04-总体架构.pptx")
    expect(librarySceneTag(next[1].libraryScene).text).toBe("缺现成页")
  })
})

