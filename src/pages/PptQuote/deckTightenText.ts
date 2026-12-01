// 页上文字收紧：短要点、待补充单独成区、讲稿去掉内部字段名（2026-12-01）

import type { Slide } from "./pptQuoteTypes"

/** 不允许出现在讲稿/要点里的内部字段名 */
export const SCHEMA_FIELD_NAMES = [
  "pendingFields",
  "sourceRefs",
  "libraryScene",
  "refPages",
  "activeRefPageId",
  "imageHint",
  "imageAlt",
  "imageSource",
  "fillMode",
  "estimatedContent",
] as const

const SCHEMA_NAME_RE = new RegExp(`\\b(?:${SCHEMA_FIELD_NAMES.join("|")})\\b`, "g")

const PENDING_IN_TEXT_RE = /(?:【\s*)?待补充[:：]?\s*([^】\n；;]{0,40})(?:\s*】)?/g

export function stripSchemaFieldNames(text: string): string {
  return String(text ?? "")
    .replace(SCHEMA_NAME_RE, "")
    .replace(/[（(]\s*[）)]/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

export function extractPendingItems(texts: string[]): string[] {
  const out: string[] = []
  for (const raw of texts) {
    const text = String(raw ?? "")
    PENDING_IN_TEXT_RE.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = PENDING_IN_TEXT_RE.exec(text))) {
      const item = (m[1] || "").trim() || "待补充"
      const label = item.startsWith("待补充") ? item : `待补充：${item}`
      if (!out.includes(label)) out.push(label)
    }
  }
  return out.slice(0, 10)
}

export function isPendingBullet(text: string): boolean {
  return /待补充/.test(String(text ?? ""))
}

/** 页上要点尽量短：去掉待补充混入，裁到约 28 字 */
export function tightenBullet(text: string, maxLen = 28): string {
  let t = stripSchemaFieldNames(text).replace(/^[•\-\d.、]+\s*/, "").trim()
  t = t.replace(PENDING_IN_TEXT_RE, "").replace(/[，,；;。.\s]+$/g, "").trim()
  if (t.length > maxLen) t = `${t.slice(0, maxLen).replace(/[，,；;、]\s*$/, "")}…`
  return t
}

export function tightenBullets(bullets: string[] | undefined, maxItems = 6): string[] {
  return (bullets ?? [])
    .map((b) => tightenBullet(b))
    .filter((b) => b && !isPendingBullet(b))
    .slice(0, maxItems)
}

export function applySlideTextPolicy<T extends Slide>(slide: T): T {
  const fromText = extractPendingItems([
    ...(slide.bullets ?? []),
    slide.notes ?? "",
    slide.title ?? "",
  ])
  const pending = [...new Set([...(slide.pendingFields ?? []).map((x) => String(x).trim()).filter(Boolean), ...fromText])].slice(0, 10)
  const notes = stripSchemaFieldNames(slide.notes ?? "")
  const bullets = tightenBullets(slide.bullets)
  return {
    ...slide,
    bullets: bullets.length ? bullets : slide.bullets?.length ? [tightenBullet(slide.title || "本页要点")] : bullets,
    notes,
    ...(pending.length ? { pendingFields: pending } : { pendingFields: undefined }),
  }
}

export function applyDeckTextPolicy<T extends Slide>(slides: T[]): T[] {
  return slides.map((s) => applySlideTextPolicy(s))
}
