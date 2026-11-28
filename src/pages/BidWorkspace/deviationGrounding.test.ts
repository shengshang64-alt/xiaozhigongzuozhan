/**
 * R301：「摘录正文原文」偏离表新默认口径的行为网。
 *
 * 钉住四件事：
 *  ① 响应内容必须来自**投标正文**，绝不能是招标要求原文（旧 verbatim 的核心缺陷）；
 *  ② 正文没写到的条款判「部分响应 + 待核对」，响应内容留空，不编造承诺；
 *  ③ 跨章也能匹配到（条款散落多章是常态）；
 *  ④ bigram 打分对同义改写敏感、对无关句不误命中。
 */
import { describe, expect, it } from "vitest"
import {
  bigramScore,
  buildGroundedDeviationRows,
  buildVerbatimDeviationRows,
  DEVIATION_GROUND_MIN_SCORE,
  normalizeDeviationGenMode,
} from "./deviationClauseTree"
import type { RequirementClause } from "./bidTypes"

const clause = (no: string, text: string): RequirementClause => ({
  id: `c${no}`,
  text,
  source: "2 项目维保范围",
  no,
})

const CLAUSES: RequirementClause[] = [
  clause("2.1.1", "2 项目维保范围\n2.1 软件功能完善性维护\n2.1.1 采购人在用 HIS 系统相关软件功能维护。"),
  clause("2.1.2", "2 项目维保范围\n2.1 软件功能完善性维护\n2.1.2 保证 HIS 系统及其相关接口的正常运行；配合集成平台接口维护。"),
  clause("3.1.1", "3 服务 要求\n3.1 维护要求\n3.1.1 定期巡检与收集：每月至少一次需求分析反馈并出具需求处理清单。"),
]

const BID_SENTENCES = [
  {
    text: "采购人在用HIS系统相关软件功能维护由我方运维团队按季度巡检、按需修复，覆盖门急诊与住院主流程。",
    chapter: "软件功能完善性维护服务方案",
    chapterId: "n1",
  },
  {
    text: "保证HIS系统及其相关接口的正常运行，配合集成平台接口维护，以实现互联互通业务交互。",
    chapter: "软件适应性维护服务方案",
    chapterId: "n2",
  },
  // 与第三条无关的句子，用来验证不误命中
  { text: "本项目报价包含全部人工与差旅费用，不另行收费。", chapter: "报价说明", chapterId: "n3" },
]

describe("bigramScore", () => {
  it("同义改写的句子仍能识别为相关", () => {
    const s = bigramScore("采购人在用 HIS 系统相关软件功能维护。", "采购人在用HIS系统相关软件功能维护由我方承担。")
    expect(s).toBeGreaterThan(DEVIATION_GROUND_MIN_SCORE)
  })

  it("无关句子得分低于阈值", () => {
    const s = bigramScore("定期巡检并出具需求处理清单。", "本项目报价包含全部人工与差旅费用。")
    expect(s).toBeLessThan(DEVIATION_GROUND_MIN_SCORE)
  })

  it("过短文本不产生匹配（避免碎片假命中）", () => {
    expect(bigramScore("维护。", "采购人在用HIS系统相关软件功能维护。")).toBe(0)
  })
})

describe("buildGroundedDeviationRows：响应内容必须来自投标正文", () => {
  const { rows } = buildGroundedDeviationRows(CLAUSES, BID_SENTENCES, { preamble: "" })

  it("每行一条，顺序与条款一致", () => {
    expect(rows.map((r) => r.clause_id)).toEqual(["c2.1.1", "c2.1.2", "c3.1.1"])
  })

  it("响应内容取自正文，不是招标要求原文", () => {
    const r = rows[0]
    expect(r.response_text).toContain("由我方运维团队")
    // 关键：响应内容 ≠ 招标要求原文（旧口径的原罪）
    expect(r.response_text).not.toBe(r.clause_text)
    expect(r.response_text).not.toContain("2 项目维保范围")
  })

  it("命中行记录响应所在章节，供面板跳转", () => {
    expect(rows[0].response_node).toBe("软件功能完善性维护服务方案")
    expect(rows[0].bid_ref).toBe("n1")
  })

  it("正文没写到的条款判部分响应 + 待核对，且响应内容为空（不抄招标、不编造）", () => {
    const r = rows[2]
    expect(r.response_level).toBe("partial")
    expect(r.needs_review).toBe(true)
    expect(r.response_text).toBe("")
    expect(r.response_text).not.toContain("定期巡检与收集")
  })

  it("全表没有任何一行的响应内容等于招标要求原文", () => {
    for (const r of rows) {
      expect(r.response_text ?? "").not.toBe(r.clause_text)
    }
  })

  it("给出可核对的统计（发现/部分/缺失）", () => {
    const { stats } = buildGroundedDeviationRows(CLAUSES, BID_SENTENCES)
    expect(stats.missing).toBe(1)
    expect(stats.matched + stats.partial).toBe(2)
  })
})

/**
 * 目视评审 P1（2026-11-28）：合成项目实测到两行响应逐字雷同 + 行内序号乱序。
 * 这里用同一形态的最小语料钉住两条新口径，防止回退。
 */
describe("P1：共享总述句不得被同组多条条款重复摘用，摘句按正文顺序拼接", () => {
  const P1_CLAUSES: RequirementClause[] = [
    clause("3.1.1", "3.1.1 临床信息系统 3.1.1 电子病历编辑结构化模板与自由文本混合录入。"),
    clause("3.1.2", "3.1.2 临床信息系统 3.1.2 医嘱闭环支持口头医嘱补录与双人核对。"),
  ]
  // 正文顺序：总述句在前，两条各自细则在后——与合成项目里 L39/L45/L46 的形态一致
  const P1_SENTENCES = [
    {
      text: "临床信息系统对应第三章 3.1.1、3.1.2 两条，电子病历编辑结构化模板与自由文本混合录入，医嘱闭环支持口头医嘱补录与双人核对。",
      chapter: "其他技术响应条款",
      chapterId: "n1",
    },
    {
      text: "电子病历编辑结构化模板与自由文本混合录入在同一编辑界面内完成。",
      chapter: "其他技术响应条款",
      chapterId: "n1",
    },
    {
      text: "医嘱闭环支持口头医嘱补录与双人核对在同一闭环流程内串联。",
      chapter: "其他技术响应条款",
      chapterId: "n1",
    },
  ]

  const { rows } = buildGroundedDeviationRows(P1_CLAUSES, P1_SENTENCES, { preamble: "" })

  it("同组两条响应不得共享同一句正文（不出现逐字雷同）", () => {
    const a = (rows[0].response_text ?? "").split("\n").filter(Boolean)
    const b = (rows[1].response_text ?? "").split("\n").filter(Boolean)
    const shared = a.filter((line) => b.includes(line))
    expect(shared).toEqual([])
  })

  it("每条只摘自己的细则句，总述句不进任何一行的响应", () => {
    expect(rows[0].response_text).toContain("结构化模板与自由文本混合录入在同一编辑界面内完成")
    expect(rows[1].response_text).toContain("口头医嘱补录与双人核对在同一闭环流程内串联")
    for (const r of rows) expect(r.response_text).not.toContain("对应第三章 3.1.1、3.1.2 两条")
  })

  it("多句响应按正文出现顺序拼接，不是按得分排序", () => {
    // 先出现的「（1）」类细则必须排在后出现的句子之前
    const ORDER_CLAUSES: RequirementClause[] = [
      clause("3.3.1", "3.3.1 数据治理 数据治理要求数据治理口径统一。"),
    ]
    const ORDER_SENTENCES = [
      { text: "数据治理口径统一由数据治理小组统一维护。", chapter: "c", chapterId: "n1" },
      { text: "数据治理要求数据治理口径统一，口径变更留痕。", chapter: "c", chapterId: "n2" },
    ]
    const out = buildGroundedDeviationRows(ORDER_CLAUSES, ORDER_SENTENCES, { preamble: "" })
    const lines = (out.rows[0].response_text ?? "").split("\n").filter(Boolean)
    const first = lines.indexOf("数据治理口径统一由数据治理小组统一维护。")
    const second = lines.indexOf("数据治理要求数据治理口径统一，口径变更留痕。")
    expect(first).toBeGreaterThanOrEqual(0)
    expect(second).toBeGreaterThanOrEqual(0)
    expect(first).toBeLessThan(second)
  })

  it("只有共享句命中时，相关条款仍判部分响应 + 待核对 + 响应留空（不静默吞掉、不写超）", () => {
    const onlyShared = buildGroundedDeviationRows(
      P1_CLAUSES,
      [P1_SENTENCES[0]],
      { preamble: "" },
    )
    for (const r of onlyShared.rows) {
      expect(r.response_level).toBe("partial")
      expect(r.needs_review).toBe(true)
      expect(r.response_text).toBe("")
    }
    expect(onlyShared.stats.missing).toBe(2)
  })
})

describe("旧 verbatim 口径仍可用，但不再默认", () => {
  it("verbatim 行的响应内容确实是招标要求原文（用于「形式表」场景）", () => {
    const rows = buildVerbatimDeviationRows(CLAUSES, "完全响应招标文件内容，具体如下：")
    expect(rows[0].response_text).toContain("完全响应招标文件内容")
    expect(rows[0].response_text).toContain("2.1.1")
    // 这是需要被记录下来的已知差异：verbatim 的响应列来自招标文件
    expect(rows[0].response_text).toContain(rows[0].clause_text)
  })

  it("默认生成口径是 grounded；存量缺 gen_mode 时也按 grounded 理解", () => {
    expect(normalizeDeviationGenMode(undefined)).toBe("grounded")
    expect(normalizeDeviationGenMode(null)).toBe("grounded")
    // 明确写过 verbatim 的存量表照旧
    expect(normalizeDeviationGenMode("verbatim")).toBe("verbatim")
    expect(normalizeDeviationGenMode("evidence")).toBe("evidence")
    // 未知值不锁死到某个旧模式，回到新默认
    expect(normalizeDeviationGenMode("whatever")).toBe("grounded")
  })
})
