import { describe, expect, it } from "vitest"
import { activeTemplateRef, applyTemplateImagesToSlides } from "./deckLibraryFill"
import type { Slide } from "./pptQuoteTypes"

function slide(partial: Partial<Slide>): Slide {
  return {
    id: "s1",
    title: "平台总体架构分三层",
    bullets: ["渠道层", "平台层", "数据层"],
    notes: "讲分层关系",
    ...partial,
  }
}

describe("activeTemplateRef", () => {
  it("从当前参考页取出文件名和页码", () => {
    const ref = activeTemplateRef(
      slide({
        libraryScene: { status: "matched", fileName: "04-总体架构.pptx" },
        refPages: [{ id: "p1", source: "library-index", title: "分层", sourceFile: "04-总体架构.pptx", pageNo: 3 }],
        activeRefPageId: "p1",
      }),
    )
    expect(ref).toEqual({ fileName: "04-总体架构.pptx", pageNo: 3 })
  })
})

describe("applyTemplateImagesToSlides", () => {
  it("按模版且命中时用模版自带图，不调用失败也不编造", async () => {
    const slides = [
      slide({
        fillMode: "template",
        libraryScene: { status: "matched", fileName: "04-总体架构.pptx" },
        refPages: [{ id: "p1", source: "library-index", title: "分层", sourceFile: "04-总体架构.pptx", pageNo: 3 }],
        activeRefPageId: "p1",
      }),
      slide({ id: "s2", title: "谢谢聆听", libraryScene: { status: "missing" }, fillMode: "template" }),
    ]
    const calls: string[] = []
    const next = await applyTemplateImagesToSlides(slides, "template", async (req) => {
      calls.push(`${req.fileName}#${req.pageNo}`)
      return { ok: true, hasPictures: true, imageDataUrl: "data:image/png;base64,Zg==" }
    })
    expect(calls).toEqual(["04-总体架构.pptx#3"])
    expect(next[0].imageSource).toBe("template")
    expect(next[0].image).toContain("data:image/png")
    expect(next[1].image).toBeUndefined()
  })

  it("选择另行生成时即使命中模版也不套图", async () => {
    let called = 0
    const next = await applyTemplateImagesToSlides(
      [
        slide({
          libraryScene: { status: "matched", fileName: "04-总体架构.pptx" },
          refPages: [{ id: "p1", source: "library-index", title: "分层", sourceFile: "04-总体架构.pptx", pageNo: 1 }],
          activeRefPageId: "p1",
        }),
      ],
      "free",
      async () => {
        called += 1
        return { ok: true, hasPictures: true, imageDataUrl: "data:image/png;base64,Zg==" }
      },
    )
    expect(called).toBe(0)
    expect(next[0].image).toBeUndefined()
    expect(next[0].fillMode).toBe("free")
  })
})
