/**
 * 组卷硬要求抽取：装订方式、正副本/份数、是否暗标。
 *
 * 只从本项目已有解析报告派生（结构化字段优先，其次摊平文本），零 AI、禁止编造。
 * 抽到的给出出处（解析报告分区 / 字段标签）；抽不到就空着，由人在组卷页核对补填。
 * 不改交卷自查 / 形式清单的闸门口径——那些模块继续按原规则工作。
 */
import {
  parseSectionFields,
  parseSectionTitle,
  type ParseReport,
  type ParseSection,
} from "./bidTypes"

export type AssemblyReqKey = "binding" | "copies" | "sealed"

export type SealedValue = "yes" | "no"

export type ExtractedAssemblyItem = {
  key: AssemblyReqKey
  label: string
  /** 展示用抽取结果；未抽到为 null */
  value: string | null
  /** 规范化：份数原句保持 value；暗标为 yes/no；装订为方式短语 */
  normalized: string | null
  /** 出处，如「解析报告 · 响应文件要求 · 装订份数」；未抽到时说明扫描范围 */
  sourceLabel: string
  /** 支撑摘录（原文片段）；未抽到为空串 */
  excerpt: string
  found: boolean
}

export type AssemblyHardRequirements = {
  items: ExtractedAssemblyItem[]
  foundCount: number
  missingCount: number
}

export type AssemblyReqOverrides = Partial<Record<AssemblyReqKey, string>>

export const ASSEMBLY_REQ_LABEL: Record<AssemblyReqKey, string> = {
  binding: "装订方式",
  copies: "正副本 / 份数",
  sealed: "是否暗标",
}

export const NOT_EXTRACTED = "未抽到、需人工确认"

const STORAGE_PREFIX = "bid_assembly_req_"

type SourceHit = { sourceLabel: string; text: string }

const BINDING_RE =
  /(不得采用活页|不得使用活页|不得用活页|无线胶装|锁线胶装|热熔胶装|胶装成册|骑马钉|锁线装订|活页夹装订|活页装订|穿线装订|铁丝装订|订书钉装订|胶圈装订|螺旋装订|左侧装订|右侧装订|胶装|精装|简装)/

const ORIGINAL_COPIES_RE = /正本\s*([一二三四五六七八九十两零〇百]+|\d+)\s*份/
const COPY_COPIES_RE = /副本\s*([一二三四五六七八九十两零〇百]+|\d+)\s*份/
const YISHI_COPIES_RE = /一式\s*([一二三四五六七八九十两零〇百]+|\d+)\s*份/
const YIZHENG_RE = /一正\s*([一二三四五六七八九十两零〇百]+|\d+)\s*副/

/** 明确「本项目是暗标」的表述；单独出现「密封」不算暗标 */
const SEALED_YES_RE = /(?:本项目|本次(?:采购|招标|投标)?|本采购)?(?:采用|实行|按照|按|为)?暗标(?:评审|投标|形式|要求|编制)?/

/** 明确不是暗标 */
const SEALED_NO_RE = /非暗标|不是暗标|不采用暗标|不属于暗标|明标(?:评审|投标|形式)?/

const MISSING_TEXT = /没有提及|未提及|暂无|^[-—\s]*$/

function isMissingValue(s: string): boolean {
  return !s.trim() || MISSING_TEXT.test(s.trim())
}

function sentenceAround(text: string, index: number, len: number): string {
  const start = Math.max(0, text.lastIndexOf("。", index) + 1)
  let end = text.indexOf("。", index + len)
  if (end < 0) end = text.length
  const raw = text.slice(start, end).replace(/\s+/g, " ").trim()
  return raw.slice(0, 80)
}

export function parseCnOrArabicCount(raw: string): number | null {
  const s = (raw ?? "").trim()
  if (!s) return null
  if (/^\d+$/.test(s)) {
    const n = Number(s)
    return Number.isFinite(n) && n > 0 && n < 1000 ? n : null
  }
  const map: Record<string, number> = {
    零: 0,
    〇: 0,
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
  }
  if (s === "十") return 10
  if (s.startsWith("十") && s.length === 2 && map[s[1]] != null) return 10 + map[s[1]]
  if (s.endsWith("十") && s.length === 2 && map[s[0]] != null) return map[s[0]] * 10
  if (s.length === 3 && s[1] === "十" && map[s[0]] != null && map[s[2]] != null) {
    return map[s[0]] * 10 + map[s[2]]
  }
  if (s.length === 1 && map[s] != null && map[s] > 0) return map[s]
  return null
}

/** 从解析报告收集可供扫描的出处（结构化字段优先，再退回分区正文） */
export function collectAssemblySources(report: ParseReport | null | undefined): SourceHit[] {
  const out: SourceHit[] = []
  const seen = new Set<string>()
  const push = (sourceLabel: string, text: string) => {
    const t = (text ?? "").trim()
    if (isMissingValue(t)) return
    const key = `${sourceLabel}::${t}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({ sourceLabel, text: t })
  }

  const sections = report?.sections ?? []
  const response = sections.find((s) => s.key === "response_req")
  if (response) {
    const title = response.title?.trim() || parseSectionTitle("response_req") || "响应文件要求"
    const fields = parseSectionFields(response)
    for (const f of fields) push(`解析报告 · ${title} · ${f.label}`, f.value)
    if (!fields.length) {
      // 老报告：摊平「标签：值」行
      for (const line of response.content.split(/\r?\n/)) {
        const m = line.trim().match(/^(.{1,20}?)\s*[：:]\s*(.+)$/)
        if (m && !isMissingValue(m[2])) push(`解析报告 · ${title} · ${m[1].trim()}`, m[2].trim())
      }
    }
    if (response.content.trim()) push(`解析报告 · ${title}`, response.content)
  }

  // 暗标常常写在评标/开标要求里，不在「装订份数」字段；只作为补充出处，仍不编造
  for (const sec of sections) {
    if (sec.key === "response_req") continue
    if (!/(eval_req|bid_open_req|overview|project_info)/.test(sec.key)) continue
    if (!sec.content?.trim()) continue
    if (!/暗标|明标/.test(sec.content)) continue
    const title = sec.title?.trim() || parseSectionTitle(sec.key) || sec.key
    push(`解析报告 · ${title}`, sec.content)
  }

  return out
}

function findFirst(
  sources: SourceHit[],
  test: (text: string) => { value: string; normalized: string; excerpt: string } | null,
): { sourceLabel: string; value: string; normalized: string; excerpt: string } | null {
  for (const s of sources) {
    const hit = test(s.text)
    if (hit) return { sourceLabel: s.sourceLabel, ...hit }
  }
  return null
}

function extractBinding(text: string): { value: string; normalized: string; excerpt: string } | null {
  const m = text.match(BINDING_RE)
  if (!m || m.index == null) return null
  const phrase = m[1]
  return {
    value: phrase,
    normalized: phrase,
    excerpt: sentenceAround(text, m.index, phrase.length),
  }
}

function extractCopies(text: string): { value: string; normalized: string; excerpt: string } | null {
  const original = text.match(ORIGINAL_COPIES_RE)
  const copies = text.match(COPY_COPIES_RE)
  const yizheng = text.match(YIZHENG_RE)
  const yishi = text.match(YISHI_COPIES_RE)

  const parts: string[] = []
  let originalN: number | null = null
  let copyN: number | null = null

  if (original) {
    originalN = parseCnOrArabicCount(original[1])
    parts.push(`正本${original[1]}份`)
  }
  if (copies) {
    copyN = parseCnOrArabicCount(copies[1])
    parts.push(`副本${copies[1]}份`)
  }
  if (!original && yizheng) {
    copyN = parseCnOrArabicCount(yizheng[1])
    parts.push(`一正${yizheng[1]}副`)
    originalN = originalN ?? 1
  }
  if (!parts.length && yishi) {
    parts.push(`一式${yishi[1]}份`)
  }
  if (!parts.length) return null

  const idx =
    (original && original.index != null ? original.index : undefined) ??
    (copies && copies.index != null ? copies.index : undefined) ??
    (yizheng && yizheng.index != null ? yizheng.index : undefined) ??
    (yishi && yishi.index != null ? yishi.index : 0)

  const normalizedBits: string[] = []
  if (originalN != null) normalizedBits.push(`正本${originalN}`)
  if (copyN != null) normalizedBits.push(`副本${copyN}`)
  if (!normalizedBits.length && yishi) {
    const n = parseCnOrArabicCount(yishi[1])
    if (n != null) normalizedBits.push(`一式${n}份`)
  }

  return {
    value: parts.join("，"),
    normalized: normalizedBits.join("，") || parts.join("，"),
    excerpt: sentenceAround(text, idx, 8),
  }
}

function extractSealed(text: string): { value: string; normalized: string; excerpt: string } | null {
  // 「密封装订 / 密封递交」不是暗标，先剥掉以免误伤
  const stripped = text.replace(/密封(?:装订|递交|包装|袋|套)?/g, " ")
  const yes = SEALED_YES_RE.test(stripped) && /暗标/.test(stripped)
  const no = SEALED_NO_RE.test(stripped)
  if (yes && no) return null // 同时出现，不擅自裁定
  if (!yes && !no) return null
  const idx = stripped.search(yes ? /暗标/ : SEALED_NO_RE)
  const value = yes ? "是（暗标）" : "否（明标）"
  return {
    value,
    normalized: yes ? "yes" : "no",
    excerpt: sentenceAround(text, Math.max(0, idx), 4),
  }
}

function missingItem(key: AssemblyReqKey, scanned: string): ExtractedAssemblyItem {
  return {
    key,
    label: ASSEMBLY_REQ_LABEL[key],
    value: null,
    normalized: null,
    sourceLabel: scanned,
    excerpt: "",
    found: false,
  }
}

function foundItem(
  key: AssemblyReqKey,
  hit: { sourceLabel: string; value: string; normalized: string; excerpt: string },
): ExtractedAssemblyItem {
  return {
    key,
    label: ASSEMBLY_REQ_LABEL[key],
    value: hit.value,
    normalized: hit.normalized,
    sourceLabel: hit.sourceLabel,
    excerpt: hit.excerpt,
    found: true,
  }
}

/**
 * 从解析报告抽取三项组卷硬要求。没有报告或字段为空 → 未抽到，绝不填默认份数或暗标。
 */
export function extractAssemblyHardRequirements(
  report: ParseReport | null | undefined,
): AssemblyHardRequirements {
  const sources = collectAssemblySources(report)
  const scanned = sources.length
    ? `已扫描：${[...new Set(sources.map((s) => s.sourceLabel))].join("；")}`
    : "解析报告中没有「响应文件要求」等可扫描字段"

  const bindingHit = findFirst(sources, extractBinding)
  const copiesHit = findFirst(sources, extractCopies)
  const sealedHit = findFirst(sources, extractSealed)

  const items: ExtractedAssemblyItem[] = [
    bindingHit ? foundItem("binding", bindingHit) : missingItem("binding", scanned),
    copiesHit ? foundItem("copies", copiesHit) : missingItem("copies", scanned),
    sealedHit ? foundItem("sealed", sealedHit) : missingItem("sealed", scanned),
  ]
  const foundCount = items.filter((i) => i.found).length
  return { items, foundCount, missingCount: items.length - foundCount }
}

/** 展示行：人工补填优先，但来源仍保留抽取出处（或未抽到说明） */
export type AssemblyChecklistRow = ExtractedAssemblyItem & {
  displayValue: string
  overridden: boolean
}

export function mergeAssemblyOverrides(
  extracted: AssemblyHardRequirements,
  overrides: AssemblyReqOverrides | null | undefined,
): AssemblyChecklistRow[] {
  return extracted.items.map((item) => {
    const ov = (overrides?.[item.key] ?? "").trim()
    if (ov) {
      return { ...item, displayValue: ov, overridden: true }
    }
    return {
      ...item,
      displayValue: item.found && item.value ? item.value : NOT_EXTRACTED,
      overridden: false,
    }
  })
}

export function readAssemblyReqOverrides(projectId: string): AssemblyReqOverrides {
  if (!projectId || typeof window === "undefined") return {}
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + projectId)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object") return {}
    const out: AssemblyReqOverrides = {}
    for (const key of ["binding", "copies", "sealed"] as AssemblyReqKey[]) {
      const v = (parsed as Record<string, unknown>)[key]
      if (typeof v === "string" && v.trim()) out[key] = v.trim()
    }
    return out
  } catch {
    return {}
  }
}

export function writeAssemblyReqOverrides(projectId: string, map: AssemblyReqOverrides): void {
  if (!projectId || typeof window === "undefined") return
  try {
    window.localStorage.setItem(STORAGE_PREFIX + projectId, JSON.stringify(map))
  } catch {
    /* 隐私模式 / 配额：仅本次会话 */
  }
}

/** 给测试或调试用：从单条 ParseSection 构造最小报告 */
export function reportFromResponseSection(sec: Partial<ParseSection> & { content?: string }): ParseReport {
  return {
    scope: "key",
    sections: [
      {
        key: "response_req",
        title: sec.title ?? "响应文件要求",
        content: sec.content ?? "",
        structured: sec.structured,
      },
    ],
  }
}
