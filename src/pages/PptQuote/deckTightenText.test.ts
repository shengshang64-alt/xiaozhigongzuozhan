import { describe, expect, it } from "vitest"
import {
  applySlideTextPolicy,
  extractPendingItems,
  stripSchemaFieldNames,
  tightenBullets,
} from "./deckTightenText"
import type { Slide } from "./pptQuoteTypes"

function slide(partial: Partial<Slide>): Slide {
  return { id: "s1", title: "总体架构分三层", bullets: ["示意要点"], notes: "", ...partial }
}

describe("stripSchemaFieldNames", () => {
  it("过滤讲稿里的内部字段名", () => {
    expect(stripSchemaFieldNames("本页还缺数据 pendingFields 不要编造")).toBe("本页还缺数据 不要编造")
    expect(stripSchemaFieldNames("见 sourceRefs 与 libraryScene")).toBe("见 与")
  })
})

describe("extractPendingItems / tightenBullets", () => {
  it("把待补充从要点里抽到单独列表，不混在要点中", () => {
    const bullets = ["覆盖全院一体化平台", "待补充：床位数", "互联互通按四级规划"]
    expect(extractPendingItems(bullets)).toEqual(["待补充：床位数"])
    expect(tightenBullets(bullets)).toEqual(["覆盖全院一体化平台", "互联互通按四级规划"])
  })
})

describe("applySlideTextPolicy", () => {
  it("收紧要点、折叠待补充、清掉讲稿字段名", () => {
    const next = applySlideTextPolicy(
      slide({
        bullets: ["这是一条写得很长很长很长很长很长很长的结论句需要裁短", "【待补充：投资估算】"],
        notes: "讲解时请根据 pendingFields 向客户确认数字。",
        pendingFields: [],
      }),
    )
    expect(next.bullets).toHaveLength(1)
    expect(next.bullets[0].length).toBeLessThanOrEqual(29)
    expect(next.pendingFields).toEqual(["待补充：投资估算"])
    expect(next.notes).not.toContain("pendingFields")
  })
})
