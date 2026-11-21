// UX-R2: 产品映射 已按 docs/ux-review-2026-11 修复 2026-11-07（左右分栏/来源卡/骨架示意）
//
// UX-v2（2026-11-11）：按 prototype/mapping/ 拆四个步骤屏（?tab= 切换，口径见 mappingTabs.ts）——
// ①选择清单（来源卡 + 清单预览）→ ②对照（对照表 + 建议/AI 兜底）→ ③结果（覆盖视角 + 导出保存）
// → 产品库（公司库 / 记忆库 / 导入 ONE-LINK 资产页，manifest 口径三合一）。
// 沿用既有对照与记忆库能力，不重写算法；无结果时 ②③ 给出指向 ① 的空态。
import { useRef, useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { ArrowLeftRight, Brain, Database, Download, FileText, FileUp, ListChecks, Loader2, Save, ShieldCheck, Sparkles, Table2, Trash2, Upload } from "lucide-react"
import { CompanyLibraryDialog } from "./CompanyLibraryDialog"
import { CompareTable } from "./CompareTable"
import { MappingMemoryDialog } from "./MappingMemoryDialog"
import { UploadWizardDialog } from "./UploadWizardDialog"
import { RequirementExtractDialog } from "./RequirementExtractDialog"
import { MappingSubtabs } from "@/components/product-mapping/MappingSubtabs"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent } from "@/components/ui/card"
import { CostConfirmDialog } from "@/components/rh/CostConfirmDialog"
import { SkillPickerFor } from "@/components/common/SkillPicker"
import { calcTotal, fmtMoney, RATING_GROUPS, type ChecklistLine } from "@/pages/SolutionStudio/checklistTypes"
import { RATING_COMBO_PRESETS, isComboPresetActive } from "@/pages/SolutionStudio/ratingTags"
import { ratingSelectionText } from "./ratingCoverage"
import { parseMappingTab, type MappingTab } from "./mappingTabs"
import { StandardChaptersDialog } from "@/components/solution-studio/StandardChaptersDialog"
import { useStandardChapters } from "@/pages/SolutionStudio/useStandardChapters"
import { useChecklistPptOutline } from "@/pages/PptQuote/useChecklistPptOutline"
import { stashStandardChaptersSolution, standardChaptersSolutionPath } from "@/pages/SolutionStudio/standardChaptersSolutionHandoff"
import { stashChecklistQuote, checklistQuotePath } from "@/pages/PptQuote/checklistQuoteHandoff"
import type { UseProductMapping } from "./useProductMapping"

// ---------------------------------------------------------------------------
// 产品映射 View（2026-10-28 重构）：
//   上传向导（任意 Excel 原表保留）→ 离线匹配（记忆库/规则）→ 对照表（原表列+映射列组）
//   → 人工调整（可搜索目录选择器）→ 记忆库沉淀 → 导出（对照表 / 覆盖视角 / 骨架回填）
//   AI 语义匹配为可选手动触发（离线优先，数据出不出本机由用户决定）。
// ---------------------------------------------------------------------------

function NumCell({ value, ariaLabel, onCommit }: { value: number; ariaLabel: string; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <Input
      type="number"
      min={0}
      aria-label={ariaLabel}
      className="h-8 w-24"
      value={draft ?? String(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const raw = (draft ?? "").trim()
        const n = Number(raw)
        onCommit(raw !== "" && Number.isFinite(n) && n >= 0 ? n : 0)
        setDraft(null)
      }}
    />
  )
}

// UX-R2（docs/ux-review-2026-11 §十六）：来源卡数据——上传 Excel / 粘贴文本 / 从招标文件 / 从方案需求
const SOURCE_CARDS: { key: string; tab: UseProductMapping["sourceTab"]; title: string; desc: string; icon: typeof FileUp }[] = [
  { key: "upload", tab: "paste", title: "上传 Excel", desc: "原表所有列保留进对照表", icon: FileUp },
  { key: "docx", tab: "paste", title: "上传 Word / PDF", desc: "建设要求、评级文件、招标正文先预览再对照", icon: FileText },
  { key: "paste", tab: "paste", title: "粘贴文本", desc: "每行一个系统 / 模块条目", icon: Table2 },
  { key: "bid", tab: "bid", title: "从招标文件", desc: "一键导入采购清单", icon: FileUp },
  { key: "solution", tab: "solution", title: "从方案 / 需求", desc: "带建设清单快照的方案", icon: ListChecks },
]

function SourcePanel({ p }: { p: UseProductMapping }) {
  const fileRef = useRef<HTMLInputElement | null>(null)
  const docRef = useRef<HTMLInputElement | null>(null)
  const navigate = useNavigate()
  const [bidId, setBidId] = useState("")
  const [solId, setSolId] = useState("")
  const [sourceCard, setSourceCard] = useState("paste")

  return (
    <Card className="mb-5 shadow-sm">
      <CardContent className="p-5">
        <input
          ref={docRef}
          type="file"
          accept=".docx,.pdf,.txt,.md"
          className="hidden"
          data-testid="req-extract-file"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void p.openRequirementFile(file)
            e.target.value = ""
          }}
        />
        {/* UX-R2（docs/ux-review-2026-11 §十六）：来源入口改为并排来源卡，激活卡下方显示对应表单 */}
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
          {SOURCE_CARDS.map((c) => {
            const active = p.sourceTab === c.tab && (c.tab !== "paste" || sourceCard === c.key)
            return (
              <button
                key={c.key}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  p.setSourceTab(c.tab)
                  setSourceCard(c.key)
                  if (c.key === "upload") fileRef.current?.click()
                  if (c.key === "docx") docRef.current?.click()
                }}
                className={`rounded-lg border-2 p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  active ? "border-primary bg-primary/5" : "border-border bg-card hover:border-primary/40"
                }`}
              >
                <c.icon className={`mb-1 h-4 w-4 ${active ? "text-primary" : "text-muted-foreground"}`} />
                <p className={`text-xs font-semibold ${active ? "text-primary" : "text-foreground"}`}>{c.title}</p>
                <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{c.desc}</p>
              </button>
            )
          })}
        </div>

        {p.sourceTab === "paste" && sourceCard === "docx" && (
          <div className="mb-3">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Button onClick={() => docRef.current?.click()} disabled={p.productsLoading || p.extractBusy} data-testid="req-extract-upload-btn">
                {p.extractBusy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <FileText className="mr-1 h-4 w-4" />}
                上传 Word / PDF
              </Button>
              <span className="text-xs text-muted-foreground">
                支持业主建设要求、评级文件、招标正文：先预览抽出的条目和评级目标，确认后再进入对照。Excel 请走「上传 Excel」。
              </span>
            </div>
          </div>
        )}

        {(p.sourceTab === "paste" && sourceCard !== "upload" && sourceCard !== "docx") && (
          <div>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Button onClick={() => fileRef.current?.click()} disabled={p.productsLoading}>
                <FileUp className="mr-1 h-4 w-4" />
                上传清单 Excel（推荐）
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) p.openWizard(file)
                  e.target.value = ""
                }}
              />
              <span className="text-xs text-muted-foreground">
                支持任意格式的业主清单：向导里确认表头行和名称列，原表所有列会保留进对照表。
              </span>
            </div>
            <Textarea
              rows={6}
              value={p.rawText}
              onChange={(e) => p.setRawText(e.target.value)}
              placeholder={"或者直接粘贴文本，每行一个系统 / 模块条目：\n1. 电子病历系统（含质控）\n2、集成平台 V3.0\n(3) 门急诊挂号收费"}
            />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <SkillPickerFor scope="product-map" source={p.matchSkills} />
              <Button
                variant="outline"
                onClick={() => p.startMatch(p.rawText.split("\n"), p.rawText)}
                disabled={p.busy || p.productsLoading || !p.rawText.trim()}
              >
                {p.busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1 h-4 w-4" />}
                按粘贴文本对照
              </Button>
              <Button
                variant="outline"
                data-testid="req-extract-from-paste"
                onClick={() => p.previewRequirementText(p.rawText)}
                disabled={p.busy || p.productsLoading || p.extractBusy || !p.rawText.trim()}
              >
                预览抽取条目
              </Button>
            </div>
          </div>
        )}

        {p.sourceTab === "bid" && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[280px] flex-1">
              <label className="mb-1 block text-xs font-medium text-foreground">选择已解析的招标项目</label>
              <Select value={bidId} onValueChange={setBidId}>
                <SelectTrigger>
                  <SelectValue placeholder={p.sourceLoading ? "加载中…" : p.bids.length ? "选择招标项目" : "暂无招标项目，请先到标书工作台解析"} />
                </SelectTrigger>
                <SelectContent>
                  {p.bids.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.project_name}
                      {b.hospital ? ` · ${b.hospital}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              disabled={p.busy || p.productsLoading || !bidId}
              onClick={() => {
                p.importFromBid(p.bids.find((b) => b.id === bidId))
                setBidId("")
              }}
            >
              <Sparkles className="mr-1 h-4 w-4" />
              预览采购清单 / 功能需求并对照
            </Button>
          </div>
        )}

        {p.sourceTab === "bid" && !p.sourceLoading && p.bids.length === 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
            <span>还没有已解析的招标项目：先到标书工作台上传解析招标公告，「采购清单」即可一键导入做对照。</span>
            <Button type="button" size="sm" variant="outline" onClick={() => navigate("/bid-workspace")}>
              去标书工作台
            </Button>
          </div>
        )}

        {p.sourceTab === "solution" && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[280px] flex-1">
              <label className="mb-1 block text-xs font-medium text-foreground">选择已有方案 / 需求</label>
              <Select value={solId} onValueChange={setSolId}>
                <SelectTrigger>
                  <SelectValue placeholder={p.sourceLoading ? "加载中…" : p.solutions.length ? "选择方案" : "暂无带建设清单快照的方案"} />
                </SelectTrigger>
                <SelectContent>
                  {p.solutions.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.solution_name}
                      {s.hospital ? ` · ${s.hospital}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              disabled={p.busy || p.productsLoading || !solId}
              onClick={() => {
                p.importFromSolution(p.solutions.find((s) => s.id === solId))
                setSolId("")
              }}
            >
              <Sparkles className="mr-1 h-4 w-4" />
              导入需求条目并对照
            </Button>
          </div>
        )}

        {p.sourceTab === "solution" && !p.sourceLoading && p.solutions.length === 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
            <span>还没有带建设清单快照的方案：在方案工作室生成并保存清单快照后，即可回到这里挑选导入。</span>
            <Button type="button" size="sm" variant="outline" onClick={() => navigate("/solution-studio")}>
              去方案工作室
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function ChecklistTable({ p }: { p: UseProductMapping }) {
  const kept = p.checklistLines.filter((l) => l.checked !== false)
  return (
    <div>
      <p className="mb-2 text-xs text-muted-foreground">
        共 {p.checklistLines.length} 项 · 已勾选 {kept.length} 项 · 合计 {fmtMoney(calcTotal(kept))}
      </p>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[760px] border-collapse text-left text-sm">
          <thead className="sticky top-0 bg-secondary/80 backdrop-blur">
            <tr className="border-b border-border text-xs text-muted-foreground">
              <th className="px-3 py-2 font-medium">勾选</th>
              <th className="px-3 py-2 font-medium">来源</th>
              <th className="px-3 py-2 font-medium">产品 / 模块</th>
              <th className="px-3 py-2 font-medium">数量</th>
              <th className="px-3 py-2 font-medium">单价</th>
            </tr>
          </thead>
          <tbody>
            {p.checklistLines.map((l: ChecklistLine) => (
              <tr key={l.line_id} className="border-b border-border/60 last:border-0">
                <td className="px-3 py-2">
                  <button
                    type="button"
                    onClick={() => p.updateLineEdit(l.line_id, { checked: !l.checked })}
                    className={`flex h-5 w-5 items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                      l.checked ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card"
                    }`}
                    aria-label="勾选"
                  >
                    {l.checked ? "✓" : ""}
                  </button>
                </td>
                <td className="px-3 py-2">
                  {l.source === "external" ? (
                    <span className="rounded-full border border-destructive/40 bg-destructive/10 px-2 py-0.5 text-xs text-destructive">外购</span>
                  ) : (
                    <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs text-primary">我公司</span>
                  )}
                </td>
                <td className="px-3 py-2 text-foreground">
                  {l.product_name}
                  <span className="text-xs text-muted-foreground">{l.module_name ? ` · ${l.module_name}` : ""}</span>
                </td>
                <td className="px-3 py-2">
                  <NumCell ariaLabel="数量" value={l.qty} onCommit={(n) => p.updateLineEdit(l.line_id, { qty: n })} />
                </td>
                <td className="px-3 py-2">
                  <NumCell ariaLabel="单价" value={l.unit_price} onCommit={(n) => p.updateLineEdit(l.line_id, { unit_price: n })} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/**
 * 评级筛选条（2026-10-29）
 *
 * 用户需求：公司清单导出要先按评级要求筛一遍，再把客户提到的要求补进来，
 * 并明确标注三方/公司/自定义；评级必选项必须体现。
 * 这里既是筛选控件的入口，也是「当前会导出什么」的实时预览。
 */
function RatingFilterBar({ p }: { p: UseProductMapping }) {
  const st = p.ratingStats
  const selectedText = ratingSelectionText(p.ratingSel)
  const hasSel = Boolean(selectedText)
  return (
    <div className="mb-4 rounded-lg border border-border bg-secondary/30 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1 text-xs font-medium text-foreground">
          <ShieldCheck className="h-3.5 w-3.5 text-primary" />
          评级要求
        </span>
        <span className="text-[11px] text-muted-foreground">选中后按评级筛模块，「必选」默认带出；可选项由下方开关决定</span>
        {hasSel && (
          <button type="button" onClick={p.clearRating} className="text-[11px] text-primary hover:underline">
            清除
          </button>
        )}
        <label className="ml-auto flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <input
            type="checkbox"
            checked={p.includeRatingOptional}
            onChange={(e) => p.setIncludeRatingOptional(e.target.checked)}
            className="h-3 w-3 accent-primary"
          />
          含「可选」评级模块（关闭后只带出必选，可选项请自行勾选）
        </label>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className="w-20 shrink-0 text-[11px] text-muted-foreground">组合预设</span>
        {RATING_COMBO_PRESETS.map((preset) => {
          const on = isComboPresetActive(p.ratingSel, preset)
          return (
            <button
              key={preset.key}
              type="button"
              onClick={() => p.applyComboPreset(preset)}
              aria-pressed={on}
              className={`rounded-full border px-2 py-0.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                on
                  ? "border-primary bg-primary/10 font-medium text-primary"
                  : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground"
              }`}
            >
              {preset.label}
            </button>
          )
        })}
        <span className="text-[11px] text-muted-foreground">等于选中对应病历档 + 互联互通档，按并集筛选</span>
      </div>

      {p.mutexWarning ? (
        <p className="mt-2 text-[11px] text-amber-700">{p.mutexWarning}</p>
      ) : null}

      <div className="mt-2 space-y-1.5">
        {RATING_GROUPS.map((g) => {
          const picked = p.ratingSel[g.key] ?? []
          return (
            <div key={g.key} className="flex flex-wrap items-center gap-1.5">
              <span className="w-20 shrink-0 text-[11px] text-muted-foreground">{g.short}</span>
              {g.levels.map((lv) => {
                const on = picked.includes(lv.value)
                return (
                  <button
                    key={lv.value}
                    type="button"
                    onClick={() => p.toggleRating(g.key, lv.value)}
                    aria-pressed={on}
                    className={`rounded-full border px-2 py-0.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                      on
                        ? "border-primary bg-primary/10 font-medium text-primary"
                        : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground"
                    }`}
                  >
                    {lv.label}
                  </button>
                )
              })}
            </div>
          )
        })}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
        <span className="text-foreground">将导出 {st.total} 项</span>
        <span>·</span>
        <span className="font-medium text-destructive">评级必选 {st.required}</span>
        <span>·</span>
        <span className="text-emerald-600">公司 {st.company}</span>
        <span>·</span>
        <span className="text-orange-600">三方 {st.thirdparty}</span>
        <span>·</span>
        <span className="text-violet-600">自定义 {st.custom}</span>
        <span>·</span>
        <span>客户清单已覆盖 {st.coveredByCustomer}</span>
      </div>
    </div>
  )
}

/** 命中/待确认/无匹配统计行（②③两屏共用，全部为真实计数） */
function MappingStatsRow({ p }: { p: UseProductMapping }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="text-emerald-600">命中 {p.matchedCount}</span>
        <span>·</span>
        <span className="text-amber-600">待确认 {p.suggestedCount}</span>
        <span>·</span>
        <span className="text-red-600">无匹配 {p.unmatchedCount}</span>
        <span>·</span>
        <span>外购 {p.externalCount}</span>
        <span>·</span>
        <span>忽略 {p.ignoredCount}</span>
      </div>
    </div>
  )
}

/** ② 对照屏：建议采纳 / AI 兜底 + 一一对照表（原型 compare.html） */
function CompareWorkSection({ p }: { p: UseProductMapping }) {
  const aiLeft = p.rows.filter((r) => r.kind === "none" && r.resolution === "company").length
  return (
    <Card className="shadow-sm">
      <CardContent className="p-5">
        <RatingFilterBar p={p} />
        <MappingStatsRow p={p} />

        {(p.suggestedCount > 0 || aiLeft > 0) && (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-secondary/40 px-3 py-2">
            {p.suggestedCount > 0 && (
              <Button size="sm" variant="outline" onClick={() => void p.adoptAllSuggestions()}>
                <Sparkles className="mr-1 h-3.5 w-3.5" />
                一键采纳全部建议（{p.suggestedCount}）
              </Button>
            )}
            {aiLeft > 0 && (
              <Button size="sm" variant="outline" onClick={p.runAiMatch} disabled={p.busy}>
                {p.busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Brain className="mr-1 h-3.5 w-3.5" />}
                AI 语义匹配剩余 {aiLeft} 条（可选）
              </Button>
            )}
            <span className="text-xs text-muted-foreground">离线规则与记忆库已完成第一轮对照；AI 仅在你点击后运行。</span>
          </div>
        )}

        {p.busy && (
          <p className="mb-3 flex items-center gap-2 rounded-lg border border-border bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            AI 语义匹配进行中，完成后未命中条目可人工指定…
          </p>
        )}

        <CompareTable p={p} />
      </CardContent>
    </Card>
  )
}

/** ③ 结果屏：覆盖视角清单 + 命名 + 导出与保存（原型 result.html「结果区成为视觉主角」） */
function ResultExportSection({ p }: { p: UseProductMapping }) {
  const chapters = useStandardChapters()
  const pptOutline = useChecklistPptOutline()
  const skeletonRef = useRef<HTMLInputElement | null>(null)
  const navigate = useNavigate()
  const collectChapterLines = () => {
    const fromChecked = p.checklistLines.filter((l) => l.checked !== false)
    const seen = new Set(fromChecked.map((l) => (l.product_name || "") + "::" + (l.module_name || "")))
    const unmatched = p.rows
      .filter((r) => !r.product_id && r.resolution !== "ignore" && (r.raw || r.norm))
      .map((r) => {
        const name = (r.raw || r.norm).trim()
        return {
          line_id: r.row_id,
          category: "",
          product_line: "",
          product_name: name,
          module_name: "",
          module_func: "",
          unit: "套",
          qty: 1,
          unit_price: 0,
          source: "external" as const,
          rating_hits: [] as string[],
          remark: "",
          product_id: "",
          checked: true,
        }
      })
      .filter((l) => !seen.has(l.product_name + "::"))
    return [...fromChecked, ...unmatched]
  }
  return (
    <Card className="shadow-sm">
      <CardContent className="p-5">
        <RatingFilterBar p={p} />
        <MappingStatsRow p={p} />

        <ChecklistTable p={p} />

        <div className="mt-5 grid grid-cols-1 gap-3 border-t border-border pt-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-foreground">映射结果名称 *</label>
            <Input value={p.name} onChange={(e) => p.setName(e.target.value)} placeholder="如：XX 市人民医院产品映射" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-foreground">客户医院</label>
            <Input value={p.hospital} onChange={(e) => p.setHospital(e.target.value)} placeholder="如：XX 市人民医院" />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" onClick={p.clearResult} className="text-muted-foreground hover:text-destructive">
            <Trash2 className="mr-1 h-4 w-4" />
            清空
          </Button>
          <Button variant="outline" onClick={() => void p.exportCompare()} className="border-border text-muted-foreground hover:text-foreground">
            <Download className="mr-1 h-4 w-4" />
            导出对照表
          </Button>
          <Button variant="outline" onClick={() => void p.exportCoverage()} className="border-border text-muted-foreground hover:text-foreground">
            <Download className="mr-1 h-4 w-4" />
            导出覆盖视角
          </Button>
          <Button onClick={() => void p.exportRatingCoverage()} className="bg-primary text-primary-foreground hover:bg-primary/90">
            <Download className="mr-1 h-4 w-4" />
            导出评级覆盖清单
          </Button>
          <Button variant="outline" onClick={() => void p.exportCompanyStandard()} className="border-border text-muted-foreground hover:text-foreground">
            <Download className="mr-1 h-4 w-4" />
            导出公司标准清单
          </Button>
          <Button variant="outline" onClick={() => skeletonRef.current?.click()} className="border-border text-muted-foreground hover:text-foreground">
            <FileUp className="mr-1 h-4 w-4" />
            骨架回填导出
          </Button>
          <input
            ref={skeletonRef}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void p.exportSkeleton(file)
              e.target.value = ""
            }}
          />
          <Button onClick={() => void p.saveMapping()} disabled={p.saving || p.busy || !p.name.trim()}>
            {p.saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}
            保存到建设清单
          </Button>
          <Button
            variant="outline"
            data-testid="preview-standard-chapters-mapping"
            disabled={chapters.busy || p.checklistLines.filter((l) => l.checked !== false).length < 1}
            onClick={() => {
              void chapters.openFromLines(collectChapterLines(), { title: p.name || "对照结果" })
            }}
          >
            预览标准章节
          </Button>
          <Button
            variant="outline"
            data-testid="generate-ppt-outline-mapping"
            disabled={chapters.busy || pptOutline.busy || p.checklistLines.filter((l) => l.checked !== false).length < 1}
            onClick={() => {
              void pptOutline.openFromLines(collectChapterLines(), { title: p.name || "对照结果" })
            }}
            title="按已确认模块整理标准章节并生成 PPT 大纲，打开向导停在大纲确认步"
          >
            {pptOutline.busy ? "正在整理 PPT 大纲…" : "生成 PPT 大纲"}
          </Button>
          <StandardChaptersDialog
            preview={chapters.preview}
            busy={chapters.busy}
            onClose={chapters.closePreview}
            onGeneratePptOutline={(preview) => pptOutline.openFromPreview(preview, { topic: p.name || "对照结果" })}
            pptBusy={pptOutline.busy}
            onConfirm={(preview) => {
              const title = p.name.trim() || "对照结果"
              stashStandardChaptersSolution({
                preview,
                solutionName: title,
                hospital: p.hospital.trim() || title,
                checklistId: p.lastSavedId || "",
              })
              navigate(standardChaptersSolutionPath())
            }}
          />
          {p.lastSavedId ? (
            (() => {
              // 守卫收窄不进回调闭包（p.lastSavedId 可能随渲染变化）——捕获为常量后再用
              const savedId = p.lastSavedId
              return (
                <>
                  <Button
                    variant="outline"
                    onClick={() => navigate(`/solution-studio?tab=checklist&checklist=${encodeURIComponent(savedId)}`)}
                  >
                    带到方案建设清单
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => navigate(`/solution-studio?checklist=${encodeURIComponent(savedId)}&startSolution=1`)}
                  >
                    生成方案
                  </Button>
                  <Button
                    variant="outline"
                    data-testid="generate-quote-mapping"
                    onClick={() => {
                      stashChecklistQuote({ checklistId: savedId, quoteName: p.name.trim() || "建设清单报价" })
                      navigate(checklistQuotePath())
                    }}
                  >
                    生成报价
                  </Button>
                </>
              )
            })()
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}

/** ②③ 共用的「还没有清单」空态：指向 ① 选择清单，不渲染死白页 */
function EmptyStepHint({ onGoUpload }: { onGoUpload: () => void }) {
  return (
    <div className="mx-auto mt-10 max-w-md rounded-lg border border-dashed border-border bg-card px-6 py-10 text-center shadow-md">
      <ArrowLeftRight className="mx-auto h-8 w-8 text-muted-foreground/60" />
      <h2 className="mt-3 text-sm font-semibold text-card-foreground">还没有可对照的清单</h2>
      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
        先在「① 选择清单」上传业主清单、Word/PDF 或粘贴条目，也可关联招标采购清单。系统先预览抽取结果，再按「记忆库 → 离线规则」对照。
      </p>
      <Button size="sm" className="mt-4 bg-primary text-primary-foreground hover:bg-primary/90" onClick={onGoUpload}>
        去①选择清单
      </Button>
    </div>
  )
}

/** ④ 产品库资产页：公司库 / 记忆库 / 导入 ONE-LINK 三合一（manifest 口径） */
function LibraryHub({
  p,
  onOpenCompanyLib,
  onOpenMemory,
}: {
  p: UseProductMapping
  onOpenCompanyLib: () => void
  onOpenMemory: () => void
}) {
  const oneLinkRef = useRef<HTMLInputElement | null>(null)
  return (
    <div className="grid items-start gap-4 pb-10 lg:grid-cols-3">
      <section className="rounded-lg border border-border bg-card px-4 py-4 shadow-md">
        <header className="flex items-center gap-2">
          <Database className="h-4 w-4 shrink-0 text-primary" />
          <h3 className="text-sm font-semibold text-card-foreground">公司库 · ONE-LINK 标准清单</h3>
        </header>
        <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground">
          公司交付的标准产品与模块目录，是自动对照的目标库（当前 {p.companyProducts.length} 个产品）。
          浏览、核对与维护在库表里进行。
        </p>
        <Button size="sm" onClick={onOpenCompanyLib} className="mt-3 bg-primary text-primary-foreground hover:bg-primary/90">
          打开公司库
        </Button>
      </section>

      <section className="rounded-lg border border-border bg-card px-4 py-4 shadow-md">
        <header className="flex items-center gap-2">
          <Brain className="h-4 w-4 shrink-0 text-primary" />
          <h3 className="text-sm font-semibold text-card-foreground">映射记忆库</h3>
        </header>
        <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground">
          人工指定的「原文条目 → 标准产品」会自动记进记忆库，下次同类条目直接命中；
          这里可查全部记忆并删除错记。
        </p>
        <Button size="sm" variant="outline" onClick={onOpenMemory} className="mt-3 border-border text-card-foreground hover:bg-secondary">
          打开记忆库
        </Button>
      </section>

      <section className="rounded-lg border border-border bg-card px-4 py-4 shadow-md">
        <header className="flex items-center gap-2">
          <Upload className="h-4 w-4 shrink-0 text-primary" />
          <h3 className="text-sm font-semibold text-card-foreground">导入 ONE-LINK 清单</h3>
        </header>
        <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground">
          上传公司标准清单 Excel，解析后写入公司库（已存在的映射记忆与对照结果不受影响，导入前有确认）。
        </p>
        <Button size="sm" variant="outline" onClick={() => oneLinkRef.current?.click()} disabled={p.oneLinkBusy} className="mt-3 border-border text-card-foreground hover:bg-secondary">
          {p.oneLinkBusy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Upload className="mr-1 h-3.5 w-3.5" />}
          选择 Excel 导入
        </Button>
        <input
          ref={oneLinkRef}
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void p.previewOneLink(file)
            e.target.value = ""
          }}
        />
      </section>
    </div>
  )
}

export function ProductMappingPage(p: UseProductMapping) {
  const [companyLibOpen, setCompanyLibOpen] = useState(false)
  const [memoryOpen, setMemoryOpen] = useState(false)
  // UX-v2：屏内 Tab 走 ?tab=（?tab=upload 为默认，地址栏干净）
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = parseMappingTab(searchParams.get("tab"))
  const goTab = (next: MappingTab) => setSearchParams(next === "upload" ? {} : { tab: next }, { replace: true })
  return (
    <div className="animate-in fade-in duration-500 text-foreground">
      <header className="mb-5">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">建设清单工作台</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          售前主路径：对照 → 确认 → 审核。先把业主要求对照到公司标准清单，确认并审核后，再交给方案、PPT、报价调用。
          匹配不上的条目请人工指定，系统会记住你的口径，下次同类条目自动命中。
        </p>
      </header>

      {p.productsLoading && (
        <p className="mb-4 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          公司标准清单加载中…
        </p>
      )}

      <MappingSubtabs active={tab} onSelect={goTab} />

      <main>
        {tab === "compare" ? (
          p.hasResult ? (
            <CompareWorkSection p={p} />
          ) : (
            <EmptyStepHint onGoUpload={() => goTab("upload")} />
          )
        ) : tab === "result" ? (
          p.hasResult || p.hasRatingFilter ? (
            <ResultExportSection p={p} />
          ) : (
            <EmptyStepHint onGoUpload={() => goTab("upload")} />
          )
        ) : tab === "library" ? (
          <LibraryHub p={p} onOpenCompanyLib={() => setCompanyLibOpen(true)} onOpenMemory={() => setMemoryOpen(true)} />
        ) : (
          /* ① 选择清单：三来源卡 + 清单预览（原左栏 SourcePanel 升为主内容） */
          <SourcePanel p={p} />
        )}
      </main>

      <CostConfirmDialog {...p.costConfirm} />

      <UploadWizardDialog file={p.wizardFile} onClose={p.closeWizard} onConfirm={p.confirmWizard} />
      <RequirementExtractDialog
        preview={p.extractPreview}
        busy={p.extractBusy}
        onClose={p.closeExtractPreview}
        onConfirm={(payload) => {
          const hasItems = payload.items.length > 0
          p.confirmExtractPreview(payload)
          if (hasItems) goTab("compare")
          else goTab("result")
        }}
      />

      <MappingMemoryDialog
        open={memoryOpen}
        onOpenChange={setMemoryOpen}
        products={p.companyProducts}
        onChanged={p.reloadMappings}
      />

      <Dialog open={Boolean(p.oneLinkSummary)} onOpenChange={(open) => !open && p.cancelOneLink()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认导入 ONE-LINK 标准清单？</DialogTitle>
            <DialogDescription>
              工作表「{p.oneLinkSummary?.sheet ?? ""}」共解析出 {p.oneLinkSummary?.rowCount ?? 0} 个模块行、{p.oneLinkSummary?.productCount ?? 0} 个产品。
              确认后按「产品 + 模块」身份更新公司标准库：已有行做更新，新行才新增；新表价格为空时不覆盖已有价格。已存在的映射记忆与对照结果会保留。
            </DialogDescription>
          </DialogHeader>
          {p.oneLinkSummary && p.oneLinkSummary.filledColumns.length > 0 && (
            <p className="text-xs text-muted-foreground">已对合并列向下填充：{p.oneLinkSummary.filledColumns.join("、")}</p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={p.cancelOneLink} disabled={p.oneLinkBusy}>
              取消
            </Button>
            <Button onClick={() => void p.commitOneLink()} disabled={p.oneLinkBusy}>
              {p.oneLinkBusy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
              确认导入
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CompanyLibraryDialog open={companyLibOpen} onOpenChange={setCompanyLibOpen} />
    </div>
  )
}
