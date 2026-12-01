// 生成前必须先问：按场景模版填，还是另行生成（2026-12-01）
// 不要给默认值悄悄走一条路径。

export type DeckFillMode = "template" | "free"

export const FILL_MODE_LABEL: Record<DeckFillMode, string> = {
  template: "按照模版生成",
  free: "生成别的",
}

export const FILL_MODE_HINT: Record<DeckFillMode, string> = {
  template: "对上的场景模版页，在原版式上填本次标题、要点和讲稿，保留模版已有的图和结构；模版没有的页再补生成。",
  free: "不按该模版填版式，按本次主题另行生成页面内容和图示。",
}

export const FILL_MODE_REQUIRED_HINT = "请先选择「按照模版生成」或「生成别的」，再开始生成。"

export function isDeckFillMode(value: unknown): value is DeckFillMode {
  return value === "template" || value === "free"
}

export function requireFillMode(value: unknown): { ok: true; mode: DeckFillMode } | { ok: false; reason: string } {
  if (isDeckFillMode(value)) return { ok: true, mode: value }
  return { ok: false, reason: FILL_MODE_REQUIRED_HINT }
}

/** 编辑已有页时推断生成方式：沿用该页记录；对上模版的页视为按模版填；没有记录则按另行生成，避免挡住旧稿。整册新建仍必须显式选择。 */
export function inferEditorFillMode(
  slide?: { fillMode?: DeckFillMode | null; libraryScene?: { status?: string } } | null,
  fallback?: DeckFillMode | null,
): DeckFillMode {
  if (slide && isDeckFillMode(slide.fillMode)) return slide.fillMode
  if (isDeckFillMode(fallback)) return fallback
  if (slide?.libraryScene?.status === "matched") return "template"
  return "free"
}

/** 一键直出与确认大纲后再生成，都必须先抽场景模版，包括 ≤10 页单发全册成功时。 */
export function mustAttachLibraryScenes(input?: {
  pageCount?: number
  singleCallSucceeded?: boolean
  fillMode?: DeckFillMode | null
}): boolean {
  void input
  return true
}

/** 只有选了「按照模版生成」才把模版页当底稿填字；「生成别的」只参考、不套版。 */
export function shouldFillTemplatePage(
  fillMode: DeckFillMode | null | undefined,
  sceneStatus?: "matched" | "missing" | "unavailable" | string,
): boolean {
  return fillMode === "template" && sceneStatus === "matched"
}
