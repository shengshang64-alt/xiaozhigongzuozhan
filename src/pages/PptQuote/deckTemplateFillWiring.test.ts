// 接线哨兵：一键直出也要抽场景模版；缺素材再走 AI 生图；生成前必须先选方式（2026-12-01）
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const here = dirname(fileURLToPath(import.meta.url))
const USE = readFileSync(join(here, "usePptQuote.ts"), "utf8")
const WIZARD = readFileSync(join(here, "../../components/ppt-quote/NewDeckWizard.tsx"), "utf8")
const EDITOR = readFileSync(join(here, "../../components/ppt-quote/SlideEditor.tsx"), "utf8")
const SAN = readFileSync(join(here, "pptQuoteTypes.ts"), "utf8")
const FILL = readFileSync(join(here, "deckFillMode.ts"), "utf8")
const PREVIEW = readFileSync(join(here, "../../components/ppt-quote/SlidePreviewGrid.tsx"), "utf8")

function sliceFn(name: string): string {
  const re = new RegExp(`const ${name} = useCallback\\(`)
  const m = re.exec(USE)
  if (!m) throw new Error(`未找到 ${name}`)
  const start = m.index
  const next = USE.slice(start + m[0].length).search(/\n {2}const [A-Za-z]/)
  return next >= 0 ? USE.slice(start, start + m[0].length + next) : USE.slice(start, start + 12000)
}

describe("一键直出与确认大纲都会抽场景模版", () => {
  it("单发全册成功分支也会调用 attachLibrarySceneRefs，并回写来源", () => {
    const oneClick = sliceFn("doGenerateDeck")
    expect(oneClick).toContain("attachLibrarySceneRefs")
    expect(oneClick).toContain("applyPlanProvenanceToSlides")
    expect(oneClick).toContain("mustAttachLibraryScenes")
  })

  it("确认大纲路径仍然先展示抽到或缺现成页，生成前再填模版", () => {
    const draft = sliceFn("draftDeckOutline")
    const run = sliceFn("runDeckGeneration")
    expect(draft).toContain("attachLibrarySceneRefs")
    expect(draft).toContain("缺现成页")
    expect(run).toContain("applyTemplateImagesToSlides")
    expect(run).toContain("applyDeckTextPolicy")
  })
})

describe("生成前必须先选择按模版还是另行生成", () => {
  it("一键直出和确认后再生成都会校验 fillMode", () => {
    expect(sliceFn("startDeckGeneration")).toContain("requireFillMode")
    expect(sliceFn("generateFromOutline")).toContain("requireFillMode")
  })

  it("向导在真正开始生成前展示选择，不设默认值悄悄走一条路", () => {
    expect(WIZARD).toContain("FillModePicker")
    expect(WIZARD).toContain("fillMode")
    expect(FILL).toContain("按照模版生成")
    expect(FILL).toContain("生成别的")
  })
})

describe("sanitizeDeck 保留模版来源字段", () => {
  it("sanitize 时调用 pickSlideProvenance，不丢掉 kind / sourceRefs / libraryScene / refPages", () => {
    const fn = SAN.slice(SAN.indexOf("export function sanitizeDeck"), SAN.indexOf("export function sanitizeQuote"))
    expect(fn).toContain("pickSlideProvenance")
  })
})

describe("缺素材时走 AI 生图回退", () => {
  it("整册配图在本地未命中后调用 generateAiImage", () => {
    const run = sliceFn("runAutoFigure")
    expect(run).toContain("decideSlideImageAction")
    expect(run).toContain("generateAiImage")
    expect(run).not.toContain("searchImages(")
  })

  it("单页配图同样本地优先、找不到再 AI 生图", () => {
    const fn = sliceFn("searchAndAttachImage")
    expect(fn).toContain("decideSlideImageAction")
    expect(fn).toContain("generateAiImage")
  })
})

describe("单页生成与按意见重新生成", () => {
  it("编辑器提供按修改意见重新生成本页的入口", () => {
    expect(EDITOR).toContain("修改意见")
    expect(EDITOR).toContain("重新生成本页")
    expect(EDITOR).toContain("生成本页")
    expect(USE).toContain("regenerateSlideWithComment")
    expect(USE).toContain("generateOneSlide")
    expect(USE).toContain("decideRegenPolicy")
  })
})

describe("预览可选多页按意见重新生成", () => {
  it("预览网格支持勾选不满意的页并带修改意见重生", () => {
    expect(PREVIEW).toContain("onRegenerateSelected")
    expect(PREVIEW).toContain("按意见重新生成所选页")
    expect(USE).toContain("regenerateSelectedSlides")
  })
})
