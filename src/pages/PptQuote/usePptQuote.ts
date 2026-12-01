import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { toast } from "sonner"
import { getPocketBaseUrl } from "@/lib/pb"
import { localDateStamp } from "@/lib/dateStamp"
import { decodeRhToken, vibexAuthHeaders, type RhAccountInfo } from "@/lib/rhLogin"
import type { LlmMessage } from "@/lib/llm"
import {
  chatViaGateway,
  costTextForModel,
  modelRefKey,
  resolveAvailableModels,
  type ModelRef,
} from "@/lib/modelGateway"
import { localizeLlmError } from "@/lib/llmError"
import { useCostConfirm } from "@/hooks/useCostConfirm"
import { useScopeSkills } from "@/hooks/useScopeSkills"
import { injectSkillBlock, skillBlockFor, skillCostSuffix, type SkillScope } from "@/lib/skillCore"
import { makeUid, type Chapter, type OutlineNode } from "@/pages/SolutionStudio/solutionTypes"
// 2026-12-01：配图顺序改为模版自带图 → 本地 01_架构图 → 找不到再 AI 生图；仍不联网搜氛围图
import {
  decideLocalArchitectureAction,
  localArchitectureAlt,
  markSlideMissingArchitecture,
  MISSING_LOCAL_ARCHITECTURE,
} from "./deckLocalArchitecture"
import type { MaterialItem } from "@/pages/MaterialLibrary/materialTypes"
import { gateExport, lintSummaryText, type DeckLintIssue } from "./deckLint"
import { reshapeTextHeavySlides, suggestReshape, type ReshapeSuggestion } from "./deckReshape"
import { probeRenderCapability, renderCheckDeck } from "./deckRenderClient"
import { buildDeckVisualPlan } from "./deckVisualPlan"
import { renderReportSummary, type RenderReport } from "./deckRenderCheck"
import {
  clearDeckTemplate,
  decodeTemplateBytes,
  encodeTemplateBytes,
  extractDeckTheme,
  findThemePreset,
  loadDeckTemplate,
  saveDeckTemplate,
  type StoredDeckTemplate,
} from "./deckTheme"
import { finalizeFidelityProbe, probeTemplateFacts } from "./deckFidelityProbe"
import { findBuiltinTemplate, loadBuiltinTemplateBytes, BUILTIN_DECK_TEMPLATES } from "./builtinTemplates"
import { attachLibrarySceneRefs, applyPlanProvenanceToSlides } from "./attachLibrarySceneRefs"
import { generateAiImage } from "./aiImageProvider"
import { inferEditorFillMode, mustAttachLibraryScenes, requireFillMode, type DeckFillMode } from "./deckFillMode"
import { applyDeckTextPolicy } from "./deckTightenText"
import { decideSlideImageAction, downgradeImagelessLayout, markSlideAiImageFailed, markSlideImageSource } from "./deckImagePipeline"
import { applyTemplateImagesToSlides } from "./deckLibraryFill"
import { buildRegenMessagesPrefix, decideRegenPolicy, selectedSlidesForRegen } from "./deckRegeneratePolicy"
import {
  buildSlideContentMessages,
  buildDeckOutlineMessages,
  KIND_LABEL_CN,
  type DeckContext,
  buildDeckSingleMessages,
  buildMaterialText,
  buildQuoteDraftMessages,
  buildSlideRefineMessages,
  buildPolishMessages,
  parsePolishResult,
  POLISH_LABEL as POLISH_LABEL_UI,
  type PolishKind,
  bumpVersion,
  deepCopyGroups,
  emptySlide,
  groupSubtotal,
  historyQuotesFor,
  isBlankSlide,
  makeDefaultGroups,
  mergeItemsIntoGroups,
  normalizeDraftItemsFromCatalog,
  normalizeSlidePlan,
  normalizeSlides,
  parseJsonLoose,
  quoteItemFromProduct,
  quoteTotal,
  REFINE_LABEL,
  sanitizeDeck,
  sanitizeQuote,
  suggestPageCount,
  TRANSITION_LABEL,
  type DeckRecord,
  type DeckTransition,
  type DeckTypeKey,
  type MaterialOption,
  type MaterialRef,
  type ProductItem,
  type QuoteGroup,
  type QuoteItem,
  type QuoteRecord,
  type RefineKind,
  type Slide,
  type SlidePlan,
} from "./pptQuoteTypes"
import { recommendFromHistory, type QuoteDimensions } from "./quoteRecommend"
import { withGenerationRetry } from "./deckBatchRecovery"
import { generateSlidesByPage } from "./deckPageGen"
import {
  atomSourceRefsForPage,
  atomsToMaterialBlock,
  fetchAtomsForProject,
  withPageAtoms,
  type PageAtomMap,
} from "./deckAtomInject"
import { attachSourceRefs, hasMaterials } from "./deckMaterialStore"
import { CHECKLIST_PPT_FROM, consumeChecklistPptOutline } from "./checklistPptHandoff"
import { CHECKLIST_QUOTE_FROM, consumeChecklistQuote } from "./checklistQuoteHandoff"
import { parseTemplateOutline, recommendMapping, resolveMapping, type TemplateOutline } from "./templateLayouts"
// 2026-11-04 B 项：大纲返回后按页型配额做确定性校正（模型执行率低，光靠提示词不够）
import { enforceOutlineKindQuota } from "./deckOutlineQuota"
import { buildPlaceholderSlides, insertBeforeClosing } from "./deckPageFloor"
import { decideSingleCallOutcome } from "./deckSingleCallFallback"
// 2026-11-04 E 项：生成/导出前的结构自检报告（空页、缺 figure、纯文字比例）
import { buildStructureReport, reportToastLine } from "./deckStructureReport"
// 整册配图（2026-11-19）：只排「哪些页去本地 01_架构图 匹配」，不再探测图库/生图 Key
import { figureCapabilityNotice, planFigureActions } from "./deckFigureGate"
import type { TemplateMappingZ } from "./deckSchema"
import type { CheckProduct, ChecklistRecord } from "@/pages/SolutionStudio/checklistTypes"

// ---------------------------------------------------------------------------
// 数据请求（走 __pb 代理自定义路由，禁用 PB SDK 标准 REST）
// ---------------------------------------------------------------------------

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getPocketBaseUrl()}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...vibexAuthHeaders(),
      ...(init?.headers ?? {}),
    },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as T
}

type ListResponse<T> = { items: T[]; page: number; perPage: number; totalItems: number }

// 轮次 F 轨 2：报价「关联商机」下拉的最小商机选项（字段与 opportunities collection 一致）
export type QuoteOppOption = {
  id: string
  opp_name: string
  customer_name: string
}

type SolutionRow = {
  id: string
  solution_name?: string
  hospital?: string
  doc_status?: string
  outline?: OutlineNode[]
}

type BidRow = {
  id: string
  project_name?: string
  hospital?: string
  tender_no?: string
  bid_outline?: OutlineNode[]
}

type MaterialDetail = {
  outline?: OutlineNode[]
  bid_outline?: OutlineNode[]
  chapters?: Chapter[]
  bid_chapters?: Chapter[]
  tender_text?: string
}

// ---------------------------------------------------------------------------
// LLM 调用封装（统一模型网关：个人模型走 /api/model-gw/chat，平台模型 poll-first 由
// callLlmWithFallback 内部处理；错误码翻译成中文）
// ---------------------------------------------------------------------------

// 文案基表在 @/lib/llmError（全站唯一），此处只覆写报价侧专属措辞
const QUOTE_ERROR_ZH: Record<string, string> = {
  timeout: "AI 生成超时（可能服务器繁忙），请稍后重试",
  rh_login_required: "AI 生成服务暂不可用，请检查模型配置",
}

// 循环 9 A2：模型引用改实例级（原模块级 let 在账号切换重挂载/第二实例时会串模型）；
// llmGenerate 由调用方显式传入当前实例的模型引用
async function llmGenerate(
  messages: LlmMessage[],
  maxTokens: number,
  scope: SkillScope | undefined,
  modelRef: ModelRef | null,
): Promise<string> {
  const r = await chatViaGateway({
    modelRef,
    messages: injectSkillBlock(messages, skillBlockFor(scope)),
    page: "ppt-quote",
    max_tokens: maxTokens,
  })
  if (r.needsLogin) throw new Error(QUOTE_ERROR_ZH.rh_login_required)
  if (!r.ok || r.status !== "success" || !r.text) {
    // B3 口径已收敛到 @/lib/llmError：未收录错误码 / 裸英文串一律中文兜底，
    // 可读中文串透传（与小智侧同源，不再各抄一份）
    throw new Error(
      localizeLlmError(r.error, { generic: "生成失败，请稍后重试", copy: QUOTE_ERROR_ZH }),
    )
  }
  return r.text
}

const MAX_TOKENS_OUTLINE = 4096
const MAX_TOKENS_LONGFORM = 8192
const SINGLE_CALL_MAX_PAGES = 10

/**
 * 默认 PPT 名称：主题已以「汇报」结尾时不再重复追加，
 * 避免出现「…建设汇报汇报 PPT」这类叠词。
 */
export function defaultDeckName(topic: string): string {
  const t = topic.trim()
  return /汇报$/.test(t) ? `${t} PPT` : `${t}汇报 PPT`
}

/** 整形规则的中文名（toast 里告诉用户"变成了什么"） */
const RESHAPE_RULE_LABEL: Record<string, string> = {
  kpi: "数字亮点",
  table: "对照表",
  architecture: "架构图",
  flow: "流程图",
  chart: "图表",
  iconGrid: "要点矩阵",
}

/**
 * 生成落库前的自动整形（2026-11-04 恢复）。
 *
 * 背景：2026-10-30 按要求关掉自动整形、只保留「建议」，但建议只写进
 * localStorage 的 `pp_reshape_suggestions_*`，全仓没有任何读取/一键应用入口，
 * 结果建议永远落不了地，用户实测「生成的内容还是走的纯文字」。
 *
 * 口径：只做**形态转换**，所有数字/名词都取自原文，抽不出来就不转换（保持原样）；
 * 任何异常都不阻断生成落库（整形是增强，不是必需）。
 */
function autoReshapeSlides(input: Slide[]): Slide[] {
  try {
    const { slides: reshaped, stats } = reshapeTextHeavySlides(input)
    if (stats.reshaped > 0) {
      const detail = Object.entries(stats.byRule)
        .map(([rule, n]) => `${RESHAPE_RULE_LABEL[rule] ?? rule} ${n}`)
        .join("、")
      toast.success(
        `已自动把 ${stats.reshaped} 页纯文字转为架构/流程/图表等图示${detail ? `（${detail}）` : ""}`,
      )
    }
    return reshaped
  } catch {
    return input
  }
}




/**
 * 大纲页型配额校正 + 一次性反馈（2026-11-04 B 项）。
 *
 * 模型对「页型配额」这类文字约束执行率很低，所以在 normalizeSlidePlan 之后再做一层
 * 确定性校正：只改 kind（不重写标题/内容），转不了就如实说，不假装达标。
 * 失败绝不阻断大纲生成——校正只是增强。
 */
function enforceOutlineQuotaWithToast(plan: SlidePlan[], pageCount: number): SlidePlan[] {
  try {
    const r = enforceOutlineKindQuota(plan, pageCount)
    if (r.converted > 0) {
      toast.success(`按页型配额校正了 ${r.converted} 页页型（架构/流程/对照），未改动任何文字内容`)
    }
    if (r.unmet.length) {
      // 如实告知缺口，避免用户以为"配额已经达标"
      toast.warning(`大纲页型仍不达标：${r.unmet[0]}${r.unmet.length > 1 ? ` 等 ${r.unmet.length} 项` : ""}，可在下一步手动调整`)
    }
    return r.plan
  } catch {
    return plan
  }
}



/** 统一确认对话框请求（替代 window.confirm，由 View 层挂 ConfirmDialog 渲染） */
type ConfirmRequestState = {
  title: string
  description?: string
  tone?: "default" | "danger"
  confirmText?: string
  action: () => void
}

export function usePptQuote() {
  const costConfirm = useCostConfirm()

  // ------------------------------ 统一确认对话框 ------------------------------
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequestState | null>(null)
  const requestConfirm = useCallback((req: ConfirmRequestState) => setConfirmRequest(req), [])
  const closeConfirmRequest = useCallback(() => setConfirmRequest(null), [])
  const runConfirmRequest = useCallback(() => {
    const req = confirmRequest
    setConfirmRequest(null)
    req?.action()
  }, [confirmRequest])

  // ------------------------------ 登录态 ------------------------------
  const [userId, setUserId] = useState<string | null>(() => decodeRhToken()?.sub ?? null)
  const [, setAccountInfo] = useState<RhAccountInfo | null>(null)

  const handleAccountChange = useCallback((account: RhAccountInfo | null) => {
    setAccountInfo(account)
    const uid = account?.userId ?? decodeRhToken()?.sub ?? null
    setUserId(uid)
  }, [])

  // ------------------------------ 模型选择（统一网关） ------------------------------
  const [modelOptions, setModelOptions] = useState<ModelRef[]>([])
  const [selectedModelKey, setSelectedModelKey] = useState("")
  // T1（2026-11-22）：可用模型清单加载中——ModelSelect 据此显示加载中而非「未配置」假结论
  const [modelOptionsLoading, setModelOptionsLoading] = useState(true)

  const loadModelOptions = useCallback(async () => {
    setModelOptionsLoading(true)
    const av = await resolveAvailableModels()
    setModelOptions(av.models)
    setSelectedModelKey((prev) =>
      prev && av.models.some((m) => modelRefKey(m) === prev)
        ? prev
        : av.defaultRef
          ? modelRefKey(av.defaultRef)
          : "",
    )
  }, [])

  useEffect(() => {
    // loadModelOptions 一进来就 setModelOptionsLoading(true)，同步调用会级联渲染
    if (userId) void Promise.resolve().then(() => loadModelOptions())
  }, [userId, loadModelOptions])

  // 循环 9 A2：实例级模型引用（null = 平台内置默认）
  const activeModelRef = useRef<ModelRef | null>(null)
  useEffect(() => {
    activeModelRef.current = modelOptions.find((m) => modelRefKey(m) === selectedModelKey) ?? null
  }, [modelOptions, selectedModelKey])

  const handleSelectModel = useCallback((key: string) => setSelectedModelKey(key), [])

  // ------------------------------ 全站技能带入（PPT 侧 2 个功能点） ------------------------------
  const deckSkills = useScopeSkills("ppt-deck", userId ?? undefined)
  const quoteSkills = useScopeSkills("quote-draft", userId ?? undefined)

  const handleGenError = useCallback((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err)
    toast.error(msg || "生成失败，请重试")
  }, [])

  // ------------------------------ 视图切换 ------------------------------
  const [activeView, setActiveView] = useState<"deck" | "quote">("deck")

  // ------------------------------ 素材选项（方案 / 标书项目） ------------------------------
  const [solutionOptions, setSolutionOptions] = useState<MaterialOption[]>([])
  const [bidOptions, setBidOptions] = useState<MaterialOption[]>([])
  const [materialLoading, setMaterialLoading] = useState(false)

  const loadMaterialOptions = useCallback(async (uid: string) => {
    setMaterialLoading(true)
    try {
      const [sols, bids] = await Promise.all([
        // B6：perPage 提到 200（服务端缺省 50 会静默截断）；下拉素材类不加 UI 提示，
        // 单页 200 条为边界，超出属极端场景
        apiFetch<ListResponse<SolutionRow>>(`/api/solutions?rh_user_id=${encodeURIComponent(uid)}&page=1&perPage=200`).catch(() => ({
          items: [] as SolutionRow[],
        })),
        apiFetch<ListResponse<BidRow>>(`/api/bid_projects?rh_user_id=${encodeURIComponent(uid)}&page=1&perPage=200`).catch(() => ({
          items: [] as BidRow[],
        })),
      ])
      setSolutionOptions(
        (sols.items ?? []).map((s) => ({
          id: s.id,
          type: "solution" as const,
          name: s.solution_name || "未命名方案",
          desc: [s.hospital, s.outline?.length ? `${s.outline.length} 章大纲` : "", s.doc_status === "done" ? "已成稿" : ""]
            .filter(Boolean)
            .join(" · "),
        })),
      )
      setBidOptions(
        (bids.items ?? []).map((b) => ({
          id: b.id,
          type: "bid" as const,
          name: b.project_name || "未命名项目",
          desc: [b.hospital, b.tender_no].filter(Boolean).join(" · "),
        })),
      )
    } finally {
      setMaterialLoading(false)
    }
  }, [])

  /**
   * 2026-11-03：素材读取拆成两段。
   *   fetchMaterialParts → { base, atoms }（base 全体共用，atoms 按页各给各的）
   *   fetchMaterialText  → 纯字符串（兼容报价草稿等旧调用点）
   */
  const fetchMaterialParts = useCallback(async (ref: MaterialRef): Promise<{ base: string; atoms: PageAtomMap }> => {
    const path = ref.type === "solution" ? `/api/solutions/${ref.id}` : `/api/bid_projects/${ref.id}`
    const rec = await apiFetch<MaterialDetail>(path)
    const outline = (ref.type === "solution" ? rec.outline : rec.bid_outline) ?? []
    const chapters = (ref.type === "solution" ? rec.chapters : rec.bid_chapters) ?? []
    // R149：标书项目带上招标原文节选，否则仅有大纲/章节时素材实质为空，生成会凭空编造事实
    const base = buildMaterialText(ref.name, outline, chapters, 4200, ref.type === "bid" ? rec.tender_text ?? "" : "")

    // 2026-11-03 改为返回 { base, atoms } 两部分：
    // base = 原有素材（全体页共用）；atoms = 按页检索的知识原子（每页只给自己的）。
    // 上一版把全部原子拼成一块塞进共用素材，6 页分 16 条原子，每页只有 2-3 条份额，
    // 实测原子利用远低于标书侧（那边是章级定向，命中率 100%）。
    const atoms = await fetchAtomsForProject(userId, ref.name)
    return { base, atoms }
  }, [userId])

  /** 纯字符串版素材（兼容报价草稿等只吃文本的旧调用点） */
  const fetchMaterialText = useCallback(async (ref: MaterialRef): Promise<string> => {
    const { base, atoms } = await fetchMaterialParts(ref)
    const allHits = [...atoms.values()].flat()
    const blocks = atomsToMaterialBlock(allHits)
    return blocks ? `${base}\n\n【已审核知识原子（我方真实产品能力与政策依据，优先引用这些口径）】\n${blocks}`.slice(0, 7200) : base
  }, [fetchMaterialParts])

  // ------------------------------ PPT 列表 ------------------------------
  const [deckList, setDeckList] = useState<DeckRecord[]>([])
  const [deckListLoading, setDeckListLoading] = useState(false)
  const [deckSearch, setDeckSearch] = useState("")

  const loadDecks = useCallback(async (uid: string) => {
    setDeckListLoading(true)
    try {
      const data = await apiFetch<ListResponse<DeckRecord>>(
        // B6：perPage 提到 200，避免服务端缺省 50 静默截断列表
        `/api/ppt_decks?rh_user_id=${encodeURIComponent(uid)}&page=1&perPage=200`,
      )
      setDeckList((data.items ?? []).map(sanitizeDeck))
    } catch {
      toast.error("PPT 列表加载失败，请稍后重试")
    } finally {
      setDeckListLoading(false)
    }
  }, [])

  const filteredDecks = useMemo(() => {
    const kw = deckSearch.trim().toLowerCase()
    if (!kw) return deckList
    return deckList.filter(
      (d) => d.deck_name?.toLowerCase().includes(kw) || d.audience?.toLowerCase().includes(kw),
    )
  }, [deckList, deckSearch])

  // ------------------------------ PPT 视图与编辑器 ------------------------------
  const [deckMode, setDeckMode] = useState<"list" | "wizard" | "editor">("list")
  const [activeDeck, setActiveDeck] = useState<DeckRecord | null>(null)
  const activeDeckRef = useRef<DeckRecord | null>(null)
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0)
  // 2026-10-30 补齐：新增 check 页签（素材来源 / 模板映射 / 页面检查）
  const [editorTab, setEditorTab] = useState<"edit" | "preview" | "check">("edit")
  const [slideAiKind, setSlideAiKind] = useState<RefineKind | null>(null)
  // R249：占位/空白页「一键补全」进行态与进度文案
  const [fillingBlank, setFillingBlank] = useState(false)
  const [fillProgress, setFillProgress] = useState("")

  const deckPersistRef = useRef<number | null>(null)
  // B4：防抖保存失败标志——quiet 模式下不弹 toast，改由编辑器顶部非阻断横幅提示，
  // 成功落盘自动清除；beforeunload 据此拦截关页防丢改动
  const [deckPersistFailed, setDeckPersistFailed] = useState(false)

  const applyDeckState = useCallback((next: DeckRecord | null) => {
    activeDeckRef.current = next
    setActiveDeck(next)
    if (next) setDeckList((prev) => prev.map((d) => (d.id === next.id ? next : d)))
  }, [])

  const runDeckPersistOnce = useCallback(async (rec: DeckRecord, quiet: boolean): Promise<boolean> => {
    try {
      await apiFetch(`/api/ppt_decks/${rec.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          deck_name: rec.deck_name,
          slides: rec.slides,
          doc_status: rec.doc_status,
        }),
      })
      setDeckPersistFailed(false)
      return true
    } catch {
      setDeckPersistFailed(true)
      if (!quiet) toast.error("保存失败，请检查网络后重试")
      return false
    }
  }, [])

  // 循环 9 A1：整包覆盖 PATCH 在飞串行 + coalesce——有在飞请求时只存最新快照，
  // 在飞 settle 后自动续发一次，杜绝慢旧响应后落定覆盖新数据；失败标志以最后一次实际请求为准
  const deckInflightRef = useRef<Promise<boolean> | null>(null)
  const deckPendingNextRef = useRef<{ rec: DeckRecord; quiet: boolean } | null>(null)
  const persistDeck = useCallback(
    (rec: DeckRecord, quiet = true): Promise<boolean> => {
      const start = (r: DeckRecord, q: boolean): Promise<boolean> => {
        const p = runDeckPersistOnce(r, q).then((ok) => {
          if (deckInflightRef.current === p) deckInflightRef.current = null
          const next = deckPendingNextRef.current
          if (next) {
            deckPendingNextRef.current = null
            void start(next.rec, next.quiet)
          }
          return ok
        })
        deckInflightRef.current = p
        return p
      }
      if (deckInflightRef.current) {
        deckPendingNextRef.current = { rec, quiet }
        return deckInflightRef.current
      }
      return start(rec, quiet)
    },
    [runDeckPersistOnce],
  )

  const scheduleDeckPersist = useCallback(
    (rec: DeckRecord) => {
      if (deckPersistRef.current) window.clearTimeout(deckPersistRef.current)
      deckPersistRef.current = window.setTimeout(() => {
        deckPersistRef.current = null
        void persistDeck(rec, true)
      }, 1200)
    },
    [persistDeck],
  )

  const flushDeckPersist = useCallback(() => {
    if (deckPersistRef.current) {
      window.clearTimeout(deckPersistRef.current)
      deckPersistRef.current = null
      const rec = activeDeckRef.current
      if (rec) void persistDeck(rec, true)
    }
  }, [persistDeck])

  // B4：失败横幅「立即保存」——清掉 pending 防抖后立刻落盘，成败都有明确反馈
  const saveDeckNow = useCallback(async () => {
    if (deckPersistRef.current) {
      window.clearTimeout(deckPersistRef.current)
      deckPersistRef.current = null
    }
    const rec = activeDeckRef.current
    if (!rec) return
    const ok = await persistDeck(rec, false)
    if (ok) toast.success("已保存")
  }, [persistDeck])

  const mutateDeck = useCallback(
    (fn: (d: DeckRecord) => DeckRecord) => {
      const cur = activeDeckRef.current
      if (!cur) return
      const next = fn(cur)
      applyDeckState(next)
      scheduleDeckPersist(next)
    },
    [applyDeckState, scheduleDeckPersist],
  )

  // ------------------------------ 新建 PPT 向导 ------------------------------
  const [wDeckName, setWDeckName] = useState("")
  const [wDeckType, setWDeckType] = useState<DeckTypeKey>("general")
  const [wTopic, setWTopic] = useState("")
  const [wAudience, setWAudience] = useState("院领导")
  const [wDuration, setWDuration] = useState("15")
  const [wKeyPoints, setWKeyPoints] = useState("")
  const [wMaterial, setWMaterial] = useState<MaterialRef | null>(null)
  const [deckGenerating, setDeckGenerating] = useState(false)
  const [deckProgress, setDeckProgress] = useState("")

  const suggestedPageCount = useMemo(() => suggestPageCount(Number(wDuration) || 10), [wDuration])
  // 目标页数：用户在向导里可直接指定；留空则按汇报时长的建议页数
  const [wPages, setWPages] = useState("")
  const targetPageCount = useMemo(() => {
    const n = Math.round(Number(wPages))
    if (!Number.isFinite(n) || n <= 0) return suggestedPageCount
    return Math.max(1, Math.min(40, n))
  }, [wPages, suggestedPageCount])

  // 导出页面切换动画（deck 级，导出时注入 OOXML；不持久化）
  const [deckTransition, setDeckTransition] = useState<DeckTransition>("fade")

  // 整册配图开关（向导）：
  //   "off"        不自动配图（逐页手动）
  //   "search"     生成后自动匹配本地素材库「01_架构图」，配不上标缺
  //   "search+ai"  兼容旧值：2026-11-19 起与 "search" 行为一致（网图/AI 插画已停用）
  const [autoFigureMode, setAutoFigureMode] = useState<"off" | "search" | "search+ai">("search")
  const [fillMode, setFillMode] = useState<DeckFillMode | null>(null)
  // 逐页匹配的当页 busy 状态（0 = 闲置；kind 沿用 "search" 以免改动展示层契约）
  const [slideFigureBusy, setSlideFigureBusy] = useState<{ index: number; kind: "search" | "" }>({ index: -1, kind: "" })
  // TDZ 规避：`runAutoFigure` 定义在 `doGenerateDeck` 之后，deps 数组不能直接引用；
  // 用 ref 中转，定义完成后用 useEffect 同步，`doGenerateDeck` 中只读 `ref.current`。
  const runAutoFigureRef = useRef<((mode: "off" | "search" | "search+ai") => Promise<void>) | null>(null)

  // 真实配图：从医院官网取候选图池 + 逐页插入
  const [imagePool, setImagePool] = useState<{ source: string; loading: boolean; urls: string[]; error: string }>({
    source: "",
    loading: false,
    urls: [],
    error: "",
  })
  const [slideImageBusy, setSlideImageBusy] = useState(false)

  const openNewDeckWizard = useCallback(() => {
    flushDeckPersist()
    setWDeckName("")
    setWDeckType("general")
    setWTopic("")
    setWAudience("院领导")
    setWDuration("15")
    setWPages("")
    setWKeyPoints("")
    setWMaterial(null)
    setImagePool({ source: "", loading: false, urls: [], error: "" })
    applyDeckState(null)
    setDeckMode("wizard")
  }, [applyDeckState, flushDeckPersist])

  const closeDeckWizard = useCallback(() => {
    if (deckGenerating) return
    setDeckMode("list")
  }, [deckGenerating])

  const backToDeckList = useCallback(() => {
    flushDeckPersist()
    applyDeckState(null)
    setDeckMode("list")
    setEditorTab("edit")
  }, [applyDeckState, flushDeckPersist])

  const [reshapeSuggestions, setReshapeSuggestions] = useState<ReshapeSuggestion[]>([])
  /** 读取某册已存的整形建议（不在这里 setState——由打开/生成两个事件点显式触发，避免 effect 里同步 setState） */
  const readReshapeSuggestions = useCallback((deckId: string): void => {
    try {
      const raw = window.localStorage.getItem(`pp_reshape_suggestions_${deckId}`)
      const parsed: unknown = raw ? JSON.parse(raw) : []
      setReshapeSuggestions(Array.isArray(parsed) ? (parsed as ReshapeSuggestion[]) : [])
    } catch {
      setReshapeSuggestions([])
    }
  }, [])

  const openDeck = useCallback(
    (rec: DeckRecord) => {
      flushDeckPersist()
      const clean = sanitizeDeck(rec)
      applyDeckState(clean)
      setCurrentSlideIndex(0)
      setEditorTab("edit")
      setDeckMode("editor")
      // P0-2 收口：切册时读取该册已存的整形建议（此前全仓无人读取，建议永远落不了地）
      readReshapeSuggestions(clean.id)
      // B4：切换 PPT 时清除上一份的保存失败横幅态
      setDeckPersistFailed(false)
    },
    [applyDeckState, flushDeckPersist, readReshapeSuggestions],
  )

  const deleteDeck = useCallback(
    (rec: DeckRecord) => {
      requestConfirm({
        title: "删除 PPT",
        description: `确定删除「${rec.deck_name}」吗？删除后不可恢复。`,
        tone: "danger",
        confirmText: "删除",
        action: () => {
          void (async () => {
            try {
              await apiFetch(`/api/ppt_decks/${rec.id}`, { method: "DELETE" })
              setDeckList((prev) => prev.filter((d) => d.id !== rec.id))
              if (activeDeckRef.current?.id === rec.id) {
                applyDeckState(null)
                setDeckMode("list")
              }
              toast.success("已删除")
            } catch {
              toast.error("删除失败，请稍后重试")
            }
          })()
        },
      })
    },
    [applyDeckState, requestConfirm],
  )

  const doGenerateDeck = useCallback(async () => {
    const topic = wTopic.trim()
    const pageCount = targetPageCount
    const deckName = wDeckName.trim() || defaultDeckName(topic)
    const ctx = {
      deckType: wDeckType,
      topic,
      audience: wAudience,
      keyPoints: wKeyPoints,
      materialText: "",
    }
    setDeckGenerating(true)
    try {
      // 2026-11-03：按页定向注入知识原子。
      // 上一版把「所有页的原子」拼成一块塞进 ctx.materialText，结果 6 页共用 16 条原子，
      // 每页只分到 2-3 条的注意力份额（实测 PPT 的原子利用远低于标书侧）。
      // 现在拆成 baseMaterial（原有素材，全体共用）+ pageAtoms（按页各给各的）。
      let baseMaterial = ""
      let pageAtoms: PageAtomMap = new Map()
      if (wMaterial) {
        setDeckProgress("正在读取方案/标书素材…")
        try {
          const mat = await fetchMaterialParts(wMaterial)
          baseMaterial = mat.base
          pageAtoms = mat.atoms
          ctx.materialText = baseMaterial
        } catch {
          toast.error("素材读取失败，将不使用素材直接生成")
        }
      }
      let slides: Slide[]
      // R135：逐页生成韧性——单发/单批的瞬时失败或返空不再整单陪葬：
      // 每批自动重试 1 次，仍失败按大纲原位留「仅标题占位页」（emptySlide 无正文
      // 且 layout=auto，不会被自动配图选中二次烧钱），保住骨架供编辑器逐页补全；
      // 全军覆没才报错且不建空壳 deck。口径对齐标书批量编排「单批失败重试 1 次后跳过」。
      let placeholderCount = 0

      /**
       * 逐页生成路径（大纲 → 每页独立生成/校验/重试）。
       * 抽成内部函数是为了让单发路径在「模型严重偷懒」时能**回退到它**重做，
       * 而不是补一堆空占位糊弄（2026-11-05 修，详见下方 decideSingleCallOutcome 注释）。
       */
      const buildAttachedPlan = async (): Promise<SlidePlan[]> => {
        // 一键直出即使 ≤10 页单发全册成功，也必须先抽场景模版，不能再跳过 attachLibrarySceneRefs
        if (!mustAttachLibraryScenes({ pageCount, fillMode })) {
          throw new Error("生成前需要先抽取场景模版")
        }
        setDeckProgress("正在生成整体大纲…")
        const outlineText = await llmGenerate(buildDeckOutlineMessages(ctx, pageCount), MAX_TOKENS_OUTLINE, "ppt-deck", activeModelRef.current)
        const rawPlan: SlidePlan[] = enforceOutlineQuotaWithToast(
          normalizeSlidePlan(parseJsonLoose(outlineText), pageCount),
          pageCount,
        )
        const outlineVerdict = decideSingleCallOutcome(rawPlan.length, pageCount)
        let planWithFloor: SlidePlan[] = rawPlan
        if (outlineVerdict.action !== "accept") {
          const missing = pageCount - rawPlan.length
          const ph = buildPlaceholderSlides(missing)
          const phPlans: SlidePlan[] = ph.map((s) => ({
            id: s.id,
            title: s.title,
            intent: "",
            kind: "bullets" as const,
          }))
          const closeIdx = rawPlan.findIndex(
            (p, i) => i === rawPlan.length - 1 && (p.kind === "summary" || /谢谢|致谢|Q\s*&\s*A|提问/i.test(p.title)),
          )
          planWithFloor =
            closeIdx >= 0 ? [...rawPlan.slice(0, closeIdx), ...phPlans, rawPlan[closeIdx]] : [...rawPlan, ...phPlans]
          toast.warning(
            `AI 本次大纲只给了 ${outlineVerdict.got} 页（目标 ${pageCount} 页），已补齐 ${missing} 页占位，可在编辑器逐页「AI 补全」`,
          )
        }
        const withSourceRefs = hasMaterials() ? attachSourceRefs(planWithFloor, 3) : planWithFloor
        setDeckProgress("正在按场景文件抽取现成参考页…")
        const plan: SlidePlan[] = await attachLibrarySceneRefs(withSourceRefs)
        if (hasMaterials()) {
          const refCount = plan.reduce((n, p) => n + (p.sourceRefs?.length ?? 0), 0)
          if (refCount > 0) setDeckProgress(`已从素材库为 ${plan.filter((p) => p.sourceRefs?.length).length} 页召回参考片段`)
        }
        return plan
      }

      const generateByPages = async (plan: SlidePlan[]): Promise<Slide[]> => {
        const allTitles = plan.map((p) => p.title)
        const results = await generateSlidesByPage({
          plan,
          allTitles,
          concurrency: 2,
          maxAttempts: 2,
          buildMessages: (one) => buildSlideContentMessages(withPageAtoms(ctx, baseMaterial, pageAtoms, one.title), one, allTitles),
          atomRefsFor: (one) => atomSourceRefsForPage(pageAtoms, one.title),
          callLlm: (msgs) => llmGenerate(msgs, MAX_TOKENS_LONGFORM, "ppt-deck", activeModelRef.current),
          onProgress: (done, total, title, retrying) =>
            setDeckProgress(
              retrying
                ? `「${title}」生成不合法，正在重试（${done}/${total}）…`
                : `正在逐页生成内容（${done}/${total}）：${title}`,
            ),
        })
        const out: Slide[] = []
        results.forEach((r) => {
          if (r.slide) {
            out.push(r.slide)
          } else {
            out.push(emptySlide(r.plan.title))
            placeholderCount += 1
          }
        })
        const failedCount = results.filter((r) => !r.slide).length
        if (failedCount) {
          const names = results.filter((r) => !r.slide).map((r) => r.plan.title).slice(0, 3)
          toast.warning(
            `${failedCount} 页生成未通过校验已留标题占位（${names.join("、")}${failedCount > 3 ? " 等" : ""}），可在编辑器逐页补全`,
          )
        }
        if (!out.length || placeholderCount === out.length) throw new Error("PPT 逐页生成均未成功，请稍后重试")
        return applyPlanProvenanceToSlides(out, plan)
      }

      const attachedPlan = await buildAttachedPlan()
      if (pageCount <= SINGLE_CALL_MAX_PAGES) {
        const singleCallAtoms = [...pageAtoms.values()].flat()
        const singleCtx = singleCallAtoms.length
          ? (() => {
              const block = atomsToMaterialBlock(singleCallAtoms)
              return block
                ? { ...ctx, materialText: `${baseMaterial}

【本册可用知识原子（我方真实能力，优先引用）】
${block}` }
                : ctx
            })()
          : ctx
        const singleGot = await withGenerationRetry(
          async (attempt) => {
            setDeckProgress(attempt === 0 ? `正在生成 ${pageCount} 页内容…` : "生成未完成，正在自动重试…")
            const text = await llmGenerate(buildDeckSingleMessages(singleCtx, pageCount), MAX_TOKENS_LONGFORM, "ppt-deck", activeModelRef.current)
            return normalizeSlides(parseJsonLoose(text), attachedPlan, pageCount)
          },
          {
            isEmptyResult: (got) => got.length === 0,
            emptyMessage: "AI 返回的页数明显不足，请重试",
          },
        )
        const verdict = decideSingleCallOutcome(singleGot.length, pageCount)
        if (verdict.action === "fallback") {
          toast.info(
            `单次生成只返回 ${verdict.got}/${pageCount} 页，改为逐页生成确保内容完整（每页独立校验）`,
          )
          placeholderCount = 0
          slides = await generateByPages(attachedPlan)
        } else {
          slides = applyPlanProvenanceToSlides(singleGot, attachedPlan)
          if (verdict.action === "pad") {
            slides = insertBeforeClosing(slides, buildPlaceholderSlides(verdict.missing))
            toast.warning(
              `AI 本次只生成了 ${verdict.got} 页（目标 ${pageCount} 页），已补齐 ${verdict.missing} 页占位页，可在编辑器逐页「AI 补全」`,
            )
          }
          if (pageAtoms.size) {
            slides = slides.map((sl) => {
              const refs = atomSourceRefsForPage(pageAtoms, sl.title)
              if (!refs.length) return sl
              const existing = sl.sourceRefs ?? []
              const merged = [
                ...existing,
                ...refs.filter((a) => !existing.some((r) => r.chunkId === a.chunkId || r.materialName === a.materialName)),
              ].slice(0, 4)
              return merged.length ? { ...sl, sourceRefs: merged } : sl
            })
          }
        }
      } else {
        slides = await generateByPages(attachedPlan)
      }

      // 2026-11-04：恢复「生成后自动整形」——纯文字页在落库前确定性转成图表/架构/流程/要点矩阵。
      // （2026-10-30 曾关掉它、只把建议写进 localStorage，但全仓无人读取该键，
      //  建议永远落不了地，用户实测「生成的内容还是走的纯文字」，故恢复。）
      slides = autoReshapeSlides(slides)
      slides = applyDeckTextPolicy(slides).map((s) =>
        downgradeImagelessLayout({ ...s, fillMode: s.fillMode ?? fillMode ?? undefined }),
      )
      if (fillMode === "template") {
        setDeckProgress("正在按模版页填入内容并保留原图…")
        slides = await applyTemplateImagesToSlides(slides, fillMode)
      }
      // 整形后仍无视觉形态的残余页，继续给出可选建议（不自动应用，留待用户手动微调）
      const reshapeSuggestions = suggestReshape(slides)
      const created = await apiFetch<DeckRecord>("/api/ppt_decks", {
        method: "POST",
        body: JSON.stringify({
          rh_user_id: userId,
          deck_name: deckName,
          deck_type: wDeckType,
          audience: wAudience,
          duration_min: Number(wDuration) || 10,
          material_ref: wMaterial ? JSON.stringify(wMaterial) : "",
          slides,
          doc_status: "done",
        }),
      })
      const rec = sanitizeDeck(created)
      // 2026-10-30（问题 5）：整形建议**不自动应用**，存到本地供界面提示用户一键应用
      if (reshapeSuggestions.length) {
        try {
          window.localStorage.setItem(`pp_reshape_suggestions_${rec.id}`, JSON.stringify(reshapeSuggestions))
          setReshapeSuggestions(reshapeSuggestions)
        } catch {
          /* 隐私模式/超配额时静默降级：建议不展示也不影响主流程 */
        }
      }
      setDeckList((prev) => [rec, ...prev])
      applyDeckState(rec)
      setCurrentSlideIndex(0)
      setEditorTab("edit")
      setDeckMode("editor")
      if (placeholderCount > 0) {
        toast.warning(`${rec.slides.length - placeholderCount}/${rec.slides.length} 页已生成，${placeholderCount} 页未成功已留标题占位，可在编辑器逐页补全后导出`)
      } else {
        toast.success(`已生成 ${rec.slides.length} 页，可逐页精修后导出`)
      }
      // 2026-11-04 E 项：生成后立刻给一句结构自检（空页/缺图示/纯文字比例），
      // 别等导出才在门禁里一次性砸给用户。
      const structure = buildStructureReport(rec.slides)
      if (structure.totalPages > 0) {
        if (structure.ok) toast.info(reportToastLine(structure))
        else toast.warning(reportToastLine(structure))
      }
      // 自动配图（开关开启时）：失败不阻断主流程，内部已 catch
      if (autoFigureMode !== "off") {
        // 释放当前 deckGenerating 锁后，自动配图会重新上锁
        setDeckGenerating(false)
        setDeckProgress("")
        await runAutoFigureRef.current?.(autoFigureMode)
      }
    } catch (err) {
      handleGenError(err)
    } finally {
      setDeckGenerating(false)
      setDeckProgress("")
    }
  }, [
    applyDeckState,
    autoFigureMode,
    fillMode,
    // 2026-11-03：素材读取改为 fetchMaterialParts（按页拆分：base 共用 + atoms 按页）。
    // fetchMaterialText 在本回调里已不再使用（那是给报价草稿等旧调用点的兼容版）。
    fetchMaterialParts,
    handleGenError,
    targetPageCount,
    userId,
    wAudience,
    wDeckName,
    wDeckType,
    wDuration,
    wKeyPoints,
    wMaterial,
    wTopic,
  ])

  const startDeckGeneration = useCallback(() => {
    if (!wTopic.trim()) {
      toast.error("请填写汇报主题")
      return
    }
    const modeLock = requireFillMode(fillMode)
    if (!modeLock.ok) {
      toast.error(modeLock.reason)
      return
    }
    costConfirm.runWithCostConfirm(() => {
      void doGenerateDeck()
    }, `将调用 AI 生成整份 PPT 大纲与逐页内容，${costTextForModel(activeModelRef.current)}${skillCostSuffix("ppt-deck")}，具体以 RunningHub 为准`)
  }, [costConfirm, doGenerateDeck, fillMode, wTopic])

  // -------------------------------------------------------------------------
  // 2026-10-30 补齐（四步向导第 4 步）：大纲先生成 → 用户确认 → 再逐页生成
  //
  // 为什么拆两步：需求明确要求「用户确认/编辑大纲后，才能逐页生成或搜索图片，
  // 避免无效调用」。原来是一键直出（大纲藏在内部），用户无法在看到结构前干预，
  // 一旦结构不对就是整册返工。
  //
  // 关键设计：runDeckGeneration 承接「已确定的大纲 → 逐页生成 → 落库」，
  // doGenerateDeck（一键直出）与 generateFromOutline（确认后生成）共用它，
  // 保证两条路径行为完全一致，不存在两套逻辑。
  // -------------------------------------------------------------------------
  const [draftOutline, setDraftOutline] = useState<SlidePlan[] | null>(null)

  /** 核心：按给定大纲逐页生成并落库（供一键直出与"确认后生成"复用） */
  const runDeckGeneration = useCallback(
    async (ctx: DeckContext, plan: SlidePlan[]): Promise<DeckRecord> => {
      const deckName = wDeckName.trim() || defaultDeckName(wTopic)
      const allTitles = plan.map((p) => p.title)
      let slides: Slide[] = []
      let placeholderCount = 0

      let baseMaterial = ctx.materialText || ""
      let pageAtoms: PageAtomMap = new Map()
      if (wMaterial) {
        try {
          const mat = await fetchMaterialParts(wMaterial)
          baseMaterial = mat.base
          pageAtoms = mat.atoms
          ctx.materialText = baseMaterial
        } catch {
          // P0-3：失败要说出后果——不只是"不用素材"，而是"这次生成不会有知识库依据"。
          // 用户据此能决定：先重试读素材，还是接受一册没有来源的稿子。
          toast.error(
            "素材读取失败：本册不会带知识库依据与来源标记（生成不受影响，可稍后重新生成以补上来源）",
            { duration: 8000 },
          )
        }
      }

      // 逐页生成 + Schema 校验 + 单页重试（1 页/批，单页失败只影响该页）
      // 与一键直出 generateByPages 同一套：fetchMaterialParts + withPageAtoms
      const results = await generateSlidesByPage({
        plan,
        allTitles,
        concurrency: 2,
        maxAttempts: 2,
        buildMessages: (one) => buildSlideContentMessages(withPageAtoms(ctx, baseMaterial, pageAtoms, one.title), one, allTitles),
        // P0-3：与一键直出同口径，把该页知识原子写进 sourceRefs
        atomRefsFor: (one) => atomSourceRefsForPage(pageAtoms, one.title),
        callLlm: (msgs) => llmGenerate(msgs, MAX_TOKENS_LONGFORM, "ppt-deck", activeModelRef.current),
        onProgress: (done, total, title, retrying) =>
          setDeckProgress(
            retrying
              ? `「${title}」生成不合法，正在重试（${done}/${total}）…`
              : `正在逐页生成内容（${done}/${total}）：${title}`,
          ),
      })
      for (const r of results) {
        if (r.slide) slides.push(r.slide)
        else {
          slides.push(emptySlide(r.plan.title))
          placeholderCount += 1
        }
      }
      const failedCount = results.filter((r) => !r.slide).length
      if (failedCount) {
        const names = results.filter((r) => !r.slide).map((r) => r.plan.title).slice(0, 3)
        toast.warning(
          `${failedCount} 页生成未通过校验已留标题占位（${names.join("、")}${failedCount > 3 ? " 等" : ""}），可在编辑器逐页补全`,
        )
      }
      if (!slides.length || placeholderCount === slides.length) throw new Error("PPT 逐页生成均未成功，请稍后重试")

      // 2026-11-04：恢复生成后自动整形（与 doGenerateDeck 同一口径，两条落库路径行为必须一致）
      slides = autoReshapeSlides(slides)
      slides = applyDeckTextPolicy(slides).map((s) =>
        downgradeImagelessLayout({ ...s, fillMode: s.fillMode ?? fillMode ?? undefined }),
      )
      if (fillMode === "template") {
        setDeckProgress("正在按模版页填入内容并保留原图…")
        slides = await applyTemplateImagesToSlides(slides, fillMode)
      }
      // 整形后仍无视觉形态的残余页留可选建议
      const reshapeSuggestions = suggestReshape(slides)
      const created = await apiFetch<DeckRecord>("/api/ppt_decks", {
        method: "POST",
        body: JSON.stringify({
          rh_user_id: userId,
          deck_name: deckName,
          deck_type: wDeckType,
          audience: wAudience,
          duration_min: Number(wDuration) || 10,
          material_ref: wMaterial ? JSON.stringify(wMaterial) : "",
          slides,
          doc_status: "done",
        }),
      })
      const rec = sanitizeDeck(created)
      if (reshapeSuggestions.length) {
        try {
          window.localStorage.setItem(`pp_reshape_suggestions_${rec.id}`, JSON.stringify(reshapeSuggestions))
          setReshapeSuggestions(reshapeSuggestions)
        } catch {
          /* 隐私模式/超配额：建议不展示也不影响主流程 */
        }
      }
      setDeckList((prev) => [rec, ...prev])
      applyDeckState(rec)
      setCurrentSlideIndex(0)
      setEditorTab("edit")
      setDeckMode("editor")
      if (placeholderCount > 0) {
        toast.warning(`${rec.slides.length - placeholderCount}/${rec.slides.length} 页已生成，${placeholderCount} 页未成功已留标题占位，可在编辑器逐页补全后导出`)
      } else {
        toast.success(`已生成 ${rec.slides.length} 页，可逐页精修后导出`)
      }
      // 2026-11-04 E 项：与一键直出同一口径的结构自检（两条落库路径行为必须一致）
      const structure = buildStructureReport(rec.slides)
      if (structure.totalPages > 0) {
        if (structure.ok) toast.info(reportToastLine(structure))
        else toast.warning(reportToastLine(structure))
      }
      if (autoFigureMode !== "off") {
        setDeckGenerating(false)
        setDeckProgress("")
        await runAutoFigureRef.current?.(autoFigureMode)
      }
      return rec
    },
    [applyDeckState, autoFigureMode, fetchMaterialParts, fillMode, userId, wAudience, wDeckName, wDeckType, wDuration, wMaterial, wTopic],
  )

  /** 第一步：只生成大纲（不建 deck，不逐页生成） */
  const draftDeckOutline = useCallback(async (): Promise<SlidePlan[] | null> => {
    const topic = wTopic.trim()
    if (!topic) {
      toast.error("请填写汇报主题")
      return null
    }
    const pageCount = targetPageCount
    const ctx: DeckContext = { deckType: wDeckType, topic, audience: wAudience, keyPoints: wKeyPoints, materialText: "" }
    setDeckGenerating(true)
    setDeckProgress("正在生成整体大纲…")
    try {
      if (wMaterial) {
        try {
          const mat = await fetchMaterialParts(wMaterial)
          // 大纲阶段只用共用 base；知识原子留给逐页生成时 withPageAtoms 按页注入
          ctx.materialText = mat.base
        } catch {
          toast.error("素材读取失败，将不使用素材直接生成")
        }
      }
      const outlineText = await llmGenerate(
        buildDeckOutlineMessages(ctx, pageCount),
        MAX_TOKENS_OUTLINE,
        "ppt-deck",
        activeModelRef.current,
      )
      const rawPlan = enforceOutlineQuotaWithToast(
        normalizeSlidePlan(parseJsonLoose(outlineText), pageCount),
        pageCount,
      )
      // 素材检索：大纲阶段就挂上引用，用户在确认时能看到"这页参考了哪份素材"
      const withSourceRefs = hasMaterials() ? attachSourceRefs(rawPlan, 3) : rawPlan
      // 再按场景文件抽取现成页；匹配不到就标「缺现成页」，不编造
      setDeckProgress("正在按场景文件抽取现成参考页…")
      const plan = await attachLibrarySceneRefs(withSourceRefs)
      setDraftOutline(plan)
      const refPages = plan.filter((p) => p.sourceRefs?.length).length
      const sceneHit = plan.filter((p) => p.libraryScene?.status === "matched").length
      const sceneMiss = plan.filter((p) => p.libraryScene?.status === "missing" || p.libraryScene?.status === "unavailable").length
      const sceneBit = sceneHit || sceneMiss ? `，已按场景抽取 ${sceneHit} 页参考、${sceneMiss} 页缺现成页` : ""
      toast.success(`已生成 ${plan.length} 页大纲${refPages ? `，其中 ${refPages} 页引用了素材` : ""}${sceneBit}，请确认后开始逐页生成`)
      return plan
    } catch (e) {
      toast.error(`大纲生成失败：${e instanceof Error ? e.message : String(e)}`)
      return null
    } finally {
      setDeckGenerating(false)
      setDeckProgress("")
    }
  }, [wTopic, targetPageCount, wDeckType, wAudience, wKeyPoints, wMaterial, fetchMaterialParts])

  /** 第二步：按用户确认（可能已编辑）的大纲逐页生成 */
  const generateFromOutline = useCallback(
    async (plan: SlidePlan[]) => {
      if (!plan.length) {
        toast.error("大纲为空，无法生成")
        return
      }
      const modeLock = requireFillMode(fillMode)
      if (!modeLock.ok) {
        toast.error(modeLock.reason)
        return
      }
      setDeckGenerating(true)
      try {
        const ctx: DeckContext = {
          deckType: wDeckType,
          topic: wTopic.trim(),
          audience: wAudience,
          keyPoints: wKeyPoints,
          materialText: "",
        }
        // 素材由 runDeckGeneration 按页读取（fetchMaterialParts + withPageAtoms），此处不再拼成长文本
        await runDeckGeneration(ctx, plan)
        setDraftOutline(null)
      } catch (e) {
        handleGenError(e)
      } finally {
        setDeckGenerating(false)
        setDeckProgress("")
      }
    },
    [runDeckGeneration, wTopic, wDeckType, wAudience, wKeyPoints, handleGenError, fillMode],
  )

  // ------------------------------ 逐页编辑 ------------------------------
  const currentSlide = useMemo(
    () => activeDeck?.slides?.[currentSlideIndex] ?? null,
    [activeDeck, currentSlideIndex],
  )

  const renameDeck = useCallback(
    (displayName: string) => {
      mutateDeck((d) => ({ ...d, deck_name: displayName }))
    },
    [mutateDeck],
  )

  const updateSlide = useCallback(
    (patch: Partial<Slide>) => {
      mutateDeck((d) => ({
        ...d,
        slides: d.slides.map((s, i) => (i === currentSlideIndex ? { ...s, ...patch } : s)),
      }))
    },
    [currentSlideIndex, mutateDeck],
  )

  const addSlide = useCallback(() => {
    const cur = activeDeckRef.current
    if (!cur) return
    const insertAt = Math.min(currentSlideIndex + 1, cur.slides.length)
    const slide = emptySlide("新页面")
    mutateDeck((d) => ({ ...d, slides: [...d.slides.slice(0, insertAt), slide, ...d.slides.slice(insertAt)] }))
    setCurrentSlideIndex(insertAt)
    setEditorTab("edit")
  }, [currentSlideIndex, mutateDeck])

  const deleteSlideAt = useCallback(
    (index: number) => {
      const cur = activeDeckRef.current
      if (!cur) return
      if (cur.slides.length <= 1) {
        toast.error("至少保留一页")
        return
      }
      requestConfirm({
        title: "删除该页",
        description: `确定删除第 ${index + 1} 页「${cur.slides[index]?.title ?? ""}」吗？`,
        tone: "danger",
        confirmText: "删除",
        action: () => {
          mutateDeck((d) => ({ ...d, slides: d.slides.filter((_, i) => i !== index) }))
          setCurrentSlideIndex((prev) => Math.max(0, Math.min(prev, (cur.slides.length ?? 1) - 2)))
        },
      })
    },
    [mutateDeck, requestConfirm],
  )

  const moveSlide = useCallback(
    (index: number, dir: -1 | 1) => {
      const cur = activeDeckRef.current
      if (!cur) return
      const target = index + dir
      if (target < 0 || target >= cur.slides.length) return
      mutateDeck((d) => {
        const slides = [...d.slides]
        const [moved] = slides.splice(index, 1)
        slides.splice(target, 0, moved)
        return { ...d, slides }
      })
      setCurrentSlideIndex(target)
    },
    [mutateDeck],
  )

  const doRefineSlide = useCallback(
    async (deck: DeckRecord, slide: Slide, kind: RefineKind) => {
      setSlideAiKind(kind)
      try {
        const text = await llmGenerate(buildSlideRefineMessages(kind, deck, slide), MAX_TOKENS_OUTLINE, "ppt-deck", activeModelRef.current)
        const refined = normalizeSlides(parseJsonLoose(text), null)[0]
        mutateDeck((d) => ({
          ...d,
          slides: d.slides.map((s) =>
            s.id === slide.id
              ? {
                  ...s,
                  title: refined.title && !/^第\s*\d+\s*页$/.test(refined.title) ? refined.title : s.title,
                  bullets: refined.bullets?.length ? refined.bullets : s.bullets,
                  notes: refined.notes || s.notes,
                }
              : s,
          ),
        }))
        toast.success(`${REFINE_LABEL[kind]}完成`)
      } catch (err) {
        handleGenError(err)
      } finally {
        setSlideAiKind(null)
      }
    },
    [handleGenError, mutateDeck],
  )

  const refineSlide = useCallback(
    (kind: RefineKind) => {
      const deck = activeDeckRef.current
      const slide = deck?.slides?.[currentSlideIndex]
      if (!deck || !slide) return
      costConfirm.runWithCostConfirm(() => {
        void doRefineSlide(deck, slide, kind)
      }, `将调用 AI 执行「${REFINE_LABEL[kind]}」，${costTextForModel(activeModelRef.current)}${skillCostSuffix("ppt-deck")}`)
    },
    [costConfirm, currentSlideIndex, doRefineSlide],
  )

  // ------------------------------ 2026-10-30 AI 润色单段文字（借鉴 ChatPPT / iSlide） ------------------------------
  // 与 refineSlide 的分工：refineSlide 整页重写；polishText 只打磨一段（要点/讲稿/标题），改动面小、可逆。
  const [polishingKey, setPolishingKey] = useState<string | null>(null)

  /**
   * 润色一段文字并回写。
   *
   * @param field  "title" 改当前页标题；"notes" 改讲稿；"bullet:N" 改第 N 条要点
   */
  const polishText = useCallback(
    (field: string, kind: PolishKind) => {
      const deck = activeDeckRef.current
      const slide = deck?.slides?.[currentSlideIndex]
      if (!deck || !slide) return
      const current =
        field === "title" ? slide.title : field === "notes" ? (slide.notes ?? "") : (slide.bullets?.[Number(field.split(":")[1])] ?? "")
      if (!String(current).trim()) {
        toast.info("这段还是空的，先写点内容再润色")
        return
      }
      const doPolish = async () => {
        setPolishingKey(field)
        try {
          const raw = await llmGenerate(
            buildPolishMessages(String(current), kind, { title: slide.title, bullets: slide.bullets }),
            1024,
            "ppt-deck",
            activeModelRef.current,
          )
          const next = parsePolishResult(raw, String(current))
          if (!next.trim() || next.trim() === String(current).trim()) {
            toast.info("润色后没有变化，可能原文已经足够精炼")
            return
          }
          mutateDeck((d) => ({
            ...d,
            slides: d.slides.map((x) => {
              if (x.id !== slide.id) return x
              if (field === "title") return { ...x, title: next }
              if (field === "notes") return { ...x, notes: next }
              const idx = Number(field.split(":")[1])
              const bullets = [...(x.bullets ?? [])]
              if (idx >= 0 && idx < bullets.length) bullets[idx] = next
              return { ...x, bullets }
            }),
          }))
          toast.success(`已${POLISH_LABEL_UI[kind]}这段（${String(current).length} → ${next.length} 字）`)
        } catch (e) {
          toast.error(`润色失败：${e instanceof Error ? e.message : String(e)}`)
        } finally {
          setPolishingKey(null)
        }
      }
      costConfirm.runWithCostConfirm(() => {
        void doPolish()
      }, `将调用 AI「${POLISH_LABEL_UI[kind]}」这段文字，${costTextForModel(activeModelRef.current)}${skillCostSuffix("ppt-deck")}`)
    },
    [costConfirm, currentSlideIndex, mutateDeck],
  )

  // ------------------------------ R249 占位/空白页一键补全（串行、单页失败跳过、封顶 12 页控费） ------------------------------
  const blankSlideCount = useMemo(
    () => (activeDeck?.slides ?? []).filter(isBlankSlide).length,
    [activeDeck],
  )

  const doFillBlankSlides = useCallback(async () => {
    const deck = activeDeckRef.current
    if (!deck) return
    const targets = deck.slides.filter(isBlankSlide).slice(0, 12)
    if (!targets.length) {
      toast.info("没有需要补全的空白页")
      return
    }
    setFillingBlank(true)
    let ok = 0
    try {
      for (let k = 0; k < targets.length; k += 1) {
        const slide = targets[k]
        setFillProgress(`正在补全空白页（${k + 1}/${targets.length}）…`)
        const cur = activeDeckRef.current
        if (!cur) break
        try {
          const text = await llmGenerate(buildSlideRefineMessages("fill", cur, slide), MAX_TOKENS_OUTLINE, "ppt-deck", activeModelRef.current)
          const filled = normalizeSlides(parseJsonLoose(text), null)[0]
          if (filled && filled.bullets?.length) {
            mutateDeck((d) => ({
              ...d,
              slides: d.slides.map((x) =>
                x.id === slide.id
                  ? {
                      ...x,
                      title: filled.title && !/^第\s*\d+\s*页$/.test(filled.title) ? filled.title : x.title,
                      bullets: filled.bullets,
                      notes: filled.notes || x.notes,
                    }
                  : x,
              ),
            }))
            ok += 1
          }
        } catch {
          /* 单页补全失败：跳过继续，其余页照常（口径对齐逐页生成韧性） */
        }
      }
    } finally {
      setFillingBlank(false)
      setFillProgress("")
    }
    if (ok === 0) toast.error("空白页补全均未成功，请稍后逐页重试")
    else if (ok < targets.length) toast.warning(`已补全 ${ok}/${targets.length} 页，其余可在编辑器逐页重试`)
    else toast.success(`已补全 ${ok} 页空白内容`)
  }, [mutateDeck])

  const fillBlankSlides = useCallback(() => {
    costConfirm.runWithCostConfirm(
      () => {
        void doFillBlankSlides()
      },
      `将逐个补全 ${Math.min(blankSlideCount, 12)} 个空白页的正文，${costTextForModel(activeModelRef.current)}${skillCostSuffix("ppt-deck")}`,
    )
  }, [blankSlideCount, costConfirm, doFillBlankSlides])

  // ------------------------------ R169 公司模板主题（上传→提取→导出套用） ------------------------------
  const [deckTemplate, setDeckTemplate] = useState<StoredDeckTemplate | null>(() => loadDeckTemplate())
  /**
   * 内置公司模板的字节（2026-11-05）。与 deckTemplate 分开存：
   * 内置模板 4.93MB > localStorage 上限 3MB，塞不进 StoredDeckTemplate.bytesB64，
   * 只能按需 fetch 后留在内存里。导出时优先用它。
   */
  const [builtinTplBytes, setBuiltinTplBytes] = useState<Uint8Array | null>(null)
  const [builtinTplKey, setBuiltinTplKey] = useState<string | null>(null)
  // 2026-10-30 补齐：模板版式清单与 kind→版式映射（真实版式导出用）
  const [templateOutline, setTemplateOutline] = useState<TemplateOutline | null>(null)
  const [layoutMapping, setLayoutMapping] = useState<TemplateMappingZ>({})
  /**
   * 2026-11-05 修（刷新后模板"半失效"）：
   * deckTemplate 从 localStorage 恢复，但 templateOutline / layoutMapping 只是内存 state，
   * 刷新后变成 null / {} → 界面只显示「当前模板：xxx」，版式清单与映射全空，
   * 且导出时没有 layoutMapping，退回「不分版式」的保真通道。
   * 用户以为模板还在、实际已经半失效。
   *
   * 这里在挂载时把模板字节重新解出来恢复这两项：
   *   · 内置模板：走 fetch（带缓存）；
   *   · 上传模板：从 localStorage 的 bytesB64 解（超 3MB 的原本就没存字节，只能恢复主题）。
   */
  useEffect(() => {
    if (!deckTemplate) return
    // 已有 outline/mapping 就不重复解析（用户可能刚手动调过映射，不能覆盖）
    if (templateOutline && Object.keys(layoutMapping).length) return
    let cancelled = false
    void (async () => {
      try {
        let bytes: Uint8Array | null = builtinTplBytes
        if (!bytes) {
          const builtin = BUILTIN_DECK_TEMPLATES.find((t) => t.label === deckTemplate.name)
          if (builtin) {
            const r = await loadBuiltinTemplateBytes(builtin.key)
            if (cancelled) return
            if ("bytes" in r) {
              setBuiltinTplBytes(r.bytes)
              setBuiltinTplKey(builtin.key)
              bytes = r.bytes
            }
          }
        }
        if (!bytes) bytes = decodeTemplateBytes(deckTemplate)
        if (!bytes || cancelled) return
        const outline = parseTemplateOutline(bytes)
        if (cancelled) return
        setTemplateOutline(outline)
        if (!outline.failure && outline.layouts.length) {
          setLayoutMapping((prev) => (Object.keys(prev).length ? prev : recommendMapping(outline)))
        }
      } catch {
        /* 恢复失败不阻断：保持「仅套主题」的降级态，导出时会有明确提示 */
      }
    })()
    return () => {
      cancelled = true
    }
    // 只在 deckTemplate 变化时跑；templateOutline/layoutMapping 作为"是否已恢复"的判断依据，
    // 不放进依赖（否则恢复完成后会再次触发自身）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deckTemplate])
  // 2026-10-30：导出被门禁拦下时的严重问题清单（界面据此展示"页码+问题+去修复"）
  const [exportBlocking, setExportBlocking] = useState<DeckLintIssue[]>([])
  // 2026-10-30 渲染质检：真实把 pptx 渲染成图再检查（结构层 lint 看不见版面问题）
  const [renderReport, setRenderReport] = useState<{ report: RenderReport; thumbs: { page: number; dataUrl: string; inkRatio: number }[] } | null>(null)
  // -------------------------------------------------------------------------
  // P0-2 收口：整册「形态优化建议」的读取与一键应用。
  //
  // 为什么必须补：生成落库前已有 autoReshapeSlides 自动整形，整形后仍无视觉形态的
  // 残余页会由 suggestReshape 出**可选建议**并写入 localStorage
  // `pp_reshape_suggestions_<deckId>`——但此前全仓没有任何读取/应用入口，
  // 建议永远落不了地（与 2026-10-30 那次「建议写进去没人读」是同一类断链）。
  //
  // 口径：
  //   · 建议只在「检查」页签展示，用户点「应用」才写入——不自动改页面；
  //   · patch 由 suggestReshape 生成（只换形态，数字/名词取自原文），应用时不重调模型；
  //   · 应用成功即清掉该册的建议键；deck 切换时重新读取。
  // -------------------------------------------------------------------------

  const applyReshapeSuggestions = useCallback(() => {
    const rec = activeDeckRef.current
    if (!rec || !reshapeSuggestions.length) return
    const slides = [...(rec.slides ?? [])]
    let applied = 0
    for (const sug of reshapeSuggestions) {
      const idx = sug.slideIndex
      if (!Number.isInteger(idx) || idx < 0 || idx >= slides.length) continue
      slides[idx] = { ...slides[idx], ...(sug.patch ?? {}) }
      applied += 1
    }
    if (!applied) {
      toast.info("建议已过期（页面顺序变了），没有可应用的项")
      try { window.localStorage.removeItem(`pp_reshape_suggestions_${rec.id}`) } catch { /* 忽略 */ }
      setReshapeSuggestions([])
      return
    }
    const next = { ...rec, slides }
    applyDeckState(next)
    void persistDeck(next, true)
    try { window.localStorage.removeItem(`pp_reshape_suggestions_${rec.id}`) } catch { /* 忽略 */ }
    setReshapeSuggestions([])
    toast.success(`已按建议优化 ${applied} 页形态（架构/流程/对照），可在「页面预览」逐页核对`)
  }, [reshapeSuggestions, applyDeckState, persistDeck])
  const [renderChecking, setRenderChecking] = useState(false)
  const [renderCapability, setRenderCapability] = useState<{ ok: boolean; hint: string } | null>(null)
  // 2026-11-17（方案 C·B 线）：导出后 QA 闸门（GordenPPTSkill 内容/母版/标题/目录校验）。
  // 默认开（用户拍板硬闸门）；sidecar 不可用时明确提示并放行（不静默降级）。
  const [qaGateEnabled, setQaGateEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("pp_qa_gate") !== "off"
    } catch {
      return true
    }
  })
  const [qaReport, setQaReport] = useState<import("./deckQaClient").QaReport | null>(null)
  // P29：换册（含新生成、删除当前册后再开别册）即清掉上一册的「导出后报告」。
  // QA 报告与渲染质检结果都是「某一次导出」的结论（面板文案自己写着「最近一次导出」），
  // 只属于跑过的那一册；此前换册只重置保存失败横幅，于是导出过 A 册后再打开从未导出过的 B 册，
  // 「检查」页签仍显示「最近一次导出 QA 通过 / 已渲染检查 N 页」和 A 册的缩略图——
  // 没跑过却显示通过，踩本仓假绿红线（clearQaReport / clearRenderReport 写了却全仓无人调用）。
  // 放在 effect 而非 applyDeckState：后者声明在这两个 state 之前，且换册不止一个入口
  // （列表点开 / 删除当前册 / 向导新建），按「当前册 id 变了」判一次比逐个入口补更不会漏。
  // 退回列表（id 变 null）时**不清**：再点回同一册仍应看到它最近一次导出的结论；
  // 只有换成另一册才清，避免把「回到原册」也当成串档。
  const reportScopeDeckIdRef = useRef<string | null>(null)
  useEffect(() => {
    const id = activeDeck?.id ?? null
    if (!id || reportScopeDeckIdRef.current === id) return
    reportScopeDeckIdRef.current = id
    setQaReport(null)
    setRenderReport(null)
  }, [activeDeck])
  const toggleQaGate = useCallback(() => {
    setQaGateEnabled((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem("pp_qa_gate", next ? "on" : "off")
      } catch {
        /* 隐私模式降级：仅本次会话生效 */
      }
      return next
    })
  }, [])
  // 2026-11-17（方案 C·C 线）：WPS COM 导出后收尾增强（兼容性自检+字体回退+标准另存）。
  // 默认开；WPS 不可用或收尾失败时静默回退原字节，绝不阻断导出。
  const [wpsFinishEnabled, setWpsFinishEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("pp_wps_finish") !== "off"
    } catch {
      return true
    }
  })
  const toggleWpsFinish = useCallback(() => {
    setWpsFinishEnabled((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem("pp_wps_finish", next ? "on" : "off")
      } catch {
        /* 隐私模式降级：仅本次会话生效 */
      }
      return next
    })
  }, [])
  // 2026-10-30 全册视觉计划（按需计算，编辑器可展示与审阅）
  const deckVisualPlan = useMemo(() => {
    const d = activeDeck
    if (!d?.slides?.length) return null
    try {
      return buildDeckVisualPlan(d)
    } catch {
      return null
    }
  }, [activeDeck])

  // 2026-10-30 同稿换风格：内置主题预设（不换内容只换配色/字体，导出时套用）。
  // 与上传模板的关系：上传模板优先（它是客户/公司的真实品牌）；
  // 未上传模板时才用预设；两者都空则走内置中性商务版式。
  const [deckThemePreset, setDeckThemePreset] = useState<string>(() => {
    try {
      // 2026-11-04：默认改为「智业官方」。色值实测自公司官方模板 att5-ppt-template.potx
      // （PB doc_templates「智业PPT模板」）与近年真实方案汇报稿。
      // 原来默认 "navy" 是外部风格参考色，与公司稿并不同源——这正是"生成的 PPT 不像我们公司的"的原因之一。
      // 已存过偏好的用户保持其选择，不强行覆盖。
      return window.localStorage.getItem("pp_theme_preset") ?? "zhiye"
    } catch {
      return "zhiye"
    }
  })
  const applyDeckThemePreset = useCallback((key: string) => {
    setDeckThemePreset(key)
    try {
      window.localStorage.setItem("pp_theme_preset", key)
    } catch {
      /* 隐私模式降级：仅本次会话生效 */
    }
    const preset = findThemePreset(key)
    toast.success(preset ? `已切换配色「${preset.label}」，下次导出生效` : "已恢复默认配色")
  }, [])
  /** 导出时实际套用的主题：上传模板 > 预设 > 内置 */
  const effectiveDeckTheme = useMemo(() => {
    if (deckTemplate?.theme) return deckTemplate.theme
    return findThemePreset(deckThemePreset)?.theme
  }, [deckTemplate, deckThemePreset])

  // R190（r169 切片三）：模板保真体检——解包只随模板变化发生一次，逐页结论在展示层合成
  const deckTemplateProbe = useMemo(() => probeTemplateFacts(deckTemplate), [deckTemplate])

  const uploadDeckTemplate = useCallback(async (file: File) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const theme = extractDeckTheme(bytes)
      if (!theme) {
        toast.error("未能从该文件提取主题色/字体：请确认是有效的 .pptx/.potx 模板（另存为标准 PowerPoint 格式）")
        return
      }
      // R189（r169 切片二）：模板字节同存 localStorage，纯文字页导出走母版级保真；超容量降级仅套主题
      const base: StoredDeckTemplate = { name: file.name, savedAt: Date.now(), theme }
      const bytesB64 = encodeTemplateBytes(bytes)
      let fidelityOn = false
      if (bytesB64) {
        try {
          saveDeckTemplate({ ...base, bytesB64 })
          fidelityOn = true
        } catch {
          /* localStorage 配额不足：只存主题令牌，不阻断上传 */
        }
      }
      if (!fidelityOn) saveDeckTemplate(base)
      const tpl: StoredDeckTemplate = fidelityOn && bytesB64 ? { ...base, bytesB64 } : base
      setDeckTemplate(tpl)
      // 2026-10-30：解析模板真实版式并自动推荐 kind→版式映射。
      // 这是「套了公司模板还是像内置模板」的修复：拿到 slideLayout 清单后，
      // 导出时按每页 kind 选对应版式，而不是只克隆两个样张页。
      try {
        const outline = parseTemplateOutline(bytes)
        setTemplateOutline(outline)
        if (!outline.failure && outline.layouts.length) {
          const auto = recommendMapping(outline)
          setLayoutMapping(auto)
          const res = resolveMapping(outline, auto)
          const missing = res.missing.length
          toast.success(
            `已解析模板 ${outline.layouts.length} 个版式，自动匹配 ${Object.keys(auto).length} 类页面` +
              (missing ? `（${missing} 类未匹配到版式）` : ""),
          )
        } else if (outline.failure) {
          toast.warning(`模板版式解析未成功：${outline.failure}；将只套用配色与字体`)
        }
      } catch (e) {
        // 2026-11-04（巡检）：原来这里静默——但紧跟着就会弹「已套用模板」的成功提示，
        // 于是用户以为版式也匹配好了，导出时才发现每页还是内置版式（"套了公司模板还是像内置模板"）。
        // 版式解析失败不影响主流程（配色/字体照常），但必须如实说清楚只套了什么。
        toast.warning(
          `模板版式没能解析（${e instanceof Error ? e.message : "解析异常"}）：本次只套用配色与字体，` +
            "导出时页面按内置版式；如需母版保真，可在导出设置里手动指定版式",
        )
      }
      toast.success(
        fidelityOn
          ? `已套用模板「${file.name}」主题（主色 #${theme.accents[0]}）：整册纯文字页导出将按模板母版/版式保真，讲稿写入备注；含图表图文的页仍按内置版式+主题色导出`
          : `已套用模板「${file.name}」主题（主色 #${theme.accents[0]}），下次导出 PPT 生效；模板过大或本地空间不足，未启用母版级保真`,
      )
    } catch {
      toast.error("模板读取失败，请重试或换一个文件")
    }
  }, [])

  const clearDeckTemplateChoice = useCallback(() => {
    clearDeckTemplate()
    setDeckTemplate(null)
    setBuiltinTplBytes(null)
    setBuiltinTplKey(null)
    toast.success("已改用内置商务版式")
  }, [])

  /**
   * 选用内置公司模板（2026-11-05）。
   *
   * 为什么单独一条通道：内置模板 4.93 MB，超过 localStorage 的 3 MB 预算，
   * 走「上传模板」通道会被 encodeTemplateBytes 判超限 → 母版保真被静默关闭，
   * 用户只得到「已套用主题」的降级结果（实测这就是"套了公司模板还是不像"的根源）。
   * 这里改为按需 fetch（带内存缓存）+ 直接交给导出层，不碰 localStorage。
   *
   * 失败一律如实报错并**不**记住选择：不允许"显示已选中模板、导出却还是内置版式"。
   */
  const selectBuiltinDeckTemplate = useCallback(async (key: string) => {
    const meta = findBuiltinTemplate(key)
    if (!meta) {
      toast.error(`未知的内置模板：${key}`)
      return
    }
    const r = await loadBuiltinTemplateBytes(key)
    if ("failure" in r) {
      toast.error(`内置模板加载失败：${r.failure}`)
      return
    }
    const bytes = r.bytes
    setBuiltinTplBytes(bytes)
    setBuiltinTplKey(key)
    // 主题令牌：内置模板的 accents 已在清单里实测好，不再现场解析（省一次解包）
    const base: StoredDeckTemplate = { name: meta.label, savedAt: Date.now(), theme: meta.theme }
    saveDeckTemplate(base) // 只存主题与名字（小），字节不落 localStorage
    setDeckTemplate(base)
    // 版式清单 + 自动映射（与上传通道同一套逻辑，保证行为一致）
    try {
      const outline = parseTemplateOutline(bytes)
      setTemplateOutline(outline)
      if (!outline.failure && outline.layouts.length) {
        const auto = recommendMapping(outline)
        setLayoutMapping(auto)
        const res = resolveMapping(outline, auto)
        toast.success(
          `已选用「${meta.label}」：解析 ${outline.layouts.length} 个版式，自动匹配 ${Object.keys(auto).length} 类页面` +
            (res.missing.length ? `（${res.missing.length} 类未匹配）` : "") +
            "；导出将按母版/版式保真",
        )
      } else if (outline.failure) {
        toast.warning(`内置模板版式解析未成功：${outline.failure}；将只套用配色与字体`)
      }
    } catch (e) {
      toast.warning(`内置模板版式解析异常（${e instanceof Error ? e.message : "未知"}）；本次只套用配色与字体`)
    }
  }, [])

  /** 导出时实际使用的模板字节：内置模板优先，其次用户上传（受 3MB 上限约束） */
  const effectiveTemplateBytes = useMemo(
    () => builtinTplBytes ?? decodeTemplateBytes(deckTemplate) ?? undefined,
    [builtinTplBytes, deckTemplate],
  )

  // ------------------------------ PPT 导出 ------------------------------
  const exportPptx = useCallback(async () => {
    flushDeckPersist()
    const deck = activeDeckRef.current
    if (!deck?.slides?.length) {
      toast.error("没有可导出的页面")
      return
    }
    // 导出前质量门禁（2026-10-30，用户第 6 条要求）：
    // error 级问题（空白页 / 占位符残留 / 图表数据不匹配）**阻断导出**并展示"页码+问题"，
    // warn/info 仍只提示不拦截。
    const gate = gateExport(deck.slides)
    if (!gate.ok) {
      setExportBlocking(gate.blocking)
      toast.error(gate.summary)
      // 自动跳到第一个问题页，便于用户就地修
      const firstPage = gate.blocking.find((i) => i.page > 0)?.page
      if (firstPage) setCurrentSlideIndex(Math.max(0, firstPage - 1))
      return
    }
    if (gate.issues.length) {
      toast.warning(`导出前自检：${lintSummaryText(gate.issues)}；${gate.issues[0].msg}${gate.issues.length > 1 ? ` 等 ${gate.issues.length} 项` : ""}`)
    }
    // 2026-11-04 E 项：导出前再给一次「版面结构」报告（空页/缺 figure/纯文字比例）。
    // 与 gate 的区别：gate 管"能不能导出"，这里管"导出后好不好看"，所以不阻断。
    const preExportStructure = buildStructureReport(deck.slides)
    if (preExportStructure.totalPages > 0 && !preExportStructure.ok) {
      toast.warning(reportToastLine(preExportStructure))
    }
    try {
      // R124：pptxgenjs/docx 导出库改为点击导出时才按需加载，PPT 页进页不再背这几百 kB
      const { exportDeckPptx } = await import("./deckExports")
      // 2026-11-17（方案 C·B 线）：导出先只取字节不下载 → QA 闸门通过后才下载。
      // QA 关闭时保持原行为（exportDeckPptx 内部直接下载）。
      const needQa = qaGateEnabled
      let exportedBytes: Uint8Array | null = null
      // R189（r169 切片二）：模板字节可读且整册纯文字时，exportDeckPptx 内部走母版级保真通道
      const path = await exportDeckPptx(deck, {
        transition: deckTransition,
        // 2026-10-30 同稿换风格：模板主题优先，其次选中的预设，都没有走内置商务版式
        theme: effectiveDeckTheme,
        templateBytes: effectiveTemplateBytes,
        // 2026-10-30 真实版式导出：按 kind→版式映射分配模板版式
        ...(Object.keys(layoutMapping).length ? { layoutMapping } : {}),
        // 2026-11-17：QA 开启时只取字节，闸门通过后才由下方统一下载
        ...(needQa ? { skipDownload: true, onBytes: (b: Uint8Array) => { exportedBytes = b } } : {}),
        onLayoutReport: (rep) => {
          const noLayout = rep.filter((r) => !r.layoutName && r.kind !== "bullets")
          if (noLayout.length) {
            const kinds = Array.from(new Set(noLayout.map((r) => KIND_LABEL_CN[r.kind as keyof typeof KIND_LABEL_CN] ?? r.kind)))
            toast.warning(`以下页面类型未匹配到模板版式，已用通用版式：${kinds.join("、")}`)
          }
        },
      })

      // 2026-11-17（方案 C·B 线）：导出后 QA 闸门 —— 未通过不交付。
      if (needQa) {
        const bytes = exportedBytes as Uint8Array | null
        if (!bytes) {
          toast.error("导出字节获取失败，无法做 QA；已中止导出（可关闭 QA 闸门后重试）")
          return
        }
        const { qaCheckDeck, qaReportSummary } = await import("./deckQaClient")
        setDeckProgress("正在做导出后 QA（内容/母版/标题/目录校验）…")
        const qa = await qaCheckDeck(bytes, { templateBytes: effectiveTemplateBytes, deck })
        setDeckProgress("")
        if (!qa.ok) {
          // QA 服务不可用：明确告知原因并放行（不静默降级、不假装通过）
          toast.warning(`QA 闸门不可用，已按原样导出：${qa.reason}`)
          setQaReport(null)
        } else {
          setQaReport(qa.report)
          if (!qa.report.pass) {
            // 硬闸门：error 级问题阻断导出，列出问题页并跳转第一个问题页
            const errPages = Array.from(new Set(qa.report.issues.filter((i) => i.severity === "error").map((i) => i.page))).sort((a, b) => a - b)
            toast.error(`${qaReportSummary(qa.report)}；已阻止导出，请修复后再导出（或关闭 QA 闸门）`)
            const firstErrPage = errPages.find((pg) => pg > 0)
            if (firstErrPage) setCurrentSlideIndex(Math.max(0, firstErrPage - 1))
            return
          }
          if (qa.report.warnCount > 0) toast.warning(qaReportSummary(qa.report))
        }

        // 2026-11-17（方案 C·C 线）：QA 通过后，WPS COM 收尾增强（失败回退原字节，并当面说明）。
        let finalBytes: Uint8Array = bytes
        if (!wpsFinishEnabled) {
          const { wpsExportDegradeMessage } = await import("@/lib/localDeps")
          const degrade = wpsExportDegradeMessage(false, false)
          if (degrade) toast.message(degrade)
        }
        if (wpsFinishEnabled) {
          setDeckProgress("正在用 WPS 做导出收尾（兼容性自检 + 字体回退 + 标准另存）…")
          const { wpsFinishDeck } = await import("./deckWpsClient")
          const fin = await wpsFinishDeck(bytes)
          setDeckProgress("")
          if (fin.ok) {
            finalBytes = fin.bytes
            if (fin.fixedFonts > 0) toast.success(`WPS 收尾完成：${fin.slides} 页，修正 ${fin.fixedFonts} 处字体回退`)
          } else {
            // 收尾失败：静默回退原字节，仅提示，不阻断导出
            toast.warning(`WPS 收尾未完成，已按原导出文件交付（${fin.reason}）`)
          }
        }

        // 下载最终字节（WPS 收尾成功用新字节，否则用原字节）
        const { downloadBlob: dlBlob, safeFileName: sfName } = await import("./deckExports")
        dlBlob(finalBytes, sfName(deck.deck_name, "pptx"))
      }
      toast.success(
        path === "fidelity"
          ? "PPT 已按公司模板母版/版式保真导出（纯文字页复用模板版式，讲稿写入演讲者备注）；文本框可在 Office/WPS 直接修改"
          : deckTransition === "none"
            ? "PPT 文件已导出（无切换动画）；文本框可在 Office/WPS 直接修改，讲稿已写入演讲者备注"
            : `PPT 文件已导出（含「${TRANSITION_LABEL[deckTransition]}」切换动画）；文本框与图片均可在 Office/WPS 直接修改`,
      )
      // R190：套了模板却没走保真通道时补一句归因，避免用户只在导出后看到「没变样」
      if (path === "legacy" && deckTemplate) {
        const why = finalizeFidelityProbe(deckTemplateProbe, deck.slides)
        toast.warning(
          why.reasons.length
            ? `本次未按模板版式保真导出：${why.reasons[0]}；详情见「模板保真体检」`
            : "本次按内置版式导出，模板配色与字体仍已套用；详情见「模板保真体检」",
        )
      }
    } catch {
      toast.error("导出失败，请重试")
    }
  }, [flushDeckPersist, deckTransition, deckTemplate, deckTemplateProbe, effectiveDeckTheme, layoutMapping, effectiveTemplateBytes, qaGateEnabled, wpsFinishEnabled])

  // -------------------------------------------------------------------------
  // 2026-10-30 渲染质检：把导出的 pptx 真实渲染成图再检查
  //
  // 为什么必须做：结构层 lint 只能看 JSON，看不见"表格文字溢出到隔壁列""卡片文字
  // 压在图标上""整页其实一片空白"——这些只有渲染出来才知道。
  //
  // 流程：导出字节（不下载）→ 后端 LibreOffice 转 PDF → 每页转图 → 检查 → 通过才下载
  // -------------------------------------------------------------------------
  const checkRenderQuality = useCallback(async () => {
    const deck = activeDeckRef.current
    if (!deck?.slides?.length) {
      toast.error("没有可检查的页面")
      return
    }
    setRenderChecking(true)
    setRenderReport(null)
    try {
      // 先探测能力：不支持时明确告知（不假装通过）
      const cap = await probeRenderCapability()
      setRenderCapability({ ok: cap.ok, hint: cap.hint })
      if (!cap.ok) {
        toast.error(`渲染质检不可用：${cap.hint}`)
        return
      }

      // 导出字节（不下载）
      const { exportDeckPptx } = await import("./deckExports")
      let bytes: Uint8Array | null = null
      await exportDeckPptx(deck, {
        transition: deckTransition,
        theme: effectiveDeckTheme,
        templateBytes: effectiveTemplateBytes,
        ...(Object.keys(layoutMapping).length ? { layoutMapping } : {}),
        skipDownload: true,
        onBytes: (b) => {
          bytes = b
        },
      })
      if (!bytes) {
        toast.error("导出字节获取失败，无法做渲染质检")
        return
      }

      setDeckProgress("正在把 PPTX 渲染成图片检查实际效果（约 20-60 秒）…")
      const result = await renderCheckDeck(bytes, { dpi: 96 })
      if (!result.ok) {
        toast.error(`渲染质检失败：${result.reason}`)
        return
      }
      setRenderReport({ report: result.report, thumbs: result.thumbs })
      if (result.report.pass) {
        toast.success(renderReportSummary(result.report))
      } else {
        const pages = Array.from(new Set(result.report.issues.filter((i) => i.severity === "error").map((i) => i.page))).sort((a, b) => a - b)
        toast.error(`${renderReportSummary(result.report)}；请修复第 ${pages.join("、")} 页后再导出`)
      }
    } catch (e) {
      toast.error(`渲染质检异常：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setRenderChecking(false)
      setDeckProgress("")
    }
  }, [deckTransition, effectiveDeckTheme, layoutMapping, effectiveTemplateBytes])

  // ------------------------------ 真实配图 ------------------------------
  const hostOf = (u: string) => {
    try {
      return new URL(u).hostname.replace(/^www\./, "")
    } catch {
      return "图片来源"
    }
  }

  const setSlideImage = useCallback(
    (index: number, dataUrl: string, alt: string) => {
      mutateDeck((d) => ({
        ...d,
        slides: d.slides.map((s, i) => {
          if (i !== index) return s
          const keep = s.layout && ["image-right", "image-left", "banner"].includes(s.layout) ? s.layout : "image-right"
          // 原来标过「缺本地架构图」的页，补上图后必须把标缺一并清掉：
          // 否则 alt 会一直显示缺图、pendingFields 也留着假缺口，看起来像没补上。
          const pending = (s.pendingFields ?? []).filter((f) => !f.includes(MISSING_LOCAL_ARCHITECTURE))
          return {
            ...s,
            image: dataUrl,
            imageAlt: alt,
            ...(pending.length ? { pendingFields: pending } : { pendingFields: undefined }),
            layout: s.chart ? s.layout : keep,
          }
        }),
      }))
    },
    [mutateDeck],
  )

  const clearSlideImage = useCallback(
    (index: number) => {
      mutateDeck((d) => ({
        ...d,
        slides: d.slides.map((s, i) => (i === index ? { ...s, image: undefined, imageAlt: undefined, layout: s.layout === "banner" || s.layout?.startsWith("image") ? "bullets" : s.layout } : s)),
      }))
    },
    [mutateDeck],
  )

  /** 从医院官网/名称取候选真实图片池 */
  const loadImagePool = useCallback(async (source: string) => {
    const q = source.trim()
    if (!q) {
      toast.error("请输入医院名称或官网地址")
      return
    }
    setImagePool({ source: q, loading: true, urls: [], error: "" })
    try {
      const looksUrl = /^https?:\/\//i.test(q) || /\.(cn|com|org|net|gov|net\.cn)(\/|$)/i.test(q)
      const r = await apiFetch<{ ok: boolean; images?: string[]; message?: string }>("/api/customers/fetch-site", {
        method: "POST",
        body: JSON.stringify(looksUrl ? { name: q.slice(0, 40), website: q } : { name: q }),
      })
      const urls = (r.images ?? []).slice(0, 18)
      if (!r.ok || !urls.length) {
        setImagePool({ source: q, loading: false, urls: [], error: r.message || "未从该来源取到可用图片，可换家医院或直接粘贴图片地址" })
        return
      }
      setImagePool({ source: q, loading: false, urls, error: "" })
    } catch {
      setImagePool({ source: q, loading: false, urls: [], error: "取图失败，请稍后重试" })
    }
  }, [])

  /** 通过服务端代理下载某候选图并插入指定页（绕跨域） */
  const attachImageFromUrl = useCallback(
    async (index: number, url: string) => {
      setSlideImageBusy(true)
      try {
        const r = await apiFetch<{ ok: boolean; dataUrl?: string; message?: string }>("/api/customers/fetch-image", {
          method: "POST",
          body: JSON.stringify({ url }),
        })
        if (!r.ok || !r.dataUrl) {
          toast.error(r.message || "图片下载失败，换一张试试")
          return
        }
        setSlideImage(index, r.dataUrl, hostOf(url))
        toast.success("真实图片已插入本页")
      } catch {
        toast.error("图片下载失败，请稍后重试")
      } finally {
        setSlideImageBusy(false)
      }
    },
    [setSlideImage],
  )

  /** 本地上传图片（浏览器 FileReader，dataURL 干净无跨域） */
  const uploadSlideImage = useCallback(
    (index: number, file: File) => {
      if (!file.type.startsWith("image/")) {
        toast.error("请选择图片文件")
        return
      }
      if (file.size > 6 * 1024 * 1024) {
        toast.error("图片过大（>6MB），请换一张")
        return
      }
      const reader = new FileReader()
      reader.onload = () => {
        const dataUrl = String(reader.result || "")
        if (dataUrl.startsWith("data:image")) {
          setSlideImage(index, dataUrl, file.name.replace(/\.[^.]+$/, "").slice(0, 40))
          toast.success("图片已插入本页")
        } else {
          toast.error("图片读取失败")
        }
      }
      reader.onerror = () => toast.error("图片读取失败")
      reader.readAsDataURL(file)
    },
    [setSlideImage],
  )

  /** 一键：用当前图池给「有 imageHint 且无图」的页批量配真实图 */
  const applyPoolImagesToHinted = useCallback(async () => {
    const deck = activeDeckRef.current
    const pool = imagePool.urls
    if (!deck || !pool.length) {
      toast.error("请先取一张图池")
      return
    }
    const targets = deck.slides
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => !s.image && (s.imageHint?.trim() || s.layout === "banner" || s.layout?.startsWith("image")))
    if (!targets.length) {
      toast.error("没有待配图的页（需 AI 标了配图关键词）")
      return
    }
    setSlideImageBusy(true)
    let ok = 0
    let ptr = 0
    for (const { i } of targets) {
      if (ptr >= pool.length) break
      const url = pool[ptr++]
      try {
        const r = await apiFetch<{ ok: boolean; dataUrl?: string }>("/api/customers/fetch-image", {
          method: "POST",
          body: JSON.stringify({ url }),
        })
        if (r.ok && r.dataUrl) {
          setSlideImage(i, r.dataUrl, hostOf(url))
          ok += 1
        }
      } catch {
        /* 单张失败跳过 */
      }
    }
    setSlideImageBusy(false)
    toast.success(ok ? `已为 ${ok} 页配上真实图片` : "配图失败，请逐页手动插入")
  }, [imagePool.urls, setSlideImage])

  /** 粘贴图片直链（走服务端代理下载） */
  const attachImageByPastedUrl = useCallback(
    async (index: number, url: string) => {
      const u = url.trim()
      if (!/^https?:\/\//i.test(u)) {
        toast.error("请输入 http(s) 图片地址")
        return
      }
      await attachImageFromUrl(index, u)
    },
    [attachImageFromUrl],
  )

  // ---------------- 逐页配图（2026-11-19：只查本地 01_架构图，不联网） ----------------

  // ---------------- 素材库（R-008）：本地在用 01_架构图是整册配图的唯一来源 ----------------

  // 素材库元数据缓存（mode=meta 不含原图，量级轻）；ref + 在飞 promise，防 3 路并发重复拉取。
  const localMaterialsRef = useRef<MaterialItem[] | null>(null)
  const localMaterialsPromiseRef = useRef<Promise<MaterialItem[]> | null>(null)
  const ensureLocalMaterials = useCallback(async (): Promise<MaterialItem[]> => {
    if (localMaterialsRef.current) return localMaterialsRef.current
    if (!localMaterialsPromiseRef.current) {
      localMaterialsPromiseRef.current = apiFetch<{ items: MaterialItem[] }>("/api/materials?perPage=200&mode=meta")
        .then((d) => {
          const items = d.items || []
          localMaterialsRef.current = items
          return items
        })
        .catch(() => {
          // 拉取失败按空库处理，不阻断联网搜图兜底
          localMaterialsRef.current = []
          return []
        })
    }
    return localMaterialsPromiseRef.current
  }, [])

  /** 素材库有增删后由选图弹窗触发重拉 */
  const reloadLocalMaterials = useCallback(async () => {
    localMaterialsRef.current = null
    localMaterialsPromiseRef.current = null
    await ensureLocalMaterials()
  }, [ensureLocalMaterials])

  /** 素材库取全量记录并插入指定页（原图 dataURL 直接内嵌 deck，导出 PPTX 内嵌；引用数 +1） */
  const attachImageFromLibrary = useCallback(
    async (index: number, materialId: string) => {
      const deck = activeDeckRef.current
      const sl = deck?.slides?.[index]
      if (!sl) return false
      setSlideFigureBusy({ index, kind: "search" })
      try {
        const full = await apiFetch<MaterialItem>(`/api/materials/${materialId}`)
        if (!full.image_data) throw new Error("素材原图缺失")
        setSlideImage(index, full.image_data, `素材库 · ${full.name}`)
        apiFetch(`/api/materials/${materialId}/usage`, { method: "POST" }).catch(() => { /* 引用计数失败不影响插图 */ })
        toast.success(`已插入素材库图片「${full.name}」`)
        return true
      } catch (e) {
        toast.error(String((e as Error)?.message || e) || "素材库图片插入失败")
        return false
      } finally {
        setSlideFigureBusy({ index: -1, kind: "" })
      }
    },
    [setSlideImage],
  )

  /**
   * 本地架构图命中：imageHint + 标题 + 首条要点 匹配「在用 01_架构图」，命中即插图。
   * 2026-11-19：整册生成与单页配图共用这一套，不再退到联网搜图。
   */
  const tryAttachFromLibrary = useCallback(
    async (index: number, sl: { imageHint?: string; title: string; bullets: string[] }): Promise<boolean> => {
      const materials = await ensureLocalMaterials()
      if (!materials.length) return false
      // 只认在用的 01_架构图，不用截图/资质/网图顶上
      const decision = decideLocalArchitectureAction(sl, materials)
      if (decision.action !== "use-local") return false
      const full = await apiFetch<MaterialItem>(`/api/materials/${decision.materialId}`)
      if (!full.image_data) return false
      setSlideImage(index, full.image_data, localArchitectureAlt(full.name))
      apiFetch(`/api/materials/${decision.materialId}/usage`, { method: "POST" }).catch(() => { /* 引用计数失败不影响插图 */ })
      return true
    },
    [ensureLocalMaterials, setSlideImage],
  )

  /**
   * 单页配图（原「单页搜图」）：2026-11-19 起**只匹配本地 01_架构图**。
   *
   * 本地未命中时不再联网走图库，也不走 AI 生图——直接提示「没有本地架构图」，
   * 并把该页标为缺图（pendingFields 记「缺本地架构图」），用户可自己去素材库补一张。
   * 需要网图的场景仍可走「素材库选图」或「上传本地图片」两个显式入口。
   */
  const searchAndAttachImage = useCallback(
    async (index: number, query?: string) => {
      const deck = activeDeckRef.current
      const sl = deck?.slides?.[index]
      if (!sl) return false
      // query 仍可用来缩小匹配范围（用户在图框里填的关键词优先于 imageHint）
      const probe = query?.trim() ? { ...sl, imageHint: query.trim() } : sl
      setSlideFigureBusy({ index, kind: "search" })
      try {
        const materials = await ensureLocalMaterials()
        const decision = decideLocalArchitectureAction(probe, materials)
        if (decision.action === "skip") {
          toast.info("本页已有配图，如需更换请先移除")
          return false
        }
        if (decision.action === "use-local") {
          const full = await apiFetch<MaterialItem>(`/api/materials/${decision.materialId}`)
          if (full.image_data) {
            setSlideImage(index, full.image_data, localArchitectureAlt(full.name))
            apiFetch(`/api/materials/${decision.materialId}/usage`, { method: "POST" }).catch(() => { /* 引用计数失败不影响插图 */ })
            toast.success(`已命中本地架构图「${decision.name}」`)
            return true
          }
        }
        const pipeline = decideSlideImageAction(probe, materials, { allowAi: true, keepTemplateImage: true })
        if (pipeline.action === "generate-ai") {
          const ai = await generateAiImage({ prompt: pipeline.prompt, aspect: "16:9", stylePreset: "diagrammatic", page: index + 1 })
          if (ai.ok) {
            setSlideImage(index, ai.dataUrl, "AI 生成示意图")
            mutateDeck((d) => ({
              ...d,
              slides: d.slides.map((s, i) => (i === index ? markSlideImageSource(s, "ai") : s)),
            }))
            toast.success("本地素材未命中，已用 AI 生成配图")
            return true
          }
          mutateDeck((d) => ({
            ...d,
            slides: d.slides.map((s, i) => (i === index ? markSlideAiImageFailed(s, ai.reason) : s)),
          }))
          toast.info(`本地素材未命中，AI 生图未完成：${ai.reason}`)
          return false
        }
        if (pipeline.action === "downgrade-layout") {
          mutateDeck((d) => ({
            ...d,
            slides: d.slides.map((s, i) => (i === index ? downgradeImagelessLayout(s) : s)),
          }))
          toast.info("没有可用配图，本页已改为纯文字版式，避免留下空白图位")
          return false
        }
        mutateDeck((d) => ({
          ...d,
          slides: d.slides.map((s, i) => (i === index ? markSlideMissingArchitecture(s) : s)),
        }))
        toast.info("没有匹配的本地架构图：本页已标「缺本地架构图」。可到素材库补一张（分类 01_架构图），或手动上传/从素材库选图。")
        return false
      } catch (e) {
        mutateDeck((d) => ({
          ...d,
          slides: d.slides.map((s, i) => (i === index ? markSlideMissingArchitecture(s) : s)),
        }))
        toast.error(String((e as Error)?.message || e) || "本地架构图匹配失败，本页已标缺")
        return false
      } finally {
        setSlideFigureBusy({ index: -1, kind: "" })
      }
    },
    [ensureLocalMaterials, mutateDeck, setSlideImage],
  )

  /**
   * 整册配图：为当前 active deck 的架构页补本地架构图。
   *
   * 2026-11-19 收口（用户拍板）：
   *   · 整册配图只从本地素材库「01_架构图」取，不再联网搜图、不再 AI 生图；
   *   · 配不上的页标「缺本地架构图」（pendingFields + imageAlt），正文不动、不编；
   *   · 自绘架构/流程/表格/图表页跳过——它们本身已有视觉，不需要位图。
   *
   * mode 参数保留（向导里"不自动配图"仍要生效），"search"/"search+ai" 两条
   * 现在行为一致：都只查本地架构图库。
   */
  const runAutoFigure = useCallback(
    async (mode: "off" | "search" | "search+ai") => {
      if (mode === "off") return
      const deck = activeDeckRef.current
      if (!deck?.slides?.length) return
      // 先算全册视觉计划，再只对「要讲结构」的页去本地架构图库匹配
      const plan = buildDeckVisualPlan(deck)
      const notice = figureCapabilityNotice(mode)
      if (notice) toast.info(notice)
      // 页数上限按册大小自适应（小册全配 / 大册 50%、封顶 60），当节奏阀用
      const figurePlan = planFigureActions({ slides: deck.slides, visualPlan: plan.slides, mode })
      const targets = figurePlan.actions
        .filter((a) => a.action === "local")
        .map((a) => ({ s: deck.slides[a.index], i: a.index }))
      if (!targets.length) {
        // 明确告知"为什么没配图"，避免用户以为失败了
        const nonePages = plan.slides.filter((p) => p.visualType === "none").length
        toast.info(`按全册视觉计划，本次没有需要本地架构图的页（${nonePages} 页以文字/自绘图示呈现）`)
        return
      }
      toast.info(`全册视觉计划：${plan.summary}`)
      toast.info(figurePlan.summary)
      setDeckGenerating(true)
      setDeckProgress(`正在匹配本地架构图（共 ${targets.length} 页）…`)
      let done = 0
      let ok = 0
      let missing = 0
      const queue = targets.slice()
      const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
        while (queue.length) {
          const t = queue.shift()
          if (!t) break
          try {
            let inserted = false
            try {
              if (await tryAttachFromLibrary(t.i, t.s)) {
                inserted = true
                toast.success(`第 ${t.i + 1} 页已命中本地架构图`)
              }
            } catch {
              /* 落到下面的标缺分支，统一记账 */
            }
            if (inserted) {
              ok += 1
            } else {
              const materials = await ensureLocalMaterials()
              const pipeline = decideSlideImageAction(t.s, materials, { allowAi: true })
              if (pipeline.action === "generate-ai") {
                const ai = await generateAiImage({ prompt: pipeline.prompt, aspect: "16:9", stylePreset: "diagrammatic", page: t.i + 1 })
                if (ai.ok) {
                  setSlideImage(t.i, ai.dataUrl, "AI 生成示意图")
                  mutateDeck((d) => ({
                    ...d,
                    slides: d.slides.map((s, i) => (i === t.i ? markSlideImageSource(s, "ai") : s)),
                  }))
                  ok += 1
                } else {
                  mutateDeck((d) => ({
                    ...d,
                    slides: d.slides.map((s, i) => (i === t.i ? markSlideAiImageFailed(s, ai.reason) : s)),
                  }))
                  missing += 1
                }
              } else if (pipeline.action === "downgrade-layout") {
                mutateDeck((d) => ({
                  ...d,
                  slides: d.slides.map((s, i) => (i === t.i ? downgradeImagelessLayout(s) : s)),
                }))
                missing += 1
              } else {
                mutateDeck((d) => ({
                  ...d,
                  slides: d.slides.map((s, i) => (i === t.i ? markSlideMissingArchitecture(s) : s)),
                }))
                missing += 1
              }
            }
          } finally {
            done += 1
            setDeckProgress(`正在匹配本地架构图（${done}/${targets.length}）…`)
          }
        }
      })
      await Promise.all(workers)
      setDeckGenerating(false)
      setDeckProgress("")
      const notNeeded = plan.slides.filter((p) => p.visualType === "none").length
      if (ok === 0) {
        toast.warning(
          `本地架构图 0 命中：已按「本地未命中再 AI 生图」处理 ${missing} 页（仍未使用网图或氛围图顶上）。`,
        )
      } else if (missing > 0) {
        toast.warning(
          `本地架构图命中 ${ok}/${targets.length} 页；其余 ${missing} 页已标「缺本地架构图」，未联网补图。${notNeeded ? `另有 ${notNeeded} 页以文字/自绘图示呈现。` : ""}`,
        )
      } else {
        toast.success(`本地架构图已配齐：${ok}/${targets.length} 页${notNeeded ? `，${notNeeded} 页以文字/自绘图示呈现` : ""}`)
      }
    },
    [tryAttachFromLibrary, mutateDeck],
  )

  // 同步 ref，让定义更早的 doGenerateDeck 能安全调用。
  useEffect(() => {
    runAutoFigureRef.current = runAutoFigure
  }, [runAutoFigure])



  const generateOneSlide = useCallback(
    (index?: number) => {
      const deck = activeDeckRef.current
      const i = index ?? currentSlideIndex
      const slide = deck?.slides?.[i]
      if (!deck || !slide) return
      const mode = inferEditorFillMode(slide, fillMode)
      const modeLock = requireFillMode(mode)
      if (!modeLock.ok) {
        toast.error(modeLock.reason)
        return
      }
      costConfirm.runWithCostConfirm(() => {
        void doRefineSlide(deck, slide, "fill")
      }, `将调用 AI 生成本页内容，${costTextForModel(activeModelRef.current)}${skillCostSuffix("ppt-deck")}`)
    },
    [costConfirm, currentSlideIndex, doRefineSlide, fillMode],
  )

  const regenerateSlideWithComment = useCallback(
    (comment: string, indexes?: number[]) => {
      const deck = activeDeckRef.current
      if (!deck) return
      const targets = (indexes && indexes.length ? indexes : [currentSlideIndex])
        .map((i) => ({ i, slide: deck.slides[i] }))
        .filter((t) => t.slide)
      if (!targets.length) {
        toast.error("请选择要重新生成的页")
        return
      }
      const run = async () => {
        for (const t of targets) {
          const policy = decideRegenPolicy({
            fillMode: inferEditorFillMode(t.slide, fillMode),
            libraryScene: t.slide.libraryScene,
            imageSource: t.slide.imageSource,
            comment,
          })
          const prefix = buildRegenMessagesPrefix(t.slide, policy)
          setSlideAiKind("rewrite")
          try {
            const cur = activeDeckRef.current
            if (!cur) break
            const text = await llmGenerate(
              [
                { role: "system", content: prefix },
                ...buildSlideRefineMessages("rewrite", cur, t.slide),
              ],
              MAX_TOKENS_OUTLINE,
              "ppt-deck",
              activeModelRef.current,
            )
            const refined = normalizeSlides(parseJsonLoose(text), null)[0]
            if (!refined) continue
            mutateDeck((d) => ({
              ...d,
              slides: d.slides.map((s) =>
                s.id === t.slide.id
                  ? applyDeckTextPolicy({
                      ...s,
                      title: refined.title && !/^第\s*\d+\s*页$/.test(refined.title) ? refined.title : s.title,
                      bullets: refined.bullets?.length ? refined.bullets : s.bullets,
                      notes: refined.notes || s.notes,
                      layout: policy.keepTemplateLayout ? s.layout : refined.layout ?? s.layout,
                      image: policy.keepTemplateImage ? s.image : s.image,
                      imageSource: policy.keepTemplateImage ? s.imageSource : s.imageSource,
                    })
                  : s,
              ),
            }))
            if (!policy.keepTemplateImage) {
              await searchAndAttachImage(t.i)
            }
          } catch (err) {
            handleGenError(err)
          } finally {
            setSlideAiKind(null)
          }
        }
        toast.success(targets.length > 1 ? `已按修改意见重新生成 ${targets.length} 页` : "已按修改意见重新生成本页")
      }
      costConfirm.runWithCostConfirm(() => {
        void run()
      }, `将按修改意见重新生成 ${targets.length} 页，${costTextForModel(activeModelRef.current)}${skillCostSuffix("ppt-deck")}`)
    },
    [costConfirm, currentSlideIndex, fillMode, handleGenError, mutateDeck, searchAndAttachImage],
  )

  const regenerateSelectedSlides = useCallback(
    (selectedIds: string[], comment: string) => {
      const deck = activeDeckRef.current
      if (!deck) return
      const picked = selectedSlidesForRegen(deck.slides, selectedIds)
      const indexes = picked.map((s) => deck.slides.findIndex((x) => x.id === s.id)).filter((i) => i >= 0)
      regenerateSlideWithComment(comment, indexes)
    },
    [regenerateSlideWithComment],
  )

  const exportSpeech = useCallback(async () => {
    flushDeckPersist()
    const deck = activeDeckRef.current
    if (!deck?.slides?.length) {
      toast.error("没有可导出的页面")
      return
    }
    try {
      const { exportSpeechDocx } = await import("./deckExports")
      await exportSpeechDocx(deck)
      toast.success("讲稿 Word 已导出")
    } catch {
      toast.error("导出失败，请重试")
    }
  }, [flushDeckPersist])

  // ------------------------------ 报价列表 ------------------------------
  const [quoteList, setQuoteList] = useState<QuoteRecord[]>([])
  const [quoteListLoading, setQuoteListLoading] = useState(false)
  const [quoteSearch, setQuoteSearch] = useState("")
  const [quoteMode, setQuoteMode] = useState<"list" | "editor">("list")
  const [activeQuote, setActiveQuote] = useState<QuoteRecord | null>(null)
  const activeQuoteRef = useRef<QuoteRecord | null>(null)
  const quotePersistRef = useRef<number | null>(null)

  const loadQuotes = useCallback(async (uid: string) => {
    setQuoteListLoading(true)
    try {
      // B6：perPage 提到 200，避免服务端缺省 50 静默截断列表
      const data = await apiFetch<ListResponse<QuoteRecord>>(`/api/quotes?rh_user_id=${encodeURIComponent(uid)}&page=1&perPage=200`)
      setQuoteList((data.items ?? []).map(sanitizeQuote))
    } catch {
      toast.error("报价列表加载失败，请稍后重试")
    } finally {
      setQuoteListLoading(false)
    }
  }, [])

  const filteredQuotes = useMemo(() => {
    const kw = quoteSearch.trim().toLowerCase()
    if (!kw) return quoteList
    return quoteList.filter(
      (q) => q.quote_name?.toLowerCase().includes(kw) || q.ref_name?.toLowerCase().includes(kw),
    )
  }, [quoteList, quoteSearch])

  const applyQuoteState = useCallback((next: QuoteRecord | null) => {
    activeQuoteRef.current = next
    setActiveQuote(next)
    if (next) setQuoteList((prev) => prev.map((q) => (q.id === next.id ? next : q)))
  }, [])

  // 轮次 F 轨 2：报价 ↔ 商机关联（勾选「保存时同步金额」用 ref 透给防抖保存，避免闭包过期）
  const syncOppAmountRef = useRef(false)
  // 轮次 F 轨 2：「保存时同步金额到商机」勾选 state。
  // B3：声明上移到 openQuote/backToQuoteList 之前——两处切换报价时必须重置开关，
  // 否则报价 A 勾选后打开报价 B 仍勾选，保存 B 会无感知覆盖其关联商机金额
  const [syncOppAmountOnSave, setSyncOppAmountOnSaveState] = useState(false)
  const resetSyncOppAmount = useCallback(() => {
    setSyncOppAmountOnSaveState(false)
    syncOppAmountRef.current = false
  }, [])
  // D6：商机金额同步失败态（编辑器头部 chip 标黄提示「金额未同步」，同步成功后清除）
  const [oppSyncFailed, setOppSyncFailed] = useState(false)
  // B4：报价防抖保存失败标志（与 deckPersistFailed 同语义，横幅提示 + beforeunload 拦截）
  const [quotePersistFailed, setQuotePersistFailed] = useState(false)

  const runQuotePersistOnce = useCallback(async (rec: QuoteRecord, quiet: boolean): Promise<boolean> => {
    try {
      await apiFetch(`/api/quotes/${rec.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          quote_name: rec.quote_name,
          groups: rec.groups,
          tax_note: rec.tax_note,
          version: rec.version,
          ref_type: rec.ref_type,
          ref_id: rec.ref_id,
          ref_name: rec.ref_name,
          opportunity_id: rec.opportunity_id ?? "",
          opportunity_name: rec.opportunity_name ?? "",
        }),
      })
      setQuotePersistFailed(false)
      // 轮次 F 轨 2：勾选「保存时同步金额到商机」则把报价总额回写商机 expected_amount
      if (syncOppAmountRef.current && rec.opportunity_id) {
        try {
          const total = quoteTotal(rec.groups ?? [])
          await apiFetch(`/api/opportunities/${encodeURIComponent(rec.opportunity_id)}`, {
            method: "PATCH",
            body: JSON.stringify({ expected_amount: total }),
          })
          setOppSyncFailed(false)
        } catch {
          // D6：金额同步失败不影响报价本身的保存，但必须明示用户（toast 固定 id 防抖去重）
          setOppSyncFailed(true)
          toast.error("商机金额同步失败，报价已保存但商机预计金额未更新", { id: "opp-amount-sync-failed" })
        }
      }
      return true
    } catch {
      setQuotePersistFailed(true)
      if (!quiet) toast.error("保存失败，请检查网络后重试")
      return false
    }
  }, [])

  // 循环 9 A1：整包覆盖 PATCH 在飞串行 + coalesce（与 persistDeck 同机制）
  const quoteInflightRef = useRef<Promise<boolean> | null>(null)
  const quotePendingNextRef = useRef<{ rec: QuoteRecord; quiet: boolean } | null>(null)
  const persistQuote = useCallback(
    (rec: QuoteRecord, quiet = true): Promise<boolean> => {
      const start = (r: QuoteRecord, q: boolean): Promise<boolean> => {
        const p = runQuotePersistOnce(r, q).then((ok) => {
          if (quoteInflightRef.current === p) quoteInflightRef.current = null
          const next = quotePendingNextRef.current
          if (next) {
            quotePendingNextRef.current = null
            void start(next.rec, next.quiet)
          }
          return ok
        })
        quoteInflightRef.current = p
        return p
      }
      if (quoteInflightRef.current) {
        quotePendingNextRef.current = { rec, quiet }
        return quoteInflightRef.current
      }
      return start(rec, quiet)
    },
    [runQuotePersistOnce],
  )

  const scheduleQuotePersist = useCallback(
    (rec: QuoteRecord) => {
      if (quotePersistRef.current) window.clearTimeout(quotePersistRef.current)
      quotePersistRef.current = window.setTimeout(() => {
        quotePersistRef.current = null
        void persistQuote(rec, true)
      }, 1200)
    },
    [persistQuote],
  )

  const flushQuotePersist = useCallback(() => {
    if (quotePersistRef.current) {
      window.clearTimeout(quotePersistRef.current)
      quotePersistRef.current = null
      const rec = activeQuoteRef.current
      if (rec) void persistQuote(rec, true)
    }
  }, [persistQuote])

  // B4：失败横幅「立即保存」——清掉 pending 防抖后立刻落盘，成败都有明确反馈
  const saveQuoteNow = useCallback(async () => {
    if (quotePersistRef.current) {
      window.clearTimeout(quotePersistRef.current)
      quotePersistRef.current = null
    }
    const rec = activeQuoteRef.current
    if (!rec) return
    const ok = await persistQuote(rec, false)
    if (ok) toast.success("已保存")
  }, [persistQuote])

  // B4：有 pending 防抖保存或保存失败时，关页签/刷新弹浏览器确认（标准 returnValue 写法），
  // 并尽力 flush 一次未落盘内容（beforeunload 内无法 await，尽力而为）
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      const deckPending = deckPersistRef.current !== null
      const quotePending = quotePersistRef.current !== null
      if (!deckPending && !quotePending && !deckPersistFailed && !quotePersistFailed) return
      if (deckPending) flushDeckPersist()
      if (quotePending) flushQuotePersist()
      e.preventDefault()
      e.returnValue = ""
    }
    window.addEventListener("beforeunload", handler)
    return () => window.removeEventListener("beforeunload", handler)
  }, [deckPersistFailed, quotePersistFailed, flushDeckPersist, flushQuotePersist])

  const mutateQuote = useCallback(
    (fn: (q: QuoteRecord) => QuoteRecord) => {
      const cur = activeQuoteRef.current
      if (!cur) return
      const next = fn(cur)
      applyQuoteState(next)
      scheduleQuotePersist(next)
    },
    [applyQuoteState, scheduleQuotePersist],
  )

  const openQuote = useCallback(
    (rec: QuoteRecord) => {
      flushQuotePersist()
      applyQuoteState(sanitizeQuote(rec))
      setQuoteMode("editor")
      // D6：切换报价时清除上一份的「金额未同步」提示态
      setOppSyncFailed(false)
      // B4：切换报价时清除上一份的保存失败横幅态
      setQuotePersistFailed(false)
      // B3：切换报价时重置「保存时同步金额到商机」开关，防止跨报价粘性覆盖商机金额
      resetSyncOppAmount()
    },
    [applyQuoteState, flushQuotePersist, resetSyncOppAmount],
  )

  const backToQuoteList = useCallback(() => {
    flushQuotePersist()
    applyQuoteState(null)
    setQuoteMode("list")
    setOppSyncFailed(false)
    // B3：回列表同样重置同步开关，下次进入任何报价都从默认「关」开始
    resetSyncOppAmount()
  }, [applyQuoteState, flushQuotePersist, resetSyncOppAmount])

  // 轮次 B + D2：全局搜索深链 ?deck= / ?quote= 消费（ref 存「已消费 id」，URL id 变化即重新消费）
  const [searchParams] = useSearchParams()
  const deckDeepLinkIdRef = useRef<string | null>(null)
  const quoteDeepLinkIdRef = useRef<string | null>(null)
  const createAndImportQuoteFromChecklistRef = useRef<(checklistId: string, quoteName: string) => Promise<void> | void>(undefined)
  useEffect(() => {
    const deckId = searchParams.get("deck")
    const hasDeckLink = deckId && deckDeepLinkIdRef.current !== deckId
    const checklistDeck = searchParams.get("from") === CHECKLIST_PPT_FROM
    const checklistQuote = searchParams.get("from") === CHECKLIST_QUOTE_FROM
    const quoteId = searchParams.get("quote")
    const hasQuoteLink = quoteId && quoteDeepLinkIdRef.current !== quoteId
    if (!hasDeckLink && !checklistDeck && !checklistQuote && !hasQuoteLink) return
    // 深链消费会连续 setState（切视图 + 打开详情），整体走微任务延后避免级联渲染
    void Promise.resolve().then(() => {
      if (hasDeckLink && deckId) {
        deckDeepLinkIdRef.current = deckId
        const target = deckList.find((d) => d.id === deckId)
        if (target) {
          setActiveView("deck")
          openDeck(target)
        } else {
          void apiFetch<DeckRecord>(`/api/ppt_decks/${encodeURIComponent(deckId)}`)
            .then((rec) => {
              if (!rec?.id) {
                toast.error("未找到对应 PPT")
                return
              }
              setActiveView("deck")
              openDeck(sanitizeDeck(rec))
            })
            .catch(() => toast.error("未找到对应 PPT"))
        }
      }
      if (checklistDeck) {
        const incoming = consumeChecklistPptOutline()
        if (incoming) {
          flushDeckPersist()
          setWDeckName(incoming.deckName)
          setWTopic(incoming.topic)
          setWKeyPoints(incoming.keyPoints ?? "")
          setWMaterial(null)
          applyDeckState(null)
          setActiveView("deck")
          setDeckMode("wizard")
          void attachLibrarySceneRefs(incoming.plan).then((plan) => {
            setDraftOutline(plan)
          })
        }
      }
      if (checklistQuote) {
        const incoming = consumeChecklistQuote()
        if (incoming) {
          void createAndImportQuoteFromChecklistRef.current?.(incoming.checklistId, incoming.quoteName)
        }
      }
      if (hasQuoteLink && quoteId) {
        quoteDeepLinkIdRef.current = quoteId
        const target = quoteList.find((q) => q.id === quoteId)
        if (target) {
          setActiveView("quote")
          openQuote(target)
        } else {
          void apiFetch<QuoteRecord>(`/api/quotes/${encodeURIComponent(quoteId)}`)
            .then((rec) => {
              if (!rec?.id) {
                toast.error("未找到对应报价")
                return
              }
              setActiveView("quote")
              openQuote(sanitizeQuote(rec))
            })
            .catch(() => toast.error("未找到对应报价"))
        }
      }
    })
  }, [searchParams, deckList, quoteList, openDeck, openQuote, applyDeckState, flushDeckPersist])

  const deleteQuote = useCallback(
    (rec: QuoteRecord) => {
      requestConfirm({
        title: "删除报价",
        description: `确定删除报价「${rec.quote_name}」吗？删除后不可恢复。`,
        tone: "danger",
        confirmText: "删除",
        action: () => {
          void (async () => {
            try {
              await apiFetch(`/api/quotes/${rec.id}`, { method: "DELETE" })
              setQuoteList((prev) => prev.filter((q) => q.id !== rec.id))
              if (activeQuoteRef.current?.id === rec.id) {
                applyQuoteState(null)
                setQuoteMode("list")
              }
              toast.success("已删除")
            } catch {
              toast.error("删除失败，请稍后重试")
            }
          })()
        },
      })
    },
    [applyQuoteState, requestConfirm],
  )

  // ------------------------------ 新建报价 ------------------------------
  const [newQuoteOpen, setNewQuoteOpen] = useState(false)
  const [nqName, setNqName] = useState("")
  const [nqRef, setNqRef] = useState<MaterialRef | null>(null)
  const [nqOpportunityId, setNqOpportunityId] = useState("")
  const [quoteCreating, setQuoteCreating] = useState(false)

  // 商机下拉选项（轮次 F 轨 2，加载失败不阻塞报价主流程）
  const [quoteOppOptions, setQuoteOppOptions] = useState<QuoteOppOption[]>([])
  useEffect(() => {
    if (!userId) {
      // 登出清空走微任务延后：effect 体内同步 setState 会触发级联渲染
      void Promise.resolve().then(() => setQuoteOppOptions([]))
      return
    }
    void (async () => {
      try {
        const data = await apiFetch<ListResponse<QuoteOppOption>>(
          `/api/opportunities?rh_user_id=${encodeURIComponent(userId)}&page=1&perPage=200`,
        )
        setQuoteOppOptions(data.items ?? [])
      } catch {
        setQuoteOppOptions([])
      }
    })()
  }, [userId])

  const openNewQuote = useCallback(() => {
    setNqName("")
    setNqRef(null)
    setNqOpportunityId("")
    setNewQuoteOpen(true)
  }, [])

  const createQuote = useCallback(async () => {
    if (quoteCreating) return
    const quoteName = nqName.trim() || `报价单 ${localDateStamp()}`
    const groups: QuoteGroup[] = makeDefaultGroups()
    const nqOpp = quoteOppOptions.find((o) => o.id === nqOpportunityId)
    setQuoteCreating(true)
    try {
      const created = await apiFetch<QuoteRecord>("/api/quotes", {
        method: "POST",
        body: JSON.stringify({
          rh_user_id: userId,
          quote_name: quoteName,
          ref_type: nqRef?.type ?? "",
          ref_id: nqRef?.id ?? "",
          ref_name: nqRef?.name ?? "",
          opportunity_id: nqOpp?.id ?? "",
          opportunity_name: nqOpp ? (nqOpp.customer_name ? `${nqOpp.customer_name} · ${nqOpp.opp_name}` : nqOpp.opp_name) : "",
          groups,
          tax_note: "软件与服务按 6% 增值税计，硬件按 13% 计；报价有效期 30 天，最终以合同为准。",
          version: "v1",
        }),
      })
      const rec = sanitizeQuote(created)
      setQuoteList((prev) => [rec, ...prev])
      applyQuoteState(rec)
      setQuoteMode("editor")
      setNewQuoteOpen(false)
      // B3：新建报价进入编辑器同样从默认「关」开始，防开关跨报价粘性
      resetSyncOppAmount()
      toast.success("报价已创建，可手动录入或用 AI 生成初稿")
    } catch {
      toast.error("创建失败，请检查网络后重试")
    } finally {
      setQuoteCreating(false)
    }
  }, [applyQuoteState, nqName, nqOpportunityId, nqRef, quoteCreating, quoteOppOptions, resetSyncOppAmount, userId])

  const copyQuoteAsVersion = useCallback(
    async (rec: QuoteRecord) => {
      const nextVersion = bumpVersion(rec.version)
      try {
        const created = await apiFetch<QuoteRecord>("/api/quotes", {
          method: "POST",
          body: JSON.stringify({
            rh_user_id: userId,
            quote_name: rec.quote_name,
            ref_type: rec.ref_type,
            ref_id: rec.ref_id,
            ref_name: rec.ref_name,
            opportunity_id: rec.opportunity_id ?? "",
            opportunity_name: rec.opportunity_name ?? "",
            groups: deepCopyGroups(rec.groups),
            tax_note: rec.tax_note,
            version: nextVersion,
          }),
        })
        const next = sanitizeQuote(created)
        setQuoteList((prev) => [next, ...prev])
        applyQuoteState(next)
        setQuoteMode("editor")
        // B3：复制版本进入编辑器同样重置同步开关（复制体带源报价的商机，粘性开关会静默覆盖其金额）
        resetSyncOppAmount()
        toast.success(`已复制为 ${nextVersion}，可在此基础上调整`)
      } catch {
        toast.error("复制失败，请稍后重试")
      }
    },
    [applyQuoteState, resetSyncOppAmount, userId],
  )

  // ------------------------------ 报价编辑 ------------------------------
  const quoteTotals = useMemo(() => {
    const byGroup: Record<string, number> = {}
    const groups = activeQuote?.groups ?? []
    for (const g of groups) byGroup[g.id] = groupSubtotal(g)
    return { byGroup, total: quoteTotal(groups) }
  }, [activeQuote])

  // 轮次 F 轨 2：勾选瞬间先立即同步一次给出反馈（开关 state 声明已上移，见 resetSyncOppAmount 处）
  const handleSyncOppAmountChange = useCallback((checked: boolean) => {
    setSyncOppAmountOnSaveState(checked)
    syncOppAmountRef.current = checked
    const rec = activeQuoteRef.current
    if (!checked || !rec?.opportunity_id) return
    const total = quoteTotal(rec.groups ?? [])
    void apiFetch(`/api/opportunities/${encodeURIComponent(rec.opportunity_id)}`, {
      method: "PATCH",
      body: JSON.stringify({ expected_amount: total }),
    })
      .then(() => {
        setOppSyncFailed(false)
        toast.success("已把报价总额同步到商机预计金额，后续保存自动更新")
      })
      .catch(() => {
        // D6：勾选瞬间的立即同步失败也进「金额未同步」提示态
        setOppSyncFailed(true)
        toast.error("商机金额同步失败，报价已保存但商机预计金额未更新", { id: "opp-amount-sync-failed" })
      })
  }, [])

  const updateQuoteName = useCallback(
    (quoteName: string) => mutateQuote((q) => ({ ...q, quote_name: quoteName })),
    [mutateQuote],
  )
  const updateTaxNote = useCallback(
    (taxNote: string) => mutateQuote((q) => ({ ...q, tax_note: taxNote })),
    [mutateQuote],
  )
  const updateVersion = useCallback(
    (version: string) => mutateQuote((q) => ({ ...q, version })),
    [mutateQuote],
  )

  const addQuoteGroup = useCallback(() => {
    mutateQuote((q) => ({ ...q, groups: [...q.groups, { id: makeUid(), name: "新分组", items: [] }] }))
  }, [mutateQuote])

  const deleteQuoteGroup = useCallback(
    (groupId: string) => {
      const cur = activeQuoteRef.current
      const groupName = cur?.groups.find((g) => g.id === groupId)?.name ?? ""
      requestConfirm({
        title: "删除分组",
        description: `确定删除分组「${groupName}」及其全部行项吗？`,
        tone: "danger",
        confirmText: "删除",
        action: () => {
          mutateQuote((q) => ({ ...q, groups: q.groups.filter((g) => g.id !== groupId) }))
        },
      })
    },
    [mutateQuote, requestConfirm],
  )

  const renameQuoteGroup = useCallback(
    (groupId: string, groupName: string) => {
      mutateQuote((q) => ({ ...q, groups: q.groups.map((g) => (g.id === groupId ? { ...g, name: groupName } : g)) }))
    },
    [mutateQuote],
  )

  const addQuoteItem = useCallback(
    (groupId: string) => {
      mutateQuote((q) => ({
        ...q,
        groups: q.groups.map((g) =>
          g.id === groupId
            ? {
                ...g,
                items: [
                  ...g.items,
                  { id: makeUid(), item_name: "", spec: "", unit: "套", qty: 1, price: 0, discount: 100 },
                ],
              }
            : g,
        ),
      }))
    },
    [mutateQuote],
  )

  const addQuoteItemWithData = useCallback(
    (groupId: string, data: Omit<QuoteItem, "id">) => {
      mutateQuote((q) => ({
        ...q,
        groups: q.groups.map((g) => (g.id === groupId ? { ...g, items: [...g.items, { ...data, id: makeUid() }] } : g)),
      }))
    },
    [mutateQuote],
  )

  const updateQuoteItem = useCallback(
    (groupId: string, itemId: string, patch: Partial<QuoteItem>) => {
      mutateQuote((q) => ({
        ...q,
        groups: q.groups.map((g) =>
          g.id === groupId ? { ...g, items: g.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)) } : g,
        ),
      }))
    },
    [mutateQuote],
  )

  // r281-quote-discount-no-entry（R285）：按组批量改折扣%。谈判场景「整包九折」常用，
  // 逐行手改易漏；非法值按 normalizeDiscount 口径兜底（0/缺省 = 原价 100）。
  const setGroupDiscount = useCallback(
    (groupId: string, discount: number) => {
      const d =
        discount == null || !Number.isFinite(discount) || discount <= 0
          ? 100
          : Math.min(100, Math.round(discount * 100) / 100)
      mutateQuote((q) => ({
        ...q,
        groups: q.groups.map((g) =>
          g.id === groupId ? { ...g, items: (g.items ?? []).map((it) => ({ ...it, discount: d })) } : g,
        ),
      }))
    },
    [mutateQuote],
  )

  const deleteQuoteItem = useCallback(
    (groupId: string, itemId: string) => {
      const cur = activeQuoteRef.current
      const itemName = cur?.groups.find((g) => g.id === groupId)?.items.find((it) => it.id === itemId)?.item_name || "未命名"
      requestConfirm({
        title: "删除行项",
        description: `确定删除行项「${itemName}」吗？`,
        tone: "danger",
        confirmText: "删除",
        action: () => {
          mutateQuote((q) => ({
            ...q,
            groups: q.groups.map((g) => (g.id === groupId ? { ...g, items: g.items.filter((it) => it.id !== itemId) } : g)),
          }))
        },
      })
    },
    [mutateQuote, requestConfirm],
  )

  // ------------------------------ 我公司系统清单（与建设清单同源） ------------------------------
  // CheckProduct / ChecklistRecord 不取时 → 不阻断报价主流程；TTL 5min 避免频繁重拉。
  // 声明位置前置到 AI 草案回调之前，规避 useCallback 依赖的 TDZ 报错。
  const [checkProducts, setCheckProducts] = useState<CheckProduct[]>([])
  const [checkProductsLoading, setCheckProductsLoading] = useState(false)
  const [checklists, setChecklists] = useState<ChecklistRecord[]>([])
  const [checklistsLoading, setChecklistsLoading] = useState(false)
  const [checkProductPickerOpen, setCheckProductPickerOpen] = useState(false)
  const [checklistImportOpen, setChecklistImportOpen] = useState(false)
  const catalogFetchAtRef = useRef(0)
  const checklistsFetchAtRef = useRef(0)

  const loadCheckProducts = useCallback(async (force = false) => {
    const now = Date.now()
    if (!force && now - catalogFetchAtRef.current < 5 * 60 * 1000 && checkProducts.length) return
    catalogFetchAtRef.current = now
    setCheckProductsLoading(true)
    try {
      const data = await apiFetch<ListResponse<CheckProduct>>("/api/check_products?page=1&perPage=200")
      setCheckProducts(data.items ?? [])
    } catch {
      // 目录加载失败不阻断主流程（同旧 product_library 容错口径）
    } finally {
      setCheckProductsLoading(false)
    }
  }, [checkProducts.length])

  const loadChecklists = useCallback(async (uid: string, force = false) => {
    const now = Date.now()
    if (!force && now - checklistsFetchAtRef.current < 5 * 60 * 1000 && checklists.length) return
    checklistsFetchAtRef.current = now
    setChecklistsLoading(true)
    try {
      const data = await apiFetch<ListResponse<ChecklistRecord>>(
        `/api/checklists?rh_user_id=${encodeURIComponent(uid)}&perPage=200`,
      )
      setChecklists(data.items ?? [])
    } catch {
      // 忽略：导入入口自动置空
    } finally {
      setChecklistsLoading(false)
    }
  }, [checklists.length])

  const refreshCheckProducts = useCallback(() => {
    void loadCheckProducts(true)
  }, [loadCheckProducts])

  const refreshChecklists = useCallback(() => {
    if (userId) void loadChecklists(userId, true)
  }, [loadChecklists, userId])

  // ------------------------------ 报价 AI 初稿 ------------------------------
  const [quoteAiOpen, setQuoteAiOpen] = useState(false)
  const [draftRef, setDraftRef] = useState<MaterialRef | null>(null)
  const [quoteAiBusy, setQuoteAiBusy] = useState(false)

  const openQuoteAi = useCallback(() => {
    const cur = activeQuoteRef.current
    setDraftRef(
      cur?.ref_id ? { type: cur.ref_type === "bid" ? "bid" : "solution", id: cur.ref_id, name: cur.ref_name } : null,
    )
    setQuoteAiOpen(true)
  }, [])

  const doGenerateQuoteDraft = useCallback(async () => {
    const ref = draftRef
    if (!ref) return
    setQuoteAiBusy(true)
    try {
      // 确保目录已加载（新报价首次进 AI 草案时拉取一次）
      if (!checkProducts.length) {
        await loadCheckProducts(true)
      }
      const materialText = await fetchMaterialText(ref)
      const catalogForPrompt = checkProducts.length ? checkProducts : []
      const text = await llmGenerate(
        buildQuoteDraftMessages(ref.name, materialText, catalogForPrompt),
        MAX_TOKENS_LONGFORM,
        "quote-draft",
        activeModelRef.current,
      )
      const { items: drafts, filtered } = normalizeDraftItemsFromCatalog(parseJsonLoose(text), catalogForPrompt)
      if (!drafts.length) {
        toast.warning(
          filtered > 0
            ? `AI 返回 ${filtered} 条均不在产品库中，已忽略。建议先丰富产品库或手工加行。`
            : "AI 未从产品库匹配到任何行项，建议手工导入或调整素材。",
        )
        setQuoteAiOpen(false)
        return
      }
      let added = 0
      let skipped = 0
      mutateQuote((q) => {
        const merged = mergeItemsIntoGroups(q.groups, drafts)
        added = merged.added
        skipped = merged.skipped
        return { ...q, ref_type: ref.type, ref_id: ref.id, ref_name: ref.name, groups: merged.groups }
      })
      setQuoteAiOpen(false)
      const filteredNote = filtered > 0 ? `，过滤 ${filtered} 条非目录项` : ""
      const skippedNote = skipped > 0 ? `，跳过 ${skipped} 条重复` : ""
      toast.success(`AI 初稿完成：新增 ${added} 条${skippedNote}${filteredNote}，价格待人工录入`)
    } catch (err) {
      handleGenError(err)
    } finally {
      setQuoteAiBusy(false)
    }
  }, [checkProducts, draftRef, fetchMaterialText, handleGenError, loadCheckProducts, mutateQuote])

  const generateQuoteDraft = useCallback(() => {
    if (!draftRef) {
      toast.error("请先选择方案或标书项目")
      return
    }
    if (!activeQuoteRef.current) return
    costConfirm.runWithCostConfirm(() => {
      void doGenerateQuoteDraft()
    }, `将调用 AI 按建设内容推荐报价行项初稿，${costTextForModel(activeModelRef.current)}${skillCostSuffix("quote-draft")}`)
  }, [costConfirm, doGenerateQuoteDraft, draftRef])

  // ------------------------------ 报价导出 ------------------------------
  const exportQuoteExcel = useCallback(async () => {
    flushQuotePersist()
    const quote = activeQuoteRef.current
    if (!quote) return
    try {
      const { exportQuoteXlsx } = await import("./quoteExports")
      await exportQuoteXlsx(quote)
      toast.success("Excel 报价表已导出（含分组小计与总计公式、千分位金额格式）")
    } catch {
      toast.error("导出失败，请重试")
    }
  }, [flushQuotePersist])

  const exportQuoteWord = useCallback(async () => {
    flushQuotePersist()
    const quote = activeQuoteRef.current
    if (!quote) return
    try {
      const { exportQuoteDocx } = await import("./quoteExports")
      await exportQuoteDocx(quote)
      toast.success("Word 报价单已导出")
    } catch {
      toast.error("导出失败，请重试")
    }
  }, [flushQuotePersist])

  // ------------------------------ 常用产品库 ------------------------------
  const [productItems, setProductItems] = useState<ProductItem[]>([])
  const [productLoading, setProductLoading] = useState(false)
  const [productPickerGroup, setProductPickerGroup] = useState<string | null>(null)

  /** 从产品库单条追加到报价（一个或多个 product_id + qty）；自动按 category 归组，价格默认 0（后录） */
  const addCheckProductsToQuote = useCallback(
    (picks: { productId: string; qty?: number }[], opts: { zeroPrice?: boolean } = {}) => {
      const cur = activeQuoteRef.current
      if (!cur) return
      const drafts = picks
        .map(({ productId, qty }) => {
          const p = checkProducts.find((x) => x.id === productId)
          if (!p) return null
          return quoteItemFromProduct(p, { zeroPrice: opts.zeroPrice ?? true, qty: qty ?? 1 })
        })
        .filter((x): x is Omit<QuoteItem, "id"> => Boolean(x))
      if (!drafts.length) {
        toast.error("产品库中未匹配到选中项")
        return
      }
      mutateQuote((q) => ({ ...q, ...mergeItemsIntoGroups(q.groups, drafts) }))
      const skipped = drafts.length - new Set(drafts.map((d) => `${d.category}::${d.product_name}::${d.module_name}`)).size
      toast.success(`已导入 ${drafts.length} 条产品${skipped ? `，其中 ${skipped} 条重复已去重` : ""}`)
    },
    [checkProducts, mutateQuote],
  )

  /** 从一份建设清单导入报价（zeroPrice 开关控制价格是否后置录入） */
  const importFromChecklist = useCallback(
    (checklistId: string, opts: { zeroPrice: boolean }, recOverride?: ChecklistRecord | null) => {
      const rec = recOverride ?? checklists.find((c) => c.id === checklistId)
      if (!rec) {
        toast.error("未找到建设清单")
        return
      }
      const kept = (rec.items ?? []).filter((l) => l.checked !== false)
      if (!kept.length) {
        toast.error("该清单暂无已勾选行项")
        return
      }
      const drafts = kept.map((l) => {
        const p = l.product_id ? checkProducts.find((x) => x.id === l.product_id) : null
        if (p) {
          return {
            ...quoteItemFromProduct(p, { zeroPrice: opts.zeroPrice, qty: l.qty || 1 }),
            module_func: l.module_func || p.module_func,
            source: l.source,
            rating_hits: l.rating_hits ?? [],
            remark: l.remark ?? "",
          }
        }
        return {
          item_name: l.product_name,
          spec: l.module_func || "",
          unit: l.unit || "套",
          qty: Math.max(1, Number(l.qty) || 1),
          price: opts.zeroPrice ? 0 : Number(l.unit_price) || 0,
          discount: 100,
          category: l.category || "未分类",
          product_line: l.product_line,
          product_name: l.product_name,
          module_name: l.module_name,
          module_func: l.module_func,
          source: l.source,
          product_id: l.product_id,
          rating_hits: l.rating_hits ?? [],
          remark: l.remark,
        }
      })
      let addedN = 0
      let skippedN = 0
      mutateQuote((q) => {
        const merged = mergeItemsIntoGroups(q.groups, drafts)
        addedN = merged.added
        skippedN = merged.skipped
        return { ...q, groups: merged.groups }
      })
      toast.success(`从清单「${rec.checklist_name}」导入 ${addedN} 条${skippedN ? `，跳过 ${skippedN} 条已存在` : ""}`)
      setChecklistImportOpen(false)
    },
    [checkProducts, checklists, mutateQuote],
  )

  const createAndImportQuoteFromChecklist = useCallback(
    async (checklistId: string, quoteName: string) => {
      if (quoteCreating) return
      const name = (quoteName || "").trim() || "建设清单报价"
      setQuoteCreating(true)
      try {
        // 直接按 id 拉取，避免列表缓存尚未包含刚保存的清单
        const checklistRec = await apiFetch<ChecklistRecord>(`/api/checklists/${encodeURIComponent(checklistId)}`)
        if (userId) await loadChecklists(userId, true)
        await loadCheckProducts()
        const created = await apiFetch<QuoteRecord>("/api/quotes", {
          method: "POST",
          body: JSON.stringify({
            rh_user_id: userId,
            quote_name: name,
            ref_type: "checklist",
            ref_id: checklistId,
            ref_name: name,
            opportunity_id: "",
            opportunity_name: "",
            groups: makeDefaultGroups(),
            tax_note: "软件与服务按 6% 增值税计，硬件按 13% 计；报价有效期 30 天，最终以合同为准。",
            version: "v1",
          }),
        })
        const rec = sanitizeQuote(created)
        setQuoteList((prev) => [rec, ...prev])
        applyQuoteState(rec)
        setQuoteMode("editor")
        setActiveView("quote")
        resetSyncOppAmount()
        // 导入该清单条目：沿用清单已有单价，缺价保持 0，不编造
        importFromChecklist(checklistId, { zeroPrice: false }, checklistRec)
      } catch {
        toast.error("从建设清单创建报价失败，请稍后重试")
      } finally {
        setQuoteCreating(false)
      }
    },
    [applyQuoteState, importFromChecklist, loadCheckProducts, loadChecklists, quoteCreating, resetSyncOppAmount, userId],
  )
  // 不在渲染期写 ref（react-hooks/refs）。改为提交后同步：深链消费 effect（上方 2543）只在
  // 路由参数变化时触发，晚于本 effect，取到的仍是最新一份实现。
  useEffect(() => {
    createAndImportQuoteFromChecklistRef.current = createAndImportQuoteFromChecklist
  }, [createAndImportQuoteFromChecklist])

  /** 手工添加一行（归入当前分组，无 product_id，标记为 external） */
  const addManualItem = useCallback(
    (groupId: string) => {
      mutateQuote((q) => ({
        ...q,
        groups: q.groups.map((g) =>
          g.id === groupId
            ? {
                ...g,
                items: [
                  ...g.items,
                  {
                    id: makeUid(),
                    item_name: "",
                    spec: "",
                    unit: "套",
                    qty: 1,
                    price: 0,
                    discount: 100,
                    category: g.name || "未分类",
                    source: "external",
                    rating_hits: [],
                    remark: "",
                  },
                ],
              }
            : g,
        ),
      }))
    },
    [mutateQuote],
  )

  const openCheckProductPicker = useCallback(() => {
    void loadCheckProducts()
    setCheckProductPickerOpen(true)
  }, [loadCheckProducts])
  const closeCheckProductPicker = useCallback(() => setCheckProductPickerOpen(false), [])

  const openChecklistImport = useCallback(() => {
    if (userId) void loadChecklists(userId)
    void loadCheckProducts()
    setChecklistImportOpen(true)
  }, [loadCheckProducts, loadChecklists, userId])
  const closeChecklistImport = useCallback(() => setChecklistImportOpen(false), [])

  // quote-history-01（最小切片）：同一客户（同商机）的历史报价参考 + 一键导入明细（纯检索零 AI，deepCopyGroups 重生 id 防冲突）
  const historyQuotes = useMemo(() => historyQuotesFor(activeQuote, quoteList), [activeQuote, quoteList])
  // R79 quote-history-2 第一步：标记/取消「成交参考样本」——PATCH 沉淀字段（won_sample + 客户档案派生元数据）
  const toggleWonSample = useCallback(
    async (quote: QuoteRecord) => {
      const next = !quote.won_sample
      let hospital_level = quote.hospital_level ?? ""
      let beds_total = quote.beds_total ?? 0
      let modules_summary = quote.modules_summary ?? ""
      if (next) {
        // 从报价分组名聚合模块摘要（每分组取名，≤500 字）
        modules_summary = (quote.groups ?? []).map((g) => g.name).filter(Boolean).join(",").slice(0, 500)
        // 关联客户档案派生医院等级/床位：经商机名匹配客户
        try {
          const keyword = (quote.opportunity_name || quote.quote_name).slice(0, 12)
          const res = await apiFetch<{ items: { id: string; hospital_name: string; level?: string; beds_total?: number }[] }>(
            `/api/customers?q=${encodeURIComponent(keyword)}&perPage=5`,
          )
          const cust = (res.items ?? [])[0]
          if (cust) {
            hospital_level = String(cust.level ?? hospital_level)
            beds_total = Number(cust.beds_total ?? beds_total)
          }
        } catch {
          // 客户匹配失败不阻断标记，等级/床位留原值
        }
      }
      try {
        await apiFetch(`/api/quotes/${quote.id}`, {
          method: "PATCH",
          body: JSON.stringify({ won_sample: next, hospital_level, beds_total, modules_summary }),
        })
        setQuoteList((prev) => prev.map((q) => (q.id === quote.id ? { ...q, won_sample: next, hospital_level, beds_total, modules_summary } : q)))
        toast.success(next ? "已标记为成交参考样本（报价历史沉淀）" : "已取消成交参考样本")
      } catch {
        toast.error("标记失败，请稍后重试")
      }
    },
    [],
  )

  const importQuoteHistory = useCallback(
    (source: QuoteRecord) => {
      if (!source) return
      mutateQuote((q) => ({ ...q, groups: [...q.groups, ...deepCopyGroups(source.groups)] }))
      toast.success(`已导入「${source.quote_name}」的明细，可在对应分组内增删调整`)
    },
    [mutateQuote],
  )

  // quote-history-01 二期：成交参考区间智能推荐（won_sample 样本池 + 客户档案派生维度，纯本地零 AI）
  const [wonSampleDims, setWonSampleDims] = useState<{ hospital_level: string; beds_total: number } | null>(null)
  useEffect(() => {
    const q = activeQuoteRef.current
    if (!q || quoteMode !== "editor") {
      setWonSampleDims(null)
      return
    }
    const savedLevel = String(q.hospital_level ?? "").trim()
    const savedBeds = Number(q.beds_total ?? 0)
    if (savedLevel || savedBeds > 0) {
      setWonSampleDims({ hospital_level: savedLevel, beds_total: savedBeds })
      return
    }
    // 报价本身无沉淀元数据 → 经商机名匹配客户档案派生等级/床位（与 toggleWonSample 同口径）
    const keyword = (q.opportunity_name || q.quote_name || "").slice(0, 12)
    if (!keyword) {
      setWonSampleDims({ hospital_level: "", beds_total: 0 })
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const res = await apiFetch<{ items: { level?: string; beds_total?: number }[] }>(
          `/api/customers?q=${encodeURIComponent(keyword)}&perPage=5`,
        )
        const cust = (res.items ?? [])[0]
        if (!cancelled) setWonSampleDims({ hospital_level: cust ? String(cust.level ?? "") : "", beds_total: cust ? Number(cust.beds_total ?? 0) : 0 })
      } catch {
        if (!cancelled) setWonSampleDims({ hospital_level: "", beds_total: 0 })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [activeQuote?.id, quoteMode])

  const quoteRecommendation = useMemo(() => {
    if (!activeQuote) return null
    const dims: QuoteDimensions = {
      hospital_level: wonSampleDims?.hospital_level || String(activeQuote.hospital_level ?? ""),
      beds_total: wonSampleDims?.beds_total || Number(activeQuote.beds_total ?? 0),
      modules: (activeQuote.groups ?? []).map((g) => g.name).filter(Boolean),
      items: (activeQuote.groups ?? [])
        .flatMap((g) => (g.items ?? []).map((it) => String(it.product_name ?? it.item_name ?? "").trim()))
        .filter(Boolean),
    }
    return recommendFromHistory(dims, quoteList, activeQuote.id)
  }, [activeQuote, wonSampleDims, quoteList])

  const loadProducts = useCallback(async (uid: string) => {
    setProductLoading(true)
    try {
      // B6：perPage 提到 200，避免服务端缺省 50 静默截断产品库
      // 公司报价体系导入后超过 200 条：分页循环拉全，直到某页不满为止
      const all: ProductItem[] = []
      for (let page = 1; page <= 10; page++) {
        const data = await apiFetch<ListResponse<ProductItem>>(
          `/api/product_library?rh_user_id=${encodeURIComponent(uid)}&page=${page}&perPage=200`,
        )
        const items = data.items ?? []
        all.push(...items)
        if (items.length < 200) break
      }
      setProductItems(all)
    } catch {
      // 产品库加载失败不打断主流程
    } finally {
      setProductLoading(false)
    }
  }, [])

  const refreshProducts = useCallback(() => {
    if (userId) void loadProducts(userId)
  }, [loadProducts, userId])

  const saveItemToLibrary = useCallback(
    async (item: QuoteItem, category: string) => {
      if (!item.item_name.trim()) {
        toast.error("行项名称为空，无法存入产品库")
        return
      }
      // 数据归属前置校验：无 userId 时后端 product_library 的 rh_user_id 必填
      // 校验必然失败，这里提前拦下，避免走到后端才报错。
      if (!userId) {
        toast.error("当前无法确定数据归属，存入已取消")
        return
      }
      try {
        await apiFetch("/api/product_library", {
          method: "POST",
          body: JSON.stringify({
            rh_user_id: userId,
            item_name: item.item_name,
            spec: item.spec,
            unit: item.unit,
            ref_price: item.price,
            category,
          }),
        })
        toast.success(`「${item.item_name}」已存入产品库`)
        void loadProducts(userId)
      } catch {
        toast.error("存入产品库失败，请稍后重试")
      }
    },
    [loadProducts, userId],
  )

  const deleteProduct = useCallback(
    (productId: string) => {
      requestConfirm({
        title: "删除产品",
        description: "确定从产品库删除该条目吗？",
        tone: "danger",
        confirmText: "删除",
        action: () => {
          void (async () => {
            try {
              await apiFetch(`/api/product_library/${productId}`, { method: "DELETE" })
              setProductItems((prev) => prev.filter((it) => it.id !== productId))
              toast.success("已删除")
            } catch {
              toast.error("删除失败，请稍后重试")
            }
          })()
        },
      })
    },
    [requestConfirm],
  )

  const openProductPicker = useCallback((groupId: string) => setProductPickerGroup(groupId), [])
  const closeProductPicker = useCallback(() => setProductPickerGroup(null), [])

  const addProductToGroup = useCallback(
    (productId: string, groupId?: string) => {
      const product = productItems.find((it) => it.id === productId)
      const gid = groupId ?? productPickerGroup
      if (!product || !gid) return
      addQuoteItemWithData(gid, {
        item_name: product.item_name,
        spec: product.spec,
        unit: product.unit || "套",
        qty: 1,
        price: product.ref_price || 0,
        discount: 100,
      })
      setProductPickerGroup(null)
      toast.success(`已添加「${product.item_name}」`)
    },
    [addQuoteItemWithData, productItems, productPickerGroup],
  )

  // ------------------------------ 初始加载 ------------------------------
  useEffect(() => {
    // 各 load 函数内部连续 setState，同步调用会级联渲染；登出清空同走微任务
    void Promise.resolve().then(() => {
      if (!userId) {
        setDeckList([])
        setQuoteList([])
        setProductItems([])
        setSolutionOptions([])
        setBidOptions([])
        return
      }
      void loadDecks(userId)
      void loadQuotes(userId)
      void loadProducts(userId)
      void loadMaterialOptions(userId)
      void loadCheckProducts()
      void loadChecklists(userId)
    })
  }, [loadChecklists, loadCheckProducts, loadDecks, loadMaterialOptions, loadProducts, loadQuotes, userId])

  return {
    // 账号与视图
    userId,
    handleAccountChange,
    activeView,
    setActiveView,
    costConfirm,
    // 统一确认对话框
    confirmRequest,
    closeConfirmRequest,
    runConfirmRequest,
    // 素材选项
    solutionOptions,
    bidOptions,
    materialLoading,
    // PPT 列表与向导
    deckList,
    deckListLoading,
    deckSearch,
    setDeckSearch,
    filteredDecks,
    deckMode,
    openNewDeckWizard,
    closeDeckWizard,
    openDeck,
    backToDeckList,
    deleteDeck,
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
    wMaterial,
    setWMaterial,
    suggestedPageCount,
    wPages,
    setWPages,
    targetPageCount,
    deckGenerating,
    deckProgress,
    startDeckGeneration,
    fillMode,
    setFillMode,
    generateOneSlide,
    regenerateSlideWithComment,
    regenerateSelectedSlides,
    // PPT 编辑器
    activeDeck,
    currentSlide,
    currentSlideIndex,
    setCurrentSlideIndex,
    editorTab,
    setEditorTab,
    renameDeck,
    updateSlide,
    addSlide,
    deleteSlideAt,
    moveSlide,
    slideAiKind,
    refineSlide,
    // R249 占位/空白页一键补全
    fillBlankSlides,
    fillingBlank,
    fillProgress,
    blankSlideCount,
    // R169 公司模板主题（上传/清除/当前名）
    deckTemplateName: deckTemplate?.name ?? null,
    deckTemplateProbe,
    uploadDeckTemplate,
    clearDeckTemplateChoice,
    // 2026-11-05 内置公司模板（智业浅色母版）：走 fetch + 内存，不受 localStorage 3MB 上限
    builtinTemplates: BUILTIN_DECK_TEMPLATES,
    builtinTemplateKey: builtinTplKey,
    selectBuiltinDeckTemplate,
    // 2026-10-30 导出质量门禁
    exportBlocking,
    clearExportBlocking: () => setExportBlocking([]),
    // 2026-10-30 全册视觉计划
    deckVisualPlan,
    // 2026-10-30 渲染质检（真实把 pptx 渲染成图检查）
    renderReport,
    reshapeSuggestions,
    applyReshapeSuggestions,
    renderChecking,
    renderCapability,
    checkRenderQuality,
    clearRenderReport: () => setRenderReport(null),
    // 2026-11-17（方案 C·B 线）：导出后 QA 闸门
    qaGateEnabled,
    qaReport,
    toggleQaGate,
    clearQaReport: () => setQaReport(null),
    // 2026-11-17（方案 C·C 线）：WPS COM 导出后收尾增强
    wpsFinishEnabled,
    toggleWpsFinish,
    // 2026-10-30 四步向导：大纲先行（生成大纲 → 确认 → 逐页生成）
    draftOutline,
    draftDeckOutline,
    generateFromOutline,
    clearDraftOutline: () => setDraftOutline(null),
    setDraftOutline,
    // 2026-10-30 真实版式导出：模板版式清单与映射
    templateOutline,
    layoutMapping,
    setLayoutMapping,
    // 2026-10-30 同稿换风格：内置配色预设（未上传模板时生效）
    deckThemePreset,
    applyDeckThemePreset,
    // 2026-10-30 AI 润色单段文字
    polishText,
    polishingKey,
    deckPersistFailed,
    saveDeckNow,
    exportPptx,
    exportSpeech,
    // 页面切换动画与真实配图
    deckTransition,
    setDeckTransition,
    imagePool,
    loadImagePool,
    attachImageFromUrl,
    attachImageByPastedUrl,
    uploadSlideImage,
    clearSlideImage,
    applyPoolImagesToHinted,
    slideImageBusy,
    // 逐页搜图 / 自动配图开关
    searchAndAttachImage,
    // 素材库（R-008）：选图弹窗插入 + 缓存重拉
    attachImageFromLibrary,
    reloadLocalMaterials,
    autoFigureMode,
    setAutoFigureMode,
    slideFigureBusy,
    // 报价列表与新建
    quoteList,
    quoteListLoading,
    quoteSearch,
    setQuoteSearch,
    filteredQuotes,
    quoteMode,
    openQuote,
    backToQuoteList,
    deleteQuote,
    copyQuoteAsVersion,
    historyQuotes,
    importQuoteHistory,
    toggleWonSample,
    quoteRecommendation,
    newQuoteOpen,
    setNewQuoteOpen,
    nqName,
    setNqName,
    nqRef,
    setNqRef,
    nqOpportunityId,
    setNqOpportunityId,
    quoteOppOptions,
    openNewQuote,
    createQuote,
    quoteCreating,
    // 报价编辑
    activeQuote,
    quoteTotals,
    syncOppAmountOnSave,
    oppSyncFailed,
    quotePersistFailed,
    saveQuoteNow,
    handleSyncOppAmountChange,
    updateQuoteName,
    updateTaxNote,
    updateVersion,
    addQuoteGroup,
    deleteQuoteGroup,
    renameQuoteGroup,
    addQuoteItem,
    updateQuoteItem,
    setGroupDiscount,
    deleteQuoteItem,
    quoteAiOpen,
    setQuoteAiOpen,
    draftRef,
    setDraftRef,
    quoteAiBusy,
    openQuoteAi,
    generateQuoteDraft,
    exportQuoteExcel,
    exportQuoteWord,
    // 产品库
    productItems,
    productLoading,
    refreshProducts,
    saveItemToLibrary,
    deleteProduct,
    productPickerGroup,
    openProductPicker,
    closeProductPicker,
    addProductToGroup,
    // 我公司系统清单（与 SolutionStudio 建设清单同源）
    checkProducts,
    checkProductsLoading,
    refreshCheckProducts,
    checkProductPickerOpen,
    openCheckProductPicker,
    closeCheckProductPicker,
    addCheckProductsToQuote,
    checklists,
    checklistsLoading,
    refreshChecklists,
    checklistImportOpen,
    openChecklistImport,
    closeChecklistImport,
    importFromChecklist,
    addManualItem,
    // 模型选择（统一网关）
    modelOptions,
    modelOptionsLoading,
    selectedModelKey,
    handleSelectModel,
    // 全站技能带入（PPT 侧 2 个功能点）
    deckSkills,
    quoteSkills,
  }
}
