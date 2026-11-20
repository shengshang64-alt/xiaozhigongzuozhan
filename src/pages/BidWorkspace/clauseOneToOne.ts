/**
 * 条款↔响应一对一检查（P0-1 收口，纯本地零 AI）。
 *
 * 任务书要求「一条条款对一段响应」，而现有检查只覆盖了正向：
 *   · `checkDeviationAlignment`：每条条款是不是都有响应行、有没有重复行；
 *   * `classifyClauseCoverage`：这条条款在正文里有没有落点。
 * 但**反向**没人查：一行响应是否把别的条款的要求也写进去了（合并成一段）、
 * 一行响应是否压根没对上它自己那条条款。合并在评标现场同样是硬伤——
 * 评标专家拿 2.1.1 找响应，看到的却是 2.1.1+2.1.2 混在一起的一段，无法逐条判定。
 *
 * 本模块只做判定，不改数据：
 *   · `checkClauseOneToOne`：逐行给出「对上了 / 偏弱 / 疑似混入了别的条款」；
 *   · `oneToOneSummary`：一句话结论（界面/清单用）。
 *
 * 判据与既有模块同源：文字相似度用 deviationClauseTree.bigramScore（与覆盖自检同一把尺子），
 * 不另写一套相似度，避免同一份正文在两处得到相反结论。
 *
 * 刻意不做的事：
 *   · 不改响应正文、不自动拆分（拆错比不拆更糟，交人工判断）；
 *   · 不把「疑似混入」当阻断（条款之间本来就常有引用关系，例如 2.2 安全条款会提到 2.1 的功能）；
 *   · 不对没有任何条款的响应行报错（那是「敷衍响应」问题，由覆盖自检负责）。
 */
import { bigramScore } from "./deviationClauseTree"
import type { DeviationRow, RequirementClause } from "./bidTypes"

/** 本行与自己条款的最低相关度：低于此值说明响应内容跟该条款关系很弱 */
export const ONE_TO_ONE_OWN_MIN = 0.18
/** 混入判定：别的条款相关度比本条款高出这么多，才算「疑似混入了别的条款」 */
export const ONE_TO_ONE_FOREIGN_MARGIN = 0.12

export type OneToOneState = "aligned" | "weak" | "foreign"

export type OneToOneRow = {
  /** 偏离表行 key（clause_id） */
  clauseId: string
  /** 招标原编号 */
  no: string
  /** 条款原文（压缩空白，供界面展示） */
  clauseText: string
  state: OneToOneState
  /** 响应内容与**本条款**的相关度 */
  ownScore: number
  /** 疑似更贴近的另一条条款编号（state=foreign 时有值） */
  foreignNo: string
  /** 与那条条款的相关度 */
  foreignScore: number
}

export type OneToOneResult = {
  rows: OneToOneRow[]
  /** 对上的行数 */
  aligned: number
  /** 偏弱的行数（说了点东西，但和被响应的条款关系弱） */
  weak: number
  /** 疑似混入别的条款的行数 */
  foreign: number
  /** 没有响应内容、无法判断的行数（不计入前三个数） */
  blank: number
}

/** 响应内容：优先 response_text，回退 response_summary（与 deviationResponseText 同口径的简化版） */
function responseOf(row: DeviationRow): string {
  const a = String(row.response_text ?? "").trim()
  if (a) return a
  return String(row.response_summary ?? "").trim()
}

function squash(s: string): string {
  return String(s ?? "").replace(/\s+/g, " ").trim()
}

/**
 * 逐行判定偏离表是否「一条条款一段响应」。
 *
 * @param rows    偏离表行
 * @param clauses 本次抽出的编号条款（用于找「疑似更贴近的那条」）
 */
export function checkClauseOneToOne(
  rows: readonly DeviationRow[] | null | undefined,
  clauses: readonly RequirementClause[] | null | undefined,
): OneToOneResult {
  const clauseByNo = new Map<string, RequirementClause>()
  for (const c of clauses ?? []) {
    const no = String(c.no ?? "").trim()
    if (no) clauseByNo.set(no, c)
  }

  const out: OneToOneRow[] = []
  let aligned = 0
  let weak = 0
  let foreign = 0
  let blank = 0

  for (const row of rows ?? []) {
    const text = squash(row.clause_text)
    const no = String(row.clause_no ?? "").trim()
    const response = responseOf(row)
    if (!response) {
      blank += 1
      continue
    }
    const own = bigramScore(text, response)
    // 找「响应内容更像哪条别的条款」：只在响应明显偏向别人时才报，避免条款间互相引用被误判
    let foreignNo = ""
    let foreignScore = 0
    for (const candidate of clauseByNo.values()) {
      const cNo = String(candidate.no ?? "").trim()
      if (!cNo || cNo === no) continue
      const s = bigramScore(candidate.text, response)
      if (s > foreignScore) {
        foreignScore = s
        foreignNo = cNo
      }
    }

    const isForeign = foreignNo && foreignScore - own >= ONE_TO_ONE_FOREIGN_MARGIN && foreignScore > ONE_TO_ONE_OWN_MIN
    const state: OneToOneState = isForeign ? "foreign" : own >= ONE_TO_ONE_OWN_MIN ? "aligned" : "weak"
    if (state === "aligned") aligned += 1
    else if (state === "weak") weak += 1
    else foreign += 1

    out.push({
      clauseId: row.clause_id,
      no,
      clauseText: text,
      state,
      ownScore: Math.round(own * 100) / 100,
      foreignNo: state === "foreign" ? foreignNo : "",
      foreignScore: state === "foreign" ? Math.round(foreignScore * 100) / 100 : 0,
    })
  }

  return { rows: out, aligned, weak, foreign, blank }
}

/** 一句话结论（界面/清单直接展示；没有问题时不邀功，如实说查了什么） */
export function oneToOneSummary(r: OneToOneResult): string {
  const judged = r.aligned + r.weak + r.foreign
  if (!judged) {
    return r.blank
      ? `${r.blank} 行还没有响应内容，无法判断是否一对一`
      : "还没有可核对的偏离表响应行"
  }
  if (!r.weak && !r.foreign) {
    return `已核 ${judged} 行：每条响应都对得上自己那条条款${r.blank ? `（另有 ${r.blank} 行无响应内容）` : ""}`
  }
  const bits = [`已核 ${judged} 行`]
  if (r.foreign) bits.push(`${r.foreign} 行疑似把别的条款要求写进了同一条响应`)
  if (r.weak) bits.push(`${r.weak} 行响应与本条款关系偏弱`)
  if (r.blank) bits.push(`${r.blank} 行无响应内容`)
  return `${bits.join("；")}——建议逐条对照招标原文拆分或补写`
}

/** 有问题的行（界面只要列这些，避免长表刷屏） */
export function oneToOneIssues(r: OneToOneResult): OneToOneRow[] {
  return r.rows.filter((x) => x.state !== "aligned")
}
