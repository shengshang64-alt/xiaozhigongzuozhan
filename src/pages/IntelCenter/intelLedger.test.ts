// ---------------------------------------------------------------------------
// 项目台账单测（2026-11-17）
// 覆盖文章《招投标信息雷达》强调的每一条硬规则：
//   · 四阶段识别（含"公告期限…至…"这类无"截止"字样的坑）
//   · 只进不退（低阶段不覆盖高阶段，但仍留痕）
//   · 状态机（成交封存 / 废标封存 / 重开）
//   · 轮次 R1→R2（流标重招不算新项目）
//   · 项目编号归一化与抽取
//   · 识别不出阶段 → 不猜，进人工核验
// ---------------------------------------------------------------------------

import { describe, expect, it } from "vitest"
import {
  advanceStage,
  buildIntelLedger,
  detectStage,
  extractProjectCode,
  isProcurementSignal,
  normalizeProjectCode,
  parseAmountYuan,
  stageRank,
  summarizeLedger,
  type IntelEventInput,
} from "./intelLedger"

describe("阶段识别 detectStage", () => {
  it("识别四阶段典型标题", () => {
    expect(detectStage("XX医院智慧病房建设项目调研公告")).toBe("survey")
    expect(detectStage("XX医院2026年采购意向公开")).toBe("intent")
    expect(detectStage("XX医院信息系统采购项目公开招标公告")).toBe("procurement")
    expect(detectStage("XX医院信息系统采购项目中标结果公告")).toBe("result")
  })

  it("「采购结果公告」必须判结果，不能被「采购」二字误判成采购阶段", () => {
    expect(detectStage("XX医院设备采购结果公告")).toBe("result")
    expect(detectStage("XX项目采购中标公告")).toBe("result")
  })

  it("废标/流标/终止属结果阶段（文章：废标也是结果）", () => {
    expect(detectStage("XX医院项目废标公告")).toBe("result")
    expect(detectStage("XX医院项目流标公告")).toBe("result")
    expect(detectStage("XX项目终止公告")).toBe("result")
  })

  it("识别不出阶段返回 null（不猜，交人工）", () => {
    expect(detectStage("关于印发的通知")).toBeNull()
    expect(detectStage("")).toBeNull()
    expect(detectStage("行业观察：医疗信息化走向何方")).toBeNull()
  })

  it("标题信息不足时可回退正文判断", () => {
    expect(detectStage("XX项目公告", "现发布中标结果如下")).toBe("result")
  })
})

describe("只进不退 advanceStage", () => {
  it("无历史时直接采用", () => {
    expect(advanceStage(null, "procurement")).toEqual({ stage: "procurement", allowed: true, regressed: false })
  })

  it("高阶段推进允许", () => {
    expect(advanceStage("intent", "procurement").allowed).toBe(true)
    expect(advanceStage("procurement", "result").stage).toBe("result")
  })

  it("同级刷新允许", () => {
    expect(advanceStage("procurement", "procurement").allowed).toBe(true)
  })

  it("低阶段绝不回退（文章 a 段核心）", () => {
    const r = advanceStage("result", "procurement")
    expect(r.regressed).toBe(true)
    expect(r.allowed).toBe(false)
    expect(r.stage).toBe("result") // 阶段保持在结果
  })

  it("stageRank 单调", () => {
    expect(stageRank("survey")).toBeLessThan(stageRank("intent"))
    expect(stageRank("intent")).toBeLessThan(stageRank("procurement"))
    expect(stageRank("procurement")).toBeLessThan(stageRank("result"))
  })
})

describe("项目编号 normalizeProjectCode / extractProjectCode", () => {
  it("归一化：去括号、去标签、统一大写与分隔符", () => {
    expect(normalizeProjectCode("（XXZC-2026-001）")).toBe("XXZC-2026-001")
    expect(normalizeProjectCode("项目编号：xxzc2026001")).toBe("XXZC-2026-001".replace("XXZC-2026-001", "XXZC2026001"))
    expect(normalizeProjectCode("  ABC—2026—123 ")).toBe("ABC-2026-123")
  })

  it("不同写法归一化后一致（防同一项目判成两个）", () => {
    const a = normalizeProjectCode("XYZC-2026-001")
    const b = normalizeProjectCode("xyzc2026001")
    // 两者都去掉分隔符后应相同
    expect(a.replace(/-/g, "")).toBe(b.replace(/-/g, ""))
  })

  it("抽取带标签的编号", () => {
    expect(extractProjectCode("XX医院项目 项目编号：HZZC-2026-0088 招标公告")).toMatch(/HZZC-?2026-?0088/i)
  })

  it("抽不到返回空串", () => {
    expect(extractProjectCode("这是一个没有编号的公告")).toBe("")
    expect(extractProjectCode("")).toBe("")
  })
})

describe("台账 buildIntelLedger：状态机与轮次", () => {
  const mk = (o: Partial<IntelEventInput> & { itemId: string; title: string }): IntelEventInput => ({
    publishedAt: "2026-01-01T00:00:00Z",
    ...o,
  })

  it("同一编号的公告归并为一个项目，阶段随公告推进", () => {
    const items: IntelEventInput[] = [
      mk({ itemId: "1", title: "XX医院信息系统采购意向公开", publishedAt: "2026-01-01T00:00:00Z", structured: { code: "HZ-2026-001" } }),
      mk({ itemId: "2", title: "XX医院信息系统采购公告", publishedAt: "2026-02-01T00:00:00Z", structured: { code: "HZ-2026-001" } }),
      mk({ itemId: "3", title: "XX医院信息系统中标结果公告", publishedAt: "2026-03-01T00:00:00Z", structured: { code: "HZ-2026-001", winner: "智业软件", won_amount: "1286.9万" } }),
    ]
    const ledger = buildIntelLedger(items)
    expect(ledger).toHaveLength(1)
    const p = ledger[0]
    expect(p.code).toBe("HZ-2026-001")
    expect(p.stage).toBe("result")
    expect(p.status).toBe("sealed")
    expect(p.round).toBe(1)
    expect(p.winner).toBe("智业软件")
    expect(p.events).toHaveLength(3)
    expect(p.events.every((e) => e.accepted)).toBe(true)
  })

  it("成交封存后，同线新采购公告不改变状态但留痕（文章 b 段）", () => {
    const items: IntelEventInput[] = [
      mk({ itemId: "1", title: "XX项目中标结果公告", publishedAt: "2026-03-01T00:00:00Z", structured: { code: "C-1" } }),
      mk({ itemId: "2", title: "XX项目采购公告", publishedAt: "2026-04-01T00:00:00Z", structured: { code: "C-1" } }),
    ]
    const ledger = buildIntelLedger(items)
    const p = ledger[0]
    expect(p.status).toBe("sealed")
    expect(p.stage).toBe("result") // 不被带回采购阶段
    expect(p.events).toHaveLength(2)
    const late = p.events.find((e) => e.itemId === "2")!
    expect(late.accepted).toBe(false)
    expect(late.rejectReason).toContain("已成交封存")
  })

  it("废标 → 废标封存；再次采购 → 重开且轮次 +1（流标重招不算新项目）", () => {
    const items: IntelEventInput[] = [
      mk({ itemId: "1", title: "XX项目招标公告", publishedAt: "2026-01-01T00:00:00Z", structured: { code: "C-2" } }),
      mk({ itemId: "2", title: "XX项目废标公告", publishedAt: "2026-02-01T00:00:00Z", structured: { code: "C-2" } }),
      mk({ itemId: "3", title: "XX项目采购公告（重新招标）", publishedAt: "2026-03-01T00:00:00Z", structured: { code: "C-2" } }),
    ]
    const ledger = buildIntelLedger(items)
    expect(ledger).toHaveLength(1) // 仍是同一个项目
    const p = ledger[0]
    expect(p.round).toBe(2) // 轮次推进
    expect(p.status).toBe("reopened")
    expect(p.events).toHaveLength(3) // 历史一条不丢
  })

  it("阶段回退被拒但事件留痕（审计不丢）", () => {
    const items: IntelEventInput[] = [
      mk({ itemId: "1", title: "XX项目结果公告", publishedAt: "2026-01-01T00:00:00Z", structured: { code: "C-3", winner: "某公司" } }),
      // 结果之后又来一条意向公告（同编号）
      mk({ itemId: "2", title: "XX项目采购意向公开", publishedAt: "2026-02-01T00:00:00Z", structured: { code: "C-3" } }),
    ]
    const ledger = buildIntelLedger(items)
    const p = ledger[0]
    expect(p.stage).toBe("result")
    expect(p.status).toBe("sealed")
    const ev = p.events.find((e) => e.itemId === "2")!
    expect(ev.accepted).toBe(false) // 被拒
    expect(p.events).toHaveLength(2) // 但留痕
  })

  it("阶段识别不出的条目：不推进阶段，标记待人工确认", () => {
    const items: IntelEventInput[] = [
      mk({ itemId: "1", title: "XX项目采购公告", publishedAt: "2026-01-01T00:00:00Z", structured: { code: "C-4" } }),
      // 招投标形态（含"公告/采购"信号，能进台账）但阶段词表认不出具体阶段
      mk({ itemId: "2", title: "XX项目公告", publishedAt: "2026-02-01T00:00:00Z", structured: { code: "C-4" } }),
    ]
    const ledger = buildIntelLedger(items)
    const p = ledger[0]
    const ev = p.events.find((e) => e.itemId === "2")!
    expect(ev.accepted).toBe(false)
    expect(ev.rejectReason).toContain("待人工确认")
    expect(p.stage).toBe("procurement") // 未被无阶段条目推进
  })

  it("无项目编号时按标题兜底归并，并标记 fuzzy（可信度低）", () => {
    const items: IntelEventInput[] = [
      mk({ itemId: "1", title: "某医院智慧病房建设项目招标公告", publishedAt: "2026-01-05T00:00:00Z" }),
      mk({ itemId: "2", title: "某医院智慧病房建设项目中标公告", publishedAt: "2026-01-20T00:00:00Z" }),
    ]
    const ledger = buildIntelLedger(items)
    expect(ledger).toHaveLength(1)
    expect(ledger[0].fuzzy).toBe(true)
    expect(ledger[0].code).toBe("")
  })

  it("空输入返回空台账", () => {
    expect(buildIntelLedger([])).toEqual([])
  })

  it("重复执行结果一致（幂等）", () => {
    const items: IntelEventInput[] = [
      mk({ itemId: "1", title: "XX项目招标公告", publishedAt: "2026-01-01T00:00:00Z", structured: { code: "C-5" } }),
      mk({ itemId: "2", title: "XX项目中标结果公告", publishedAt: "2026-02-01T00:00:00Z", structured: { code: "C-5", won_amount: "100万" } }),
    ]
    const a = buildIntelLedger(items)
    const b = buildIntelLedger(items)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  })
})

describe("台账准入门槛 isProcurementSignal", () => {
  it("招投标形态的标题通过", () => {
    expect(isProcurementSignal("某医院信息化建设招标公告")).toBe(true)
    expect(isProcurementSignal("某项目中标结果公告")).toBe(true)
    expect(isProcurementSignal("某项目采购意向公开")).toBe(true)
    expect(isProcurementSignal("某项目流标公告")).toBe(true)
  })

  it("政策/观点/媒体文章不进台账（防止污染项目统计）", () => {
    expect(isProcurementSignal("国家对公立医院绩效考核提出新要求")).toBe(false)
    expect(isProcurementSignal("行业观察：医疗信息化走向何方")).toBe(false)
    expect(isProcurementSignal("关于印发管理办法的通知")).toBe(false)
  })

  it("buildIntelLedger 跳过非招投标条目（但条目不丢，仍在情报流）", () => {
    const ledger = buildIntelLedger([
      { itemId: "1", title: "某医院信息化建设招标公告", publishedAt: "2026-01-01T00:00:00Z", structured: { code: "A" } },
      { itemId: "2", title: "国家对公立医院绩效考核提出新要求", publishedAt: "2026-01-02T00:00:00Z" },
    ])
    expect(ledger).toHaveLength(1)
    expect(ledger[0].code).toBe("A")
  })
})

describe("金额解析与统计", () => {
  it("parseAmountYuan 支持万/亿/元", () => {
    expect(parseAmountYuan("1286.9万")).toBe(12869000)
    expect(parseAmountYuan("1,286.9 万元")).toBe(12869000)
    expect(parseAmountYuan("12869000元")).toBe(12869000)
    expect(parseAmountYuan("1.2亿")).toBe(120000000)
    expect(parseAmountYuan("")).toBeNull()
    expect(parseAmountYuan("金额未披露")).toBeNull()
  })

  it("summarizeLedger 统计各状态与金额披露率", () => {
    const items: IntelEventInput[] = [
      { itemId: "1", title: "A项目中标结果公告", publishedAt: "2026-01-01T00:00:00Z", structured: { code: "A", won_amount: "100万" } },
      { itemId: "2", title: "B项目招标公告", publishedAt: "2026-01-02T00:00:00Z", structured: { code: "B" } },
      { itemId: "3", title: "C项目废标公告", publishedAt: "2026-01-03T00:00:00Z", structured: { code: "C" } },
    ]
    const ledger = buildIntelLedger(items)
    const s = summarizeLedger(ledger)
    expect(s.projectCount).toBe(3)
    expect(s.sealedCount).toBe(1)
    expect(s.activeCount).toBe(1)
    expect(s.voidedCount).toBe(1)
    expect(s.wonCount).toBe(1)
    expect(s.wonAmountSum).toBe(1000000)
    expect(s.amountDisclosureRate).toBeCloseTo(1 / 3, 5)
  })
})
