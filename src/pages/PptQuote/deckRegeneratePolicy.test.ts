import { describe, expect, it } from "vitest"
import { decideRegenPolicy, parseRegenIntent, selectedSlidesForRegen } from "./deckRegeneratePolicy"

describe("parseRegenIntent", () => {
  it("识别换版式、换图，其它意见不当成换版", () => {
    expect(parseRegenIntent("把投资数字写清楚，不要空泛").wantsLayoutChange).toBe(false)
    expect(parseRegenIntent("把投资数字写清楚").wantsImageChange).toBe(false)
    expect(parseRegenIntent("请换版式，改成纯文字").wantsLayoutChange).toBe(true)
    expect(parseRegenIntent("这张图不对，请换一张").wantsImageChange).toBe(true)
    expect(parseRegenIntent("  ").hasComment).toBe(false)
  })
})

describe("decideRegenPolicy", () => {
  it("按模版填写的页，默认保留原版式和模版图", () => {
    const p = decideRegenPolicy({
      fillMode: "template",
      libraryScene: { status: "matched", fileName: "04-总体架构.pptx" },
      imageSource: "template",
      comment: "把分层名称改成渠道、平台、数据",
    })
    expect(p.keepTemplateLayout).toBe(true)
    expect(p.keepTemplateImage).toBe(true)
    expect(p.guidance).toContain("把分层名称改成渠道、平台、数据")
    expect(p.guidance).toContain("不要无视这些意见")
  })

  it("用户明确要换图时不再强留模版图", () => {
    const p = decideRegenPolicy({
      fillMode: "template",
      libraryScene: { status: "matched" },
      imageSource: "template",
      comment: "请换一张架构图",
    })
    expect(p.keepTemplateImage).toBe(false)
    expect(p.keepTemplateLayout).toBe(true)
    expect(p.guidance).toContain("明确要求换图")
  })

  it("没有修改意见时也不允许无故换版式", () => {
    const p = decideRegenPolicy({
      fillMode: "template",
      libraryScene: { status: "matched" },
      imageSource: "template",
      comment: "",
    })
    expect(p.keepTemplateLayout).toBe(true)
    expect(p.guidance).toContain("不要无故改题或更换版式")
  })
})

describe("selectedSlidesForRegen", () => {
  it("只收集勾选的页，便于只重生不满意的部分", () => {
    const slides = [{ id: "a" }, { id: "b" }, { id: "c" }]
    expect(selectedSlidesForRegen(slides, ["c", "a"]).map((s) => s.id)).toEqual(["a", "c"])
    expect(selectedSlidesForRegen(slides, [])).toEqual([])
  })
})
