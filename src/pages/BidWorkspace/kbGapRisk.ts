/**
 * 知识库未覆盖却没标占位 —— 交卷前提示（P0-3 收口，纯本地零 AI）。
 *
 * 为什么需要这一条：
 * P0-3 已经做到「生成前先检索、未命中在提示词里要求标【待填】、台账随章落库、正文页可见」。
 * 但模型的服从度不是 100%：台账明明写着「知识库未覆盖」，正文却仍可能写成 800 字流畅论述——
 * 看上去像有依据，实际是通用套话。用户只看正文页那一行折叠卡片时容易漏掉。
 *
 * 本模块只回答一件事：**哪些章的「知识库未覆盖」结论，在正文里找不到任何占位标记**。
 * 一章台账都没有时，结论必须是「未记录台账、无法判断」——不能把「没检查」说成「没问题」。
 * 它只产出一条「交卷前请人工确认」的提示（nice 级，不阻断导出、不进废标闸门），因为：
 *   · 缺依据不等于写错——正文可能是人工补写的有依据内容；
 *   · 【待填】是建议标记，不是强制格式；不能因为没有它就判不合格。
 *
 * 刻意不做的事：
 *   · 不进 GATE_FATAL_RULES（那是废标级闸门，加进来会把合法人工补写判成阻断）；
 *   · 不改占位台账的通用正则（那里认的是「待填写/待补充」这类真占位，商务格式件的
 *     【待填：单位全称】是设计要求的合法空位，混进去会让闸门永远过不去）；
 *   · 不自动改正文、不自动插【待填】（会污染人工写好的段落）。
 */
import type { Chapter } from "@/pages/SolutionStudio/solutionTypes"

/** 视为「已标占位/已声明缺依据」的标记（与生成侧建议用词一致，容忍常见变体） */
const PLACEHOLDER_MARK_RES: RegExp[] = [
  /【待填[^】]{0,24}】/,
  /【\s*待补充[^】]{0,24}】/,
  /需人工补写/,
  /待人工补写/,
  /需人工确认/,
  /待人工确认/,
]

/** 正文长度门槛：短段落不算「用套话写长」（一句话说明本身可以没有依据） */
export const KB_GAP_MIN_CHARS = 260

export type KbGapRiskChapter = {
  nodeId: string
  title: string
  /** 知识库覆盖状态（取章节落库的台账） */
  status: "none" | "empty-library" | "error"
  charCount: number
}

export type KbGapRisk = {
  /** 命中风险的章（台账显示未覆盖，正文却写长且没有任何占位标记） */
  chapters: KbGapRiskChapter[]
  /** 台账显示未覆盖、但正文已标占位或确实是短段落的章数（视为已按规则处理） */
  handledCount: number
  /** 真正被判断过的章数（有台账且状态为未覆盖/空库/失败） */
  evaluatedCount: number
  /** 一句话结论（界面/清单直接展示） */
  summary: string
}

function hasPlaceholderMark(text: string): boolean {
  return PLACEHOLDER_MARK_RES.some((re) => re.test(text))
}

/**
 * 扫各章，找出「知识库未覆盖却写长、且没有任何占位标记」的章。
 *
 * 只认台账状态 none / empty-library / error（skipped 表示这次没检索，不能据此判断）。
 * 商务骨架章不参与（那类章本来就是【待填】框架，由线下填写）。
 */
export function scanKbGapRisks(chapters: readonly Chapter[] | null | undefined): KbGapRisk {
  const list = (chapters ?? []).filter((c) => c && c.part !== "biz")
  const risky: KbGapRiskChapter[] = []
  let handled = 0
  for (const ch of list) {
    const g = ch.kb_grounding
    if (!g) continue
    if (g.status !== "none" && g.status !== "empty-library" && g.status !== "error") continue
    const content = String(ch.content ?? "")
    const len = content.trim().length
    if (!len) continue
    if (len < KB_GAP_MIN_CHARS || hasPlaceholderMark(content)) {
      handled += 1
      continue
    }
    risky.push({
      nodeId: ch.node_id,
      title: (ch.title ?? "").trim() || "（未命名章）",
      status: g.status,
      charCount: len,
    })
  }
  return {
    chapters: risky,
    handledCount: handled,
    evaluatedCount: risky.length + handled,
    summary: summarize(risky, handled),
  }
}

function summarize(risky: KbGapRiskChapter[], handled: number): string {
  if (!risky.length) {
    // 一章都没有台账时不能说「没有问题」——那是没检查，不是检查过了。
    if (!handled) return "各章还没有记录知识库台账（可能是接入前生成），无法判断是否用套话写长"
    return `知识库未覆盖的 ${handled} 章都已在正文里标了占位或篇幅很短`
  }
  const names = risky.slice(0, 2).map((c) => c.title)
  return (
    `${risky.length} 章的生成台账显示知识库未覆盖，正文里却没有【待填】或「需人工补写」标记` +
    `（${names.join("、")}${risky.length > 2 ? " 等" : ""}）——请人工确认这些段落有真实依据`
  )
}
