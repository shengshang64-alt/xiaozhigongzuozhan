/**
 * 招标条款对齐（P0-1，纯本地零 AI）。
 *
 * 目标：解析、生成、检查三处**共用同一套编号条款口径**。
 *
 *  · 解析：只从招标原文「采购内容及要求 → 技术和服务要求」按原有编号树抽取
 *    （2 / 2.1 / 2.1.1），上级标题带在条款上，保留原文，不按分号/句号拆碎
 *    —— 复用 deviationClauseTree 的定位与成树逻辑，不另起一套解析器。
 *  · 生成：给模型的条款台账带原编号，一条条款一段响应；招标没要求的模块/指标/
 *    服务/人员/工期一句都不写。
 *  · 检查：生成后做两件事——条款是否都有响应（复用 clauseCoverageAudit），
 *    以及正文里是否出现招标原文与条款都没有的能力词/数值承诺（本文件的越界检测）。
 *
 * 不做的事：不调用模型、不改库、不自动删除正文。越界只出「证据 + 可删除句」，
 * 删不删由人决定；抽不到就如实标「未抽到、需人工确认」，不编造条款。
 */
import {
  extractNumberedClauseTree,
  locateTechRequirementSection,
  parseNumberedClauseTree,
  type NumberedClauseNode,
} from "./deviationClauseTree"
import { extractRequirementClauses, type RequirementClause } from "./bidTypes"

export type AlignedClauseSet = {
  clauses: RequirementClause[]
  /** 编号树（供解析页按层级展示；空数组=没抽到） */
  tree: NumberedClauseNode[]
  /** 命中的技术章节标题 */
  heading: string
  /** 定位说明（界面直接展示，用户能看出「这条从哪来的」） */
  label: string
  /** 是否抽到了可用的编号条款 */
  ok: boolean
  /** 抽不到时的一句话（含「未抽到、需人工确认」字样，界面照此展示） */
  notice: string
}

export const CLAUSE_TREE_MISSING_NOTICE =
  "未抽到、需人工确认：招标原文里没有定位到「采购内容及要求 → 技术和服务要求」下的编号条款。请到第 1 步核对招标原文，或确认技术章节标题是否与常见写法一致；不要用手工猜测的条款替代。"

/**
 * 解析出一套「编号条款 + 编号树」。
 *
 * 与偏离表/覆盖自检同源（deviationClauseTree），所以偏离表条数、覆盖自检条数、
 * 生成提示词里的条款条数永远是同一批条款——不会出现「偏离表 36 条、正文只认 24 条」。
 */
export function resolveAlignedClauseSet(
  tenderText: string | null | undefined,
  opts?: { limit?: number; customHint?: string },
): AlignedClauseSet {
  const section = locateTechRequirementSection(tenderText, opts?.customHint)
  const body = (section.body ?? "").trim()
  if (!body) {
    return {
      clauses: [],
      tree: [],
      heading: section.heading,
      label: section.label,
      ok: false,
      notice: section.how === "none" ? CLAUSE_TREE_MISSING_NOTICE : `${section.label}；${CLAUSE_TREE_MISSING_NOTICE}`,
    }
  }
  const tree = parseNumberedClauseTree(body)
  const clauses = extractNumberedClauseTree(body, {
    granularity: "l3",
    limit: Math.max(1, opts?.limit ?? 200),
    sourceLabel: section.heading || section.label,
  })
  if (!clauses.length) {
    return {
      clauses: [],
      tree,
      heading: section.heading,
      label: section.label,
      ok: false,
      notice: `${section.label}；章节已定位，但正文里没有可识别的编号条款（2 / 2.1 / 2.1.1）。未抽到、需人工确认。`,
    }
  }
  return {
    clauses,
    tree,
    heading: section.heading,
    label: section.label,
    ok: true,
    notice: "",
  }
}

/** 条款编号展示：无编号时用「第N条」占位，避免界面出现空括号 */
export function clauseNoLabel(clause: Pick<RequirementClause, "no" | "id">, index?: number): string {
  const no = (clause.no ?? "").trim()
  if (no) return no
  if (typeof index === "number") return `第 ${index + 1} 条`
  return `第 ${clause.id} 条`
}

/**
 * 生成用的条款来源：**优先编号树**，抽不到才退回解析报告分区。
 *
 * 为什么优先编号树：解析报告分区的条款是被分号/句号拆碎后的句子，和招标编号对不上，
 * 模型据此写出的响应自然也对不上号。编号树（deviationClauseTree）保留原编号与整条原文，
 * 是偏离表、覆盖自检已经在用的同一套口径。
 *
 * 为什么保留回退：部分存量项目的技术章节标题写法特殊、定位不到；此时退回解析报告分区
 * 至少还能给模型一批条款，不会因为抽不到就让生成完全失去约束。回退不改变既有行为。
 */
export function resolveGenerationClauses(
  tenderText: string | null | undefined,
  report: Parameters<typeof extractRequirementClauses>[0],
  opts?: { limit?: number },
): { clauses: RequirementClause[]; fromNumberedTree: boolean; notice: string } {
  const aligned = resolveAlignedClauseSet(tenderText, { limit: opts?.limit ?? 60 })
  if (aligned.ok) {
    return { clauses: aligned.clauses, fromNumberedTree: true, notice: "" }
  }
  const fallback = extractRequirementClauses(report, { limit: opts?.limit ?? 60, granularity: "l3" })
  return { clauses: fallback, fromNumberedTree: false, notice: aligned.notice }
}

/**
 * 生成提示词用的「条款台账」块（章/节共用）。
 *
 * 为什么要带编号：模型只看到一段段没有编号的句子时，会按自己的理解重新分组，
 * 写成「通用方案作文」，评标专家拿条款号一条条对，对不上。带 [2.1.1] 之后，
 * 响应段落可以自然写成「2.1.1 应…：我公司…」，条目对齐从源头成立。
 *
 * 为什么规则要写死「一条条款一段响应」和「不扩大范围」：实测模型会把条款里的
 * 一个功能点展开成一整章，并顺手加入招标没要求的模块/指标。这里只做提示词约束，
 * 生成后的确定性检查在 detectScopeOverreach。
 */
export function buildClauseLedgerBlock(
  clauses: readonly RequirementClause[],
  opts?: { scope?: "chapter" | "section" },
): string {
  const list = (clauses ?? []).filter((c) => String(c.text ?? "").trim())
  if (!list.length) return ""
  const scope = opts?.scope ?? "chapter"
  const where = scope === "section" ? "本小节" : "本章"
  return [
    `【${where}须逐条响应的招标条款台账（编号取自招标原文，不得改写编号）】`,
    ...list.map((c, i) => `${clauseNoLabel(c, i)}｜${String(c.text ?? "").trim()}`),
    "",
    "逐条响应的硬要求：",
    `1. 一条条款对应一段响应：先引述该条招标要求（保留原编号），再写${where}的响应内容，评标专家能按编号逐条对上；`,
    "2. 响应只允许来自：招标原文的响应式改写、招标明确要求的技术/服务内容、已检索到的知识库素材；",
    "3. 禁止扩大范围：招标未要求的模块、功能、指标、服务承诺、人员配置、工期一律不写；知识库或方案底稿里即使有更多能力，也只能用于响应上面已列出的条款；",
    `4. 某条条款缺少可引用依据时，写【待填】或「需人工补写」，不得用通用套话写满；`,
    "5. 不得把招标原文的一个功能点自行扩写成一整章，也不得新增招标未列出的建设内容。",
  ].join("\n")
}

/** 把条款原文压成一行（越界检测与提示用） */
function squash(s: string): string {
  return String(s ?? "").replace(/\s+/g, "")
}

// ---------------------------------------------------------------------------
// 越界检测（确定性规则，零 AI）
// ---------------------------------------------------------------------------

export type OverreachKind = "capability" | "commitment"

export type OverreachFlag = {
  id: string
  chapterId: string
  chapterTitle: string
  kind: OverreachKind
  /** 命中的能力词或数值承诺 */
  term: string
  /** 命中所在的整句（可原样从正文删除） */
  sentence: string
  /** 一句人话理由（界面直接展示） */
  reason: string
}

/**
 * 能力词表：只收「招标没要求就不该主动承诺」的模块/能力名。
 *
 * 刻意不收「微服务/容器/云原生」这类架构实现风格——它们是实现选择，不等于扩大范围；
 * 也不收「集成平台/HIS/EMR」这类行业通用系统名（招标几乎必然提到，且大量是别名）。
 * 每个词给别名组：任一同义词出现在招标原文里，就不判越界（避免同义写法误报）。
 */
const CAPABILITY_TERMS: { label: string; aliases: string[] }[] = [
  { label: "区块链", aliases: ["区块链", "分布式账本"] },
  { label: "数字孪生", aliases: ["数字孪生"] },
  { label: "元宇宙", aliases: ["元宇宙"] },
  { label: "大模型", aliases: ["大模型", "大语言模型", "LLM"] },
  { label: "生成式人工智能", aliases: ["生成式人工智能", "生成式AI", "AIGC"] },
  { label: "AI辅助诊断", aliases: ["AI辅助诊断", "人工智能辅助诊断", "智能辅助诊断"] },
  { label: "智能导诊", aliases: ["智能导诊", "智能分诊"] },
  { label: "智能随访", aliases: ["智能随访", "自动随访"] },
  { label: "互联网医院", aliases: ["互联网医院", "互联网诊疗"] },
  { label: "云影像", aliases: ["云影像", "云胶片"] },
  { label: "电子签名", aliases: ["电子签名", "电子签章"] },
  { label: "单病种上报", aliases: ["单病种上报", "单病种质量管理"] },
  { label: "DRG", aliases: ["DRG", "按疾病诊断相关分组"] },
  { label: "DIP", aliases: ["DIP", "按病种分值付费"] },
  { label: "临床路径", aliases: ["临床路径"] },
  { label: "处方前置审核", aliases: ["处方前置审核", "前置审方"] },
  { label: "合理用药", aliases: ["合理用药"] },
  { label: "移动护理", aliases: ["移动护理", "移动护士站"] },
  { label: "移动查房", aliases: ["移动查房", "移动医生站"] },
  { label: "物联网", aliases: ["物联网", "IoT"] },
  { label: "5G", aliases: ["5G", "第五代移动通信"] },
  { label: "边缘计算", aliases: ["边缘计算"] },
  { label: "数据中台", aliases: ["数据中台"] },
  { label: "业务中台", aliases: ["业务中台"] },
  { label: "数据湖", aliases: ["数据湖"] },
  { label: "主数据管理", aliases: ["主数据管理", "主数据"] },
  { label: "患者主索引", aliases: ["患者主索引", "主索引"] },
  { label: "远程会诊", aliases: ["远程会诊"] },
  { label: "远程影像", aliases: ["远程影像", "远程阅片"] },
  { label: "远程心电", aliases: ["远程心电"] },
  { label: "智慧病房", aliases: ["智慧病房"] },
  { label: "智慧门诊", aliases: ["智慧门诊"] },
  { label: "智慧服务", aliases: ["智慧服务"] },
  { label: "智慧管理", aliases: ["智慧管理"] },
  { label: "慢病管理", aliases: ["慢病管理", "慢性病管理"] },
  { label: "健康管理", aliases: ["健康管理"] },
  { label: "体检系统", aliases: ["体检系统", "健康体检"] },
  { label: "信创", aliases: ["信创", "信息技术应用创新"] },
  { label: "国产化替代", aliases: ["国产化替代", "国产化改造"] },
  { label: "商用密码", aliases: ["商用密码", "国密"] },
]

/** 数值承诺：前面必须出现承诺类动词，才当作「承诺」而不是描述性数字 */
const COMMITMENT_RE =
  /(?:不低于|不少于|不高于|不超过|达到|保证|承诺|确保|≥|>=|≤)\s*([0-9]+(?:\.[0-9]+)?)\s*(%|％|小时|分钟|秒|个工作日|工作日|天|年|个月|人|并发用户|并发|万|次)/g

/** 单章最多报几处、全册最多报几处（避免一册报出上百条噪声） */
export const OVERREACH_PER_CHAPTER_CAP = 6
export const OVERREACH_TOTAL_CAP = 30

/** 句子切分：中文句末 + 换行；保留标点便于原样删除 */
function splitSentences(text: string): string[] {
  return String(text ?? "")
    .split(/(?<=[。！？；\n])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6)
}

function flagId(chapterId: string, kind: OverreachKind, term: string, sentence: string): string {
  let h = 5381
  const key = `${chapterId}|${kind}|${term}|${sentence}`
  for (let i = 0; i < key.length; i += 1) h = ((h << 5) + h + key.charCodeAt(i)) | 0
  return `o${(h >>> 0).toString(36)}`
}

/**
 * 越界检测：正文里出现「招标原文与已抽条款都没提」的能力词/数值承诺。
 *
 * 判定口径（宁可少报，不冤枉正常表述）：
 *  · 证据池 = 招标全文 + 已抽条款原文（两者的并集）；命中任一即不报；
 *  · 能力词按别名组比对；同义词出现在招标里就不报；
 *  · 数值承诺只在「不低于/承诺/确保…」这类承诺句里取，且数值+单位在证据池里找不到才报；
 *  · 每章、全册都有上限；同一句只报一次（取最靠前的命中）。
 *
 * 为什么这是「疑似」而不是「确定」：招标可能用别的措辞表达同一件事。所以界面
 * 一律以「建议核对」呈现，删除由人确认，不自动改正文。
 */
export function detectScopeOverreach(input: {
  tenderText?: string | null
  clauses?: readonly RequirementClause[]
  chapters: readonly { node_id?: string; title?: string; content?: string }[]
}): OverreachFlag[] {
  const chapters = input.chapters ?? []
  const evidence = squash(
    [input.tenderText ?? "", ...(input.clauses ?? []).map((c) => c.text ?? "")].join("\n"),
  )
  const out: OverreachFlag[] = []
  for (const ch of chapters) {
    const content = String(ch.content ?? "").trim()
    if (!content) continue
    const chapterId = String(ch.node_id ?? ch.title ?? "")
    const chapterTitle = String(ch.title ?? "")
    let perChapter = 0
    for (const sentence of splitSentences(content)) {
      if (perChapter >= OVERREACH_PER_CHAPTER_CAP || out.length >= OVERREACH_TOTAL_CAP) break
      const flat = squash(sentence)
      // ① 能力词
      let hit: { kind: OverreachKind; label: string; reason: string } | null = null
      for (const term of CAPABILITY_TERMS) {
        if (!flat.includes(term.label)) continue
        const inTender = term.aliases.some((a) => evidence.includes(squash(a)))
        if (inTender) continue
        hit = {
          kind: "capability",
          label: term.label,
          reason: `招标原文与已抽条款都没有出现「${term.label}」或它的同义写法，这句像在承诺招标未要求的能力，建议核对后删除或改写。`,
        }
        break
      }
      if (!hit) {
        // ② 数值承诺
        COMMITMENT_RE.lastIndex = 0
        let m: RegExpExecArray | null
        while ((m = COMMITMENT_RE.exec(sentence)) !== null) {
          const token = `${m[1]}${m[2]}`
          const tokenFlat = squash(token)
          // 招标里出现过同一个「数值+单位」才算有依据；只出现数值不算
          if (evidence.includes(tokenFlat)) continue
          hit = {
            kind: "commitment",
            label: token,
            reason: `招标原文与已抽条款都没有出现「${token}」这一数值承诺，疑似自行加码；请改回招标原文口径，或改为【待填】。`,
          }
          break
        }
      }
      if (!hit) continue
      perChapter += 1
      out.push({
        id: flagId(chapterId, hit.kind, hit.label, sentence),
        chapterId,
        chapterTitle,
        kind: hit.kind,
        term: hit.label,
        sentence,
        reason: hit.reason,
      })
      if (out.length >= OVERREACH_TOTAL_CAP) break
    }
    if (out.length >= OVERREACH_TOTAL_CAP) break
  }
  // 同一句只留一条（能力词优先于数值），避免界面上一句报两遍
  const seen = new Set<string>()
  return out.filter((f) => {
    const key = `${f.chapterId}|${f.sentence}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** 越界提示的一句话（界面/报告共用） */
export function overreachSummary(flags: readonly OverreachFlag[]): string {
  const list = flags ?? []
  if (!list.length) return "未检出疑似越界表述"
  const cap = list.filter((f) => f.kind === "capability").length
  const num = list.length - cap
  const bits: string[] = []
  if (cap) bits.push(`招标未要求的能力表述 ${cap} 处`)
  if (num) bits.push(`无出处的数值承诺 ${num} 处`)
  return `疑似越界 ${list.length} 处（${bits.join("、")}），建议逐条核对后删除或改写`
}

/**
 * 从正文删掉指定的一句（越界处理按钮用）。
 *
 * 只删完全一致的那一句，且只删第一次出现；不做模糊替换，避免误删同主题的另一句。
 * 句末换行一并收掉，避免留下空行。
 */
export function removeOverreachSentence(content: string, sentence: string): string {
  const target = String(sentence ?? "").trim()
  if (!target) return content
  const raw = String(content ?? "")
  const idx = raw.indexOf(target)
  if (idx < 0) return raw
  const before = raw.slice(0, idx)
  const after = raw.slice(idx + target.length).replace(/^[ \t]*\n?/, "")
  const merged = `${before}${after}`
  return merged.replace(/\n{3,}/g, "\n\n").trimEnd()
}

/** 条款覆盖与越界的合并口径（界面顶部一句话） */
export function clauseAuditHeadline(input: {
  total: number
  missing: number
  weak: number
  overreach: number
}): string {
  if (!input.total) return "未抽到编号条款，无法做条款对齐检查"
  const bits = [`条款 ${input.total} 条`, `已响应 ${input.total - input.missing - input.weak} 条`]
  if (input.weak) bits.push(`待确认 ${input.weak} 条`)
  if (input.missing) bits.push(`未响应 ${input.missing} 条（需人工补写或【待填】）`)
  if (input.overreach) bits.push(`疑似越界 ${input.overreach} 处`)
  return bits.join(" · ")
}
