import { useCallback, useEffect, useState } from "react"
import { RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { probeLocalDeps, type LocalDepRow, type LocalDepStatus } from "@/lib/localDeps"

const TONE: Record<LocalDepStatus, string> = {
  ready: "border-success/40 bg-success/5 text-success",
  degraded: "border-warning/40 bg-warning/5 text-warning",
  missing: "border-destructive/40 bg-destructive/5 text-destructive",
  unknown: "border-border bg-muted text-muted-foreground",
}

function StatusChip({ status, label }: { status: LocalDepStatus; label: string }) {
  return (
    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${TONE[status]}`}>
      {label}
    </span>
  )
}

export function LocalDepsPage() {
  const [rows, setRows] = useState<LocalDepRow[] | null>(null)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const next = await probeLocalDeps()
        if (cancelled) return
        setRows(next)
        setError("")
        setLoading(false)
      } catch (e) {
        if (cancelled) return
        setError(e instanceof Error ? e.message : "检查失败")
        setRows(null)
        setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [tick])

  const refresh = useCallback(() => {
    setLoading(true)
    setTick((n) => n + 1)
  }, [])

  const missing = rows?.filter((r) => r.status !== "ready").length ?? 0

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 text-foreground">
      <header className="mb-5">
        <h1 className="text-lg font-semibold tracking-tight">本机依赖检查</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          查看本机增强能力是否就绪：Python、转图、WPS、LibreOffice、本地检索。缺了哪一项，导出或检索会怎么降级，都写在下面。
        </p>
      </header>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {loading ? "正在检查…" : "重新检查"}
        </Button>
        {!loading && rows ? (
          <span className="text-xs text-muted-foreground">
            {missing === 0 ? "本机增强能力均已就绪" : `有 ${missing} 项不可用，不影响登录和编写，只影响对应增强功能`}
          </span>
        ) : null}
      </div>

      {error ? (
        <p className="mb-4 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <ul className="space-y-3">
        {(rows ?? placeholderRows()).map((row) => (
          <li key={row.key} className="rounded-xl border border-border bg-card p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-foreground">{row.name}</h2>
              {rows ? <StatusChip status={row.status} label={row.statusLabel} /> : (
                <span className="h-5 w-14 animate-pulse rounded-full bg-muted" aria-hidden="true" />
              )}
            </div>
            {rows ? (
              <dl className="mt-3 space-y-1.5 text-[13px] leading-relaxed">
                <div>
                  <dt className="text-xs text-muted-foreground">当前状况</dt>
                  <dd className="text-foreground">{row.detail}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">影响哪条能力</dt>
                  <dd className="text-foreground">{row.impact}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">怎么处理</dt>
                  <dd className="text-foreground">{row.fix}</dd>
                </div>
              </dl>
            ) : (
              <div className="mt-3 space-y-2" aria-label="本机依赖检查加载中">
                <div className="h-4 animate-pulse rounded bg-muted/80" />
                <div className="h-4 w-5/6 animate-pulse rounded bg-muted/70" />
              </div>
            )}
          </li>
        ))}
      </ul>

      <p className="mt-5 rounded-lg border border-dashed border-border px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        导出 PPT 时，若 WPS 不可用或收尾失败，会当面说明并沿用原导出文件交付，不会因为收尾失败而中断导出。
      </p>
    </div>
  )
}

function placeholderRows(): LocalDepRow[] {
  return ["sidecar", "python", "pymupdf", "libreoffice", "wps", "anytxt"].map((key) => ({
    key,
    name: { sidecar: "本机增强服务", python: "Python", pymupdf: "PyMuPDF（转图）", libreoffice: "LibreOffice", wps: "WPS", anytxt: "本地全文检索（AnyTXT）" }[key]!,
    status: "unknown",
    statusLabel: "检查中",
    detail: "",
    impact: "",
    fix: "",
  }))
}
