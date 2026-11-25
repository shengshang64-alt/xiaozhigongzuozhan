import { useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "react-router-dom"
import * as HoverCard from "@radix-ui/react-hover-card"
import { ChevronDown, ChevronRight, Copy, Inbox, Info, LayoutGrid, Loader2, Plus, RefreshCw, SlidersHorizontal, Star, Table2 } from "lucide-react"
import { copyTextToClipboard } from "@/lib/clipboard"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { CostConfirmDialog } from "@/components/rh/CostConfirmDialog"
import { PageHeader } from "@/components/shell/PageHeader"
import { AiHotPage } from "@/pages/AiHot/AiHotPage"
import { useAiHot } from "@/pages/AiHot/useAiHot"
import { IntelToolbar } from "@/components/intel-center/IntelToolbar"
import { IntelStatsRow } from "@/components/intel-center/IntelStatsRow"
import { IntelHeadlines } from "@/components/intel-center/IntelHeadlines"
import { IntelSubtabs } from "@/components/intel-center/IntelSubtabs"
import { IntelBrowseRow } from "@/components/intel-center/IntelBrowseRow"
import { IntelDailyBrief } from "@/components/intel-center/IntelDailyBrief"
import { IntelDetailPanel } from "@/components/intel-center/IntelDetailPanel"
import { ManualEntryDialog } from "@/components/intel-center/ManualEntryDialog"
import { CleanupIrrelevantDialog } from "@/components/intel-center/CleanupIrrelevantDialog"
import { PrefsDialog } from "@/components/intel-center/PrefsDialog"
import { SourceManagerPanel } from "@/components/intel-center/SourceManagerPanel"
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable"
import { localDateStamp } from "@/lib/dateStamp"
import { triggerBlobDownload } from "@/lib/download"
import { ITEM_STATUS_LABEL, SOURCE_TYPE_LABEL, type IntelItemRow, type IntelSourceType, type IntelListSortKey, type useIntelCenter } from "./useIntelCenter"
import { parseIntelTab, type IntelTab } from "./intelTabs"
import { summarizeSourceHealth, type HeadlineColumnKey } from "./intelTopics"
import { shouldScrollDetailIntoView } from "./detailScroll"
import { describeAutoFetch, describeWaitForNextRound } from "./intelAutoFetchCopy"
// 2026-11-17：项目台账（对标《招投标信息雷达》——以项目为主体聚合公告生命周期）
import { IntelLedgerPanel } from "@/components/intel-center/IntelLedgerPanel"

// UX-R2: 情报中心 已按 docs/ux-review-2026-11 修复 2026-11-07
// （双模式：待办（默认，仅待确认大卡 + 实心确认 + 滑出动画）/ 浏览（紧凑行 + 表格）；
//   指标卡语义化可点击；数据源说明收进 ⓘ 弹层；筛选收敛为一行 + 高级筛选抽屉；
//   操作分层：确认实心主按钮，AI 打标/忽略/标线索/原文收 ⋯ 菜单）
//
// UX-v2（2026-11-11）：按 prototype/intel/ 拆五个屏内 Tab（?tab= 切换，口径见 intelTabs.ts）——
// 审阅 / 浏览 / 详情 / 行业前沿 / 数据源。原「待办/浏览」双模式 pill 对应前两个 Tab；
// 详情升独立屏（整屏阅读）；行业前沿收编 /ai-hot（同一组件共用数据，两入口一套 UI）；
// 数据源把右栏「信息源状态」块收拢成屏。零能力丢失，只在 Tab 间重新归位。

// 筛选行片组（与原 IntelFilterRail 同口径；rail 组件保留作回滚，不再挂载）
const TYPE_ITEMS: { key: "all" | IntelSourceType; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "policy", label: "政策" },
  { key: "bid", label: "招标中标" },
  { key: "competitor", label: "竞品" },
  { key: "media", label: "行业媒体" },
  // t137：隐藏 item_type=tech 的「行业前沿」chip（后端白名单不认 tech，点了等于不过滤）
]

const STATUS_ITEMS: { key: "active" | "pending" | "confirmed" | "ignored"; label: string }[] = [
  { key: "pending", label: "待确认" },
  { key: "confirmed", label: "已确认" },
  { key: "ignored", label: "已忽略" },
  { key: "active", label: "进行中" },
]
const SINCE_ITEMS: { key: "all" | "7" | "30"; label: string }[] = [
  { key: "7", label: "近 7 天" },
  { key: "30", label: "近 30 天" },
  { key: "all", label: "全部时间" },
]
function chipClass(on: boolean): string {
  return on
    ? "rounded-full border border-primary bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary transition-colors"
    : "rounded-full border border-border bg-card px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
}

/** UX-v2：「行业前沿」Tab 内容 = /ai-hot 同一页面组件（共用 hook 与数据，仅本 Tab 挂载时首拉） */
function IndustryTab() {
  const vm = useAiHot()
  return <AiHotPage {...vm} />
}

export function IntelCenterPage(p: ReturnType<typeof useIntelCenter>) {
  const enabledCount = p.sources.filter((s) => s.enabled).length
  const errorCount = p.sources.filter((s) => s.last_status === "error").length
  // R3 · D4「情报关页即停」：抓取只在页面打开时进行，界面必须如实说清楚（原句「后台定时抓取
  // 为尽力而为」会让用户以为服务端在跑）。跟踪可见性，暂停/恢复时文案也要跟着变。
  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === "undefined" ? true : document.visibilityState === "visible",
  )
  useEffect(() => {
    const onVis = () => setPageVisible(document.visibilityState === "visible")
    document.addEventListener("visibilitychange", onVis)
    return () => document.removeEventListener("visibilitychange", onVis)
  }, [])
  const autoFetchCopy = describeAutoFetch({ pageVisible })
  const waitNextRoundCopy = describeWaitForNextRound({ pageVisible })
  const [aiHelpOpen, setAiHelpOpen] = useState(false)

  // R237 情报「表格」视图：卡片/表格切换，表格便于横向比对与排序（复用 DataTable）
  // UX-v2：intelView 只在「浏览」Tab 生效（rows=紧凑行 / table=表格）；「审阅」Tab 固定大卡片
  const [intelView, setIntelView] = useState<"rows" | "table">("rows")
  // UX-v2：原「待办/浏览」双模式 pill 升级为五 Tab（?tab=，口径见 intelTabs.ts）——
  // 审阅=原待办模式、浏览=原浏览模式；详情/行业前沿/数据源各自成屏
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = parseIntelTab(searchParams.get("tab"))
  const goTab = (next: IntelTab) => setSearchParams(next === "review" ? {} : { tab: next }, { replace: true })
  const viewMode: "todo" | "browse" = tab === "browse" ? "browse" : "todo"
  const sourceHealth = summarizeSourceHealth(p.sources)
  const openHeadlineAll = (key: HeadlineColumnKey) => {
    p.handleTypeTab(key)
    p.handleSinceChange("30")
    p.handleStatusTab("active")
    goTab("browse")
  }
  const openRecentPending = () => {
    p.handleTypeTab("all")
    p.handleStatusTab("pending")
    p.handleSinceChange("7")
    goTab("browse")
  }
  const openDeadlineBids = () => {
    p.handleTypeTab("bid")
    p.handleStatusTab("active")
    p.handleSinceChange("all")
    goTab("browse")
  }
  const remainingPending = Math.max(0, p.highlightPendingCount - p.dailyWork.top.length)
  // UX-R2：高级筛选抽屉（时间/标签/地区/来源/排序收拢）
  const [advancedOpen, setAdvancedOpen] = useState(false)
  // UX-R2：指标卡「待我确认」计数探针随页面挂载刷新一次
  useEffect(() => {
    void p.refreshPendingTotal()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 2026-11-04（审计 P1）：1024–1279px 是两栏布局，详情面板被挤到整张列表下方，
  // 点卡片后详情确实渲染了但**视口毫无变化**（列表几十条卡片，详情在几屏之外），
  // 用户以为「点了没反应」。窄布局下打开详情即把详情区滚进视口。
  const detailRef = useRef<HTMLElement | null>(null)
  const hasDetail = p.detailItem != null
  useEffect(() => {
    if (!shouldScrollDetailIntoView(typeof window === "undefined" ? 0 : window.innerWidth, hasDetail)) return
    // 等详情真正挂载完再滚（同一帧里 ref 可能还是空的）
    const id = window.requestAnimationFrame(() => {
      detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
    })
    return () => window.cancelAnimationFrame(id)
  }, [hasDetail, p.detailItem?.id])

  const isStarred = p.isStarred
  const intelColumns = useMemo<DataTableColumn<IntelItemRow>[]>(
    () => [
      { key: "star", header: "收藏", width: "52px", align: "center", render: (r) => (isStarred(r.id) ? <Star className="mx-auto h-3.5 w-3.5 text-warning" fill="currentColor" /> : <span className="text-muted-foreground/40">—</span>) },
      { key: "title", header: "标题", sortAccessor: (r) => r.title, render: (r) => <span className="line-clamp-1 font-medium text-foreground">{r.title}</span> },
      { key: "type", header: "类型", width: "88px", sortAccessor: (r) => r.item_type, render: (r) => SOURCE_TYPE_LABEL[r.item_type] ?? "-" },
      { key: "region", header: "地区", width: "84px", sortAccessor: (r) => r.region, render: (r) => r.region || "-" },
      { key: "source", header: "来源", sortAccessor: (r) => r.source_name, render: (r) => <span className="line-clamp-1 text-muted-foreground">{r.source_name}</span> },
      { key: "status", header: "状态", width: "72px", sortAccessor: (r) => r.my_status || r.item_status, render: (r) => ITEM_STATUS_LABEL[r.my_status || r.item_status] ?? "-" },
      { key: "published", header: "发布", width: "104px", sortAccessor: (r) => r.published_at, render: (r) => (r.published_at ? localDateStamp(new Date(r.published_at)) : "-") },
    ],
    [isStarred],
  )


  return (
    <div className="animate-in fade-in duration-500 text-foreground">
      <IntelToolbar
        modelOptions={p.modelOptions}
        selectedModelKey={p.selectedModelKey}
        onSelectModel={p.handleSelectModel}
        onOpenSources={p.openSourcesPanel}
        onOpenEntry={p.openEntryDialog}
        onOpenCleanup={p.openCleanupPreview}
        onOpenPrefs={p.openPrefsDialog}
        cleanupBusy={p.cleanupBusy}
        onExport={p.exportItems}
        exportCount={p.itemList.length}
        batchMode={p.batchMode}
        batchBusy={p.batchBusy}
        onToggleBatch={p.toggleBatchMode}
        onWeeklyReport={p.generateWeeklyReport}
        reportLoading={p.reportLoading}
      />

      <main className="pb-10">
        <PageHeader
          title="情报中心"
          desc="政策动态、竞品动向、招标中标、行业媒体四类医疗信息化情报聚合，公共情报全员共享，确认/忽略/收藏每人独立"
        />

        {/* UX-v2：五屏 SubTab（审阅=原待办模式；浏览=原浏览模式；详情/行业前沿/数据源各自成屏） */}
        <IntelSubtabs active={tab} />

        {tab === "review" ? (
          <>
            <div className="mb-4">
              <IntelHeadlines
                columns={p.headlineColumns}
                onOpenDetail={p.openDetail}
                onViewAll={openHeadlineAll}
              />
            </div>
            <IntelStatsRow
              pendingRecentTotal={p.pendingRecentTotal}
              pendingTotal={p.pendingTotal}
              deadlineBidCount={p.deadlineBidCount}
              deadlineKnown={p.deadlineBidCount > 0}
              enabledCount={sourceHealth.enabledCount}
              sourceCount={sourceHealth.sourceCount}
              enabledErrorCount={sourceHealth.enabledErrorCount}
              silentEmptyCount={sourceHealth.silentEmptyCount}
              onOpenTodo={openRecentPending}
              onOpenDeadlines={openDeadlineBids}
              onOpenSources={() => goTab("sources")}
            />
          </>
        ) : null}

        {/* UX-v2：数据源与抓取说明收进「数据源」Tab（原首页 ⓘ 弹层与状态块一并归位） */}
        {tab === "sources" ? (
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <HoverCard.Root>
              <HoverCard.Trigger asChild>
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground shadow-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <Info className="h-3.5 w-3.5 text-primary" />
                  数据源与抓取说明
                </button>
              </HoverCard.Trigger>
              <HoverCard.Portal>
                <HoverCard.Content side="bottom" align="start" sideOffset={6} className="z-50 w-[26rem] rounded-lg border border-border bg-card p-4 shadow-lg animate-in fade-in zoom-in-95 duration-200">
                  <p className="text-xs leading-relaxed text-foreground">
                    <RefreshCw className="mr-1 inline h-3.5 w-3.5 text-primary" />
                    {autoFetchCopy}
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{waitNextRoundCopy}</p>
                  <p className="mt-2 text-xs text-muted-foreground">情报来源为公开网站，仅供售前参考；抓取失败的源请结合手动录入使用。</p>
                </HoverCard.Content>
              </HoverCard.Portal>
            </HoverCard.Root>
            <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
              启用源 {enabledCount}/{p.sources.length}
            </span>
            <span className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
              当前筛选 {p.totalItems} 条
            </span>
          </div>
        ) : null}

        {/* UX-v2：筛选收敛——一行主筛选（类型 / 状态 / 搜索）+「高级筛选」抽屉（时间 / 标签 / 地区 / 来源 / 排序）；
            原左筛选栏（IntelFilterRail）与中部筛选行（IntelFilterBar）合并于此，两套并存的问题消除。
            UX-v2 起筛选只属「浏览」Tab：审阅队列固定只看待确认，不需要筛选。 */}
        {tab === "browse" ? (
        <section className="mb-4 rounded-lg border border-border bg-card p-3 shadow-md">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-muted-foreground">类型</span>
            {TYPE_ITEMS.map((it) => (
              <button key={it.key} type="button" onClick={() => p.handleTypeTab(it.key)} className={chipClass(p.typeTab === it.key)}>
                {it.label}
              </button>
            ))}
            <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
            <span className="text-[11px] font-semibold text-muted-foreground">状态</span>
            {STATUS_ITEMS.map((it) => (
              <button
                key={it.key}
                type="button"
                onClick={() => p.handleStatusTab(it.key)}
                className={chipClass(p.statusTab === it.key)}
                title="按你自己的确认状态筛选，不影响其他成员"
              >
                {it.label}
              </button>
            ))}
            <div className="relative ml-auto min-w-52 flex-1 sm:max-w-xs">
              <input
                value={p.searchInput}
                onChange={(ev) => p.setSearchInput(ev.target.value)}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter") p.submitSearch()
                }}
                placeholder="搜索标题、摘要或正文…"
                aria-label="搜索情报"
                className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              />
            </div>
            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              aria-expanded={advancedOpen}
              className={`inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm font-medium shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                advancedOpen || p.sinceRange !== "all" || p.activeTag || p.regionFilter !== "all" || p.sourceFilter !== "all"
                  ? "border-primary/50 bg-primary/10 text-primary"
                  : "border-border bg-card text-card-foreground hover:bg-secondary"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              高级筛选
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${advancedOpen ? "rotate-180" : ""}`} />
            </button>
          </div>
          {advancedOpen ? (
            <div className="mt-3 grid gap-3 border-t border-border pt-3 lg:grid-cols-[auto_auto_1fr]">
              <div>
                <p className="mb-1.5 text-[11px] font-semibold text-muted-foreground">时间范围</p>
                <div className="flex flex-wrap gap-1.5">
                  {SINCE_ITEMS.map((it) => (
                    <button key={it.key} type="button" onClick={() => p.handleSinceChange(it.key)} className={chipClass(p.sinceRange === it.key)}>
                      {it.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="mb-1.5 text-[11px] font-semibold text-muted-foreground">标签</p>
                <div className="flex max-w-md flex-wrap gap-1.5">
                  {p.allTags.length === 0 ? (
                    <span className="text-xs text-muted-foreground">暂无标签（AI 打标后出现）</span>
                  ) : (
                    p.allTags.slice(0, 16).map((tag) => (
                      <button key={tag} type="button" onClick={() => p.handleTagClick(tag)} className={chipClass(p.activeTag === tag)}>
                        {tag}
                      </button>
                    ))
                  )}
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <select
                  value={p.regionFilter}
                  onChange={(ev) => p.handleRegionFilter(ev.target.value)}
                  title="按情报涉及的区域筛选"
                  aria-label="按地区筛选"
                  className="h-9 self-end rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {p.regionOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <select
                  value={p.sourceFilter}
                  onChange={(ev) => p.handleSourceFilter(ev.target.value)}
                  title="按信息源筛选"
                  aria-label="按信息源筛选"
                  className="h-9 max-w-52 self-end rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {p.sourceOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-2 self-end">
                  <select
                    value={p.listSortKey}
                    onChange={(ev) => p.setListSortKey(ev.target.value as IntelListSortKey)}
                    title="列表排序口径（关注项始终置顶）"
                    aria-label="列表排序"
                    className="h-9 max-w-36 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <option value="published">按发布时刻</option>
                    <option value="added">按加入时刻</option>
                    <option value="title">按标题</option>
                  </select>
                  <button
                    type="button"
                    onClick={p.clearFilters}
                    className="h-9 rounded-md border border-border px-3 text-sm text-muted-foreground transition-colors hover:bg-secondary hover:text-secondary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    清空
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </section>
        ) : null}

        {/* UX-v2：审阅 / 浏览 双栏（队列或列表 + 右侧审阅面板与收藏）；详情/行业前沿/数据源各自成屏 */}
        {tab === "review" || tab === "browse" ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
          <section className="min-w-0 space-y-4">
            {tab === "review" ? (
            <IntelDailyBrief
              work={p.dailyWork}
              onOpenDetail={p.openDetail}
              onConfirm={p.confirmItem}
              onIgnore={p.ignoreItem}
            />
            ) : null}

            {/* UX-R2：循环 12 存量不相关情报引导横幅（原位保留） */}
            {p.cleanupSuggested && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 animate-in fade-in duration-300">
                <span className="min-w-0 flex-1 text-xs leading-relaxed text-card-foreground">
                  检测到 {p.cleanupInfo?.count ?? 0} 条与医疗软件信息化行业无关的存量采集内容（机械加工、航空、遥感等跨行业条目）；清理只删采集条目，手动录入不受影响，新采集已按行业口径自动过滤
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void p.openCleanupPreview()}
                    className="rounded-md border border-warning/50 bg-card px-2.5 py-1 text-xs font-medium text-warning shadow-sm transition-colors hover:bg-warning/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warning"
                  >
                    查看并清理
                  </button>
                  <button
                    type="button"
                    onClick={p.dismissCleanupSuggested}
                    className="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-card-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    暂不处理
                  </button>
                </span>
              </div>
            )}

            {/* 循环 10 小改 2：批量操作条（批量态显示） */}
            {p.batchMode && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 animate-in fade-in duration-300">
                <span className="text-xs font-medium text-primary">已选 {p.batchSelectedIds.length} 条</span>
                <button
                  type="button"
                  disabled={p.batchBusy || p.batchSelectedIds.length === 0}
                  onClick={() => void p.batchSetStatus("confirmed")}
                  className="rounded-md border border-primary/40 bg-card px-2.5 py-1 text-xs font-medium text-primary shadow-sm transition-colors hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  批量确认
                </button>
                <button
                  type="button"
                  disabled={p.batchBusy || p.batchSelectedIds.length === 0}
                  onClick={() => void p.batchSetStatus("ignored")}
                  className="rounded-md border border-border bg-card px-2.5 py-1 text-xs text-card-foreground shadow-sm transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  批量忽略
                </button>
                <button
                  type="button"
                  disabled={p.batchBusy || p.batchSelectedIds.length === 0}
                  onClick={() => void p.batchToggleStar()}
                  className="rounded-md border border-border bg-card px-2.5 py-1 text-xs text-card-foreground shadow-sm transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  批量收藏 / 取消
                </button>
                <button
                  type="button"
                  disabled={p.batchBusy || p.batchSelectedIds.length === 0}
                  onClick={p.aiTagBatch}
                  title="对选中情报调用 AI 生成摘要与标签（会计费）"
                  className="rounded-md border border-primary/40 bg-card px-2.5 py-1 text-xs font-medium text-primary shadow-sm transition-colors hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  批量 AI 增强
                </button>
                <button
                  type="button"
                  disabled={p.batchBusy}
                  onClick={p.clearBatchSelect}
                  className="ml-auto rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-card-foreground disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  取消选择
                </button>
              </div>
            )}

            {viewMode === "todo" ? (
              /* t137：去掉与今日工作重复的待确认大卡片，改成一行入口去浏览处理 */
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-4 py-3 shadow-md">
                <p className="text-sm text-foreground">
                  {remainingPending > 0
                    ? `今日必看之外，近 30 天还有 ${remainingPending} 条未处理`
                    : "近 30 天待分诊已包含在今日工作里"}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    p.handleTypeTab("all")
                    p.handleStatusTab("pending")
                    p.handleSinceChange("30")
                    goTab("browse")
                  }}
                >
                  还有 {remainingPending} 条未处理 → 去浏览处理
                </Button>
              </div>
            ) : (
              <>
                {/* UX-R2：浏览模式——紧凑行式列表（约 64px/行），保留表格视图切换 */}
                <div className="flex items-center justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => setIntelView("rows")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                      intelView === "rows"
                        ? "bg-primary/10 font-medium text-primary"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    紧凑行
                  </button>
                  <button
                    type="button"
                    onClick={() => setIntelView("table")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                      intelView === "table"
                        ? "bg-primary/10 font-medium text-primary"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Table2 className="h-3.5 w-3.5" />
                    表格
                  </button>
                </div>

                {p.batchMode ? (
                  <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                    批量勾选在「待办模式」的大卡片上进行（每张卡片左上角有勾选框）——当前处于浏览模式，只做浏览与查看
                  </p>
                ) : null}

                {p.itemsLoading && p.displayItems.length === 0 ? (
                  <div className="flex items-center justify-center gap-2 rounded-lg border border-border bg-card py-16 text-sm text-muted-foreground shadow-md">
                    <Loader2 className="h-4 w-4 animate-spin text-primary" />
                    正在加载情报…
                  </div>
                ) : p.displayItems.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border bg-card py-16 text-center shadow-md">
                    <Inbox className="h-8 w-8 text-muted-foreground" />
                    <p className="text-sm font-medium text-foreground">当前筛选条件下暂无情报</p>
                    <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
                      {waitNextRoundCopy}也可以到信息源管理里添加更对口的信息源，或手动录入你掌握的情报。
                    </p>
                    <div className="mt-1 flex gap-2">
                      <button
                        type="button"
                        onClick={p.openSourcesPanel}
                        className="rounded-md border border-border px-3.5 py-2 text-sm text-card-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        管理信息源
                      </button>
                      <button
                        type="button"
                        onClick={p.openEntryDialog}
                        className="flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground shadow-sm transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <Plus className="h-4 w-4" />
                        手动录入
                      </button>
                    </div>
                  </div>
                ) : intelView === "table" ? (
                  <DataTable<IntelItemRow>
                    columns={intelColumns}
                    rows={p.displayItems}
                    getRowId={(r) => r.id}
                    onRowClick={p.openDetail}
                    selectedRowId={p.detailItem?.id ?? null}
                    initialSort={{ key: "published", dir: "desc" }}
                    caption="情报列表表格视图"
                  />
                ) : (
                  <div className="overflow-hidden rounded-lg border border-border bg-card shadow-md">
                    {p.displayItems.map((item) => (
                      <IntelBrowseRow
                        key={item.id}
                        item={item}
                        starred={p.isStarred(item.id)}
                        focused={p.isItemFocused(item)}
                        onOpenDetail={p.openDetail}
                        onToggleStar={p.toggleStar}
                      />
                    ))}
                  </div>
                )}
              </>
            )}

            {p.hasMore && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={p.loadMore}
                  disabled={p.itemsLoading}
                  className="inline-flex items-center gap-1 rounded-md border border-primary/40 px-3 py-1.5 text-xs font-medium text-primary shadow-sm transition-colors hover:bg-primary/10 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {p.itemsLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                  加载更多情报
                </button>
              </div>
            )}
          </section>

          <aside ref={detailRef} className="scroll-mt-24 space-y-4">
            <div className="lg:sticky lg:top-[7.5rem] lg:max-h-[calc(100vh-9rem)] space-y-4">
              {p.detailItem ? (
                <>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => goTab("detail")}
                      className="text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      全屏阅读
                    </button>
                  </div>
                  <IntelDetailPanel
                    item={p.detailItem}
                    starred={p.isStarred(p.detailItem.id)}
                    aiTagging={p.aiTagging(p.detailItem.id)}
                    lead={p.isLead(p.detailItem.id)}
                    onClose={p.closeDetail}
                    onConfirm={p.confirmItem}
                    onIgnore={p.ignoreItem}
                    onAiTag={p.aiTagItem}
                    onToggleStar={p.toggleStar}
                    onToggleLead={p.toggleLead}
                    onCreateBidTask={p.createBidTask}
                    onConvertToOpp={p.convertToOpportunity}
                    onSaveStructured={p.saveStructured}
                  />
                </>
              ) : (
                <div className="rounded-lg border border-border bg-card p-4 shadow-md">
                  <h2 className="text-sm font-semibold text-foreground">本周要点 / 临期</h2>
                  <p className="mt-1 text-[11px] text-muted-foreground">未选中条目时显示要点，不再留空详情</p>
                  {p.dailyWork.top.length === 0 ? (
                    <p className="mt-3 text-xs text-muted-foreground">近 30 天暂无必看要点</p>
                  ) : (
                    <ul className="mt-3 space-y-2">
                      {p.dailyWork.top.slice(0, 5).map((item) => (
                        <li key={item.id}>
                          <button type="button" onClick={() => p.openDetail(item)} className="line-clamp-2 text-left text-xs font-medium text-foreground hover:text-primary">
                            {item.title}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <h3 className="mt-4 text-xs font-semibold text-muted-foreground">临期招标</h3>
                  {p.dailyWork.deadlines.length === 0 ? (
                    <p className="mt-2 text-xs text-muted-foreground">未抽到 7 天内截止日，可在更多操作里用「修复数据」补齐</p>
                  ) : (
                    <ul className="mt-2 space-y-2">
                      {p.dailyWork.deadlines.slice(0, 5).map((item) => (
                        <li key={item.id}>
                          <button type="button" onClick={() => p.openDetail(item)} className="line-clamp-2 text-left text-xs font-medium text-foreground hover:text-primary">
                            {item.title}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-border bg-card p-4 shadow-md">
              <h2 className="text-sm font-semibold text-foreground">我的收藏</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                已收藏 {p.starredIds.length} 条情报。在情报卡片或详情里点星标即可收藏。
              </p>
            </div>

            <div className="rounded-lg border border-dashed border-border bg-card p-4 shadow-md">
              <button
                type="button"
                aria-expanded={aiHelpOpen}
                onClick={() => setAiHelpOpen((v) => !v)}
                className="flex w-full items-center gap-1.5 text-left"
              >
                {aiHelpOpen ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />}
                <h2 className="text-sm font-semibold text-foreground">AI 摘要打标</h2>
              </button>
              {aiHelpOpen && (
                <>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    对感兴趣的条目点「AI 摘要打标」，AI 会生成不超过 120 字的售前视角摘要，并自动判定情报类型、地区与标签。
                  </p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    当前模型来源：{p.modelOptions.length > 0 ? "可在页内工具栏切换" : "平台默认模型"}
                  </p>
                </>
              )}
            </div>

            <p className="px-1 text-xs leading-relaxed text-muted-foreground">
              情报来源为公开网站，仅供售前参考；抓取失败的源请结合手动录入使用
            </p>
          </aside>
        </div>
        ) : tab === "detail" ? (
          /* UX-v2：详情独立屏——整屏阅读当前打开的这条情报（审阅/浏览里仍是右栏面板） */
          p.detailItem ? (
            <div className="mx-auto max-w-3xl pb-10">
              <IntelDetailPanel
                item={p.detailItem}
                starred={p.isStarred(p.detailItem.id)}
                aiTagging={p.aiTagging(p.detailItem.id)}
                lead={p.isLead(p.detailItem.id)}
                onClose={p.closeDetail}
                onConfirm={p.confirmItem}
                onIgnore={p.ignoreItem}
                onAiTag={p.aiTagItem}
                onToggleStar={p.toggleStar}
                onToggleLead={p.toggleLead}
                onCreateBidTask={p.createBidTask}
                onConvertToOpp={p.convertToOpportunity}
                onSaveStructured={p.saveStructured}
              />
            </div>
          ) : (
            <div className="mx-auto mt-10 max-w-md rounded-lg border border-dashed border-border bg-card px-6 py-10 text-center shadow-md">
              <Info className="mx-auto h-8 w-8 text-muted-foreground/60" />
              <h2 className="mt-3 text-sm font-semibold text-card-foreground">还没有打开的情报</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                在「审阅」或「浏览」里点开一条情报（右侧面板），再用本屏整屏细读；关键实体、原文快照与转商机/建标书任务都在。
              </p>
              <div className="mt-4 flex items-center justify-center gap-2">
                <Button size="sm" variant="outline" onClick={() => goTab("review")} className="border-border text-card-foreground hover:bg-secondary">
                  去审阅
                </Button>
                <Button size="sm" onClick={() => goTab("browse")} className="bg-primary text-primary-foreground hover:bg-primary/90">
                  去浏览
                </Button>
              </div>
            </div>
          )
        ) : tab === "ledger" ? (
          /* 2026-11-17：项目台账屏 —— 以项目为主体（而非单条情报），聚合公告生命周期。
             判定全在 intelLedger.ts（纯函数、已单测），本屏只做呈现与导出。 */
          <div className="pb-10">
            <IntelLedgerPanel
              items={p.itemList}
              onOpenItem={(id) => {
                const it = p.itemList.find((x) => x.id === id)
                if (it) {
                  p.openDetail(it)
                  goTab("detail")
                }
              }}
              onDownloadReport={(filename, content, mime) => {
                triggerBlobDownload(new Blob([content], { type: mime }), filename)
              }}
            />
          </div>
        ) : tab === "industry" ? (
          /* UX-v2：行业前沿收编 /ai-hot——同一组件共用同一份数据与 UI，两个入口不再两套界面
             （hook 只在本 Tab 挂载时才首拉，不给情报中心其他屏添请求） */
          <div className="pb-10">
            <IndustryTab />
          </div>
        ) : (
          /* UX-v2：数据源屏——源状态全量 + 抓取说明 + 管理入口（增删/抓取/重试在既有弹窗内） */
          <div className="pb-10">
            <div className="rounded-lg border border-border bg-card shadow-md">
              <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
                <h2 className="text-sm font-semibold text-foreground">信息源状态</h2>
                <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
                  启用 {enabledCount} / 共 {p.sources.length}
                </span>
                {errorCount > 0 && (
                  <span className="rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-medium text-destructive">
                    {errorCount} 个异常
                  </span>
                )}
                <div className="ml-auto flex items-center gap-2">
                  {errorCount > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={p.retryingFailed}
                      onClick={() => void p.retryFailedSources()}
                      className="h-7 border-destructive/40 px-2 text-xs text-destructive hover:bg-destructive/10"
                    >
                      {p.retryingFailed ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}
                      重试失败源
                    </Button>
                  )}
                  <Button type="button" size="sm" onClick={p.openSourcesPanel} className="h-7 bg-primary px-2 text-xs text-primary-foreground hover:bg-primary/90">
                    <Plus className="mr-1 h-3 w-3" />
                    管理信息源
                  </Button>
                </div>
              </header>
              {p.sourcesLoading ? (
                <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  正在加载数据源…
                </div>
              ) : p.sources.length === 0 ? (
                <p className="px-4 py-10 text-center text-xs text-muted-foreground">
                  还没有配置任何信息源——点右上「管理信息源」添加，或先用「手动录入」顶上。
                </p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {p.sources.map((source) => (
                    <li key={source.id} className="flex items-center gap-2 px-4 py-2.5 text-sm">
                      <span
                        title={source.last_status === "error" ? "最近一次抓取失败" : source.enabled ? "已启用" : "已停用"}
                        className={
                          source.last_status === "error"
                            ? "h-2 w-2 shrink-0 rounded-full bg-destructive"
                            : source.enabled
                              ? "h-2 w-2 shrink-0 rounded-full bg-primary"
                              : "h-2 w-2 shrink-0 rounded-full bg-border"
                        }
                      />
                      <span className="min-w-0 flex-1 truncate text-card-foreground">{source.source_name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{SOURCE_TYPE_LABEL[source.source_type] ?? ""}</span>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${source.enabled ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>
                        {source.enabled ? "启用中" : "已停用"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <p className="mt-4 px-1 text-xs leading-relaxed text-muted-foreground">
              <RefreshCw className="mr-1 inline h-3.5 w-3.5 text-primary" />
              {autoFetchCopy}
              {waitNextRoundCopy}
              情报来源为公开网站，仅供售前参考；抓取失败的源请结合手动录入使用。源的新增 / 立即抓取 / 富化在「管理信息源」弹窗内。
            </p>
          </div>
        )}
      </main>

      {/* 重构轮：AI 情报周报弹窗 */}
      <Dialog open={p.reportOpen} onOpenChange={(open) => { if (!open) p.closeReport() }}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-hidden p-0">
          <DialogHeader className="border-b border-border px-5 py-3.5">
            <DialogTitle className="flex items-center gap-2 text-base">
              AI 情报周报
              {p.reportLoading && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
            </DialogTitle>
            <DialogDescription className="text-xs">基于近 7 天高分待办、临期与已确认情报由 AI 汇总生成，发布前请人工核对</DialogDescription>
          </DialogHeader>
          <div className="max-h-[55vh] overflow-y-auto px-5 py-4">
            {p.reportLoading && !p.reportText ? (
              <div className="space-y-2.5">
                {[86, 64, 92, 70, 58].map((w, i) => (
                  <div key={i} className="h-3.5 animate-pulse rounded bg-muted" style={{ width: `${w}%` }} />
                ))}
                <p className="pt-2 text-xs text-muted-foreground">正在汇总近 7 天情报并生成周报…</p>
              </div>
            ) : (
              <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-foreground">{p.reportText}</pre>
            )}
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!p.reportText || p.reportLoading}
              onClick={() => {
                void copyTextToClipboard(p.reportText, {
                  successMessage: "周报已复制到剪贴板",
                  errorMessage: "复制失败，请手动选择文本",
                })
              }}
            >
              <Copy className="mr-1.5 h-3.5 w-3.5" />
              复制周报
            </Button>
            <Button type="button" size="sm" disabled={p.reportLoading} onClick={p.generateWeeklyReport}>
              {p.reportLoading ? "生成中…" : "重新生成"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <ManualEntryDialog
        open={p.entryDialogOpen}
        title={p.entryTitle}
        onTitle={p.setEntryTitle}
        url={p.entryUrl}
        onUrl={p.setEntryUrl}
        snippet={p.entrySnippet}
        onSnippet={p.setEntrySnippet}
        itemType={p.entryType}
        onItemType={p.setEntryType}
        region={p.entryRegion}
        onRegion={p.setEntryRegion}
        saving={p.entrySaving}
        onSubmit={p.submitEntry}
        onClose={p.closeEntryDialog}
        isPublic={p.entryIsPublic}
        onIsPublic={p.setEntryIsPublic}
        fetchingUrl={p.entryFetchingUrl}
        onFetchUrl={p.fetchEntryUrl}
      />

      <CleanupIrrelevantDialog
        open={p.cleanupOpen}
        busy={p.cleanupBusy}
        info={p.cleanupInfo}
        onClose={p.closeCleanup}
        onConfirm={p.confirmCleanup}
      />

      <SourceManagerPanel
        open={p.sourcesPanelOpen}
        sources={p.sources}
        sourcesLoading={p.sourcesLoading}
        fetchingSourceId={p.fetchingSourceId}
        newName={p.newSourceName}
        onNewName={p.setNewSourceName}
        newUrl={p.newSourceUrl}
        onNewUrl={p.setNewSourceUrl}
        newType={p.newSourceType}
        onNewType={p.setNewSourceType}
        adding={p.addingSource}
        onAdd={p.addSource}
        onToggle={p.toggleSource}
        onDelete={p.deleteSource}
        onFetchNow={p.fetchSourceNow}
        retryingFailed={p.retryingFailed}
        onRetryFailed={p.retryFailedSources}
        enriching={p.enriching}
        enrichPhase={p.enrichPhase}
        onRunEnrich={p.runIntelEnrich}
        onClose={p.closeSourcesPanel}
      />

      <PrefsDialog
        open={p.prefsDialogOpen}
        prefs={p.prefs}
        sourceNames={p.prefsSourceNames}
        saving={p.prefsSaving}
        onClose={p.closePrefsDialog}
        onSave={p.savePrefs}
      />

      <CostConfirmDialog {...p.costConfirm} />
    </div>
  )
}
