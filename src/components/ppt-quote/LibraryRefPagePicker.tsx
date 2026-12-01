// 大纲确认 · 从本机共享库页级索引挑选参考页（2026-12-01）
// 按场景文件分组展示；母版只作为版式，不混进内容场景。
// 只做参考页来源，不写入素材库，不接生图。资质/人物/案例页给出软提示。

import { useEffect, useMemo, useState } from "react"
import { Loader2, RefreshCw, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { OutlineRefPageZ } from "@/pages/PptQuote/deckSchema"
import {
  libraryThumbUrl,
  probeLibraryIndex,
  requestLibraryIndexRebuild,
  searchLibraryIndex,
  type LibraryIndexFacet,
  type LibraryIndexPage,
} from "@/pages/PptQuote/deckLibraryIndex"

function sceneGroupKey(item: LibraryIndexPage): string {
  const kind = item.sceneKind || item.fileKind
  if (kind === "template" || kind === "training") return `__${kind}__:${item.fileName}`
  return item.sceneId || item.fileName
}

function sceneGroupLabel(item: LibraryIndexPage): string {
  const kind = item.sceneKind || item.fileKind
  if (kind === "template" || kind === "training") {
    return `母版/版式（请勿当内容场景） · ${item.fileName}`
  }
  return `${item.sceneLabel || item.chapterLabel || "未分组"} · ${item.fileName}`
}

export function LibraryRefPagePicker({
  onPick,
  onCancel,
  disabledIds = [],
  preferredSceneId,
}: {
  onPick: (page: OutlineRefPageZ, meta: LibraryIndexPage) => void
  onCancel: () => void
  disabledIds?: string[]
  preferredSceneId?: string
}) {
  const [q, setQ] = useState("")
  const [scene, setScene] = useState(preferredSceneId ?? "")
  const [layoutTag, setLayoutTag] = useState("")
  const [year, setYear] = useState("")
  const [hint, setHint] = useState("正在探测索引…")
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const [pages, setPages] = useState<LibraryIndexPage[]>([])
  const [facets, setFacets] = useState<Record<string, LibraryIndexFacet[]>>({})
  const [notice, setNotice] = useState<string | null>(null)

  async function load(next?: { q?: string; scene?: string; layoutTag?: string; year?: string }) {
    setLoading(true)
    const probe = await probeLibraryIndex()
    setReady(probe.ready)
    if (!probe.ok || !probe.ready) {
      setHint(probe.hint)
      setPages([])
      setLoading(false)
      return
    }
    const res = await searchLibraryIndex({
      q: next?.q ?? q,
      scene: next?.scene ?? scene,
      layoutTag: next?.layoutTag ?? layoutTag,
      year: next?.year ?? year,
      fileKind: "content",
      limit: 80,
    })
    if (!res.ok) {
      setHint(res.reason)
      setPages([])
      setLoading(false)
      return
    }
    setHint(`共 ${res.pageCount} 页，本次列出 ${res.returned} 页`)
    setPages(res.pages)
    setFacets(res.facets)
    setLoading(false)
  }

  useEffect(() => {
    void load({ scene: preferredSceneId ?? scene })
    // 初次只跑一次；后续由按钮/筛选触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const sceneOptions = useMemo(() => facets.scene ?? [], [facets])
  const layoutOptions = useMemo(() => facets.layoutTag ?? [], [facets])
  const yearOptions = useMemo(() => facets.year ?? [], [facets])

  const groups = useMemo(() => {
    const map = new Map<string, { key: string; label: string; pages: LibraryIndexPage[] }>()
    for (const item of pages) {
      const key = sceneGroupKey(item)
      const cur = map.get(key) ?? { key, label: sceneGroupLabel(item), pages: [] }
      cur.pages.push(item)
      map.set(key, cur)
    }
    return [...map.values()]
  }, [pages])

  function pick(item: LibraryIndexPage) {
    if (disabledIds.includes(item.id)) return
    onPick(
      {
        id: item.id,
        source: "library-index",
        title: item.title,
        sourceFile: item.fileName,
        pageNo: item.pageNo,
        layoutTag: item.layoutTag,
        year: item.year ?? undefined,
      },
      item,
    )
  }

  return (
    <div className="space-y-2 rounded-md border border-border bg-card p-2.5" data-testid="library-ref-picker">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative min-w-[12rem] flex-1">
          <Search className="pointer-events-none absolute left-1.5 top-1.5 h-3.5 w-3.5 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void load({ q })
            }}
            aria-label="检索参考页"
            placeholder="按标题或场景文件检索"
            className="h-7 w-full rounded border border-border bg-background pl-6 pr-2 text-[11px]"
          />
        </div>
        <select
          aria-label="按场景文件筛选"
          value={scene}
          onChange={(e) => {
            setScene(e.target.value)
            void load({ scene: e.target.value })
          }}
          className="h-7 rounded border border-border bg-background px-1 text-[11px]"
        >
          <option value="">全部场景文件</option>
          {sceneOptions.map((c) => (
            <option key={String(c.value)} value={String(c.value)}>
              {c.label ?? c.value}（{c.n}）
            </option>
          ))}
        </select>
        <select
          aria-label="按版式筛选"
          value={layoutTag}
          onChange={(e) => {
            setLayoutTag(e.target.value)
            void load({ layoutTag: e.target.value })
          }}
          className="h-7 rounded border border-border bg-background px-1 text-[11px]"
        >
          <option value="">全部版式</option>
          {layoutOptions.map((c) => (
            <option key={String(c.value)} value={String(c.value)}>
              {c.value}（{c.n}）
            </option>
          ))}
        </select>
        <select
          aria-label="按年份筛选"
          value={year}
          onChange={(e) => {
            setYear(e.target.value)
            void load({ year: e.target.value })
          }}
          className="h-7 rounded border border-border bg-background px-1 text-[11px]"
        >
          <option value="">全部年份</option>
          {yearOptions.map((c) => (
            <option key={String(c.value)} value={String(c.value)}>
              {c.value}（{c.n}）
            </option>
          ))}
        </select>
        <Button type="button" size="sm" variant="outline" onClick={() => void load({ q })} disabled={loading}>
          检索
        </Button>
      </div>
      <p className="text-[10px] leading-relaxed text-muted-foreground">
        {loading ? "正在加载索引…" : hint}
        按场景文件分组列出。选中的页只作为大纲参考页，不会写入素材库，也不会按该页搜图或生图。
      </p>
      {!ready && !loading ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted/40 px-2 py-2 text-[11px] text-muted-foreground">
          <span>本机还没有可用的页级索引。</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="gap-1"
            onClick={async () => {
              const r = await requestLibraryIndexRebuild()
              setNotice(r.ok ? "已开始重建索引，请稍后再点检索。" : r.reason || "无法启动重建")
            }}
          >
            <RefreshCw className="h-3 w-3" />
            重建索引
          </Button>
        </div>
      ) : null}
      {notice ? <p className="text-[10px] text-muted-foreground">{notice}</p> : null}
      {loading ? (
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          加载中
        </p>
      ) : (
        <div className="max-h-80 space-y-3 overflow-auto">
          {groups.map((group) => (
            <section key={group.key}>
              <p className="mb-1 text-[10px] font-medium text-foreground" data-testid="library-scene-group">
                {group.label}
              </p>
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {group.pages.map((item) => {
                  const taken = disabledIds.includes(item.id)
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        disabled={taken}
                        onClick={() => pick(item)}
                        className="flex h-full w-full flex-col overflow-hidden rounded-md border border-border bg-background text-left hover:border-primary/50 disabled:opacity-40"
                        data-testid="library-ref-card"
                      >
                        <div className="aspect-video bg-muted">
                          {item.hasThumb ? (
                            <img src={libraryThumbUrl(item.id)} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <div className="flex h-full items-center justify-center text-[10px] text-muted-foreground">无缩略图</div>
                          )}
                        </div>
                        <div className="space-y-0.5 p-1.5">
                          <p className="line-clamp-2 text-[11px] font-medium text-foreground">{item.title}</p>
                          <p className="text-[10px] text-muted-foreground">
                            第 {item.pageNo} 页 · {item.layoutTag}
                            {item.year ? ` · ${item.year}` : ""}
                          </p>
                          {item.warnings.map((w) => (
                            <p key={w} className="text-[10px] leading-relaxed text-warning">
                              {w}
                            </p>
                          ))}
                          {taken ? <p className="text-[10px] text-muted-foreground">已挂到本页</p> : null}
                        </div>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
      {!loading && ready && pages.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">没有符合条件的参考页。</p>
      ) : null}
      <div className="flex items-center justify-end gap-1.5 pt-1">
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          取消
        </Button>
      </div>
    </div>
  )
}
