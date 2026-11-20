import { useMemo, useState } from "react"
import { AlertTriangle, ChevronDown, ChevronRight, ShieldX, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { OverreachFlag } from "@/pages/BidWorkspace/clauseAlignment"
import { EDITOR_STRIP_ACTION, EDITOR_STRIP_HEAD, editorStripBodyClass, editorStripClass } from "./editorStrip"

// ---------------------------------------------------------------------------
// 正文页「越界检查」条（P0-1）。
//
// 只回答一个问题：这一章里有没有**招标没要求**的能力表述或数值承诺。
// 检出来源是纯本地规则（clauseAlignment.detectScopeOverreach），证据池 = 招标全文 + 已抽编号条款：
//   · 能力词（区块链/数字孪生/大模型…）在证据池里完全没出现 → 疑似越界；
//   · 「承诺不低于 X 小时」这类数值承诺，同数值+单位在证据池里没有 → 疑似自行加码。
//
// 交互刻意保守：
//   · 默认收起，只在真检出时出现在正文顶部（不占用写作视野）；
//   · 每条只给「看原文/删这句」，删的只是完全一致的那一句，不做模糊替换；
//   · 不自动批量清洗——招标可能换一种说法表达同一件事，批量删会误伤正文。
// ---------------------------------------------------------------------------

const KIND_LABEL: Record<OverreachFlag["kind"], string> = {
  capability: "招标未要求的能力",
  commitment: "无出处的数值承诺",
}

export function OverreachCheckBar({
  flags,
  locked,
  onRemove,
}: {
  flags: OverreachFlag[]
  locked: boolean
  onRemove: (flag: OverreachFlag) => void
}) {
  const [open, setOpen] = useState(false)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const list = useMemo(() => flags ?? [], [flags])
  if (!list.length) return null

  const cap = list.filter((f) => f.kind === "capability").length
  const num = list.length - cap

  return (
    <div className={editorStripClass("warn")} data-overreach-check>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`${EDITOR_STRIP_HEAD} hover:bg-warning/10`}
      >
        {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
        <ShieldX className="h-3.5 w-3.5 shrink-0 text-warning" />
        <span className="shrink-0 font-medium text-foreground">疑似越界 {list.length} 处</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {cap ? `能力表述 ${cap}` : ""}
          {cap && num ? " · " : ""}
          {num ? `数值承诺 ${num}` : ""}
          {" · 招标原文与已抽条款均无依据"}
        </span>
        <span className={EDITOR_STRIP_ACTION}>{open ? "收起" : "逐条核对"}</span>
      </button>
      {open && (
        <ul className={`space-y-2 ${editorStripBodyClass("warn")}`}>
          {list.map((f) => (
            <li key={f.id} className="rounded border border-border/60 bg-card px-2 py-2">
              <div className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-medium text-foreground">
                    {KIND_LABEL[f.kind]}：<span className="text-warning">{f.term}</span>
                  </p>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-xs leading-relaxed text-card-foreground">
                    {f.sentence}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{f.reason}</p>
                </div>
              </div>
              {/* 操作行独立一行靠右：跟正文同一行会把整句挤成窄条（实测三行），
                  且删除是危险动作，不该紧贴文字首行。 */}
              <div className="mt-1 flex items-center justify-end gap-1">
                {confirmId === f.id ? (
                  <>
                    <span className="mr-auto text-[11px] text-muted-foreground">只删这一句，其余正文不动</span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 border-destructive/40 px-2 text-[11px] text-destructive hover:bg-destructive/10"
                      onClick={() => {
                        setConfirmId(null)
                        onRemove(f)
                      }}
                    >
                      确认删这句
                    </Button>
                    <Button size="sm" variant="ghost" className="ml-1 h-6 px-2 text-[11px]" onClick={() => setConfirmId(null)}>
                      取消
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={locked}
                    title={locked ? "已归档项目为只读" : "只删除这一句，正文其余部分不动"}
                    className="h-6 px-2 text-[11px] text-muted-foreground hover:text-destructive"
                    onClick={() => setConfirmId(f.id)}
                  >
                    <Trash2 className="mr-1 h-3 w-3" />
                    删这句
                  </Button>
                )}
              </div>
            </li>
          ))}
          <li className="text-[11px] leading-relaxed text-muted-foreground">
            只列「招标原文与已抽条款都没有依据」的表述；招标换一种措辞时可能被误报，请对照原文后再删。不会自动批量清洗。
          </li>
        </ul>
      )}
    </div>
  )
}
