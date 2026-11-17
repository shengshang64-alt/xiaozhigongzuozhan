// 偏离表：原文响应默认路径与 hook/页面接线守卫（合成夹具，不含项目信息）
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { sourceText } from "@/testing/hookSources"

const PANEL = readFileSync(fileURLToPath(new URL("./DeviationPanel.tsx", import.meta.url)), "utf-8")
const COMPOSE = readFileSync(fileURLToPath(new URL("./ComposeStep.tsx", import.meta.url)), "utf-8")
const HOOK = sourceText("src/pages/BidWorkspace/useBidWorkspace.ts")
const TREE = sourceText("src/pages/BidWorkspace/deviationClauseTree.ts")
const PAGE = sourceText("src/pages/BidWorkspace/BidWorkspacePage.tsx")

const count = (haystack: string, needle: string) => haystack.split(needle).length - 1

describe("偏离表默认走编号树原文响应，不调模型", () => {
  it("抽取与原文响应装配都是纯函数，模块内无 llm 调用", () => {
    expect(TREE).toContain("export function resolveDeviationClauseTree")
    expect(TREE).toContain("export function buildVerbatimDeviationRows")
    expect(TREE).toContain("export function applyPreambleToDeviationRows")
    expect(TREE).not.toMatch(/llmGenerate|buildDeviationMapMessages/)
  })

  it("hook 条数预告与生成同调 resolveDeviationClauseTree，默认 verbatim 分支在调用模型之前返回", () => {
    expect(HOOK).toContain("resolveDeviationClauseTree")
    expect(HOOK).toContain('deviationGenMode === "verbatim"')
    expect(HOOK).toContain("buildVerbatimDeviationRows")
    // 默认路径不得再要求先有正文
    const runStart = HOOK.indexOf("const runDeviationTable = useCallback")
    expect(runStart).toBeGreaterThan(0)
    const runFn = HOOK.slice(runStart, runStart + 9000)
    const verbatimIdx = runFn.indexOf('deviationGenMode === "verbatim"')
    const llmIdx = runFn.indexOf("llmGenerate")
    const bodyGuardIdx = runFn.indexOf("按已写正文对照响应需要先有正文")
    expect(verbatimIdx).toBeGreaterThan(0)
    expect(bodyGuardIdx).toBeGreaterThan(verbatimIdx)
    expect(llmIdx).toBeGreaterThan(bodyGuardIdx)
    expect(runFn).toContain("buildDeviationMapMessages")
  })

  it("费用确认只包「按已写正文对照响应」，原文响应不走 costConfirm", () => {
    const genStart = HOOK.indexOf("const generateDeviationTable = useCallback")
    expect(genStart).toBeGreaterThan(0)
    const genFn = HOOK.slice(genStart, genStart + 1600)
    expect(genFn).toContain('deviationGenMode === "evidence"')
    expect(genFn).toContain("costConfirm.runWithCostConfirm")
    const evidenceIdx = genFn.indexOf('deviationGenMode === "evidence"')
    const costIdx = genFn.indexOf("costConfirm.runWithCostConfirm")
    expect(costIdx).toBeGreaterThan(evidenceIdx)
  })
})

describe("页面把前导语、生成方式与改行方法传到偏离表面板", () => {
  it("BidWorkspacePage 三处入口都挂上新方法，避免 is not a function", () => {
    expect(count(PAGE, "deviationGenMode={p.deviationGenMode}")).toBe(3)
    expect(count(PAGE, "setDeviationGenMode={p.setDeviationGenMode}")).toBe(3)
    expect(count(PAGE, "deviationPreamble={p.deviationPreamble}")).toBe(3)
    expect(count(PAGE, "applyDeviationPreamble={p.applyDeviationPreamble}")).toBe(3)
    expect(count(PAGE, "updateDeviationRow={p.updateDeviationRow}")).toBe(3)
    expect(HOOK).toMatch(/return \{[\s\S]*deviationGenMode[\s\S]*updateDeviationRow[\s\S]*\}/)
  })

  it("ComposeStep 把上述 props 交给 DeviationPanel", () => {
    expect(COMPOSE).toContain("deviationGenMode={p.deviationGenMode}")
    expect(COMPOSE).toContain("setDeviationGenMode={p.setDeviationGenMode}")
    expect(COMPOSE).toContain("deviationPreamble={p.deviationPreamble}")
    expect(COMPOSE).toContain("applyDeviationPreamble={p.applyDeviationPreamble}")
    expect(COMPOSE).toContain("updateDeviationRow={p.updateDeviationRow}")
    expect(PANEL).toContain("p.applyDeviationPreamble")
    expect(PANEL).toContain("p.updateDeviationRow")
    // R301：三种口径都要在面板可选；默认 grounded 走 DEVIATION_GEN_MODE_HINT 说明
    expect(PANEL).toContain("DEVIATION_GEN_MODE_LABEL[mode]")
    expect(PANEL).toContain("DEVIATION_GEN_MODE_HINT[p.deviationGenMode]")
    expect(PANEL).toContain('["grounded", "evidence", "verbatim"]')
    expect(PANEL).toContain("完全响应招标文件内容，具体如下：")
  })
})
