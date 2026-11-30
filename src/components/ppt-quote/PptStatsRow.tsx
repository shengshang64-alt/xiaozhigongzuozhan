import { Presentation, ReceiptText, Coins } from "lucide-react"

/** 统计卡（对齐原型 stat-card：标签 + 大数字 + 说明行）
 *  2026-11-26（UI 审计 A12/A26/A28）：圆角统一 8px、阴影改显式 1px 投影（shadow-md 在本仓渲染为 0），
 *  数字由 text-3xl(30px) 收到 text-2xl(24px)，与页头 h1 字阶接近、不再和页面正文抢视觉层级。 */
function StatCard({
  icon,
  label,
  value,
  hint,
}: {
  icon: React.ReactNode
  label: string
  value: string | number
  hint: string
}) {
  return (
    <div className="rounded-lg border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.06)] lg:p-5">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span className="text-primary">{icon}</span>
        {label}
      </div>
      <p className="mt-1.5 text-2xl font-bold tabular-nums text-foreground">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
    </div>
  )
}

type PptStatsRowProps = {
  /** UX-R2：随 Tab 联动——"deck" 只显示 PPT 指标，"quote" 显示报价金额 / 清单数 */
  view: "deck" | "quote"
  deckCount: number
  deckDone: number
  quoteCount: number
  quoteTotalAmount: string
  /** 行项合计是否大于 0；为零或没有清单时展示「未填金额」，不当成总金额锚点 */
  quoteAmountFilled: boolean
}

/** PPT 与报价 landing 统计行：真实数据口径（全量列表汇总），随当前 Tab 联动 */
export function PptStatsRow({ view, deckCount, deckDone, quoteCount, quoteTotalAmount, quoteAmountFilled }: PptStatsRowProps) {
  const amountValue = quoteAmountFilled ? `¥ ${quoteTotalAmount}` : "未填金额"
  const amountHint = quoteAmountFilled
    ? `来自报价 Tab 的 ${quoteCount} 套清单行项合计`
    : quoteCount > 0
      ? "清单已建，但行项尚未填写金额"
      : "还没有报价单"
  if (view === "deck") {
    return (
      <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StatCard
          icon={<Presentation className="h-3.5 w-3.5" />}
          label="汇报 PPT"
          value={deckCount}
          hint={`已完成 ${deckDone} 份 · 通用 / 规划 / 专题`}
        />
        <StatCard
          icon={<Coins className="h-3.5 w-3.5" />}
          label="报价总金额"
          value={amountValue}
          hint={amountHint}
        />
      </div>
    )
  }
  return (
    <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
      <StatCard
        icon={<ReceiptText className="h-3.5 w-3.5" />}
        label="报价清单"
        value={quoteCount}
        hint={quoteAmountFilled ? `累计金额 ¥ ${quoteTotalAmount} · 支持 Excel / Word 导出` : "清单行项尚未填写金额 · 支持 Excel / Word 导出"}
      />
      <StatCard
        icon={<Presentation className="h-3.5 w-3.5" />}
        label="汇报 PPT"
        value={deckCount}
        hint={`已完成 ${deckDone} 份（切到 PPT Tab 查看）`}
      />
    </div>
  )
}
