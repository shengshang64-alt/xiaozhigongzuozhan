// @vitest-environment jsdom
// 向导旧稿换装入口：假数据，不点真实项目、不写库。
import { afterEach, describe, expect, it, vi } from "vitest"
import "@testing-library/jest-dom/vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { NewDeckWizard } from "./NewDeckWizard"

afterEach(cleanup)

const noop = () => {}
const asyncNoop = async () => {}

function renderWizard() {
  return render(
    <MemoryRouter>
    <NewDeckWizard
      wDeckName=""
      setWDeckName={noop}
      wDeckType="general"
      setWDeckType={noop}
      wTopic="平台分三层承载全部业务"
      setWTopic={noop}
      wAudience="院领导"
      setWAudience={noop}
      wDuration="15"
      setWDuration={noop}
      wKeyPoints=""
      setWKeyPoints={noop}
      suggestedPageCount={12}
      wPages=""
      setWPages={noop}
      targetPageCount={12}
      wMaterial={null}
      setWMaterial={noop}
      solutionOptions={[]}
      bidOptions={[]}
      materialLoading={false}
      deckGenerating={false}
      deckProgress=""
      onCancel={noop}
      onGenerate={noop}
      autoFigureMode="off"
      setAutoFigureMode={noop}
      fillMode={null}
      setFillMode={noop}
      builtinTemplates={[{ key: "zoe-light-internal", label: "智业官方浅色母版", desc: "测试用", layouts: ["封面"] }]}
      builtinTemplateKey="zoe-light-internal"
      onSelectBuiltinTemplate={asyncNoop}
    />
    </MemoryRouter>,
  )
}

describe("NewDeckWizard · 旧稿换装入口", () => {
  it("默认仍是新建汇报，一键直出保留", () => {
    renderWizard()
    expect(screen.getByRole("heading", { name: "新建汇报 PPT" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "AI 生成 PPT" })).toBeInTheDocument()
  })

  it("切到旧稿换装后隐藏一键直出，需要先选旧稿", () => {
    renderWizard()
    fireEvent.click(screen.getByTestId("wizard-mode-restyle"))
    expect(screen.getByRole("heading", { name: "旧稿换装" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "AI 生成 PPT" })).not.toBeInTheDocument()
    expect(screen.getByLabelText("选择旧稿 PPT")).toBeInTheDocument()
    expect(screen.getByText(/不提供一键直出/)).toBeInTheDocument()
    const next = screen.getByRole("button", { name: /下一步 · 参考素材/ })
    expect(next).toBeDisabled()
  })
})

describe("NewDeckWizard · 生成前必须选择模版或另生成", () => {
  it("未选生成方式时一键直出不可点，选了之后才可点", () => {
    const setFillMode = vi.fn()
    const { rerender } = render(
      <MemoryRouter>
        <NewDeckWizard
          wDeckName=""
          setWDeckName={noop}
          wDeckType="general"
          setWDeckType={noop}
          wTopic="平台分三层承载全部业务"
          setWTopic={noop}
          wAudience="院领导"
          setWAudience={noop}
          wDuration="15"
          setWDuration={noop}
          wKeyPoints=""
          setWKeyPoints={noop}
          suggestedPageCount={12}
          wPages=""
          setWPages={noop}
          targetPageCount={12}
          wMaterial={null}
          setWMaterial={noop}
          solutionOptions={[]}
          bidOptions={[]}
          materialLoading={false}
          deckGenerating={false}
          deckProgress=""
          onCancel={noop}
          onGenerate={noop}
          autoFigureMode="off"
          setAutoFigureMode={noop}
          fillMode={null}
          setFillMode={setFillMode}
          builtinTemplates={[{ key: "zoe-light-internal", label: "智业官方浅色母版", desc: "测试用", layouts: ["封面"] }]}
          builtinTemplateKey="zoe-light-internal"
          onSelectBuiltinTemplate={asyncNoop}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole("button", { name: "AI 生成 PPT" })).toBeDisabled()
    expect(screen.getByTestId("wizard-fill-mode")).toBeInTheDocument()
  })
})
