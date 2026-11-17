/**
 * R301：主观分应对策略「只写不读」死闭环的回归网。
 *
 * 历史缺陷：面板让用户逐条填「我们怎么拿这条的分」，但该字段全仓只出现在
 * 类型定义、withConfirmation、写入 hook 三处——prompt / 正文 / 导出 / 门禁零引用。
 * 用户认真填完，对成稿毫无影响，主观分材料自然满足不了招标要求。
 *
 * 本测试钉住：策略必须能进 prompt、按章过滤、且不编造。
 */
import { describe, expect, it } from "vitest"
import { subjectiveStrategyPromptBlock, countUnconfirmedSubjective } from "./subjectiveScores"
import { buildBidChapterMessages } from "./prompts/bidChapter"
import type { BidProjectRecord, ParseReport } from "./bidTypes"

/** 一条主观分（「得 N-M 分」措辞，classifySubjective 必判 true） */
const report = {
  scope: "tech",
  sections: [
    {
      key: "tech_score",
      title: "技术评分要求",
      content: "",
      structured: {
        kind: "scoring",
        items: [
          { name: "1-6 培训方案", score: 3, criteria: "根据培训方案进行评价，优者得 2-3 分，一般得 1 分，差不得分。" },
          { name: "1-1 软件功能完善性维护", score: 18, criteria: "每满足1项得2分，共9项，满分18分。" },
        ],
      },
    },
  ],
} as unknown as ParseReport

const baseRec = {
  id: "p1",
  project_name: "测试项目",
  hospital: "测试医院",
  parse_report: report,
  bid_outline: [],
  bid_chapters: [
    { node_id: "n1", title: "培训方案", sections: [], content: "", gen_status: "pending" as const },
    { node_id: "n2", title: "软件功能完善性维护服务方案", sections: [], content: "", gen_status: "pending" as const },
  ],
  // R1=技术分区第 1 项（培训方案，主观）；R2=技术分区第 2 项（软件功能完善性维护，客观分不计入主观清单）
  subjective_confirmations: {
    R1: { confirmed: true, strategy: "用两场现场培训 + 操作手册 + 培训签到表作为支撑，承诺培训到熟练为止。", confirmed_at: "2026-11-16T00:00:00.000Z" },
  },
} as unknown as Partial<BidProjectRecord>

describe("subjectiveStrategyPromptBlock：策略真正进 prompt", () => {
  it("未确认任何策略时返回空串（prompt 与现状逐字一致，零行为变化）", () => {
    const rec = { ...baseRec, subjective_confirmations: {} } as Partial<BidProjectRecord>
    expect(subjectiveStrategyPromptBlock(rec, "培训方案")).toBe("")
  })

  it("只取已确认项；未勾选确认的策略不进 prompt（未拍板不算约束）", () => {
    const rec = {
      ...baseRec,
      subjective_confirmations: {
        R1: { confirmed: false, strategy: "这条还没拍板，不该进 prompt。", confirmed_at: "" },
      },
    } as unknown as Partial<BidProjectRecord>
    expect(subjectiveStrategyPromptBlock(rec, "培训方案")).toBe("")
  })

  it("已确认的策略按章过滤后注入本章", () => {
    const block = subjectiveStrategyPromptBlock(baseRec, "培训方案")
    expect(block).toContain("培训方案")
    expect(block).toContain("操作手册")
  })

  it("章标题与主观分落点无关时不注入（避免串味到别的章）", () => {
    const block = subjectiveStrategyPromptBlock(baseRec, "售后服务承诺")
    expect(block).toBe("")
  })

  it("不传章标题时注入全部已确认策略（用于整体预览/复盘）", () => {
    const block = subjectiveStrategyPromptBlock(baseRec)
    expect(block).toContain("操作手册")
  })

  it("block 里明确禁止编造与套话（守住「不得编造」与「必须具体」的边界）", () => {
    const block = subjectiveStrategyPromptBlock(baseRec, "培训方案")
    expect(block).toContain("【待填写】")
    expect(block).toContain("不得编造")
    expect(block).toContain("套话")
  })
})

describe("buildBidChapterMessages：策略块接进 taskUser", () => {
  const outline = baseRec.bid_outline ?? []
  const chapters = baseRec.bid_chapters ?? []
  const textify = () => ""

  it("传入策略块时出现在 user 消息里", () => {
    const msgs = buildBidChapterMessages(
      "测试项目", "测试医院", report, outline, chapters, 0, textify,
      { scoring: [], wordBudget: 2000, figures: false, subjectiveStrategy: "【已确认的主观分应对策略】\n- 【R1】培训方案：用两场现场培训支撑。" },
    )
    const all = msgs.map((m) => String(m.content)).join("\n")
    expect(all).toContain("已确认的主观分应对策略")
    expect(all).toContain("两场现场培训")
  })

  it("不传策略块时 prompt 不含该标记（向后兼容）", () => {
    const msgs = buildBidChapterMessages("测试项目", "测试医院", report, outline, chapters, 0, textify, {
      scoring: [],
      wordBudget: 2000,
      figures: false,
    })
    const all = msgs.map((m) => String(m.content)).join("\n")
    expect(all).not.toContain("已确认的主观分应对策略")
  })
})

describe("countUnconfirmedSubjective 仍可用（交卷清单口径不变）", () => {
  it("统计主观分总数与未确认数", () => {
    const r = countUnconfirmedSubjective(baseRec)
    // 确认 1 条 → 未确认 = 总数 - 1
    expect(r.total).toBeGreaterThanOrEqual(1)
    expect(r.unconfirmed).toBe(r.total - 1)
  })
})
