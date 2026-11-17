/**
 * 本地素材库「在用的 01_架构图」匹配（标书正文插入 + PPT 整册配图共用）。
 *
 * 口径：
 *   · 只认未进回收站、分类为 01_架构图 的条目；
 *   · 排除 Pexels / Unsplash / Pixabay 图库来源，也不把系统截图、资质、氛围/外景/病房图当成架构图；
 *   · 按章节或页面标题 / 关键词打分，阈值不够就返回空——不编、不抓网图。
 */
import { extractQueryTokens, type LocalMaterialPick } from "./materialCore"
import type { MaterialItem } from "./materialTypes"

export const ARCHITECTURE_CATEGORY = "01_架构图"

const WEB_GALLERY = new Set(["pexels", "unsplash", "pixabay"])

/** 文件名/标签里出现这些，即使被误分到 01_架构图也不采用 */
const EXCLUDE_NAME_RE = /系统截图|界面截图|产品界面|资质|营业执照|授权书|logo|\blogo\b|病房|外景|氛围|走廊|大厅|门诊大厅|院景/i

export function isActiveArchitectureMaterial(item: MaterialItem | null | undefined): boolean {
  if (!item) return false
  if (item.trashed) return false
  if ((item.category || "") !== ARCHITECTURE_CATEGORY) return false
  if (WEB_GALLERY.has(String(item.source || "").toLowerCase())) return false
  const blob = `${item.name || ""} ${(item.tags || []).join(" ")}`
  if (EXCLUDE_NAME_RE.test(blob)) return false
  return true
}

export function activeArchitectureMaterials(items: MaterialItem[] | null | undefined): MaterialItem[] {
  return (items ?? []).filter(isActiveArchitectureMaterial)
}

/**
 * 按标题 / 关键词匹配在用架构图。
 * 打分与 matchMaterials 同源（name +3 / tag 整词 +2 / 部分命中 +1），阈值 ≥3。
 * 没有任何在用架构图或分数不够 → 空数组（由调用方如实说明「没有匹配」）。
 */
export function matchArchitectureMaterials(
  query: { title?: string; keywords?: string; hint?: string },
  items: MaterialItem[] | null | undefined,
  limit = 5,
): LocalMaterialPick[] {
  const pool = activeArchitectureMaterials(items)
  if (!pool.length) return []
  const tokens = extractQueryTokens(query.hint ?? "", query.title ?? "", query.keywords ?? "")
  if (!tokens.length) return []
  const picks: LocalMaterialPick[] = []
  for (const item of pool) {
    const name = (item.name || "").toLowerCase()
    const tags = (item.tags || []).map((t) => (t || "").toLowerCase())
    let score = 0
    for (const token of tokens) {
      if (name.includes(token)) score += 3
      if (tags.includes(token)) score += 2
      else if (tags.some((t) => t.includes(token) && token.length >= 2)) score += 1
    }
    if (score >= 3) picks.push({ item, score })
  }
  return picks
    .sort((a, b) => b.score - a.score || (b.item.usage || 0) - (a.item.usage || 0))
    .slice(0, Math.max(1, limit))
}

/** 整册配图未命中时的标缺文案（写入 imageAlt / pendingFields，不填网图） */
export const MISSING_LOCAL_ARCHITECTURE = "缺本地架构图"
