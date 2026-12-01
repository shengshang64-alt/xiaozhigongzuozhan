import type { QaReport } from "@/pages/PptQuote/deckQaClient"
import { qaReportSummary } from "@/pages/PptQuote/deckQaClient"
import { RESTYLE_AGENDA_CAPACITY, type RestylePage, type RestyleRole } from "@/pages/PptQuote/deckRestyle"
import { Button } from "@/components/ui/button"

const ROLE_OPTIONS: { value: RestyleRole; label: string }[] = [
  { value: "cover", label: "封面" },
  { value: "agenda", label: "目录" },
  { value: "section", label: "章节过渡" },
  { value: "content", label: "内容页" },
  { value: "ending", label: "封底" },
]

type Result = {
  outputPages: number
  sourcePages: number
  skippedCount: number
  skipped: { page: number; code: string; reason: string }[]
  fileName: string
}

export function RestylePreviewStep({
  pages,
  onRoleChange,
  onConfirm,
  onBack,
  onDownload,
  applying,
  error,
  result,
  qaReport,
}: {
  pages: RestylePage[]
  onRoleChange: (index: number, role: RestyleRole) => void
  onConfirm: () => void
  onBack: () => void
  onDownload?: () => void
  applying: boolean
  error: string
  result: Result | null
  qaReport?: QaReport | null
}) {
  const agendaExtra = pages
    .filter((p) => p.role === "agenda" && p.agendaItemCount > RESTYLE_AGENDA_CAPACITY)
    .reduce((n, p) => n + Math.max(0, (p.agendaSplitPages || 1) - 1), 0)
  const estimated = pages.length - pages.filter((p) => p.role === "agenda").length + pages.filter((p) => p.role === "agenda").reduce((n, p) => n + Math.max(1, p.agendaSplitPages || 1), 0)

  return (
    <div className="space-y-3" data-testid="restyle-preview-step">
      <p className="text-[12px] leading-relaxed text-muted-foreground">
        将按下面的角色套到智业浅色母版：封面/目录/章节/封底写入对应版式，内容页保留原结构与文字，只统一配色与字体。
        不会改写机构名、人物或金额。目录按 {RESTYLE_AGENDA_CAPACITY} 个卡位拆页。确认后才生成换装稿。
      </p>
      {agendaExtra > 0 ? (
        <p className="text-[11px] text-muted-foreground">目录超出卡位，预计共 {estimated} 页（多 {agendaExtra} 张目录页），条目不会丢。</p>
      ) : (
        <p className="text-[11px] text-muted-foreground">预计产出 {estimated} 页。</p>
      )}
      <ul className="divide-y divide-border/60 rounded-md border border-border/60">
        {pages.map((p) => (
          <li key={p.index} className="space-y-1 px-3 py-2" data-testid="restyle-preview-page">
            <div className="flex flex-wrap items-start gap-2">
              <span className="mt-1 w-6 shrink-0 text-center font-mono text-[11px] text-muted-foreground">{p.index + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm text-foreground">{p.title || `第 ${p.index + 1} 页`}</p>
                {p.warnings.map((w) => (
                  <p key={w} className="mt-0.5 text-[11px] leading-relaxed text-amber-700 dark:text-amber-400">
                    {w}
                  </p>
                ))}
              </div>
              <select
                aria-label={`第 ${p.index + 1} 页角色`}
                className="rounded border border-border bg-background px-1 py-0.5 text-[11px] text-foreground"
                value={p.role}
                disabled={applying}
                onChange={(e) => onRoleChange(p.index, e.target.value as RestyleRole)}
              >
                {ROLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </li>
        ))}
      </ul>
      {error ? <p className="text-[12px] text-destructive">{error}</p> : null}
      {result ? (
        <div className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-[12px] text-foreground" data-testid="restyle-result">
          <p>
            已生成换装稿：源 {result.sourcePages} 页，产出 {result.outputPages} 页
            {result.skippedCount ? `，${result.skippedCount} 处图表/媒体未能迁移` : ""}。
          </p>
          {qaReport ? <p className="mt-1 text-muted-foreground">导出 QA：{qaReportSummary(qaReport)}</p> : null}
          {onDownload ? (
            <Button type="button" size="sm" className="mt-2" onClick={onDownload}>
              下载换装稿
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="flex items-center gap-2 border-t border-border/60 pt-3">
        <Button type="button" variant="outline" size="sm" onClick={onBack} disabled={applying}>
          返回
        </Button>
        <Button
          type="button"
          size="sm"
          className="ml-auto"
          onClick={onConfirm}
          disabled={applying || pages.length === 0}
        >
          {applying ? "换装生成中…" : "确认换装，生成稿件"}
        </Button>
      </div>
    </div>
  )
}
