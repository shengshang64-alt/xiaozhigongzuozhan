import type { LlmMessage } from "@/lib/llm"
import { formatDateDisplay, formatDateTimeDisplay } from "@/lib/dateDisplay"
import { redactPii } from "@/lib/piiRedact"

// ---------------------------------------------------------------------------
// 类型（字段名与 PocketBase collection 100% 一致，snake_case）
// ---------------------------------------------------------------------------

export type OppStage = "lead" | "contact" | "needs" | "solution" | "bidding" | "won" | "lost"

export const STAGE_LABEL: Record<OppStage, string> = {
  lead: "线索",
  contact: "接触",
  needs: "需求确认",
  solution: "方案阶段",
  bidding: "投标",
  won: "中标",
  lost: "失单",
}

export const PIPELINE_STAGES: OppStage[] = ["lead", "contact", "needs", "solution", "bidding"]

export function isTerminalStage(stage: string): boolean {
  return stage === "won" || stage === "lost"
}

export const HOSPITAL_TYPES = ["综合医院", "中医院", "妇幼保健院", "专科医院", "基层医疗", "其他"] as const

export const RECORD_TYPES = ["电话", "拜访", "微信", "邮件", "其他"] as const

export interface ContactInfo {
  name: string
  title: string
  phone: string
}

/** 信息化评级（一维度一条：电子病历/互联互通/智慧服务） */
export interface ItRating {
  dimension: string
  grade: string
  declare_year: string
  publish_date: string
  history: string
  status: string
}

/** 系统厂家（HIS/EMR/HIP，可多系统各自不同厂家） */
export interface SystemVendor {
  system: string
  vendor: string
}

/** 领导团队成员（姓名 + 职务 + 可选分工/来源） */
export interface LeadershipMember {
  name: string
  title: string
  role?: string
  source?: string
}

export interface CustomerRow {
  id: string
  rh_user_id: string
  hospital_name: string
  hospital_type: string
  level: string
  region: string
  address: string
  website: string
  outpatient_daily: number
  outpatient_yearly: number
  beds_total: number
  beds_icu: number
  beds_or: number
  key_departments: string[]
  contacts: ContactInfo[]
  notes: string
  ai_generated_fields: string[]
  last_follow_at: string
  annual_revenue: number
  president: string
  party_secretary: string
  it_lead: string
  it_ratings?: ItRating[]
  system_vendors?: SystemVendor[]
  leadership?: LeadershipMember[]
  created: string
  updated: string
}

/** 官网/政府网站同步来的信息化商机线索（customer fetch-site leads） */
export interface CustomerLead {
  title: string
  url: string
  /** 来源：官网 | 官网·公告栏 | 政府网站 | 权威检索 */
  src: string
}

export interface OpportunityRow {
  id: string
  rh_user_id: string
  customer_id: string
  customer_name: string
  opp_name: string
  stage: OppStage | ""
  expected_amount: number
  expected_close_date: string
  // 循环8 C5：下次跟进时间（YYYY-MM-DD，可空串；后端 opportunities.next_follow_date 已就绪）
  next_follow_date: string
  next_action: string
  ref_type: string
  ref_id: string
  ref_name: string
  lost_reason: string
  notes: string
  created: string
  updated: string
}

export interface FollowRecordRow {
  id: string
  rh_user_id: string
  customer_id: string
  opportunity_id: string
  record_type: string
  content: string
  stage_change: string
  created: string
}

export interface RefOption {
  ref_type: "solution" | "bid"
  ref_id: string
  ref_name: string
}

export function refOptionKey(r: RefOption): string {
  return `${r.ref_type}:${r.ref_id}`
}

// ---------------------------------------------------------------------------
// 第二轮改造：承接投标结果回流（只读展示，字段与 bid_projects collection 一致）
// ---------------------------------------------------------------------------

export interface BidProjectLinkRow {
  id: string
  project_name: string
  hospital: string
  stage: string
  opportunity_id: string
  bid_result: string
  bid_amount: number | null
  lost_reason: string
  result_synced_at: string
  updated: string
}

export const BID_STAGE_LABEL: Record<string, string> = {
  pending_parse: "待解析",
  composing: "编制中",
  checking: "检查中",
  evaluated: "已评标",
  archived: "已归档",
}

export const BID_RESULT_LABEL: Record<string, string> = {
  won: "中标",
  lost: "失单",
  pending: "待定",
  "": "未登记",
}

/** 投标结果徽标样式（won=primary / lost=destructive / pending=muted / 未登记=outline） */
export const BID_RESULT_BADGE: Record<string, string> = {
  won: "bg-primary/10 text-primary",
  lost: "bg-destructive/10 text-destructive",
  pending: "bg-muted text-muted-foreground",
  "": "border border-border text-muted-foreground",
}

export function bidResultBadgeClass(result: string): string {
  return BID_RESULT_BADGE[result] ?? BID_RESULT_BADGE[""]
}

export function bidResultLabel(result: string): string {
  return BID_RESULT_LABEL[result] ?? "未登记"
}

/** 客户详情「全链路资产」条目 */
export type ChainAssetKind = "solution" | "bid" | "quote"

export interface ChainAssetItem {
  kind: ChainAssetKind
  id: string
  name: string
  statusLabel: string
  updated: string
  route: string
}

export const CHAIN_KIND_LABEL: Record<ChainAssetKind, string> = {
  solution: "方案",
  bid: "投标",
  quote: "报价",
}

export interface SolutionLiteRow {
  id: string
  solution_name: string
  hospital: string
  doc_status: string
  updated: string
}

export interface QuoteLiteRow {
  id: string
  quote_name: string
  ref_name: string
  updated: string
}

// ---------------------------------------------------------------------------
// 客户表单草稿（数字字段用字符串承接输入，保存时转换）
// ---------------------------------------------------------------------------

export interface CustomerDraft {
  hospital_name: string
  hospital_type: string
  level: string
  region: string
  address: string
  website: string
  outpatient_daily: string
  outpatient_yearly: string
  beds_total: string
  beds_icu: string
  beds_or: string
  annual_revenue: string
  president: string
  party_secretary: string
  it_lead: string
  leadership: LeadershipMember[]
  key_departments_text: string
  notes: string
}

export const EMPTY_CUSTOMER_DRAFT: CustomerDraft = {
  hospital_name: "",
  hospital_type: "",
  level: "",
  region: "",
  address: "",
  website: "",
  outpatient_daily: "",
  outpatient_yearly: "",
  beds_total: "",
  beds_icu: "",
  beds_or: "",
  annual_revenue: "",
  president: "",
  party_secretary: "",
  it_lead: "",
  leadership: [],
  key_departments_text: "",
  notes: "",
}

export const DRAFT_NUMBER_KEYS = [
  "outpatient_daily",
  "outpatient_yearly",
  "beds_total",
  "beds_icu",
  "beds_or",
  "annual_revenue",
] as const

export function rowToDraft(row: CustomerRow): CustomerDraft {
  const num = (n: number) => (typeof n === "number" && n > 0 ? String(n) : "")
  return {
    hospital_name: row.hospital_name ?? "",
    hospital_type: row.hospital_type ?? "",
    level: row.level ?? "",
    region: row.region ?? "",
    address: row.address ?? "",
    website: row.website ?? "",
    outpatient_daily: num(row.outpatient_daily),
    outpatient_yearly: num(row.outpatient_yearly),
    beds_total: num(row.beds_total),
    beds_icu: num(row.beds_icu),
    beds_or: num(row.beds_or),
    annual_revenue: num(row.annual_revenue),
    president: row.president ?? "",
    party_secretary: row.party_secretary ?? "",
    it_lead: row.it_lead ?? "",
    leadership: toLeadership(row.leadership).map((m) => ({ name: m.name, title: m.title, role: m.role ?? "" })),
    key_departments_text: (row.key_departments ?? []).join("、"),
    notes: row.notes ?? "",
  }
}

export function toNumberOrNull(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const n = Number(trimmed)
  return Number.isFinite(n) && n >= 0 ? n : null
}

// ---------------------------------------------------------------------------
// 门诊量口径互算（2026-11-17 用户需求）
// 医院公开资料常常只给「年门诊量」或只给「日门诊量」，两者是同一个量的两种口径，
// 缺一边就白占一个「待补充」格子、还会让批量补全反复空跑。约定：
//   年门诊量 = 日门诊量 × 365；日门诊量 = 年门诊量 ÷ 365（四舍五入取整）。
// 折算出来的值必须带「≈」标记展示（卡片/表单），与人工录入、原文直取的数字区分开。
// ---------------------------------------------------------------------------

/** 年门诊量 → 日门诊量的换算天数（自然年口径，不含闰年 366） */
export const DAYS_PER_YEAR = 365

export type OutpatientSource = "stored" | "from_day" | "from_year" | "none"

export interface OutpatientDerived {
  /** 生效的日门诊量（0 = 无值） */
  daily: number
  /** 生效的年门诊量（0 = 无值） */
  yearly: number
  /** daily/yearly 各自由哪来：库里已有 → stored；由另一边折算 → from_* */
  dailySource: OutpatientSource
  yearlySource: OutpatientSource
}

const positiveInt = (n: unknown): number => {
  const v = typeof n === "number" ? n : Number(n)
  return Number.isFinite(v) && v > 0 ? Math.round(v) : 0
}

/**
 * 门诊量口径互算：一侧有值即两侧都有值。
 * 两侧都有值时一律以库里存的原值为准（不拿折算值去覆盖真实数据）。
 */
export function deriveOutpatient(daily: unknown, yearly: unknown): OutpatientDerived {
  const d = positiveInt(daily)
  const y = positiveInt(yearly)
  if (d > 0 && y > 0) {
    return { daily: d, yearly: y, dailySource: "stored", yearlySource: "stored" }
  }
  if (d > 0) {
    return { daily: d, yearly: Math.round(d * DAYS_PER_YEAR), dailySource: "stored", yearlySource: "from_day" }
  }
  if (y > 0) {
    return { daily: Math.round(y / DAYS_PER_YEAR), yearly: y, dailySource: "from_year", yearlySource: "stored" }
  }
  return { daily: 0, yearly: 0, dailySource: "none", yearlySource: "none" }
}

/** 折算值的展示前缀/说明（卡片 tooltip、表单提示共用同一口径，避免两处说法不一致） */
export const DERIVED_HINT = {
  from_day: `按 365 天折算：日门诊量 × 365`,
  from_year: `按 365 天折算：年门诊量 ÷ 365`,
} as const

export function splitDepartmentList(text: string): string[] {
  return text
    .split(/[、,，;；\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 20)
}

// ---------------------------------------------------------------------------
// AI 档案匹配 / 文本提取（严格 JSON 输出 + 容错解析）
// ---------------------------------------------------------------------------

export interface AiProfileResult {
  level: string | null
  hospital_type: string | null
  region: string | null
  address: string | null
  website: string | null
  outpatient_daily: number | null
  outpatient_yearly: number | null
  beds_total: number | null
  beds_icu: number | null
  beds_or: number | null
  annual_revenue: number | null
  president: string | null
  party_secretary: string | null
  it_lead: string | null
  key_departments: string[] | null
  leadership: Array<{ name: string; title: string; role: string }> | null
}

const PROFILE_JSON_SPEC = `{"level":"医院等级，如 三级甲等 / 二级甲等，不确定填 null","hospital_type":"综合医院 / 中医院 / 妇幼保健院 / 专科医院 / 基层医疗 / 其他 之一，不确定填 null","region":"所在省市，如 江苏省苏州市，不确定填 null","address":"医院地址，不确定填 null","website":"官网地址，不确定填 null","outpatient_daily":日均门诊量数字或null,"outpatient_yearly":年门诊量数字或null,"beds_total":开放床位数数字（原文同时给出「编制床位」与「实际开放」两个数时取实际开放；只给编制床位时才填编制）或null,"beds_icu":ICU床位数数字或null,"beds_or":手术间数数字或null,"annual_revenue":年营业收入数字(单位万元，如 收入 12.5亿元 填 125000)，不确定填 null,"president":"院长姓名，不确定填 null","party_secretary":"党委书记姓名，不确定填 null","it_lead":"信息化负责人/信息中心主任/CIO 姓名，不确定填 null","key_departments":["重点科室名，最多8个"]或null,"leadership":[{"name":"姓名","title":"职务，如 院长/党委书记/副院长/总会计师","role":"分工或兼任职务，可省"}]，只列文字里明确点名的人，没有则 null}`

const PROFILE_SYSTEM_PROMPT = `你是医疗信息化行业的资深售前顾问，熟悉全国各级医院的公开信息。用户给你医院名称或一段医院介绍文字，你输出该医院的结构化档案，只输出一个 JSON 对象，不要输出任何其他文字、解释或 markdown 围栏之外的内容。JSON 结构：${PROFILE_JSON_SPEC}
硬性要求：
1. 只依据你可靠掌握的公开信息填写，凡是不能确定的字段一律填 null，严禁编造精确数字或人名；
2. 门诊量、床位数、年营业收入只填整数，不要带单位；年营业收入统一换算成“万元”（1亿元=10000万元）；数量级都没把握就填 null；
3. 门诊量两个口径可互算：你只掌握「日门诊量」时，年门诊量 = 日门诊量 × 365；只掌握「年门诊量」时，日门诊量 = 年门诊量 ÷ 365（四舍五入取整），把两边都填上；两个口径都有原始数据则各填各的，不要用折算值覆盖。折算只做算术，不得据此放大或缩小原数量级；
4. president/party_secretary/it_lead 只在有把握时填姓名，不要猜测；信息化负责人极少公开，多数应填 null；
5. key_departments 填该医院公认的国家临床重点专科或特色科室，没有把握填 null；
6. leadership 只收录文字里明确出现「姓名+职务」配对的人（如 张三 院长、李四 党委书记），不得推测或补全未点名的人；president/party_secretary 若已在 leadership 中出现，也要照常填入对应姓名；
7. 所有文本字段用简体中文。`

export function buildProfileMessages(hospitalName: string): LlmMessage[] {
  return [
    { role: "system", content: PROFILE_SYSTEM_PROMPT },
    { role: "user", content: `医院名称：${hospitalName}` },
  ]
}

const EXTRACT_SYSTEM_PROMPT = `你是医疗信息化行业的资深售前顾问。用户给你的是已按来源标注的公开资料正文（例如【官网首页】【医院概况】【卫健委公示】【政府公开】【百科】【年报】【微信公众号】）。你只从这段正文里摘录医院公开档案，只输出一个 JSON 对象，不要输出任何其他文字、解释或 markdown 围栏之外的内容。JSON 结构：${PROFILE_JSON_SPEC}
硬性要求：
1. 只摘录正文里明确出现的公开信息，凡是正文没写到的字段一律填 null，严禁用常识补全或编造精确数字、人名、电话、联系人；
2. 来源冲突时优先采信【卫健委公示】【政府公开】，其次官网与年报，再次百科与公众号；
3. 门诊量、床位数、年营业收入只填整数，不要带单位；年营业收入统一换算成“万元”（1亿元=10000万元）；数量级都没把握就填 null；
4. 门诊量两个口径可互算：正文只给「日门诊量」时，年门诊量 = 日门诊量 × 365；只给「年门诊量」时，日门诊量 = 年门诊量 ÷ 365（四舍五入取整），把两边都填上；正文两个口径都有则各填各的。折算只做算术，不得据此放大或缩小原数量级；
5. president/party_secretary/it_lead 只在正文明确点名时填写姓名；信息化负责人极少公开，多数应填 null；绝不编造信息化负责人、电话或联系人（本任务也不提取联系人电话）；
6. key_departments 只收录正文明确提到的重点专科或特色科室，没有则 null；
7. leadership 只收录正文里明确出现「姓名+职务」配对的人，不得推测或补全未点名的人；president/party_secretary 若已在 leadership 中出现，也要照常填入对应姓名；
8. 所有文本字段用简体中文。`

export function buildExtractMessages(rawText: string): LlmMessage[] {
  // 2026-11-04（审计 P1）：这段是医院官网与公开渠道抓下来的正文，最多 20000 字，会被原样发往
  // **第三方云模型**。官网新闻/公告里经常带联系人手机、座机、邮箱、身份证号（表彰/公示类尤其多），
  // 发出去就收不回。全站口径（kbPolicy / 竞品取证 / 知识库问答）都是「原文进 AI 前一律 redactPii」，
  // 此入口当年漏了。掩码保留头尾，不影响模型识别医院/科室/领导姓名（姓名本身不是 PII 掩码对象）。
  const safeText = redactPii(rawText.slice(0, 20000))
  return [
    { role: "system", content: EXTRACT_SYSTEM_PROMPT },
    {
      role: "user",
      content: `请从下面这段文字里提取医院档案信息（文字里明确提到的才填，没提到的一律填 null；来源冲突时优先【卫健委公示】【政府公开】；绝不编造信息化负责人、电话、联系人）：\n\n${safeText}`,
    },
  ]
}

export function parseProfileJson(text: string): AiProfileResult | null {
  const raw = stripToJson(text, "{", "}")
  if (!raw) return null
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>
    const str = (v: unknown): string | null => {
      if (v === null || v === undefined) return null
      const s = String(v).trim()
      return s && s.toLowerCase() !== "null" ? s.slice(0, 200) : null
    }
    const num = (v: unknown): number | null => {
      if (v === null || v === undefined || v === "") return null
      const n = Number(v)
      return Number.isFinite(n) && n > 0 ? Math.round(n) : null
    }
    const deps = Array.isArray(obj.key_departments)
      ? obj.key_departments.map((d) => String(d).trim()).filter(Boolean).slice(0, 8)
      : null
    const leadership = Array.isArray(obj.leadership)
      ? (obj.leadership as unknown[])
          .map((m) => {
            if (!m || typeof m !== "object") return null
            const rec = m as Record<string, unknown>
            const name = String(rec.name ?? "").trim().slice(0, 40)
            if (!name) return null
            const title = String(rec.title ?? "").trim().slice(0, 40)
            const role = String(rec.role ?? "").trim().slice(0, 40)
            return { name, title, role }
          })
          .filter((m): m is { name: string; title: string; role: string } => m !== null)
          .slice(0, 12)
      : null
    return {
      level: str(obj.level),
      hospital_type: str(obj.hospital_type),
      region: str(obj.region),
      address: str(obj.address),
      website: str(obj.website),
      outpatient_daily: num(obj.outpatient_daily),
      outpatient_yearly: num(obj.outpatient_yearly),
      beds_total: num(obj.beds_total),
      beds_icu: num(obj.beds_icu),
      beds_or: num(obj.beds_or),
      annual_revenue: num(obj.annual_revenue),
      president: str(obj.president),
      party_secretary: str(obj.party_secretary),
      it_lead: str(obj.it_lead),
      key_departments: deps && deps.length > 0 ? deps : null,
      leadership: leadership && leadership.length > 0 ? leadership : null,
    }
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// AI 跟进建议（2-4 条数组）
// ---------------------------------------------------------------------------

export function buildSuggestionMessages(
  customer: CustomerRow,
  opp: OpportunityRow,
  records: FollowRecordRow[],
): LlmMessage[] {
  const recent = records.slice(0, 6).map((r) => `- [${fmtDate(r.created)}] ${r.record_type}${r.stage_change ? `（${r.stage_change}）` : ""}：${r.content}`).join("\n")
  const profile = [
    `医院名称：${customer.hospital_name}`,
    customer.level ? `等级：${customer.level}` : "",
    customer.hospital_type ? `类型：${customer.hospital_type}` : "",
    customer.region ? `地区：${customer.region}` : "",
    customer.beds_total ? `开放床位：${customer.beds_total}` : "",
    customer.outpatient_daily ? `日门诊量：${customer.outpatient_daily}` : "",
    customer.key_departments?.length ? `重点科室：${customer.key_departments.join("、")}` : "",
  ].filter(Boolean).join("\n")
  const oppInfo = [
    `商机名称：${opp.opp_name}`,
    `当前阶段：${opp.stage ? STAGE_LABEL[opp.stage] : "未知"}`,
    opp.expected_amount ? `预计金额：${fmtAmount(opp.expected_amount)}` : "",
    opp.expected_close_date ? `预计成交时间：${opp.expected_close_date}` : "",
    opp.next_action ? `已记录的下一步动作：${opp.next_action}` : "",
    opp.lost_reason ? `失单原因：${opp.lost_reason}` : "",
  ].filter(Boolean).join("\n")
  return [
    {
      role: "system",
      content:
        "你是医疗信息化行业的资深售前顾问。根据客户医院档案、商机当前阶段与最近的跟进记录，给出 2-4 条具体可执行的下一步跟进建议。只输出一个 JSON 对象，不要输出任何其他文字。JSON 结构：{\"suggestions\":[\"建议1\",\"建议2\"]}。要求：每条不超过 60 字，结合医院规模与商机阶段说清做什么、找谁、达成什么目标，不要空话套话，简体中文。",
    },
    {
      role: "user",
      content: `【客户档案】\n${profile}\n\n【商机】\n${oppInfo}\n\n【最近跟进记录】\n${recent || "（暂无跟进记录）"}`,
    },
  ]
}

export function parseSuggestionsJson(text: string): string[] | null {
  const raw = stripToJson(text, "{", "}")
  if (!raw) return null
  try {
    const obj = JSON.parse(raw) as { suggestions?: unknown }
    if (!Array.isArray(obj.suggestions)) return null
    const list = obj.suggestions.map((s) => String(s).trim()).filter(Boolean).slice(0, 4)
    return list.length > 0 ? list : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// 工具函数
// ---------------------------------------------------------------------------

export function stripToJson(text: string, open: string, close: string): string | null {
  let raw = text.trim()
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) raw = fence[1].trim()
  const start = raw.indexOf(open)
  const end = raw.lastIndexOf(close)
  if (start < 0 || end <= start) return null
  return raw.slice(start, end + 1)
}

export function fmtDateTime(iso: string): string {
  return formatDateTimeDisplay(iso)
}

export function fmtDate(iso: string): string {
  return formatDateDisplay(iso)
}

export function fmtAmount(n: number): string {
  if (!n || n <= 0) return ""
  if (n >= 10000) {
    const w = n / 10000
    return `${Number.isInteger(w) ? w : w.toFixed(1)} 万元`
  }
  return `${n} 元`
}

export function fmtMetric(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return "待补充"
  if (n >= 10000) {
    const w = n / 10000
    return `${Number.isInteger(w) ? w : w.toFixed(1)} 万`
  }
  return String(n)
}

export function nowIso(): string {
  return new Date().toISOString()
}

// 防御性解析：json 字段运行时可能是 null/非数组，统一归一成对象数组，避免渲染抛错。
export function toItRatings(v: unknown): ItRating[] {
  return Array.isArray(v) ? (v as ItRating[]).filter((r) => r && typeof r === "object") : []
}

export function toSystemVendors(v: unknown): SystemVendor[] {
  return Array.isArray(v) ? (v as SystemVendor[]).filter((r) => r && typeof r === "object") : []
}

// 领导团队归一：过滤非对象/无姓名项，字符串清洗，cap 12。
export function toLeadership(v: unknown): LeadershipMember[] {
  if (!Array.isArray(v)) return []
  return (v as Array<Record<string, unknown>>)
    .filter((m) => m && typeof m === "object" && String(m.name ?? "").trim())
    .map((m) => ({
      name: String(m.name ?? "").trim().slice(0, 40),
      title: String(m.title ?? "").trim().slice(0, 40),
      role: String(m.role ?? "").trim().slice(0, 40),
      source: String(m.source ?? "").trim().slice(0, 40),
    }))
    .slice(0, 12)
}

// 向后兼容：从领导团队派生扁平的院长/书记（title 命中且非“副/名誉”等）。
export function deriveFlatFromLeadership(
  list: Array<{ name: string; title: string }> | null | undefined,
): { president: string | null; party_secretary: string | null } {
  const out: { president: string | null; party_secretary: string | null } = {
    president: null,
    party_secretary: null,
  }
  if (!list || !list.length) return out
  for (const m of list) {
    const t = String(m.title || "")
    const name = String(m.name || "").trim()
    if (!name) continue
    // 书记：命中“书记”但排除“副书记”（副职不算一把手）
    if (!out.party_secretary && /书记/.test(t) && !/副书记/.test(t)) out.party_secretary = name
    // 院长：命中“院长”但排除“副/名誉/荣誉/执行院长”（正职才回填 president）
    if (!out.president && /院长/.test(t) && !/(副院长|名誉院长|荣誉院长|执行院长)/.test(t)) out.president = name
  }
  return out
}

// 计算一家客户仍缺失的核心字段（供列表徽标与单家定向补全）。
export function computeMissingFields(row: CustomerRow): string[] {
  const missing: string[] = []
  const textKeys: (keyof CustomerRow)[] = ["level", "region", "website", "address", "it_lead"]
  for (const k of textKeys) {
    if (!String(row[k] ?? "").trim()) missing.push(String(k))
  }
  // 门诊量按「日/年可互算」口径判定：一侧有值即两边都算有（另一侧卡片上以 ≈ 折算值展示），
  // 否则同一家医院会因口径缺失被反复标「待补充」，批量补全也会白跑。
  const outpatient = deriveOutpatient(row.outpatient_daily, row.outpatient_yearly)
  const numKeys: (keyof CustomerRow)[] = ["beds_total", "annual_revenue"]
  if (outpatient.dailySource === "none") missing.push("outpatient_daily")
  if (outpatient.yearlySource === "none") missing.push("outpatient_yearly")
  for (const k of numKeys) {
    const v = row[k]
    if (typeof v !== "number" || v <= 0) missing.push(String(k))
  }
  if (!(row.key_departments && row.key_departments.length)) missing.push("key_departments")
  // 领导团队：leadership 与 president 任一非空即算已填
  const hasLeader = toLeadership(row.leadership).length > 0 || String(row.president ?? "").trim()
  if (!hasLeader) missing.push("leadership")
  return missing
}

// 非 UTF-8 页回传的字节段（后端 base64），前端用原生 TextDecoder 解码。
export type BinSection = { label: string; encoding: string; bytesB64: string }

export function base64ToBytes(b64: string): Uint8Array {
  const clean = String(b64 || "").replace(/[^A-Za-z0-9+/]/g, "")
  const bin = atob(clean)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

// 把后端回传的 GBK 字节段解码、去标签后按段拼回正文；环境不支持 TextDecoder 则降级跳过。
export function decodeBinSections(text: string, binSections?: BinSection[] | null): string {
  let out = text || ""
  if (!binSections || !binSections.length) return out
  if (typeof TextDecoder === "undefined") return out
  for (const sec of binSections) {
    try {
      const dec = new TextDecoder(sec.encoding || "gbk")
      const html = dec.decode(base64ToBytes(sec.bytesB64))
      const stripped = stripHtmlForExtract(html)
      if (stripped) out += `\n【${sec.label}】\n` + stripped
    } catch {
      /* 不支持的编码或解码失败，跳过该段 */
    }
  }
  return out.slice(0, 16000)
}

// 去标签→可读正文（与后端 cleanText 对齐）：删脚本/样式/注释，标签转空格，常见实体还原，压缩空白。
export function stripHtmlForExtract(html: string): string {
  let t = String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(noscript|svg|iframe)[\s\S]*?<\/\1>/gi, " ")
  t = t.replace(/<[^>]+>/g, " ")
  t = t
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#\d+;/g, " ")
  return t.replace(/\u3000/g, " ").replace(/[\t\r]+/g, " ").replace(/ {2,}/g, " ").replace(/\n{2,}/g, "\n").trim().slice(0, 6000)
}
