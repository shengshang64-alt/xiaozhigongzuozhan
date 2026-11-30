// 知识库 · 屏内 SubTab（UX-v2：/knowledge?tab=browse|search|atoms|review|qa|upload）
//
// 日常主栏：找资料（覆盖文档库 + 全文检索）/ 知识原子 / 原子审核 / 问知识库。
// 上传改为文档库上的动作，仅当旧书签 ?tab=upload 打开时才露出该 Tab。
// ?tab=search 仍解析到全文检索屏，主栏「找资料」保持选中，屏内用「目录 | 全文检索」切换。
import { KB_FIND_ENTRY, KB_PRIMARY_TABS, KB_TABS, isKbFindTab, type KbTab } from "@/components/knowledge/kbTabs"

export function KbSubtabs({
  active,
  onSelect,
}: {
  active: KbTab
  onSelect: (tab: KbTab) => void
}) {
  const current = isKbFindTab(active)
    ? (active === "search" ? KB_TABS.find((t) => t.key === "search") : KB_FIND_ENTRY)
    : KB_TABS.find((t) => t.key === active)
  const uploadTab = KB_TABS.find((t) => t.key === "upload")
  const tabs = active === "upload" && uploadTab ? [...KB_PRIMARY_TABS, uploadTab] : KB_PRIMARY_TABS
  return (
    <nav aria-label="知识库子屏" className="-mt-0.5 mb-4 flex flex-wrap items-center gap-0.5 border-b border-border">
      {tabs.map((t) => {
        const on = t.key === "browse" ? isKbFindTab(active) : t.key === active
        return (
          <button
            key={t.key === "browse" ? "find" : t.key}
            type="button"
            aria-current={on ? "page" : undefined}
            onClick={() => {
              if (t.key === "browse" && isKbFindTab(active)) return
              onSelect(t.key)
            }}
            className={
              on
                ? "relative border-b-2 border-primary px-3 pb-2.5 pt-2 text-[13px] font-semibold text-primary"
                : "relative border-b-2 border-transparent px-3 pb-2.5 pt-2 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
            }
          >
            {t.label}
          </button>
        )
      })}
      <span className="ml-auto hidden pr-0.5 text-[11.5px] text-muted-foreground sm:block">{current?.hint}</span>
    </nav>
  )
}

export function KbFindModeSwitch({
  active,
  onSelect,
}: {
  active: "browse" | "search"
  onSelect: (tab: KbTab) => void
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <div role="tablist" aria-label="找资料方式" className="inline-flex rounded-md border border-border p-0.5">
        {([
          { key: "browse", label: "目录" },
          { key: "search", label: "全文检索" },
        ] as const).map((m) => {
          const on = active === m.key
          return (
            <button
              key={m.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => onSelect(m.key)}
              className={
                on
                  ? "rounded px-3 py-1 text-[13px] font-medium bg-secondary text-foreground"
                  : "rounded px-3 py-1 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
              }
            >
              {m.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
