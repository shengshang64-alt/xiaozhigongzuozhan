/** @vitest-environment jsdom */
/**
 * God Hook 行为网 · 导出簇（R61 · B32「行为网按簇扩展」第四簇）。
 *
 * R57 铺第一张行为网（挂载契约 / 只读边界 / 计费确认 / 大纲失败诊断），R58 补项目 CRUD，
 * R59 补正文精修，R60 补体检与评标（预检半边）。B32 报出的扩展顺序是「… → 正文精修 →
 * 体检与评标 → 导出」，本文件做最后一簇「导出」，且只做**不依赖 LLM**的路径——导出本身
 * 就是「把本地已有产物落成 Word」，不需要打模型网关，天然落在三旁路纪律内。
 *
 * 守**用户能感知**的契约（P0-2 起资质那三条按「默认不拦 + 确认入口」重写）：
 *   ① 导出投标文件：投标无正文 → 给一句能照做的原因、不导出（预检在动态 import 之前，
 *      不白加载 docx + pdf worker 重依赖）；
 *   ② 导出投标文件：有正文 → exportBidDocx(cur) 恰一次 + exportBusy 流转 + 成功提示；
 *   ③ 导出投标文件：默认态命中过期/临期证书 → 弹确认框（列明证书名与到期日）、先不导出；
 *      点「仍然导出」才继续，关掉确认框则零导出；只有显式开硬拦截才直接阻断；
 *   ④ 导出技术偏离表：无偏离表 → 给原因、不导出；
 *   ⑤ 导出技术偏离表：有偏离表 → exportDeviationDocx(cur) 恰一次 + 提示；
 *   ⑥ 全套导出：交卷闸门未确认 → 给「还有 N 个」原因、零导出；
 *   ⑦ 全套导出：五闸门全确认 → 按序导出已就绪五件（bid→deviation→parse→dup_void→eval）；
 *   ⑧ 全套导出：资质口径与单件导出一致（默认命中走确认框、显式硬拦截直接阻断），
 *      不得再从主按钮旁路（R81 补的覆盖缺口）；
 *   ⑨ 资质核验本身未能完成（接口异常）→ 不阻断（维持「只报告不拦截」），但必须可见告知。
 *
 * 与 R57/R58/R59/R60 同一套旁路纪律，但多一个旁路：`./bidFiles` 是导出侧的「输出汇」——
 * 它只被动态 import（注释 R147 写明它连带 docx + pdf worker 重依赖，故按需加载），其内部
 * 逐字节正确性已由 bidFiles.test.ts 覆盖。此处 mock 它只为记录「谁被调用、以什么顺序、传了
 * 哪个项目」，与被 mock 的 `pbJsonRequest`（网络汇）同一性质——被测对象仍是 hook 的导出接线
 * （预检 / busy 流转 / 提示 / 顺序），不是 docx 生成本身。
 */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => {
  const state = {
    calls: [] as { path: string; method: string; body: Record<string, unknown> | null }[],
    toasts: [] as string[],
    exports: [] as { fn: string; kind?: string; projectId?: string }[],
    /** 资质核验接口返回的告警列表（默认空 = 无风险；硬拦截用例里塞过期证书） */
    qualAlerts: [] as Array<Record<string, unknown>>,
    /** 置 true 则让资质核验接口直接抛错，模拟未建台账 / 未登录 / 断网（R81 · B43 用） */
    qualFails: false,
    /** 非空则让导出器抛出该消息的 Error（P25：失败原因可见性用） */
    exportThrows: "",
    project: {} as Record<string, unknown>,
  }
  const chapterWithBody = () => [
    { node_id: "c1", title: "第一章 项目理解", sections: ["1.1 项目背景"], content: "已编制的投标正文", gen_status: "done" as const },
  ]
  /** 一条新格式偏离表行：normalizeDeviationTable 认 clause_text 即产出 row */
  const deviationTableRaw = () => ({
    split_dim: "system",
    rows: [{ clause_id: "d1", clause_no: "1.1", clause_text: "招标要求：系统应支持 XXX", response_level: "full" }],
  })
  const allGatesConfirmed = () => ({
    gates: ["parse", "outline", "compose", "check", "eval"].map((gate) => ({
      gate,
      confirmed_at: "2026-10-21 09:00:00.000Z",
      notes: "",
      forced: false,
    })),
  })
  const freshProject = (): Record<string, unknown> => ({
    id: "p1",
    rh_user_id: "local-user",
    project_name: "导出测试项目",
    tender_no: "",
    hospital: "",
    bid_open_date: "",
    stage: "composing",
    tender_text: "字".repeat(1000),
    parse_report: null,
    parse_config: null,
    bid_outline: [],
    bid_chapters: chapterWithBody(),
    response_map: null,
    dup_report: null,
    void_check: null,
    ai_review: null,
    manual_review: null,
    stage_gates: { gates: [] },
    archived: false,
    deleted_at: "",
    created: "2026-10-21 09:00:00.000Z",
    updated: "2026-10-21 09:00:00.000Z",
  })
  Object.assign(state.project, freshProject())
  return { ...state, freshProject, chapterWithBody, deviationTableRaw, allGatesConfirmed }
})

vi.mock("@/lib/pbJson", () => ({
  pbJsonRequest: async (path: string, init?: RequestInit) => {
    const method = String(init?.method ?? "GET").toUpperCase()
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
    h.calls.push({ path, method, body })
    if (method !== "GET") return { id: "rec-echo", ...(body ?? {}) }
    if (/^\/api\/qual_certs\/summary/.test(path)) {
      if (h.qualFails) throw new Error("qual summary unavailable")
      return { alerts: h.qualAlerts }
    }
    if (/^\/api\/bid_projects\?/.test(path)) return { items: [h.project], totalItems: 1, page: 1, perPage: 200 }
    // 深链 ?project=p1 冷启动列表未到位时走单条 GET 兜底打开（与 R57/R58/R59/R60 同一契约）
    if (/^\/api\/bid_projects\/[^?]+$/.test(path)) return h.project
    return { items: [], totalItems: 0, page: 1, perPage: 200 }
  },
  saveFailureReason: (e: unknown) => String(e),
}))

vi.mock("sonner", () => {
  const rec = (m: unknown) => {
    h.toasts.push(String(m))
  }
  return { toast: Object.assign(rec, { success: rec, error: rec, warning: rec, info: rec, message: rec, loading: rec }) }
})

vi.mock("./bidFiles", () => ({
  exportBidDocx: async (p: { id?: string }) => {
    if (h.exportThrows) throw new Error(h.exportThrows)
    h.exports.push({ fn: "exportBidDocx", projectId: p?.id })
  },
  exportReportDocx: async (kind: string, p: { id?: string }) => {
    if (h.exportThrows) throw new Error(h.exportThrows)
    h.exports.push({ fn: "exportReportDocx", kind, projectId: p?.id })
  },
  exportDeviationDocx: async (p: { id?: string }) => {
    if (h.exportThrows) throw new Error(h.exportThrows)
    h.exports.push({ fn: "exportDeviationDocx", projectId: p?.id })
  },
}))

import { useBidWorkspace } from "./useBidWorkspace"

const wrapper = ({ children }: { children: ReactNode }) => (
  <MemoryRouter initialEntries={["/?project=p1"]}>{children}</MemoryRouter>
)

/** 深链打开 p1，等到 activeProject 就位（后续入口都跑在「有项目」的真实前置上）。 */
async function mountWithProject() {
  const view = renderHook(() => useBidWorkspace(), { wrapper })
  await waitFor(() => expect(view.result.current.activeProject?.id).toBe("p1"))
  return view
}

const exports = () => h.exports

beforeEach(() => {
  h.calls.length = 0
  h.toasts.length = 0
  h.exports.length = 0
  h.qualAlerts.length = 0
  h.qualFails = false
  h.exportThrows = ""
  Object.assign(h.project, h.freshProject())
  localStorage.clear() // 资质硬拦截开关（qual_hard_block）必须逐用例干净
})
afterEach(() => {
  cleanup()
})

describe("R61（B32 第四簇）导出行为网：预检 / 成功路径 / 顺序 / 资质风险确认", () => {
  it("导出投标文件：无正文 → 给原因、不导出（预检在动态 import 之前，不白加载 docx 重依赖）", async () => {
    h.project.bid_chapters = []
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportBidWord()
    })
    expect(h.toasts.join("\n")).toContain("还没有任何正文内容")
    expect(exports(), "无正文却调了导出器").toEqual([])
    expect(result.current.exportBusy).toBe("")
  })

  it("导出投标文件：有正文 → exportBidDocx 恰一次 + busy 流转 + 成功提示", async () => {
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportBidWord()
    })
    expect(exports()).toEqual([{ fn: "exportBidDocx", projectId: "p1" }])
    expect(h.toasts.join("\n")).toContain("投标文件 Word 已导出")
    expect(result.current.exportBusy).toBe("")
  })

  // ---- P0-2（2026-11-27）：默认不拦，命中过期/临期证书时给确认入口 ----
  // 口径翻正后，「默认态点导出」不再直接被堵死：先弹确认框列明哪几张证过期，
  // 用户点「仍然导出」才继续；只有资质台账里显式开启硬拦截（"1"）才直接阻断。
  it("导出投标文件：默认态命中过期证书 → 弹确认框、先不导出", async () => {
    h.qualAlerts = [{ cert_name: "医疗器械经营许可证", bucket: "expired", valid_to: "2026-10-20" }]
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportBidWord()
    })
    expect(exports(), "未经确认就导出了投标文件").toEqual([])
    const req = result.current.exportRiskConfirm
    expect(req, "命中过期证书却没有给出确认入口（默认拦复发）").not.toBeNull()
    expect(req?.description).toContain("医疗器械经营许可证")
    expect(req?.description).toContain("2026-10-20")
    expect(req?.confirmText).toBe("仍然导出")
    expect(result.current.exportBusy).toBe("")
  })

  it("导出投标文件：默认态命中 → 确认后继续导出（确认入口必须真的能放行）", async () => {
    h.qualAlerts = [{ cert_name: "医疗器械经营许可证", bucket: "expired", valid_to: "2026-10-20" }]
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportBidWord()
    })
    expect(result.current.exportRiskConfirm).not.toBeNull()
    await act(async () => {
      result.current.runExportRiskConfirm()
    })
    expect(result.current.exportRiskConfirm).toBeNull()
    expect(exports()).toEqual([{ fn: "exportBidDocx", projectId: "p1" }])
    expect(h.toasts.join("\n")).toContain("投标文件 Word 已导出")
  })

  it("导出投标文件：默认态命中 → 关闭确认框则零导出（不得把取消当默认同意）", async () => {
    h.qualAlerts = [{ cert_name: "医疗器械经营许可证", bucket: "expired", valid_to: "2026-10-20" }]
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportBidWord()
    })
    await act(async () => {
      result.current.closeExportRiskConfirm()
    })
    expect(result.current.exportRiskConfirm).toBeNull()
    expect(exports(), "取消确认却仍导出了投标文件").toEqual([])
  })

  it("导出投标文件：无资质告警 → 不弹确认框、直接导出（正常路径不得被打扰）", async () => {
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportBidWord()
    })
    expect(result.current.exportRiskConfirm).toBeNull()
    expect(exports()).toEqual([{ fn: "exportBidDocx", projectId: "p1" }])
  })

  it("导出投标文件：显式开启硬拦截（qual_hard_block=1 + 过期证书）→ 直接阻断、不弹确认框", async () => {
    localStorage.setItem("qual_hard_block", "1")
    h.qualAlerts = [{ cert_name: "医疗器械经营许可证", bucket: "expired", valid_to: "2026-10-20" }]
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportBidWord()
    })
    expect(h.toasts.join("\n")).toContain("已阻断导出")
    expect(result.current.exportRiskConfirm, "显式硬拦截下仍给了确认入口（等于绕过硬拦截）").toBeNull()
    expect(exports(), "资质硬拦截下仍调了导出器").toEqual([])
  })

  it("导出技术偏离表：无偏离表 → 给原因、不导出", async () => {
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportDeviationWord()
    })
    expect(h.toasts.join("\n")).toContain("还没有技术偏离表")
    expect(exports(), "无偏离表却调了导出器").toEqual([])
  })

  it("导出技术偏离表：有偏离表 → exportDeviationDocx 恰一次 + 提示", async () => {
    h.project.response_map = h.deviationTableRaw()
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportDeviationWord()
    })
    expect(exports()).toEqual([{ fn: "exportDeviationDocx", projectId: "p1" }])
    expect(h.toasts.join("\n")).toContain("技术偏离表 Word 已导出")
  })

  it("全套导出：交卷闸门未确认 → 给「还有 N 个」原因、零导出", async () => {
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportAllDocs()
    })
    // 交卷闸门是 4 类：解析 / 大纲 / 编制 / 检查（不含模拟评标，见 SUBMISSION_GATE_KINDS）。
    // 原断言写 5，是把 eval 也算进去了；导出闸门口径一直是 4。
    expect(h.toasts.join("\n")).toContain("还有 4 个交卷闸门未确认")
    expect(exports(), "闸门未确认却调了导出器").toEqual([])
  })

  it("全套导出：五闸门全确认 → 按序导出已就绪五件（bid→deviation→parse→dup_void→eval）", async () => {
    h.project.stage_gates = h.allGatesConfirmed()
    h.project.response_map = h.deviationTableRaw()
    h.project.parse_report = { scope: "full", sections: [] }
    h.project.dup_report = { items: [] }
    h.project.void_check = { items: [{ clause: "不得出现废标情形" }] }
    h.project.ai_review = { items: [{ scoring_item: "项目理解", max_score: 40 }] }
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportAllDocs()
    })
    expect(exports()).toEqual([
      { fn: "exportBidDocx", projectId: "p1" },
      { fn: "exportDeviationDocx", projectId: "p1" },
      { fn: "exportReportDocx", kind: "parse", projectId: "p1" },
      { fn: "exportReportDocx", kind: "dup_void", projectId: "p1" },
      { fn: "exportReportDocx", kind: "eval", projectId: "p1" },
    ])
    expect(h.toasts.join("\n")).toContain("全套投标文档已导出")
  })

  // ---- R81：资质核验对「全套导出」不再旁路（B43 同一族的开关覆盖缺口）----
  // 组卷导出页的主按钮就是这条路径：它内部同样产出投标文件本体，此前却只过交卷闸门。
  it("全套导出：显式开启硬拦截（qual_hard_block=1 + 过期证书）→ 直接阻断、零导出", async () => {
    localStorage.setItem("qual_hard_block", "1")
    h.qualAlerts = [{ cert_name: "医疗器械经营许可证", bucket: "expired", valid_to: "2026-10-20" }]
    h.project.stage_gates = h.allGatesConfirmed()
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportAllDocs()
    })
    expect(h.toasts.join("\n")).toContain("已阻断导出")
    expect(result.current.exportRiskConfirm).toBeNull()
    expect(exports(), "开着硬拦截却从全套导出旁路出了文件").toEqual([])
  })

  it("全套导出：默认态命中过期证书 → 弹确认框，确认后照常整包导出", async () => {
    h.qualAlerts = [{ cert_name: "医疗器械经营许可证", bucket: "expired", valid_to: "2026-10-20" }]
    h.project.stage_gates = h.allGatesConfirmed()
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportAllDocs()
    })
    expect(exports(), "未经确认就整包导出了").toEqual([])
    expect(result.current.exportRiskConfirm?.description).toContain("医疗器械经营许可证")
    await act(async () => {
      result.current.runExportRiskConfirm()
    })
    expect(exports().map((e) => e.fn), "确认后应照常导出").toContain("exportBidDocx")
    expect(h.toasts.join("\n")).toContain("全套投标文档已导出")
  })

  // ---- R81（B43）：核验本身失败过去被吞成「无风险」，此处钉住「不阻断但必须可见」----
  it("资质核验接口异常：单件导出不被阻断，但要给出可见告知（不再静默跳过）", async () => {
    h.qualFails = true
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportBidWord()
    })
    expect(exports()).toEqual([{ fn: "exportBidDocx", projectId: "p1" }])
    const notice = h.toasts.filter((t) => t.includes("资质"))
    expect(notice.length, "核验未能完成却没有任何提示（静默放行复发）").toBeGreaterThan(0)
    expect(notice.join("\n")).not.toContain("undefined")
  })

  it("资质核验接口异常：全套导出同样照常出文件，并同样给出可见告知", async () => {
    h.qualFails = true
    h.project.stage_gates = h.allGatesConfirmed()
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportAllDocs()
    })
    expect(exports().map((e) => e.fn)).toContain("exportBidDocx")
    expect(h.toasts.filter((t) => t.includes("资质")).length).toBeGreaterThan(0)
  })

  // ---- P25：导出失败必须说出真实原因（此前四个入口一律「导出失败，请稍后重试」，把原因吞成一句空话）----
  // 同文件 `exportPurchaseListWord` / `exportTechParamWord` 早已透出 e.message，本次让其余四个入口对齐同一口径。
  it("导出投标文件失败：透出导出器给出的中文原因，不吞成固定兜底", async () => {
    h.exportThrows = "配图渲染失败：第 2 张图无法解码"
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportBidWord()
    })
    expect(exports(), "导出器失败仍记为导出成功").toEqual([])
    expect(h.toasts.join("\n")).toContain("配图渲染失败：第 2 张图无法解码")
    expect(result.current.exportBusy).toBe("")
  })

  it("导出投标文件失败：英文/内部串回落中文兜底，不外泄内部字段", async () => {
    h.exportThrows = "Packer.toBlob failed: OOM"
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportBidWord()
    })
    const text = h.toasts.join("\n")
    expect(text).toContain("导出失败，请稍后重试")
    expect(text, "内部错误串被直接弹给用户").not.toContain("Packer.toBlob")
    expect(text).not.toContain("OOM")
  })

  it("导出报告失败：透出中文原因（解析/检查/评标三档共用同一入口）", async () => {
    h.exportThrows = "报告内容为空，请先完成解析或检查"
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportReport("parse")
    })
    expect(h.toasts.join("\n")).toContain("报告内容为空，请先完成解析或检查")
    expect(result.current.exportBusy).toBe("")
  })

  it("导出技术偏离表失败：透出中文原因", async () => {
    h.project.response_map = h.deviationTableRaw()
    h.exportThrows = "偏离表行数异常，无法排版"
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportDeviationWord()
    })
    expect(h.toasts.join("\n")).toContain("偏离表行数异常，无法排版")
    expect(result.current.exportBusy).toBe("")
  })

  it("全套导出失败：透出中文原因，且不得报成功", async () => {
    h.project.stage_gates = h.allGatesConfirmed()
    h.project.response_map = h.deviationTableRaw()
    h.exportThrows = "第三份报告生成失败，请重试"
    const { result } = await mountWithProject()
    await act(async () => {
      await result.current.exportAllDocs()
    })
    expect(h.toasts.join("\n")).toContain("第三份报告生成失败，请重试")
    expect(h.toasts.join("\n"), "全套失败仍报成功").not.toContain("全套投标文档已导出")
    expect(result.current.exportBusy).toBe("")
  })
})
