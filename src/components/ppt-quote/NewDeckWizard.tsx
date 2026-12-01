import { useState, type ReactNode } from "react"
import { Camera, Loader2, Sparkles, Upload, X } from "lucide-react"
import { AUDIENCES, DECK_TYPES, type DeckTypeKey, type MaterialRef, type MaterialOption } from "@/pages/PptQuote/pptQuoteTypes"
import { MaterialPicker } from "./MaterialPicker"
import { DeckMaterialPanel } from "./DeckMaterialPanel"
import { DeckTemplateStep } from "./DeckTemplateStep"
import { DeckOutlineStep } from "./DeckOutlineStep"
import { RestylePreviewStep } from "./RestylePreviewStep"
import { Button } from "@/components/ui/button"
import { applyRestyle, downloadPptxBytes, fileToBase64, inspectRestyleSource, type RestylePage, type RestyleRole } from "@/pages/PptQuote/deckRestyle"
import { loadBuiltinTemplateBytes } from "@/pages/PptQuote/builtinTemplates"
import { qaCheckDeck, type QaReport } from "@/pages/PptQuote/deckQaClient"
import type { SlidePlan } from "@/pages/PptQuote/pptQuoteTypes"
import type { DeckFillMode } from "@/pages/PptQuote/deckFillMode"
import { FillModePicker } from "./FillModePicker"
import type { TemplateOutline } from "@/pages/PptQuote/templateLayouts"
import type { TemplateMappingZ } from "@/pages/PptQuote/deckSchema"

type NewDeckWizardProps = {
  wDeckName: string
  setWDeckName: (v: string) => void
  wDeckType: DeckTypeKey
  setWDeckType: (v: DeckTypeKey) => void
  wTopic: string
  setWTopic: (v: string) => void
  wAudience: string
  setWAudience: (v: string) => void
  wDuration: string
  setWDuration: (v: string) => void
  wKeyPoints: string
  setWKeyPoints: (v: string) => void
  suggestedPageCount: number
  wPages: string
  setWPages: (v: string) => void
  targetPageCount: number
  wMaterial: MaterialRef | null
  setWMaterial: (ref: MaterialRef | null) => void
  solutionOptions: MaterialOption[]
  bidOptions: MaterialOption[]
  materialLoading: boolean
  deckGenerating: boolean
  deckProgress: string
  onCancel: () => void
  onGenerate: () => void
  /** 「AI 生成 PPT」按钮旁的带入技能选择器（页面注入） */
  deckPickerSlot?: ReactNode
  /** 整册配图开关（2026-11-19：只取本地 01_架构图；"search+ai" 保留为兼容值，行为同 "search"） */
  autoFigureMode: "off" | "search" | "search+ai"
  setAutoFigureMode: (v: "off" | "search" | "search+ai") => void
  fillMode: DeckFillMode | null
  setFillMode: (v: DeckFillMode) => void
  // 2026-10-30 四步向导：素材 / 模板 / 大纲
  templateName?: string | null
  templateOutline?: TemplateOutline | null
  layoutMapping?: TemplateMappingZ
  onUploadTemplate?: (file: File) => Promise<void> | void
  onClearTemplate?: () => void
  onMappingChange?: (m: TemplateMappingZ) => void
  /** 2026-11-05 内置公司模板（智业浅色母版）：走 fetch 通道，不受 localStorage 3MB 上限 */
  builtinTemplates?: { key: string; label: string; desc: string; layouts: string[] }[]
  builtinTemplateKey?: string | null
  onSelectBuiltinTemplate?: (key: string) => Promise<void> | void
  /** 当前草稿大纲（null=尚未生成） */
  outlineDraft?: SlidePlan[] | null
  onDraftOutline?: () => Promise<unknown> | void
  onOutlineChange?: (next: SlidePlan[]) => void
  onGenerateFromOutline?: () => void
  /** 从建设清单带入大纲时，直接停在第 4 步「大纲确认」 */
  initialStep?: 1 | 2 | 3 | 4
}

const inputCls =
  "h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"

export function NewDeckWizard({
  wDeckName,
  setWDeckName,
  wDeckType,
  setWDeckType,
  wTopic,
  setWTopic,
  wAudience,
  setWAudience,
  wDuration,
  setWDuration,
  wKeyPoints,
  setWKeyPoints,
  suggestedPageCount,
  wPages,
  setWPages,
  targetPageCount,
  wMaterial,
  setWMaterial,
  solutionOptions,
  bidOptions,
  materialLoading,
  deckGenerating,
  deckProgress,
  onCancel,
  onGenerate,
  deckPickerSlot,
  autoFigureMode,
  setAutoFigureMode,
  fillMode,
  setFillMode,
  templateName = null,
  templateOutline = null,
  layoutMapping = {},
  onUploadTemplate = async () => {},
  onClearTemplate = () => {},
  onMappingChange = () => {},
  builtinTemplates = [],
  builtinTemplateKey = null,
  onSelectBuiltinTemplate = async () => {},
  outlineDraft = null,
  onDraftOutline = async () => {},
  onOutlineChange = () => {},
  onGenerateFromOutline = () => {},
  initialStep,
}: NewDeckWizardProps) {
  // A2-8：汇报时长 onBlur clamp + 必填项空值行内提示
  const [durationHint, setDurationHint] = useState("")
  const [topicError, setTopicError] = useState("")
  // 2026-10-30 四步向导：1 基本信息 → 2 参考素材 → 3 公司模板 → 4 大纲确认
  // 设计取舍：保留原有"单页也能一键直出"的快捷路径（点「直接生成」跳过步骤），
  // 因为老用户已习惯一键出稿；四步是给"要严格控制结构"的场景用的。
  // 2026-12-01 旧稿换装走同一条四步，第 4 步改为预览角色并确认后再出稿，不再单开无确认旁路。
  const [step, setStep] = useState<1 | 2 | 3 | 4>(initialStep ?? (outlineDraft?.length ? 4 : 1))
  const [wizardMode, setWizardMode] = useState<"create" | "restyle">("create")
  const [restyleFile, setRestyleFile] = useState<File | null>(null)
  const [restylePages, setRestylePages] = useState<RestylePage[] | null>(null)
  const [restyleBusy, setRestyleBusy] = useState(false)
  const [restyleError, setRestyleError] = useState("")
  const [restyleResult, setRestyleResult] = useState<{
    outputPages: number
    sourcePages: number
    skippedCount: number
    skipped: { page: number; code: string; reason: string }[]
    fileName: string
    bytes: Uint8Array
  } | null>(null)
  const [restyleQa, setRestyleQa] = useState<QaReport | null>(null)

  const restyleMode = wizardMode === "restyle"
  const steps: { n: 1 | 2 | 3 | 4; label: string; hint: string }[] = restyleMode
    ? [
        { n: 1, label: "基本信息", hint: "上传旧稿并填写主题" },
        { n: 2, label: "参考素材", hint: "换装可不另传素材" },
        { n: 3, label: "公司模板", hint: "套用智业浅色母版" },
        { n: 4, label: "换装确认", hint: "预览角色后再生成" },
      ]
    : [
        { n: 1, label: "基本信息", hint: "主题、受众、目的、页数" },
        { n: 2, label: "参考素材", hint: "上传方案/标书/政策，内容更贴合" },
        { n: 3, label: "公司模板", hint: "按真实版式导出" },
        { n: 4, label: "大纲确认", hint: "确认结构后再生成" },
      ]

  const canNext = step === 1
    ? restyleMode
      ? Boolean(wTopic.trim() && restyleFile)
      : Boolean(wTopic.trim())
    : true

  function switchMode(mode: "create" | "restyle") {
    setWizardMode(mode)
    setRestyleError("")
    setRestyleResult(null)
    setRestyleQa(null)
    if (mode === "restyle") {
      setRestylePages(null)
      if (!builtinTemplateKey) void onSelectBuiltinTemplate("zoe-light-internal")
    }
  }

  function onPickRestyleFile(file: File | null) {
    setRestyleFile(file)
    setRestylePages(null)
    setRestyleResult(null)
    setRestyleQa(null)
    setRestyleError("")
    if (file && !wTopic.trim()) {
      setWTopic(file.name.replace(/\.pptx?$/i, ""))
    }
  }

  async function goRestylePreview() {
    if (!restyleFile) {
      setRestyleError("请先在基本信息里选择一份旧稿 PPT")
      return
    }
    if (!builtinTemplateKey && !templateName) {
      setRestyleError("请先选择智业官方浅色母版")
      return
    }
    setRestyleBusy(true)
    setRestyleError("")
    try {
      if (!builtinTemplateKey) await onSelectBuiltinTemplate("zoe-light-internal")
      const b64 = await fileToBase64(restyleFile)
      const inspected = await inspectRestyleSource(b64)
      if (!inspected.ok) {
        setRestyleError(inspected.reason)
        return
      }
      setRestylePages(inspected.pages)
      setStep(4)
    } finally {
      setRestyleBusy(false)
    }
  }

  async function confirmRestyle() {
    if (!restyleFile || !restylePages?.length) return
    setRestyleBusy(true)
    setRestyleError("")
    try {
      const sourceBase64 = await fileToBase64(restyleFile)
      const applied = await applyRestyle({
        sourceBase64,
        pages: restylePages.map((p) => ({ index: p.index, role: p.role })),
      })
      if (!applied.ok) {
        setRestyleError(applied.reason)
        return
      }
      const stem = (wTopic.trim() || restyleFile.name.replace(/\.pptx?$/i, "")).replace(/[\\/:*?"<>|]+/g, "_")
      const fileName = `${stem}-换装.pptx`
      let qa: QaReport | null = null
      const tpl = await loadBuiltinTemplateBytes("zoe-light-internal")
      if ("bytes" in tpl) {
        const checked = await qaCheckDeck(applied.bytes, { templateBytes: tpl.bytes })
        if (checked.ok) qa = checked.report
      }
      setRestyleQa(qa)
      setRestyleResult({
        outputPages: applied.outputPages,
        sourcePages: applied.sourcePages,
        skippedCount: applied.skippedCount,
        skipped: applied.skipped,
        fileName,
        bytes: applied.bytes,
      })
    } finally {
      setRestyleBusy(false)
    }
  }
  return (
    <section className="pb-16">
      <header className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-widest text-primary">新建</p>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-foreground lg:text-2xl">{restyleMode ? "旧稿换装" : "新建汇报 PPT"}</h1>
        </div>
        <button
          type="button"
          onClick={onCancel}
          disabled={deckGenerating}
          className="flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 text-sm text-muted-foreground shadow-sm transition-colors hover:text-card-foreground disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <X className="h-4 w-4" />
          取消
        </button>
      </header>

      {/* 2026-10-30 四步向导 · 步骤导航 */}
      <nav aria-label="生成步骤" className="mt-4 flex flex-wrap items-center gap-1.5">
        {steps.map((s, idx) => {
          const active = step === s.n
          const done = step > s.n
          return (
            <div key={s.n} className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  // 只允许回退到已完成步骤（避免跳步丢失前置信息）
                  if (s.n < step) setStep(s.n)
                }}
                disabled={s.n > step || deckGenerating}
                title={s.hint}
                className={
                  active
                    ? "flex items-center gap-1.5 rounded-md border border-primary bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
                    : done
                      ? "flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs text-foreground hover:border-primary/40"
                      : "flex items-center gap-1.5 rounded-md border border-border/60 bg-muted/30 px-2.5 py-1 text-xs text-muted-foreground"
                }
                aria-current={active ? "step" : undefined}
              >
                <span
                  className={
                    active || done
                      ? "flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] text-primary-foreground"
                      : "flex h-4 w-4 items-center justify-center rounded-full bg-muted-foreground/30 text-[10px]"
                  }
                >
                  {done ? "✓" : s.n}
                </span>
                {s.label}
              </button>
              {idx < steps.length - 1 && <span className="text-muted-foreground/40">›</span>}
            </div>
          )
        })}
        <span className="ml-auto text-[11px] text-muted-foreground">
          {steps.find((s) => s.n === step)?.hint}
        </span>
      </nav>

      {/* 第 2/3 步：独立面板（占满宽度，信息密度高） */}
      {step === 2 && (
        <div className="mt-4 rounded-lg border border-border bg-card p-4 shadow-md lg:p-5">
          <h2 className="mb-3 text-sm font-semibold text-foreground">参考素材</h2>
          {restyleMode ? (
            <p className="mb-3 text-[12px] leading-relaxed text-muted-foreground">
              旧稿换装以你上传的 PPT 为内容来源，这里的参考素材可选。下一步请确认套用智业浅色母版。
            </p>
          ) : null}
          <DeckMaterialPanel />
          <StepNav
            onBack={() => setStep(1)}
            onNext={() => setStep(3)}
            nextLabel="下一步 · 公司模板"
            disabled={deckGenerating}
          />
        </div>
      )}

      {step === 3 && (
        <div className="mt-4 rounded-lg border border-border bg-card p-4 shadow-md lg:p-5">
          <h2 className="mb-3 text-sm font-semibold text-foreground">公司模板</h2>
          <DeckTemplateStep
            templateName={templateName ?? null}
            outline={templateOutline ?? null}
            mapping={layoutMapping ?? {}}
            onUpload={onUploadTemplate}
            onClear={onClearTemplate}
            onMappingChange={onMappingChange}
            builtinTemplates={builtinTemplates}
            builtinTemplateKey={builtinTemplateKey}
            onSelectBuiltin={onSelectBuiltinTemplate}
          />
          {restyleError && restyleMode ? <p className="mt-2 text-[12px] text-destructive">{restyleError}</p> : null}
          <StepNav
            onBack={() => setStep(2)}
            onNext={() => {
              if (restyleMode) void goRestylePreview()
              else setStep(4)
            }}
            nextLabel={restyleMode ? (restyleBusy ? "正在解析旧稿…" : "下一步 · 预览换装") : "下一步 · 生成大纲"}
            disabled={deckGenerating || restyleBusy}
          />
        </div>
      )}

      {step === 4 && (
        <div className="mt-4 rounded-lg border border-border bg-card p-4 shadow-md lg:p-5" data-testid="deck-outline-step">
          <h2 className="mb-3 text-sm font-semibold text-foreground">{restyleMode ? "换装确认" : "大纲确认"}</h2>
          {restyleMode ? (
            restylePages ? (
              <RestylePreviewStep
                pages={restylePages}
                onRoleChange={(index, role) =>
                  setRestylePages((prev) => (prev ? prev.map((p) => (p.index === index ? { ...p, role } : p)) : prev))
                }
                onConfirm={() => void confirmRestyle()}
                onBack={() => setStep(3)}
                onDownload={restyleResult ? () => downloadPptxBytes(restyleResult.bytes, restyleResult.fileName) : undefined}
                applying={restyleBusy}
                error={restyleError}
                result={restyleResult}
                qaReport={restyleQa}
              />
            ) : (
              <div className="space-y-3">
                <p className="text-[12px] text-muted-foreground">还没有解析旧稿。请返回公司模板步，点「预览换装」。</p>
                {restyleError ? <p className="text-[12px] text-destructive">{restyleError}</p> : null}
                <Button type="button" variant="outline" size="sm" onClick={() => setStep(3)}>返回</Button>
              </div>
            )
          ) : outlineDraft && outlineDraft.length > 0 ? (
          <DeckOutlineStep
              outline={outlineDraft}
              onChange={onOutlineChange}
              onGenerate={onGenerateFromOutline}
              onBack={() => setStep(3)}
              generating={deckGenerating}
              progress={deckProgress}
              fillMode={fillMode}
              onFillModeChange={setFillMode}
            />
          ) : (
            <div className="space-y-3">
              <p className="text-xs leading-relaxed text-muted-foreground">
                先生成大纲（只有标题与页面类型，不逐页填充内容），确认结构无误后再开始逐页生成，
                避免结构不对导致整册返工。
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void onDraftOutline()}
                  disabled={deckGenerating || !wTopic.trim()}
                  className="gap-1.5"
                >
                  {deckGenerating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {deckGenerating ? "生成中…" : "生成大纲"}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setStep(3)} disabled={deckGenerating}>
                  返回
                </Button>
                {deckProgress && <span className="text-[11px] text-muted-foreground">{deckProgress}</span>}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 第 1 步：基本信息（原表单，保留全部字段与校验） */}
      <div className={step === 1 ? "mt-5 grid gap-4 lg:grid-cols-[3fr_2fr]" : "hidden"}>
        <div className="space-y-5">
          <div className="rounded-lg border border-border bg-card p-4 shadow-md animate-in fade-in slide-in-from-bottom-4 duration-500 lg:p-5" data-testid="wizard-mode-switch">
            <h2 className="text-sm font-semibold text-foreground">开始方式</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => switchMode("create")}
                className={wizardMode === "create" ? "rounded-lg border-2 border-primary bg-primary/5 p-4 text-left" : "rounded-lg border border-border bg-background p-4 text-left hover:border-primary/40"}
              >
                <p className="text-sm font-semibold text-foreground">新建汇报</p>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">从主题生成大纲，确认后再出稿。一键直出仍可用。</p>
              </button>
              <button
                type="button"
                data-testid="wizard-mode-restyle"
                onClick={() => switchMode("restyle")}
                className={wizardMode === "restyle" ? "rounded-lg border-2 border-primary bg-primary/5 p-4 text-left" : "rounded-lg border border-border bg-background p-4 text-left hover:border-primary/40"}
              >
                <p className="text-sm font-semibold text-foreground">旧稿换装</p>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">上传已有 PPT，套到智业浅色母版；预览确认后再出稿。</p>
              </button>
            </div>
            {restyleMode ? (
              <div className="mt-4 space-y-2">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-muted-foreground">旧稿 PPT *</span>
                  <input
                    type="file"
                    accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation"
                    aria-label="选择旧稿 PPT"
                    className="block w-full text-sm text-foreground file:mr-3 file:rounded-md file:border-0 file:bg-primary/10 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-primary"
                    onChange={(e) => onPickRestyleFile(e.target.files?.[0] ?? null)}
                  />
                </label>
                {restyleFile ? (
                  <p className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                    <Upload className="h-3.5 w-3.5" />
                    已选 {restyleFile.name}（{(restyleFile.size / 1024 / 1024).toFixed(1)} MB）
                  </p>
                ) : (
                  <p className="text-[12px] text-muted-foreground">请选择本机一份 .pptx。不会对真实项目写库；换装只统一视觉，不改正文。</p>
                )}
                {restyleError ? <p className="text-[12px] text-destructive">{restyleError}</p> : null}
              </div>
            ) : null}
          </div>

          <div className="rounded-lg border border-border bg-card p-4 shadow-md animate-in fade-in slide-in-from-bottom-4 duration-500 lg:p-5">
            <h2 className="text-sm font-semibold text-foreground">
              选择 PPT 类型
            </h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              {DECK_TYPES.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setWDeckType(t.key)}
                  className={
                    wDeckType === t.key
                      ? "rounded-lg border-2 border-primary bg-primary/5 p-4 text-left shadow-md transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      : "rounded-lg border border-border bg-background p-4 text-left shadow-sm transition-all hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  }
                >
                  <p className={wDeckType === t.key ? "text-sm font-semibold text-primary" : "text-sm font-semibold text-foreground"}>
                    {t.label}
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{t.desc}</p>
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-border bg-card p-4 shadow-md animate-in fade-in slide-in-from-bottom-4 duration-500 lg:p-5">
            <h2 className="text-sm font-semibold text-foreground">汇报场景信息</h2>
            <div className="mt-4 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-muted-foreground">汇报主题 *</span>
                  <input
                    value={wTopic}
                    onChange={(e) => {
                      setWTopic(e.target.value)
                      if (topicError) setTopicError("")
                    }}
                    onBlur={() => {
                      if (!wTopic.trim()) setTopicError("请填写汇报主题后再生成")
                    }}
                    aria-invalid={Boolean(topicError)}
                    placeholder="如：某某市人民医院智慧医院建设规划汇报"
                    className={`${inputCls} ${topicError ? "border-destructive focus-visible:ring-destructive" : ""}`}
                  />
                  {topicError && <span className="mt-1 block text-xs text-destructive">{topicError}</span>}
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-muted-foreground">PPT 名称（选填，默认按主题命名）</span>
                  <input
                    value={wDeckName}
                    onChange={(e) => setWDeckName(e.target.value)}
                    placeholder="如：智慧医院规划汇报 2026"
                    className={inputCls}
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-muted-foreground">汇报对象</span>
                  <select value={wAudience} onChange={(e) => setWAudience(e.target.value)} className={inputCls}>
                    {AUDIENCES.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1.5 flex items-center gap-2 text-xs font-medium text-muted-foreground">
                    汇报时长（分钟）
                    <span className="badge-neutral">
                      建议 {suggestedPageCount} 页
                    </span>
                  </span>
                  <input
                    type="number"
                    min={5}
                    max={60}
                    value={wDuration}
                    aria-invalid={Boolean(durationHint)}
                    onChange={(e) => {
                      setWDuration(e.target.value)
                      if (durationHint) setDurationHint("")
                    }}
                    onBlur={() => {
                      const raw = wDuration.trim()
                      const n = Number(raw)
                      if (raw === "" || !Number.isFinite(n)) {
                        setDurationHint("请输入 5–60 之间的分钟数，已恢复为 15")
                        setWDuration("15")
                        return
                      }
                      const clamped = Math.max(5, Math.min(60, Math.round(n)))
                      if (clamped !== n) setDurationHint(`汇报时长应在 5–60 分钟之间，已自动调整为 ${clamped}`)
                      setWDuration(String(clamped))
                    }}
                    className={`${inputCls} ${durationHint ? "border-destructive focus-visible:ring-destructive" : ""}`}
                  />
                  {durationHint && <span className="mt-1 block text-xs text-destructive">{durationHint}</span>}
                </label>
                <label className="block">
                  <span className="mb-1.5 flex items-center gap-2 text-xs font-medium text-muted-foreground">
                    目标页数（选填）
                    <span className="badge-neutral">默认 {suggestedPageCount} 页</span>
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={wPages}
                    onChange={(e) => setWPages(e.target.value)}
                    onBlur={() => {
                      const raw = wPages.trim()
                      if (raw === "") return
                      const n = Number(raw)
                      if (!Number.isFinite(n) || n <= 0) {
                        setWPages("")
                        return
                      }
                      setWPages(String(Math.max(1, Math.min(40, Math.round(n)))))
                    }}
                    placeholder={`留空按建议 ${suggestedPageCount} 页`}
                    className={inputCls}
                  />
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {wPages.trim() ? `将生成 ${targetPageCount} 页（1–40）` : `将按时长建议生成约 ${suggestedPageCount} 页`}
                  </span>
                </label>
              </div>
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-muted-foreground">核心要点（选填，每行一条）</span>
                <textarea
                  value={wKeyPoints}
                  onChange={(e) => setWKeyPoints(e.target.value)}
                  rows={4}
                  placeholder={"如：\n突出电子病历五级评审目标\n强调分期建设与预算控制\n加入本院已有系统现状"}
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                />
              </label>
              {step === 1 && (
                <div className="flex items-center gap-2 border-t border-border/60 pt-3">
                  <p className="text-[11px] text-muted-foreground">
                    {restyleMode ? "下一步将选择智业浅色母版，并预览要换的页面角色，确认后才生成换装稿。" : "下一步可上传参考素材与公司模板；也可以直接一键生成（跳过四步）。"}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setStep(2)}
                    disabled={!canNext || deckGenerating}
                    className="ml-auto shrink-0"
                  >
                    下一步 · 参考素材
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-5">
          <MaterialPicker
            solutionOptions={solutionOptions}
            bidOptions={bidOptions}
            loading={materialLoading}
            value={wMaterial}
            onChange={setWMaterial}
          />

          <div className="rounded-lg border border-border bg-card p-4 shadow-md lg:p-5">
            <h2 className="text-sm font-semibold text-foreground">生成</h2>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              AI 将按医疗售前汇报场景生成约 {targetPageCount} 页的图文内容（标题、要点、讲稿，并按内容自动判断是否配数据图表 / 数字亮点 / 配图建议）
              {targetPageCount > 10 ? "（页数较多时分批生成，请耐心等待）" : ""}，生成后可逐页精修、真实配图后导出。按实际 token 用量扣费。
            </p>

            {/* 整册配图来源（2026-11-19：只取本地架构图，不联网、不生图） */}
            <div className="mt-3.5">
              <FillModePicker value={fillMode} onChange={setFillMode} disabled={deckGenerating} id="wizard-fill-mode" />
            </div>
            <div className="mt-3.5 rounded-md border border-border bg-muted/40 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Camera className="h-3.5 w-3.5 text-indigo-500" />
                  整册配图：从本地架构图库取
                </p>
                <select
                  value={autoFigureMode}
                  onChange={(e) => setAutoFigureMode(e.target.value as "off" | "search" | "search+ai")}
                  disabled={deckGenerating}
                  className="ml-auto h-7 rounded-md border border-border bg-background px-1.5 text-[11px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60"
                >
                  <option value="off">不自动（逐页手动）</option>
                  <option value="search">生成后自动配图（模版图 → 本地架构图 → AI 生图）</option>
                </select>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                {autoFigureMode === "off"
                  ? "不自动配图，生成后在编辑器逐页手动匹配或上传。"
                  : "先用模版自带图，再匹配素材库「01_架构图」；都找不到再走 AI 生图补流程图/架构图。不用网图或氛围图，产品界面/资质/Logo 也不会生图。"}
              </p>
            </div>
            {deckGenerating && (
              <p className="mt-3 flex items-center gap-2 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                {deckProgress || "正在生成…"}
              </p>
            )}
            {!restyleMode ? (
            <>
            <button
              type="button"
              onClick={onGenerate}
              disabled={deckGenerating || !wTopic.trim() || !fillMode}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-md transition-all hover:bg-primary/90 hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              {deckGenerating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {deckGenerating ? "生成中…" : "AI 生成 PPT"}
            </button>
            {deckPickerSlot && <div className="mt-3">{deckPickerSlot}</div>}
            </>
            ) : (
              <p className="mt-4 text-[12px] leading-relaxed text-muted-foreground">
                旧稿换装不提供一键直出，请走四步并在「换装确认」后生成。
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}


/** 步骤底部导航（上一步/下一步） */
function StepNav({
  onBack,
  onNext,
  nextLabel,
  disabled,
}: {
  onBack: () => void
  onNext: () => void
  nextLabel: string
  disabled?: boolean
}) {
  return (
    <div className="mt-4 flex items-center gap-2 border-t border-border/60 pt-3">
      <Button type="button" variant="outline" size="sm" onClick={onBack} disabled={disabled}>
        上一步
      </Button>
      <Button type="button" size="sm" onClick={onNext} disabled={disabled} className="ml-auto">
        {nextLabel}
      </Button>
    </div>
  )
}
