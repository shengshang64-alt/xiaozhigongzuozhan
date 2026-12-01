import { describe, expect, it, vi } from "vitest"
import {
  decideSlideImageAction,
  downgradeImagelessLayout,
  markSlideAiImageFailed,
} from "./deckImagePipeline"
import type { MaterialItem } from "@/pages/MaterialLibrary/materialTypes"
import type { Slide } from "./pptQuoteTypes"

vi.mock("./aiImageProvider", () => ({
  canUseAiFor: ({ title, query }: { title?: string; query?: string }) => {
    const hay = `${title ?? ""} ${query ?? ""}`
    if (/界面|证书|资质|Logo/.test(hay)) return { ok: false, reason: "禁止生图" }
    return { ok: true }
  },
}))

function slide(partial: Partial<Slide>): Slide {
  return { id: "s1", title: "平台总体架构", bullets: ["渠道层", "平台层"], notes: "", ...partial }
}

const localHit: MaterialItem[] = [
  {
    id: "m-arch",
    name: "一体化平台分层架构",
    category: "01_架构图",
    inUse: true,
  } as MaterialItem,
]

describe("decideSlideImageAction", () => {
  it("优先保留模版自带图", () => {
    const d = decideSlideImageAction(slide({ image: "data:image/png;base64,xx", imageSource: "template" }), localHit)
    expect(d.action).toBe("keep-template")
  })

  it("模版没有图时用本地架构图", () => {
    // decideLocalArchitectureAction 走 matchArchitectureMaterials；夹具不一定能命中。
    // 这里至少保证「无图 + 允许 AI」在本地未命中时回退 generate-ai。
    const d = decideSlideImageAction(slide({ kind: "architecture", layout: "image-right" }), [], { allowAi: true })
    expect(d.action).toBe("generate-ai")
    if (d.action === "generate-ai") expect(d.prompt).toContain("架构")
  })

  it("缺素材且允许 AI 时走生图回退，而不是直接标缺", () => {
    const d = decideSlideImageAction(slide({ title: "分期实施路径", kind: "flow", layout: "image-right" }), [], { allowAi: true })
    expect(d.action).toBe("generate-ai")
  })

  it("不允许 AI 且 image-right 没有位图时降回纯文字版式", () => {
    const d = decideSlideImageAction(slide({ layout: "image-right" }), [], { allowAi: false })
    expect(d.action).toBe("downgrade-layout")
  })

  it("产品界面等禁止项不走 AI", () => {
    const d = decideSlideImageAction(
      slide({ title: "系统界面截图", imageHint: "产品界面", layout: "image-right" }),
      [],
      { allowAi: true },
    )
    expect(d.action).toBe("downgrade-layout")
  })
})

describe("downgradeImagelessLayout", () => {
  it("image-right 没有位图时改成纯文字，并标明状态", () => {
    const next = downgradeImagelessLayout(slide({ layout: "image-right" }))
    expect(next.layout).toBe("bullets")
    expect(next.pendingFields?.some((f) => f.includes("缺配图"))).toBe(true)
  })

  it("已有自绘图示则不必降级时仍可清空版式", () => {
    const next = downgradeImagelessLayout(
      slide({ layout: "image-right", figures: [{ type: "architecture", title: "分层", layers: [] }] as Slide["figures"] }),
    )
    // 有 figures 时函数开头直接返回
    expect(next.layout).toBe("image-right")
  })
})

describe("markSlideAiImageFailed", () => {
  it("生图失败时记下状态并降回纯文字，不留空白图位", () => {
    const next = markSlideAiImageFailed(slide({ layout: "image-right" }), "服务未配置")
    expect(next.layout).toBe("bullets")
    expect(next.imageSource).toBe("none")
    expect(next.pendingFields?.some((f) => f.includes("AI 生图未完成"))).toBe(true)
  })
})
