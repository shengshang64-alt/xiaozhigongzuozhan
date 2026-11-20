// ---------------------------------------------------------------------------
// 正文页中栏「状态条」的统一外壳（UI 增量打磨，2026-11-20）
//
// 为什么要有这个文件：正文页顶部连续叠着三条同类信息条——篇幅预算、疑似越界、知识库依据。
// 它们本来是同一种东西（当前章的状态 + 一句解释 + 一个可展开的动作），却各自长成三样：
//   · 篇幅条：8px 圆角 + 阴影 + 12px 内边距 + 14px 数字 + 左右外边距
//   · 越界条：6px 圆角 + 无阴影 + 10px 内边距 + 11.5px 文字
//   · 知识库条：同上，但右侧动作文案与配色又不同
// 结果是三条并排时「圆角/阴影/内边距/字号」四个维度全部不一致，看起来像三个不同系统的组件。
//
// 口径（对齐 ux-v2 设计规范）：
//   · 圆角用控件档 6px（rounded-md）——它们是行内信息条，不是独立卡片，不抢卡片层级；
//   · 不加阴影——规范里静态卡片才有 sh-1，行内状态条加阴影会把编辑区切成三层；
//   · 内边距 8px（规范允许值 4/8/12/16，不用 10 这种手感值）；
//   · 文字用辅助档 12px，标题行统一 font-medium；
//   · 三条之间统一 8px 间距，由外层 space-y-2 控制，组件自身不再带外边距。
//
// 只改外观：文案、交互、数据一律不动。
// ---------------------------------------------------------------------------

export type EditorStripTone = "neutral" | "warn" | "primary"

/** 三条状态条共用的外层类名（间距由父级 space-y 控制，这里不带 margin） */
export function editorStripClass(tone: EditorStripTone = "neutral"): string {
  const toneCls =
    tone === "warn"
      ? "border-warning/40 bg-warning/5"
      : tone === "primary"
        ? "border-border bg-card"
        : "border-border bg-card"
  return `rounded-md border ${toneCls}`
}

/** 可展开状态条的标题行：整行可点，左侧 chevron + 图标 + 徽标 + 摘要 + 右侧动作 */
export const EDITOR_STRIP_HEAD =
  "flex w-full items-center gap-2 px-2 py-2 text-left text-xs leading-relaxed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"

/** 展开后的内容区（与标题行同色系，顶部一条分隔线） */
export function editorStripBodyClass(tone: EditorStripTone = "neutral"): string {
  return tone === "warn" ? "border-t border-warning/30 px-2 py-2" : "border-t border-border/60 px-2 py-2"
}

/** 右侧动作文案（三条统一：11px、弱化色，hover 才上主色） */
export const EDITOR_STRIP_ACTION = "ml-auto shrink-0 text-[11px] text-muted-foreground"
