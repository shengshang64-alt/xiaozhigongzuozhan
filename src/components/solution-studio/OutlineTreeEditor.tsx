import { useState } from "react"
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import type { OutlineNode, OutlinePart } from "@/pages/SolutionStudio/solutionTypes"

function countOutlineTree(nodes: OutlineNode[] | null | undefined): { chapters: number; sections: number } {
  const list = nodes ?? []
  let sections = 0
  const walk = (items: OutlineNode[]) => {
    for (const n of items) {
      const kids = n.children ?? []
      sections += kids.length
      if (kids.length) walk(kids)
    }
  }
  walk(list)
  return { chapters: list.length, sections }
}

function groupOutlineByPart(nodes: OutlineNode[] | null | undefined): { biz: OutlineNode[]; tech: OutlineNode[] } {
  const biz: OutlineNode[] = []
  const tech: OutlineNode[] = []
  for (const n of nodes ?? []) {
    if (n.part === "biz") biz.push(n)
    else tech.push(n)
  }
  return { biz, tech }
}

type OutlineTreeEditorProps = {
  nodes: OutlineNode[]
  onRename: (id: string, title: string) => void
  onRemove: (id: string) => void
  onMove: (id: string, dir: -1 | 1) => void
  onAddChild: (parentId: string, depth: number) => void
  onAddRoot: () => void
  /** 标书第十三轮：顶层章「商务/技术」归属切换（方案编制页不传则不显示徽标） */
  onSetPart?: (id: string, part: OutlinePart) => void
  /** UX-v2：③大纲编制 用——点选节点后在中栏编辑（不传则保持原行为，无选中态） */
  selectedId?: string | null
  onSelect?: (id: string) => void
  /** 大纲编制页传入「大纲树」；方案编制页不传，仍显示「方案大纲」 */
  heading?: string
  description?: string
  /** 按「商务部分 / 技术部分」分组展示；不传则保持原扁平列表 */
  groupByPart?: boolean
  /** 去掉 max-h-96，让树区占满父级剩余高度并独立滚动 */
  fillHeight?: boolean
}

function NodeRow({
  node,
  depth,
  no,
  collapsed,
  onToggleCollapse,
  onRename,
  onRequestDelete,
  onMove,
  onAddChild,
  onSetPart,
  selectedId,
  onSelect,
  collapsedIds,
}: {
  node: OutlineNode
  depth: number
  no: string
  collapsed?: boolean
  onToggleCollapse?: (id: string) => void
  onRename: OutlineTreeEditorProps["onRename"]
  onRequestDelete: (id: string, title: string) => void
  onMove: OutlineTreeEditorProps["onMove"]
  onAddChild: OutlineTreeEditorProps["onAddChild"]
  onSetPart?: OutlineTreeEditorProps["onSetPart"]
  selectedId?: string | null
  onSelect?: OutlineTreeEditorProps["onSelect"]
  collapsedIds: Set<string>
}) {
  const isBiz = depth === 0 && node.part === "biz"
  const selected = selectedId === node.id
  return (
    <li>
      <div
        onClick={() => onSelect?.(node.id)}
        className={`group flex items-start gap-2 rounded-md border px-2 py-1.5 transition-colors hover:border-border hover:bg-secondary/60 ${
          selected ? "border-primary/40 bg-primary/10" : "border-transparent"
        } ${depth === 0 ? "mt-1" : ""} ${onSelect ? "cursor-pointer" : ""}`}
      >
        {node.children?.length > 0 && onToggleCollapse ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onToggleCollapse(node.id)
            }}
            aria-label={collapsed ? "展开" : "折叠"}
            className="mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
          >
            {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        ) : (
          <span className="w-5 shrink-0" />
        )}
        <span
          title={no}
          className={`min-w-[2.75rem] shrink-0 pt-1 text-right font-mono text-xs tabular-nums ${
            depth === 0 ? "font-semibold text-primary" : "text-muted-foreground"
          }`}
        >
          {no}
        </span>
        <textarea
          value={node.title}
          title={node.title}
          rows={1}
          onChange={(e) => {
            onRename(node.id, e.target.value)
            const el = e.currentTarget
            el.style.height = "auto"
            el.style.height = `${el.scrollHeight}px`
          }}
          onFocus={(e) => {
            const el = e.currentTarget
            el.style.height = "auto"
            el.style.height = `${el.scrollHeight}px`
          }}
          ref={(el) => {
            if (!el) return
            el.style.height = "auto"
            el.style.height = `${el.scrollHeight}px`
          }}
          className={`min-w-0 flex-1 resize-none overflow-hidden rounded-sm border border-transparent bg-transparent px-1.5 py-1 leading-5 text-foreground outline-none transition-colors hover:border-border focus:border-primary focus:bg-background focus:shadow-[var(--focus-ring)] ${
            depth === 0 ? "text-sm font-medium" : "text-sm"
          }`}
        />
        {depth === 0 && onSetPart && (
          <button
            type="button"
            title={isBiz ? "当前为商务骨架章（只列小节、线下填写），点击切换为技术章" : "当前为技术章（生成详细正文），点击切换为商务骨架章"}
            onClick={(e) => {
              e.stopPropagation()
              onSetPart(node.id, isBiz ? "tech" : "biz")
            }}
            className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              isBiz ? "bg-muted text-muted-foreground hover:bg-secondary" : "bg-primary/10 text-primary hover:bg-primary/20"
            }`}
          >
            {isBiz ? "商务·线下填写" : "技术"}
          </button>
        )}
        <div className="mt-0.5 flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
          <button type="button" title="上移" onClick={() => onMove(node.id, -1)} className="rounded-sm p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="下移" onClick={() => onMove(node.id, 1)} className="rounded-sm p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
          {depth < 2 && (
            <button type="button" title="添加下级" onClick={() => onAddChild(node.id, depth + 1)} className="rounded-sm p-1 text-muted-foreground hover:bg-muted hover:text-primary">
              <Plus className="h-3.5 w-3.5" />
            </button>
          )}
          <button type="button" title="删除" onClick={() => onRequestDelete(node.id, node.title)} className="rounded-sm p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive">
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      {node.children?.length > 0 && !collapsed && (
        <ul className={`${depth === 0 ? "ml-4 border-l border-border pl-2" : "ml-4"}`}>
          {node.children.map((child, i) => (
            <NodeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              no={`${no}.${i + 1}`}
              collapsed={collapsedIds.has(child.id)}
              onToggleCollapse={onToggleCollapse}
              onRename={onRename}
              onRequestDelete={onRequestDelete}
              onMove={onMove}
              onAddChild={onAddChild}
              onSetPart={onSetPart}
              selectedId={selectedId}
              onSelect={onSelect}
              collapsedIds={collapsedIds}
            />
          ))}
        </ul>
      )}
      {node.children?.length > 0 && collapsed ? (
        <span className="ml-16 text-[11px] text-muted-foreground">
          {node.children.length} 个小节已折叠
        </span>
      ) : null}
    </li>
  )
}

function TreeList({
  nodes,
  numberOf,
  collapsedIds,
  toggleCollapse,
  onRename,
  requestDelete,
  onMove,
  onAddChild,
  onSetPart,
  selectedId,
  onSelect,
}: {
  nodes: OutlineNode[]
  numberOf: (id: string) => string
  collapsedIds: Set<string>
  toggleCollapse: (id: string) => void
  onRename: OutlineTreeEditorProps["onRename"]
  requestDelete: (id: string, title: string) => void
  onMove: OutlineTreeEditorProps["onMove"]
  onAddChild: OutlineTreeEditorProps["onAddChild"]
  onSetPart?: OutlineTreeEditorProps["onSetPart"]
  selectedId?: string | null
  onSelect?: (id: string) => void
}) {
  return (
    <>
      {nodes.map((n) => (
        <NodeRow
          key={n.id}
          node={n}
          depth={0}
          no={numberOf(n.id)}
          collapsed={collapsedIds.has(n.id)}
          onToggleCollapse={toggleCollapse}
          onRename={onRename}
          onRequestDelete={requestDelete}
          onMove={onMove}
          onAddChild={onAddChild}
          onSetPart={onSetPart}
          selectedId={selectedId}
          onSelect={onSelect}
          collapsedIds={collapsedIds}
        />
      ))}
    </>
  )
}

export function OutlineTreeEditor({
  nodes,
  onRename,
  onRemove,
  onMove,
  onAddChild,
  onAddRoot,
  onSetPart,
  selectedId,
  onSelect,
  heading = "方案大纲",
  description = "可直接改名、增删、上下移动，确认后开始生成正文",
  groupByPart = false,
  fillHeight = false,
}: OutlineTreeEditorProps) {
  // 删除大纲节点（含其下级）前走模态确认，确认状态挂在顶层
  const [pendingRemoveNode, setPendingRemoveNode] = useState<{ id: string; title: string } | null>(null)
  const requestDelete = (id: string, title: string) => setPendingRemoveNode({ id, title })
  // 默认全部展开（空集合）；可折叠分组
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set())
  const toggleCollapse = (id: string) => setCollapsedIds((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const { chapters, sections } = countOutlineTree(nodes)
  const numberOf = (id: string) => {
    const idx = nodes.findIndex((n) => n.id === id)
    return String((idx >= 0 ? idx : 0) + 1)
  }
  const selectAndExpand = (id: string) => {
    onSelect?.(id)
    setCollapsedIds((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }
  const grouped = groupByPart ? groupOutlineByPart(nodes) : null
  const listClass = fillHeight ? "min-h-0 flex-1 overflow-y-auto p-3" : "max-h-96 overflow-y-auto p-3"
  return (
    <div className={`rounded-lg border border-border bg-card shadow-md ${fillHeight ? "flex h-full min-h-0 flex-col" : ""}`}>
      <div className="flex min-h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{heading}</p>
          <p className="text-xs text-muted-foreground">
            {groupByPart || fillHeight ? `${chapters} 章 · ${sections} 节${description ? " · " + description : ""}` : description}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {nodes.some((n) => n.children?.length > 0) ? (
            <button
              type="button"
              onClick={() => {
                if (collapsedIds.size > 0) {
                  setCollapsedIds(new Set())
                } else {
                  const ids = new Set<string>()
                  const walk = (list: OutlineNode[]) => {
                    for (const n of list) {
                      if (n.children?.length) {
                        ids.add(n.id)
                        walk(n.children)
                      }
                    }
                  }
                  walk(nodes)
                  setCollapsedIds(ids)
                }
              }}
              className="text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              {collapsedIds.size > 0 ? "全部展开" : "全部折叠"}
            </button>
          ) : null}
          <button
            type="button"
            onClick={onAddRoot}
            className="flex items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
          >
            <Plus className="h-3.5 w-3.5" />
            添加章
          </button>
        </div>
      </div>
      <ul className={listClass}>
        {nodes.length === 0 ? (
          <li className="rounded-md border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
            大纲为空，点右上角「添加章」手动搭建
          </li>
        ) : grouped ? (
          <>
            <li className="mb-1 px-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              商务部分 · {grouped.biz.length} 章
            </li>
            {grouped.biz.length === 0 ? (
              <li className="mb-2 rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                暂无商务章
              </li>
            ) : (
              <TreeList
                nodes={grouped.biz}
                numberOf={numberOf}
                collapsedIds={collapsedIds}
                toggleCollapse={toggleCollapse}
                onRename={onRename}
                requestDelete={requestDelete}
                onMove={onMove}
                onAddChild={onAddChild}
                onSetPart={onSetPart}
                selectedId={selectedId}
                onSelect={selectAndExpand}
              />
            )}
            <li className="mb-1 mt-3 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              技术部分 · {grouped.tech.length} 章
            </li>
            {grouped.tech.length === 0 ? (
              <li className="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                暂无技术章
              </li>
            ) : (
              <TreeList
                nodes={grouped.tech}
                numberOf={numberOf}
                collapsedIds={collapsedIds}
                toggleCollapse={toggleCollapse}
                onRename={onRename}
                requestDelete={requestDelete}
                onMove={onMove}
                onAddChild={onAddChild}
                onSetPart={onSetPart}
                selectedId={selectedId}
                onSelect={selectAndExpand}
              />
            )}
          </>
        ) : (
          <TreeList
            nodes={nodes}
            numberOf={numberOf}
            collapsedIds={collapsedIds}
            toggleCollapse={toggleCollapse}
            onRename={onRename}
            requestDelete={requestDelete}
            onMove={onMove}
            onAddChild={onAddChild}
            onSetPart={onSetPart}
            selectedId={selectedId}
            onSelect={selectAndExpand}
          />
        )}
      </ul>
      <ConfirmDialog
        open={Boolean(pendingRemoveNode)}
        onOpenChange={(o) => {
          if (!o) setPendingRemoveNode(null)
        }}
        title="删除大纲节点"
        description={pendingRemoveNode ? `确定删除「${pendingRemoveNode.title}」吗？其下级节点将一并删除，且不可恢复。` : ""}
        confirmText="删除"
        tone="danger"
        onConfirm={() => {
          if (pendingRemoveNode) onRemove(pendingRemoveNode.id)
          setPendingRemoveNode(null)
        }}
      />
    </div>
  )
}
