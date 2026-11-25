// R-033 方案事实 grounding 单测（零模型，纯函数）
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import type { Chapter } from "./solutionTypes"
import { FACT_GROUNDING_CATEGORIES, detectUngroundedNumbers, groundingSummary } from "./solFactGrounding"

const ch = (node_id: string, title: string, content: string): Chapter =>
  ({ node_id, title, sections: [], content, gen_status: "done" }) as Chapter

describe("R-033 detectUngroundedNumbers", () => {
  it("数值在 source 中存在→不报", () => {
    const chapters = [ch("c1", "概述", "系统可用性达到99.5%，支持15000人次")]
    const sources = ["招标要求可用性99.5%，日均门诊15000人次以上"]
    expect(detectUngroundedNumbers(chapters, sources)).toHaveLength(0)
  })
  it("数值在 source 中不存在→报 ungrounded", () => {
    const chapters = [ch("c1", "概述", "承诺可用性99.99%")]
    const sources = ["招标要求可用性99.5%"]
    const r = detectUngroundedNumbers(chapters, sources)
    expect(r).toHaveLength(1)
    expect(r[0].value).toContain("99.99")
    expect(r[0].kind).toBe("percentage")
  })
  it("无 source 文本→不报（防误伤）", () => {
    const chapters = [ch("c1", "概述", "投入100台服务器")]
    expect(detectUngroundedNumbers(chapters, [])).toHaveLength(0)
  })
})

describe("FACT_GROUNDING_CATEGORIES 单一真源 + 跨文件哨兵（F66-2 修法即上锁）", () => {
  it("三类待核事实口径稳定：数值 / 厂商名 / 资质，key 唯一、label/desc 非空", () => {
    expect(FACT_GROUNDING_CATEGORIES.map((c) => c.key)).toEqual(["number", "vendor", "qualification"])
    for (const c of FACT_GROUNDING_CATEGORIES) {
      expect(c.label).toBeTruthy()
      expect(c.desc).toBeTruthy()
    }
  })
  it("编辑器右栏与交付检查屏都吃同一份常量，不再各自硬编码三类清单", () => {
    const rail = readFileSync(new URL("../../components/solution-studio/FactGroundingRail.tsx", import.meta.url), "utf-8")
    const screen = readFileSync(new URL("../../components/solution-studio/SolutionDeliveryScreen.tsx", import.meta.url), "utf-8")
    for (const code of [rail, screen]) {
      expect(code).toContain("FACT_GROUNDING_CATEGORIES")
      // 回退成各自硬编码时该内联对象字面量会重现，哨兵拦住文案再次走偏
      expect(code).not.toContain("{ label: \"厂商名\"")
      // 交付检查屏旧的那份走偏措辞（『峰值 / 人数…是否有出处』）不得再出现
      expect(code).not.toContain("峰值 / 人数 / 时长等数字在知识库")
    }
  })
})

describe("R-033 groundingSummary", () => {
  it("全 grounded→ratio=1", () => {
    const chapters = [ch("c1", "A", "99.5% 可用性")]
    const summary = groundingSummary(chapters, ["99.5%"])
    expect(summary.ratio).toBe(1)
    expect(summary.ungrounded).toHaveLength(0)
  })
})
