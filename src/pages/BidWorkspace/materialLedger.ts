/**
 * 主观分「材料清单台账」（R304，纯本地零 AI）。
 *
 * 为什么需要（实测证据）：
 *  · 厦门妇幼项目 8 个主观/商务评分项里，2-6「类似业绩」要合同扫描件、
 *    2-7「客户满意度评价」要客户出具的满意度材料扫描件、2-1~2-3 要体系认证证书
 *    及「全国认证认可信息公共服务平台可查询」的截图；
 *  · 系统此前唯一想回答「要什么材料」的是 evidenceLedger，但它只按 criteria 关键词
 *    猜材料**类型**（承诺函/证书/合同/截图），且把 2-7 误判成「合同」；
 *    2-5、3-1 被判成「方案正文」后状态直接写「见正文」，而它们根本没有承接章——
 *    等于 23 分显示为正常，实际一片空白；
 *  · 资质台账 qual_certs 里有 cert_name / valid_to / file_ref，
 *    但全仓只用于「到期提醒」，从不与具体评分项比对。
 *
 * 本模块把三件事串起来（都是纯函数，零 AI）：
 *  ① 从评分标准原文抽出**具体材料名**（不再只给类型）；
 *  ② 与资质台账比对，给出「已有 / 即将过期 / 已过期 / 缺失」；
 *  ③ 输出三列表（要什么 / 我有没有 / 在哪），供面板与导出消费。
 */
import type { NumberedScoringItem } from "./bidTypes"

/** 材料条目状态 */
export type MaterialState = "have" | "expiring" | "expired" | "missing" | "manual"

export type MaterialItem = {
  /** 评分项编号（R1 / B6） */
  itemId: string
  /** 评分项名（2-6 类似业绩） */
  itemName: string
  /** 分值 */
  score: number
  /** 具体材料名（合同扫描件 / 信息安全管理体系认证证书 / 客户满意度评价材料…） */
  material: string
  /** 材料形态：证书 / 合同 / 报告 / 截图 / 承诺函 / 人员 / 无法机器判定 */
  kind: MaterialKind
  state: MaterialState
  /** 命中的资质台账证书名（have/expiring/expired 时给出） */
  matchedCertName?: string
  /** 资质台账里的有效期（YYYY-MM-DD） */
  validTo?: string
  /** 剩余天数（负=已过期；无有效期为 null） */
  daysLeft?: number | null
  /** 资质台账里的存放位置说明（file_ref） */
  fileRef?: string
  /** 给人看的结论 */
  note: string
}

export type MaterialKind = "cert" | "contract" | "report" | "screenshot" | "commitment" | "personnel" | "unknown"

/**
 * 材料识别规则：**按优先级**取第一条命中。
 *
 * 顺序很重要：先认「证书/认证」再认「合同」——2-7 的评分标准末尾常带「类似业绩」字样，
 * 若把「业绩→合同」放前面就会把满意度评价误判成合同（这是 evidenceLedger 的既有缺陷）。
 */
const MATERIAL_RULES: Array<{ re: RegExp; kind: MaterialKind; label: string }> = [
  {
    re: /(信息技术管理体系认证|信息安全管理体系认证|质量管理体系认证|体系认证|认证证书|资质证书|证书扫描件)/,
    kind: "cert",
    label: "体系认证证书",
  },
  {
    re: /(满意度|评价材料|客户评价)/,
    kind: "report",
    label: "客户满意度评价材料",
  },
  {
    re: /(社保|缴纳社保|社保缴纳证明)/,
    kind: "personnel",
    label: "人员社保缴纳证明",
  },
  {
    re: /(人员证书|职称证书|职业资格|学历证书|获奖证书)/,
    kind: "personnel",
    label: "人员资格/职称证书",
  },
  {
    re: /(业绩|合同|中标通知书|验收|成交公告)/,
    kind: "contract",
    label: "类似业绩合同及验收材料",
  },
  {
    re: /(截图|查询记录|平台可查询|公示)/,
    kind: "screenshot",
    label: "平台查询截图",
  },
  {
    re: /(承诺|承诺函|书面声明)/,
    kind: "commitment",
    label: "承诺函",
  },
  {
    re: /(报告|检测|测评|审计)/,
    kind: "report",
    label: "第三方报告/测评材料",
  },
]

/** 从评分标准原文推断需要的材料；识别不出时给「无法机器判定」并提示人工填写 */
export function inferRequiredMaterial(item: Pick<NumberedScoringItem, "item" | "criteria">): {
  material: string
  kind: MaterialKind
} {
  const text = `${item.item ?? ""} ${item.criteria ?? ""}`
  for (const rule of MATERIAL_RULES) {
    if (rule.re.test(text)) return { material: rule.label, kind: rule.kind }
  }
  return { material: "（未识别，需人工确认材料名）", kind: "unknown" }
}

/**
 * 评分项 → 是否属于「靠线下材料得分」而非「靠正文段落得分」。
 *
 * 判据：材料形态是证书/合同/人员/截图/承诺函，或者评分项名本身含认证/业绩/评价类词。
 * 这类评分项不写正文也能得分，但**必须备齐材料**——正是系统此前完全没有提示的部分。
 */
export function isMaterialDrivenItem(item: Pick<NumberedScoringItem, "item" | "criteria">): boolean {
  const kind = inferRequiredMaterial(item).kind
  if (kind === "cert" || kind === "contract" || kind === "personnel" || kind === "screenshot" || kind === "commitment") {
    return true
  }
  return /(认证|业绩|评价|资质|证书|案例|人员|团队)/.test(`${item.item ?? ""}`)
}

export type QualCertLite = {
  cert_name: string
  valid_to?: string
  file_ref?: string
  category?: string
}

/**
 * 是否应从材料台账里排除该项。
 *
 * 实测样本：3-1「价格评分」20 分被判成「合同/方案正文」进入台账，
 * 但它靠的是**报价数字**而不是任何材料——放进台账只会制造噪音，
 * 让真正的缺口（缺证书、缺业绩合同）被 20 分的假警报盖住。
 */
export function isNotMaterialScoped(item: Pick<NumberedScoringItem, "item" | "criteria">): boolean {
  const text = `${item.item ?? ""} ${item.criteria ?? ""}`
  // 价格分：靠报价计算
  if (/(价格分|报价得分|评审价|基准价|价格评分)/.test(text) && !/(截图|凭证|发票|查询)/.test(text)) return true
  return false
}

/** 这些关键词出现在评分项里时，去找对应的证书（名称双向包含） */
function certMatchesItem(itemName: string, criteria: string, certName: string): boolean {
  const itemNorm = norm(`${itemName} ${criteria}`)
  const certNorm = norm(certName)
  if (certNorm.length < 4) return false
  if (itemNorm.includes(certNorm)) return true
  // 反向：评分项名（去编号括注）被证书名包含，例如证书叫「信息安全管理体系认证证书」
  const bare = norm(itemName.replace(/^[\d.\-—－、（）()【】\s]+/, "").replace(/[（(].*?[）)]/g, ""))
  return bare.length >= 4 && certNorm.includes(bare)
}

function norm(s: string): string {
  return String(s ?? "").replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, "")
}

/** 证书名里抽出「体系名」用于宽松匹配（ISO27001 / 信息安全管理体系） */
const CERT_SYSTEM_HINTS: Array<{ itemRe: RegExp; certRe: RegExp }> = [
  { itemRe: /信息技术管理体系|ISO\s*20000|IT服务管理/i, certRe: /(信息技术管理体系|ISO\s*20000|IT服务)/i },
  { itemRe: /信息安全管理体系|ISO\s*27001/i, certRe: /(信息安全管理体系|ISO\s*27001)/i },
  { itemRe: /质量管理体系|ISO\s*9001/i, certRe: /(质量管理体系|ISO\s*9001)/i },
]

/** 一条评分项在该台账下的「我有没有」 */
function resolveState(
  item: Pick<NumberedScoringItem, "item" | "criteria">,
  kind: MaterialKind,
  certs: readonly QualCertLite[],
  todayMs: number,
): Pick<MaterialItem, "state" | "matchedCertName" | "validTo" | "daysLeft" | "fileRef" | "note"> {
  if (kind === "commitment") {
    return { state: "manual", note: "承诺函由系统生成，确认函件已盖章归档" }
  }
  if (kind !== "cert") {
    // 合同/报告/人员/截图这类物料台账里没有，只能人工确认
    return { state: "manual", note: "台账中无此类物料，需人工备齐并登记存放位置" }
  }
  // 证书：先精确名匹配，再按体系名宽松匹配
  let hit = certs.find((c) => certMatchesItem(item.item ?? "", item.criteria ?? "", c.cert_name ?? ""))
  if (!hit) {
    const text = `${item.item ?? ""} ${item.criteria ?? ""}`
    const sys = CERT_SYSTEM_HINTS.find((h) => h.itemRe.test(text))
    if (sys) hit = certs.find((c) => sys.certRe.test(c.cert_name ?? ""))
  }
  if (!hit) {
    return { state: "missing", note: "资质台账中未找到对应证书，请补录或另行准备" }
  }
  const to = String(hit.valid_to ?? "").trim()
  const dayRe = /^\d{4}-\d{2}-\d{2}$/
  if (!dayRe.test(to)) {
    return {
      state: "manual",
      matchedCertName: hit.cert_name,
      validTo: "",
      daysLeft: null,
      fileRef: hit.file_ref,
      note: "证书已登记但未填有效期，无法判断是否可用",
    }
  }
  const daysLeft = Math.round((new Date(`${to}T00:00:00`).getTime() - todayMs) / 86400000)
  const base = {
    matchedCertName: hit.cert_name,
    validTo: to,
    daysLeft,
    fileRef: hit.file_ref,
  }
  if (daysLeft < 0) return { ...base, state: "expired", note: `证书已于 ${to} 过期（${-daysLeft} 天前）` }
  if (daysLeft <= 30) return { ...base, state: "expiring", note: `证书将于 ${to} 到期（剩 ${daysLeft} 天），开标前需确认有效` }
  return { ...base, state: "have", note: `证书有效至 ${to}` }
}

/**
 * 生成材料清单台账。
 *
 * @param items 评分项（通常是 numberScoringItems 的结果；调用方自行决定是否过滤主观/商务项）
 * @param certs 资质台账行
 * @param todayMs 今天零点毫秒（注入便于单测）
 */
export function buildMaterialLedger(
  items: readonly NumberedScoringItem[],
  certs: readonly QualCertLite[],
  todayMs: number = startOfLocalDay(new Date()),
): MaterialItem[] {
  const out: MaterialItem[] = []
  for (const it of items) {
    // 价格分这类靠报价数字得分的项不进台账（避免 20 分假警报盖住真缺口）
    if (isNotMaterialScoped(it)) continue
    const { material, kind } = inferRequiredMaterial(it)
    const resolved = resolveState(it, kind, certs, todayMs)
    out.push({
      itemId: it.id,
      itemName: it.item,
      score: Number(it.score) || 0,
      material,
      kind,
      ...resolved,
    })
  }
  return out
}

export function startOfLocalDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

export type MaterialLedgerSummary = {
  total: number
  /** 已备齐（含承诺函这种系统生成的） */
  ready: number
  /** 有风险：即将过期 / 已过期 / 缺失 */
  risky: number
  /** 需人工确认（台账无此类物料） */
  manual: number
  /** 有风险的行，按分值降序（丢分大户在前） */
  riskyRows: MaterialItem[]
}

export function materialLedgerSummary(rows: readonly MaterialItem[]): MaterialLedgerSummary {
  const list = rows ?? []
  const risky = list.filter((r) => r.state === "missing" || r.state === "expired" || r.state === "expiring")
  return {
    total: list.length,
    ready: list.filter((r) => r.state === "have" || r.state === "manual").length,
    risky: risky.length,
    manual: list.filter((r) => r.state === "manual").length,
    riskyRows: [...risky].sort((a, b) => b.score - a.score),
  }
}

/** 系统提示条 / 状态徽标用的一句话 */
export function materialLedgerText(s: MaterialLedgerSummary): string {
  if (!s.total) return "未解析到评分项"
  // 全部是「人工确认」时不能说「无缺失或过期」：这类物料台账里根本没有，
  // 只是系统无法机器判定。实测同屏会出现绿色「无缺失」+ 每行「人工确认」的自相矛盾。
  if (!s.risky) {
    if (s.manual > 0) return `材料 ${s.total} 项已核对，其中 ${s.manual} 项需人工备齐（台账无此类物料，不代表已备齐）`
    return `材料 ${s.total} 项已核对，无缺失或过期`
  }
  const parts = [`材料 ${s.total} 项`]
  const missing = s.riskyRows.filter((r) => r.state === "missing")
  const expired = s.riskyRows.filter((r) => r.state === "expired")
  const expiring = s.riskyRows.filter((r) => r.state === "expiring")
  if (missing.length) parts.push(`缺失 ${missing.length} 项（${missing.reduce((a, r) => a + r.score, 0)} 分）`)
  if (expired.length) parts.push(`已过期 ${expired.length} 项`)
  if (expiring.length) parts.push(`即将到期 ${expiring.length} 项`)
  return parts.join(" · ")
}

/** 台账 → Markdown 表（导出 Word 时附在技术标开头，评委可直接核对） */
export function renderMaterialLedgerTable(rows: readonly MaterialItem[]): string {
  if (!rows?.length) return ""
  const cell = (s: unknown) => String(s ?? "").replace(/\|/g, "／").replace(/\r?\n/g, " ").trim()
  const stateLabel: Record<MaterialState, string> = {
    have: "已备齐",
    expiring: "即将到期",
    expired: "已过期",
    missing: "缺失",
    manual: "人工确认",
  }
  const lines = [
    "## 评分点与证明材料索引表",
    "",
    "| 序号 | 评分项 | 分值 | 需提供材料 | 状态 | 材料编号/存放位置 |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows.map((r, i) =>
      `| ${i + 1} | ${cell(r.itemName)} | ${r.score} | ${cell(r.material)} | ${stateLabel[r.state]} | ${
        cell(r.fileRef || r.matchedCertName || "") || "　"
      } |`,
    ),
  ]
  return lines.join("\n")
}
