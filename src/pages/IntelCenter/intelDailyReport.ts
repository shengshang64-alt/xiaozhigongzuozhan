// ---------------------------------------------------------------------------
// 情报中心日报生成（2026-11-17，对标《招投标信息雷达》的飞书日报）
//
// 文章原文的日报三块内容：
//   ① 未来 7 天截止的项目  ② 需要拍板的公告  ③ 停滞告警
// 用户口径：不做飞书推送，改为**生成规范日报文件**（Markdown + JSON），自己转发。
//
// 设计原则（沿用文章「人从干活退到拍板」）：
//   · 日报只做**归类与呈现**，不做真伪判断
//   · 每条都带可解释理由（为什么进这份日报）
//   · 确定性排序：截止近的在前、待拍板多的在前、停滞久的在前
//   · 纯函数：输入台账 + 条目，输出日报结构；渲染成 Markdown 是另一个纯函数
// ---------------------------------------------------------------------------

import { intelDeadlineKind, parseIntelDeadline } from "./intelDaily"
import {
  INTEL_STAGE_LABEL,
  INTEL_STATUS_LABEL,
  parseAmountYuan,
  stageRank,
  type IntelProject,
} from "./intelLedger"

/** 日报里的一个行项目 */
export interface IntelDailyRow {
  /** 项目键（台账 key） */
  key: string
  name: string
  code: string
  stage: string
  status: string
  round: number
  buyer?: string
  budget?: string
  deadline?: string
  winner?: string
  wonAmount?: string
  /** 为什么出现在这里（可解释理由） */
  reasons: string[]
  /** 距截止天数（负数=已逾期）；无截止为 null */
  daysToDeadline: number | null
  /** 是否需人工拍板（阶段识别不出 / 无编号兜底归并 / 阶段回退被拒） */
  needsDecision: boolean
  /** 停滞天数（距最近一次事件） */
  staleDays: number
}

/** 每日情报日报 */
export interface IntelDailyReport {
  /** 生成日期 YYYY-MM-DD */
  date: string
  /** 生成时刻 ISO */
  generatedAt: string
  /** ① 未来 N 天截止（含已逾期，按截止日升序） */
  upcomingDeadlines: IntelDailyRow[]
  /** ② 待人工拍板（阶段存疑 / 归并存疑 / 回退被拒） */
  needsDecision: IntelDailyRow[]
  /** ③ 停滞告警（进行中但长时间无新公告） */
  stale: IntelDailyRow[]
  /** 数字摘要 */
  summary: {
    projectCount: number
    activeCount: number
    sealedCount: number
    voidedCount: number
    pendingReviewCount: number
    wonCount: number
    wonAmountSumText: string
    amountDisclosureRate: number
    upcomingCount: number
    needsDecisionCount: number
    staleCount: number
  }
}

/** 日报默认参数 */
export interface IntelDailyReportOptions {
  /** 未来多少天算「临期」（文章用 7 天） */
  upcomingDays?: number
  /** 多少天无新事件算「停滞」 */
  staleDays?: number
  /** 当前时刻（便于测试注入） */
  now?: Date
}

/**
 * 把「中标金额（元）」格式化成中文金额文本。
 * 用于日报摘要，避免把 12869000 直接甩给读者。
 */
export function formatWonAmount(yuan: number): string {
  if (!Number.isFinite(yuan) || yuan <= 0) return "—"
  if (yuan >= 100000000) return `${(yuan / 100000000).toFixed(2)} 亿`
  if (yuan >= 10000) return `${(yuan / 10000).toFixed(1)} 万`
  return `${yuan} 元`
}

/** 计算距截止天数（today 为基准日；无截止返回 null） */
function daysToDeadlineOf(deadline: string | undefined, now: Date): number | null {
  const ts = parseIntelDeadline(deadline ?? "", now)
  if (!ts) return null
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startDeadline = new Date(ts.getFullYear(), ts.getMonth(), ts.getDate()).getTime()
  return Math.round((startDeadline - startToday) / 86400000)
}

/** 计算停滞天数（距最近一次事件） */
function staleDaysOf(p: IntelProject, now: Date): number {
  const t = new Date(p.lastSeenAt).getTime()
  if (!Number.isFinite(t)) return 0
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return Math.max(0, Math.round((startToday - t) / 86400000))
}

/** 项目 → 日报行（统一构造，避免三个区块各写一套） */
function toRow(p: IntelProject, now: Date, reasons: string[]): IntelDailyRow {
  const rejected = p.events.filter((e) => !e.accepted)
  const needsDecision = p.fuzzy || rejected.length > 0
  return {
    key: p.key,
    name: p.name,
    code: p.code,
    stage: INTEL_STAGE_LABEL[p.stage],
    status: INTEL_STATUS_LABEL[p.status],
    round: p.round,
    buyer: p.buyer,
    budget: p.budget,
    deadline: p.deadline,
    winner: p.winner,
    wonAmount: p.wonAmount,
    reasons,
    daysToDeadline: daysToDeadlineOf(p.deadline, now),
    needsDecision,
    staleDays: staleDaysOf(p, now),
  }
}

/**
 * 生成每日情报日报（纯函数）。
 *
 * @param projects 台账
 * @param opts 参数（临期天数/停滞天数/当前时间）
 * @returns 结构化日报（可直接 JSON 序列化，或交给 renderIntelDailyMarkdown）
 */
export function buildIntelDailyReport(projects: IntelProject[], opts: IntelDailyReportOptions = {}): IntelDailyReport {
  const now = opts.now ?? new Date()
  const upcomingDays = Math.max(1, Math.floor(opts.upcomingDays ?? 7))
  const staleThreshold = Math.max(1, Math.floor(opts.staleDays ?? 14))

  // ① 未来 N 天截止（含已逾期不超过 N 天，避免过老截止制造无效警报；文章用 7/3/1 天档）
  const upcomingDeadlines: IntelDailyRow[] = []
  for (const p of projects) {
    // 已封存成交的项目不再提醒截止（已经结束了）
    if (p.status === "sealed") continue
    const days = daysToDeadlineOf(p.deadline, now)
    if (days === null) continue
    if (days > upcomingDays || days < -upcomingDays) continue
    const kind = intelDeadlineKind(p.deadline ?? "", now)
    const reasons: string[] = []
    if (kind === "overdue") reasons.push("投标截止已过（需确认是否还受理）")
    else if (kind === "today") reasons.push("今天截止")
    else if (days <= 3) reasons.push(`${days} 天内截止（紧急）`)
    else reasons.push(`${days} 天内截止`)
    if (p.stage === "procurement") reasons.push("处于采购公告阶段")
    upcomingDeadlines.push(toRow(p, now, reasons))
  }
  upcomingDeadlines.sort((a, b) => (a.daysToDeadline ?? 9999) - (b.daysToDeadline ?? 9999))

  // ② 待人工拍板：阶段存疑 / 无编号兜底归并 / 有事件被拒（回退防护触发）
  const needsDecision: IntelDailyRow[] = []
  for (const p of projects) {
    const rejected = p.events.filter((e) => !e.accepted)
    const reasons: string[] = []
    if (p.fuzzy) reasons.push("无项目编号，按标题兜底归并（可信度低，需确认是否同一项目）")
    if (rejected.some((e) => (e.rejectReason ?? "").includes("阶段识别不出")))
      reasons.push("有公告阶段识别不出（已进人工核验队列）")
    if (rejected.some((e) => (e.rejectReason ?? "").includes("阶段不回退")))
      reasons.push("有公告被判阶段回退已拦截（需确认是否真重开）")
    if (rejected.some((e) => (e.rejectReason ?? "").includes("已成交封存")))
      reasons.push("已成交封存后同线仍有新公告（需确认是否新项目/重开）")
    if (!reasons.length) continue
    needsDecision.push(toRow(p, now, reasons))
  }
  // 排序：先「阶段/重开」类（影响台账正确性），再纯归并存疑
  needsDecision.sort((a, b) => {
    const aw = a.reasons.some((r) => r.includes("阶段") || r.includes("重开") || r.includes("封存")) ? 1 : 0
    const bw = b.reasons.some((r) => r.includes("阶段") || r.includes("重开") || r.includes("封存")) ? 1 : 0
    if (aw !== bw) return bw - aw
    return a.name.localeCompare(b.name, "zh")
  })

  // ③ 停滞告警：进行中（含重开）且超过阈值无新事件
  const stale: IntelDailyRow[] = []
  for (const p of projects) {
    if (p.status !== "active" && p.status !== "reopened") continue
    const days = staleDaysOf(p, now)
    if (days < staleThreshold) continue
    const reasons = [`已 ${days} 天无新公告（可能已流标/搁置，也可能是采集覆盖不足）`]
    if (stageRank(p.stage) <= stageRank("intent")) reasons.push("仍停留在早期阶段")
    stale.push(toRow(p, now, reasons))
  }
  stale.sort((a, b) => b.staleDays - a.staleDays)

  // 摘要
  let activeCount = 0
  let sealedCount = 0
  let voidedCount = 0
  let wonCount = 0
  let wonAmountSum = 0
  let withAmount = 0
  let pendingReviewCount = 0
  for (const p of projects) {
    if (p.status === "sealed") sealedCount += 1
    else if (p.status === "voided") voidedCount += 1
    else activeCount += 1
    if (p.status === "sealed") {
      wonCount += 1
      const amt = parseAmountYuan(p.wonAmount ?? "")
      if (amt !== null) {
        wonAmountSum += amt
        withAmount += 1
      }
    }
    pendingReviewCount += p.events.filter((e) => !e.accepted).length
  }

  const pad = (n: number) => String(n).padStart(2, "0")
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`

  return {
    date,
    generatedAt: now.toISOString(),
    upcomingDeadlines,
    needsDecision,
    stale,
    summary: {
      projectCount: projects.length,
      activeCount,
      sealedCount,
      voidedCount,
      pendingReviewCount,
      wonCount,
      wonAmountSumText: formatWonAmount(wonAmountSum),
      amountDisclosureRate: projects.length ? withAmount / projects.length : 0,
      upcomingCount: upcomingDeadlines.length,
      needsDecisionCount: needsDecision.length,
      staleCount: stale.length,
    },
  }
}

/** Markdown 渲染选项 */
export interface IntelDailyMarkdownOptions {
  /** 正文最多列出多少行（默认 30，超出提示见 JSON） */
  maxRows?: number
}

/** 转义 Markdown 表格里的竖线与换行 */
function mdCell(s: string | number | undefined | null): string {
  const t = String(s ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ")
  return t || "—"
}

/**
 * 把日报渲染成 Markdown（可直接存文件/粘到 IM）。
 *
 * @param report buildIntelDailyReport 的产物
 * @param opts 渲染选项
 * @returns Markdown 文本
 */
export function renderIntelDailyMarkdown(report: IntelDailyReport, opts: IntelDailyMarkdownOptions = {}): string {
  const maxRows = Math.max(1, Math.floor(opts.maxRows ?? 30))
  const lines: string[] = []
  const s = report.summary

  lines.push(`# 招投标情报日报 ${report.date}`)
  lines.push("")
  lines.push("> 本文由确定性规则生成（零 AI 判断）：阶段推进、去重、状态流转均为规则计算，")
  lines.push("> 真伪与商机价值仍需人工拍板。")
  lines.push("")

  // 摘要
  lines.push("## 一、今日概览")
  lines.push("")
  lines.push("| 指标 | 数值 |")
  lines.push("|---|---|")
  lines.push(`| 项目总数 | ${s.projectCount} |`)
  lines.push(`| 进行中 | ${s.activeCount} |`)
  lines.push(`| 已成交封存 | ${s.sealedCount} |`)
  lines.push(`| 废标封存 | ${s.voidedCount} |`)
  lines.push(`| 累计中标 | ${s.wonCount} 次 / ${s.wonAmountSumText} |`)
  lines.push(`| 金额披露率 | ${(s.amountDisclosureRate * 100).toFixed(1)}% |`)
  lines.push(`| 待人工核验事件 | ${s.pendingReviewCount} |`)
  lines.push("")

  // ① 临期
  lines.push(`## 二、未来 7 天截止（${report.upcomingDeadlines.length}）`)
  lines.push("")
  if (!report.upcomingDeadlines.length) {
    lines.push("_无临期项目。_")
  } else {
    lines.push("| 截止 | 项目 | 阶段 | 采购人 | 预算 | 理由 |")
    lines.push("|---|---|---|---|---|---|")
    for (const r of report.upcomingDeadlines.slice(0, maxRows)) {
      const d = r.daysToDeadline
      const dText = d === null ? "—" : d < 0 ? `已逾期 ${-d} 天` : d === 0 ? "今天" : `${d} 天后`
      lines.push(
        `| ${mdCell(`${r.deadline ?? "—"}（${dText}）`)} | ${mdCell(r.name)} | ${mdCell(r.stage)} | ${mdCell(r.buyer)} | ${mdCell(r.budget)} | ${mdCell(r.reasons.join("；"))} |`,
      )
    }
    if (report.upcomingDeadlines.length > maxRows) lines.push(`\n_另有 ${report.upcomingDeadlines.length - maxRows} 条未列出。_`)
  }
  lines.push("")

  // ② 待拍板
  lines.push(`## 三、需要拍板的公告（${report.needsDecision.length}）`)
  lines.push("")
  if (!report.needsDecision.length) {
    lines.push("_暂无需要人工判断的条目。_")
  } else {
    for (const r of report.needsDecision.slice(0, maxRows)) {
      const code = r.code ? `（编号 ${r.code}）` : ""
      lines.push(`- **${r.name}**${code} — ${r.status} / ${r.stage}`)
      for (const reason of r.reasons) lines.push(`  - ${reason}`)
    }
    if (report.needsDecision.length > maxRows) lines.push(`\n_另有 ${report.needsDecision.length - maxRows} 条未列出。_`)
  }
  lines.push("")

  // ③ 停滞
  lines.push(`## 四、停滞告警（${report.stale.length}）`)
  lines.push("")
  if (!report.stale.length) {
    lines.push("_无停滞项目。_")
  } else {
    lines.push("| 停滞天数 | 项目 | 阶段 | 状态 | 理由 |")
    lines.push("|---|---|---|---|---|")
    for (const r of report.stale.slice(0, maxRows)) {
      lines.push(`| ${r.staleDays} 天 | ${mdCell(r.name)} | ${mdCell(r.stage)} | ${mdCell(r.status)} | ${mdCell(r.reasons.join("；"))} |`)
    }
    if (report.stale.length > maxRows) lines.push(`\n_另有 ${report.stale.length - maxRows} 条未列出。_`)
  }
  lines.push("")
  lines.push("---")
  lines.push(`生成时间：${report.generatedAt}`)
  lines.push("")
  return lines.join("\n")
}
