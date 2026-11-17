// UX-R3: S12 主观分逐条确认 2026-11-08
//
// 背景：招标文件里的主观分（isSubjective: true，含「得 N-M 分」/优秀·良·一般·差/方案质量·
// 完整性·合理性等评判词，见 bidTypes.classifySubjective）是评标专家**人工打分**的部分——
// AI 能帮你写，但「每一分打算拿几分、拿什么材料支撑」必须人逐条确认，不能 AI 默认就过。
//
// 本模块只做两件事：① 从解析报告提取主观分清单 + 与章节落点关联；② 读写确认状态。
// 纯函数、零 AI、零网络；确认状态落 bid_projects.subjective_confirmations（json 列）。
import { numberScoringItems, type BidProjectRecord, type NumberedScoringItem } from "./bidTypes"

/** 单条主观分的确认记录（键=评分项稳定编号 R1/B1…） */
export type SubjectiveConfirmation = {
  /** 已勾选「已确认应对策略」 */
  confirmed: boolean
  /** 我们怎么拿这条的分（人工填写） */
  strategy: string
  /** 确认时间（ISO）；未确认空串 */
  confirmed_at: string
}

/** 项目记录上的确认表；缺省/损坏一律容错为空表（老项目零行为变化） */
export type SubjectiveConfirmations = Record<string, SubjectiveConfirmation>

export function normalizeSubjectiveConfirmations(raw: unknown): SubjectiveConfirmations {
  if (!raw || typeof raw !== "object") return {}
  const out: SubjectiveConfirmations = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const id = String(k ?? "").trim()
    if (!id || !v || typeof v !== "object") continue
    const r = v as Record<string, unknown>
    out[id] = {
      confirmed: r.confirmed === true,
      strategy: String(r.strategy ?? "").slice(0, 1000),
      confirmed_at: String(r.confirmed_at ?? ""),
    }
  }
  return out
}

/** 一条主观分的展示模型：评分项 + 落点章节 + 当前确认状态 */
export type SubjectiveScoreRow = {
  id: string
  /** 评分项名（NumberedScoringItem.item） */
  item: string
  score: number
  /** 评分标准原文（criteria；空串表示解析未给出细则） */
  criteria: string
  category: "tech" | "biz"
  /** 已落点的章节标题（同名/评分标注命中；未落点为空数组） */
  landedTitles: string[]
  confirmation: SubjectiveConfirmation
}

const EMPTY_CONFIRMATION: SubjectiveConfirmation = { confirmed: false, strategy: "", confirmed_at: "" }

/** 评分项名去掉招标编号前缀（「1-6 培训方案」→「培训方案」） */
function stripScoringItemNo(name: string): string {
  return String(name ?? "")
    .replace(/^[\d.,\-—－、（）()【】\s]+/, "")
    .trim()
}

/** 评分项 → 是否已有章节承接（按 [响应:Rx] 标注与标题包含两种既有口径） */
function landedChapterTitles(item: NumberedScoringItem, chapters: { title?: string; content?: string }[]): string[] {
  const out: string[] = []
  const idTag = `[响应:${item.id}]`
  for (const c of chapters) {
    const title = String(c.title ?? "")
    const content = String(c.content ?? "")
    // ① 内容里带 [响应:Rx] 标注（R292 的方括号口径）
    if (content.includes(idTag)) {
      out.push(title)
      continue
    }
    // ② 章节标题与评分项名有足够长的公共片段（≥4 字，与 outlineChapterScoringAlignment 同量级）
    // R301：必须剥掉评分项名的招标编号前缀。真实数据里评分项名是「1-6 培训方案」，
    // 而章节标题是「培训方案」——旧实现直接 title.includes("1-6 培训方案") 恒为 false，
    // 于是所有主观分都算「未落点」，面板显示不出承接章，策略也因此注入不到正确的章。
    const name = stripScoringItemNo(item.item.replace(/[（(].*?[）)]/g, "").trim())
    if (name.length >= 4 && title.includes(name)) out.push(title)
  }
  return out.slice(0, 3)
}

/**
 * 提取项目里全部主观分项（只列 isSubjective=true；客观分不出现）。
 * 数据源与评分矩阵/交卷体检同源：numberScoringItems(parse_report)。
 */
export function buildSubjectiveScoreRows(rec: Partial<BidProjectRecord> | null): SubjectiveScoreRow[] {
  if (!rec) return []
  const items = numberScoringItems(rec.parse_report ?? null).filter((it) => it.isSubjective)
  const chapters = Array.isArray(rec.bid_chapters) ? rec.bid_chapters : []
  const confirmations = normalizeSubjectiveConfirmations(rec.subjective_confirmations)
  return items.map((it) => ({
    id: it.id,
    item: it.item,
    score: it.score,
    criteria: it.criteria,
    category: it.category,
    landedTitles: landedChapterTitles(it, chapters),
    confirmation: confirmations[it.id] ?? EMPTY_CONFIRMATION,
  }))
}

/** 未确认条数（面板顶部徽标 + 交卷清单用） */
export function countUnconfirmedSubjective(rec: Partial<BidProjectRecord> | null): { total: number; unconfirmed: number } {
  const rows = buildSubjectiveScoreRows(rec)
  return { total: rows.length, unconfirmed: rows.filter((r) => !r.confirmation.confirmed).length }
}

/** 写单条确认（返回新表，不修改入参——交给 updateProject 落库） */
export function withConfirmation(
  raw: unknown,
  id: string,
  patch: Partial<SubjectiveConfirmation>,
): SubjectiveConfirmations {
  const cur = normalizeSubjectiveConfirmations(raw)
  const prev = cur[id] ?? EMPTY_CONFIRMATION
  const next: SubjectiveConfirmation = {
    confirmed: patch.confirmed ?? prev.confirmed,
    strategy: patch.strategy !== undefined ? patch.strategy.slice(0, 1000) : prev.strategy,
    confirmed_at: patch.confirmed_at !== undefined ? patch.confirmed_at : prev.confirmed_at,
  }
  // 勾选确认时补时间戳；取消确认时清空时间戳（避免「未确认但有时间戳」的矛盾态）
  if (patch.confirmed === true && !next.confirmed_at) next.confirmed_at = new Date().toISOString()
  if (patch.confirmed === false) next.confirmed_at = ""
  return { ...cur, [id]: next }
}

/**
 * 主观分「应对策略」→ 正文生成 prompt 块（R301 修复「只写不读」死闭环）。
 *
 * 背景：主观分面板让用户逐条填「我们怎么拿这条的分」，但该 strategy 全仓只出现在
 * 类型定义、withConfirmation、写入 hook 三处——prompt / 正文 / 导出 / 门禁零引用。
 * 用户认真填完的策略对成稿毫无影响，主观分材料自然满足不了招标要求。
 *
 * 本函数把「已确认」的策略转成强约束段落注入生成 prompt：
 *  · 只取 confirmed === true 且 strategy 非空的条目（未确认的不算拍板，不能当约束）；
 *  · 按章过滤（chapterTitle 命中评分项落点章才注入），避免每章都塞全部策略导致跑题；
 *  · 明确要求「把策略落成可核验的实质响应」，并禁止编造策略里没有的数字/证书号。
 *
 * @param rec 项目记录（读 subjective_confirmations）
 * @param chapterTitle 当前生成章的标题；不传则注入全部已确认策略
 * @returns 可直接拼进 prompt 的文本块；无可用策略时返回空串
 */
export function subjectiveStrategyPromptBlock(
  rec: Partial<BidProjectRecord> | null,
  chapterTitle?: string,
): string {
  if (!rec) return ""
  const rows = buildSubjectiveScoreRows(rec)
  const usable = rows.filter((r) => r.confirmation.confirmed && r.confirmation.strategy.trim())
  if (!usable.length) return ""
  const title = String(chapterTitle ?? "").trim()
  /**
   * 章级过滤：只注入「本章确实承接」的主观分策略。
   * 判据与 landedChapterTitles 同源，但要求**更严**——用评分项名去比章节标题，
   * 而不是反向包含（否则「培训方案」会命中「培训方案与知识转移」之外的无关章）。
   * landedTitles 为空（尚未确认大纲 / 未落点）时，这类策略**不注入本章**：
   * 宁可漏注入让人在面板看到「未落点」，也不能把 A 项策略写进 B 章造成串味。
   */
  const scoped = title
    ? usable.filter((r) => r.landedTitles.some((t) => t.trim() === title || t.includes(title)))
    : usable
  // 章级过滤后为空：本章不承接任何已确认的主观分，不注入
  if (!scoped.length) return ""
  const lines = scoped.map(
    (r) => `- 【${r.id}】${r.item}（${r.score} 分）应对策略：${r.confirmation.strategy.trim()}`,
  )
  return [
    "【已确认的主观分应对策略】以下为本项目已人工逐条拍板的得分策略，正文必须按策略落到可核验的实质响应段落：",
    ...lines,
    "写作要求：① 每条策略都要在正文中有对应段落，写清措施、责任与可核验的产出物（报告/清单/记录）；",
    "② 策略里未给出的具体数字、证书编号、人员姓名、合同金额，一律写【待填写】并点名所需材料，不得编造；",
    "③ 不得只写「完全响应」「满足招标要求」这类结论式套话代替实质性方案。",
  ].join("\n")
}
