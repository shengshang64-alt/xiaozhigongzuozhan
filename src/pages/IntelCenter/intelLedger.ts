// ---------------------------------------------------------------------------
// 项目台账（2026-11-17，情报中心重构 · 对标《招投标信息雷达》文章架构）
//
// 为什么需要这一层（根因）：
//   现有情报中心是「扁平情报流」——一条公告 = 一条 intel_items 记录。这能回答
//   「今天有什么新公告」，但回答不了销售真正关心的问题：
//     · 这个项目走到哪一步了？（调研 → 意向 → 采购 → 结果）
//     · 它会不会是同一个项目换了个标题又发了一次？
//     · 这单成交了没有？金额多少？谁中的？
//     · 流标重招算新项目还是同一条线的第二轮？
//   文章的做法是立一个「项目」实体，公告只是挂在项目下的**事件**。本文件即该层。
//
// 核心设计原则（文章第 03 节，也是本项目最重要的一条）：
//   **AI 只做提取，不做判断。**
//   判断全部交给确定性规则：项目编号匹配、四阶段单调推进、去重、状态流转。
//   本文件是**纯函数**，零 IO、零 AI、零副作用 → 可直接单测、可回放、可审计。
//
// 三条硬规则（对应文章 a/b 两段）：
//   a. 四阶段「只进不退」：调研/论证 → 意向公开 → 采购公告 → 结果公告。
//      项目走到「采购已公告」后，绝不允许被一条低阶段标题带回去。
//   b. 状态机：进行中 / 废标封存 / 重开 / 已成交封存。
//      第一次正式结果一出就封存，之后同线任何采购公告进不来（除非人来确认重开）。
//   c. 轮次：流标重招**不算新项目**，轮次 R1→R2 往上走，历史事件一条不丢。
// ---------------------------------------------------------------------------

/** 四阶段（顺序即单调性依据；数值越大越靠后，永不回退） */
export type IntelStage = "survey" | "intent" | "procurement" | "result"

export const INTEL_STAGE_ORDER: IntelStage[] = ["survey", "intent", "procurement", "result"]

export const INTEL_STAGE_LABEL: Record<IntelStage, string> = {
  survey: "调研/论证",
  intent: "意向公开",
  procurement: "采购公告",
  result: "结果公告",
}

/** 阶段序号（0 基），用于单调比较 */
export function stageRank(stage: IntelStage): number {
  return INTEL_STAGE_ORDER.indexOf(stage)
}

/** 项目状态（对应文章 b 段四状态） */
export type IntelProjectStatus = "active" | "voided" | "reopened" | "sealed"

export const INTEL_STATUS_LABEL: Record<IntelProjectStatus, string> = {
  active: "进行中",
  voided: "废标封存",
  reopened: "重开",
  sealed: "已成交封存",
}

/**
 * 阶段识别词表（按人的说话方式组织，不是机器词表）。
 *
 * 文章踩坑记录：早期用「截止」两字判定投标截止，结果「公告期限 3 月 19 日至 3 月 23 日」
 * 没有"截止"被直接跳过。所以这里每个阶段的词表都按**真实公告标题的多种说法**铺开。
 *
 * 匹配顺序很重要：从后往前判（先认结果，再认采购，再认意向，最后调研），
 * 避免「采购结果公告」被「采购」二字误判成采购公告阶段。
 */
const STAGE_PATTERNS: { stage: IntelStage; re: RegExp }[] = [
  {
    stage: "result",
    // 结果类：中标/成交/结果公告/废标（废标也是结果）/合同。
    // 注意「结果」二字后面不一定跟「公告」——正文常见「中标结果如下」「成交结果公示」，
    // 早期词表强绑「公告」二字会漏判（正是文章说的"关键词表要按人的说话方式重扩"）。
    re: /中标(结果|候选|通知|公示|如下)?|成交(结果|公示|如下)?|结果(公告|公示|如下)|废标(公告)?|流标(公告)?|终止(公告)?|合同(公告|公示)?|中选(结果|公示)|入围(结果|公示)/i,
  },
  {
    stage: "procurement",
    // 采购类：招标/采购/询价/磋商/谈判/比选/遴选/单一来源。
    // 同样放宽——正文常见「现进行公开招标」「欢迎参加投标」。
    // 关键：「采购意向」属意向阶段，必须用负向断言排除，否则「采购意向公开」
    // 会被「采购」二字抢先判成采购公告（实测踩到）。
    re: /招标(公告)?|采购(?!意向|结果)(公告)?|询价(公告)?|磋商(公告)?|谈判(公告)?|比选(公告)?|遴选(公告)?|单一来源|竞争性磋商|竞争性谈判|公开招标|邀请招标|开标|投标邀请/i,
  },
  {
    stage: "intent",
    // 意向类：意向公开/预公告/需求公示/论证
    re: /采购意向|意向公开|预公告|需求公示|需求公告|预招标|计划公示|市场调研.*公告/i,
  },
  {
    stage: "survey",
    // 调研论证类
    re: /调研(公告|邀请)?|论证(公告|会)?|可行性研究|方案征集|技术需求.*调研|市场调研|咨询(公告|邀请)?/i,
  },
]

/**
 * 从标题/正文识别公告所属阶段。
 *
 * @param title 公告标题
 * @param text 可选的正文片段（标题信息不足时补充判断）
 * @returns 识别出的阶段；**识别不出返回 null（进人工核验队列，不猜）**
 */
export function detectStage(title: string, text = ""): IntelStage | null {
  const t = String(title || "").trim()
  const body = String(text || "").slice(0, 500)
  // 先标题后正文；标题更可信（正文常含"详见中标公告"这类其它项目的引用）
  for (const p of STAGE_PATTERNS) {
    if (p.re.test(t)) return p.stage
  }
  for (const p of STAGE_PATTERNS) {
    if (p.re.test(body)) return p.stage
  }
  return null
}

/**
 * 阶段单调推进（文章 a 段「只进不退」的落地）。
 *
 * @param prev 已记录阶段（无则 null）
 * @param next 新公告阶段
 * @returns 推进后的阶段 + 是否允许（不允许 = 这条公告不应改项目阶段）
 *
 * 规则：
 *   · 无历史 → 直接采用 next
 *   · next 阶段序号 > prev → 推进（allowed）
 *   · next 阶段序号 == prev → 同级（allowed，可刷新时间/补字段）
 *   · next 阶段序号 < prev → **不倒退**（rejected），但事件仍记录（审计不丢）
 */
export function advanceStage(
  prev: IntelStage | null,
  next: IntelStage,
): { stage: IntelStage; allowed: boolean; regressed: boolean } {
  if (prev === null) return { stage: next, allowed: true, regressed: false }
  const pw = stageRank(prev)
  const nw = stageRank(next)
  if (nw < pw) return { stage: prev, allowed: false, regressed: true }
  return { stage: next, allowed: true, regressed: false }
}

/**
 * 项目编号归一化（文章「项目编号匹配」的落地）。
 *
 * 为什么要归一化：同一项目编号在不同平台写成
 *   「XX-2026-001」「XX2026001」「（XX-2026-001）」甚至全角括号、空格混排。
 * 不归一化就会把同一项目判成两个。
 *
 * @returns 归一化后的编号（大写、去空格/括号/分隔符）；提取不到返回 ""
 */
export function normalizeProjectCode(raw: string): string {
  let s = String(raw || "").trim()
  if (!s) return ""
  // 去掉常见包裹：括号（含全角）、书名号、方括号
  s = s.replace(/[（(【[《<]/g, "").replace(/[）)】\]》>]/g, "")
  // 去掉"项目编号/招标编号/采购编号/项目号"等前缀标签
  s = s.replace(/^(项目|招标|采购|标段|合同)?(编号|编码|号)\s*[:：]?\s*/i, "")
  // 只保留字母数字与连字符，去掉空格与各类分隔符
  s = s.replace(/[\s\u3000]/g, "").replace(/[—–－_/\\|·、．。]/g, "-")
  // 折叠重复连字符
  s = s.replace(/-{2,}/g, "-").replace(/^-|-$/g, "")
  return s.toUpperCase()
}

/**
 * 从文本中抽取项目编号（确定性规则，零 AI）。
 *
 * 覆盖真实公告里的常见写法：
 *   · XXZC-2026-001 / XXZC2026001
 *   · 项目编号：ABC-123
 *   · 采购编号 2026-XXXX
 *
 * @returns 归一化后的编号；抽不到返回 ""
 */
export function extractProjectCode(text: string): string {
  const s = String(text || "")
  if (!s) return ""
  // ① 带标签的：项目编号：XXX（最可靠）
  const labeled = /(?:项目|招标|采购|标段|合同)(?:编号|编码|号)\s*[:：]?\s*([A-Za-z0-9][A-Za-z0-9\-—_/]{3,40})/i.exec(s)
  if (labeled) return normalizeProjectCode(labeled[1])
  // ② 典型编号形态：字母组-年份-序列（至少两段，含分隔符）
  const shaped = /\b([A-Za-z]{1,8}[-—]?\d{2,4}[-—]?[A-Za-z0-9]{2,12})\b/.exec(s)
  if (shaped) {
    const norm = normalizeProjectCode(shaped[1])
    // 太短的形态（如 "HIS2024"）容易是产品名，要求含年份且长度足够
    if (/\d{4}/.test(norm) && norm.length >= 8) return norm
  }
  return ""
}

/**
 * 是否为「招投标形态」的公告（进项目台账的门槛）。
 *
 * 为什么需要这道门槛（实测踩到）：情报中心同时收录政策/竞品/媒体等类型，
 * 若一律进台账，会出现「国家对公立医院绩效考核提出新要求」这类政策文被当成
 * 项目（阶段识别不出 → 落 survey → 混进项目统计与待拍板列表），污染台账口径。
 *
 * 判定：标题/正文必须命中招投标形态词（阶段词或采购主体动作）。
 * 纯政策/观点/媒体文章 → 不进台账（仍留在情报条目流里，不丢失）。
 *
 * @param title 公告标题
 * @param text 可选正文
 * @returns true = 应进项目台账
 */
export function isProcurementSignal(title: string, text = ""): boolean {
  const t = `${title} ${String(text || "").slice(0, 300)}`
  // 形态词表：覆盖公告标题与正文里的规范化表达（按人的说话方式铺开）
  return /公告|招标|投标|采购|询价|磋商|谈判|比选|遴选|中标|成交|流标|废标|终止|开标|竞价|单一来源|竞争性|项目编号|采购人|预算金额|投标截止|递交投标|响应文件/i.test(
    t,
  )
}

/** 一条公告的台账输入（由 intel_items 记录映射而来） */
export interface IntelEventInput {
  /** 情报条目 id（intel_items.id） */
  itemId: string
  title: string
  /** 正文/摘要片段，用于阶段兜底识别 */
  text?: string
  /** 已抽取的结构化字段 */
  structured?: {
    code?: string
    buyer?: string
    budget?: string
    deadline?: string
    winner?: string
    won_amount?: string
  } | null
  /** 发布时间（ISO） */
  publishedAt?: string
  url?: string
}

/** 台账里的一条事件（审计留痕，一条不丢） */
export interface IntelLedgerEvent {
  itemId: string
  title: string
  stage: IntelStage
  /** 该事件是否被接受用于推进项目阶段（false = 阶段回退被拒，但仍留痕） */
  accepted: boolean
  /** 被拒原因 */
  rejectReason?: string
  at: string
  url?: string
}

/** 一个项目（台账主体） */
export interface IntelProject {
  /** 台账内唯一键：优先项目编号，无编号时用「归一化标题 + 时间桶」兜底 */
  key: string
  /** 项目编号（归一化）；无则空串 */
  code: string
  /** 项目主名称（取最近一次高阶段公告的标题） */
  name: string
  stage: IntelStage
  status: IntelProjectStatus
  /** 轮次：R1 起；流标重招 +1 */
  round: number
  buyer?: string
  budget?: string
  deadline?: string
  winner?: string
  wonAmount?: string
  /** 全部事件（含被拒事件，按时间升序） */
  events: IntelLedgerEvent[]
  /** 首次出现 / 最近更新（ISO） */
  firstSeenAt: string
  lastSeenAt: string
  /** 是否为「无编号兜底归并」的项目（提示可信度较低，需人工确认） */
  fuzzy: boolean
}

/** 从标题做兜底归并键（无项目编号时使用） */
function fallbackKey(title: string, publishedAt: string): string {
  // 去掉阶段词与通用前后缀，留下项目本体；再拼时间桶（同月视为同一项目候选）
  const core = String(title || "")
    .replace(/[（(【[][^）)】\]]{0,20}[）)】\]]/g, "")
    .replace(/中标(结果)?公告|成交(结果)?公告|结果公告|招标公告|采购公告|询价公告|磋商公告|谈判公告|比选公告|遴选公告|采购意向|意向公开|预公告|需求公示|调研公告|论证公告|废标公告|流标公告|终止公告/gi, "")
    .replace(/^(关于|就)/, "")
    .replace(/[的\s\u3000、，,。.：:；;·\-—_/\\]+/g, "")
    .slice(0, 30)
  const t = new Date(publishedAt)
  const bucket = Number.isFinite(t.getTime()) ? `${t.getFullYear()}-${t.getMonth() + 1}` : "unknown"
  return `fuzzy:${core}@${bucket}`
}

/** 判断一条事件是否构成「流标重招」（废标/流标 → 重新采购 = 同项目下一轮） */
function isVoidEvent(e: IntelLedgerEvent): boolean {
  return e.stage === "result" && /废标|流标|终止/i.test(e.title)
}

/**
 * 从情报条目构建/更新项目台账（纯函数，可重复执行 —— 幂等）。
 *
 * 处理顺序：按发布时间升序逐条并入，保证「只进不退」与「封存」判定符合时间因果。
 *
 * @param items 情报条目（顺序无关，内部会排序）
 * @returns 项目台账（按最近更新降序，便于展示）
 */
export function buildIntelLedger(items: IntelEventInput[]): IntelProject[] {
  // 门槛：只让「招投标形态」的条目进项目台账（政策/观点/媒体文不进，避免污染口径）。
  // 这些条目仍保留在情报条目流里，只是不参与项目归并。
  const procurementItems = items.filter((it) => isProcurementSignal(it.title, it.text))

  const sorted = [...procurementItems].sort((a, b) => {
    const ta = new Date(a.publishedAt ?? "").getTime()
    const tb = new Date(b.publishedAt ?? "").getTime()
    const fa = Number.isFinite(ta) ? ta : 0
    const fb = Number.isFinite(tb) ? tb : 0
    return fa - fb
  })

  const projects = new Map<string, IntelProject>()

  for (const it of sorted) {
    const at = it.publishedAt && Number.isFinite(new Date(it.publishedAt).getTime()) ? it.publishedAt : new Date(0).toISOString()
    const stage = detectStage(it.title, it.text)
    // 识别不出阶段：不猜，但也别丢——记为 procurement 阶段？不行。
    // 文章口径是「归不动的进人工核验队列」。这里用 survey 作为最低阶段占位并标记事件未接受，
    // 由上层 UI 展示为「待人工确认阶段」，不参与阶段推进。
    const effectiveStage: IntelStage = stage ?? "survey"

    const code = normalizeProjectCode(it.structured?.code ?? "") || extractProjectCode(`${it.title} ${it.text ?? ""}`)
    const key = code ? `code:${code}` : fallbackKey(it.title, at)

    let proj = projects.get(key)
    if (!proj) {
      proj = {
        key,
        code,
        name: it.title,
        stage: effectiveStage,
        status: "active",
        round: 1,
        buyer: it.structured?.buyer,
        budget: it.structured?.budget,
        deadline: it.structured?.deadline,
        winner: it.structured?.winner,
        wonAmount: it.structured?.won_amount,
        events: [],
        firstSeenAt: at,
        lastSeenAt: at,
        fuzzy: !code,
      }
      projects.set(key, proj)
    }

    // ---- 封存态：已成交封存的项目不再吸收新的采购公告（除非人来确认重开）----
    // 文章 b 段：第一次正式结果一出就封存，之后这条线上的任何采购公告都进不来。
    // 例外：结果本身是「废标/流标」→ 不封存为已成交，转废标封存/继续，
    //       且后续出现采购公告 → 视为重开（轮次 +1）而非新项目。
    const event: IntelLedgerEvent = {
      itemId: it.itemId,
      title: it.title,
      stage: effectiveStage,
      accepted: stage !== null,
      rejectReason: stage === null ? "阶段识别不出，待人工确认" : undefined,
      at,
      url: it.url,
    }

    if (proj.status === "sealed") {
      // 已成交封存：新事件一律不改变项目状态，只留痕
      event.accepted = false
      event.rejectReason = "项目已成交封存，该公告不改变台账状态（如为真重开请人工确认）"
      proj.events.push(event)
      proj.lastSeenAt = at
      continue
    }

    if (proj.status === "voided") {
      // 废标封存后：若来的是采购/意向/调研类 → 重开，轮次 +1
      if (stage && stageRank(stage) < stageRank("result")) {
        proj.status = "reopened"
        proj.round += 1
        proj.stage = stage
        event.accepted = true
        proj.events.push(event)
        proj.lastSeenAt = at
        proj.name = it.title
        continue
      }
    }

    // ---- 阶段推进（只进不退）----
    if (stage === null) {
      // 识别不出阶段：留痕但不推进
      proj.events.push(event)
      proj.lastSeenAt = at
      continue
    }

    const advanced = advanceStage(proj.stage, stage)
    if (advanced.regressed) {
      event.accepted = false
      event.rejectReason = `阶段不回退：项目已在「${INTEL_STAGE_LABEL[proj.stage]}」，该公告属「${INTEL_STAGE_LABEL[stage]}」`
    } else {
      proj.stage = advanced.stage
      // 名称取高阶段公告（更接近项目正式名称）
      if (stageRank(stage) >= stageRank(proj.stage) || proj.name === it.title) proj.name = it.title
    }
    proj.events.push(event)
    proj.lastSeenAt = at

    // ---- 状态流转（基于最新事件）----
    if (stage === "result") {
      if (isVoidEvent(event)) {
        // 废标/流标 → 废标封存（可被重开）
        proj.status = "voided"
      } else {
        // 正式结果 → 已成交封存
        proj.status = "sealed"
        proj.winner = it.structured?.winner ?? proj.winner
        proj.wonAmount = it.structured?.won_amount ?? proj.wonAmount
      }
    } else if (stageRank(stage) >= stageRank("procurement")) {
      // 已成交封存在上方 line 354 已 continue，这里不可能再命中 sealed
      proj.status = "active"
    }

    // 补全结构化字段（后到的信息覆盖空值，不覆盖已有值——防止低质量源覆盖）
    if (!proj.buyer && it.structured?.buyer) proj.buyer = it.structured.buyer
    if (!proj.budget && it.structured?.budget) proj.budget = it.structured.budget
    if (!proj.deadline && it.structured?.deadline) proj.deadline = it.structured.deadline
    if (!proj.winner && it.structured?.winner) proj.winner = it.structured.winner
    if (!proj.wonAmount && it.structured?.won_amount) proj.wonAmount = it.structured.won_amount
  }

  return [...projects.values()].sort((a, b) => {
    const ta = new Date(a.lastSeenAt).getTime() || 0
    const tb = new Date(b.lastSeenAt).getTime() || 0
    return tb - ta
  })
}

/** 台账统计（数字卡用） */
export interface IntelLedgerStats {
  projectCount: number
  /** 进行中（含重开） */
  activeCount: number
  /** 已成交封存 */
  sealedCount: number
  /** 废标封存 */
  voidedCount: number
  /** 无编号兜底归并的项目数（可信度低，需人工确认） */
  fuzzyCount: number
  /** 待人工确认阶段的事件数（阶段识别不出） */
  pendingReviewCount: number
  /** 中标项目数 / 中标金额合计（元，数字）*/
  wonCount: number
  wonAmountSum: number
  /** 金额披露率（有金额的项目 / 总项目） */
  amountDisclosureRate: number
}

/** 从金额文本解析数值（支持「1286.9万」「1,286.9 万元」「12869000 元」） */
export function parseAmountYuan(raw: string): number | null {
  const s = String(raw || "").replace(/[,，\s\u3000]/g, "")
  if (!s) return null
  const m = /(\d+(?:\.\d+)?)\s*(亿|万|元)?/.exec(s)
  if (!m) return null
  const n = Number(m[1])
  if (!Number.isFinite(n)) return null
  const unit = m[2] ?? "元"
  if (unit === "亿") return Math.round(n * 100000000)
  if (unit === "万") return Math.round(n * 10000)
  return Math.round(n)
}

/** 计算台账统计 */
export function summarizeLedger(projects: IntelProject[]): IntelLedgerStats {
  let activeCount = 0
  let sealedCount = 0
  let voidedCount = 0
  let fuzzyCount = 0
  let pendingReviewCount = 0
  let wonCount = 0
  let wonAmountSum = 0
  let withAmount = 0

  for (const p of projects) {
    if (p.status === "sealed") sealedCount += 1
    else if (p.status === "voided") voidedCount += 1
    else activeCount += 1
    if (p.fuzzy) fuzzyCount += 1
    for (const e of p.events) if (!e.accepted) pendingReviewCount += 1
    if (p.status === "sealed") {
      wonCount += 1
      const amt = parseAmountYuan(p.wonAmount ?? "")
      if (amt !== null) {
        wonAmountSum += amt
        withAmount += 1
      }
    }
  }

  return {
    projectCount: projects.length,
    activeCount,
    sealedCount,
    voidedCount,
    fuzzyCount,
    pendingReviewCount,
    wonCount,
    wonAmountSum,
    amountDisclosureRate: projects.length ? withAmount / projects.length : 0,
  }
}
