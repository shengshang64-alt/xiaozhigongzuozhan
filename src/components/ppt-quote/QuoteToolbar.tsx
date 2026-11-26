import { ArrowLeft } from "lucide-react"
import { ModelSelect } from "@/components/model-config/ModelSelect"
import type { ModelRef } from "@/lib/modelGateway"

type QuoteToolbarProps = {
  activeView: "deck" | "quote"
  onSwitchView: (view: "deck" | "quote") => void
  inDetail: boolean
  detailLabel: string
  onBackToList: () => void
  modelOptions: ModelRef[]
  modelsLoading?: boolean
  selectedModelKey: string
  onSelectModel: (key: string) => void
}

const VIEW_TABS: { key: "deck" | "quote"; label: string }[] = [
  { key: "deck", label: "汇报 PPT" },
  { key: "quote", label: "报价清单" },
]

export function QuoteToolbar({
  activeView,
  onSwitchView,
  inDetail,
  detailLabel,
  onBackToList,
  modelOptions,
  modelsLoading,
  selectedModelKey,
  onSelectModel,
}: QuoteToolbarProps) {
  return (
    // 2026-11-11：粘性 top 改按「顶栏 60px + 标签栏实际高度」，修掉 56px 硬编码压顶栏 / 被标签栏盖住
    // 2026-11-26（UI 审计 A32）：同 BidToolbar / StudioToolbar——横向负边距没有可抵消的父内边距，
    // 实测 PPT 报价面板 scrollWidth 1540 > clientWidth 1516（24px 溢出）。去掉 `-mx-4 lg:-mx-6` 与配对 px。
    <div className="sticky top-[calc(60px+var(--xz-tabs-h,0px))] z-30 -mt-4 mb-5 flex flex-wrap items-center gap-2 border-b border-border bg-background/85 py-2 backdrop-blur lg:-mt-6">
      {inDetail && (
        <button
          type="button"
          onClick={onBackToList}
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-secondary hover:text-secondary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <ArrowLeft className="h-4 w-4" />
          {detailLabel}
        </button>
      )}
      {/* 2026-11-26（UI 审计 A21 同类）：与标书工作台「投标项目/快捷工具」统一为 8px 圆角分段控件，
          不再用「外层 rounded-full 胶囊套内层 rounded-full 胶囊」的两层套娃 + 14px 字号。 */}
      <nav className="flex items-center gap-1 rounded-lg border border-border bg-card p-0.5">
        {VIEW_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => onSwitchView(tab.key)}
            className={
              tab.key === activeView
                ? "rounded-md bg-primary/10 px-3 py-1 text-xs font-medium text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                : "rounded-md px-3 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            }
          >
            {tab.label}
          </button>
        ))}
      </nav>
      <div className="ml-auto">
        <ModelSelect models={modelOptions} valueKey={selectedModelKey} onChange={onSelectModel} loading={modelsLoading} />
      </div>
    </div>
  )
}
