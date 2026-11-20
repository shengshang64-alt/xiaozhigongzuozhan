import { useMemo, useState } from "react"
import { ChevronDown, ChevronRight, MapPin, ShieldAlert } from "lucide-react"
import {
  resolveAlignedClauseSet,
  CLAUSE_TREE_MISSING_NOTICE,
  type AlignedClauseSet,
} from "@/pages/BidWorkspace/clauseAlignment"
import type { NumberedClauseNode } from "@/pages/BidWorkspace/deviationClauseTree"
import { ParseOriginalDialog } from "./ParseOriginalDialog"

// ---------------------------------------------------------------------------
// 解析页「编号条款」：按招标原有编号树（2 / 2.1 / 2.1.1）展示，上级标题带在条款上，原文可对读。
//
// 为什么要单独一屏：解析报告其余分组是按「解析项」组织的（概述/评分/技术需求…），
// 条款被分号句号拆成零碎句子，和招标编号对不上。这一屏只回答一件事：
// 「招标技术部分到底有哪几条编号要求，原文是什么」。
//
// 口径与偏离表 / 覆盖自检 / 生成提示词完全同源（clauseAlignment → deviationClauseTree）：
//   · 只从「采购内容及要求 → 技术和服务要求」定位；
//   · 按编号成树、不按分号句号拆碎；
//   · 抽不到就标「未抽到、需人工确认」，不编造；
//   · 原文可逐条对读（复用 ParseOriginalDialog，本地检索、不联网）。
// ---------------------------------------------------------------------------

/** 平铺编号树用于「展开全部」时的默认集合 */
function collectNos(nodes: NumberedClauseNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    out.push(n.no)
    if (n.children?.length) collectNos(n.children, out)
  }
  return out
}

function ClauseNode({
  node,
  depth,
  expanded,
  onToggle,
  onLocate,
}: {
  node: NumberedClauseNode
  depth: number
  expanded: Set<string>
  onToggle: (no: string) => void
  onLocate: (node: NumberedClauseNode) => void
}) {
  const kids = node.children ?? []
  const open = expanded.has(node.no)
  return (
    <li className="border-b border-border/40 last:border-0">
      <div
        className="flex items-start gap-1.5 py-1.5 pr-1 text-sm leading-relaxed"
        style={{ paddingLeft: `${depth * 14}px` }}
      >
        {kids.length ? (
          <button
            type="button"
            onClick={() => onToggle(node.no)}
            aria-expanded={open}
            title={open ? "收起下级条款" : "展开下级条款"}
            className="mt-0.5 shrink-0 rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
        ) : (
          <span className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        )}
        <span className="min-w-0 flex-1">
          <span className="font-mono text-xs font-semibold tabular-nums text-primary">{node.no}</span>
          {node.title ? <span className="ml-1.5 font-medium text-foreground">{node.title}</span> : null}
          {node.body ? (
            <span className="mt-0.5 block whitespace-pre-wrap text-[13px] leading-relaxed text-card-foreground/90">
              {node.body}
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => onLocate(node)}
            title="回招标原文核对这一条（本地检索，不联网）"
            className="mt-0.5 inline-flex items-center gap-0.5 text-[11px] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <MapPin className="h-3 w-3" />
            看原文
          </button>
        </span>
      </div>
      {kids.length && open ? (
        <ul>
          {kids.map((c) => (
            <ClauseNode key={`${node.no}-${c.no}`} node={c} depth={depth + 1} expanded={expanded} onToggle={onToggle} onLocate={onLocate} />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

/**
 * 编号条款面板（只读）。
 *
 * 数据一次算好（resolveAlignedClauseSet 纯本地），展开状态只影响呈现。
 * 抽不到时给出「未抽到、需人工确认」并说明下一步，不留空白页。
 */
export function ParseClauseTreePane({
  tenderText,
  set,
}: {
  tenderText: string | undefined
  /** 外部已算过就传进来（解析页与页面共用同一份口径）；不传则本组件自己算 */
  set?: AlignedClauseSet
}) {
  const resolved = useMemo(() => set ?? resolveAlignedClauseSet(tenderText), [set, tenderText])
  const allNos = useMemo(() => collectNos(resolved.tree), [resolved.tree])
  // 默认全展开：条款树本身不长（实测十几到几十条），收起时用户反而找不到条款
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(allNos))
  const [allOpen, setAllOpen] = useState(true)
  const [locate, setLocate] = useState<{ title: string; excerpt: string } | null>(null)

  const toggleAll = () => {
    const next = !allOpen
    setAllOpen(next)
    setExpanded(next ? new Set(allNos) : new Set())
  }
  const toggle = (no: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(no)) next.delete(no)
      else next.add(no)
      return next
    })
  }

  if (!resolved.ok) {
    return (
      <section className="rounded-lg border border-dashed border-warning/40 bg-warning/5 px-4 py-8 text-center shadow-sm">
        <ShieldAlert className="mx-auto h-5 w-5 text-warning" />
        <p className="mt-2 text-sm font-semibold text-foreground">未抽到编号条款，需人工确认</p>
        <p className="mx-auto mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
          {resolved.notice || CLAUSE_TREE_MISSING_NOTICE}
        </p>
        <p className="mt-2 text-[11px] text-muted-foreground">
          条款树只从招标原文的技术和服务要求章节抽取，不按解析报告碎片回退；抽不到时也<b>不会</b>编造条款。
        </p>
      </section>
    )
  }

  return (
    <section className="rounded-lg border border-border bg-card shadow-sm">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
        <h3 className="text-sm font-semibold text-foreground">编号条款</h3>
        <span className="badge-neutral">{resolved.clauses.length} 条</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={resolved.heading || resolved.label}>
          来源：{resolved.heading || resolved.label}
        </span>
        <button
          type="button"
          onClick={toggleAll}
          className="shrink-0 rounded-md border border-border bg-background px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {allOpen ? "全部收起" : "全部展开"}
        </button>
      </header>
      <p className="border-b border-border/60 px-4 py-1.5 text-[11.5px] leading-relaxed text-muted-foreground">
        按招标原有编号成树（2 / 2.1 / 2.1.1），上级标题挂在条款上，正文保留原文不拆碎。偏离表、正文生成与条款覆盖检查都用这一套编号。
      </p>
      <ul className="px-4 py-1">
        {resolved.tree.map((n) => (
          <ClauseNode
            key={n.no}
            node={n}
            depth={0}
            expanded={expanded}
            onToggle={toggle}
            onLocate={(node) => setLocate({ title: `${node.no} ${node.title}`.trim(), excerpt: node.body || node.title })}
          />
        ))}
      </ul>
      <ParseOriginalDialog
        open={!!locate}
        onClose={() => setLocate(null)}
        tenderText={tenderText}
        title={locate?.title ?? ""}
        excerpt={locate?.excerpt ?? ""}
      />
    </section>
  )
}
