// ---------------------------------------------------------------------------
// 第3轮 G3：★/▲ 实质性条款逐字响应承诺函（纯本地零 AI）
// 依据《医疗信息化投标全流程规范（整合版）V1.0》：带 ★/▲ 的实质性条款须逐字响应、
// 不得改述、负偏离即无效投标。承诺语走固定模板（零 AI、稳定），生成后作为「商务部分」
// 章节并入投标正文（part=biz 不参与 AI 正文生成、随全套文档导出），落款留空由投标人盖章签字。
// ---------------------------------------------------------------------------
import type { Chapter, OutlineNode } from "../SolutionStudio/solutionTypes"
import { sectionText, STAR_CLAUSE_SECTION, type ParseReport } from "./bidTypes"
import { parseNumberedClauseTree, type NumberedClauseNode } from "./deviationClauseTree"

export const COMMITMENT_CHAPTER_ID = "bid-commitment-letter"
export const COMMITMENT_CHAPTER_TITLE = "实质性条款响应承诺函"

/**
 * 条款起始行：可选多级编号前缀 + 可空白 + ★/☆/▲/△ 实质标记。
 *
 * R302 修复（2026-11-16，实测厦门妇幼 HIS 维保项目）：旧正则
 *   `/^\s*(?:\d+[.、)）]\s*)?[★☆▲△]/`
 * 只认「单级编号 + 数字后紧跟 ★」。真实招标文件里 ★ 条款一律写成
 *   `3.1.1 ★定期巡检与收集：承诺能及时收集…`
 * —— 多级编号（3.1.1）不被 `\d+[.、)）]` 匹配，且编号与 ★ 之间有一个空格，
 * 两条都不满足，于是 `splitStarClauses` 对该项目返回 **0 条**，
 * 承诺函退化为只有头尾套话的空壳（而它恰恰是废标风险最高的那份文件）。
 *
 * 新判据：编号支持 1 / 1.1 / 1.1.1 多级；编号与 ★ 之间允许任意空白。
 */
const CLAUSE_HEAD_RE = /^\s*(?:\d+(?:\s*[.．]\s*\d+)*\s*[.、)）]?)?\s*[★☆▲△]/

/**
 * 「说明性」行：解释 ★ 含义或引用汇总表的行，不是 ★ 条款本身。
 *
 * 实测样本里的干扰行：
 *   「（以 “ ★ ” 标示的内容为不允许负偏离的实质性要求）」
 *   「4 | 不满足磋商文件中带★号的技术商务条款（详见附表 1 ）。」
 *   「附表 1 ：带★号的技术商务条款汇总表」
 * 这些若被当成条款，承诺函会出现「我方承诺完全满足：附表1：带★号…汇总表」这种荒谬条目，
 * 评审专家一眼看出是机器生成，反而扣分。
 */
const STAR_NOTICE_RE =
  /(以\s*["“”'‘’]?\s*[★☆▲△]\s*["“”'‘’]?\s*标示|带\s*[★☆▲△]\s*号|附表\s*\d*\s*[:：]|详见附表)/

/** 尾注行：条款清单末尾的"…另有 N 条未列出"之类提示，非独立条款、不并入 */
const TRAILING_NOTE_RE = /^…\s*另有/

/** 把 star_clauses 分区正文（多条、每条可多行）切分为独立条款；丢弃说明行、前置普通行与尾注 */
export function splitStarClauses(sectionContent: string): string[] {
  const lines = (sectionContent ?? "").split(/\r?\n/)
  const clauses: string[] = []
  let buf: string[] = []
  const flush = () => {
    const t = buf.join("\n").trim()
    if (t) clauses.push(t)
    buf = []
  }
  for (const line of lines) {
    if (!line.trim()) continue
    // R302：说明「★ 是什么意思」的行不是条款，且不能并入上一条（否则承诺函引用里
    // 会夹进「（以★标示的内容为不允许负偏离的实质性要求）」这种解释性文字）
    if (STAR_NOTICE_RE.test(line)) continue
    if (CLAUSE_HEAD_RE.test(line)) {
      flush()
      buf.push(line)
    } else if (buf.length) {
      if (TRAILING_NOTE_RE.test(line.trim())) continue // 尾注行不并入前一条款
      buf.push(line) // 进行中的条款续行
    }
  }
  flush()
  return clauses.filter((c) => !TRAILING_NOTE_RE.test(c) && !STAR_NOTICE_RE.test(c))
}

/** 一条 ★ 条款的结构化信息（供承诺函与「逐条响应情况表」共用） */
export type StarClause = {
  /** 招标原编号（3.1.1）；无编号时为空串 */
  no: string
  /** 条款全文（含编号与续行，逐字） */
  text: string
  /** 是否带 ★/▲ 实质标记 */
  starred: boolean
}

/** 节点自身文本（编号 + 标题 + 正文），不含子孙 */
function nodeOwnText(node: NumberedClauseNode): string {
  const head = node.title ? `${node.no} ${node.title}` : node.no
  const body = (node.body ?? "").trim()
  return body ? `${head}\n${body}` : head
}

/** ★/▲ 实质标记（含全角变体） */
const STAR_MARK_RE = /[★☆▲△]/

/**
 * 条款**自身文本**是否「以 ★ 标注」——★ 必须出现在编号之后的第一句内。
 *
 * 与「文本里任意位置出现 ★」的区别（实测数据决定）：
 *   ✅ `3.1.1 ★定期巡检与收集：承诺能及时收集…`      ← ★ 紧跟编号，真条款
 *   ❌ `4.8 供应商应明确…响应情况。…三、商务条件 （以"★"标示的内容…）`
 *      ← ★ 出现在本条尾部的**下一节说明**里，这是编号树把「★★说明行」并进上一条 body 造成的
 *   ❌ `2 如果没有特别要求的…带"★"号条款逐条响应情况表…`（模板区）
 * 若用「任意位置含 ★」，后两类会被误判成实质性条款，承诺函里就会出现
 * 「我方承诺完全满足：带★号条款逐条响应情况表 项目名称…」这种荒谬引用。
 */
function isStarredClauseText(ownText: string): boolean {
  const t = String(ownText ?? "").replace(/\s+/g, " ").trim()
  if (!t) return false
  // 去掉行首编号，看前 40 字内是否出现 ★（★ 通常紧跟编号或标题首词）
  const afterNo = t.replace(/^\d+(?:\.\d+)*\s*[、.．)）]?\s*/, "")
  const head = afterNo.slice(0, 40)
  return STAR_MARK_RE.test(head) && !STAR_NOTICE_RE.test(head)
}

/** 递归收集「自身以 ★ 标注」的节点，返回节点本身（不把子孙并进来） */
function collectStarredNodes(nodes: NumberedClauseNode[], out: NumberedClauseNode[]): void {
  for (const n of nodes) {
    const own = nodeOwnText(n)
    if (isStarredClauseText(own)) {
      out.push(n)
      // 已收该条，不再下钻（其子条若无 ★ 属于该条的细化，已在 own.body 里）
      continue
    }
    if (n.children.length) collectStarredNodes(n.children, out)
  }
}

/**
 * 从招标**原文**按编号树提取 ★/▲ 实质性条款（R302 主路径）。
 *
 * 为什么必须走原文而不是解析报告的 `star_clauses` 分区：
 * 实测厦门妇幼项目该分区 4312 字里混着「附表1：带★号…汇总表」「3.3 澄清说明」
 * 「6.x 报价要求」「业绩汇总表模板」等大量无关内容，而真正的 ★ 条款只有 3.1.1 一条。
 * 按「★ 起始行 + 后续所有行都是续行」的切分会把整份原文吞成 1 条巨型条款
 * （实测第 1 条就包含了从 3.1.1 到 7.2 的全部正文，近 3000 字）——
 * 承诺函里塞这么一段，评审只会认为投标方没读过招标文件。
 *
 * 编号树的天然边界（下一条同/上级编号就是本条结束）正好解决这个问题：
 * 只取带 ★ 的那个编号节点自身文本，一条一条清晰对应，也便于回填「逐条响应表」。
 *
 * @returns 带 ★ 的条款列表；原文里找不到时返回空数组（调用方回退到分区切分）
 */
export function extractStarClausesFromTender(tenderText: string | null | undefined): StarClause[] {
  const text = String(tenderText ?? "").trim()
  if (!text) return []
  const picked: NumberedClauseNode[] = []
  collectStarredNodes(parseNumberedClauseTree(text), picked)
  /**
   * 同一个编号可能命中多次：招标文件常在「附表1 带★条款汇总表」里再列一遍，
   * 而汇总表里的那份往往因 PDF 版式被截断（实测 3.1.1 在汇总表里只有 35 字，
   * 正文里才是完整的 94 字）。按编号去重、保留**最长**的那份，
   * 否则承诺函会引用一句被截断的条款，反而成了「未逐字响应」的把柄。
   */
  const byNo = new Map<string, string>()
  const order: string[] = []
  for (const n of picked) {
    const body = nodeOwnText(n).replace(/\s+/g, " ").trim()
    if (!body || STAR_NOTICE_RE.test(body)) continue
    const key = n.no || body.slice(0, 60)
    const prev = byNo.get(key)
    if (prev === undefined) order.push(key)
    if (prev === undefined || body.length > prev.length) byNo.set(key, body)
  }
  return order.map((key) => ({ no: key.includes(".") ? key : "", text: byNo.get(key) ?? "", starred: true }))
}

/** 分区切分结果 → StarClause（无编号可用，作原文提取失败时的兜底） */
export function starClausesFromSection(clauses: string[]): StarClause[] {
  return (clauses ?? [])
    .map((c) => {
      const one = String(c ?? "").replace(/\s+/g, " ").trim()
      const m = one.match(/^(\d+(?:\.\d+)*)\s/)
      return { no: m ? m[1] : "", text: one, starred: STAR_MARK_RE.test(one) }
    })
    .filter((c) => c.text)
}

/** 逐字引用条款 + 模板化承诺语，生成承诺函正文（零 AI） */
export function buildCommitmentLetter(clauses: string[]): string {
  const list = clauses.map((c) => (c ?? "").trim()).filter(Boolean)
  const head = ["我方已详细阅读并充分理解本招标文件中带 ★/▲ 标注的实质性条款与要求，现逐条郑重承诺如下：", ""]
  const body = list.map((c, i) => {
    const quote = c.replace(/\s+/g, " ").trim()
    return [
      `${i + 1}. 招标实质性条款（逐字引用）：「${quote}」`,
      "   我方承诺：完全响应并无条件满足上述条款的全部要求，不作负偏离；如有偏离或未按约履约，愿按招标文件规定承担无效投标及由此产生的一切法律责任。",
    ].join("\n")
  })
  const tail = [
    "",
    "我方承诺以上响应真实、有效，投标文件对全部实质性条款的响应均按上述口径执行，并加盖单位公章。",
    "",
    "投标人（盖章）：____________________",
    "法定代表人或授权代表（签字）：____________________",
    "日期：________ 年 ____ 月 ____ 日",
  ]
  return [...head, ...body, ...tail].join("\n")
}

/** 「带★号条款逐条响应情况表」一行 */
export type StarResponseRow = {
  /** 条款号（3.1.1），招标原件里的原编号 */
  no: string
  /** 条款原文（逐字） */
  clause: string
  /** 响应内容（本投标文件的响应口径） */
  response: string
  /** 对应响应文件页码（人工填写；未填为空串） */
  page: string
}

/**
 * 生成「带★号条款逐条响应情况表」（R302）。
 *
 * 为什么需要：本项目招标文件明确列出了这张表的四列表头
 *   条款号 | 磋商文件中带"★"号的条款 | 响应内容 | 对应响应文件页码
 * 并要求「以上★号条款为磋商文件中的所有★号条款…供应商必须逐条如实地书面响应」。
 * 系统此前只生成一段承诺函正文，没有这张表——评标时按表逐条对不上，属于格式性失分。
 *
 * 响应内容口径：
 *  · 有正文落点时引用该章的关键应答句（与偏离表同一套摘录逻辑，取自投标正文）；
 *  · 无落点时写「完全响应」+ 【待填写：响应所在章节/页码】，
 *    **不编造页码**（页码必须人工核对后填，机器无法知道导出版本的最终分页）。
 */
export function buildStarResponseRows(
  clauses: readonly StarClause[],
  opts?: { responseFor?: (c: StarClause) => { text: string; chapter?: string } | null },
): StarResponseRow[] {
  return (clauses ?? []).map((c) => {
    const hit = opts?.responseFor?.(c)
    const text = (hit?.text ?? "").trim()
    return {
      no: c.no || "",
      clause: String(c.text ?? "").replace(/\s+/g, " ").trim(),
      response: text || "完全响应。【待填写：响应所在章节与页码】",
      page: "",
    }
  })
}

/** 逐条响应情况表的章节标题（导出与正文共用同一文案） */
export const STAR_RESPONSE_TABLE_TITLE = "带★号条款逐条响应情况表"

/** 把「逐条响应情况表」渲染成 Markdown 表格（供 docx 导出前的正文拼装） */
export function renderStarResponseTable(rows: readonly StarResponseRow[]): string {
  if (!rows.length) return ""
  const cell = (s: string) => String(s ?? "").replace(/\|/g, "／").replace(/\r?\n/g, " ").trim()
  const lines = [
    `## ${STAR_RESPONSE_TABLE_TITLE}`,
    "项目名称：____________________　项目编号：____________________",
    "",
    "| 条款号 | 磋商文件中带“★”号的条款 | 响应内容 | 对应响应文件页码 |",
    "| --- | --- | --- | --- |",
    ...rows.map((r) => `| ${cell(r.no)} | ${cell(r.clause)} | ${cell(r.response)} | ${cell(r.page) || "　"} |`),
    "",
    "以上★号条款为磋商文件中的所有★号条款，无论是技术指标或文字描述要求，供应商必须逐条如实地书面响应。",
    "",
    "供应商全称（加盖公章）：____________________　日期：________ 年 ____ 月 ____ 日",
  ]
  return lines.join("\n")
}

/** 承诺函章节（biz 归属，随正文导出；gen_status=done 不参与 AI 正文生成） */
export function commitmentChapter(content: string): Chapter {
  return {
    node_id: COMMITMENT_CHAPTER_ID,
    title: COMMITMENT_CHAPTER_TITLE,
    sections: [],
    content,
    gen_status: "done",
    part: "biz",
  }
}

export function commitmentOutlineNode(): OutlineNode {
  return { id: COMMITMENT_CHAPTER_ID, title: COMMITMENT_CHAPTER_TITLE, children: [], part: "biz" }
}

/** 幂等 upsert 章节：存在则替换内容、不存在则追加末尾 */
export function upsertCommitment(chapters: Chapter[], content: string): Chapter[] {
  const ch = commitmentChapter(content)
  const idx = chapters.findIndex((c) => c.node_id === COMMITMENT_CHAPTER_ID)
  if (idx < 0) return [...chapters, ch]
  const next = chapters.slice()
  next[idx] = { ...next[idx], ...ch }
  return next
}

/** 幂等 upsert 大纲顶层节点；返回是否新增（供 toast 文案） */
export function upsertCommitmentOutline(outline: OutlineNode[]): { outline: OutlineNode[]; added: boolean } {
  if (outline.some((n) => n.id === COMMITMENT_CHAPTER_ID)) return { outline, added: false }
  return { outline: [...outline, commitmentOutlineNode()], added: true }
}

/**
 * 2026-10-23（用户要求：所有承诺函都按原文先响应，人工再调整）
 *
 * 收集承诺函要覆盖的条款：
 *   ① ★/▲ 实质性条款（逐字引用，原文不动）；
 *   ② 技术参数里的「方案型 + 含承诺」条款（如「须提供《第三方接口费用承诺函》」这类）。
 * 两条来源都保持原文逐字，不做改写——用户明确要「先按原文响应，我自己再调」。
 */
export function collectCommitmentClauses(report: ParseReport | null, extraClauses: string[] = []): string[] {
  const out: string[] = []
  const key = (t: string) => t.replace(/\s+/g, "").slice(0, 60)
  const seen = new Set<string>()
  const push = (raw: string) => {
    const t = (raw ?? "").trim()
    if (!t) return
    const k = key(t)
    if (seen.has(k)) return
    seen.add(k)
    out.push(t)
  }
  for (const c of splitStarClauses(sectionText(report, STAR_CLAUSE_SECTION.key))) push(c)
  for (const c of extraClauses ?? []) if (/(承诺函|书面承诺|作出承诺|承诺不|承诺提供|承诺其|出具承诺)/.test(c)) push(c)
  return out
}
