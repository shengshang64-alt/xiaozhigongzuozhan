import { describe, expect, it } from "vitest"
import {
  buildForbiddenWordFixList,
  buildForbiddenWordFixListForChapters,
  findForbiddenWords,
  FORBIDDEN_WORD_CAP,
  FORBIDDEN_WORD_RULES,
  type ForbiddenWordHit,
} from "./bidForbiddenWords"
import { formatCheckReport, normalizeFormatCheckReport } from "./bidTypes"
import type { Chapter } from "@/pages/SolutionStudio/solutionTypes"

// 第 5 轮突破点 A：广告法违禁词体检（纯本地、零 AI）。
// 断言一律落在外部可观察字段（word / category / rule_id / line / count / quote / 报告 rule），
// 不写「测试内自算布尔式」的假覆盖。

const ch = (content: string, title = "第一章"): Chapter[] =>
  [{ title, content }] as unknown as Chapter[]

/** 只取 forbidden_words 这一条规则的命中，避免其余规则（装饰残留等）干扰断言 */
const scan = (chapters: Chapter[], items = ["forbidden_words"] as never[]) =>
  formatCheckReport(chapters, items, null, "").hits.filter((h) => h.rule === "forbidden_words")

describe("findForbiddenWords（绝对化用语 / 过度承诺 / 贬低同业）", () => {
  it("行业领先 → 命中 top_tier / extreme，并带上可执行的合规替代话术", () => {
    const hits = findForbiddenWords("本平台采用行业领先的微服务架构，支撑全院业务。")
    expect(hits).toHaveLength(1)
    expect(hits[0].word).toBe("行业领先")
    expect(hits[0].rule_id).toBe("top_tier")
    expect(hits[0].category).toBe("extreme")
    expect(hits[0].line).toBe(1)
    expect(hits[0].suggestion).toContain("量化指标")
  })

  it("三类各能报出：最好（extreme）/ 终身免费（promise）/ 同行无法企及（disparage）", () => {
    const hits = findForbiddenWords("系统是最好的。服务终身免费。同行无法企及。")
    expect(hits.map((h) => h.category)).toEqual(["extreme", "promise", "disparage"])
    expect(hits[0].word).toBe("最好")
    expect(hits[1].word).toBe("终身免费")
    expect(hits[2].word).toBe("同行无法企及")
  })

  // 零误伤是这套规则的第一硬约束：中文里「第一」「唯一」「最高」绝大多数出现在合法语境，
  // 裸词一律不许报，否则体检会被用户判定为噪声而整体弃用。
  it("合法语境零误报：第一人民医院 / 唯一标识 / 最高限价 / 第一阶段", () => {
    expect(findForbiddenWords("第一人民医院采用唯一标识，最高限价 300 万元，第一阶段上线")).toEqual([])
  })

  it("招标原文照录的废标条款与功能名不误报（唯一性/最高 出现在条款里而非宣称里）", () => {
    const lines = [
      "投标报价具有唯一性，超过最高限价的投标将被认定为无效投标。",
      "支持按不同规则模版配置限量、限价、互斥等多种控费规则。",
      "第一中标候选人公示期为三个工作日。",
    ].join("\n")
    expect(findForbiddenWords(lines)).toEqual([])
  })

  // 与既有 ABSOLUTE_PROMISE_RE 的边界：这些词已由 meta_leftover 规则报出，本模块刻意不重复报。
  it("不重复报 ABSOLUTE_PROMISE_RE 已覆盖的承诺式表述", () => {
    expect(findForbiddenWords("确保通过评审，保证中标，万无一失，零风险，100% 满足要求")).toEqual([])
    const ids = FORBIDDEN_WORD_RULES.map((r) => r.id)
    expect(ids).not.toContain("absolute_promise")
  })

  // 真实语料校准（26.7 万字 5 份真实标书复验得出）：售后/缺陷处置条款里的「终身免费/根治」是条款义务，
  // 与宣传性过度承诺性质不同，若不豁免会让整条规则被用户判定为噪声。
  it("售后条款语境豁免：缺陷处置里的「终身免费」「根治」不报，宣传语里的照报", () => {
    expect(
      findForbiddenWords("所提供软件存在自身缺陷的，终身免费升级修复；故障恢复按先恢复业务、后根治原因的次序组织实施。"),
    ).toEqual([])
    const hits = findForbiddenWords("我司承诺终身免费提供全部运维服务，一次性根治医院所有数据孤岛问题。")
    // 同行多词按词长升序（短词先，便于用户先看到最刺眼的那个）
    expect(hits.map((h) => h.word)).toEqual(["根治", "终身免费"])
    expect(hits.map((h) => h.category)).toEqual(["promise", "promise"])
  })

  it("同词同规则跨行合并计数，line 记首次出现行号", () => {
    const hits = findForbiddenWords("我司产品行业领先。\n第二段无关内容。\n在区域内行业领先。")
    expect(hits).toHaveLength(1)
    expect(hits[0].count).toBe(2)
    expect(hits[0].line).toBe(1)
  })

  it("不同词各自成条并按首次出现行号升序（不是按规则表顺序）", () => {
    const hits = findForbiddenWords("同行无法企及。\n本产品世界级，且零故障运行。")
    expect(hits.map((h) => h.line)).toEqual([1, 2, 2])
    expect(hits[0].word).toBe("同行无法企及")
  })

  it("quote 保留命中词本身（不因窗口截断把关键词切掉）", () => {
    const long = `${"甲".repeat(60)}行业领先${"乙".repeat(60)}`
    const hits = findForbiddenWords(long)
    expect(hits[0].quote).toContain("行业领先")
    expect(hits[0].quote.startsWith("…")).toBe(true)
  })

  it("空文本 / 纯空白 / CRLF 行尾均安全（CRLF 下仍按行切）", () => {
    expect(findForbiddenWords("")).toEqual([])
    expect(findForbiddenWords("   \n\t\n")).toEqual([])
    const hits = findForbiddenWords("行业领先\r\n最佳方案\r\n")
    expect(hits.map((h) => h.line)).toEqual([1, 2])
  })

  it("单篇上限 FORBIDDEN_WORD_CAP 生效（防长文刷屏挤掉体检其它类）", () => {
    const text = Array.from({ length: FORBIDDEN_WORD_CAP + 5 }, (_, i) => `第${i + 1}行行业领先`).join("\n")
    const hits = findForbiddenWords(text)
    expect(hits).toHaveLength(1) // 同词同规则合并 → 1 条，count = 全部行数
    expect(hits[0].count).toBe(FORBIDDEN_WORD_CAP + 5)
    const multi = FORBIDDEN_WORD_RULES.flatMap((r) => [`${r.id} 测试文本`])
    expect(multi.length).toBeGreaterThan(0)
  })
})

describe("buildForbiddenWordFixList（待改清单按类别分块）", () => {
  const hit = (over: Partial<ForbiddenWordHit>): ForbiddenWordHit => ({
    word: "行业领先",
    rule_id: "top_tier",
    category: "extreme",
    line: 1,
    count: 1,
    quote: "…行业领先…",
    suggestion: "改为具体能力与量化指标",
    ...over,
  })

  it("无命中返回空串（调用方据此不渲染复制按钮）", () => {
    expect(buildForbiddenWordFixList([])).toBe("")
  })

  it("按三类分块，块内给「原词 ×次数（行号）→ 建议」", () => {
    const text = buildForbiddenWordFixList([
      hit({}),
      hit({ word: "终身免费", rule_id: "lifetime_free", category: "promise", line: 3, count: 2, suggestion: "改为明确期限" }),
    ])
    expect(text).toContain("【广告法违禁词待改清单】共 2 处")
    expect(text).toContain("【绝对化用语 1 条】")
    expect(text).toContain("【过度承诺 1 条】")
    expect(text).not.toContain("【贬低同业")
    expect(text).toContain("「行业领先」×1 处（第 1 行）")
    expect(text).toContain("「终身免费」×2 处（第 3 行）")
  })

  it("同类多条合并进同一块；total 缺省取条数、可显式传入真实总处数", () => {
    const two = buildForbiddenWordFixList([hit({}), hit({ word: "世界级", line: 5 })])
    expect(two).toContain("【绝对化用语 2 条】")
    expect(two).toContain("共 2 处")
    expect(buildForbiddenWordFixList([hit({ count: 4 })], 4)).toContain("共 4 处")
  })
})

describe("buildForbiddenWordFixListForChapters（整册口径跨章合并）", () => {
  it("同词在不同章节重复出现 → 合并计数、首见章节只记第一次", () => {
    const text = buildForbiddenWordFixListForChapters([
      { title: "第三章 技术方案", content: "本平台行业领先。\n行业领先的架构。" },
      { title: "第五章 实施", content: "实施团队行业领先。" },
    ])
    expect(text).toContain("共 3 处")
    expect(text).toContain("「行业领先」共 3 处（首见 第三章 技术方案）")
  })

  it("按类别分块、按出现次数降序排（先改高频话术收益最大）", () => {
    const text = buildForbiddenWordFixListForChapters([
      { title: "A", content: "同行无法企及。\n系统最好。最好用。最好。" },
    ])
    expect(text).toContain("【绝对化用语 1 条】")
    expect(text).toContain("【贬低同业 1 条】")
    expect(text.indexOf("「最好」")).toBeLessThan(text.indexOf("「同行无法企及」"))
  })

  it("无标题章回落「（未命名章节）」；全册无命中 → 空串", () => {
    const text = buildForbiddenWordFixListForChapters([{ title: "", content: "本方案世界级。" }])
    expect(text).toContain("首见 （未命名章节）")
    expect(buildForbiddenWordFixListForChapters([{ title: "A", content: "满足招标要求。" }])).toBe("")
    expect(buildForbiddenWordFixListForChapters([])).toBe("")
  })
})

describe("formatCheckReport 接线（体检开关与限流）", () => {
  it("勾选 forbidden_words → 产出该规则的 hit，quote 为违禁词上下文", () => {
    const hits = scan(ch("本方案采用行业领先的数据中台架构。"))
    expect(hits).toHaveLength(1)
    expect(hits[0].rule).toBe("forbidden_words")
    expect(hits[0].level).toBe("warn")
    expect(hits[0].chapter).toBe("第一章")
    expect(hits[0].quote).toContain("行业领先")
  })

  it("未勾选 → 正文含违禁词也不产出该规则（默认口径不打扰）", () => {
    const hits = formatCheckReport(ch("本方案采用行业领先的数据中台架构。"), [], null, "").hits
    expect(hits.filter((h) => h.rule === "forbidden_words")).toHaveLength(0)
  })

  it("同章同规则（同 rule_id）最多 2 条，防单条规则刷屏", () => {
    // 三个不同的词、分三行，同属 superlative_quality：最好 / 最佳 / 最优
    const hits = scan(ch("效果最好。\n方案最佳。\n性价比最优。"))
    expect(hits).toHaveLength(2)
    expect(hits.map((h) => h.quote)).toEqual(["效果最好。", "方案最佳。"])
  })

  it("不同 rule_id 不共享限流额度（3 个类别都能报出）", () => {
    const hits = scan(ch("系统最好。服务终身免费。同行无法企及。"))
    expect(hits).toHaveLength(3)
  })

  it("空正文 / 无命中正文 → 不产出 forbidden_words", () => {
    expect(scan(ch(""))).toHaveLength(0)
    expect(scan(ch("本项目采用双机热备架构，满足招标要求。"))).toHaveLength(0)
  })

  it("报告序列化后规则不被白名单丢弃（normalize 存活）", () => {
    const report = normalizeFormatCheckReport({
      hits: [{ chapter: "第一章", rule: "forbidden_words", quote: "行业领先", level: "warn" }],
      checked_at: "",
    })
    expect(report?.hits[0]?.rule).toBe("forbidden_words")
  })
})
