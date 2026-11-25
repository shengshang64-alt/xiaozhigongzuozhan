import { useEffect, useRef } from "react"
import { ChecklistWorkbench } from "./ChecklistWorkbench"
import { NewChecklistWizard } from "./NewChecklistWizard"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import type { UseChecklist } from "@/pages/SolutionStudio/checklistLogic"

// ---------------------------------------------------------------------------
// 建设清单视图组合层：UX-v2 三栏工作面 + 新建向导 / 确认框
// 列表 + 产品库不再作为本屏默认主路径（改由工作面内「切换清单」「从产品库追加」进入）
// ---------------------------------------------------------------------------

export function ChecklistView({
  ck,
  onStartSolution,
  onStartSolutionWithChapters,
  preferredChecklistId,
  outlineGeneratedFor,
}: {
  ck: UseChecklist
  onStartSolution: (checklistId: string) => void
  onStartSolutionWithChapters?: (checklistId: string, preview: import("@/pages/SolutionStudio/standardChapters").StandardChapterPreview) => void
  preferredChecklistId?: string | null
  outlineGeneratedFor?: ReadonlySet<string>
}) {
  const autoOpenedRef = useRef(false)
  const appliedPreferredRef = useRef<string | null>(null)
  // 拆分出 effect 真正依赖的四个成员：直接依赖 ck 对象会让 effect 每次渲染都重跑
  const { checklistsLoading, myChecklists, activeChecklist, openChecklistDetail } = ck

  useEffect(() => {
    if (checklistsLoading) return
    if (preferredChecklistId) {
      if (appliedPreferredRef.current === preferredChecklistId) return
      if (myChecklists.some((c) => c.id === preferredChecklistId)) {
        appliedPreferredRef.current = preferredChecklistId
        if (activeChecklist?.id !== preferredChecklistId) openChecklistDetail(preferredChecklistId)
      }
      return
    }
    if (autoOpenedRef.current) return
    if (activeChecklist) {
      autoOpenedRef.current = true
      return
    }
    const latest = [...myChecklists].sort((a, b) => (b.updated ?? "").localeCompare(a.updated ?? ""))[0]
    if (latest) {
      autoOpenedRef.current = true
      openChecklistDetail(latest.id)
    }
  }, [checklistsLoading, myChecklists, activeChecklist, openChecklistDetail, preferredChecklistId])

  const outlineGenerated = Boolean(ck.activeChecklist && outlineGeneratedFor?.has(ck.activeChecklist.id))

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
      <ChecklistWorkbench ck={ck} onStartSolution={onStartSolution} onStartSolutionWithChapters={onStartSolutionWithChapters} outlineGenerated={outlineGenerated} />

      <NewChecklistWizard ck={ck} />

      <ConfirmDialog
        open={Boolean(ck.confirmRequest)}
        onOpenChange={(open) => {
          if (!open) ck.closeConfirmRequest()
        }}
        title={ck.confirmRequest?.title ?? ""}
        description={ck.confirmRequest?.description}
        confirmText={ck.confirmRequest?.confirmText}
        tone={ck.confirmRequest?.tone ?? "default"}
        onConfirm={ck.runConfirmRequest}
      />
    </div>
  )
}
