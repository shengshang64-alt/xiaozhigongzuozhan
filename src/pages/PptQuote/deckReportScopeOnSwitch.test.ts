// P29 接线守卫：「导出后报告」只属于跑过的那一册。
//
// 背景：QA 闸门报告与渲染质检结果都是**某一次导出**的结论（面板文案自己写着「最近一次导出」）。
// 此前换册只重置保存失败横幅，报告留在 state 里，于是导出过 A 册后再打开从未导出过的 B 册，
// 「检查」页签照样显示「最近一次导出 QA 通过 / 已渲染检查 N 页」——没跑过却显示通过（假绿红线）。
// `clearQaReport` / `clearRenderReport` 两个接口一直都在，但全仓无人调用（写了没人用）。
//
// 这类「状态只写不清」单看写入侧完全正常，必须钉在源码上。
import { sourceText } from "@/testing/hookSources"
import { describe, expect, it } from "vitest"

const PPT_HOOK = sourceText("src/pages/PptQuote/usePptQuote.ts")

/** 从锚点起截到下一个结束标记（避免整文件断言互相串味） */
function sliceFrom(anchor: string, endAnchor: string): string {
  const start = PPT_HOOK.indexOf(anchor)
  expect(start, `${anchor} 应存在于 usePptQuote.ts`).toBeGreaterThan(0)
  const end = PPT_HOOK.indexOf(endAnchor, start)
  expect(end, `${anchor} 之后应能取到 ${endAnchor}`).toBeGreaterThan(start)
  return PPT_HOOK.slice(start, end)
}

describe("P29 换册即清「导出后报告」", () => {
  const block = sliceFrom("const reportScopeDeckIdRef = useRef<string | null>(null)", "const toggleQaGate = useCallback")

  it("按当前册 id 变化清 qaReport 与 renderReport", () => {
    expect(block).toContain("setQaReport(null)")
    expect(block).toContain("setRenderReport(null)")
    expect(block).toContain("activeDeck?.id ?? null")
  })

  it("id 没变就直接返回——同册编辑不得把「最近一次导出」的结果清掉", () => {
    const guard = "if (!id || reportScopeDeckIdRef.current === id) return"
    expect(block).toContain(guard)
    // 两个 clear 都必须排在 guard 之后
    expect(block.indexOf("setQaReport(null)")).toBeGreaterThan(block.indexOf(guard))
    expect(block.indexOf("setRenderReport(null)")).toBeGreaterThan(block.indexOf(guard))
  })

  it("退回列表（id 变 null）不清，否则再点回同一册也会丢结论", () => {
    // guard 里的 `!id ||` 就是这个分支：没有当前册时不清，只记住「换到另一册才清」
    const guard = "if (!id || reportScopeDeckIdRef.current === id) return"
    expect(block).toContain(guard)
    expect(block.indexOf(guard)).toBeLessThan(block.indexOf("reportScopeDeckIdRef.current = id"))
  })

  it("两个报告 state 都必须声明在清理块之前，否则 effect 里读不到", () => {
    const qaIdx = PPT_HOOK.indexOf("const [qaReport, setQaReport] = useState")
    const renderIdx = PPT_HOOK.indexOf("const [renderReport, setRenderReport] = useState")
    const effectIdx = PPT_HOOK.indexOf("const reportScopeDeckIdRef = useRef<string | null>(null)")
    expect(qaIdx).toBeGreaterThan(0)
    expect(renderIdx).toBeGreaterThan(0)
    expect(effectIdx).toBeGreaterThan(qaIdx)
    expect(effectIdx).toBeGreaterThan(renderIdx)
  })
})
