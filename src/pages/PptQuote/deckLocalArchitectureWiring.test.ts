// ---------------------------------------------------------------------------
// 接线哨兵：整册生成两条路径统一走本地架构库（2026-11-19）
//
// 用户口径：
//   ① 「确认大纲后再生成」与「一键直出」必须走同一套本地 01_架构图 匹配；
//   ② 配不上标「缺本地架构图」，不用网图/AI 插画/医院外景病房氛围图顶上；
//   ③ 编辑器「单页搜图」本地未命中时默认不联网，先提示没有本地架构图。
//
// 风格同 deckPagedMaterialWiring.test.ts / deckFidelityWiring.test.ts（源码扫描，无需 jsdom）：
// 这类接线最容易被后续改动悄悄拆掉（例如又加回一个联网兜底分支），所以用源码断言钉住。
// ---------------------------------------------------------------------------
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const here = dirname(fileURLToPath(import.meta.url))
const USE = readFileSync(join(here, "usePptQuote.ts"), "utf8")
const GATE = readFileSync(join(here, "deckFigureGate.ts"), "utf8")
const LOCALA = readFileSync(join(here, "deckLocalArchitecture.ts"), "utf8")
const SLIDE_EDITOR = readFileSync(join(here, "../../components/ppt-quote/SlideEditor.tsx"), "utf8")
const WIZARD = readFileSync(join(here, "../../components/ppt-quote/NewDeckWizard.tsx"), "utf8")
const PROMPTS = readFileSync(join(here, "pptQuoteTypes.ts"), "utf8")

/** 取某个 useCallback 函数体的源码片段 */
function sliceFn(name: string): string {
  const re = new RegExp(`const ${name} = useCallback\\(`)
  const m = re.exec(USE)
  if (!m) throw new Error(`未找到 ${name}`)
  const start = m.index
  const next = USE.slice(start + m[0].length).search(/\n {2}const [A-Za-z]/)
  return next >= 0 ? USE.slice(start, start + m[0].length + next) : USE.slice(start, start + 8000)
}

describe("两条生成路径统一接本地架构库", () => {
  it("一键直出与确认大纲后生成都调用同一个 runAutoFigure", () => {
    const oneClick = sliceFn("doGenerateDeck")
    const confirm = sliceFn("runDeckGeneration")
    expect(oneClick).toContain("runAutoFigureRef.current?.(")
    expect(confirm).toContain("runAutoFigureRef.current?.(")
    // 两条路径都只在开关非 off 时触发，口径一致
    expect(oneClick).toContain('if (autoFigureMode !== "off")')
    expect(confirm).toContain('if (autoFigureMode !== "off")')
  })

  it("生成后跑的是本地架构图匹配，未命中写「缺本地架构图」", () => {
    const run = sliceFn("runAutoFigure")
    expect(run).toContain("tryAttachFromLibrary")
    expect(run).toContain("markSlideMissingArchitecture")
    expect(run).toContain("planFigureActions")
    expect(run).toContain("buildDeckVisualPlan")
  })

  it("整册链路不再联网搜图、不再 AI 生图", () => {
    const run = sliceFn("runAutoFigure")
    expect(run).not.toContain("searchImages(")
    expect(run).not.toContain("generateAiImage(")
    expect(run).not.toContain("urlToDataUrl(")
    // usePptQuote 整体也不再依赖这两个远程图源
    expect(USE).not.toContain("generateAiImage")
    expect(USE).not.toContain("searchImages")
  })

  it("tryAttachFromLibrary 只认在用 01_架构图", () => {
    const fn = sliceFn("tryAttachFromLibrary")
    expect(fn).toContain("decideLocalArchitectureAction")
    expect(fn).toContain("localArchitectureAlt")
    expect(fn).not.toContain("matchMaterials(")
  })
})

describe("配图计划模块只排本地取图", () => {
  it("动作只剩 skip / local，没有远程动作", () => {
    expect(GATE).toContain('export type FigureAction = "skip" | "local"')
    expect(GATE).not.toContain('"search" | "ai"')
    expect(GATE).not.toContain("detectFigureCapability")
  })

  it("缺项页只标缺，不配图", () => {
    expect(GATE).toContain("缺项页只标缺，不配图")
  })

  it("决策模块明确禁止网图/插画兜底", () => {
    expect(LOCALA).toContain("调用方不得再走 Pexels/Unsplash/Pixabay 或 AI 插画兜底")
  })
})

describe("编辑器单页搜图：本地未命中默认不联网", () => {
  it("searchAndAttachImage 只查本地架构图，未命中标缺并提示", () => {
    const fn = sliceFn("searchAndAttachImage")
    expect(fn).toContain("decideLocalArchitectureAction")
    expect(fn).toContain("markSlideMissingArchitecture")
    expect(fn).toContain("已标「缺本地架构图」")
    expect(fn).not.toContain("searchImages(")
    expect(fn).not.toContain("generateAiImage(")
  })

  it("编辑器按钮文案已改为本地匹配，不再声称联网搜图", () => {
    expect(SLIDE_EDITOR).toContain("匹配本地架构图")
    expect(SLIDE_EDITOR).not.toContain("联网搜图首张")
    expect(SLIDE_EDITOR).toContain("本地未命中时不会联网搜图")
    // 缺图状态在页面上可见
    expect(SLIDE_EDITOR).toContain("缺本地架构图")
  })

  it("向导配图开关不再提供图库/AI 插画选项", () => {
    expect(WIZARD).toContain("整册配图：从本地架构图库取")
    expect(WIZARD).not.toContain("搜图 + AI 插画")
    expect(WIZARD).not.toContain("仅联网搜图")
  })
})

describe("提示词：imageHint 只写架构主题", () => {
  it("不再要求模型给实景照片关键词", () => {
    // 断言的是提示词正文（含"imageHint"的那几行），不是注释里的反例说明
    const hintLines = PROMPTS.split("\n").filter((l) => l.includes("imageHint") && !l.trimStart().startsWith("//"))
    expect(hintLines.length).toBeGreaterThan(0)
    for (const line of hintLines) expect(line).not.toContain("真实照片")
    expect(PROMPTS).toContain("禁止写实景词")
    expect(PROMPTS).toContain("整册配图只从素材库「01_架构图」取")
  })
})
