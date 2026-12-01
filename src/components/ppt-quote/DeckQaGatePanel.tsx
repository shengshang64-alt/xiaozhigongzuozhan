// ---------------------------------------------------------------------------
// PPT 导出后 QA 闸门面版（2026-11-17，方案 C·B 线）
//
// 需求：「导出后跑 GordenPPTSkill 的内容/母版/标题/目录 QA，未通过不交付」。
//
// 与渲染质检面板的区别：
//   · 渲染质检 = 看「版面」（真实渲染图），慢、按需
//   · 本面板   = 看「内容与母版保真」（OOXML 结构），快、导出主链路自动跑
// 这里只负责：开关闸门 + 如实呈现最近一次导出的 QA 结果 + 定位到问题页。
// ---------------------------------------------------------------------------

import { AlertTriangle, CheckCircle2, ShieldCheck, ShieldOff, Wand2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { QaReport } from "@/pages/PptQuote/deckQaClient"

export function DeckQaGatePanel({
  enabled,
  report,
  onToggle,
  onJumpToPage,
  wpsEnabled = false,
  onToggleWps,
}: {
  enabled: boolean
  report: QaReport | null
  onToggle: () => void
  onJumpToPage: (index: number) => void
  /** 2026-11-17（方案 C·C 线）：WPS COM 导出后收尾增强开关 */
  wpsEnabled?: boolean
  onToggleWps?: () => void
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant={enabled ? "default" : "outline"} onClick={onToggle} className="gap-1.5">
          {enabled ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldOff className="h-3.5 w-3.5" />}
          {enabled ? "QA 闸门：开（未通过不导出）" : "QA 闸门：关"}
        </Button>
        {onToggleWps && (
          <Button type="button" size="sm" variant={wpsEnabled ? "default" : "outline"} onClick={onToggleWps} className="gap-1.5">
            <Wand2 className="h-3.5 w-3.5" />
            {wpsEnabled ? "WPS 收尾增强：开" : "WPS 收尾增强：关"}
          </Button>
        )}
        {report && (
          <span
            className={
              report.pass ? "flex items-center gap-1 text-[11px] text-success" : "flex items-center gap-1 text-[11px] text-destructive"
            }
          >
            {report.pass ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
            {report.pageCount} 页 · 严重 {report.errorCount} · 注意 {report.warnCount}
          </span>
        )}
      </div>

      {!report && (
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          导出后自动校验：内容完整性（标题/要点/图表数值是否落到 PPT）、图片完整性（应含配图的页是否真的带图）、母版版式（是否混入模板之外的版式）、标题层级（空白页）、目录页数对账，以及交付纪律（反 AI 腔禁用词、残留占位须列入清单并清零）。
          <br />
          开启时，出现严重问题（内容丢失 / 配图丢失 / 外来版式 / 空白页 / 禁用词 / 未清零的占位）会<strong className="text-foreground">阻断导出</strong>并定位到问题页；只有提示级问题时照常导出。
          {onToggleWps && (
            <>
              <br />
              WPS 收尾增强：QA 通过后用真实 WPS 引擎做兼容性自检 + 中文字体回退修正 + 标准另存；WPS 未安装或收尾失败时自动沿用原导出文件，不影响交付。
            </>
          )}
        </p>
      )}

      {report && report.issues.length > 0 && (
        <ul className="divide-y divide-border/60 rounded-md border border-border/60">
          {report.issues.map((it, idx) => (
            <li key={`${it.page}-${it.code}-${idx}`} className="flex items-start gap-2 px-2.5 py-1.5">
              <span
                className={
                  it.severity === "error"
                    ? "mt-0.5 shrink-0 rounded bg-destructive px-1 py-0.5 text-[9px] font-medium text-destructive-foreground"
                    : "mt-0.5 shrink-0 rounded bg-muted px-1 py-0.5 text-[9px] text-muted-foreground"
                }
              >
                {it.severity === "error" ? "严重" : "注意"}
              </span>
              {it.page > 0 ? (
                <button
                  type="button"
                  onClick={() => onJumpToPage(it.page - 1)}
                  className="shrink-0 font-mono text-[11px] text-muted-foreground hover:text-primary"
                  title="跳转到该页"
                >
                  P{it.page}
                </button>
              ) : (
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">全册</span>
              )}
              <span className="min-w-0 flex-1 text-[11px] leading-relaxed text-foreground">{it.message}</span>
            </li>
          ))}
        </ul>
      )}

      {report && (report.placeholderInventory?.length ?? 0) > 0 && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2" data-testid="qa-placeholder-inventory">
          <p className="text-[11px] font-medium text-destructive">占位清单（未清零不可交付）</p>
          <ul className="mt-1 space-y-0.5 text-[11px] text-foreground">
            {report.placeholderInventory!.map((item, idx) => (
              <li key={`${item.page}-${item.text}-${idx}`}>
                {item.page > 0 ? `P${item.page} ` : ""}
                {item.text}
              </li>
            ))}
          </ul>
        </div>
      )}

      {report && report.issues.length === 0 && (
        <p className="flex items-center gap-1.5 rounded-md bg-success/5 px-3 py-2 text-xs text-success">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          最近一次导出 QA 通过：{report.pageCount} 页，内容/母版/标题/目录/交付纪律校验均无问题
        </p>
      )}
    </div>
  )
}
