// P0-1 页面接线守卫（2026-11-20）。
//
// 背景：本仓反复踩过「hook 里加了能力、页面没显式传给 ComposeStep」的坑
// （t171 的 is not a function 就是方法没补传）。P0-1 的越界检查、条款来源说明
// 同样是「hook 算好 + 页面显式传 + 组件真的渲染」三段链路，缺任何一段功能就"看不见"。
//
// 这里断在源码上（走 hookSources 单一读取入口），不看运行时：
//   · 页面必须显式把 5 个新字段传给 ComposeStep（两屏各一处：③ 大纲屏 / ④ 正文屏）；
//   · ComposeStep 必须把越界条渲染出来，并接上删除回调；
//   · 提示词构造器必须把 clauseLedger 注入章/节两条生成路径（否则生成仍不受编号约束）。
import { sourceText } from "@/testing/hookSources"
import { describe, expect, it } from "vitest"

const PAGE = sourceText("src/pages/BidWorkspace/BidWorkspacePage.tsx")
const COMPOSE = sourceText("src/components/bid-workspace/ComposeStep.tsx")
const HOOK = sourceText("src/pages/BidWorkspace/useBidWorkspace.ts")
const CHAPTER_PROMPT = sourceText("src/pages/BidWorkspace/prompts/bidChapter.ts")
const SECTION_PROMPT = sourceText("src/pages/BidWorkspace/prompts/bidSection.ts")
const OVERREACH_BAR = sourceText("src/components/bid-workspace/OverreachCheckBar.tsx")

describe("P0-1 越界检查页面接线", () => {
  it("BidWorkspacePage 显式补传 5 个新字段（③④ 两处各一次）", () => {
    for (const prop of [
      "scopeOverreach={p.scopeOverreach}",
      "scopeOverreachStat={p.scopeOverreachStat}",
      "overreachForChapter={p.overreachForChapter}",
      "removeScopeOverreach={p.removeScopeOverreach}",
      "generationClauseSource={p.generationClauseSource}",
    ]) {
      const count = PAGE.split(prop).length - 1
      expect(count, `${prop} 应在 ③ 大纲屏与 ④ 正文屏各传一次`).toBe(2)
    }
  })

  it("ComposeStep 的 props 面声明了这 5 个字段（不传就是 TS 报错，不是静默失效）", () => {
    for (const key of ["scopeOverreach", "scopeOverreachStat", "overreachForChapter", "removeScopeOverreach", "generationClauseSource"]) {
      expect(COMPOSE).toContain(`| "${key}"`)
    }
  })

  it("正文页真的渲染越界条，并接上逐条删除", () => {
    expect(COMPOSE).toContain("<OverreachCheckBar")
    expect(COMPOSE).toContain("flags={p.overreachForChapter(p.activeChapterId)}")
    expect(COMPOSE).toContain("onRemove={p.removeScopeOverreach}")
  })

  it("越界条默认收起、删除前二次确认、只删命中那一句", () => {
    expect(OVERREACH_BAR).toContain("useState(false)")
    expect(OVERREACH_BAR).toContain("确认删这句")
    expect(OVERREACH_BAR).toContain("不会自动批量清洗")
  })

  it("全册越界数在覆盖条上可见（与「未响应」分开显示）", () => {
    expect(COMPOSE).toContain("疑似越界 {p.scopeOverreach.length} 处")
  })

  it("hook 侧删除能力走 updateChapter，且只对当前章同步编辑器状态", () => {
    const seg = HOOK.slice(HOOK.indexOf("const removeScopeOverreach = useCallback"))
    const body = seg.slice(0, seg.indexOf("}, [activeChapterId"))
    expect(body).toContain("removeOverreachSentence")
    expect(body).toContain("updateChapter(flag.chapterId, { content: next })")
    expect(body).toContain("activeChapterId === flag.chapterId")
  })
})

describe("P0-1 条款台账进入生成主流程", () => {
  it("章级与节级提示词都注入 clauseLedger", () => {
    expect(CHAPTER_PROMPT).toContain("opts.clauseLedger")
    expect(SECTION_PROMPT).toContain("opts.clauseLedger")
  })

  it("台账非空时不再重复注入旧的自由条款清单（避免同一批条款两套编号）", () => {
    expect(CHAPTER_PROMPT).toContain("!(opts.clauseLedger ?? \"\").trim() && clauseList.length")
    expect(SECTION_PROMPT).toContain("!(opts.clauseLedger ?? \"\").trim() && sectionClauses.length")
  })

  it("生成链路实际产出台账（章级 + 小节级）", () => {
    expect(HOOK).toContain('buildClauseLedgerBlock(chapterClauses, { scope: "chapter" })')
    expect(HOOK).toContain('buildClauseLedgerBlock(sectionClauses, { scope: "section" })')
  })

  it("条款来源是「编号树优先、解析报告兜底」，不是只吃解析报告", () => {
    expect(HOOK).toContain("resolveGenerationClauses(")
    expect(HOOK).toContain("activeProject?.tender_text")
  })
})

describe("P0-1 编号条款在解析页可见", () => {
  const PANEL = sourceText("src/components/bid-workspace/ParseReportPanel.tsx")
  const TREE = sourceText("src/components/bid-workspace/parse-report/ParseClauseTreePane.tsx")

  it("解析面板新增「编号条款」分组并渲染编号树", () => {
    expect(PANEL).toContain('id: "clausetree"')
    expect(PANEL).toContain("ParseClauseTreePane")
  })

  it("抽不到时显示「未抽到、需人工确认」，不显示空白", () => {
    expect(TREE).toContain("未抽到编号条款，需人工确认")
  })

  it("条款树按上级标题带原文、可回原文对读", () => {
    expect(TREE).toContain("ParseOriginalDialog")
    expect(TREE).toContain("node.body")
  })
})
