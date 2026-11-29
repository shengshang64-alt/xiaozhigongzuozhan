import { useState } from "react"
import { BookOpen, ChevronDown, ChevronRight, FileText, ShieldAlert } from "lucide-react"
import type { Chapter } from "@/pages/SolutionStudio/solutionTypes"
import type { ChapterKbGrounding } from "@/pages/BidWorkspace/kbGrounding"
import { syncNoteSourceCount } from "@/pages/BidWorkspace/kbGrounding"
import { EDITOR_STRIP_ACTION, EDITOR_STRIP_HEAD, editorStripBodyClass, editorStripClass } from "./editorStrip"

// ---------------------------------------------------------------------------
// 正文页「知识库依据」卡（P0-3）。
//
// 只回答一个问题：这一章的内容**有没有本地知识库依据**，依据是哪几条笔记，哪几条条款还没覆盖。
//
// 为什么必须显式展示：此前正文生成后，用户无法区分「引用了我方资料」与「模型自己编的」，
// 结果就是「输出像通用作文」。现在台账随章节落库（kb_grounding），这里如实呈现：
//   · 命中 → 列出来源笔记标题 + 小节 + 片段，标出可用于哪几条条款；
//   · 未覆盖 → 明确「知识库未覆盖」并列出未覆盖条款，提示人工补写或标【待填】；
//   · 空库 / 检索失败 / 未检索 → 各自独立口径，不冒充「已覆盖」。
//
// 边界：来源标题来自本地知识库（Obsidian/素材库）笔记标题本身；不展示真实医院/项目名，
// 不做「一键补全」入口——补内容要走逐章生成或人工编辑，避免此处成为第二套生成链路。
// ---------------------------------------------------------------------------

export type KbGroundingState = ChapterKbGrounding["status"] | "unrecorded"

const TONE: Record<KbGroundingState, { chip: string; label: string }> = {
  hit: { chip: "bg-primary/10 text-primary", label: "知识库已命中" },
  none: { chip: "bg-warning/15 text-warning", label: "知识库未覆盖" },
  "empty-library": { chip: "bg-warning/15 text-warning", label: "知识库为空" },
  error: { chip: "bg-destructive/10 text-destructive", label: "知识库检索失败" },
  skipped: { chip: "bg-muted text-muted-foreground", label: "未检索知识库" },
  unrecorded: { chip: "bg-muted text-muted-foreground", label: "未记录知识库依据" },
}

export function KbGroundingCard({
  chapter,
  onRetry,
  retryBusy = false,
}: {
  chapter: Chapter | null
  /** P0-3 收口：只重跑检索、刷新台账（不改正文）。不传则不显示重试入口。 */
  onRetry?: () => void
  retryBusy?: boolean
}) {
  const [open, setOpen] = useState(false)
  const g = chapter?.kb_grounding
  if (!chapter || chapter.part === "biz") return null
  const state: KbGroundingState = g?.status ?? "unrecorded"
  const tone = TONE[state]
  const sources = g?.sources ?? []
  const uncovered = g?.uncoveredClauseNos ?? []
  const covered = g?.coveredClauseNos ?? []
  // 标题行只允许出现一个来源数：note 已经写了「命中 N 条来源」时，右侧不再重复一遍。
  // 存量台账里 note 可能记的是合并前总数（如 10 条），而真正落库/列出的是 6 条；
  // 展示时以实际列出的 sources 为准并如实说明「另有 N 条未列出」，不并列两套数字。
  const displayNote = g ? syncNoteSourceCount(g.note, sources.length) : ""
  const noteStatesCount = /条来源/.test(displayNote)
  // 需要重试的状态：检索失败（可复现的瞬时故障）、未覆盖（可能补素材后命中）、未检索（开关打开后可补）
  const needsRetry = state === "error" || state === "none" || state === "skipped" || state === "empty-library"

  return (
    <section className={editorStripClass("neutral")} data-kb-grounding>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`${EDITOR_STRIP_HEAD} hover:bg-secondary/60`}
      >
        {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
        <BookOpen className="h-3.5 w-3.5 shrink-0 text-primary" />
        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-medium ${tone.chip}`}>{tone.label}</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {g
            ? displayNote
            : "这一章还没记录知识库依据（可能是接入前生成的）。重新生成后会记录来源与未覆盖条款。"}
        </span>
        <span className={EDITOR_STRIP_ACTION}>
          {sources.length && !noteStatesCount ? `${sources.length} 条来源 · ` : ""}
          {open ? "收起" : "查看"}
        </span>
      </button>
      {/* 检索失败 / 未覆盖 / 未检索时给一条独立出路：只重跑检索，不动正文。
          放在标题行下面单独一行，避免与展开动作抢同一个点击目标。 */}
      {onRetry && needsRetry ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border/60 px-2 py-1.5">
          <span className="text-[11px] leading-relaxed text-muted-foreground">
            {state === "error" ? "上次检索失败，可只重试检索（正文不会改动）" : "可重新检索一次本地知识库"}
          </span>
          <button
            type="button"
            onClick={onRetry}
            disabled={retryBusy}
            className="ml-auto shrink-0 rounded border border-primary/40 px-2 py-0.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/10 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {retryBusy ? "检索中…" : "重新检索本章"}
          </button>
        </div>
      ) : null}

      {open && (
        <div className={editorStripBodyClass("neutral")}>
          {state === "unrecorded" ? (
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              没有台账可展示。知识库依据在生成时记录：命中会列出笔记标题与片段，未命中会标「知识库未覆盖」。
              不会把「没有台账」当作「已覆盖」。
            </p>
          ) : (
            <>
              {sources.length ? (
                <ul className="space-y-1.5">
                  {sources.map((s, i) => (
                    <li key={`${s.title}-${i}`} className="rounded border border-border/60 bg-background px-2 py-1.5">
                      <p className="flex items-start gap-1 text-[11.5px] font-medium text-foreground">
                        <FileText className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 break-words">
                          《{s.title}》
                          {s.headingPath ? <span className="font-normal text-muted-foreground"> · {s.headingPath}</span> : null}
                        </span>
                      </p>
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-[11px] leading-relaxed text-muted-foreground">
                        {s.snippet}
                      </p>
                      {s.clauseNos.length ? (
                        <p className="mt-0.5 text-[10.5px] text-primary">可用于响应：{s.clauseNos.join("、")}</p>
                      ) : (
                        <p className="mt-0.5 text-[10.5px] text-muted-foreground">未对上具体条款，仅作背景参考</p>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="flex items-start gap-1.5 rounded border border-warning/30 bg-warning/5 px-2 py-1.5 text-[11.5px] leading-relaxed text-foreground">
                  <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0 text-warning" />
                  本章没有可引用的知识库来源。缺依据的段落应标【待填】或「需人工补写」，不要用通用套话填满。
                </p>
              )}
              {/* 覆盖到的条款编号：原来只显示「覆盖 1/2 条」这种计数，用户无法知道是哪一条。
                  这里与条款树/偏离表用同一套编号，可逐条对照。 */}
              {covered.length ? (
                <p className="mt-1.5 text-[11px] leading-relaxed text-primary">
                  知识库已覆盖条款：{covered.join("、")}
                </p>
              ) : null}
              {uncovered.length ? (
                <p className={`text-[11px] leading-relaxed text-warning ${covered.length ? "mt-0.5" : "mt-1.5"}`}>
                  知识库未覆盖的条款：{uncovered.join("、")}。这些条款的响应需人工补写或标【待填】。
                </p>
              ) : null}
              <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted-foreground">
                来源只用于响应已抽出的条款；库里即使有更多能力，也不会写成招标未要求的建设内容。
              </p>
            </>
          )}
        </div>
      )}
    </section>
  )
}
