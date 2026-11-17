/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest"
import "@testing-library/jest-dom/vitest"
import { render, screen } from "@testing-library/react"
import { AssemblyHardReqChecklist } from "./AssemblyHardReqChecklist"
import { reportFromResponseSection } from "@/pages/BidWorkspace/assemblyHardRequirements"

describe("AssemblyHardReqChecklist · 有抽到 / 未抽到", () => {
  it("抽到的展示出处，未抽到的标明需人工确认", () => {
    const report = reportFromResponseSection({
      structured: {
        kind: "fields",
        fields: [{ label: "装订份数", value: "正本一份，副本四份，胶装成册" }],
      },
    })
    render(<AssemblyHardReqChecklist projectId="fixture-a" report={report} />)
    expect(screen.getByText("组卷硬要求")).toBeInTheDocument()
    expect(screen.getByText("胶装成册")).toBeInTheDocument()
    expect(screen.getByText("正本一份，副本四份")).toBeInTheDocument()
    expect(screen.getAllByText("已抽到").length).toBe(2)
    expect(screen.getAllByText("未抽到、需人工确认").length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/来源：.*装订份数/).length).toBeGreaterThanOrEqual(1)
  })

  it("空报告三项都未抽到，不编造份数或暗标", () => {
    render(<AssemblyHardReqChecklist projectId="fixture-b" report={null} />)
    expect(screen.getAllByText("未抽到、需人工确认").length).toBeGreaterThanOrEqual(3)
    expect(screen.queryByText("正本一份")).toBeNull()
    expect(screen.queryByText("是（暗标）")).toBeNull()
  })
})
