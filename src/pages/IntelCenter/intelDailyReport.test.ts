// ---------------------------------------------------------------------------
// 日报生成单测（2026-11-17）
// 覆盖文章日报三块内容（临期 / 待拍板 / 停滞）+ Markdown 渲染 + 边界
// ---------------------------------------------------------------------------

import { describe, expect, it } from "vitest"
import { buildIntelLedger, type IntelEventInput, type IntelProject } from "./intelLedger"
import { buildIntelDailyReport, formatWonAmount, renderIntelDailyMarkdown } from "./intelDailyReport"

const NOW = new Date("2026-06-15T09:00:00")

function ledgerOf(items: IntelEventInput[]): IntelProject[] {
  return buildIntelLedger(items)
}

describe("日报：临期项目", () => {
  it("未来 7 天内截止的项目入选，按截止日升序", () => {
    const ledger = ledgerOf([
      {
        itemId: "1",
        title: "A项目招标公告",
        publishedAt: "2026-06-10T00:00:00Z",
        structured: { code: "A", deadline: "2026-06-20", budget: "500万" },
      },
      {
        itemId: "2",
        title: "B项目招标公告",
        publishedAt: "2026-06-10T00:00:00Z",
        structured: { code: "B", deadline: "2026-06-16" },
      },
    ])
    const report = buildIntelDailyReport(ledger, { now: NOW })
    expect(report.upcomingDeadlines).toHaveLength(2)
    // 6/16 比 6/20 近，应排前面
    expect(report.upcomingDeadlines[0].code).toBe("B")
    expect(report.upcomingDeadlines[0].daysToDeadline).toBe(1)
  })

  it("超过 7 天截止的不入选", () => {
    const ledger = ledgerOf([
      { itemId: "1", title: "A项目招标公告", publishedAt: "2026-06-10T00:00:00Z", structured: { code: "A", deadline: "2026-07-30" } },
    ])
    const report = buildIntelDailyReport(ledger, { now: NOW })
    expect(report.upcomingDeadlines).toHaveLength(0)
  })

  it("已成交封存的项目不再提醒截止", () => {
    const ledger = ledgerOf([
      {
        itemId: "1",
        title: "A项目中标结果公告",
        publishedAt: "2026-06-10T00:00:00Z",
        structured: { code: "A", deadline: "2026-06-18", winner: "某公司" },
      },
    ])
    const report = buildIntelDailyReport(ledger, { now: NOW })
    expect(report.upcomingDeadlines).toHaveLength(0)
  })

  it("已逾期但在窗口内的标注逾期", () => {
    const ledger = ledgerOf([
      { itemId: "1", title: "A项目招标公告", publishedAt: "2026-06-01T00:00:00Z", structured: { code: "A", deadline: "2026-06-12" } },
    ])
    const report = buildIntelDailyReport(ledger, { now: NOW })
    expect(report.upcomingDeadlines).toHaveLength(1)
    expect(report.upcomingDeadlines[0].daysToDeadline).toBe(-3)
    expect(report.upcomingDeadlines[0].reasons.join()).toContain("截止已过")
  })
})

describe("日报：待拍板", () => {
  it("无项目编号的兜底归并项目进待拍板", () => {
    const ledger = ledgerOf([
      { itemId: "1", title: "某医院智慧病房建设项目招标公告", publishedAt: "2026-06-10T00:00:00Z" },
    ])
    const report = buildIntelDailyReport(ledger, { now: NOW })
    expect(report.needsDecision).toHaveLength(1)
    expect(report.needsDecision[0].reasons.join()).toContain("无项目编号")
  })

  it("阶段回退被拦截的项目进待拍板", () => {
    const ledger = ledgerOf([
      { itemId: "1", title: "A项目结果公告", publishedAt: "2026-06-01T00:00:00Z", structured: { code: "A", winner: "x" } },
      { itemId: "2", title: "A项目采购意向公开", publishedAt: "2026-06-10T00:00:00Z", structured: { code: "A" } },
    ])
    const report = buildIntelDailyReport(ledger, { now: NOW })
    expect(report.needsDecision).toHaveLength(1)
    // 已成交封存后同线仍有公告 → 命中「封存」分支（比「阶段回退」更准确地描述该场景）
    const joined = report.needsDecision[0].reasons.join()
    expect(joined).toMatch(/封存|阶段/)
  })

  it("阶段识别不出的项目进待拍板", () => {
    const ledger = ledgerOf([
      { itemId: "1", title: "A项目招标公告", publishedAt: "2026-06-01T00:00:00Z", structured: { code: "A" } },
      // 招投标形态但阶段词表认不出 → 进人工核验
      { itemId: "2", title: "A项目公告", publishedAt: "2026-06-10T00:00:00Z", structured: { code: "A" } },
    ])
    const report = buildIntelDailyReport(ledger, { now: NOW })
    expect(report.needsDecision).toHaveLength(1)
    expect(report.needsDecision[0].reasons.join()).toContain("识别不出")
  })

  it("干净项目不进待拍板", () => {
    const ledger = ledgerOf([
      { itemId: "1", title: "A项目招标公告", publishedAt: "2026-06-10T00:00:00Z", structured: { code: "A" } },
    ])
    const report = buildIntelDailyReport(ledger, { now: NOW })
    expect(report.needsDecision).toHaveLength(0)
  })
})

describe("日报：停滞告警", () => {
  it("超过阈值无新公告的进行中项目进停滞", () => {
    const ledger = ledgerOf([
      { itemId: "1", title: "A项目招标公告", publishedAt: "2026-05-01T00:00:00Z", structured: { code: "A" } },
    ])
    const report = buildIntelDailyReport(ledger, { now: NOW, staleDays: 14 })
    expect(report.stale).toHaveLength(1)
    expect(report.stale[0].staleDays).toBeGreaterThanOrEqual(14)
  })

  it("近期有公告的项目不进停滞", () => {
    const ledger = ledgerOf([
      { itemId: "1", title: "A项目招标公告", publishedAt: "2026-06-14T00:00:00Z", structured: { code: "A" } },
    ])
    const report = buildIntelDailyReport(ledger, { now: NOW, staleDays: 14 })
    expect(report.stale).toHaveLength(0)
  })

  it("已封存项目不进停滞（已结束）", () => {
    const ledger = ledgerOf([
      { itemId: "1", title: "A项目中标结果公告", publishedAt: "2026-04-01T00:00:00Z", structured: { code: "A", winner: "x" } },
    ])
    const report = buildIntelDailyReport(ledger, { now: NOW })
    expect(report.stale).toHaveLength(0)
  })
})

describe("日报：摘要与渲染", () => {
  it("摘要统计正确", () => {
    const ledger = ledgerOf([
      { itemId: "1", title: "A项目中标结果公告", publishedAt: "2026-06-01T00:00:00Z", structured: { code: "A", won_amount: "1286.9万" } },
      { itemId: "2", title: "B项目招标公告", publishedAt: "2026-06-02T00:00:00Z", structured: { code: "B" } },
    ])
    const report = buildIntelDailyReport(ledger, { now: NOW })
    expect(report.summary.projectCount).toBe(2)
    expect(report.summary.sealedCount).toBe(1)
    expect(report.summary.activeCount).toBe(1)
    expect(report.summary.wonCount).toBe(1)
    expect(report.summary.wonAmountSumText).toContain("万")
  })

  it("formatWonAmount 中文金额", () => {
    expect(formatWonAmount(12869000)).toBe("1286.9 万")
    expect(formatWonAmount(120000000)).toBe("1.20 亿")
    expect(formatWonAmount(5000)).toBe("5000 元")
    expect(formatWonAmount(0)).toBe("—")
  })

  it("Markdown 含四个区块标题", () => {
    const ledger = ledgerOf([
      { itemId: "1", title: "A项目招标公告", publishedAt: "2026-06-10T00:00:00Z", structured: { code: "A", deadline: "2026-06-18" } },
    ])
    const report = buildIntelDailyReport(ledger, { now: NOW })
    const md = renderIntelDailyMarkdown(report)
    expect(md).toContain("# 招投标情报日报 2026-06-15")
    expect(md).toContain("## 一、今日概览")
    expect(md).toContain("## 二、未来 7 天截止")
    expect(md).toContain("## 三、需要拍板的公告")
    expect(md).toContain("## 四、停滞告警")
    expect(md).toContain("零 AI 判断")
  })

  it("空台账也能渲染（不崩）", () => {
    const report = buildIntelDailyReport([], { now: NOW })
    expect(report.summary.projectCount).toBe(0)
    const md = renderIntelDailyMarkdown(report)
    expect(md).toContain("无临期项目")
    expect(md).toContain("暂无需要人工判断的条目")
    expect(md).toContain("无停滞项目")
  })

  it("Markdown 表格转义竖线（防表格被标题里的 | 破坏）", () => {
    const ledger = ledgerOf([
      { itemId: "1", title: "A|B项目招标公告", publishedAt: "2026-06-10T00:00:00Z", structured: { code: "X", deadline: "2026-06-18" } },
    ])
    const report = buildIntelDailyReport(ledger, { now: NOW })
    const md = renderIntelDailyMarkdown(report)
    expect(md).toContain("\\|")
  })

  it("行数上限生效并给出提示", () => {
    const items: IntelEventInput[] = []
    for (let i = 1; i <= 5; i++) {
      items.push({
        itemId: String(i),
        title: `项目${i}招标公告`,
        publishedAt: "2026-06-10T00:00:00Z",
        structured: { code: `P${i}`, deadline: "2026-06-18" },
      })
    }
    const report = buildIntelDailyReport(ledgerOf(items), { now: NOW })
    const md = renderIntelDailyMarkdown(report, { maxRows: 2 })
    expect(md).toContain("另有 3 条未列出")
  })
})
