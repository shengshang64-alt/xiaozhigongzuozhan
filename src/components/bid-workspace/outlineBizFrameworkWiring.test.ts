// 大纲编制页：生成范围、商务骨架与导入入口的接线守卫（合成夹具，不含项目信息）
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { sourceText } from "@/testing/hookSources"

const COMPOSE = readFileSync(fileURLToPath(new URL("./ComposeStep.tsx", import.meta.url)), "utf-8")
const PANEL = readFileSync(fileURLToPath(new URL("./BizFrameworkPanel.tsx", import.meta.url)), "utf-8")
const HOOK = sourceText("src/pages/BidWorkspace/useBidWorkspace.ts")
const SKELETON = sourceText("src/pages/BidWorkspace/bidBizSkeleton.ts")

describe("生成范围接线", () => {
  it("generateOutline 接受范围与合并策略，商务范围不走评分办法编造承诺", () => {
    expect(HOOK).toContain("generateBizOutlineFromCatalog")
    expect(HOOK).toContain("importBizFrameworkDraft")
    expect(HOOK).toContain("undoOutlineDraft")
    expect(HOOK).toContain("opts?.scope")
    expect(HOOK).toContain("buildBizOutlineFromReport")
    expect(HOOK).toContain("mergeOutlineByScope")
  })

  it("商务骨架辅助函数只导出小节标题，正文生成仍走【待填】框架", () => {
    expect(SKELETON).toContain("export function bizSkeletonSectionTitles")
    expect(SKELETON).toContain("【待填】")
  })
})

describe("导入商务框架入口", () => {
  it("面板真正调用上传解析，而不是假的从模板分段控件", () => {
    expect(PANEL).toContain("importDraftChapters")
    expect(PANEL).toContain('accept=".docx,.pdf,.txt,.md')
    expect(PANEL).toContain("按招标「投标文件格式」生成完整材料")
    expect(PANEL).not.toContain("从模板")
    expect(COMPOSE).toContain("<BizFrameworkPanel")
  })
})
describe("页面把 hook 方法传到大纲编制面板", () => {
  const PAGE = sourceText("src/pages/BidWorkspace/BidWorkspacePage.tsx")
  const count = (haystack: string, needle: string) => haystack.split(needle).length - 1

  it("③④ 两处 ComposeStep 都传入导入商务框架与撤销方法，避免再出现 is not a function", () => {
    expect(count(PAGE, "importBizFrameworkDraft={p.importBizFrameworkDraft}")).toBe(2)
    expect(count(PAGE, "generateBizOutlineFromCatalog={p.generateBizOutlineFromCatalog}")).toBe(2)
    expect(count(PAGE, "generateCompleteMaterialsFromCatalog={p.generateCompleteMaterialsFromCatalog}")).toBe(2)
    expect(count(PAGE, "importBizFrameworkAndCompleteTech={p.importBizFrameworkAndCompleteTech}")).toBe(2)
    expect(count(PAGE, "applyCompleteMaterialsToEmptyChapters={p.applyCompleteMaterialsToEmptyChapters}")).toBe(2)
    expect(count(PAGE, "undoMaterialBodies={p.undoMaterialBodies}")).toBe(2)
    expect(count(PAGE, "canUndoMaterialBodies={p.canUndoMaterialBodies}")).toBe(2)
    expect(count(PAGE, "materialPreview={p.materialPreview}")).toBe(2)
    expect(count(PAGE, "undoOutlineDraft={p.undoOutlineDraft}")).toBe(2)
    expect(count(PAGE, "canUndoOutlineDraft={p.canUndoOutlineDraft}")).toBe(2)
    expect(COMPOSE).toContain("p.importBizFrameworkDraft(")
    expect(COMPOSE).toContain("p.generateBizOutlineFromCatalog(")
    expect(COMPOSE).toContain("p.generateCompleteMaterialsFromCatalog(")
    expect(COMPOSE).toContain("p.importBizFrameworkAndCompleteTech(")
    expect(COMPOSE).toContain("p.applyCompleteMaterialsToEmptyChapters(")
    expect(HOOK).toMatch(/return \{[\s\S]*importBizFrameworkDraft[\s\S]*\}/)
    expect(HOOK).toMatch(/return \{[\s\S]*generateBizOutlineFromCatalog[\s\S]*\}/)
    expect(HOOK).toMatch(/generateCompleteMaterialsFromCatalog/)
    expect(HOOK).toMatch(/importBizFrameworkAndCompleteTech/)
    expect(HOOK).toMatch(/applyCompleteMaterialsToEmptyChapters/)
    expect(HOOK).toMatch(/undoMaterialBodies/)
    expect(PANEL).toContain("按招标「投标文件格式」生成完整材料")
    expect(PANEL).toContain("应用到大纲并补全技术部分")
    expect(PANEL).not.toContain("从模板")
  })
})
