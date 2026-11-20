// P0-1 验收：编号树抽取对齐、逐条响应提示词、越界检测、空位不编造。
//
// 夹具为**合成**招标原文（机构名一律作「某医院」，无真实项目/人名/金额），
// 结构刻意做成任务书要求的样子：
//   第五章 采购内容及要求 → 二、技术和服务要求 → 2 / 2.1 / 2.1.1 编号条款，
//   且含需要主观响应（实施方案、服务保障）的条款。
import { describe, expect, it } from "vitest"
import {
  buildClauseLedgerBlock,
  clauseAuditHeadline,
  clauseNoLabel,
  detectScopeOverreach,
  overreachSummary,
  removeOverreachSentence,
  resolveAlignedClauseSet,
  CLAUSE_TREE_MISSING_NOTICE,
} from "./clauseAlignment"
import type { RequirementClause } from "./bidTypes"

const SYNTH_TENDER = [
  "第一章 招标公告",
  "本项目为某医院信息化建设项目，采购人：某医院。",
  "第二章 投标人须知",
  "1. 投标人应具备独立法人资格。",
  "第三章 评标办法",
  "评分办法：技术分 60 分，商务分 40 分。",
  "第五章 采购内容及要求",
  "一、采购清单",
  "1 软件系统一套。",
  "二、技术和服务要求",
  "2 总体技术要求",
  "2.1 系统功能要求",
  "2.1.1 系统应支持门诊挂号、收费、退费全流程，挂号与收费数据须实时同步。",
  "2.1.2 系统应支持住院入出转管理，床位状态应实时更新。",
  "2.2 安全与接口要求",
  "2.2.1 系统应按等级保护 2.0 第三级要求设计，接口须符合医院信息互联互通标准。",
  "2.3 服务要求",
  "2.3.1 投标人应提供实施方案，明确实施阶段、人员投入与进度安排。",
  "2.3.2 投标人应提供服务保障方案，明确故障响应时限与运维巡检安排。",
  "第六章 投标文件格式",
  "投标函（格式）",
  "致：某医院",
].join("\n")

describe("resolveAlignedClauseSet：按招标原编号成树抽取", () => {
  const set = resolveAlignedClauseSet(SYNTH_TENDER)

  it("定位到「技术和服务要求」并抽出编号条款", () => {
    expect(set.ok).toBe(true)
    expect(set.heading).toContain("技术和服务要求")
    expect(set.clauses.length).toBeGreaterThanOrEqual(5)
  })

  it("条款编号 2 / 2.1 / 2.1.1 与原文一一对上", () => {
    const nos = set.clauses.map((c) => c.no)
    expect(nos).toContain("2.1.1")
    expect(nos).toContain("2.1.2")
    expect(nos).toContain("2.2.1")
    expect(nos).toContain("2.3.1")
    expect(nos).toContain("2.3.2")
  })

  it("2.1.1 的原文完整保留，不被分号或句号拆碎", () => {
    const c = set.clauses.find((x) => x.no === "2.1.1")
    expect(c).toBeTruthy()
    expect(c!.text).toContain("门诊挂号、收费、退费全流程")
    expect(c!.text).toContain("挂号与收费数据须实时同步")
  })

  it("上级标题带在条款上（2.1.1 能看出属于「系统功能要求」）", () => {
    const c = set.clauses.find((x) => x.no === "2.1.1")
    expect(c!.text).toContain("系统功能要求")
  })

  it("编号树按层级成树（2 → 2.1 → 2.1.1）", () => {
    const root = set.tree.find((n) => n.no === "2")
    expect(root).toBeTruthy()
    const first = (root!.children ?? []).find((n) => n.no === "2.1")
    expect(first).toBeTruthy()
    expect((first!.children ?? []).map((n) => n.no)).toContain("2.1.1")
  })

  it("不会把投标文件格式章当成技术条款", () => {
    expect(set.clauses.every((c) => !/投标函/.test(c.text))).toBe(true)
  })
})

describe("抽不到时如实标「未抽到、需人工确认」", () => {
  it("没有技术章节时 ok=false 且带明确提示", () => {
    const set = resolveAlignedClauseSet("第一章 招标公告\n本项目为某医院信息化建设。\n")
    expect(set.ok).toBe(false)
    expect(set.clauses).toHaveLength(0)
    expect(set.notice).toContain("未抽到、需人工确认")
  })

  it("空原文同样不编造条款", () => {
    const set = resolveAlignedClauseSet("")
    expect(set.ok).toBe(false)
    expect(set.notice).toBeTruthy()
    expect(set.clauses).toHaveLength(0)
  })

  it("章节在但正文没有编号条款时，也标未抽到", () => {
    const text = ["第五章 采购内容及要求", "二、技术和服务要求", "服务要到位，响应要及时。", ""].join("\n")
    const set = resolveAlignedClauseSet(text)
    expect(set.ok).toBe(false)
    expect(set.notice).toContain("未抽到、需人工确认")
  })

  it("缺省提示文案本身带「未抽到、需人工确认」", () => {
    expect(CLAUSE_TREE_MISSING_NOTICE).toContain("未抽到、需人工确认")
  })
})

describe("buildClauseLedgerBlock：一条条款一段响应，禁止扩大范围", () => {
  const clauses = resolveAlignedClauseSet(SYNTH_TENDER).clauses
  const block = buildClauseLedgerBlock(clauses)

  it("台账带原编号，模型能按号对条", () => {
    expect(block).toContain("2.1.1")
    expect(block).toContain("2.3.1")
  })

  it("明确要求一条条款一段响应", () => {
    expect(block).toContain("一条条款对应一段响应")
  })

  it("明确禁止扩大招标范围，并点名知识库也受约束", () => {
    expect(block).toContain("禁止扩大范围")
    expect(block).toContain("知识库")
  })

  it("缺依据时要求写【待填】，不许套话写满", () => {
    expect(block).toContain("【待填】")
  })

  it("空条款返回空串（不注入空块）", () => {
    expect(buildClauseLedgerBlock([])).toBe("")
  })

  it("无编号的条款用「第 N 条」兜底，界面不出现空编号", () => {
    const noNo: RequirementClause = { id: "c9", text: "服务要到位。", source: "技术" }
    expect(clauseNoLabel(noNo, 3)).toBe("第 4 条")
  })
})

describe("detectScopeOverreach：招标没要求的能力/数值承诺会被标出", () => {
  const clauses = resolveAlignedClauseSet(SYNTH_TENDER).clauses

  it("正文写了招标未提的「区块链」，判越界", () => {
    const flags = detectScopeOverreach({
      tenderText: SYNTH_TENDER,
      clauses,
      chapters: [{ node_id: "n1", title: "第二章 系统功能", content: "系统应支持门诊挂号收费。本系统采用区块链存证，保证数据不可篡改。" }],
    })
    expect(flags.length).toBe(1)
    expect(flags[0].kind).toBe("capability")
    expect(flags[0].term).toBe("区块链")
    expect(flags[0].sentence).toContain("区块链")
    expect(flags[0].reason).toContain("建议核对")
  })

  it("招标原文里本来就有的能力词不判越界", () => {
    const tenderWithChain = `${SYNTH_TENDER}\n2.4.1 系统应支持区块链存证。`
    const flags = detectScopeOverreach({
      tenderText: tenderWithChain,
      clauses: resolveAlignedClauseSet(tenderWithChain).clauses,
      chapters: [{ node_id: "n1", title: "章", content: "系统采用区块链存证。" }],
    })
    expect(flags).toHaveLength(0)
  })

  it("条款里出现过的能力词也不判越界（证据池含已抽条款）", () => {
    const flags = detectScopeOverreach({
      // 招标全文里故意不给，只放在条款里，验证证据池确实包含条款
      tenderText: "第五章 采购内容及要求\n二、技术和服务要求\n2.1 功能\n2.1.1 系统应支持移动护理。\n",
      clauses: [{ id: "c1", text: "2.1.1 系统应支持移动护理。", source: "技术", no: "2.1.1" }],
      chapters: [{ node_id: "n1", title: "章", content: "本系统提供移动护理功能。" }],
    })
    expect(flags).toHaveLength(0)
  })

  it("自行加码的数值承诺会被标出", () => {
    const flags = detectScopeOverreach({
      tenderText: SYNTH_TENDER,
      clauses,
      chapters: [{ node_id: "n1", title: "章", content: "我公司承诺故障响应时间不超过 15 分钟，确保全年可用性达到 99.99%。" }],
    })
    expect(flags.length).toBeGreaterThanOrEqual(1)
    expect(flags[0].kind).toBe("commitment")
    expect(flags[0].reason).toContain("自行加码")
  })

  it("招标原文有的数值承诺不判越界（同数值+单位在证据池里）", () => {
    const flags = detectScopeOverreach({
      tenderText: `${SYNTH_TENDER}\n2.3.3 故障响应时间不超过 30 分钟。`,
      clauses,
      chapters: [{ node_id: "n1", title: "章", content: "我公司承诺故障响应时间不超过 30 分钟。" }],
    })
    expect(flags).toHaveLength(0)
  })

  it("普通描述性数字（无承诺动词）不报，避免噪声", () => {
    const flags = detectScopeOverreach({
      tenderText: SYNTH_TENDER,
      clauses,
      chapters: [{ node_id: "n1", title: "章", content: "本期建设覆盖 3 个院区、共 1200 张床位。" }],
    })
    expect(flags).toHaveLength(0)
  })

  it("空正文不产生假条目", () => {
    const flags = detectScopeOverreach({ tenderText: SYNTH_TENDER, clauses, chapters: [{ node_id: "n1", title: "章", content: "  " }] })
    expect(flags).toHaveLength(0)
  })

  it("同一句只报一条", () => {
    const flags = detectScopeOverreach({
      tenderText: SYNTH_TENDER,
      clauses,
      chapters: [
        {
          node_id: "n1",
          title: "章",
          content: "本系统采用区块链与数字孪生双引擎，承诺响应不超过 5 分钟。",
        },
      ],
    })
    expect(flags).toHaveLength(1)
    expect(flags[0].sentence).toContain("区块链")
  })
})

describe("越界处理：可去掉、不误删", () => {
  it("removeOverreachSentence 只删命中那一句", () => {
    const content = "2.1.1 系统应支持门诊挂号。本系统采用区块链存证。系统应与收费实时同步。"
    const next = removeOverreachSentence(content, "本系统采用区块链存证。")
    expect(next).not.toContain("区块链")
    expect(next).toContain("门诊挂号")
    expect(next).toContain("收费实时同步")
  })

  it("句子不在正文里时原样返回，不改正文", () => {
    const content = "正文一段。"
    expect(removeOverreachSentence(content, "不存在的句子。")).toBe(content)
  })

  it("汇总文案带条数与人话", () => {
    expect(overreachSummary([])).toBe("未检出疑似越界表述")
    const text = overreachSummary([
      { id: "a", chapterId: "n1", chapterTitle: "章", kind: "capability", term: "区块链", sentence: "s", reason: "r" },
    ])
    expect(text).toContain("疑似越界 1 处")
  })

  it("条款检查头条同时报覆盖与越界", () => {
    const line = clauseAuditHeadline({ total: 10, missing: 2, weak: 1, overreach: 3 })
    expect(line).toContain("条款 10 条")
    expect(line).toContain("未响应 2 条")
    expect(line).toContain("疑似越界 3 处")
  })
})
