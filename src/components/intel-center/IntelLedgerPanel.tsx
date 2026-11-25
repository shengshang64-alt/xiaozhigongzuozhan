// ---------------------------------------------------------------------------
// 项目台账面板（2026-11-17，对标《招投标信息雷达》）
//
// 为什么独立成屏：现有「审阅/浏览」都是**单条情报**视角，回答不了
// 「这个项目走到哪一步、成交没有、是不是同一项目换标题又发一次」。
// 本屏以**项目**为主体，把同项目的多条公告聚成一条生命周期线。
//
// 职责边界（与文章「AI 只做提取，不做判断」一致）：
//   · 本组件只做**呈现**，不含任何阶段/状态判定逻辑
//   · 判定全部来自 intelLedger.ts 的确定性规则（已单测覆盖）
//   · 每条判断都带可解释理由，不黑箱
// ---------------------------------------------------------------------------

import { useMemo, useState } from "react"
import { AlertTriangle, CheckCircle2, Clock, Download, FileText, ListTree, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  INTEL_STAGE_LABEL,
  INTEL_STATUS_LABEL,
  summarizeLedger,
  buildIntelLedger,
  type IntelEventInput,
  type IntelProject,
} from "@/pages/IntelCenter/intelLedger"
import { buildIntelDailyReport, renderIntelDailyMarkdown } from "@/pages/IntelCenter/intelDailyReport"
import type { IntelItemRow } from "@/pages/IntelCenter/useIntelCenter"

/** 台账 / 日报视图切换 */
type LedgerView = "projects" | "daily"

/** 状态徽标配色（一致性：只表达状态语义，不做装饰） */
function statusBadgeClass(status: IntelProject["status"]): string {
  switch (status) {
    case "sealed":
      return "bg-success/10 text-success"
    case "voided":
      return "bg-muted text-muted-foreground"
    case "reopened":
      return "bg-warning/10 text-warning"
    default:
      return "bg-primary/10 text-primary"
  }
}

/** 单项目卡片：项目主信息 + 生命周期事件线 */
function ProjectCard({
  project,
  onOpenItem,
}: {
  project: IntelProject
  onOpenItem?: (itemId: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const rejected = project.events.filter((e) => !e.accepted)

  return (
    <article className="rounded-lg border border-border bg-card p-3 shadow-sm">
      <header className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-card-foreground" title={project.name}>
            {project.name}
          </h3>
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            {project.code ? (
              <span className="rounded bg-secondary px-1.5 py-0.5 font-mono">{project.code}</span>
            ) : (
              <span className="rounded bg-secondary px-1.5 py-0.5" title="无项目编号，按标题兜底归并">
                无编号
              </span>
            )}
            <span>{INTEL_STAGE_LABEL[project.stage]}</span>
            {project.round > 1 && <span className="text-warning">第 {project.round} 轮</span>}
            {project.buyer && <span>采购人：{project.buyer}</span>}
            {project.budget && <span>预算：{project.budget}</span>}
            {project.winner && <span>中标：{project.winner}</span>}
            {project.wonAmount && <span className="text-success">{project.wonAmount}</span>}
          </p>
        </div>
        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${statusBadgeClass(project.status)}`}>
          {INTEL_STATUS_LABEL[project.status]}
        </span>
      </header>

      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
        <span>{project.events.length} 条公告</span>
        {rejected.length > 0 && (
          <span className="flex items-center gap-0.5 text-warning" title="有公告被规则拦截或待人工确认">
            <AlertTriangle className="h-3 w-3" />
            {rejected.length} 条待确认
          </span>
        )}
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="ml-auto text-primary hover:underline"
          aria-expanded={expanded}
        >
          {expanded ? "收起事件线" : "展开事件线"}
        </button>
      </div>

      {expanded && (
        <ol className="mt-2 space-y-1.5 border-t border-border/60 pt-2">
          {project.events.map((e) => (
            <li key={e.itemId} className="flex items-start gap-2 text-[11px]">
              <span
                className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${e.accepted ? "bg-primary" : "bg-warning"}`}
                aria-hidden
              />
              <div className="min-w-0 flex-1">
                <p className="text-foreground">
                  {onOpenItem ? (
                    <button type="button" className="text-left hover:underline" onClick={() => onOpenItem(e.itemId)}>
                      {e.title}
                    </button>
                  ) : (
                    e.title
                  )}
                </p>
                <p className="text-muted-foreground">
                  {INTEL_STAGE_LABEL[e.stage]} · {new Date(e.at).toLocaleDateString("zh-CN")}
                  {!e.accepted && e.rejectReason && <span className="text-warning"> · {e.rejectReason}</span>}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </article>
  )
}

export function IntelLedgerPanel({
  items,
  onOpenItem,
  onDownloadReport,
}: {
  /** 情报条目（来自 useIntelCenter 的列表） */
  items: IntelItemRow[]
  /** 点击事件标题跳转到详情 */
  onOpenItem?: (itemId: string) => void
  /** 下载日报（由页面注入实现；缺省则提示不可用） */
  onDownloadReport?: (filename: string, content: string, mime: string) => void
}) {
  const [view, setView] = useState<LedgerView>("projects")
  const [statusFilter, setStatusFilter] = useState<"" | IntelProject["status"]>("")

  // 情报条目 → 台账事件输入（映射保持薄，判定全在 intelLedger）
  const events = useMemo<IntelEventInput[]>(
    () =>
      items.map((it) => ({
        itemId: it.id,
        title: it.title,
        text: it.content_snippet || it.summary || "",
        structured: it.structured ?? null,
        publishedAt: it.published_at || it.created || "",
        url: it.url,
      })),
    [items],
  )

  const ledger = useMemo(() => buildIntelLedger(events), [events])
  const stats = useMemo(() => summarizeLedger(ledger), [ledger])
  const daily = useMemo(() => buildIntelDailyReport(ledger), [ledger])

  const filtered = useMemo(
    () => (statusFilter ? ledger.filter((p) => p.status === statusFilter) : ledger),
    [ledger, statusFilter],
  )

  const downloadDaily = () => {
    const md = renderIntelDailyMarkdown(daily)
    const filename = `招投标情报日报-${daily.date}.md`
    if (onDownloadReport) onDownloadReport(filename, md, "text/markdown;charset=utf-8")
  }

  const downloadLedgerJson = () => {
    const filename = `项目台账-${daily.date}.json`
    const payload = JSON.stringify({ generatedAt: daily.generatedAt, summary: daily.summary, projects: ledger, daily }, null, 2)
    if (onDownloadReport) onDownloadReport(filename, payload, "application/json;charset=utf-8")
  }

  return (
    <div className="space-y-3">
      {/* 数字卡：台账口径（与情报条目数不同——这里是项目数） */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="项目总数" value={stats.projectCount} />
        <StatCard label="进行中" value={stats.activeCount} tone="primary" />
        <StatCard label="已成交" value={stats.sealedCount} tone="success" />
        <StatCard label="废标" value={stats.voidedCount} />
        <StatCard label="中标金额" value={daily.summary.wonAmountSumText} tone="success" />
        <StatCard label="待人工核验" value={stats.pendingReviewCount} tone="warning" />
      </div>

      {/* 工具条 */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant={view === "projects" ? "default" : "outline"}
            onClick={() => setView("projects")}
            className="gap-1.5"
          >
            <ListTree className="h-3.5 w-3.5" />
            项目台账
          </Button>
          <Button
            type="button"
            size="sm"
            variant={view === "daily" ? "default" : "outline"}
            onClick={() => setView("daily")}
            className="gap-1.5"
          >
            <FileText className="h-3.5 w-3.5" />
            日报
          </Button>
        </div>

        {view === "projects" && (
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "" | IntelProject["status"])}
            className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
            aria-label="按状态筛选项目"
          >
            <option value="">全部状态</option>
            <option value="active">进行中</option>
            <option value="reopened">重开</option>
            <option value="voided">废标封存</option>
            <option value="sealed">已成交封存</option>
          </select>
        )}

        <div className="ml-auto flex items-center gap-1.5">
          <Button type="button" size="sm" variant="outline" onClick={downloadDaily} className="gap-1.5" disabled={!onDownloadReport}>
            <Download className="h-3.5 w-3.5" />
            下载日报 MD
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={downloadLedgerJson} className="gap-1.5" disabled={!onDownloadReport}>
            <Download className="h-3.5 w-3.5" />
            台账 JSON
          </Button>
        </div>
      </div>

      {ledger.length === 0 && (
        <p className="rounded-md border border-dashed border-border bg-card px-4 py-8 text-center text-xs text-muted-foreground">
          还没有可归并的项目。台账从情报条目按「项目编号 → 标题兜底」归并生成；
          <br />
          先去「数据源」抓取公告，或到「浏览」确认已有条目。
        </p>
      )}

      {/* 项目台账视图 */}
      {view === "projects" && filtered.length > 0 && (
        <div className="space-y-2">
          {filtered.map((p) => (
            <ProjectCard key={p.key} project={p} onOpenItem={onOpenItem} />
          ))}
        </div>
      )}

      {/* 日报视图 */}
      {view === "daily" && ledger.length > 0 && (
        <div className="space-y-3">
          <DailySection
            icon={<Clock className="h-4 w-4 text-warning" />}
            title="未来 7 天截止"
            count={daily.upcomingDeadlines.length}
            empty="无临期项目"
            rows={daily.upcomingDeadlines.map((r) => ({
              key: r.key,
              primary: r.name,
              secondary: `${r.stage}${r.buyer ? ` · ${r.buyer}` : ""}`,
              extra: r.daysToDeadline === null ? "—" : r.daysToDeadline < 0 ? `已逾期 ${-r.daysToDeadline} 天` : `${r.daysToDeadline} 天后截止`,
              tone: (r.daysToDeadline ?? 99) <= 3 ? "danger" : "warning",
              reasons: r.reasons,
            }))}
          />
          <DailySection
            icon={<AlertTriangle className="h-4 w-4 text-warning" />}
            title="需要拍板的公告"
            count={daily.needsDecision.length}
            empty="暂无需要人工判断的条目"
            rows={daily.needsDecision.map((r) => ({
              key: r.key,
              primary: r.name,
              secondary: `${r.status} / ${r.stage}`,
              extra: r.code || "无编号",
              tone: "warning",
              reasons: r.reasons,
            }))}
          />
          <DailySection
            icon={<RefreshCw className="h-4 w-4 text-muted-foreground" />}
            title="停滞告警"
            count={daily.stale.length}
            empty="无停滞项目"
            rows={daily.stale.map((r) => ({
              key: r.key,
              primary: r.name,
              secondary: `${r.stage} / ${r.status}`,
              extra: `${r.staleDays} 天无新公告`,
              tone: "muted",
              reasons: r.reasons,
            }))}
          />
        </div>
      )}
    </div>
  )
}

/** 数字卡 */
function StatCard({ label, value, tone = "muted" }: { label: string; value: number | string; tone?: "primary" | "success" | "warning" | "muted" }) {
  const toneClass =
    tone === "primary"
      ? "text-primary"
      : tone === "success"
        ? "text-success"
        : tone === "warning"
          ? "text-warning"
          : "text-foreground"
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2 shadow-sm">
      <p className="text-[10px] text-muted-foreground">{label}</p>
      <p className={`mt-0.5 text-base font-semibold tabular-nums ${toneClass}`}>{value}</p>
    </div>
  )
}

/** 日报区块（三块共用同一渲染，避免各写一套） */
function DailySection({
  icon,
  title,
  count,
  empty,
  rows,
}: {
  icon: React.ReactNode
  title: string
  count: number
  empty: string
  rows: {
    key: string
    primary: string
    secondary: string
    extra: string
    tone: "danger" | "warning" | "muted"
    reasons: string[]
  }[]
}) {
  return (
    <section className="rounded-lg border border-border bg-card p-3 shadow-sm">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
        {icon}
        {title}
        <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">{count}</span>
      </h3>
      {rows.length === 0 ? (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <CheckCircle2 className="h-3 w-3 text-success" />
          {empty}
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-border/60">
          {rows.map((r) => (
            <li key={r.key} className="py-1.5 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate text-xs text-foreground" title={r.primary}>
                  {r.primary}
                </span>
                <span
                  className={`shrink-0 text-[10px] tabular-nums ${r.tone === "danger" ? "text-destructive" : r.tone === "warning" ? "text-warning" : "text-muted-foreground"}`}
                >
                  {r.extra}
                </span>
              </div>
              <p className="text-[10px] text-muted-foreground">
                {r.secondary}
                {r.reasons.length > 0 && <span> · {r.reasons.join("；")}</span>}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
