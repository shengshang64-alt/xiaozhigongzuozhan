// 偏离表：原文响应默认路径与 hook/页面接线守卫（合成夹具，不含项目信息）
import { describe, expect, it } from "vitest"
import { HOOK_PATH, sourceText } from "@/testing/hookSources"

const PANEL = sourceText("src/components/bid-workspace/DeviationPanel.tsx")
const COMPOSE = sourceText("src/components/bid-workspace/ComposeStep.tsx")
const HOOK = sourceText(HOOK_PATH)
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

describe("面板说明口径与真实默认一致（P22）", () => {
  // 默认生成方式是 grounded（摘录正文原文，需要先有正文），不是历史默认的 verbatim（原文响应）。
  // 面板头部说明与空态提示此前仍写着「默认…完全响应，无需先写正文」，与实际行为相反。
  it("hook 默认 grounded", () => {
    expect(HOOK).toContain('useState<DeviationGenMode>("grounded")')
  })

  it("头部说明与空态提示都描述 grounded 口径，不再承诺「无需先写正文 / 默认按原文响应」", () => {
    expect(PANEL).not.toContain("无需先写正文")
    expect(PANEL).not.toContain("默认按原文响应")
    expect(PANEL).toContain("默认「摘录正文原文」")
    expect(PANEL).toContain("正文没写到的判「部分响应」并标待核对")
    // 空态必须给出「正文未写时」的出路，不能只说需要正文
    expect(PANEL).toContain("正文还没写可在上方切「完全响应（不摘正文）」出一张形式表")
  })
})

describe("P26 偏离表生成失败：hook 落持久失败条、面板/页面接线齐全", () => {
  it("每次尝试先清旧失败条，切项目也清（失败属于具体项目，不串台）", () => {
    const runIdx = HOOK.indexOf("const runDeviationTable = useCallback")
    expect(runIdx).toBeGreaterThan(0)
    const runBody = HOOK.slice(runIdx, runIdx + 300)
    expect(runBody).toContain("setDeviationGenError(null)")
    const openIdx = HOOK.indexOf("const openProject = useCallback")
    const openBody = HOOK.slice(openIdx, openIdx + 600)
    expect(openBody).toContain("setDeviationGenError(null)")
  })

  it("四条早退与 catch 分支都把原因写到持久失败条（不再只留一次性 toast）", () => {
    const runIdx = HOOK.indexOf("const runDeviationTable = useCallback")
    const runFn = HOOK.slice(runIdx, runIdx + 9000)
    // 早退 4 处：无条款 / grounded 无正文 / 切不出句子 / grounded 空行（+ verbatim 空行）
    expect(runFn.split("setDeviationGenError(").length - 1).toBeGreaterThanOrEqual(5)
    // catch 用 handleLlmError 的返回值落状态——不另抄一份「含中文才透出」判定
    expect(runFn).toContain("setDeviationGenError(handleLlmError(")
  })

  it("handleLlmError 返回真正弹出的文案（toast 与持久条同源）", () => {
    const idx = HOOK.indexOf("const handleLlmError = useCallback")
    expect(idx).toBeGreaterThan(0)
    const body = HOOK.slice(idx, idx + 700)
    expect(body).toContain("): string =>")
    expect(body).toContain("toast.error(text)")
    expect(body).toContain("return text")
  })

  it("页面三处入口都补传 deviationGenError，面板渲染 role=alert 失败条", () => {
    expect(count(PAGE, "deviationGenError={p.deviationGenError}")).toBe(3)
    expect(COMPOSE).toContain("deviationGenError={p.deviationGenError}")
    expect(PANEL).toContain('data-deviation-gen-error')
    expect(PANEL).toContain("上次偏离表生成失败")
    expect(HOOK).toMatch(/return \{[\s\S]*deviationGenError[\s\S]*\}/)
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
