/**
 * R304：材料清单台账（要什么 / 我有没有 / 在哪）的行为网。
 *
 * 实测背景：厦门妇幼项目 8 个主观/商务评分项中，
 *  · 2-1~2-3 要体系认证证书（且要「全国认证认可信息公共服务平台可查询」截图）；
 *  · 2-6 要类似业绩合同扫描件；
 *  · 2-7 要客户出具的满意度评价材料扫描件。
 * 旧实现只有 evidenceLedger 按关键词猜「材料类型」，把 2-7 误判成「合同」；
 * 2-5/3-1 被判「方案正文」后直接写「见正文」，而它们根本没有承接章。
 * 资质台账有证书名与有效期，却从不与评分项比对。
 */
import { describe, expect, it } from "vitest"
import {
  buildMaterialLedger,
  inferRequiredMaterial,
  isMaterialDrivenItem,
  materialLedgerSummary,
  materialLedgerText,
  renderMaterialLedgerTable,
  startOfLocalDay,
} from "./materialLedger"
import type { NumberedScoringItem } from "./bidTypes"

const TODAY = startOfLocalDay(new Date("2026-11-16T10:00:00"))

const item = (over: Partial<NumberedScoringItem>): NumberedScoringItem => ({
  id: "R1",
  item: "1-1 测试评分项",
  score: 1,
  criteria: "",
  category: "tech",
  isSubjective: false,
  ...over,
})

describe("inferRequiredMaterial：抽出具体材料名", () => {
  it("体系认证 → 证书", () => {
    const r = inferRequiredMaterial(
      item({ item: "2-1 信息技术管理体系认证", criteria: "供应商具有有效的【信息技术管理体系认证】证书，需提供证书扫描件。" }),
    )
    expect(r.kind).toBe("cert")
    expect(r.material).toContain("体系认证证书")
  })

  it("客户满意度 → 评价材料（不能被「业绩」抢走判成合同）", () => {
    const r = inferRequiredMaterial(
      item({
        item: "2-7 客户满意度评价",
        criteria: "根据供应商承接的类似项目（类似服务是指同类软件系统或信息维保）项目的客户满意度评价材料进行评分。",
      }),
    )
    expect(r.kind).toBe("report")
    expect(r.material).toContain("满意度")
  })

  it("类似业绩 → 合同及验收材料", () => {
    const r = inferRequiredMaterial(
      item({ item: "2-6 类似业绩", criteria: "根据供应商承担过的类似业绩进行评价：每个业绩得1分。注：以合同签订时间为准。" }),
    )
    expect(r.kind).toBe("contract")
  })

  it("社保 → 人员证明材料", () => {
    const r = inferRequiredMaterial(item({ item: "4.4 人员配置", criteria: "若要求提供人员社保证明的，应提供缴纳社保的凭据。" }))
    expect(r.kind).toBe("personnel")
  })

  it("识别不出时明确说需人工确认，不瞎猜", () => {
    const r = inferRequiredMaterial(item({ item: "9-9 神秘项", criteria: "综合评定。" }))
    expect(r.kind).toBe("unknown")
    expect(r.material).toContain("需人工确认")
  })
})

describe("isMaterialDrivenItem：哪些分靠材料拿", () => {
  it("认证/业绩/评价类算材料型", () => {
    expect(isMaterialDrivenItem(item({ item: "2-6 类似业绩" }))).toBe(true)
    expect(isMaterialDrivenItem(item({ item: "2-1 信息技术管理体系认证" }))).toBe(true)
  })
  it("纯方案型正文项不算", () => {
    expect(isMaterialDrivenItem(item({ item: "1-7 整体服务方案", criteria: "根据整体服务方案评价。" }))).toBe(false)
  })
})

describe("buildMaterialLedger：与资质台账比对", () => {
  const certs = [
    { cert_name: "信息技术服务管理体系认证证书（ISO20000）", valid_to: "2027-06-30", file_ref: "资质原件柜 A-3" },
    { cert_name: "质量管理体系认证证书（ISO9001）", valid_to: "2026-12-01", file_ref: "资质原件柜 A-1" },
    { cert_name: "信息安全管理体系认证证书（ISO27001）", valid_to: "2026-03-01", file_ref: "资质原件柜 A-2" },
  ]

  const items = [
    item({ id: "B1", item: "2-1 信息技术管理体系认证", score: 1, criteria: "需提供信息技术管理体系认证证书扫描件。" }),
    item({ id: "B2", item: "2-2 信息安全管理体系认证", score: 1, criteria: "需提供信息安全管理体系认证证书扫描件。" }),
    item({ id: "B3", item: "2-3 质量管理体系认证", score: 1, criteria: "需提供质量管理体系认证证书扫描件。" }),
    item({ id: "B6", item: "2-6 类似业绩", score: 3, criteria: "每个业绩得1分，以合同签订时间为准。" }),
  ]

  const rows = buildMaterialLedger(items, certs, TODAY)

  it("有效期充足 → 已备齐，并带出有效期与存放位置", () => {
    const r = rows.find((x) => x.itemId === "B1")!
    expect(r.state).toBe("have")
    expect(r.validTo).toBe("2027-06-30")
    expect(r.fileRef).toContain("A-3")
    expect(r.daysLeft).toBeGreaterThan(30)
  })

  it("30 天内到期 → 即将到期（提示开标前确认）", () => {
    const r = rows.find((x) => x.itemId === "B3")!
    expect(r.state).toBe("expiring")
    expect(r.note).toContain("开标前需确认有效")
  })

  it("已过期 → 已过期", () => {
    const r = rows.find((x) => x.itemId === "B2")!
    expect(r.state).toBe("expired")
    expect(r.note).toContain("过期")
  })

  it("台账里没有的合同类物料 → 人工确认（不谎称已备齐）", () => {
    const r = rows.find((x) => x.itemId === "B6")!
    expect(r.state).toBe("manual")
    expect(r.note).toContain("人工备齐")
  })

  it("台账为空时证书类判缺失，不静默通过", () => {
    const empty = buildMaterialLedger(items, [], TODAY)
    const r = empty.find((x) => x.itemId === "B1")!
    expect(r.state).toBe("missing")
    expect(r.note).toContain("未找到对应证书")
  })

  it("体系名宽松匹配：评分项只写「信息安全管理体系认证」也能对上 ISO27001 证书", () => {
    const onlyIso = [{ cert_name: "ISO/IEC 27001:2022 信息安全管理体系", valid_to: "2028-01-01" }]
    const r = buildMaterialLedger([items[1]], onlyIso, TODAY)[0]
    expect(r.state).toBe("have")
  })
})

describe("materialLedgerSummary / text：风险排序与一句话", () => {
  const certs = [{ cert_name: "质量管理体系认证证书", valid_to: "2026-12-01", file_ref: "A-1" }]
  const items = [
    item({ id: "B3", item: "2-3 质量管理体系认证", score: 1, criteria: "提供质量管理体系认证证书。" }),
    // 价格分不进台账：靠报价数字，不是靠材料
    item({ id: "B8", item: "3-1 价格评分", score: 20, criteria: "价格得分 = 满分分值 ×（基准价÷评审价）。" }),
    item({ id: "B6", item: "2-6 类似业绩", score: 3, criteria: "需提供类似业绩的合同及验收材料。" }),
    item({ id: "B9", item: "2-9 缺失项测试", score: 5, criteria: "需提供信息安全服务资质证书扫描件。" }),
  ]
  const rows = buildMaterialLedger(items, certs, TODAY)

  it("价格分不进台账（避免 20 分假警报盖住真缺口）", () => {
    expect(rows.some((r) => r.itemId === "B8")).toBe(false)
  })

  it("风险行按分值降序（丢分大户在前）", () => {
    const s = materialLedgerSummary(rows)
    const scores = s.riskyRows.map((r) => r.score)
    expect(scores).toEqual([...scores].sort((a, b) => b - a))
  })

  it("一句话结论：缺失项给条数与分值，即将到期单独报", () => {
    const text = materialLedgerText(materialLedgerSummary(rows))
    expect(text).toContain("材料 3 项")
    // B9 证书在台账里没有 → 缺失 5 分
    expect(text).toContain("缺失 1 项（5 分）")
    // B3 质量管理体系 2026-12-01，距 2026-11-16 是 15 天 → 即将到期
    expect(text).toContain("即将到期")
  })

  it("全部备齐时不报风险", () => {
    const allGood = buildMaterialLedger(
      [item({ id: "B1", item: "2-1 信息技术管理体系认证", score: 1, criteria: "信息技术管理体系认证证书。" })],
      [{ cert_name: "信息技术管理体系认证证书", valid_to: "2030-01-01", file_ref: "A-9" }],
      TODAY,
    )
    expect(materialLedgerSummary(allGood).risky).toBe(0)
    expect(materialLedgerText(materialLedgerSummary(allGood))).toContain("无缺失或过期")
  })

  it("全部是「人工确认」时不得说「无缺失或过期」（实测合成项目 5 项全人工，同屏绿徽标与逐行人工确认矛盾）", () => {
    // 纯文案型评分项：inferRequiredMaterial 认不出材料名 → unknown → manual
    const manualOnly = buildMaterialLedger(
      [
        item({ id: "R1", item: "总体架构合理性", score: 15, criteria: "根据总体架构合理性综合评价。" }),
        item({ id: "B1", item: "商务部分-同类案例", score: 10, criteria: "综合评定。" }),
      ],
      certs,
      TODAY,
    )
    expect(manualOnly.every((r) => r.state === "manual")).toBe(true)
    const s = materialLedgerSummary(manualOnly)
    expect(s.risky).toBe(0)
    expect(s.manual).toBe(2)
    const text = materialLedgerText(s)
    expect(text).not.toContain("无缺失或过期")
    expect(text).toContain("2 项需人工备齐")
  })
})

describe("renderMaterialLedgerTable：导出 Word 的六列表", () => {
  it("渲染表头与逐行状态", () => {
    const rows = buildMaterialLedger(
      [item({ id: "B1", item: "2-1 信息技术管理体系认证", score: 1, criteria: "需提供认证证书扫描件。" })],
      [{ cert_name: "信息技术管理体系认证证书", valid_to: "2030-01-01", file_ref: "柜 A-3" }],
      TODAY,
    )
    const md = renderMaterialLedgerTable(rows)
    expect(md).toContain("评分点与证明材料索引表")
    expect(md).toContain("需提供材料")
    expect(md).toContain("状态")
    expect(md).toContain("已备齐")
    expect(md).toContain("柜 A-3")
  })

  it("空台账不渲染（避免导出空标题）", () => {
    expect(renderMaterialLedgerTable([])).toBe("")
  })
})
