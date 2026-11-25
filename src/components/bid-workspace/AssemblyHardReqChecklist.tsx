import { useMemo, useState } from "react"
import { ClipboardCheck } from "lucide-react"
import {
  extractAssemblyHardRequirements,
  mergeAssemblyOverrides,
  readAssemblyReqOverrides,
  writeAssemblyReqOverrides,
  NOT_EXTRACTED,
  type AssemblyReqKey,
  type AssemblyReqOverrides,
} from "@/pages/BidWorkspace/assemblyHardRequirements"
import type { ParseReport } from "@/pages/BidWorkspace/bidTypes"

/**
 * 组卷硬要求检查清单：装订 / 正副本份数 / 暗标。
 * 抽到的带来源，抽不到标明「未抽到、需人工确认」；补填只写本机 localStorage，不改交卷闸门。
 */
export function AssemblyHardReqChecklist({
  projectId,
  report,
  compact = false,
  locked = false,
}: {
  projectId: string
  report: ParseReport | null | undefined
  compact?: boolean
  locked?: boolean
}) {
  const extracted = useMemo(() => extractAssemblyHardRequirements(report ?? null), [report])
  const [overrides, setOverrides] = useState<AssemblyReqOverrides>(() => readAssemblyReqOverrides(projectId))
  // 切项目时按 React 官方「prop 变化时在渲染期调整 state」的写法同步重读，
  // 不用 useEffect 里同步 setState（那会多一次渲染并触发 react-hooks/set-state-in-effect）。
  const [loadedProjectId, setLoadedProjectId] = useState(projectId)
  if (loadedProjectId !== projectId) {
    setLoadedProjectId(projectId)
    setOverrides(readAssemblyReqOverrides(projectId))
  }

  const rows = useMemo(() => mergeAssemblyOverrides(extracted, overrides), [extracted, overrides])

  const patch = (key: AssemblyReqKey, value: string) => {
    const next = { ...overrides }
    const v = value.trim()
    if (v) next[key] = v
    else delete next[key]
    setOverrides(next)
    writeAssemblyReqOverrides(projectId, next)
  }

  return (
    <section className={`rounded-lg border border-border bg-card shadow-sm ${compact ? "" : ""}`}>
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-3.5 py-2.5">
        <ClipboardCheck className="h-4 w-4 shrink-0 text-primary" />
        <h3 className="text-[13.5px] font-semibold text-card-foreground">组卷硬要求</h3>
        <span className="text-[11.5px] text-muted-foreground">
          从本项目解析报告抽取装订、份数、暗标；没抽到不编造
        </span>
        <div className="flex-1" />
        <span
          className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium ${
            extracted.missingCount === 0 ? "bg-primary/10 text-primary" : "bg-warning/10 text-warning"
          }`}
        >
          已抽到 {extracted.foundCount}/{extracted.items.length}
          {extracted.missingCount > 0 ? ` · ${extracted.missingCount} 项待确认` : ""}
        </span>
      </header>
      <div className={compact ? "divide-y divide-border/60" : "divide-y divide-border/60"}>
        {rows.map((row) => (
          <div key={row.key} className="flex flex-col gap-1.5 px-3.5 py-2.5 sm:flex-row sm:items-start">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-medium text-card-foreground">
                {row.label}
                <span
                  className={`rounded px-1 py-0.5 text-[10px] font-medium ${
                    row.found ? "bg-primary/10 text-primary" : "bg-warning/10 text-warning"
                  }`}
                >
                  {row.found ? "已抽到" : "未抽到、需人工确认"}
                </span>
                {row.overridden && (
                  <span className="rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">已人工补填</span>
                )}
              </p>
              <p className="mt-0.5 text-[11.5px] leading-relaxed text-card-foreground">
                {row.found ? row.value : NOT_EXTRACTED}
              </p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                来源：{row.found ? row.sourceLabel : "解析报告中未出现可识别表述"}
                {row.excerpt ? ` · 摘录「${row.excerpt}」` : ""}
              </p>
            </div>
            <label className="flex w-full shrink-0 flex-col gap-1 sm:w-56">
              <span className="text-[11px] text-muted-foreground">核对 / 补填</span>
              <input
                value={overrides[row.key] ?? ""}
                disabled={locked || !projectId}
                placeholder={row.found ? "确认无误可留空，或在此修正" : "未抽到，请人工填写"}
                onChange={(e) => patch(row.key, e.target.value)}
                className="h-7 rounded border border-border bg-background px-2 text-[12px] text-card-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60"
              />
            </label>
          </div>
        ))}
      </div>
    </section>
  )
}
