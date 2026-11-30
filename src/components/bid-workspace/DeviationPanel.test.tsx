/** @vitest-environment jsdom */
/**
 * R50（P0-3 长文可见性）UI 回归网：偏离表面板必须把「本次没看到」的行摆到人眼前。
 *
 * 守的是 P0-3 的存在理由——**不可见 ≠ 未响应**，但也绝不能在面板上静默通过：
 *  - 行级：整行淡黄底 + 响应程度列「待人工核对」角标（标题里写明为什么）；
 *  - 组级：分组头显示该组待核对条数；
 *  - 汇总级：统计卡出现「待人工核对」并给出核对指引；
 *  - 反噪音：没有待核对行时以上三处都不出现（否则天天亮黄会让人无视）。
 * 断的是可见性行为，不是「渲染不抛错」。
 */
import { afterEach, describe, expect, it, vi } from "vitest"

// 旁路依赖：技能选择器读 PocketBase 技能池，与本文件的可见性断言无关，直接置空
vi.mock("@/components/common/SkillPicker", () => ({ SkillPickerFor: () => null }))
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import "@testing-library/jest-dom/vitest"
import { DeviationPanel } from "./DeviationPanel"
import type { DeviationRow, DeviationStats, DeviationTable } from "@/pages/BidWorkspace/bidTypes"

afterEach(cleanup)

const rowOf = (over: Partial<DeviationRow> = {}): DeviationRow =>
  ({
    clause_id: "c1",
    clause_text: "投标人须提供三年免费质保",
    source: "招标技术要求",
    response_node: "第五章 售后服务",
    response_level: "full",
    response_summary: "已承诺三年免费质保",
    bid_ref: "",
    ...over,
  }) as DeviationRow

function panel(
  rows: DeviationRow[],
  alignment?: DeviationTable["alignment"],
  tenderText?: string,
  extra: Record<string, unknown> = {},
) {
  const table = { split_dim: "system", rows, generated_at: "2026-10-15T00:00:00.000Z", ...(alignment ? { alignment } : {}) } as DeviationTable
  const st: DeviationStats = {
    total: rows.length,
    full: rows.filter((r) => r.response_level === "full").length,
    partial: rows.filter((r) => r.response_level === "partial").length,
    deviation: rows.filter((r) => r.response_level === "deviation").length,
    needs_review: rows.filter((r) => r.needs_review === true).length,
  }
  const props = {
    clauseGranularity: "system",
    setClauseGranularity: () => {},
    deviationClauseCount: rows.length,
    deviationSourceLabel: "按招标原文标题定位：第五章 采购需求",
    mapLoading: false,
    generateDeviationTable: () => {},
    deviationTable: table,
    deviationSummary: st,
    doneChapterCount: 3,
    jumpToResponseNode: () => {},
    exportDeviationWord: () => {},
    exportBusy: "",
    deviationSkills: {},
    techParamCoverage: { hasParams: false },
    addUncoveredTechParamsToOutline: () => {},
    ...(tenderText !== undefined ? { tenderText } : {}),
    deviationGenMode: "verbatim",
    setDeviationGenMode: () => {},
    deviationPreamble: "完全响应招标文件内容，具体如下：",
    applyDeviationPreamble: () => {},
    updateDeviationRow: () => {},
    deviationGenError: null,
    ...extra,
  } as unknown as Parameters<typeof DeviationPanel>[0]
  return render(<DeviationPanel {...props} />)
}

const INVISIBLE = rowOf({
  response_level: "partial",
  response_node: "未找到响应",
  response_summary: "本次注入范围内无可见证据，需人工核对未注入部分",
  needs_review: true,
})

describe("P0-3 §8 偏离表面板：待人工核对必须看得见", () => {
  it("待核对行：行内角标 + 分组计数 + 统计卡 + 顶部核对指引四处齐全", () => {
    panel([INVISIBLE, rowOf({ clause_id: "c2" })])
    // 行内角标 + 统计卡标签同名，故用 all 断言至少两处
    expect(screen.getAllByText("待人工核对").length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText("待人工核对 1 条")).toBeInTheDocument()
    expect(screen.getByText("待核对 1 条")).toBeInTheDocument()
  })

  it("角标带原因说明（title），不只给一个黄点", () => {
    panel([INVISIBLE, rowOf({ clause_id: "c2" })])
    expect(screen.getByTitle(/没有可定位的响应证据/)).toBeInTheDocument()
  })

  it("兜底口径在面板上可见：说明该条为何被判部分响应", () => {
    panel([INVISIBLE, rowOf({ clause_id: "c2" })])
    expect(screen.getByText("本次注入范围内无可见证据，需人工核对未注入部分")).toBeInTheDocument()
  })

  it("没有待核对行时不亮黄（反噪音）：角标 / 计数 / 指引全部不出现", () => {
    panel([rowOf({ response_level: "partial", response_summary: "已承诺两年质保" })])
    expect(screen.queryByText("待人工核对")).toBeNull()
    expect(screen.queryByText("待核对 1 条")).toBeNull()
    expect(screen.queryByTitle(/没有可定位的响应证据/)).toBeNull()
  })

  it("只提示不阻断：待核对行存在时导出按钮照常可用", () => {
    panel([INVISIBLE])
    expect(screen.getByRole("button", { name: /导出偏离表/ })).toBeEnabled()
  })
})

/**
 * R52（2026-10-15 用户裁定）：① 偏离表一定要原文响应；② 招标要求与响应材料一一对应、方便专家查。
 * 面板必须把这两条的结论摆出来，而不是让人自己数行数、自己去正文找原句。
 */
describe("R52 偏离表面板：原文响应 + 一一对应", () => {
  it("响应列渲染投标文件原文摘录（新口径 response_text），列名点明是原文", () => {
    panel([rowOf({ response_text: "我方承诺提供三年免费质保，质保期内 7×24 小时响应", response_summary: "" })])
    expect(screen.getByText("响应内容（投标文件原文）")).toBeInTheDocument()
    expect(screen.getByText("我方承诺提供三年免费质保，质保期内 7×24 小时响应")).toBeInTheDocument()
  })

  it("存量数据（只有 response_summary）仍渲染在同一列，不出现空列", () => {
    panel([rowOf({ response_summary: "已承诺三年质保" })])
    expect(screen.getByText("已承诺三年质保")).toBeInTheDocument()
  })

  it("非原文行给「非原文」角标并给改法说明（原文响应是硬要求）", () => {
    panel([rowOf({ response_text: "已按要求提供完善售后服务体系", not_verbatim: true })])
    expect(screen.getByText("非原文")).toBeInTheDocument()
    expect(screen.getByText(/非原文响应 1 条/)).toBeInTheDocument()
    expect(screen.getByTitle(/改回正文原句/)).toBeInTheDocument()
  })

  it("原文行不打非原文角标（反噪音）", () => {
    panel([rowOf({ response_text: "我方承诺提供三年免费质保", response_summary: "" })])
    expect(screen.queryByText("非原文")).toBeNull()
  })

  it("一一对应结论直接显示（招标要求 N 条 ↔ 响应 N 行）", () => {
    panel([rowOf(), rowOf({ clause_id: "c2" })], { clause_count: 2, row_count: 2, missing: [], duplicated: [] })
    expect(screen.getByText(/招标要求 2 条 ↔ 响应 2 行/)).toBeInTheDocument()
    expect(screen.getByText(/一一对应/)).toBeInTheDocument()
  })

  it("未完全对应时点名缺行 / 重复行（存量表无 alignment 字段则不显示，不猜）", () => {
    panel([rowOf(), rowOf()], { clause_count: 2, row_count: 2, missing: ["c2"], duplicated: ["c1"] })
    expect(screen.getByText(/未对上：缺 1 行 \/ 重复 1 行/)).toBeInTheDocument()
    cleanup()
    panel([rowOf()])
    expect(screen.queryByText(/条 ↔ 响应/)).toBeNull()
  })

  it("原文响应计数按「已核对」条数给出（待核对行不计入分母）", () => {
    panel([rowOf({ response_text: "我方承诺提供三年免费质保", response_summary: "" }), INVISIBLE])
    expect(screen.getByText(/原文响应 1\/1/)).toBeInTheDocument()
  })

  it("条款原编号优先展示，本表内部 id 退居其下（专家按原编号对回招标文件）", () => {
    panel([rowOf({ clause_no: "5.3.2", clause_id: "c12" })])
    expect(screen.getByText("5.3.2")).toBeInTheDocument()
    expect(screen.getByText("c12")).toBeInTheDocument()
  })
})

/**
 * R54（2026-10-15 用户裁定）：偏离表条款取招标原文采购需求章节，而不是解析报告字段值切句。
 * 面板那行「条款来源」必须显示**实际**来源（原文标题 / 回退解析报告分区），不能写死一句话糊弄。
 */
describe("R54 偏离表面板：条款来源如实显示", () => {
  it("显示实际来源（招标原文标题定位）", () => {
    panel([rowOf()])
    expect(screen.getByText(/按招标原文标题定位：第五章 采购需求/)).toBeInTheDocument()
  })

  it("回退解析报告时同样如实写出（不写死「交货和服务要求」）", () => {
    const table = {
      split_dim: "system",
      rows: [rowOf()],
      generated_at: "2026-10-15T00:00:00.000Z",
    } as DeviationTable
    const props = {
      clauseGranularity: "system",
      setClauseGranularity: () => {},
      deviationClauseCount: 1,
      deviationSourceLabel: "已回退解析报告分区：交货和服务要求",
      mapLoading: false,
      generateDeviationTable: () => {},
      deviationTable: table,
      deviationSummary: { total: 1, full: 1, partial: 0, deviation: 0, needs_review: 0 },
      doneChapterCount: 3,
      jumpToResponseNode: () => {},
      exportDeviationWord: () => {},
      exportBusy: "",
      deviationSkills: {},
      techParamCoverage: { hasParams: false },
      addUncoveredTechParamsToOutline: () => {},
      deviationGenMode: "verbatim",
      setDeviationGenMode: () => {},
      deviationPreamble: "完全响应招标文件内容，具体如下：",
      applyDeviationPreamble: () => {},
      updateDeviationRow: () => {},
    } as unknown as Parameters<typeof DeviationPanel>[0]
    render(<DeviationPanel {...props} />)
    expect(screen.getByText(/已回退解析报告分区：交货和服务要求/)).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// R81（2026-11-08）：长列表分页——偏离表 200 行时实测 4224 DOM 节点 / 338 button / 225ms
// 只切渲染切片：统计卡、待核对提示、Word 导出仍用全量 rows。
// ---------------------------------------------------------------------------
describe("技术偏离表：长列表分页（R81）", () => {
  /** 造 n 行：按 source 分成 groupCount 组，便于验证「跨页分组标注」 */
  function manyRows(n: number, groupCount = 1): DeviationRow[] {
    return Array.from({ length: n }, (_, i) => ({
      clause_id: `c${i + 1}`,
      clause_text: `第 ${i + 1} 条：投标人须提供三年免费质保与 7×24 小时运维响应，重大故障 2 小时内到场处理`,
      clause_no: String(i + 1),
      source: groupCount === 1 ? "招标技术要求" : `来源章 ${(i % groupCount) + 1}`,
      response_node: i % 3 === 0 ? "" : "第五章 售后服务",
      response_level: (i % 4 === 0 ? "full" : i % 4 === 1 ? "partial" : i % 4 === 2 ? "deviation" : "") as
        | "full" | "partial" | "deviation" | "",
      response_summary: `第 ${i + 1} 条已按原文要求作出响应`,
      bid_ref: "",
      needs_review: i % 7 === 0,
    })) as DeviationRow[]
  }

  function renderWith(rows: DeviationRow[]) {
    const table = { split_dim: "system", rows, generated_at: "2026-11-08T00:00:00.000Z" } as DeviationTable
    const st: DeviationStats = {
      total: rows.length,
      full: rows.filter((r) => r.response_level === "full").length,
      partial: rows.filter((r) => r.response_level === "partial").length,
      deviation: rows.filter((r) => r.response_level === "deviation").length,
      needs_review: rows.filter((r) => r.needs_review === true).length,
    }
    const props = {
      clauseGranularity: "system",
      setClauseGranularity: () => {},
      deviationClauseCount: rows.length,
      deviationSourceLabel: "按招标原文标题定位：第五章 采购需求",
      mapLoading: false,
      generateDeviationTable: () => {},
      deviationTable: table,
      deviationSummary: st,
      doneChapterCount: 20,
      jumpToResponseNode: () => {},
      exportDeviationWord: () => {},
      exportBusy: "",
      deviationSkills: {},
      techParamCoverage: { hasParams: false },
      addUncoveredTechParamsToOutline: () => {},
      deviationGenMode: "verbatim",
      setDeviationGenMode: () => {},
      deviationPreamble: "完全响应招标文件内容，具体如下：",
      applyDeviationPreamble: () => {},
      updateDeviationRow: () => {},
    } as unknown as Parameters<typeof DeviationPanel>[0]
    return render(<DeviationPanel {...props} />)
  }

  it("200 行：默认只渲染 100 行（DOM 降到单页量级）", () => {
    const { container } = renderWith(manyRows(200))
    expect(container.querySelectorAll("tbody tr").length).toBe(100)
  })

  it("统计卡仍按全量：总条款 200 / 完全响应 50", () => {
    renderWith(manyRows(200))
    // 统计卡标签与数字成对出现，用最近的容器断言，避免与行内数字混淆
    const cards = screen.getAllByText("总条款")
    expect(cards.length).toBe(1)
    const totalCard = cards[0].parentElement as HTMLElement
    expect(totalCard.textContent).toContain("200")
  })

  it("分页条显示区间与总页数", () => {
    renderWith(manyRows(200))
    const nav = screen.getByRole("navigation", { name: "技术偏离表分页" })
    expect(nav).toBeInTheDocument()
    expect(screen.getByText("1 / 2")).toBeInTheDocument()
    expect(screen.getByText(/共 200 条（每页 100 条）/)).toBeInTheDocument()
  })

  // 200 行在 jsdom 渲染较慢，并行跑会顶默认 5s；只放宽超时（断言不变）。
  it("点下一页渲染第 101–200 条（首条编号 101，不是重复第一页）", { timeout: 20000 }, () => {
    const { container } = renderWith(manyRows(200))
    fireEvent.click(screen.getByRole("button", { name: "下一页" }))
    expect(screen.getByText("2 / 2")).toBeInTheDocument()
    const firstCell = container.querySelector("tbody tr td")
    // 首列渲染 clause_no + clause_id（本夹具 clause_no=101、clause_id=c101）
    expect(firstCell?.textContent).toContain("101")
  })

  // 200 行 × 多列在 jsdom 里渲染本身就慢（单跑 1–2s）；与全量测试并行时首跑还要等
  // 模块转译，实测会顶到默认 5s 上限。只放宽超时，断言不变。
  it("末页禁用下一页/末页，首页禁用上一页/首页", { timeout: 20000 }, () => {
    renderWith(manyRows(200))
    expect(screen.getByRole("button", { name: "上一页" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "首页" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "末页" }))
    expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "末页" })).toBeDisabled()
  })

  it("≤100 行时不出分页条（零视觉噪音）", () => {
    renderWith(manyRows(60))
    expect(screen.queryByRole("navigation", { name: "技术偏离表分页" })).toBeNull()
  })

  it("同一来源跨页时组头如实写「本页 X 条 / 全部 Y 条」", () => {
    // 200 行单一来源 → 第 1 页该来源 100 条，全部 200 条
    renderWith(manyRows(200, 1))
    expect(screen.getByText("本页 100 条 / 全部 200 条")).toBeInTheDocument()
  })

  it("未跨页的来源组头只写「N 条」（不出现多余的本页/全部）", () => {
    renderWith(manyRows(60, 1))
    expect(screen.getByText("60 条")).toBeInTheDocument()
    expect(screen.queryByText(/本页 \d+ 条 \/ 全部/)).toBeNull()
  })
})

describe("技术偏离表：三种生成方式与前导语", () => {
  const extra = {
    clauseGranularity: "l3" as const,
    setClauseGranularity: () => {},
    deviationClauseCount: 4,
    deviationSourceLabel: "按招标原文标题定位：第五章 采购内容及要求 → 二、技术和服务要求",
    mapLoading: false,
    generateDeviationTable: () => {},
    deviationTable: null,
    deviationSummary: { total: 0, full: 0, partial: 0, deviation: 0, needs_review: 0 },
    doneChapterCount: 0,
    jumpToResponseNode: () => {},
    exportDeviationWord: () => {},
    exportBusy: "",
    deviationSkills: {},
    techParamCoverage: { hasParams: false },
    addUncoveredTechParamsToOutline: () => {},
    deviationGenMode: "verbatim" as const,
    setDeviationGenMode: () => {},
    deviationPreamble: "完全响应招标文件内容，具体如下：",
    applyDeviationPreamble: () => {},
    updateDeviationRow: () => {},
  }

  it("提供三种生成方式：摘录正文原文 / AI 逐条深核 / 完全响应", () => {
    render(<DeviationPanel {...(extra as unknown as Parameters<typeof DeviationPanel>[0])} />)
    // R301：grounded 成为默认口径，「完全响应（不摘正文）」保留为形式表兜底
    expect(screen.getByRole("button", { name: "摘录正文原文" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "AI 逐条深核" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "完全响应（不摘正文）" })).toBeInTheDocument()
    expect(screen.getByLabelText("响应前导语")).toHaveValue("完全响应招标文件内容，具体如下：")
  })

  it("完全响应模式不要求正文，可直接生成", () => {
    render(<DeviationPanel {...(extra as unknown as Parameters<typeof DeviationPanel>[0])} />)
    expect(screen.getByRole("button", { name: "生成偏离表" })).toBeEnabled()
  })

  it("摘录正文原文 / AI 深核且无正文时，生成按钮不可用并说明原因", () => {
    for (const mode of ["grounded", "evidence"] as const) {
      const { unmount } = render(
        <DeviationPanel
          {...(extra as unknown as Parameters<typeof DeviationPanel>[0])}
          deviationGenMode={mode}
        />,
      )
      const btn = screen.getByRole("button", { name: "生成偏离表" })
      expect(btn, `${mode} 模式应禁用`).toBeDisabled()
      expect(btn).toHaveAttribute("title", expect.stringMatching(/先有正文/))
      unmount()
    }
  })

  it("生成后改前导语失焦会调用统一更新；单条手改走 updateDeviationRow", () => {
    const applyDeviationPreamble = vi.fn()
    const updateDeviationRow = vi.fn()
    const row = rowOf({
      clause_id: "c1",
      clause_text: "2.1.1 应在接到缺陷报告后 24 小时内给出处理方案",
      response_text: "完全响应招标文件内容，具体如下：\n2.1.1 应在接到缺陷报告后 24 小时内给出处理方案",
      response_summary: "",
      response_node: "原文响应",
      response_level: "full",
    })
    const table = {
      split_dim: "l3",
      rows: [row],
      generated_at: "2026-11-16T00:00:00.000Z",
      gen_mode: "verbatim",
      preamble: "完全响应招标文件内容，具体如下：",
    }
    render(
      <DeviationPanel
        {...(extra as unknown as Parameters<typeof DeviationPanel>[0])}
        applyDeviationPreamble={applyDeviationPreamble}
        updateDeviationRow={updateDeviationRow}
        deviationTable={table as never}
        deviationSummary={{ total: 1, full: 1, partial: 0, deviation: 0, needs_review: 0 }}
        deviationClauseCount={1}
      />,
    )
    const box = screen.getByLabelText("响应前导语")
    fireEvent.change(box, { target: { value: "我方完全响应如下：" } })
    fireEvent.blur(box)
    expect(applyDeviationPreamble).toHaveBeenCalledWith("我方完全响应如下：")
    fireEvent.click(screen.getByRole("button", { name: /完全响应招标文件内容，具体如下：/ }))
    const area = screen.getByLabelText("响应内容-c1")
    fireEvent.change(area, { target: { value: "我方已手改本条响应。" } })
    expect(updateDeviationRow).toHaveBeenCalledWith("c1", { response_text: "我方已手改本条响应。" })
    fireEvent.change(screen.getByLabelText("符合情况-c1"), { target: { value: "partial" } })
    expect(updateDeviationRow).toHaveBeenCalledWith("c1", { response_level: "partial" })
  })
})

describe("P0-1 收口：条款↔响应一对一", () => {
  it("响应只答自己那条 → 徽标显示全部对上，不出现问题清单", () => {
    panel([
      rowOf({
        clause_id: "c1",
        clause_no: "2.1.1",
        clause_text: "系统应支持门诊挂号、收费、退费全流程，挂号与收费数据须实时同步。",
        response_summary: "我公司系统支持门诊挂号、收费、退费全流程，挂号与收费数据实时同步。",
      }),
    ])
    expect(screen.getByRole("button", { name: /一对一 1\/1/ })).toBeInTheDocument()
    expect(screen.queryByText(/响应更像在答/)).not.toBeInTheDocument()
  })

  it("响应写成了别的条款 → 徽标报「疑似混入」，展开后指出更像哪条", () => {
    panel([
      rowOf({
        clause_id: "c1",
        clause_no: "2.1.1",
        clause_text: "系统应支持门诊挂号、收费、退费全流程，挂号与收费数据须实时同步。",
        response_summary: "我公司系统支持住院入出转管理，床位状态实时更新，入出转流程与床位状态保持一致。",
      }),
      rowOf({
        clause_id: "c2",
        clause_no: "2.1.2",
        clause_text: "系统应支持住院入出转管理，床位状态应实时更新。",
        response_summary: "支持住院入出转管理，床位状态实时更新。",
      }),
    ])
    const badge = screen.getByRole("button", { name: /疑似混入 1/ })
    fireEvent.click(badge)
    expect(screen.getByText(/响应更像在答/)).toBeInTheDocument()
    expect(screen.getByText("2.1.2", { selector: "span.font-mono" })).toBeInTheDocument()
    // 只提示不阻断：明确写出不会自动改写
    expect(screen.getByText(/不会自动拆分或改写响应/)).toBeInTheDocument()
  })

  it("没有响应内容时不出徽标（无内容不判断，避免空表刷红）", () => {
    panel([rowOf({ clause_id: "c1", clause_no: "2.1.1", response_summary: "" })])
    expect(screen.queryByRole("button", { name: /一对一/ })).not.toBeInTheDocument()
  })
})

describe("P0-1 收口：偏离表回招标原文对读", () => {
  const TENDER = [
    "第五章 采购内容及要求",
    "二、技术和服务要求",
    "2.1.1 系统应支持门诊挂号、收费、退费全流程，挂号与收费数据须实时同步。",
    "2.1.2 系统应支持住院入出转管理，床位状态应实时更新。",
  ].join("\n")

  it("传了招标原文 → 每行条款有「看原文」，点开定位到原文行", () => {
    panel(
      [
        rowOf({
          clause_id: "c1",
          clause_no: "2.1.1",
          clause_text: "系统应支持门诊挂号、收费、退费全流程，挂号与收费数据须实时同步。",
        }),
      ],
      undefined,
      TENDER,
    )
    fireEvent.click(screen.getAllByRole("button", { name: /看原文/ })[0])
    expect(screen.getByText(/回招标原文核对/)).toBeInTheDocument()
  })

  it("没传招标原文 → 不渲染「看原文」（不做点了没反应的按钮）", () => {
    panel([rowOf({ clause_id: "c1" })])
    expect(screen.queryByRole("button", { name: /看原文/ })).not.toBeInTheDocument()
  })
})

/**
 * P26（Midscene 目视评审）：偏离表生成失败此前只弹一次性 toast——几秒后状态栏清空，
 * 面板与「从未生成」完全无差别，用户既看不出上次失败、也看不出为什么失败。
 * evidence 模式每次重跑都是一次收费模型调用，失败原因不该蒸发。
 * 守的是「失败持久可见 + 就地重试」，不是「渲染不抛错」。
 */
describe("P26 偏离表生成失败：持久可见、可就地重试", () => {
  it("有失败原因 → role=alert 的持久失败条，写出原因并给重试入口", () => {
    panel([], undefined, undefined, { deviationGenError: "偏离表解析失败，请重试" })
    const alert = screen.getByRole("alert")
    expect(alert).toHaveAttribute("data-deviation-gen-error")
    expect(screen.getByText("上次偏离表生成失败")).toBeInTheDocument()
    // 原因原样透出，不吞成一句空话
    expect(screen.getByText("偏离表解析失败，请重试")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /重试/ })).toBeInTheDocument()
  })

  it("点「重试」直接复用同一生成入口（不另造一条重试路径）", () => {
    const onGenerate = vi.fn()
    // 条款数 > 0 才会真的允许点：失败条里的重试与右上角生成按钮共用同一 disabled 判定
    panel([], undefined, undefined, {
      deviationGenError: "模型超时，请稍后重试",
      deviationClauseCount: 6,
      generateDeviationTable: onGenerate,
    })
    fireEvent.click(screen.getByRole("button", { name: /重试/ }))
    expect(onGenerate).toHaveBeenCalledTimes(1)
  })

  it("条件不满足（如没有正文）时重试禁用，并说明该先做什么（不是干放一个点不动的按钮）", () => {
    panel([], undefined, undefined, { deviationGenError: "偏离表生成失败，请重试", deviationClauseCount: 0 })
    expect(screen.getByRole("button", { name: /重试/ })).toBeDisabled()
    expect(screen.getByText(/条件满足后即可重试/)).toBeInTheDocument()
  })

  it("生成中重试按钮禁用并换文案（避免连点重复计费）", () => {
    panel([], undefined, undefined, { deviationGenError: "模型超时，请稍后重试", mapLoading: true })
    expect(screen.getByRole("button", { name: /重试/ })).toBeDisabled()
    expect(screen.getByText("正在重新生成…")).toBeInTheDocument()
  })

  it("已有旧偏离表时重新生成失败，失败条照样压在表格上方（旧表还在不等于这次成功了）", () => {
    panel([rowOf()], undefined, undefined, { deviationGenError: "偏离表生成失败，请重试" })
    expect(screen.getByRole("alert")).toBeInTheDocument()
    // 旧表仍在渲染，失败条不遮住既有数据
    expect(screen.getAllByText("技术偏离表").length).toBeGreaterThan(0)
  })

  it("没有失败原因时不出现失败条（反噪音：不能让失败条常驻）", () => {
    panel([rowOf()])
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByText("上次偏离表生成失败")).toBeNull()
  })
})
