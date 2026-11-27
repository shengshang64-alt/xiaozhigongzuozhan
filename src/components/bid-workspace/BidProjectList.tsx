import { useRef, useState, type ChangeEvent, type ReactNode } from "react"
import { Archive, ArchiveRestore, ArrowRight, CalendarClock, Download, FileCheck2, LayoutGrid, Loader2, MoreHorizontal, Plus, Search, Table2, Trash2, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { EmptyState } from "@/components/common/DataStates"
import { BidReviewSummary } from "./BidReviewSummary"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { useCompanyTemplates } from "@/components/common/companyTemplates"
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable"
import type { UseBidWorkspace } from "@/pages/BidWorkspace/useBidWorkspace"
import { daysUntilLocalDay, displayStageLabel, effectiveHospital, effectiveVoidStatus, isGenTargetChapter, normalizeBidScope, trashRemainDays, trashRemainLabel, type BidProjectRecord, type BidStage } from "@/pages/BidWorkspace/bidTypes"
import {
  UX_LIST_STEPS,
  UX_STEP_CIRCLE,
  archiveResultView,
  cardBarPercent,
  cardCtaLabel,
  cardFootTime,
  currentUxStep,
  draftCharCount,
  formatBudgetPhrase,
  stageBadgeClass,
  uxStepCaption,
  uxStepDone,
} from "./bidListCardModel"
import { extractTenderMeta, tenderMetaHits } from "@/pages/BidWorkspace/tenderMeta"
import { bidOpenDateDay, bidOpenDayMs } from "@/lib/bidOpenDay"
import { exportToCsv } from "@/lib/exportCsv"
import { localDateStamp } from "@/lib/dateStamp"
import { isTrulyDoneChapter } from "@/pages/BidWorkspace/chapterCompletion"

// 2026-10-20：这个「成稿章数」此前用 (c.content ?? "").trim() 判断，与编制页口径不一致。
// 编制页（useBidWorkspace 的 doneChapterCount / techChapterTotal）用的是
// isGenTargetChapter（只算当前 scope 的生成目标章，商务骨架章不计）+ isTrulyDoneChapter
// （gen_status === "done" 且无待生成小节）。两套口径并存的结果是：同一个项目，列表里显示
// 「8/20 章成稿」，点进去却写着「3/12 已生成」——用户会以为自己看错了。
// 现在统一继承编制页口径，分母也换成同一组目标章；顺带修掉原写法的一个老问题：
// 分母含商务骨架章，而表头合计只加技术章，两个数本来就对不上。
// 附带收益：新判据只看 gen_status 与小节状态，不再对每章正文调 .trim()（那会复制整串），
// 比原写法快得多。
function chapterProgress(proj: BidProjectRecord): { done: number; total: number } {
  const scope = normalizeBidScope(proj.gen_options)
  const generateDemo = proj.gen_options?.generate_demo === true
  const targets = proj.bid_chapters.filter((c) => isGenTargetChapter(c, scope, generateDemo))
  return { done: targets.filter((c) => isTrulyDoneChapter(c)).length, total: targets.length }
}

// ---------------------------------------------------------------------------
// UX-R3 S5（2026-11-08）：项目卡「卡在哪一步」一眼可见
// 原来卡片只显示「0/0 章成稿」——无大纲时这个数字既无意义也让人无从下手。
// 改为：七步微缩条（完成绿 / 当前蓝脉冲 / 未开始灰）+ 语义化状态文案。
// 数据完全由既有产物推导（与本文件 chapterProgress 及流水线 stepDone 同一套判据），零新增字段。
// ---------------------------------------------------------------------------

/** 单步完成判定：与 BidPipelineStepperEnhanced.stepDone 逐条同义（列表页不得引入组件依赖） */
function stepDoneForList(step: number, proj: BidProjectRecord): boolean {
  switch (step) {
    case 1: return (proj.tender_text ?? "").trim().length > 0
    case 2: return !!proj.parse_report
    case 3: return proj.bid_chapters.some((c) => (c.content ?? "").trim().length > 0)
    case 4: return !!proj.dup_report
    case 5: return !!proj.void_check
    case 6: return !!proj.ai_review
    case 7: return proj.stage === "archived"
    default: return false
  }
}

/** 七步微缩条：7 个小圆点横向排列 */
function StepStrip({ proj }: { proj: BidProjectRecord }) {
  const current = currentUxStep(proj, stepDoneForList)
  return (
    <span className="inline-flex items-center gap-1" aria-hidden="true">
      {UX_LIST_STEPS.map((s, i) => {
        const done = uxStepDone(s.step, proj, stepDoneForList)
        const isCurrent = s.step === current && !done
        return (
          <span key={s.step} className="inline-flex items-center">
            <span
              title={`${UX_STEP_CIRCLE[s.step]} ${s.title}：${done ? "已完成" : isCurrent ? "当前" : "未开始"}`}
              className={`h-1.5 w-1.5 rounded-full ${
                done
                  ? "bg-primary"
                  : isCurrent
                    ? "animate-pulse bg-primary ring-1 ring-primary/40"
                    : "bg-border"
              }`}
            />
            {i < UX_LIST_STEPS.length - 1 && <span className="h-px w-1 bg-border" />}
          </span>
        )
      })}
    </span>
  )
}

/**
 * 卡片底部的风险徽标（与原型 bid/list.html 一致）。
 *
 * 数据全真，逐项来自既有字段：
 *  · 废标风险 → void_check.items 里 status=risk 且未被人工改判的条数
 *  · 偏离未应答 → response_map.rows 里 response_level=unanswered 的条数
 *  · 评分点缺 → ai_review 里未被覆盖的评分项条数（无 ai_review 时不显示）
 *
 * 都为 0 时返回空数组（不显示空徽标，避免噪音）。
 */
function riskBadgesOf(proj: BidProjectRecord): { text: string; tone: "red" | "amber" | "orange" }[] {
  const out: { text: string; tone: "red" | "amber" | "orange" }[] = []

  // VoidStatus = compliant | partial | non_compliant；「风险」= non_compliant（人工改判优先）
  const voidRisks = (proj.void_check?.items ?? []).filter(
    (it) => effectiveVoidStatus(it) === "non_compliant",
  ).length
  if (voidRisks > 0) out.push({ text: `${voidRisks} 处废标风险`, tone: "red" })

  // ResponseLevel = full | partial | deviation | ""；空串 = 未填响应，等价于「未应答」
  const unanswered = (proj.response_map?.rows ?? []).filter(
    (r) => !r.response_level,
  ).length
  if (unanswered > 0) out.push({ text: `偏离表 ${unanswered} 条未应答`, tone: "orange" })

  return out
}

/**
 * 语义化成稿状态文案：
 *   无大纲 → 「待生成大纲」
 *   有大纲 → 「编写中 X/Y 章」（全部完成时「已成稿 X/Y 章」）
 * 回收站不显示进度（沿用旧口径）。
 */
function progressStatusLabel(proj: BidProjectRecord): string {
  const hasOutline = (proj.bid_outline?.length ?? 0) > 0 || proj.bid_chapters.some((c) => (c.title ?? "").trim().length > 0)
  if (!hasOutline) return "待生成大纲"
  const p = chapterProgress(proj)
  if (p.total === 0) return "待生成大纲"
  if (p.done >= p.total) return `已成稿 ${p.done}/${p.total} 章`
  return `编写中 ${p.done}/${p.total} 章`
}

type ListView = "active" | "archived" | "trash"

type BidProjectListProps = Pick<
  UseBidWorkspace,
  | "projects"
  | "projectsCapped"
  | "listLoading"
  | "searchKeyword"
  | "setSearchKeyword"
  | "openNewDialog"
  | "openProject"
  | "deleteProject"
  | "listView"
  | "setListView"
  | "recentDeleted"
  | "softDeleteProject"
  | "restoreProject"
  | "setProjectArchived"
  | "newDialogOpen"
  | "setNewDialogOpen"
  | "formProjectName"
  | "setFormProjectName"
  | "formTenderNo"
  | "setFormTenderNo"
  | "formHospital"
  | "setFormHospital"
  | "formBidOpenDate"
  | "setFormBidOpenDate"
  | "formOpportunityId"
  | "setFormOpportunityId"
  | "dialogOppOptions"
  | "oppOptionsCapped"
  | "creating"
  | "createProject"
> & {
  /**
   * 未过滤的全量项目。缺省时回退到 `projects`。
   * 列表页的数据条要按全局口径统计（不随视图/搜索变化），传它才有意义。
   */
  allProjects?: BidProjectRecord[]
}

const STAGE_BADGE: Record<BidStage, string> = {
  pending_parse: "bg-muted text-muted-foreground",
  composing: "bg-primary/10 text-primary",
  checking: "bg-warning/10 text-warning",
  evaluated: "bg-primary/10 text-primary",
  archived: "bg-muted text-muted-foreground",
}

/**
 * P0-1：开标日的排序键。
 * 原来两处直接拿 `bid_open_date` 原始串比字符串——库里混存 `2026-12-01` 与
 * `2026-12-01 00:00:00.000Z` 两种形态，同一天的项目会被排成两段，跨月时更会排错。
 * 统一取本地零点毫秒比较；无法识别的值返回 undefined，由 sortRows 恒排末尾。
 */
function openDaySortKey(proj: BidProjectRecord): number | undefined {
  const ms = bidOpenDayMs(proj.bid_open_date)
  return Number.isNaN(ms) ? undefined : ms
}

function CountdownChip({ dateStr }: { dateStr: string }) {
  const days = daysUntilLocalDay(dateStr)
  if (days === null) return null
  if (days < 0) {
    return (
      <span className="flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground">
        <CalendarClock className="h-3 w-3" />
        已开标
      </span>
    )
  }
  return (
    <span
      className={`flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs ${
        days <= 7 ? "bg-destructive/10 font-medium text-destructive" : "bg-primary/10 text-primary"
      }`}
    >
      <CalendarClock className="h-3 w-3" />
      距开标 {days} 天
    </span>
  )
}

// 第十一轮改造 1：回收站保留 30 天；T3（2026-11-22）起过期项不再自动彻底删除，
// 剩余天数/到期标签统一走 bidTypes 的 trashRemainDays / trashRemainLabel（含单测）
function TrashRemainChip({ deletedAt }: { deletedAt: string }) {
  const remain = trashRemainDays(deletedAt)
  const label = trashRemainLabel(remain)
  const expired = remain !== null && remain <= 0
  return (
    <span
      className={`flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs ${
        expired
          ? "bg-destructive/10 font-semibold text-destructive"
          : remain !== null && remain <= 3
            ? "bg-destructive/10 font-medium text-destructive"
            : "bg-muted text-muted-foreground"
      }`}
    >
      <CalendarClock className="h-3 w-3" />
      {label}
    </span>
  )
}

function CardActionButton({
  title,
  danger,
  onClick,
  children,
}: {
  title: string
  danger?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className={`rounded-md p-1.5 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
        danger
          ? "text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          : "text-muted-foreground hover:bg-secondary hover:text-secondary-foreground"
      }`}
    >
      {children}
    </button>
  )
}

function CardProgressBar({ proj }: { proj: BidProjectRecord }) {
  const doneSteps = UX_LIST_STEPS.filter((s) => uxStepDone(s.step, proj, stepDoneForList)).length
  const { pct, amber } = cardBarPercent(chapterProgress(proj), doneSteps, isStuckOutline(proj))
  return (
    <div className={`mt-2 h-1.5 overflow-hidden rounded-full ${amber ? "bg-amber-100" : "bg-emerald-100"}`} aria-hidden="true">
      <i className={`block h-full rounded-full ${amber ? "bg-amber-500" : "bg-emerald-600"}`} style={{ width: `${pct}%` }} />
    </div>
  )
}

function isStuckOutline(proj: BidProjectRecord): boolean {
  return uxStepCaption(proj, stepDoneForList).startsWith("③")
}

function ProjectCard({
  proj,
  view,
  onOpen,
  onArchive,
  onUnarchive,
  onSoftDelete,
  onRestore,
  onPurge,
}: {
  proj: BidProjectRecord
  view: ListView
  onOpen: (rec: BidProjectRecord) => void
  onArchive: (rec: BidProjectRecord) => void
  onUnarchive: (rec: BidProjectRecord) => void
  onSoftDelete: (rec: BidProjectRecord) => void
  onRestore: (rec: BidProjectRecord) => void
  onPurge: (rec: BidProjectRecord) => void
}) {
  const riskBadges = view === "trash" ? [] : riskBadgesOf(proj)
  // 2026-11-11：正文字数原来在 JSX 里调了两次 draftCharCount(proj)（一次判断、一次格式化），
  // 而它要 reduce 全部章节正文并逐条 replace(/\s/g)，在有 20+ 章的项目上是 O(全文) 的重复扫描
  // ——首屏 200 张卡就是 400 次全量遍历。提到组件顶部算一次即可。
  const draftChars = view === "trash" ? 0 : draftCharCount(proj)
  return (
    // 2026-11-11 无障碍修复：原来整卡是 <article role="button" tabIndex={0}>，里面又放了
    // 归档/删除两个真 <button> —— 交互控件嵌套交互控件，属非法 ARIA，读屏会读成
    // 「按钮 归档项目 按钮」，且内层按钮的语义被外层吞掉。卡片本身不再冒充按钮：
    // 鼠标点击区域保留（onClick 在 article 上），键盘可达性交给标题处的真 <button>。
    <article
      onClick={() => onOpen(proj)}
      // 2026-11-25 UI 优化轮（审计 A03/A08/A28）：原来 p-5 + shadow-md + hover:-translate-y-0.5 hover:shadow-lg，
      // 而本站 shadow-md / shadow-lg 实测渲染为 0 阴影（tailwind 只覆盖了 none/sm/focus 三档），
      // 所以「浮起」全靠位移硬凑。现在改「1px 边框 + 极浅显式投影 + hover 描边加深」——
      // 层级用边框表达，不再用位移与无效阴影；内距统一 p-4，纵向节奏 2.5/1/2/2 四段固定。
      className="group flex h-full cursor-pointer flex-col rounded-lg border border-border bg-card p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.06)] transition-colors hover:border-primary/40"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="rounded border border-border px-1.5 py-0.5 text-xs text-muted-foreground">标书</span>
        {view === "archived" ? (
          <span className="shrink-0 rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">已归档 · 只读留档</span>
        ) : (
          <span className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-medium ${stageBadgeClass(displayStageLabel(proj), proj.stage)}`}>
            {displayStageLabel(proj)}
          </span>
        )}
      </div>
      <h3
        className="mt-2.5 min-w-0 truncate text-base font-semibold text-foreground"
        title={proj.project_name}
      >
        {/* 键盘可达入口：卡片整体是 article（鼠标区），真正的可聚焦控件放在标题上，
            这样 Tab 能进、Enter 能开，且与内层归档/删除按钮并列而非嵌套。 */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onOpen(proj)
          }}
          className="block w-full truncate rounded text-left focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
        >
          {proj.project_name}
        </button>
      </h3>
      <p className="mt-1 truncate text-xs text-muted-foreground">
        {[proj.tender_no || null, effectiveHospital(proj) || null, formatBudgetPhrase(proj)].filter(Boolean).join(" · ") || "采购人未填写"}
      </p>
      {view !== "trash" && (
        <div className="mt-2.5 flex items-center gap-2">
          <StepStrip proj={proj} />
          <span className="text-xs font-medium text-muted-foreground">{uxStepCaption(proj, stepDoneForList)}</span>
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {view === "trash" ? (
          <TrashRemainChip deletedAt={proj.deleted_at} />
        ) : (
          <CountdownChip dateStr={proj.bid_open_date} />
        )}
        {view !== "trash" && (
          <span className="text-xs text-muted-foreground">
            {progressStatusLabel(proj)}
            {draftChars > 0 ? ` · ${draftChars.toLocaleString("zh-CN")} 字` : ""}
          </span>
        )}
      </div>
      {/* 风险徽标（与原型 bid/list.html 一致）：只在真有风险时出现，全 0 不留空行 */}
      {view !== "trash" ? (
        <CardProgressBar proj={proj} />
      ) : null}
      {view !== "trash" && riskBadges.length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {riskBadges.map((b) => (
            <span
              key={b.text}
              // 审计 A13/A30：原来 10px 且 amber 是本站未配置的悬挂色名（配置里只有 warning），
              // 现统一提到 11px，并只用真实存在的语义色。
              className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                b.tone === "red"
                  ? "bg-destructive/10 text-destructive"
                  : b.tone === "orange"
                    ? "bg-warning/10 text-warning"
                    : "bg-muted text-muted-foreground"
              }`}
            >
              {b.text}
            </span>
          ))}
        </div>
      ) : null}
      <div className="mt-auto flex items-center justify-between gap-2 pt-4">
        <span className="truncate text-[11px] text-muted-foreground">
          {view === "trash" ? "点击可查看（还原后继续编辑）" : cardFootTime(proj, cardCtaLabel(proj, stepDoneForList))}
        </span>
        {view !== "trash" ? (
          // 主操作加一层浅色胶囊：整卡可点，但「继续编写/回填结果」是每天最高频的动作，
          // 原来只是一段 12px 主色文字，和左下角时间戳同级，容易被扫过去。
          // 审计 A17：时间戳降到 11px 弱色、CTA 提到 13px 主色 + 箭头，两者不再同级。
          <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-primary">
            {cardCtaLabel(proj, stepDoneForList)}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        ) : null}
        <span className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          {view === "active" && (
            <>
              <CardActionButton title="归档项目" onClick={() => onArchive(proj)}>
                <Archive className="h-4 w-4" />
              </CardActionButton>
              <CardActionButton title="删除（移入回收站）" danger onClick={() => onSoftDelete(proj)}>
                <Trash2 className="h-4 w-4" />
              </CardActionButton>
            </>
          )}
          {view === "archived" && (
            <>
              <CardActionButton title="取消归档" onClick={() => onUnarchive(proj)}>
                <ArchiveRestore className="h-4 w-4" />
              </CardActionButton>
              <CardActionButton title="删除（移入回收站）" danger onClick={() => onSoftDelete(proj)}>
                <Trash2 className="h-4 w-4" />
              </CardActionButton>
            </>
          )}
          {view === "trash" && (
            <>
              <CardActionButton title="还原项目" onClick={() => onRestore(proj)}>
                <Undo2 className="h-4 w-4" />
              </CardActionButton>
              <CardActionButton title="彻底删除（不可恢复）" danger onClick={() => onPurge(proj)}>
                <Trash2 className="h-4 w-4" />
              </CardActionButton>
            </>
          )}
        </span>
      </div>
    </article>
  )
}

export function BidProjectList(p: BidProjectListProps) {
  const [pendingDelete, setPendingDelete] = useState<BidProjectRecord | null>(null)
  // UX-R3 S5：公司标准模版——从头部提示条收进「新建投标项目」下拉（惰性拉取，无模板时菜单不含该组）
  const { rows: templateRows, busyId: templateBusyId, download: downloadTemplate } = useCompanyTemplates("bid", "spec")
  // 撤销提醒条折叠态：>3 条时默认只显示前 3 条，避免把项目列表顶出首屏
  const [undoExpanded, setUndoExpanded] = useState(false)
  // ux-03：新建投标唯一必填「项目名称」——hook 已有 toast 兼底但一闪而过、不落字段；此处补行内红框+红字提示+自动聚焦
  const [projNameErr, setProjNameErr] = useState("")
  const projNameRef = useRef<HTMLInputElement>(null)
  // 导入招标文件自动识别（R-新增）：本地解析 + 规则抽取，零 AI 零上传；识别结果只用于预填，用户可改
  const tenderFileRef = useRef<HTMLInputElement>(null)
  const [metaBusy, setMetaBusy] = useState(false)
  const [metaNote, setMetaNote] = useState("")
  const onPickTenderFile = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0]
    ev.target.value = "" // 清空 value：同一个文件改完再选一次也能触发
    if (!file) return
    setMetaBusy(true)
    setMetaNote("")
    try {
      // 动态引入：bidFiles 会拉 docx/pdfjs，静态引入会让 BidWorkspace 路由壳静态可达重库
      // （onDemandHeavyLibs.test.ts 的 R147 按需加载红线）。只有真选文件时才把它拉进来。
      const { extractTenderFileText } = await import("@/pages/BidWorkspace/bidFiles")
      const text = await extractTenderFileText(file)
      const meta = extractTenderMeta(text)
      const hits = tenderMetaHits(meta)
      if (meta.projectName) p.setFormProjectName(meta.projectName)
      if (meta.tenderNo) p.setFormTenderNo(meta.tenderNo)
      if (meta.hospital) p.setFormHospital(meta.hospital)
      if (meta.bidOpenDate) p.setFormBidOpenDate(meta.bidOpenDate)
      if (meta.projectName) setProjNameErr("")
      setMetaNote(hits.length ? `已识别并填入：${hits.join("、")}，请核对后再创建` : "没识别出可用信息，请手动填写")
    } catch (err) {
      setMetaNote(err instanceof Error ? err.message : "文件解析失败，请改用 .docx / .pdf / .txt")
    } finally {
      setMetaBusy(false)
    }
  }
  const submitCreate = () => {
    if (!p.formProjectName.trim()) {
      setProjNameErr("请填写项目名称后再创建")
      projNameRef.current?.focus()
      return
    }
    setProjNameErr("")
    void p.createProject()
  }
  const handleExportBids = () => {
    const headers = ["项目名称", "招标编号", "医院", "阶段", "开标日期"]
    const rows = p.projects.map((proj) => [proj.project_name, proj.tender_no, proj.hospital, proj.stage, proj.bid_open_date])
    exportToCsv(`投标项目_${localDateStamp()}.csv`, headers, rows)
  }
  // R250（r2-r012 收尾）：项目列表「卡片/表格」双视图。默认仍是卡片，既有行为零变化；
  // 表格复用全站 DataTable（点表头三态排序 + 超 20 条分页），列全部取卡片已在用的字段，零新增数据。
  const [displayMode, setDisplayMode] = useState<"card" | "table">("card")
  const [focusSection, setFocusSection] = useState<"active" | "archived" | "trash">("active")
  const archivedDetailsRef = useRef<HTMLDetailsElement>(null)
  const scrollToSection = (id: "active" | "archived" | "trash") => {
    setFocusSection(id)
    if (id === "archived" && archivedDetailsRef.current) archivedDetailsRef.current.open = true
    document.getElementById(`bid-sec-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })
  }
  const chapterDoneCount = (proj: BidProjectRecord) => chapterProgress(proj).done
  const chaptersColumn: DataTableColumn<BidProjectRecord> = {
    key: "chapters",
    header: "成稿章节",
    align: "right",
    sortAccessor: chapterDoneCount,
    render: (proj) => (
      <span className="text-xs text-muted-foreground">
        {progressStatusLabel(proj)}
      </span>
    ),
  }
  const tableColumns: DataTableColumn<BidProjectRecord>[] = [
    {
      key: "project_name",
      header: "项目名称",
      sortAccessor: (proj) => proj.project_name,
      render: (proj) => <span className="font-medium text-foreground">{proj.project_name}</span>,
    },
    {
      key: "hospital",
      header: "客户医院",
      sortAccessor: (proj) => effectiveHospital(proj),
      render: (proj) => <span className="text-muted-foreground">{effectiveHospital(proj) || "采购人未填写"}</span>,
    },
    {
      key: "tender_no",
      header: "招标编号",
      sortAccessor: (proj) => proj.tender_no,
      render: (proj) => <span className="font-mono text-xs text-muted-foreground">{proj.tender_no || "—"}</span>,
    },
    {
      key: "stage",
      header: "阶段",
      sortAccessor: (proj) => displayStageLabel(proj),
      render: (proj) => (
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${STAGE_BADGE[proj.stage] ?? STAGE_BADGE.pending_parse}`}>
          {displayStageLabel(proj)}
        </span>
      ),
    },
    {
      key: "bid_open_date",
      header: "开标时间",
      sortAccessor: (proj) => openDaySortKey(proj),
      render: (proj) => (
        <span className="inline-flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{proj.bid_open_date || "未登记"}</span>
          <CountdownChip dateStr={proj.bid_open_date} />
        </span>
      ),
    },
    chaptersColumn,
    {
      key: "actions",
      header: "操作",
      align: "right",
      render: (proj) => (
        <span className="inline-flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
          <CardActionButton title="归档项目" onClick={() => void p.setProjectArchived(proj, true)}>
            <Archive className="h-4 w-4" />
          </CardActionButton>
          <CardActionButton title="删除（移入回收站）" danger onClick={() => void p.softDeleteProject(proj)}>
            <Trash2 className="h-4 w-4" />
          </CardActionButton>
        </span>
      ),
    },
  ]

  // ---- 与原型 bid/list.html 对齐的页头统计 ----
  // 全部用 allProjects（未过滤全量）：数据条是全局口径，不随视图/搜索变化
  const all = p.allProjects ?? p.projects
  const isArchivedRec = (proj: BidProjectRecord) => proj.archived === true || proj.stage === "archived"
  const activeCount = all.filter((proj) => !proj.deleted_at && !isArchivedRec(proj)).length
  const archivedCount = all.filter((proj) => !proj.deleted_at && isArchivedRec(proj)).length
  const trashCount = all.filter((proj) => !!proj.deleted_at).length
  // 本周需开标：开标日落在「今天起 7 天内」（含今天）的项目数
  const weekOpeningCount = all.filter((proj) => {
    if (proj.deleted_at) return false
    const d = daysUntilLocalDay(proj.bid_open_date)
    return d !== null && d >= 0 && d <= 7
  }).length
  // 最近更新：项目里 updated 的最大值（截到「YYYY-MM-DD HH:mm」）
  const latestUpdated = all.reduce<string>((acc, proj) => {
    const u = (proj.updated ?? "").replace(" ", "T")
    return u > acc ? u : acc
  }, "")
    .slice(0, 16)
    .replace("T", " ")

  /**
   * 已归档表格列（与原型 bid/list.html 的归档表一致）：
   * 项目名称 / 开标日 / 结果 / 中标金额 / 归档时间 / 操作。
   * 结果与金额取自 bid_result / bid_amount（归档复盘回填的真实字段）。
   */
  const archivedColumns: DataTableColumn<BidProjectRecord>[] = [
    {
      key: "name",
      header: "项目名称",
      sortAccessor: (proj) => proj.project_name ?? "",
      render: (proj) => (
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-foreground">{proj.project_name}</div>
          <div className="truncate text-[11px] text-muted-foreground">
            {proj.tender_no || "无招标编号"}
            {formatBudgetPhrase(proj)
              ? ` · ${formatBudgetPhrase(proj)!.replace("预算 ", "")}预算`
              : effectiveHospital(proj)
                ? ` · ${effectiveHospital(proj)}`
                : ""}
          </div>
        </div>
      ),
    },
    {
      key: "openDate",
      header: "开标日",
      width: "112px",
      sortAccessor: (proj) => openDaySortKey(proj),
      render: (proj) => <span className="font-mono text-xs">{bidOpenDateDay(proj.bid_open_date) || "—"}</span>,
    },
    {
      key: "result",
      header: "结果",
      width: "88px",
      sortAccessor: (proj) => proj.bid_result ?? "",
      render: (proj) => {
        const r = archiveResultView(proj)
        const cls =
          r.tone === "green" ? "badge-success" : r.tone === "red" ? "badge-danger" : r.tone === "gray" ? "badge-neutral bg-muted text-muted-foreground" : "badge-neutral"
        return <span className={cls}>{r.text}</span>
      },
    },
    {
      key: "amount",
      header: "中标金额",
      width: "104px",
      align: "right",
      sortAccessor: (proj) => proj.bid_amount ?? null,
      render: (proj) => (
        <span className="font-mono text-xs">
          {proj.bid_result === "won" && proj.bid_amount ? `${(proj.bid_amount / 10000).toFixed(1)} 万` : "—"}
        </span>
      ),
    },
    {
      key: "archivedAt",
      header: "归档时间",
      width: "112px",
      sortAccessor: (proj) => proj.updated ?? "",
      render: (proj) => <span className="font-mono text-xs">{(proj.updated ?? "").slice(0, 10) || "—"}</span>,
    },
    {
      key: "ops",
      header: "操作",
      width: "96px",
      align: "right",
      render: (proj) => (
        <span className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <Button variant="outline" size="sm" onClick={() => p.openProject(proj)}>
            复盘
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" title="更多操作">
                <MoreHorizontal className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void p.setProjectArchived(proj, false)}>取消归档</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setPendingDelete(proj)} className="text-destructive">
                移入回收站
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      ),
    },
  ]

  // ---- 与原型 bid/list.html 一致：归档/回收站改为「同页区块」，不再是独立视图 ----
  const activeProjects = all.filter((proj) => !proj.deleted_at && !isArchivedRec(proj))
  const archivedProjects = all.filter((proj) => !proj.deleted_at && isArchivedRec(proj))
  const trashProjects = all.filter((proj) => !!proj.deleted_at)
  const kw = p.searchKeyword.trim().toLowerCase()
  const matchKw = (proj: BidProjectRecord) => {
    if (!kw) return true
    return (
      (proj.project_name ?? "").toLowerCase().includes(kw) ||
      (proj.tender_no ?? "").toLowerCase().includes(kw) ||
      (effectiveHospital(proj) ?? "").toLowerCase().includes(kw)
    )
  }
  const shownActive = activeProjects.filter(matchKw)
  const shownArchived = archivedProjects.filter(matchKw)
  const shownTrash = trashProjects.filter(matchKw)

  return (
    <main>
      <section className="mx-auto max-w-7xl px-4 pt-5">
        {/* 2026-11-25 UI 优化轮（审计 A01/A02/A26/A27）：
            原页头是「112px 三层堆叠 + bg-gradient-to-br 三档渐变 + 9×9 装饰图标 + slide-in-from-bottom 入场动画」，
            是典型落地页语汇，而这里是每天第一个进的作业台。
            改为控制台式单行密度页头：标题 + 计数 + 元信息排成一行、操作靠右、纯 bg-card + 1px 边框、无渐变无入场动画。
            h1 那一行被 bidWorkspaceUxPolish.test.ts 逐字断言（页面唯一一级标题），原样保留。 */}
        <header className="rounded-xl border border-border bg-card px-5 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
              {/* 日常页压缩页头：标题 + 计数 + 元信息压到同一行，流程说明收进可展开的 details，
                  避免每天进来都被一段 onboarding 文案挤掉半屏项目卡。 */}
              <h1 className="text-xl font-bold tracking-tight text-foreground">投标项目</h1>
              {activeCount > 0 ? (
                <span className="rounded-md bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                  进行中 {activeCount}
                </span>
              ) : null}
              <span aria-hidden="true" className="hidden h-4 w-px shrink-0 bg-border sm:block" />
              <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                <span>
                  共 <b className="font-mono font-semibold text-foreground">{p.listLoading ? "—" : all.length}</b> 个项目
                </span>
                <span className={weekOpeningCount > 0 && !p.listLoading ? "text-destructive" : undefined}>
                  本周需开标 <b className="font-mono font-semibold">{p.listLoading ? "—" : weekOpeningCount}</b>
                </span>
                {latestUpdated ? (
                  <span>
                    最近更新 <b className="font-mono text-foreground">{latestUpdated}</b>
                  </span>
                ) : null}
              </p>
            </div>
            {/* 审计 A16/A19：原来三个控件等权并排（outline + icon + 主按钮）且都靠 shadow-md 撑层级，
                而本站 shadow-md 实测渲染为 0 阴影。现在次操作降为 ghost、主操作改实心主色 + 真投影
                （显式任意值 shadow，不依赖全局 token），一行只有一处主语级。 */}
            <div className="flex shrink-0 items-center gap-1">
              <Button
                variant="ghost"
                onClick={handleExportBids}
                disabled={p.projects.length === 0}
                className="text-muted-foreground hover:text-foreground"
              >
                <Download className="mr-1.5 h-4 w-4" />
                导出 CSV
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" title="模板与工具" aria-label="模板与工具" className="text-muted-foreground hover:text-foreground">
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">模板与工具</div>
                  {templateRows.length === 0 ? (
                    <DropdownMenuItem disabled>暂无已导入的模板</DropdownMenuItem>
                  ) : (
                    templateRows.map((r) => (
                      <DropdownMenuItem
                        key={r.id}
                        onSelect={() => void downloadTemplate(r)}
                        disabled={templateBusyId === r.id}
                        className="gap-2"
                      >
                        <Download className="h-3.5 w-3.5 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">{r.name}</span>
                        {templateBusyId === r.id ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                      </DropdownMenuItem>
                    ))
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                onClick={p.openNewDialog}
                className="ml-1 bg-primary text-primary-foreground shadow-[0_1px_2px_rgba(15,23,42,0.16)] hover:bg-primary/90 focus-visible:shadow-[var(--focus-ring)]"
              >
                <Plus className="mr-1.5 h-4 w-4" />
                新建投标项目
              </Button>
            </div>
          </div>
          <details className="mt-2.5 border-t border-border/60 pt-2">
            <summary className="w-fit cursor-pointer list-none rounded text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              七步流程怎么走？
            </summary>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted-foreground">
              每张卡片直接告诉你这个项目<b className="text-foreground">卡在七步的哪一步</b>，而不是进去才发现。七步各自独立成屏，点步骤可直接跳到对应工作面。
            </p>
          </details>
        </header>

        {/* 筛选栏顺序与原型一致：搜索 → 视图 chips → 显示方式
            审计 A21/A22：原来「视图 tab」与「卡片/表格切换」都是 rounded-full 胶囊（切换还是胶囊套胶囊），
            两组相邻却形态相同，用户分不清哪组是筛选、哪组是显示方式。
            现在：视图 tab 改 8px 圆角的分段控件（在同一容器里），显示方式保留独立分段控件但同为 8px 圆角，
            用「同一容器 = 同一组」的形状语言区分，不再用无限圆角。 */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={p.searchKeyword}
              onChange={(e) => p.setSearchKeyword(e.target.value)}
              placeholder="搜索项目名 / 招标编号 / 客户医院"
              className="border-border bg-card pl-9 focus-visible:shadow-[var(--focus-ring)]"
            />
          </div>
          <div className="flex items-center gap-0.5 rounded-lg border border-border bg-card p-0.5" role="tablist" aria-label="定位区块">
            {([
              ["active", "进行中", activeCount],
              ["archived", "已归档", archivedCount],
              ["trash", "回收站", trashCount],
            ] as const).map(([id, label, n]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={focusSection === id}
                onClick={() => scrollToSection(id)}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  focusSection === id
                    ? "bg-secondary font-medium text-secondary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
                <span className="font-mono text-muted-foreground">{n}</span>
              </button>
            ))}
          </div>
          <span className="text-xs text-muted-foreground">视图</span>
          {/* R250：卡片/表格显示方式切换（默认卡片） */}
          <div className="flex items-center gap-0.5 rounded-lg border border-border bg-card p-0.5" role="group" aria-label="显示方式">
            <button
              type="button"
              aria-pressed={displayMode === "card"}
              onClick={() => setDisplayMode("card")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                displayMode === "card" ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              卡片
            </button>
            <button
              type="button"
              aria-pressed={displayMode === "table"}
              onClick={() => setDisplayMode("table")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                displayMode === "table" ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              表格
            </button>
          </div>
        </div>

        {/* 第十一轮改造 1：近 7 天删除撤销提醒条（仅进行中视图显示，逐项撤销）。
            折叠优化：删除项目超过 3 个时默认只显示前 3 个，点「展开全部」看其余——
            避免大量删除项把项目列表顶出首屏。 */}
        {p.recentDeleted.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-3 py-2">
            <p className="text-xs font-medium text-foreground">
              最近删除了 {p.recentDeleted.length} 个项目，7 天内可直接撤销
            </p>
            {p.recentDeleted.length > 3 && (
              <button
                type="button"
                onClick={() => setUndoExpanded(!undoExpanded)}
                className="text-xs text-primary transition-colors hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {undoExpanded ? "收起 ▲" : `展开全部 ${p.recentDeleted.length} 项 ▼`}
              </button>
            )}
            {(undoExpanded ? p.recentDeleted : p.recentDeleted.slice(0, 3)).map((rec) => (
              <span key={rec.id} className="flex items-center gap-1.5 rounded-full bg-muted py-1 pl-3 pr-1 text-xs text-muted-foreground">
                {rec.project_name}
                <button
                  type="button"
                  onClick={() => void p.restoreProject(rec)}
                  className="rounded-full px-2 py-0.5 font-medium text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  撤销
                </button>
              </span>
            ))}
            {!undoExpanded && p.recentDeleted.length > 3 && (
              <span className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground/70">
                还有 {p.recentDeleted.length - 3} 项…
              </span>
            )}
          </div>
        )}

        <div id="bid-sec-active">
        {p.listLoading ? (
          <div className="mt-6 flex flex-col items-center gap-3 py-14 text-muted-foreground">
            <Loader2 className="h-7 w-7 animate-spin text-primary" />
            <p className="text-sm">项目列表加载中…</p>
          </div>
        ) : shownActive.length === 0 && p.searchKeyword.trim() ? (
          // 审计 A20/A28：原来是 rounded-2xl 虚线 + shadow-md（本站 shadow-md 为 0），
          // 与整页 12px 圆角、实线边框语言冲突；改为与卡片同款 rounded-lg 实线边框，去掉无效阴影。
          <div className="mt-6 flex flex-col items-center gap-3 rounded-lg border border-dashed border-border bg-card py-14 text-center">
            <Search className="h-9 w-9 text-muted-foreground" />
            <p className="text-sm font-medium text-foreground">没有匹配的结果</p>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
              换个关键词试试，或清除搜索浏览全部投标项目
            </p>
            <Button
              variant="outline"
              onClick={() => p.setSearchKeyword("")}
              className="mt-2 border-primary/40 text-primary hover:bg-primary/10"
            >
              清除筛选
            </Button>
          </div>
        ) : shownActive.length === 0 ? (
          <EmptyState
            className="mt-6"
            icon={<FileCheck2 className="mx-auto h-9 w-9 text-muted-foreground" />}
            title="还没有投标项目"
            hint="点「新建投标项目」，导入招标文件后 AI 会提取评分办法、资质要求与废标条款，帮你把标书做扎实"
            action={
              <Button onClick={p.openNewDialog} variant="outline" className="border-primary/40 text-primary hover:bg-primary/10">
                <Plus className="mr-1.5 h-4 w-4" />
                新建第一个项目
              </Button>
            }
          />
        ) : displayMode === "table" ? (
          <div className="mt-5">
            <DataTable<BidProjectRecord>
              columns={tableColumns}
              rows={shownActive}
              getRowId={(proj) => proj.id}
              onRowClick={(proj) => p.openProject(proj)}
              pageSize={20}
              emptyState="没有匹配的投标项目"
              caption="投标项目列表表格视图"
            />
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {shownActive.map((proj) => (
              <ProjectCard
                key={proj.id}
                proj={proj}
                view="active"
                onOpen={p.openProject}
                onArchive={(rec) => void p.setProjectArchived(rec, true)}
                onUnarchive={(rec) => void p.setProjectArchived(rec, false)}
                onSoftDelete={(rec) => void p.softDeleteProject(rec)}
                onRestore={(rec) => void p.restoreProject(rec)}
                onPurge={setPendingDelete}
              />
            ))}
          </div>
        )}
        </div>
        {/* 复盘汇总：与原型一致放在主列表之后（无已结束项目时收敛为一行提示） */}
        <div className="mt-6">
          <BidReviewSummary projects={all} />
        </div>

        {/* ---------- 已归档：折叠区（与原型 bid/list.html 一致，同页展示） ---------- */}
        <details ref={archivedDetailsRef} id="bid-sec-archived" className="mt-5 rounded-xl border border-border bg-card">
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3 text-sm hover:bg-secondary/40">
              <Archive className="h-4 w-4 text-muted-foreground" />
              <span className="font-medium text-foreground">已归档</span>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground">
                {shownArchived.length}
              </span>
              <span className="text-xs text-muted-foreground">归档后只读，可复用到新项目</span>
              <span className="ml-auto text-xs text-muted-foreground">展开 / 收起</span>
            </summary>
            <div className="border-t border-border">
              <DataTable<BidProjectRecord>
                columns={archivedColumns}
                rows={shownArchived}
                getRowId={(proj) => proj.id}
                onRowClick={(proj) => p.openProject(proj)}
                pageSize={20}
                emptyState="没有归档项目"
                caption="已归档投标项目"
              />
            </div>
        </details>

        {/* ---------- 回收站：卡片（与原型一致，同页展示） ---------- */}
        <section id="bid-sec-trash" className="mt-5 rounded-xl border border-border bg-card">
          <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold text-foreground">回收站</h2>
            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground">
              {shownTrash.length}
            </span>
            <span className="text-xs text-muted-foreground">删除的项目可随时恢复；超期需人工彻底删除，不会自动清除</span>
          </header>
          {shownTrash.length === 0 ? (
            <div className="flex flex-col items-center gap-2.5 px-5 py-10 text-center">
              <Trash2 className="h-7 w-7 text-muted-foreground" />
              <p className="text-sm font-medium text-foreground">回收站是空的</p>
              <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
                删除的投标项目会在这里保留，期间可随时恢复；超过 30 天只标记「待人工彻底删除」，不会被自动清除；归档项目不进回收站。
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-1"
                onClick={p.openNewDialog}
              >
                ＋ 导入新招标
              </Button>
            </div>
          ) : (
            <ul className="divide-y divide-border/60">
              {shownTrash.map((proj) => (
                <li key={proj.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
                  <span className="min-w-0 flex-1 truncate text-sm text-foreground">{proj.project_name}</span>
                  <TrashRemainChip deletedAt={proj.deleted_at} />
                  <Button variant="ghost" size="sm" onClick={() => void p.restoreProject(proj)}>
                    <Undo2 className="mr-1 h-3.5 w-3.5" /> 还原
                  </Button>
                  <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setPendingDelete(proj)}>
                    <Trash2 className="mr-1 h-3.5 w-3.5" /> 彻底删除
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <p className="sr-only">
          招标文件在浏览器本地解析，不会上传原文件
        </p>
      </section>

      <Dialog open={p.newDialogOpen} onOpenChange={(open) => { if (!open) setProjNameErr(""); p.setNewDialogOpen(open) }}>
        <DialogContent className="max-w-md rounded-2xl border-border bg-card shadow-lg">
          <DialogHeader>
            <DialogTitle className="text-foreground">新建投标项目</DialogTitle>
            <DialogDescription>填写基本信息，创建后进入流水线导入招标文件</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="rounded-xl border border-dashed border-border bg-muted/30 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="grid gap-0.5">
                  <span className="text-sm font-medium text-foreground">导入招标文件自动识别</span>
                  <span className="text-xs text-muted-foreground">
                    选招标文件（.docx / .pdf / .txt），本地识别项目名称、招标编号、客户医院、开标时间并自动填好；文件不上传，识别结果可再改
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => tenderFileRef.current?.click()}
                  disabled={metaBusy}
                  className="shrink-0 border-border text-foreground hover:text-foreground"
                >
                  {metaBusy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FileCheck2 className="mr-1.5 h-4 w-4" />}
                  {metaBusy ? "识别中…" : "选择文件"}
                </Button>
              </div>
              <input
                ref={tenderFileRef}
                type="file"
                accept=".docx,.pdf,.txt,.md"
                className="hidden"
                onChange={(e) => void onPickTenderFile(e)}
              />
              {metaNote && (
                <p className={metaNote.startsWith("已识别") ? "mt-2 text-xs font-medium text-primary" : "mt-2 text-xs text-muted-foreground"}>
                  {metaNote}
                </p>
              )}
            </div>
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-foreground">项目名称 <span className="text-destructive">*</span></span>
              <Input
                ref={projNameRef}
                value={p.formProjectName}
                aria-invalid={Boolean(projNameErr)}
                onChange={(e) => { p.setFormProjectName(e.target.value); if (projNameErr) setProjNameErr("") }}
                placeholder="如：市一院智慧医院信息化建设项目"
                className={projNameErr ? "border-destructive bg-background focus-visible:shadow-[var(--focus-ring)]" : "border-border bg-background focus-visible:shadow-[var(--focus-ring)]"}
              />
              {projNameErr && (
                <p role="alert" className="text-xs font-medium text-destructive">{projNameErr}</p>
              )}
            </label>
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-foreground">招标编号</span>
              <Input
                value={p.formTenderNo}
                onChange={(e) => p.setFormTenderNo(e.target.value)}
                placeholder="如：ZB2026-0912"
                className="border-border bg-background focus-visible:shadow-[var(--focus-ring)]"
              />
            </label>
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-foreground">客户医院</span>
              <Input
                value={p.formHospital}
                onChange={(e) => p.setFormHospital(e.target.value)}
                placeholder="如：市第一人民医院"
                className="border-border bg-background focus-visible:shadow-[var(--focus-ring)]"
              />
            </label>
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-foreground">开标时间</span>
              <Input
                type="date"
                value={p.formBidOpenDate}
                onChange={(e) => p.setFormBidOpenDate(e.target.value)}
                className="border-border bg-background focus-visible:shadow-[var(--focus-ring)]"
              />
            </label>
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-foreground">关联商机</span>
              <select
                value={p.formOpportunityId}
                onChange={(e) => p.setFormOpportunityId(e.target.value)}
                className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <option value="">暂不关联（可稍后在项目流水线头部关联）</option>
                {p.dialogOppOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.customer_name ? `${o.customer_name} · ${o.opp_name}` : o.opp_name}
                  </option>
                ))}
              </select>
              <span className="text-xs text-muted-foreground">
                {p.dialogOppOptions.length === 0
                  ? "客户管理里还没有商机，创建后可回来关联；关联后登记投标结果将自动回流商机"
                  : "按客户医院匹配的商机排在前面；关联后登记投标结果将自动回流商机"}
                {p.oppOptionsCapped && "（仅显示最近 200 个商机）"}
              </span>
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => p.setNewDialogOpen(false)} className="border-border text-muted-foreground hover:text-foreground">
              取消
            </Button>
            <Button onClick={submitCreate} disabled={p.creating} className="bg-primary text-primary-foreground hover:bg-primary/90">
              {p.creating && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              创建项目
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 第十一轮改造 1：回收站「彻底删除」二次确认（不可恢复） */}
      <ConfirmDialog
        open={!!pendingDelete}
        onOpenChange={(v) => !v && setPendingDelete(null)}
        title="彻底删除投标项目"
        description={`确定彻底删除「${pendingDelete?.project_name ?? ""}」吗？全部环节结果将一并删除，此操作不可恢复。`}
        confirmText="彻底删除"
        cancelText="再想想"
        tone="danger"
        onConfirm={() => {
          if (pendingDelete) void p.deleteProject(pendingDelete)
          setPendingDelete(null)
        }}
      />
    </main>
  )
}
