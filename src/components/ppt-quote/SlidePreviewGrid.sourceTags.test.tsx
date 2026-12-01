// @vitest-environment jsdom
// PPT 页面预览：页型、缺图、来源三类标记必须看得出（任务书 P0-2 明确要求）。
//
// 为什么补这一层：预览缩略图是用户唯一能「扫一遍就知道哪几页有问题」的地方。
// 之前只有页型徽标与「缺图示」，来源（知识库 / 本地架构图 / 用户素材）与
// 「缺本地架构图」都不可见，用户必须逐页点进去才知道这页有没有本地依据。
import { afterEach, describe, expect, it, vi } from "vitest"
import "@testing-library/jest-dom/vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { SlidePreviewGrid } from "./SlidePreviewGrid"
import type { Slide } from "@/pages/PptQuote/pptQuoteTypes"

afterEach(() => cleanup())

function slide(patch: Partial<Slide> & { id: string; title: string }): Slide {
  return { bullets: [], notes: "", ...patch } as Slide
}

const noop = () => {}

describe("slide 来源标记", () => {
  it("知识库来源 → 显示「知识库」", () => {
    render(
      <SlidePreviewGrid
        deckName="合成册"
        onEdit={noop}
        slides={[
          slide({
            id: "s1",
            title: "数据治理需要主索引先行",
            sourceRefs: [{ chunkId: "kb-atom:a1", materialName: "知识库 · 合成-主索引要点", excerpt: "…", kind: "content" }],
          }),
        ]}
      />,
    )
    expect(screen.getByText("知识库")).toBeInTheDocument()
  })

  it("本地架构图来源 → 显示「本地架构图」", () => {
    render(
      <SlidePreviewGrid
        deckName="合成册"
        onEdit={noop}
        slides={[
          slide({
            id: "s2",
            title: "平台分层架构",
            sourceRefs: [{ chunkId: "m1", materialName: "素材库 · 01_架构图 一体化平台", excerpt: "…", kind: "content" }],
          }),
        ]}
      />,
    )
    expect(screen.getByText("本地架构图")).toBeInTheDocument()
  })

  it("标了缺本地架构图且没配图 → 显示「缺本地架构图」", () => {
    render(
      <SlidePreviewGrid
        deckName="合成册"
        onEdit={noop}
        slides={[slide({ id: "s3", title: "总体架构", kind: "architecture", pendingFields: ["缺本地架构图"] })]}
      />,
    )
    expect(screen.getByText("缺本地架构图")).toBeInTheDocument()
  })

  it("没有来源时既不显示来源标记、也不编一条「AI 生成」", () => {
    render(<SlidePreviewGrid deckName="合成册" onEdit={noop} slides={[slide({ id: "s4", title: "结论页" })]} />)
    expect(screen.queryByText("知识库")).not.toBeInTheDocument()
    expect(screen.queryByText("本地架构图")).not.toBeInTheDocument()
    expect(screen.queryByText("素材")).not.toBeInTheDocument()
    expect(screen.queryByText(/AI 生成/)).not.toBeInTheDocument()
  })

  it("页型徽标与来源标记可以同时出现（一页多信息不互相顶掉）", () => {
    render(
      <SlidePreviewGrid
        deckName="合成册"
        onEdit={noop}
        slides={[
          slide({
            id: "s5",
            title: "平台分三层",
            kind: "architecture",
            figures: [{ type: "architecture", title: "架构", layers: [{ name: "业务层", modules: ["HIS"] }] }],
            sourceRefs: [{ chunkId: "m1", materialName: "01_架构图 · 平台分层", excerpt: "…", kind: "content" }],
          }),
        ]}
      />,
    )
    expect(screen.getByText("分层架构")).toBeInTheDocument()
    expect(screen.getByText("本地架构图")).toBeInTheDocument()
  })

  // P18：标题曾与 3-5 个 shrink-0 徽标挤在同一行，17 字的正常标题被截成「4 级靠人工补录，数…」，
  // 且 truncate 没有 title 属性，扫预览时既看不出全句也悬停不出全句。现在标题独占一行可折两行、带 title。
  it("标题不被徽标挤成半句：可折两行、悬停可看全句、徽标在下一行", () => {
    const fullTitle = "4 级靠人工补录，数据源头无从追溯"
    render(
      <SlidePreviewGrid
        deckName="合成册"
        onEdit={noop}
        slides={[
          slide({
            id: "s7",
            title: fullTitle,
            kind: "bullets",
            role: "problem",
            layout: "image-right",
          }),
        ]}
      />,
    )
    const titleEl = screen.getByText(fullTitle).closest("span")
    expect(titleEl).not.toBeNull()
    expect(titleEl).toHaveClass("line-clamp-2")
    expect(titleEl).not.toHaveClass("truncate")
    expect(titleEl).toHaveAttribute("title", fullTitle)
    // 徽标必须落在标题所在行之外——否则又会退回「标题 + 徽标抢一行」的挤字
    const layoutBadge = screen.getByText("文左图右")
    expect(titleEl!.parentElement!.contains(layoutBadge)).toBe(false)
  })

  it("有配图的缺图标记页不再标「缺本地架构图」（已补上就不该继续标）", () => {
    render(
      <SlidePreviewGrid
        deckName="合成册"
        onEdit={noop}
        slides={[
          slide({
            id: "s6",
            title: "总体架构",
            kind: "architecture",
            image: "data:image/png;base64,AA==",
            imageAlt: "本地架构图 · 平台分层",
            pendingFields: ["缺本地架构图"],
          }),
        ]}
      />,
    )
    expect(screen.queryByText("缺本地架构图")).not.toBeInTheDocument()
  })
})

it("抽到模版页时显示模版来源，匹配不到显示缺现成页", () => {
    const { rerender } = render(
      <SlidePreviewGrid
        deckName="合成册"
        onEdit={noop}
        slides={[slide({ id: "s8", title: "平台总体架构", libraryScene: { status: "matched", fileName: "04-总体架构.pptx", sceneLabel: "总体架构" } })]}
      />,
    )
    expect(screen.getByText(/04-总体架构/)).toBeInTheDocument()
    rerender(
      <SlidePreviewGrid
        deckName="合成册"
        onEdit={noop}
        slides={[slide({ id: "s9", title: "谢谢聆听", libraryScene: { status: "missing" } })]}
      />,
    )
    expect(screen.getByText("缺现成页")).toBeInTheDocument()
  })

describe("预览多选按意见重新生成", () => {
  it("勾选页并填写修改意见后才能重新生成所选页", () => {
    const onRegen = vi.fn()
    // vi imported below if missing — inject import if needed
    render(
      <SlidePreviewGrid
        deckName="合成册"
        onEdit={noop}
        onRegenerateSelected={onRegen}
        slides={[
          slide({ id: "s-a", title: "总体架构" }),
          slide({ id: "s-b", title: "分期路径" }),
        ]}
      />,
    )
    expect(screen.getByTestId("preview-regen-bar")).toBeInTheDocument()
    const go = screen.getByRole("button", { name: "按意见重新生成所选页" })
    expect(go).toBeDisabled()
    fireEvent.click(screen.getByLabelText("选择第 1 页重新生成"))
    fireEvent.change(screen.getByLabelText("所选页的修改意见"), {
      target: { value: "标题再短一点，换一张分层架构图" },
    })
    const ready = screen.getByRole("button", { name: "按意见重新生成所选页（1）" })
    expect(ready).toBeEnabled()
    fireEvent.click(ready)
    expect(onRegen).toHaveBeenCalledWith(["s-a"], "标题再短一点，换一张分层架构图")
  })
})
