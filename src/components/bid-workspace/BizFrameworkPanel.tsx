import { useRef, useState } from "react"
import { FileStack, Loader2, Undo2, Upload } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/common/DataStates"
import { importDraftChapters } from "@/pages/BidWorkspace/bidDraftImport"
import { draftsToOutline, groupOutlineByPart } from "@/pages/BidWorkspace/bidBizOutline"
import { describeExtractedStyle, type MaterialPackPreview } from "@/pages/BidWorkspace/bidFormatMaterials"
import { extractDocxFormat, extractedToFields } from "@/pages/BidWorkspace/bidDocxFormatExtract"
import type { DraftChapter } from "@/pages/BidWorkspace/bidDraftMerge"
import type { OutlineMergeMode } from "@/pages/BidWorkspace/bidBizOutline"
import type { FormatSettings } from "@/pages/BidWorkspace/bidTypes"

/**
 * 大纲编制页「导入商务框架」入口，两条路都在这里：
 * A. 没有商务框架时，按招标「投标文件格式」生成完整材料（格式件套用原文，技术章写入技术要求原文）；
 * B. 已有框架时上传 Word/PDF，保留商务原文，再补全技术部分。
 */
type BizFrameworkPanelProps = {
  locked?: boolean
  catalogAvailable: boolean
  importBusy?: boolean
  catalogBusy?: boolean
  canUndo?: boolean
  onUndo?: () => void
  onApplyDrafts: (drafts: DraftChapter[], fileName: string, merge: OutlineMergeMode) => void
  onBuildFromCatalog: (merge: OutlineMergeMode) => void
  onBuildCompleteFromCatalog: (merge: OutlineMergeMode) => void
  onApplyDraftsAndCompleteTech: (drafts: DraftChapter[], fileName: string, merge: OutlineMergeMode) => void
  onApplyMaterialsToEmptyChapters: (techMode: "keep" | "replace") => void
  canUndoMaterials?: boolean
  onUndoMaterials?: () => void
  hasChapterList?: boolean
  needsConfirm: boolean
  materialPreview?: MaterialPackPreview | null
  onApplyFormatPatch?: (patch: Partial<FormatSettings>) => void
}

export function BizFrameworkPanel({
  locked,
  catalogAvailable,
  importBusy,
  catalogBusy,
  canUndo,
  onUndo,
  onApplyDrafts,
  onBuildFromCatalog,
  onBuildCompleteFromCatalog,
  onApplyDraftsAndCompleteTech,
  onApplyMaterialsToEmptyChapters,
  canUndoMaterials,
  onUndoMaterials,
  hasChapterList,
  needsConfirm,
  materialPreview,
  onApplyFormatPatch,
}: BizFrameworkPanelProps) {
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<{ fileName: string; drafts: DraftChapter[]; biz: number; tech: number } | null>(null)
  const [styleNote, setStyleNote] = useState<string | null>(null)
  const [formatPatch, setFormatPatch] = useState<Partial<FormatSettings> | null>(null)
  const loading = busy || !!importBusy || !!catalogBusy

  const load = async (file: File | null | undefined) => {
    if (!file || locked) return
    setBusy(true)
    setStyleNote(null)
    setFormatPatch(null)
    try {
      const { chapters } = await importDraftChapters(file)
      const nodes = draftsToOutline(chapters)
      const { biz, tech } = groupOutlineByPart(nodes)
      setPreview({ fileName: file.name, drafts: chapters, biz: biz.length, tech: tech.length })
      if ((file.name ?? "").toLowerCase().endsWith(".docx")) {
        try {
          const ext = await extractDocxFormat(file)
          const fields = extractedToFields(ext)
          setStyleNote(describeExtractedStyle(fields.map((f) => ({ label: f.label, value: f.value }))))
          if (fields.length) {
            const patch: Partial<FormatSettings> = {}
            for (const f of fields) f.apply(patch)
            setFormatPatch(patch)
          }
        } catch {
          setStyleNote("未能从 Word 中识别字体或页眉页脚，可在版式设置里手工调整。")
        }
      }
      toast.success(`已从文件解出 ${chapters.length} 章（商务 ${biz.length} · 技术 ${tech.length}），请核对后应用到大纲并补全技术部分`)
    } catch (e) {
      setPreview(null)
      toast.error(e instanceof Error ? e.message : "文件解析失败，请改用带标题样式的 Word 或可复制文本的 PDF")
    } finally {
      setBusy(false)
    }
  }

  const applyOutlineOnly = (merge: OutlineMergeMode) => {
    if (!preview) return
    onApplyDrafts(preview.drafts, preview.fileName, merge)
  }

  const applyAndComplete = (merge: OutlineMergeMode) => {
    if (!preview) return
    onApplyDraftsAndCompleteTech(preview.drafts, preview.fileName, merge)
    if (formatPatch && onApplyFormatPatch) onApplyFormatPatch(formatPatch)
  }

  return (
    <div className="rounded-lg border border-border bg-card p-5 shadow-md">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <FileStack className="h-4 w-4 text-primary" />
        导入商务框架 / 按格式生成完整材料
      </h2>
      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
        先认出招标里的「投标文件格式 / 响应文件格式」。没有商务框架时走路径 A，按格式生成完整材料：磋商函、授权委托书等固定条款逐字套用招标原文，名称、金额、日期、法定代表人、联系方式留【待填】，不编造承诺或报价；技术章写入技术和服务要求原文。已有框架时走路径 B，上传后保留商务原文，再把技术部分写完整。已有大纲/正文默认不覆盖，需确认才替换，可撤销。
      </p>

      {/* T1（2026-11-22）：busy 状态统一走 LoadingState——加载是加载、空态是空态，不再散落各处的半截提示 */}
      {loading ? (
        <LoadingState
          text="正在处理商务框架 / 完整材料…"
          hint="解析文件、生成完整材料或写入章节清单进行中，完成后各按钮自动恢复可用。"
        />
      ) : null}

      <div className="mt-3 rounded-md border border-border bg-muted/30 px-3 py-2">
        <p className="text-xs font-medium text-foreground">路径 A · 没有商务框架</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          按已解析招标的「投标文件格式」生成完整材料（不再只出目录和【待填】骨架）。本次不调用模型。
        </p>
        <Button
          type="button"
          variant="outline"
          disabled={locked || loading || !catalogAvailable}
          title={
            locked
              ? "已归档项目为只读"
              : catalogAvailable
                ? "按招标「投标文件格式」生成完整材料：格式件套用原文，技术章写入技术要求"
                : "尚未解析到「投标文件格式」，请先上传商务框架或回到解析环节"
          }
          onClick={() => onBuildCompleteFromCatalog(needsConfirm ? "keep" : "replace")}
          className="mt-2 w-full border-primary/40 text-primary hover:bg-primary/10"
        >
          {catalogBusy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FileStack className="mr-1.5 h-4 w-4" />}
          按招标「投标文件格式」生成完整材料
        </Button>
        {needsConfirm && catalogAvailable && (
          <Button
            type="button"
            variant="outline"
            disabled={locked || loading}
            onClick={() => onBuildCompleteFromCatalog("replace")}
            className="mt-1.5 w-full border-warning/40 text-warning hover:bg-warning/10"
          >
            确认替换已有大纲后再生成完整材料
          </Button>
        )}
        <button
          type="button"
          disabled={locked || loading || !catalogAvailable}
          onClick={() => onBuildFromCatalog(needsConfirm ? "keep" : "replace")}
          className="mt-1.5 w-full text-left text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:no-underline disabled:opacity-50"
        >
          只生成商务目录骨架（仅标题与【待填】）
        </button>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept=".docx,.pdf,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          void load(file)
        }}
      />

      <div className="mt-3 rounded-md border border-border bg-muted/30 px-3 py-2">
        <p className="text-xs font-medium text-foreground">路径 B · 已有商务框架</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          上传商务同事按本项目招标搭好的 Word / PDF。识别目录、文风和可映射的字体/页眉页脚后，商务章节原样保留，再补全技术部分。
        </p>
        <Button
          type="button"
          variant="outline"
          disabled={locked || loading}
          title={locked ? "已归档项目为只读" : undefined}
          onClick={() => fileRef.current?.click()}
          className="mt-2 w-full border-primary/40 text-primary hover:bg-primary/10"
        >
          {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />}
          {busy ? "正在解析文件…" : "上传 Word / PDF"}
        </Button>
      </div>

      {preview && (
        <div className="mt-3 rounded-md border border-border bg-muted/40 px-3 py-2">
          <p className="text-xs text-foreground">
            已解析「{preview.fileName}」：{preview.drafts.length} 章（商务 {preview.biz} · 技术 {preview.tech}）。商务原文将保留，技术空章将按招标技术要求补全。
          </p>
          {styleNote && <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{styleNote}</p>}
          <div className="mt-2 flex flex-col gap-1.5">
            <Button
              type="button"
              size="sm"
              disabled={locked || loading}
              onClick={() => applyAndComplete("keep")}
              className="bg-primary text-primary-foreground shadow-sm hover:bg-primary/90"
            >
              应用到大纲并补全技术部分（仅补入缺失章）
            </Button>
            {needsConfirm && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={locked || loading}
                onClick={() => applyAndComplete("replace")}
                className="border-warning/40 text-warning hover:bg-warning/10"
              >
                确认替换已有大纲并补全技术（商务正文仍不覆盖）
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={locked || loading}
              onClick={() => applyOutlineOnly("keep")}
              className="border-border text-muted-foreground hover:text-foreground"
            >
              只把目录补入大纲（不补技术正文）
            </Button>
          </div>
        </div>
      )}

      {materialPreview && (
        <div className="mt-3 rounded-md border border-border bg-muted/40 px-3 py-2">
          <p className="text-xs font-medium text-foreground">已生成的完整材料（尚未写入章节清单）</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {materialPreview.formatSectionFound
              ? `格式件 ${materialPreview.formatDocTitles.length} 份：${materialPreview.formatDocTitles.slice(0, 4).join("、")}${materialPreview.formatDocTitles.length > 4 ? " 等" : ""}，固定条款已套用招标原文，空位为【待填】。`
              : "未在招标原文中找到格式模板，格式类文件已退回【待填】骨架，没有编造承诺或联系人。"}
            {materialPreview.techSectionFound
              ? ` 技术章 ${materialPreview.techChapterTitles.length} 个已写入技术和服务要求原文。`
              : " 未定位到技术和服务要求，技术章需在正文编写页再补。"}
            {materialPreview.keptBizTitles.length
              ? ` 已保留商务框架原文 ${materialPreview.keptBizTitles.length} 章。`
              : ""}
            {materialPreview.keptTechTitles?.length
              ? ` ${materialPreview.keptTechTitles.length} 个技术章已有正文，默认不覆盖。`
              : ""}
          </p>
          <Button
            type="button"
            size="sm"
            disabled={locked || loading}
            onClick={() => onApplyMaterialsToEmptyChapters("keep")}
            className="mt-2 w-full bg-primary text-primary-foreground shadow-sm hover:bg-primary/90"
          >
            将完整材料写入空章节（不覆盖已有正文）
          </Button>
          {materialPreview.keptTechTitles?.length ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={locked || loading}
              onClick={() => onApplyMaterialsToEmptyChapters("replace")}
              className="mt-1.5 w-full border-warning/40 text-warning hover:bg-warning/10"
            >
              确认替换已有技术正文（商务仍不覆盖）
            </Button>
          ) : null}
          {!hasChapterList && (
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
              当前还没有章节清单。「确认大纲」会按当前大纲建出章节清单，且已有正文不会被清空（只补空章、
              已写好的章原样保留）；确认后再点上方按钮，把完整材料写入这些空章节。
            </p>
          )}
        </div>
      )}

      {canUndoMaterials && onUndoMaterials && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onUndoMaterials}
          className="mt-2 w-full border-border text-muted-foreground hover:text-foreground"
        >
          <Undo2 className="mr-1.5 h-3.5 w-3.5" />
          撤销本次完整材料写入
        </Button>
      )}
      {canUndo && onUndo && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onUndo}
          className="mt-2 w-full border-border text-muted-foreground hover:text-foreground"
        >
          <Undo2 className="mr-1.5 h-3.5 w-3.5" />
          撤销本次大纲变更
        </Button>
      )}
    </div>
  )
}
