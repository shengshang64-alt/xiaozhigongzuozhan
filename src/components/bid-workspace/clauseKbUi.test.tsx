// @vitest-environment jsdom
// P0-1 / P0-3 页面级渲染验收（jsdom + Testing Library，合成夹具）。
//
// 为什么要有这一层：纯函数单测证明「算得对」，源码哨兵证明「接线在」，
// 但它们都不证明「用户真的能在页面上看见」。这三个组件正是任务书要求
// 「越界要能看见 / 知识库未覆盖要能看见 / 抽不到条款要能看见」的落点，
// 所以按真实渲染断言文字与交互。
import { afterEach, describe, expect, it, vi } from "vitest"
import "@testing-library/jest-dom/vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

// 本仓 vitest 未开 globals，Testing Library 的自动清理不会挂上；
// 不手动 cleanup 会让上一个用例的 DOM 留在文档里（同一文案出现两处，断言随机红）。
afterEach(() => cleanup())
import { KbGroundingCard } from "./KbGroundingCard"
import { OverreachCheckBar } from "./OverreachCheckBar"
import { ParseClauseTreePane } from "./parse-report/ParseClauseTreePane"
import { buildKbGroundingLedger, chapterKbGrounding, syncNoteSourceCount } from "@/pages/BidWorkspace/kbGrounding"
import { resolveAlignedClauseSet, type OverreachFlag } from "@/pages/BidWorkspace/clauseAlignment"
import type { Chapter } from "@/pages/SolutionStudio/solutionTypes"

// 合成招标夹具。技术章节正文要足够长（定位逻辑对 <200 字的「技术和服务要求」会当成
// 正文引用句而不收窄，这是既有口径），夹具按真实技术章的规模写，不为测试改门槛。
const SYNTH_TENDER = [
  "第五章 采购内容及要求",
  "二、技术和服务要求",
  "2 总体技术要求",
  "2.1 系统功能要求",
  "2.1.1 系统应支持门诊挂号、收费、退费全流程，挂号与收费数据须实时同步。",
  "2.1.2 系统应支持住院入出转管理，床位状态应实时更新。",
  "2.1.3 系统应支持门诊医生站与住院医生站，医嘱、处方与病历数据须保持一致。",
  "2.1.4 系统应支持检验检查申请与报告回传，报告状态变化须实时同步到医生站。",
  "2.2 安全与接口要求",
  "2.2.1 系统应按等级保护 2.0 第三级要求设计，接口须符合医院信息互联互通标准。",
  "2.2.2 系统应提供统一身份认证与权限管理，操作日志须留存不少于六个月。",
  "2.3 服务要求",
  "2.3.1 投标人应提供实施方案，明确实施阶段、人员投入与进度安排。",
  "2.3.2 投标人应提供服务保障方案，明确故障响应时限与运维巡检安排。",
  "第六章 投标文件格式",
].join("\n")

const CHAPTER: Chapter = {
  node_id: "n1",
  title: "第二章 系统功能",
  sections: ["2.1 门诊与住院"],
  content: "正文",
  gen_status: "done",
}

describe("KbGroundingCard：来源与未覆盖在页面上真的看得见", () => {
  it("命中时显示来源笔记标题、片段与可用条款", () => {
    const ledger = buildKbGroundingLedger({
      query: "门诊挂号",
      librarySize: 30,
      docHits: [{ title: "合成-门诊挂号收费实施说明", headingPath: "3.2 门诊", snippet: "挂号与收费数据实时同步。" }],
      clauses: resolveAlignedClauseSet(SYNTH_TENDER).clauses,
    })
    const ch: Chapter = { ...CHAPTER, kb_grounding: chapterKbGrounding(ledger) ?? undefined }
    render(<KbGroundingCard chapter={ch} />)
    expect(screen.getByText("知识库已命中")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /知识库已命中/ }))
    expect(screen.getByText(/合成-门诊挂号收费实施说明/)).toBeInTheDocument()
    expect(screen.getByText(/挂号与收费数据实时同步/)).toBeInTheDocument()
  })

  it("未命中时显示「知识库未覆盖」并要求人工补写，不假装有来源", () => {
    const ledger = buildKbGroundingLedger({
      query: "无命中",
      librarySize: 30,
      clauses: resolveAlignedClauseSet(SYNTH_TENDER).clauses,
    })
    const ch: Chapter = { ...CHAPTER, kb_grounding: chapterKbGrounding(ledger) ?? undefined }
    render(<KbGroundingCard chapter={ch} />)
    expect(screen.getByText("知识库未覆盖")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /知识库未覆盖/ }))
    expect(screen.getByText(/没有可引用的知识库来源/)).toBeInTheDocument()
    // 【待填】在提示语里出现多处（说明 + 条款提示），用 getAllByText 断言「至少一处」
    expect(screen.getAllByText(/【待填】/).length).toBeGreaterThan(0)
    expect(screen.getByText(/知识库未覆盖的条款/, { exact: false })).toBeInTheDocument()
  })

  it("存量章节没有台账时显示「未记录」，不推断成已覆盖", () => {
    render(<KbGroundingCard chapter={CHAPTER} />)
    expect(screen.getByText("未记录知识库依据")).toBeInTheDocument()
  })

  it("商务骨架章不显示知识库卡（那类章由线下填写）", () => {
    const { container } = render(<KbGroundingCard chapter={{ ...CHAPTER, part: "biz" }} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe("OverreachCheckBar：越界逐句可见、删除前二次确认", () => {
  const flags: OverreachFlag[] = [
    {
      id: "o1",
      chapterId: "n1",
      chapterTitle: "第二章 系统功能",
      kind: "capability",
      term: "区块链",
      sentence: "本系统采用区块链存证，保证数据不可篡改。",
      reason: "招标原文与已抽条款都没有出现「区块链」，建议核对后删除。",
    },
  ]

  it("只在真检出时出现，并给出条数与类型", () => {
    const { container: empty } = render(<OverreachCheckBar flags={[]} locked={false} onRemove={() => {}} />)
    expect(empty).toBeEmptyDOMElement()
    render(<OverreachCheckBar flags={flags} locked={false} onRemove={() => {}} />)
    expect(screen.getByText(/疑似越界 1 处/)).toBeInTheDocument()
  })

  it("展开后能看到命中句与理由，点删除要先确认", () => {
    const onRemove = vi.fn()
    render(<OverreachCheckBar flags={flags} locked={false} onRemove={onRemove} />)
    fireEvent.click(screen.getByRole("button", { name: /疑似越界 1 处/ }))
    expect(screen.getByText(/本系统采用区块链存证/)).toBeInTheDocument()
    expect(screen.getByText(/建议核对后删除/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /删这句/ }))
    expect(onRemove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: /确认删这句/ }))
    expect(onRemove).toHaveBeenCalledWith(flags[0])
  })

  it("归档只读时删除按钮禁用（不写库）", () => {
    render(<OverreachCheckBar flags={flags} locked onRemove={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: /疑似越界 1 处/ }))
    const btn = screen.getByRole("button", { name: /删这句/ })
    expect(btn).toBeDisabled()
  })
})

describe("ParseClauseTreePane：编号条款按层级可见，抽不到如实说", () => {
  it("按 2 / 2.1 / 2.1.1 展示，上位标题与原文都在", () => {
    render(<ParseClauseTreePane tenderText={SYNTH_TENDER} />)
    expect(screen.getByText("编号条款")).toBeInTheDocument()
    expect(screen.getByText("2.1.1")).toBeInTheDocument()
    expect(screen.getByText("2.1.2")).toBeInTheDocument()
    expect(screen.getByText(/挂号与收费数据须实时同步/)).toBeInTheDocument()
    expect(screen.getByText(/系统功能要求/)).toBeInTheDocument()
  })

  it("抽不到时显示「未抽到编号条款，需人工确认」，不留空白", () => {
    render(<ParseClauseTreePane tenderText={"第一章 招标公告\n本项目为某医院信息化建设。\n"} />)
    expect(screen.getByText(/未抽到编号条款，需人工确认/)).toBeInTheDocument()
    expect(screen.getByText(/不会/)).toBeInTheDocument()
  })

  it("可收起/展开全部条款", () => {
    render(<ParseClauseTreePane tenderText={SYNTH_TENDER} />)
    fireEvent.click(screen.getByRole("button", { name: "全部收起" }))
    expect(screen.queryByText("2.1.1")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "全部展开" }))
    expect(screen.getByText("2.1.1")).toBeInTheDocument()
  })
})

describe("P0-3 收口：检索失败可只重试（不改正文）", () => {
  it("检索失败时给出「重新检索本章」，点它调用回调、按钮变检索中", () => {
    const ledger = buildKbGroundingLedger({ query: "x", librarySize: 30, error: "网关 502" })
    const ch: Chapter = { ...CHAPTER, kb_grounding: chapterKbGrounding(ledger) ?? undefined }
    const onRetry = vi.fn()
    const { rerender } = render(<KbGroundingCard chapter={ch} onRetry={onRetry} />)
    expect(screen.getByText(/上次检索失败，可只重试检索/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "重新检索本章" }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    rerender(<KbGroundingCard chapter={ch} onRetry={onRetry} retryBusy />)
    expect(screen.getByRole("button", { name: "检索中…" })).toBeDisabled()
  })

  it("未覆盖 / 空库 / 未检索也提供重试入口（补素材后可能命中）", () => {
    for (const ledger of [
      buildKbGroundingLedger({ query: "x", librarySize: 10 }),
      buildKbGroundingLedger({ query: "x", librarySize: 0 }),
      buildKbGroundingLedger({ query: "x", librarySize: null }),
    ]) {
      const ch: Chapter = { ...CHAPTER, kb_grounding: chapterKbGrounding(ledger) ?? undefined }
      const { unmount } = render(<KbGroundingCard chapter={ch} onRetry={() => {}} />)
      expect(screen.getByRole("button", { name: "重新检索本章" })).toBeInTheDocument()
      unmount()
    }
  })

  it("命中时不显示重试（没有可重试的问题）", () => {
    const ledger = buildKbGroundingLedger({
      query: "x",
      librarySize: 10,
      docHits: [{ title: "合成-甲", snippet: "内容" }],
    })
    const ch: Chapter = { ...CHAPTER, kb_grounding: chapterKbGrounding(ledger) ?? undefined }
    render(<KbGroundingCard chapter={ch} onRetry={() => {}} />)
    expect(screen.queryByRole("button", { name: "重新检索本章" })).not.toBeInTheDocument()
  })

  it("不传 onRetry 时不渲染重试行（调用方未接线则不出现死按钮）", () => {
    const ledger = buildKbGroundingLedger({ query: "x", librarySize: 10, error: "boom" })
    const ch: Chapter = { ...CHAPTER, kb_grounding: chapterKbGrounding(ledger) ?? undefined }
    render(<KbGroundingCard chapter={ch} />)
    expect(screen.queryByRole("button", { name: "重新检索本章" })).not.toBeInTheDocument()
  })
})

describe("P0-3 收口：覆盖了哪几条条款要看得出来", () => {
  it("命中时列出「已覆盖条款」编号，与条款树同一套编号", () => {
    const ledger = buildKbGroundingLedger({
      query: "门诊挂号 等保",
      librarySize: 30,
      docHits: [
        { title: "合成-门诊挂号说明", snippet: "门诊挂号、收费、退费全流程，挂号与收费数据实时同步。" },
        { title: "合成-等保要点", snippet: "按等级保护 2.0 第三级要求设计，接口符合医院信息互联互通标准。" },
      ],
      clauses: resolveAlignedClauseSet(SYNTH_TENDER).clauses,
    })
    const ch: Chapter = { ...CHAPTER, kb_grounding: chapterKbGrounding(ledger) ?? undefined }
    render(<KbGroundingCard chapter={ch} />)
    fireEvent.click(screen.getByRole("button", { name: /知识库已命中/ }))
    // 2.1.1 与 2.2.1 被来源覆盖，应出现在「已覆盖条款」行
    const covered = screen.getByText(/知识库已覆盖条款/).textContent ?? ""
    expect(covered).toContain("2.1.1")
    expect(covered).toContain("2.2.1")
  })

  it("覆盖清单落库后仍可读（coveredClauseNos 持久化）", () => {
    const ledger = buildKbGroundingLedger({
      query: "门诊",
      librarySize: 10,
      docHits: [{ title: "合成-甲", snippet: "门诊挂号、收费、退费全流程，挂号与收费数据实时同步。" }],
      clauses: resolveAlignedClauseSet(SYNTH_TENDER).clauses,
    })
    const compact = chapterKbGrounding(ledger)!
    expect(compact.coveredClauseNos).toBeDefined()
    expect(compact.coveredClauseNos).toContain("2.1.1")
    expect(compact.uncoveredClauseNos).not.toContain("2.1.1")
  })

  it("存量台账没有 coveredClauseNos 时不显示该行（不推断）", () => {
    const legacy = {
      status: "hit" as const,
      sources: [{ title: "合成-旧", snippet: "内容", clauseNos: [] }],
      uncoveredClauseNos: ["2.1.1"],
      note: "知识库已命中 1 条来源",
    }
    const ch: Chapter = { ...CHAPTER, kb_grounding: legacy }
    render(<KbGroundingCard chapter={ch} />)
    fireEvent.click(screen.getByRole("button", { name: /知识库已命中/ }))
    expect(screen.queryByText(/知识库已覆盖条款/)).not.toBeInTheDocument()
    // 未覆盖仍要显示（这条本来就有）
    expect(screen.getByText(/知识库未覆盖的条款/)).toBeInTheDocument()
  })

  it("标题行只报一个来源数：note 已写「命中 N 条来源」时右侧不再重复另一组数字", () => {
    const ledger = buildKbGroundingLedger({
      query: "门诊挂号",
      librarySize: 30,
      docHits: [{ title: "合成-门诊", snippet: "挂号与收费数据实时同步。" }],
      clauses: resolveAlignedClauseSet(SYNTH_TENDER).clauses,
    })
    const ch: Chapter = { ...CHAPTER, kb_grounding: chapterKbGrounding(ledger) ?? undefined }
    render(<KbGroundingCard chapter={ch} />)
    const strip = document.querySelector("[data-kb-grounding]") as HTMLElement
    const text = strip.textContent ?? ""
    // 「条来源」只出现一次（note 里那一次），不会同屏并列两个数字
    expect(text.split("条来源").length - 1).toBe(1)
    expect(text).toContain("知识库命中 1 条来源")
  })

  it("note 没带来源数时，右侧仍补上条数（信息不丢）", () => {
    const legacy = {
      status: "hit" as const,
      sources: [
        { title: "合成-甲", snippet: "内容", clauseNos: [] },
        { title: "合成-乙", snippet: "内容", clauseNos: [] },
      ],
      coveredClauseNos: [],
      uncoveredClauseNos: [],
      note: "知识库已命中，可引用并标注来源",
    }
    const ch: Chapter = { ...CHAPTER, kb_grounding: legacy }
    render(<KbGroundingCard chapter={ch} />)
    expect(screen.getByText(/2 条来源/)).toBeInTheDocument()
  })

  it("存量台账 note 记 10 条、实际只列 6 条：按实际条数展示并如实说明差额", () => {
    expect(syncNoteSourceCount("知识库命中 10 条来源，覆盖 3/3 条条款", 6)).toBe(
      "知识库命中 6 条来源，覆盖 3/3 条条款（另有 4 条来源未列出）",
    )
    expect(syncNoteSourceCount("知识库命中 6 条来源，覆盖 3/3 条条款（另有 4 条来源未列出）", 6)).toBe(
      "知识库命中 6 条来源，覆盖 3/3 条条款（另有 4 条来源未列出）",
    )
    // 没有来源数 / 条数一致时原样返回
    expect(syncNoteSourceCount("知识库没有命中", 0)).toBe("知识库没有命中")
    expect(syncNoteSourceCount("知识库命中 2 条来源", 2)).toBe("知识库命中 2 条来源")
  })
})
