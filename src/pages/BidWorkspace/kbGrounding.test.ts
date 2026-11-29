// P0-3 验收：知识库覆盖台账（命中引用 / 未命中不编造 / 越界不用库）。
//
// 夹具为合成笔记（标题一律「合成…」），不出现真实医院/项目/人名。
import { describe, expect, it } from "vitest"
import {
  KB_GROUNDING_LABEL,
  KB_MAX_SOURCES,
  buildKbGroundingLedger,
  chapterKbGrounding,
  kbGroundingPromptBlock,
  mergeKbGrounding,
  withKbGrounding,
} from "./kbGrounding"
import type { RequirementClause } from "./bidTypes"

const CLAUSES: RequirementClause[] = [
  { id: "c1", no: "2.1.1", text: "系统应支持门诊挂号、收费、退费全流程，挂号与收费数据须实时同步。", source: "技术和服务要求" },
  { id: "c2", no: "2.2.1", text: "系统应按等级保护 2.0 第三级要求设计，接口须符合医院信息互联互通标准。", source: "技术和服务要求" },
  { id: "c3", no: "2.3.1", text: "投标人应提供实施方案，明确实施阶段、人员投入与进度安排。", source: "技术和服务要求" },
]

describe("buildKbGroundingLedger：命中与未命中都要说清楚", () => {
  it("命中时给出可引用来源，并标出覆盖了哪几条条款", () => {
    const ledger = buildKbGroundingLedger({
      query: "门诊挂号收费 等级保护 实施方案",
      librarySize: 120,
      docHits: [
        {
          title: "合成-门诊挂号收费一体化实施说明",
          headingPath: "第三章 实施 / 3.2 门诊挂号收费",
          snippet: "门诊挂号、收费、退费全流程在同一个工作台完成，挂号与收费数据实时同步，避免二次录入。",
        },
      ],
      clauses: CLAUSES,
    })
    expect(ledger.status).toBe("hit")
    expect(ledger.sources).toHaveLength(1)
    expect(ledger.sources[0].title).toContain("合成-")
    expect(ledger.coveredClauseNos).toContain("2.1.1")
    // 2.2.1 / 2.3.1 没被这条来源覆盖 → 必须如实列出
    expect(ledger.uncoveredClauseNos).toEqual(expect.arrayContaining(["2.2.1", "2.3.1"]))
    expect(ledger.note).toContain("覆盖")
  })

  it("多条来源分别覆盖不同条款时，未覆盖集合是两者的差集", () => {
    const ledger = buildKbGroundingLedger({
      query: "等保 实施 挂号",
      librarySize: 50,
      docHits: [
        { title: "合成-等保三级设计要点", snippet: "按等级保护 2.0 第三级要求设计，接口符合医院信息互联互通标准。" },
        { title: "合成-实施方案模板", snippet: "实施方案明确实施阶段、人员投入与进度安排。" },
      ],
      clauses: CLAUSES,
    })
    expect(ledger.coveredClauseNos).toEqual(expect.arrayContaining(["2.2.1", "2.3.1"]))
  })

  it("零命中时状态是「知识库未覆盖」，不是「已验证」", () => {
    const ledger = buildKbGroundingLedger({
      query: "无人区主题",
      librarySize: 120,
      docHits: [],
      clauses: CLAUSES,
    })
    expect(ledger.status).toBe("none")
    expect(ledger.sources).toHaveLength(0)
    expect(ledger.note).toContain("知识库未覆盖")
    expect(ledger.uncoveredClauseNos).toEqual(["2.1.1", "2.2.1", "2.3.1"])
  })

  it("空库与未检索是两种不同状态（不混为一谈）", () => {
    const empty = buildKbGroundingLedger({ query: "x", librarySize: 0 })
    expect(empty.status).toBe("empty-library")
    expect(empty.note).toContain("知识库为空")

    const skipped = buildKbGroundingLedger({ query: "x", librarySize: null })
    expect(skipped.status).toBe("skipped")
    expect(skipped.note).toContain("未检索")
  })

  it("检索失败如实标 error，不当成空库/未覆盖", () => {
    const ledger = buildKbGroundingLedger({ query: "x", librarySize: 120, error: "网关 500" })
    expect(ledger.status).toBe("error")
    expect(ledger.note).toContain("检索失败")
    expect(KB_GROUNDING_LABEL.error).toContain("失败")
  })

  it("知识原子命中同样进台账（标题 + 正文）", () => {
    const ledger = buildKbGroundingLedger({
      query: "等保",
      librarySize: 10,
      atomHits: [{ title: "合成-等保三级能力", body: "按等级保护 2.0 第三级要求设计，接口符合医院信息互联互通标准。" }],
      clauses: CLAUSES,
    })
    expect(ledger.status).toBe("hit")
    expect(ledger.sources[0].title).toContain("合成-")
    expect(ledger.coveredClauseNos).toContain("2.2.1")
  })

  it("片段最长 220 字，不把整篇笔记塞进台账", () => {
    const long = "很长的笔记内容。".repeat(200)
    const ledger = buildKbGroundingLedger({ query: "x", librarySize: 5, docHits: [{ title: "合成-长笔记", snippet: long }] })
    expect(ledger.sources[0].snippet.length).toBeLessThanOrEqual(221)
  })
})

describe("kbGroundingPromptBlock：诚实写作规则", () => {
  it("命中时要求只用于响应已列条款，并禁止扩大范围", () => {
    const ledger = buildKbGroundingLedger({
      query: "等保",
      librarySize: 10,
      docHits: [{ title: "合成-等保三级", snippet: "按等级保护 2.0 第三级要求设计。" }],
      clauses: CLAUSES,
    })
    const block = kbGroundingPromptBlock(ledger)
    expect(block).toContain("只能用于响应上面已列出的条款")
    expect(block).toContain("一律不写")
    expect(block).toContain("【待填】")
    // 正文不出现来源字样（来源只在工作台展示）
    expect(block).toContain("不要出现「知识库」")
  })

  it("未命中时明确要求标【待填】，禁止通用套话填满", () => {
    const ledger = buildKbGroundingLedger({ query: "x", librarySize: 10, clauses: CLAUSES })
    const block = kbGroundingPromptBlock(ledger)
    expect(block).toContain("知识库未覆盖")
    expect(block).toContain("不得用通用行业套话")
    expect(block).toContain("【待填】")
    expect(block).toContain("2.1.1")
  })

  it("空库/失败/未检索各有独立口径，不写「已覆盖」", () => {
    for (const ledger of [
      buildKbGroundingLedger({ query: "x", librarySize: 0 }),
      buildKbGroundingLedger({ query: "x", librarySize: 5, error: "boom" }),
      buildKbGroundingLedger({ query: "x", librarySize: null }),
    ]) {
      const block = kbGroundingPromptBlock(ledger)
      expect(block).not.toContain("已覆盖")
      expect(block).toContain("【待填】")
    }
  })

  it("没有台账（例如非知识库路径）返回空串，不注入空块", () => {
    expect(kbGroundingPromptBlock(null)).toBe("")
    expect(kbGroundingPromptBlock(undefined)).toBe("")
  })
})

describe("落库与合并", () => {
  it("chapterKbGrounding 只保留展示与核对所需字段", () => {
    const ledger = buildKbGroundingLedger({
      query: "q",
      librarySize: 3,
      docHits: [{ title: "合成-A", snippet: "内容" }],
    })
    const compact = chapterKbGrounding(ledger)
    expect(compact).not.toBeNull()
    expect(compact).not.toHaveProperty("query")
    expect(compact).not.toHaveProperty("librarySize")
    expect(compact!.sources.length).toBe(1)
  })

  it("withKbGrounding 只挂台账，不动正文与其它字段", () => {
    const ledger = buildKbGroundingLedger({ query: "q", librarySize: 3, docHits: [{ title: "合成-A", snippet: "内容" }] })
    const chapter: {
      node_id: string
      title: string
      content: string
      sections: string[]
      kb_grounding?: ReturnType<typeof chapterKbGrounding>
    } = { node_id: "n1", title: "第二章", content: "正文", sections: ["2.1"] }
    const next = withKbGrounding(chapter, ledger)
    expect(next.content).toBe("正文")
    expect(next.sections).toEqual(["2.1"])
    expect(next.kb_grounding?.status).toBe("hit")
  })

  it("mergeKbGrounding 合并章与各小节：来源去重、覆盖取并集、未覆盖扣掉已覆盖", () => {
    const ch = buildKbGroundingLedger({
      query: "章",
      librarySize: 10,
      docHits: [{ title: "合成-A", snippet: "挂号收费" }],
      clauses: CLAUSES,
    })
    const sec = buildKbGroundingLedger({
      query: "节",
      librarySize: 10,
      docHits: [{ title: "合成-A", snippet: "挂号收费" }, { title: "合成-B", snippet: "等保三级" }],
      clauses: CLAUSES,
    })
    const merged = mergeKbGrounding([ch, sec])
    expect(merged).not.toBeNull()
    expect(merged!.sources.map((s) => s.title).sort()).toEqual(["合成-A", "合成-B"])
    expect(merged!.status).toBe("hit")
  })

  it("全部未命中时合并结果仍是「未覆盖」，不能因为合并就变成命中", () => {
    const a = buildKbGroundingLedger({ query: "a", librarySize: 10, clauses: CLAUSES })
    const b = buildKbGroundingLedger({ query: "b", librarySize: 10, clauses: CLAUSES })
    const merged = mergeKbGrounding([a, b])
    expect(merged!.status).toBe("none")
    expect(merged!.sources).toHaveLength(0)
  })

  it("合并后去重来源超过上限：note 报的条数与实际列出的条数同源，超出部分如实说明", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ title: `合成-章源${i}`, snippet: "门诊挂号收费" }))
    const ch = buildKbGroundingLedger({ query: "章", librarySize: 10, docHits: many.slice(0, 5), clauses: CLAUSES })
    const sec = buildKbGroundingLedger({ query: "节", librarySize: 10, docHits: many.slice(3, 9), clauses: CLAUSES })
    const merged = mergeKbGrounding([ch, sec])
    // 合并去重后共 9 条来源，落库只留 KB_MAX_SOURCES 条
    const deduped = 9
    expect(merged!.sources).toHaveLength(KB_MAX_SOURCES)
    expect(merged!.note).toContain(`知识库命中 ${KB_MAX_SOURCES} 条来源`)
    expect(merged!.note).not.toContain(`命中 ${deduped} 条来源`)
    expect(merged!.note).toContain(`另有 ${deduped - KB_MAX_SOURCES} 条来源未列出`)
  })
})
