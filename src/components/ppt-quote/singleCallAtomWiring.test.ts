// P0-3 接线守卫：**单发路径（≤10 页，最常见）也必须带知识库依据**。
//
// 背景：fetchMaterialParts 一直会取按页知识原子，但只有逐页路径用 withPageAtoms 消费；
// 单发路径只把 base 素材塞进 ctx，于是这一档生成的 PPT 从来不带知识库依据，
// 页面上也没有来源标记——用户看到的就是「像通用作文」。这类缺失单看任何一侧都「没问题」，
// 必须断在源码上。
import { sourceText } from "@/testing/hookSources"
import { describe, expect, it } from "vitest"

const PPT_HOOK = sourceText("src/pages/PptQuote/usePptQuote.ts")
const ATOM = sourceText("src/pages/PptQuote/deckAtomInject.ts")

/** 单发分支的源码片段：从 `pageCount <= SINGLE_CALL_MAX_PAGES` 到「自动整形」之前 */
function singleCallSegment(): string {
  const start = PPT_HOOK.indexOf("pageCount <= SINGLE_CALL_MAX_PAGES")
  const end = PPT_HOOK.indexOf("autoReshapeSlides(slides)", start)
  return start >= 0 && end > start ? PPT_HOOK.slice(start, end) : ""
}

describe("单发路径（≤10 页）带知识库依据", () => {
  it("组装时把按页原子拼进单发素材（不再只传 base）", () => {
    const seg = singleCallSegment()
    expect(seg).toContain("singleCallAtoms")
    expect(seg).toContain("atomsToMaterialBlock(singleCallAtoms)")
    expect(seg).toContain("buildDeckSingleMessages(singleCtx, pageCount)")
  })

  it("生成后按页标题回填 sourceRefs（来源可追溯）", () => {
    const seg = singleCallSegment()
    expect(seg).toContain("atomSourceRefsForPage(pageAtoms, sl.title)")
    // 去重合并，不覆盖已有引用
    expect(seg).toContain("existing.some((r) => r.chunkId === a.chunkId")
  })

  it("没有对应原子的页不加来源（不编）", () => {
    const seg = singleCallSegment()
    expect(seg).toContain("if (!refs.length) return sl")
  })

  it("逐页路径仍在用同一套来源函数（两条路径同源）", () => {
    const n = PPT_HOOK.split("atomSourceRefsForPage(pageAtoms").length - 1
    expect(n, "逐页两条 + 单发一条").toBeGreaterThanOrEqual(3)
    expect(ATOM).toContain("export function atomSourceRefsForPage")
  })

  it("hook 源码经单一入口读到真身（路径字面量只在 hookSources.ts，见 hookSourcesConvergence）", () => {
    // 不在此复写 hook 路径字面量——收敛哨兵规定全仓只有入口定义处允许出现；
    // 这里只验证 sourceText(HOOK_PATH) 确实读到了 hook 本体，搬簇也不失效。
    expect(PPT_HOOK).toContain("export function usePptQuote()")
    expect(PPT_HOOK.length).toBeGreaterThan(1000)
  })
})
