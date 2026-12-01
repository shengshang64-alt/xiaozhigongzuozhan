// ---------------------------------------------------------------------------
// PPT 大纲确认面板（2026-10-30 补齐 3-d，四步向导第 4 步）
//
// 需求：「用户确认/编辑大纲后，才能逐页生成或搜索图片，避免无效调用。」
//
// 这个面板让用户在**花钱逐页生成之前**看到并修改：
//   · 每页标题（必须是结论句）
//   · 页面类型 kind（决定用哪个渲染器与模板版式）
//   · 页面顺序（上下移动 / 删除）
//   · 每页引用了哪些素材（可查看原文片段）
//   · 每页按场景文件自动抽取的现成参考页（用户可增删/改选；匹配不到则标「缺现成页」，不编造）
//
// 关键取舍：**不在这里做内容编辑**——那属于生成后的「逐页精修」阶段。
// 大纲阶段只解决"结构对不对"，这正是最高杠杆的干预点（结构错则整册返工）。
// ---------------------------------------------------------------------------

import { useMemo, useState } from "react"
import { AlertTriangle, ArrowDown, ArrowUp, BookOpen, FileText, Loader2, Sparkles, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { KIND_LABEL, SLIDE_KINDS, type SlideKindZ, activeRefPage, type OutlineRefPageZ } from "@/pages/PptQuote/deckSchema"
import { ROLE_LABEL_CN } from "@/pages/PptQuote/deckSchema"
import type { SlidePlan } from "@/pages/PptQuote/pptQuoteTypes"
import type { DeckFillMode } from "@/pages/PptQuote/deckFillMode"
import { FillModePicker } from "./FillModePicker"
import { LibraryRefPagePicker } from "./LibraryRefPagePicker"
// P0-2：大纲确认时预览页型配额达标情况（与 enforceOutlineKindQuota 同源口径，改一处生效）
import { kindQuotaFor } from "@/pages/PptQuote/deckOutlineQuota"
// P0-2：同主题相邻纯文字页的「建议合并」只读提示（不自动合并）
import { mergeSuggestionsSummary, suggestMergeCandidates } from "@/pages/PptQuote/deckMergeSuggestions"

export function DeckOutlineStep({
  outline,
  onChange,
  onGenerate,
  fillMode = null,
  onFillModeChange,
  onBack,
  generating,
  progress,
}: {
  outline: SlidePlan[]
  onChange: (next: SlidePlan[]) => void
  onGenerate: () => void
  fillMode?: DeckFillMode | null
  onFillModeChange?: (mode: DeckFillMode) => void
  onBack: () => void
  generating: boolean
  progress: string
}) {
  const [expanded, setExpanded] = useState<number | null>(null)
  const [editingRef, setEditingRef] = useState<number | null>(null)
  const [pickerFor, setPickerFor] = useState<number | null>(null)
  const [replaceActive, setReplaceActive] = useState(false)
  const [refDraft, setRefDraft] = useState({ title: "", pageNo: "", sourceFile: "", note: "" })

  const stats = useMemo(() => {
    const kinds = new Map<string, number>()
    for (const p of outline) kinds.set(p.kind, (kinds.get(p.kind) ?? 0) + 1)
    const withRefs = outline.filter((p) => p.sourceRefs?.length).length
    const withRefPages = outline.filter((p) => (p.refPages?.length ?? 0) > 0).length
    const matchedScenes = outline.filter((p) => p.libraryScene?.status === "matched").length
    const missingScenes = outline.filter((p) => p.libraryScene?.status === "missing" || p.libraryScene?.status === "unavailable").length
    // 名词短语标题（缺结论感）——给个轻提示，不阻断
    const nounish = outline.filter((p) => /(背景|概述|简介|介绍|方案|架构|总结|说明|现状|需求)$/.test(p.title)).length
    return { kinds: Array.from(kinds.entries()), withRefs, withRefPages, matchedScenes, missingScenes, nounish }
  }, [outline])

  // P0-2：页型配额预览——与 enforceOutlineKindQuota / kindQuotaRuleText 同源（kindQuotaFor）。
  // 口径：内容页 = 总页数扣掉封面/目录/章节/结尾；data = kpi/table/chart 合并计数。
  // 让用户在确认大纲时就看到「架构/流程/对照还差几页、纯文字超了几页」，而不是生成后才发现。
  const quota = useMemo(() => {
    const q = kindQuotaFor(outline.length)
    let architecture = 0
    let flow = 0
    let data = 0
    let bullets = 0
    for (const p of outline) {
      switch (p.kind) {
        case "architecture":
          architecture += 1
          break
        case "flow":
          flow += 1
          break
        case "kpi":
        case "table":
        case "chart":
          data += 1
          break
        case "bullets":
          bullets += 1
          break
        default:
          break
      }
    }
    const items = [
      { label: "分层架构", have: architecture, need: q.architectureMin },
      { label: "流程/分期", have: flow, need: q.flowMin },
      { label: "KPI/对照", have: data, need: q.dataMin },
      { label: "纯文字", have: bullets, need: q.bulletsMax, isMax: true },
    ]
    const unmet = items.filter((x) => (x.isMax ? x.have > x.need : x.have < x.need))
    return { items, unmet, allOk: unmet.length === 0 }
  }, [outline])

  // P0-2：纯文字超额时给「相邻同主题页合并」的只读建议——页型达标率的根治项是合并同主题页，
  // 但合并要删页，只提示不自动做；页面上有现成的删除按钮，用户看完理由自己动手。
  const mergeHints = useMemo(() => suggestMergeCandidates(outline), [outline])

  function move(i: number, dir: -1 | 1) {
    const j = i + dir
    if (j < 0 || j >= outline.length) return
    const next = outline.slice()
    ;[next[i], next[j]] = [next[j], next[i]]
    onChange(next)
  }

  function remove(i: number) {
    if (outline.length <= 1) return
    onChange(outline.filter((_, k) => k !== i))
  }

  function setTitle(i: number, title: string) {
    const next = outline.slice()
    next[i] = { ...next[i], title }
    onChange(next)
  }

  function setKind(i: number, kind: SlideKindZ) {
    const next = outline.slice()
    next[i] = { ...next[i], kind }
    onChange(next)
  }

  function openRefEditor(i: number, prefill?: OutlineRefPageZ, replace = false) {
    setPickerFor(null)
    setReplaceActive(replace || Boolean(prefill))
    setEditingRef(i)
    setRefDraft({
      title: prefill?.title ?? "",
      pageNo: prefill?.pageNo ? String(prefill.pageNo) : "",
      sourceFile: prefill?.sourceFile ?? "",
      note: prefill?.note ?? "",
    })
  }

  function openLibraryPicker(i: number, replace = false) {
    setEditingRef(null)
    setReplaceActive(replace)
    setPickerFor(i)
  }

  function upsertRefPage(i: number, ref: OutlineRefPageZ, mode: "add" | "replace") {
    const next = outline.slice()
    const current = next[i].refPages ?? []
    const withoutDup = current.filter((p) => p.id !== ref.id)
    let refPages: OutlineRefPageZ[]
    if (mode === "replace") {
      const activeId = next[i].activeRefPageId
      refPages = [ref, ...withoutDup.filter((p) => p.id !== activeId)].slice(0, 3)
    } else {
      refPages = [...withoutDup, ref].slice(0, 3)
    }
    next[i] = { ...next[i], refPages, activeRefPageId: ref.id }
    onChange(next)
    setEditingRef(null)
    setPickerFor(null)
  }

  function commitRefPage(i: number) {
    const title = refDraft.title.trim()
    if (!title) return
    const pageNo = Number(refDraft.pageNo)
    const ref: OutlineRefPageZ = {
      id: `ref-${Date.now().toString(36)}`,
      source: "manual",
      title: title.slice(0, 200),
      ...(refDraft.sourceFile.trim() ? { sourceFile: refDraft.sourceFile.trim().slice(0, 400) } : {}),
      ...(Number.isFinite(pageNo) && pageNo >= 1 ? { pageNo: Math.min(500, Math.round(pageNo)) } : {}),
      ...(refDraft.note.trim() ? { note: refDraft.note.trim().slice(0, 200) } : {}),
    }
    upsertRefPage(i, ref, replaceActive ? "replace" : "add")
  }

  function clearRefPage(i: number, id?: string) {
    const next = outline.slice()
    const current = next[i].refPages ?? []
    const refPages = id ? current.filter((p) => p.id !== id) : []
    const copy = { ...next[i] }
    if (refPages.length) {
      const active = refPages.some((p) => p.id === copy.activeRefPageId) ? copy.activeRefPageId : refPages[0].id
      next[i] = { ...copy, refPages, activeRefPageId: active }
    } else {
      delete copy.refPages
      delete copy.activeRefPageId
      next[i] = copy
    }
    onChange(next)
    if (editingRef === i) setEditingRef(null)
    if (pickerFor === i) setPickerFor(null)
  }

  function setActiveRef(i: number, id: string) {
    const next = outline.slice()
    next[i] = { ...next[i], activeRefPageId: id }
    onChange(next)
  }

  return (
    <div className="space-y-3">
      {/* 概览 */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">共 {outline.length} 页</span>
        {stats.kinds.map(([k, n]) => (
          <span key={k}>
            {KIND_LABEL[k as SlideKindZ] ?? k} {n}
          </span>
        ))}
        {stats.withRefs > 0 && (
          <span className="flex items-center gap-1 text-primary">
            <BookOpen className="h-3 w-3" />
            {stats.withRefs} 页有素材引用
          </span>
        )}
        {stats.withRefPages > 0 && (
          <span className="flex items-center gap-1 text-primary">
            <FileText className="h-3 w-3" />
            {stats.withRefPages} 页已挂参考页
          </span>
        )}
        {stats.matchedScenes > 0 && (
          <span data-testid="outline-scene-matched-count">{stats.matchedScenes} 页已匹配场景文件</span>
        )}
        {stats.missingScenes > 0 && (
          <span className="text-warning" data-testid="outline-scene-missing-count">
            {stats.missingScenes} 页缺现成页
          </span>
        )}
      </div>
      {outline.some((p) => p.libraryScene) ? (
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          已按场景文件抽取现成页作为生成起点，可增删或改选后再点「确认大纲」。未命中的页会标明「缺现成页」，不会编造抽到了哪一页。
        </p>
      ) : null}

      {/* P0-2：页型配额预览——确认大纲时就知道还差什么页型，可就地用页型下拉调整。
          与生成后的确定性校正（enforceOutlineKindQuota）同一套配额口径。 */}
      {outline.length > 0 && (
        <div
          data-quota-preview
          className={`rounded-md border px-3 py-2 text-[11px] leading-relaxed ${
            quota.allOk ? "border-primary/40 bg-primary/5" : "border-warning/40 bg-warning/5"
          }`}
        >
          <p className="font-medium text-foreground">
            页型配额{quota.allOk ? "：达标，可生成" : "：未达标，建议就地调整页型下拉"}
          </p>
          <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground">
            {quota.items.map((x) => (
              <span key={x.label}>
                {x.label}{" "}
                <span className={x.isMax ? (x.have > x.need ? "text-warning" : "") : x.have < x.need ? "text-warning" : ""}>
                  {x.have}/{x.isMax ? `≤${x.need}` : `≥${x.need}`}
                </span>
              </span>
            ))}
          </p>
          {quota.unmet.length ? (
            <p className="mt-0.5 text-muted-foreground">
              缺口：{quota.unmet.map((x) => `${x.label}（${x.isMax ? `超 ${x.have - x.need} 页` : `差 ${x.need - x.have} 页`}）`).join("、")}。
              架构/流程页可在下方把对应页的页型下拉改成 architecture / flow；没有素材依据的数字不要硬凑。
            </p>
          ) : null}
          {mergeHints.length ? (
            <p className="mt-1 flex items-start gap-1 text-muted-foreground" data-testid="merge-suggestions">
              <span className="shrink-0 font-medium text-foreground">建议合并：</span>
              <span className="min-w-0 flex-1">
                {mergeSuggestionsSummary(mergeHints)}。合并后用每页的「删除页」按钮删掉多余那页——只提示、不自动合并删页。
              </span>
            </p>
          ) : null}
        </div>
      )}

      {stats.nounish > 0 && (
        <p className="flex items-start gap-1.5 rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-[11px] text-warning">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          有 {stats.nounish} 页标题偏名词标签（如「方案介绍」）。建议改成结论句，听众 3 秒就能读懂观点。
        </p>
      )}

      {/* 页面列表 */}
      <ul className="divide-y divide-border/60 rounded-md border border-border/60">
        {outline.map((p, i) => {
          const ref = activeRefPage(p)
          return (
          <li
            key={p.id || i}
            className="px-3 py-2"
            data-testid={p.gap || /缺项/.test(p.title) ? "ppt-outline-gap-page" : "ppt-outline-page"}
            data-gap={p.gap || /缺项/.test(p.title) ? "true" : "false"}
          >
            <div className="flex items-start gap-2">
              <span className="mt-1 w-6 shrink-0 text-center text-[11px] font-mono text-muted-foreground">{i + 1}</span>
              <div className="min-w-0 flex-1 space-y-1">
                <input
                  value={p.title}
                  onChange={(e) => setTitle(i, e.target.value)}
                  className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 text-sm text-foreground hover:border-border focus:border-primary focus:bg-background focus-visible:outline-none"
                  aria-label={`第 ${i + 1} 页标题`}
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    value={p.kind}
                    onChange={(e) => setKind(i, e.target.value as SlideKindZ)}
                    className="rounded border border-border bg-background px-1 py-0.5 text-[11px] text-foreground"
                    aria-label={`第 ${i + 1} 页类型`}
                  >
                    {SLIDE_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {KIND_LABEL[k]}
                      </option>
                    ))}
                  </select>
                  {p.role && <span className="badge-neutral text-[10px]">{ROLE_LABEL_CN[p.role]}</span>}
                  {p.gap || /缺项/.test(p.title) ? (
                    <span className="rounded-md border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive">
                      缺项
                    </span>
                  ) : null}
                  {p.sourceRefs?.length ? (
                    <button
                      type="button"
                      onClick={() => setExpanded(expanded === i ? null : i)}
                      className="flex items-center gap-1 rounded px-1 text-[10px] text-primary hover:bg-primary/10"
                    >
                      <BookOpen className="h-3 w-3" />
                      引用 {p.sourceRefs.length} 处
                    </button>
                  ) : null}
                  {p.intent && <span className="truncate text-[10px] text-muted-foreground">{p.intent}</span>}
                </div>
                {/* 素材引用展开 */}
                {expanded === i && p.sourceRefs?.length ? (
                  <ul className="mt-1 space-y-1 rounded bg-muted/50 p-2">
                    {p.sourceRefs.map((r) => (
                      <li key={r.chunkId} className="text-[10px] leading-relaxed text-muted-foreground">
                        <span className="flex items-center gap-1 font-medium text-foreground">
                          <FileText className="h-2.5 w-2.5" />
                          {r.materialName || r.chunkId}
                        </span>
                        <span className="line-clamp-2">{r.excerpt}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {/* 参考页：确认大纲时可挂/替换，生成时只借鉴版式，不接入生图 */}
                <div className="mt-1 space-y-1" data-testid="outline-ref-page">
                  {p.libraryScene?.status === "matched" ? (
                    <p className="text-[10px] text-muted-foreground" data-testid="outline-scene-status">
                      场景：{p.libraryScene.sceneLabel || "已匹配"}
                      {p.libraryScene.fileName ? `（${p.libraryScene.fileName}）` : ""}
                    </p>
                  ) : p.libraryScene?.status === "unavailable" ? (
                    <p className="text-[10px] text-warning" data-testid="outline-scene-status">
                      缺现成页（共享库暂不可用，未抽到现成页）
                    </p>
                  ) : p.libraryScene?.status === "missing" ? (
                    <p className="text-[10px] text-warning" data-testid="outline-scene-status">
                      缺现成页
                      {p.libraryScene.sceneLabel
                        ? `（未在「${p.libraryScene.sceneLabel}」中抽到合适页）`
                        : "（未匹配到场景文件）"}
                    </p>
                  ) : null}
                  {(p.refPages?.length ?? 0) > 0 ? (
                    <ul className="space-y-1">
                      {(p.refPages ?? []).map((item) => {
                        const isActive = (p.activeRefPageId ?? ref?.id) === item.id
                        return (
                          <li key={item.id} className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                            <span className={isActive ? "font-medium text-foreground" : ""}>
                              参考页：{item.title}
                              {item.pageNo ? ` · 第 ${item.pageNo} 页` : ""}
                            </span>
                            <span className="rounded bg-muted px-1 py-0.5">{item.source === "library-index" ? "共享库" : "手动"}</span>
                            {isActive ? <span className="rounded bg-primary/10 px-1 py-0.5 text-primary">当前采用</span> : (
                              <button type="button" onClick={() => setActiveRef(i, item.id)} className="rounded px-1 text-primary hover:bg-primary/10">
                                设为当前
                              </button>
                            )}
                            <button type="button" onClick={() => clearRefPage(i, item.id)} className="rounded px-1 hover:bg-destructive/10 hover:text-destructive">
                              移除
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(p.refPages?.length ?? 0) < 3 ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openRefEditor(i)}
                          className="rounded px-1 text-[10px] text-primary hover:bg-primary/10"
                        >
                          {(p.refPages?.length ?? 0) ? "再挂参考页" : "挂参考页"}
                        </button>
                        <button
                          type="button"
                          onClick={() => openLibraryPicker(i)}
                          className="rounded px-1 text-[10px] text-primary hover:bg-primary/10"
                        >
                          从共享库索引选择
                        </button>
                      </>
                    ) : (
                      <span className="text-[10px] text-muted-foreground">本页已挂满 3 条候选参考页</span>
                    )}
                    {ref ? (
                      <>
                        <button type="button" onClick={() => openRefEditor(i, ref, true)} className="rounded px-1 text-[10px] text-primary hover:bg-primary/10">
                          手动替换当前
                        </button>
                        <button type="button" onClick={() => openLibraryPicker(i, true)} className="rounded px-1 text-[10px] text-primary hover:bg-primary/10">
                          用共享库页替换当前
                        </button>
                        <button type="button" onClick={() => clearRefPage(i)} className="rounded px-1 text-[10px] text-muted-foreground hover:bg-destructive/10 hover:text-destructive">
                          清除参考页
                        </button>
                      </>
                    ) : null}
                  </div>
                  {pickerFor === i ? (
                    <LibraryRefPagePicker
                      disabledIds={(p.refPages ?? []).map((x) => x.id)}
                      preferredSceneId={p.libraryScene?.sceneId ?? undefined}
                      onPick={(page) => upsertRefPage(i, page, replaceActive ? "replace" : "add")}
                      onCancel={() => setPickerFor(null)}
                    />
                  ) : null}
                  {editingRef === i ? (
                    <div className="space-y-1.5 rounded-md border border-border bg-muted/40 p-2">
                      <p className="text-[10px] leading-relaxed text-muted-foreground">
                        也可改从共享库索引选择。手填时请只写参考页标题与页码。生成时只借鉴版式与叙述结构，不会搬用原页中的机构名或数据，也不会按参考页搜图或生图。
                      </p>
                      <label className="block">
                        <span className="mb-0.5 block text-[10px] text-muted-foreground">来源</span>
                        <select
                          value="manual"
                          onChange={(e) => {
                            if (e.target.value === "library-index") openLibraryPicker(i, replaceActive)
                          }}
                          className="h-7 w-full rounded border border-border bg-background px-1.5 text-[11px]"
                          aria-label="参考页来源"
                        >
                          <option value="manual">手动指定</option>
                          <option value="library-index">从共享库索引选择</option>
                        </select>
                      </label>
                      <label className="block">
                        <span className="mb-0.5 block text-[10px] text-muted-foreground">参考页标题 *</span>
                        <input
                          value={refDraft.title}
                          onChange={(e) => setRefDraft((d) => ({ ...d, title: e.target.value }))}
                          aria-label="参考页标题"
                          className="h-7 w-full rounded border border-border bg-background px-1.5 text-[11px]"
                          placeholder="如：总体架构示意页"
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <label className="block">
                          <span className="mb-0.5 block text-[10px] text-muted-foreground">源文件页码</span>
                          <input
                            type="number"
                            min={1}
                            max={500}
                            value={refDraft.pageNo}
                            onChange={(e) => setRefDraft((d) => ({ ...d, pageNo: e.target.value }))}
                            aria-label="源文件页码"
                            className="h-7 w-full rounded border border-border bg-background px-1.5 text-[11px]"
                            placeholder="选填"
                          />
                        </label>
                        <label className="block">
                          <span className="mb-0.5 block text-[10px] text-muted-foreground">源文件名</span>
                          <input
                            value={refDraft.sourceFile}
                            onChange={(e) => setRefDraft((d) => ({ ...d, sourceFile: e.target.value }))}
                            aria-label="源文件名"
                            className="h-7 w-full rounded border border-border bg-background px-1.5 text-[11px]"
                            placeholder="选填"
                          />
                        </label>
                      </div>
                      <label className="block">
                        <span className="mb-0.5 block text-[10px] text-muted-foreground">备注</span>
                        <input
                          value={refDraft.note}
                          onChange={(e) => setRefDraft((d) => ({ ...d, note: e.target.value }))}
                          aria-label="参考页备注"
                          className="h-7 w-full rounded border border-border bg-background px-1.5 text-[11px]"
                          placeholder="选填，如：只借鉴分层版式"
                        />
                      </label>
                      <div className="flex items-center gap-1.5 pt-0.5">
                        <Button type="button" size="sm" onClick={() => commitRefPage(i)} disabled={!refDraft.title.trim()}>
                          确认挂接
                        </Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => setEditingRef(null)}>
                          取消
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
              {/* 操作 */}
              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                  aria-label="上移"
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => move(i, 1)}
                  disabled={i === outline.length - 1}
                  className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                  aria-label="下移"
                >
                  <ArrowDown className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => remove(i)}
                  disabled={outline.length <= 1}
                  className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
                  aria-label="删除该页"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          </li>
          )
        })}
      </ul>

      {/* 操作区 */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button type="button" variant="outline" size="sm" onClick={onBack} disabled={generating}>
          返回修改
        </Button>
        {onFillModeChange ? (
          <div className="mb-3">
            <FillModePicker value={fillMode ?? null} onChange={onFillModeChange} disabled={generating} id="outline-fill-mode" />
          </div>
        ) : null}
        <Button type="button" size="sm" onClick={onGenerate} disabled={generating || !outline.length || (onFillModeChange && !fillMode)} className="gap-1.5">
          {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          {generating ? "生成中…" : `确认大纲，生成 ${outline.length} 页内容`}
        </Button>
        {generating && progress && <span className="text-[11px] text-muted-foreground">{progress}</span>}
      </div>
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        确认后才会调用 AI 逐页填充内容（按实际 token 扣费）。页面类型决定用哪个渲染器与模板版式，
        内容不适合图表时建议改回「要点页」，避免为了配图而编造数据。已挂参考页只用于借鉴版式，不会自动出图。
      </p>
    </div>
  )
}
