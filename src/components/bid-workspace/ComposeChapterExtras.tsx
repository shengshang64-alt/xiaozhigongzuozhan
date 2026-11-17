import { useEffect, useMemo, useState } from "react"
import { FileInput, Image as ImageIcon, Loader2, RotateCcw, Unlink } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { pbJsonRequest } from "@/lib/pbJson"
import {
  findCorrespondingSolutionChapter,
  type ChapterDraftMatch,
  type LinkedSolutionRef,
} from "@/pages/BidWorkspace/chapterSolutionDraft"
import { matchArchitectureMaterials } from "@/pages/MaterialLibrary/architectureMatch"
import type { MaterialItem } from "@/pages/MaterialLibrary/materialTypes"
import type { SolutionRecord } from "@/pages/SolutionStudio/solutionTypes"

/** 正文页头：如实显示关联商机 / 方案，没有就写未关联 */
export function ComposeLinkMeta({
  opportunityName,
  solution,
}: {
  opportunityName: string
  solution: LinkedSolutionRef | null
}) {
  const opp = opportunityName.trim()
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span>
        关联商机{" "}
        <b className="font-medium text-card-foreground">{opp || "未关联"}</b>
      </span>
      <span>
        关联方案{" "}
        <b className="font-medium text-card-foreground">{solution?.name || "未关联"}</b>
      </span>
    </p>
  )
}

type DraftPreview = {
  solutionName: string
  match: ChapterDraftMatch | null
  reason?: string
}

export function ImportChapterDraftButton({
  solution,
  chapterTitle,
  currentContent,
  locked,
  onApply,
  onUndo,
  canUndo,
}: {
  solution: LinkedSolutionRef | null
  chapterTitle: string
  currentContent: string
  locked: boolean
  onApply: (content: string) => void
  onUndo: () => void
  canUndo: boolean
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<DraftPreview | null>(null)
  const hasBody = currentContent.trim().length > 0

  const loadPreview = async () => {
    if (locked) return
    if (!solution) {
      toast.info("当前项目未关联方案，无法引入对应章底稿")
      return
    }
    if (!chapterTitle.trim()) {
      toast.error("请先选中要引入底稿的章节")
      return
    }
    setBusy(true)
    setOpen(true)
    setPreview(null)
    try {
      const sol = await pbJsonRequest<SolutionRecord>(`/api/solutions/${encodeURIComponent(solution.id)}`)
      const match = findCorrespondingSolutionChapter(chapterTitle, sol.chapters ?? [])
      setPreview({
        solutionName: sol.solution_name || solution.name,
        match,
        reason: match ? undefined : "方案中没有与本章标题对应的章节",
      })
    } catch {
      setPreview({ solutionName: solution.name, match: null, reason: "方案读取失败，请稍后重试" })
      toast.error("方案读取失败，未改写本章正文")
    } finally {
      setBusy(false)
    }
  }

  const apply = (replace: boolean) => {
    const content = preview?.match?.content?.trim() ?? ""
    if (!preview?.match) return
    if (!content) {
      toast.info("对应章尚无底稿，未写入")
      return
    }
    if (hasBody && !replace) return
    onApply(content)
    setOpen(false)
    toast.success(replace ? "已用方案对应章底稿替换本章，可撤销" : "已引入方案对应章底稿，可撤销")
  }

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={locked}
        title={locked ? "已归档项目为只读" : "只引入与当前章对应的方案底稿；已有正文默认不覆盖"}
        onClick={() => void loadPreview()}
        className="h-7 border-border text-xs text-card-foreground hover:border-primary hover:text-primary"
      >
        <FileInput className="mr-1 h-3.5 w-3.5" />
        引入方案对应章节底稿
      </Button>
      {canUndo && (
        <Button size="sm" variant="ghost" onClick={onUndo} className="h-7 px-2 text-xs text-muted-foreground">
          <RotateCcw className="mr-1 h-3 w-3" />
          撤销引入
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg rounded-2xl border-border bg-card shadow-lg">
          <DialogHeader>
            <DialogTitle className="text-foreground">引入方案对应章节底稿</DialogTitle>
            <DialogDescription>
              只引入与「{chapterTitle || "当前章"}」对应的那一章；已有正文默认不覆盖，需确认才替换。
            </DialogDescription>
          </DialogHeader>
          {busy || !preview ? (
            <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在对照关联方案…
            </p>
          ) : !preview.match ? (
            <p className="py-4 text-sm text-muted-foreground">{preview.reason || "没有对应章节"}</p>
          ) : (
            <div className="space-y-2 text-sm">
              <p>
                方案「{preview.solutionName}」· 对应章「{preview.match.title}」
                <span className="ml-1 text-xs text-muted-foreground">（{preview.match.reason}）</span>
              </p>
              {preview.match.content ? (
                <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-2 text-xs leading-relaxed text-card-foreground">
                  {preview.match.content.slice(0, 800)}
                  {preview.match.content.length > 800 ? "…" : ""}
                </pre>
              ) : (
                <p className="text-muted-foreground">对应章尚无底稿，不会写入。</p>
              )}
              {hasBody && preview.match.content && (
                <p className="rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 text-xs text-card-foreground">
                  本章已有正文，默认不覆盖。只有确认替换才会写入。
                </p>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              关闭
            </Button>
            {preview?.match?.content && !hasBody && (
              <Button onClick={() => apply(false)} disabled={busy}>
                引入底稿
              </Button>
            )}
            {preview?.match?.content && hasBody && (
              <Button
                variant="outline"
                className="border-destructive/40 text-destructive hover:bg-destructive/10"
                onClick={() => apply(true)}
                disabled={busy}
              >
                确认替换本章正文
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** 右栏「插入本章架构图」：只匹配在用 01_架构图，没有就说明没有，不抓网图 */
export function ChapterArchitectureInsert({
  chapterTitle,
  keywords,
  canInsert,
  locked,
  busy,
  onInsert,
  onUndo,
  canUndo,
}: {
  chapterTitle: string
  keywords: string
  canInsert: boolean
  locked: boolean
  busy?: boolean
  onInsert: (materialId: string, name: string) => void
  onUndo: () => void
  canUndo: boolean
}) {
  const [items, setItems] = useState<MaterialItem[] | null>(null)
  const [error, setError] = useState("")

  useEffect(() => {
    let cancelled = false
    setError("")
    void (async () => {
      try {
        const data = await pbJsonRequest<{ items?: MaterialItem[] }>("/api/materials?perPage=200&mode=meta")
        if (!cancelled) setItems(data.items ?? [])
      } catch {
        if (!cancelled) {
          setItems([])
          setError("素材库读取失败")
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const picks = useMemo(
    () => matchArchitectureMaterials({ title: chapterTitle, keywords }, items ?? [], 5),
    [chapterTitle, keywords, items],
  )

  return (
    <div className="mb-3 rounded-lg border border-border bg-card p-2.5">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <ImageIcon className="h-3.5 w-3.5 text-primary" />
        插入本章架构图
      </p>
      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
        按章节标题匹配素材库在用的 01_架构图，不含截图、资质、氛围图或网络图库。
      </p>
      {items == null ? (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" />
          正在对照本地架构库…
        </p>
      ) : error ? (
        <p className="mt-2 text-xs text-muted-foreground">{error}，未插入任何图。</p>
      ) : picks.length === 0 ? (
        <p className="mt-2 flex items-start gap-1 text-xs text-muted-foreground">
          <Unlink className="mt-0.5 h-3 w-3 shrink-0" />
          没有与本章匹配的在用架构图。不编造、不抓网图。
        </p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {picks.map((p) => (
            <li key={p.item.id} className="flex items-start justify-between gap-2 rounded-md border border-border/70 px-2 py-1.5">
              <span className="min-w-0">
                <span className="block truncate text-xs font-medium text-card-foreground">{p.item.name}</span>
                <span className="text-[10.5px] text-muted-foreground">本地 01_架构图</span>
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={!canInsert || locked || busy}
                title={!canInsert || locked ? "请先选中技术章" : "插入本章，可撤销"}
                onClick={() => onInsert(p.item.id, p.item.name)}
                className="h-6 shrink-0 px-2 text-[11px]"
              >
                插入本章
              </Button>
            </li>
          ))}
        </ul>
      )}
      {canUndo && (
        <Button size="sm" variant="ghost" onClick={onUndo} className="mt-1.5 h-6 px-2 text-[11px] text-muted-foreground">
          <RotateCcw className="mr-1 h-3 w-3" />
          撤销插入
        </Button>
      )}
    </div>
  )
}
