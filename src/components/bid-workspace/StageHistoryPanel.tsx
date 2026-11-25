import { useState } from "react"
import { ArrowLeftRight, Eye, History, Loader2, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { formatRelativeTime } from "@/lib/relativeTime"
import { formatDateTimeDisplay } from "@/lib/dateDisplay"
import type { UseBidWorkspace } from "@/pages/BidWorkspace/useBidWorkspace"
import {
  SNAPSHOT_STAGE_BADGE,
  SNAPSHOT_STAGE_LABEL,
  isRestorableSnapshot,
  scoringItemsFromReport,
  sectionText,
  type ParseReport,
  type SnapshotStage,
  type StageSnapshotRow,
} from "@/pages/BidWorkspace/bidTypes"
import { describeOutlineDiag, parseOutlineDiag } from "@/pages/BidWorkspace/outlineDiagnostics"
import { CHANGE_KIND_LABEL, changedChapters, diffBidVersions, valueChangedChapters, type ChapterDiff } from "@/pages/BidWorkspace/bidVersionDiff"

type StageHistoryPanelProps = Pick<
  UseBidWorkspace,
  "stageHistory" | "stageHistoryLoading" | "loadStageHistory" | "restoreSnapshot" | "snapshotBusyId"
>

function relTime(iso: string): string {
  return formatRelativeTime(iso)
}

/**
 * 按行数统计某个解析分区的条目数（与解析页/废标检查页同一口径：一行一条）。
 * 分区不存在或为空返回 0（不编造、不拿旧字段凑数）。
 */
function countSectionLines(report: ParseReport, key: string): number {
  return sectionText(report, key)
    .split(/\n+/)
    .filter((l) => l.trim()).length
}

const CHANGE_KIND_STYLE: Record<ChapterDiff["kind"], string> = {
  added: "bg-emerald-500/10 text-emerald-600",
  removed: "bg-destructive/10 text-destructive",
  modified: "bg-primary/10 text-primary",
  unchanged: "bg-muted text-muted-foreground",
}

/**
 * 单个章节的差异条目。
 * 只渲染事实（改了哪章、字数增减、哪些数字变了），不下「改得好不好」的结论——判断留给人。
 */
function ChapterDiffRow({ diff }: { diff: ChapterDiff }) {
  const charDeltaText =
    diff.charDelta === 0 ? "字数持平" : diff.charDelta > 0 ? `+${diff.charDelta} 字` : `${diff.charDelta} 字`
  return (
    <li className="rounded-md border border-border bg-background px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-medium ${CHANGE_KIND_STYLE[diff.kind]}`}>
          {CHANGE_KIND_LABEL[diff.kind]}
        </span>
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground" title={diff.title}>
          {diff.title}
        </span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {diff.kind === "added" || diff.kind === "removed"
            ? `${diff.charBefore || diff.charAfter} 字`
            : `${diff.charBefore} → ${diff.charAfter} 字（${charDeltaText}）`}
        </span>
      </div>

      {diff.titleBefore && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          标题：<span className="line-through">{diff.titleBefore}</span> → {diff.title}
        </p>
      )}

      {(diff.sectionsAdded.length > 0 || diff.sectionsRemoved.length > 0) && (
        <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          小节：
          {diff.sectionsRemoved.map((s) => (
            <span key={`r-${s}`} className="rounded bg-destructive/10 px-1.5 py-0.5 text-destructive">
              − {s}
            </span>
          ))}
          {diff.sectionsAdded.map((s) => (
            <span key={`a-${s}`} className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-600">
              + {s}
            </span>
          ))}
        </p>
      )}

      {diff.partBefore !== undefined && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          归属：{diff.partBefore || "（未标）"} → {diff.partAfter || "（未标）"}
        </p>
      )}

      {/* 数字变化单独列出：金额/工期/数量改了才最需要人复核，比「改了多少字」重要。
          「改值」标黄提醒、新增标绿、删除标红——扩写时新增的数字不该和改值混在一起吓人。 */}
      {diff.numericChanges.length > 0 && (() => {
        const valueChanges = diff.numericChanges.filter((n) => n.kind === "value")
        const others = diff.numericChanges.filter((n) => n.kind !== "value")
        return (
          <div
            className={`mt-1.5 rounded border px-2 py-1.5 ${
              valueChanges.length > 0 ? "border-amber-500/40 bg-amber-500/5" : "border-border bg-secondary/30"
            }`}
          >
            <p className="text-xs font-medium text-muted-foreground">
              {valueChanges.length > 0 ? (
                <span className="text-amber-600">数字改值 {valueChanges.length} 处（需人工复核）</span>
              ) : (
                <span>数字变化 {diff.numericChanges.length} 处（均为新增/删除，无改值）</span>
              )}
              {valueChanges.length > 0 && others.length > 0 && (
                <span className="ml-1 opacity-70">· 另有 {others.length} 处新增/删除</span>
              )}
            </p>
            <ul className="mt-1 space-y-0.5">
              {diff.numericChanges.map((n, i) => (
                <li key={`${n.kind}-${n.before}-${n.after}-${i}`} className="text-xs text-muted-foreground">
                  {n.kind === "value" ? (
                    <>
                      <span className="tabular-nums text-foreground">{n.before}</span>
                      <span className="mx-1">→</span>
                      <span className="tabular-nums font-medium text-amber-600">{n.after}</span>
                    </>
                  ) : n.kind === "added" ? (
                    <>
                      <span className="text-muted-foreground/60">新增</span>
                      <span className="ml-1 tabular-nums text-foreground">{n.after}</span>
                    </>
                  ) : (
                    <>
                      <span className="text-muted-foreground/60">删除</span>
                      <span className="ml-1 tabular-nums line-through text-foreground">{n.before}</span>
                    </>
                  )}
                  {n.context && <span className="ml-1.5 opacity-70">（…{n.context}…）</span>}
                </li>
              ))}
            </ul>
          </div>
        )
      })()}

      {diff.preview && <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{diff.preview}</p>}
    </li>
  )
}

/** 按 stage 生成 payload 摘要（本地计算，不展示原文全文） */
function payloadSummary(stage: SnapshotStage, payload: Record<string, unknown> | null): string {
  if (!payload) return "无附加内容"
  const parts: string[] = []
  // 阶段 1 · 包 2（致命数字不打架）：这三行原先读 `payload.parse_report` 的**旧固定字段**
  // （scoring_items / qualifications / void_clauses）。现网解析产物是 sections 形态（见 bidTypes
  // 的 normalizeParseReport），旧字段只在把 legacy 报告迁回来的那一刻出现，于是快照摘要恒显示
  // 「评分项 0 条 / 资质要求 0 条 / 废标条款 0 条」，与解析页同屏显示的「★/▲ 条款 N 条」直接打架。
  // 现改为走全站同一真源：评分项 scoringItemsFromReport（structured 优先），
  // 资质/废标按 sections 的 key 取行数——与解析页、废标检查页同一口径，不再各数各的。
  const report = payload.parse_report as ParseReport | undefined
  if (report) {
    parts.push(`评分项 ${scoringItemsFromReport(report).length} 条`)
    parts.push(`资质要求 ${countSectionLines(report, "qualification")} 条`)
    parts.push(`废标条款 ${countSectionLines(report, "void_items")} 条`)
  }
  const outline = payload.outline as { title?: string }[] | undefined
  if (outline) parts.push(`大纲节点 ${outline.length} 个`)
  const chapters = payload.bid_chapters as { title?: string; content?: string }[] | undefined
  if (chapters) {
    const done = chapters.filter((c) => (c.content ?? "").trim().length > 0).length
    parts.push(`章节 ${done}/${chapters.length} 章成稿`)
  }
  const content = payload.content
  if (typeof content === "string") parts.push(`正文 ${content.length} 字`)
  const dup = payload.dup_report as { items?: unknown[] } | undefined
  if (dup) parts.push(`查重结果 ${dup.items?.length ?? 0} 条`)
  const voidCheck = payload.void_check as { items?: unknown[] } | undefined
  if (voidCheck) parts.push(`废标自查 ${voidCheck.items?.length ?? 0} 条`)
  const review = payload.ai_review as Record<string, unknown> | undefined
  if (review) parts.push("三路评标结果")
  const submission = payload.submission_check as { items?: unknown[] } | undefined
  if (submission) parts.push(`交卷体检 ${submission.items?.length ?? 0} 项`)
  if (parts.length === 0) parts.push(stage === "chapter" ? "章节正文快照" : "环节产物快照")
  return parts.join(" · ")
}

export function StageHistoryPanel(p: StageHistoryPanelProps) {
  // 「查看」预览弹窗
  const [preview, setPreview] = useState<StageSnapshotRow | null>(null)
  // parse/outline/reset 恢复前的「清空下游」询问弹窗
  const [downstreamAsk, setDownstreamAsk] = useState<StageSnapshotRow | null>(null)
  const [clearDownstream, setClearDownstream] = useState(true)
  // chapter/check/eval 恢复的二次确认
  const [restoreConfirm, setRestoreConfirm] = useState<StageSnapshotRow | null>(null)
  // R56（B27）：诊断行的「查看」要显示当时的原因与规模，而不是「环节产物快照」
  const previewDiag = preview ? parseOutlineDiag(preview.payload ?? null) : null
  // 版本对比：勾选两条快照（旧的在前），点「对比两版」出章节级差异报告
  const [compareIds, setCompareIds] = useState<string[]>([])
  const [compareOpen, setCompareOpen] = useState(false)

  const askDownstream = (snap: StageSnapshotRow) => snap.stage === "parse" || snap.stage === "outline" || snap.stage === "reset"

  /** 勾选/取消勾选一条快照参与对比；最多两条，超出时挤掉最早勾的那条（比拒绝勾选更顺手） */
  const toggleCompare = (id: string) => {
    setCompareIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(-2)))
  }

  /** 两条快照按时间升序取，保证「旧 → 新」的报告方向与直觉一致 */
  const comparePair = (() => {
    if (compareIds.length !== 2) return null
    const rows = compareIds
      .map((id) => p.stageHistory.find((s) => s.id === id))
      .filter((s): s is StageSnapshotRow => !!s)
    if (rows.length !== 2) return null
    const [a, b] = rows
    return a.created <= b.created ? { before: a, after: b } : { before: b, after: a }
  })()

  const compareReport = comparePair
    ? diffBidVersions(
        { label: comparePair.before.label, payload: comparePair.before.payload ?? null },
        { label: comparePair.after.label, payload: comparePair.after.payload ?? null },
      )
    : null

  const requestRestore = (snap: StageSnapshotRow) => {
    if (askDownstream(snap)) {
      setClearDownstream(true)
      setDownstreamAsk(snap)
    } else {
      setRestoreConfirm(snap)
    }
  }

  return (
    <section className="rounded-lg border border-border bg-card p-5 shadow-md">
      <header className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <History className="h-4 w-4 text-primary" />
          工作记录
        </h2>
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            disabled={!comparePair}
            onClick={() => setCompareOpen(true)}
            title={
              comparePair
                ? "对比所选两个版本的章节差异"
                : "勾选两条含章节正文的记录（较早的与较晚的各一条）再对比"
            }
            className="border-border text-xs"
          >
            <ArrowLeftRight className="mr-1.5 h-3.5 w-3.5" />
            对比两版{compareIds.length > 0 ? `（${compareIds.length}/2）` : ""}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={p.stageHistoryLoading}
            onClick={() => void p.loadStageHistory()}
            className="text-muted-foreground hover:text-foreground"
          >
            <Loader2 className={`mr-1.5 h-3.5 w-3.5 ${p.stageHistoryLoading ? "animate-spin" : ""}`} />
            刷新
          </Button>
        </div>
      </header>
      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
        每个环节成功完成时自动留档，误操作后可恢复到任意历史版本；重置项目前的全量备份也保存在这里。
        改过多轮想看「这版比上版改了什么」，勾选两条记录后点「对比两版」。
      </p>

      {p.stageHistoryLoading && p.stageHistory.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          工作记录加载中…
        </div>
      ) : p.stageHistory.length === 0 ? (
        <p className="py-8 text-center text-xs text-muted-foreground">本项目还没有工作记录</p>
      ) : (
        <ul className="mt-3 space-y-1.5">
          {p.stageHistory.map((snap) => {
            const busy = p.snapshotBusyId === snap.id
            // R56（B27）：诊断行（大纲失败/被拦）改用 warning 徽标并撤掉「恢复此版本」——
            // 它没有可恢复的成果，此前点下去会假报「已恢复该历史版本」（勾清空下游时还会清正文）。
            const diag = parseOutlineDiag(snap.payload ?? null)
            const restorable = isRestorableSnapshot(snap)
            return (
              <li
                key={snap.id}
                className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-background px-3 py-2"
              >
                {/* 对比勾选：只有带章节正文的记录才比得出东西，但仍允许勾（另一侧可能没有章节，报告会如实说） */}
                <input
                  type="checkbox"
                  checked={compareIds.includes(snap.id)}
                  onChange={() => toggleCompare(snap.id)}
                  aria-label={`选择「${snap.label}」参与版本对比`}
                  title="勾选两条记录（早的一条 + 晚的一条）对比章节差异"
                  className="h-3.5 w-3.5 shrink-0 rounded border-border accent-primary"
                />
                <Badge
                  variant={diag ? "warning" : (SNAPSHOT_STAGE_BADGE[snap.stage as SnapshotStage] ?? "neutral")}
                  className="shrink-0"
                >
                  {diag ? "大纲诊断" : (SNAPSHOT_STAGE_LABEL[snap.stage as SnapshotStage] ?? snap.stage)}
                </Badge>
                <span className="min-w-0 flex-1 truncate text-xs text-foreground" title={snap.label}>
                  {snap.label}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{relTime(snap.created)}</span>
                <span className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setPreview(snap)}
                    className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-secondary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    查看
                  </button>
                  {restorable ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => requestRestore(snap)}
                      className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                    >
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                      恢复此版本
                    </button>
                  ) : (
                    <span className="px-2 py-1 text-xs text-muted-foreground">留痕·不可恢复</span>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      )}

      {/* 版本对比：章节级差异报告 */}
      <Dialog open={compareOpen} onOpenChange={setCompareOpen}>
        <DialogContent className="flex max-h-[88vh] w-[92vw] max-w-3xl flex-col rounded-2xl border-border bg-card shadow-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-foreground">
              <ArrowLeftRight className="h-4 w-4 text-primary" />
              版本对比
            </DialogTitle>
            <DialogDescription>
              {compareReport
                ? `「${compareReport.labelBefore || "较早版本"}」→「${compareReport.labelAfter || "较晚版本"}」，按章节 ID 对齐比较`
                : "勾选两条工作记录后对比"}
            </DialogDescription>
          </DialogHeader>

          {!compareReport ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              还没有可对比的两条记录。在下方列表勾选两条（建议一条较早、一条较晚）。
            </p>
          ) : compareReport.blockedReason ? (
            <div className="rounded-md border border-dashed border-amber-500/40 bg-amber-500/5 p-6 text-center">
              <p className="text-sm font-medium text-foreground">这两条记录没法直接对比</p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{compareReport.blockedReason}</p>
            </div>
          ) : (
            <>
              <div className="grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  { label: "新增章节", value: compareReport.summary.added, cls: "text-emerald-600" },
                  { label: "删除章节", value: compareReport.summary.removed, cls: "text-destructive" },
                  { label: "修改章节", value: compareReport.summary.modified, cls: "text-primary" },
                  {
                    label: "数字改值的章",
                    // 只看改值：扩写新增的数字不需要逐个复核，改值才需要（见 valueChangedChapters 注释）
                    value: valueChangedChapters(compareReport).length,
                    cls: "text-amber-600",
                  },
                ].map((s) => (
                  <div key={s.label} className="rounded-lg border border-border bg-background p-2.5">
                    <div className="text-xs text-muted-foreground">{s.label}</div>
                    <div className={`mt-0.5 text-lg font-bold tabular-nums ${s.cls}`}>{s.value}</div>
                  </div>
                ))}
              </div>

              <p className="shrink-0 text-xs text-muted-foreground">
                共 {compareReport.totalBefore} → {compareReport.totalAfter} 章，净{compareReport.summary.totalCharDelta >= 0 ? "增" : "减"}{" "}
                <span className="font-medium text-foreground">
                  {Math.abs(compareReport.summary.totalCharDelta).toLocaleString("zh-CN")}
                </span>{" "}
                字；
                {compareReport.summary.unchanged > 0
                  ? `${compareReport.summary.unchanged} 章未变（已折叠）`
                  : "所有章节都有改动"}
              </p>

              <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
                {changedChapters(compareReport).length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    两版正文完全一致（{compareReport.summary.unchanged} 章均未变化）
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {changedChapters(compareReport).map((d) => (
                      <ChapterDiffRow key={`${d.kind}-${d.nodeId}`} diff={d} />
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}

          <DialogFooter className="shrink-0">
            <Button
              variant="outline"
              onClick={() => {
                setCompareIds([])
                setCompareOpen(false)
              }}
              className="border-border text-muted-foreground hover:text-foreground"
            >
              清空选择并关闭
            </Button>
            <Button variant="outline" onClick={() => setCompareOpen(false)} className="border-border">
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 快照内容预览 */}
      <Dialog open={!!preview} onOpenChange={(v) => !v && setPreview(null)}>
        <DialogContent className="max-w-md rounded-2xl border-border bg-card shadow-lg">
          <DialogHeader>
            <DialogTitle className="text-foreground">
              {preview ? (SNAPSHOT_STAGE_LABEL[preview.stage as SnapshotStage] ?? "快照") : "快照"}
            </DialogTitle>
            <DialogDescription>{preview?.label ?? ""}</DialogDescription>
          </DialogHeader>
          <div className="whitespace-pre-line rounded-md border border-border bg-background p-3 text-xs leading-relaxed text-muted-foreground">
            {preview
              ? previewDiag
                ? describeOutlineDiag(previewDiag)
                : payloadSummary(preview.stage as SnapshotStage, preview.payload ?? null)
              : ""}
          </div>
          <p className="text-xs text-muted-foreground">
            {preview ? `留档于 ${preview.created ? formatDateTimeDisplay(preview.created) : "—"}` : ""}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPreview(null)} className="border-border text-muted-foreground hover:text-foreground">
              关闭
            </Button>
            {preview && isRestorableSnapshot(preview) ? (
              <Button
                variant="outline"
                className="border-primary/40 text-primary hover:bg-primary/10"
                onClick={() => {
                  const snap = preview
                  setPreview(null)
                  if (snap) requestRestore(snap)
                }}
              >
                <RotateCcw className="mr-1.5 h-4 w-4" />
                恢复此版本
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* parse/outline/reset：询问是否同时清空下游产物 */}
      <Dialog open={!!downstreamAsk} onOpenChange={(v) => !v && setDownstreamAsk(null)}>
        <DialogContent className="max-w-sm rounded-2xl border-border bg-card shadow-lg">
          <DialogHeader>
            <DialogTitle className="text-foreground">恢复到该版本？</DialogTitle>
            <DialogDescription>
              将恢复「{downstreamAsk?.label ?? ""}」。该环节之后的产物（大纲 / 章节正文 / 检查与评标报告等）如何处理？
            </DialogDescription>
          </DialogHeader>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={clearDownstream}
              onChange={(e) => setClearDownstream(e.target.checked)}
              className="h-4 w-4 rounded border-border accent-primary"
            />
            同时清空其后的下游产物（推荐，避免新旧内容混杂）
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDownstreamAsk(null)} className="border-border text-muted-foreground hover:text-foreground">
              取消
            </Button>
            <Button
              className="bg-primary text-primary-foreground hover:bg-primary/90"
              onClick={() => {
                const snap = downstreamAsk
                setDownstreamAsk(null)
                if (snap) void p.restoreSnapshot(snap, clearDownstream)
              }}
            >
              确认恢复
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* chapter/check/eval：直接二次确认 */}
      <ConfirmDialog
        open={!!restoreConfirm}
        onOpenChange={(v) => !v && setRestoreConfirm(null)}
        title="恢复到该版本？"
        description={`将用「${restoreConfirm?.label ?? ""}」的留档内容覆盖当前结果，恢复后会自动再存一条工作记录。`}
        confirmText="确认恢复"
        cancelText="取消"
        onConfirm={() => {
          const snap = restoreConfirm
          setRestoreConfirm(null)
          if (snap) void p.restoreSnapshot(snap, false)
        }}
      />
    </section>
  )
}
