/**
 * 把当前标书章对到关联方案的对应章，只返回这一章的底稿。
 * 对不上或对应章没有正文 → 如实空，不拿其它章凑、不编文字。
 */
export type DraftChapter = {
  id?: string
  title: string
  content?: string | null
}

export type ChapterDraftMatch = {
  title: string
  content: string
  score: number
  /** 匹配理由（供对话框展示） */
  reason: string
}

/** 去掉「第X章 / 1. / （一）」等序号后再比标题 */
export function normalizeChapterTitle(title: string): string {
  return (title ?? "")
    .replace(/^\s*第\s*[0-9零〇一二三四五六七八九十百]+\s*[章节篇部分]\s*/u, "")
    .replace(/^\s*[（(]?[0-9零〇一二三四五六七八九十]+[)）]\s*/u, "")
    .replace(/^\s*\d+(\.\d+)*\s*[\.、．]?\s*/u, "")
    .replace(/\s+/g, "")
    .trim()
}

function tokenSet(title: string): Set<string> {
  const n = normalizeChapterTitle(title)
  const tokens = new Set<string>()
  for (const w of n.split(/[\s/、，,；;]+/).filter((s) => s.length >= 2)) tokens.add(w)
  // CJK 二元组，便于「总体技术架构」对上「总体架构」
  const chars = [...n]
  for (let i = 0; i < chars.length - 1; i++) tokens.add(chars[i] + chars[i + 1])
  return tokens
}

export function scoreChapterTitle(a: string, b: string): { score: number; reason: string } {
  const na = normalizeChapterTitle(a)
  const nb = normalizeChapterTitle(b)
  if (!na || !nb) return { score: 0, reason: "标题为空" }
  if (na === nb) return { score: 100, reason: "标题一致" }
  if (na.includes(nb) || nb.includes(na)) {
    const ratio = Math.min(na.length, nb.length) / Math.max(na.length, nb.length)
    if (ratio >= 0.5) return { score: 80 + Math.round(ratio * 10), reason: "标题互相包含" }
  }
  const ta = tokenSet(a)
  const tb = tokenSet(b)
  let hit = 0
  for (const t of ta) if (tb.has(t)) hit += 1
  const denom = Math.max(ta.size, tb.size, 1)
  const overlap = hit / denom
  return { score: Math.round(overlap * 70), reason: overlap >= 0.45 ? "标题关键词重合" : "标题不够接近" }
}

/** 阈值：低于此分视为没有对应章，宁缺毋滥 */
export const CHAPTER_MATCH_THRESHOLD = 70

export function findCorrespondingSolutionChapter(
  bidTitle: string,
  solutionChapters: DraftChapter[] | null | undefined,
): ChapterDraftMatch | null {
  const title = (bidTitle ?? "").trim()
  if (!title) return null
  let best: ChapterDraftMatch | null = null
  for (const ch of solutionChapters ?? []) {
    const { score, reason } = scoreChapterTitle(title, ch.title ?? "")
    if (score < CHAPTER_MATCH_THRESHOLD) continue
    if (!best || score > best.score) {
      best = { title: ch.title ?? "", content: (ch.content ?? "").trim(), score, reason }
    }
  }
  return best
}

export type LinkedSolutionRef = { id: string; name: string }

/**
 * 从关联商机的 ref 读取关联方案。商机未关联方案、或 ref 指向标书项目时返回 null。
 * 不在这里编一个「可能相关」的方案。
 */
export function linkedSolutionFromOpportunity(opp: {
  ref_type?: string
  ref_id?: string
  ref_name?: string
} | null | undefined): LinkedSolutionRef | null {
  if (!opp) return null
  if ((opp.ref_type ?? "") !== "solution") return null
  const id = (opp.ref_id ?? "").trim()
  if (!id) return null
  return { id, name: (opp.ref_name ?? "").trim() || "已关联方案" }
}
