/**
 * R302：承诺函 ★ 条款提取与「逐条响应情况表」的回归网。
 *
 * 实测事故（厦门市妇幼保健院 HIS 系统维保，46k 字招标文件）：
 *  ① 旧正则 `/^\s*(?:\d+[.、)）]\s*)?[★☆▲△]/` 不认「3.1.1 ★定期巡检…」
 *     （多级编号 + 编号与 ★ 之间有空格）→ splitStarClauses 返回 **0 条**，
 *     承诺函退化成只有头尾套话的空壳；
 *  ② 解析报告 star_clauses 分区 4312 字里混着「附表1 汇总表」「3.3 澄清说明」
 *     「6.x 报价要求」「业绩汇总表模板」，按「★ 起始行 + 后续全为续行」切分
 *     会吞成一整条近 3000 字的巨型条款；
 *  ③ 招标文件明确要求提交「带★号条款逐条响应情况表」（四列），系统从未生成。
 */
import { describe, expect, it } from "vitest"
import {
  buildCommitmentLetter,
  buildStarResponseRows,
  extractStarClausesFromTender,
  renderStarResponseTable,
  splitStarClauses,
  starClausesFromSection,
  STAR_RESPONSE_TABLE_TITLE,
  type StarClause,
} from "./commitmentLetter"

/** 真实招标原文片段（结构照原样，★ 前有空格、编号为 3.1.1 多级） */
const TENDER = [
  "第三章 供应商须知",
  "4.8 供应商应明确所提供的服务与采购需求存在的正负偏离情况。对照磋商文件要求，在《技术和商务偏离表》中",
  "逐条说明所提供的服务对采购需求的响应情况。",
  "",
  "第五章 采购内容及要求",
  "二、技术和服务要求",
  "（以 “ ★ ” 标示的内容为不允许负偏离的实质性要求）",
  "2 项目维保范围",
  "2.1 软件功能完善性维护",
  "2.1.1 采购人在用 HIS 系统相关软件功能维护。",
  "3 服务 要求",
  "3.1 维护要求",
  "3.1.1 ★定期巡检与收集：承诺能及时收集采购人需求，每月至少一次需求分析反馈并出具需求处理清单，每月至少一次现场巡检，现场巡检应提交现场巡检报告。须提供承诺（格式自拟）。",
  "3.1.2 电话维护：采购人可通过供应商 7×24 小时服务维护热线电话号码直接向供应商技术支持人员咨询。",
  "3.1.3 现场维护：供应商根据采购人系统维护的需要，指派技术人员到达现场进行维护。",
  "4 技术响应要求",
  "4.1 供应商应根据服务要求，制定相应的服务方案。",
  "",
  "第六章 响应文件格式",
  "2 如果没有特别要求的，供应商根据磋商文件的要求以及特点，提供相关技术、商务、服务响应承诺及资料。",
  "带 “ ★ ” 号条款逐条响应情况表",
  "条款号 | 磋商文件中带 “ ★ ” 号的条款 | 响应内容 | 对应响应文件页码",
].join("\n")

describe("R302 旧缺陷复现：为什么必须改", () => {
  it("旧写法「多级编号 + 空格 + ★」在旧正则下确实提不到（说明改动的必要性）", () => {
    const oldRe = /^\s*(?:\d+[.、)）]\s*)?[★☆▲△]/
    // 这是真实数据的写法，旧正则不认
    expect(oldRe.test("3.1.1 ★定期巡检与收集：承诺能及时收集采购人需求")).toBe(false)
    // 新实现能从原文提到
    const got = extractStarClausesFromTender(TENDER)
    expect(got.length).toBeGreaterThanOrEqual(1)
    expect(got[0].no).toBe("3.1.1")
  })
})

describe("extractStarClausesFromTender：按编号树取精确边界", () => {
  const clauses = extractStarClausesFromTender(TENDER)

  it("只取带 ★ 的条款，条号正确", () => {
    expect(clauses.map((c) => c.no)).toEqual(["3.1.1"])
  })

  it("条款内容是那一条本身，不吞后面的 3.1.2/3.1.3/4.1", () => {
    const c = clauses[0]
    expect(c.text).toContain("★定期巡检与收集")
    expect(c.text).not.toContain("3.1.2")
    expect(c.text).not.toContain("现场维护")
    expect(c.text).not.toContain("技术响应要求")
  })

  it("说明行「以★标示的内容为不允许负偏离」不被当成条款", () => {
    expect(clauses.some((c) => c.text.includes("不允许负偏离的实质性要求"))).toBe(false)
  })

  it("模板区「带★号条款逐条响应情况表」不被当成条款", () => {
    expect(clauses.some((c) => c.text.includes("逐条响应情况表"))).toBe(false)
  })

  it("同一编号在汇总表里重复出现时，取正文里更完整的那份", () => {
    const dup = [
      "3.1.1 ★定期巡检与收集：承诺能及时收集采购人需求。",
      "3.1.2 电话维护：7×24 小时热线。",
      "附表 1：带★号的技术商务条款汇总表",
      "3.1.1 ★定期巡检与收集：承诺能及时收集采购人需求，每月至少一次需求分析反馈并出具需求处理清单，每月至少一次现场巡检，现场巡检应提交现场巡检报告。须提供承诺（格式自拟）。",
    ].join("\n")
    const got = extractStarClausesFromTender(dup)
    expect(got).toHaveLength(1)
    expect(got[0].text).toContain("每月至少一次现场巡检")
  })

  it("原文为空/无 ★ 时返回空数组（调用方回退旧分区路径）", () => {
    expect(extractStarClausesFromTender("")).toEqual([])
    expect(extractStarClausesFromTender(null)).toEqual([])
    expect(extractStarClausesFromTender("2.1.1 采购人在用 HIS 系统相关软件功能维护。")).toEqual([])
  })
})

describe("splitStarClauses：兜底路径也要排除说明行", () => {
  it("★ 前有空格、编号多级时可识别", () => {
    const got = splitStarClauses("3.1.1 ★定期巡检与收集：每月至少一次需求分析反馈。")
    expect(got).toHaveLength(1)
    expect(got[0]).toContain("★定期巡检")
  })

  it("说明行不并入条款（旧实现会把它拼进上一条）", () => {
    const got = splitStarClauses(
      [
        "3.1.1 ★定期巡检与收集：每月至少一次现场巡检。",
        "（以 “ ★ ” 标示的内容为不允许负偏离的实质性要求）",
      ].join("\n"),
    )
    expect(got).toHaveLength(1)
    expect(got[0]).not.toContain("不允许负偏离")
  })
})

describe("starClausesFromSection：分区兜底转换", () => {
  it("从文本里解析出条款号并标记 starred", () => {
    const got = starClausesFromSection(["3.1.1 ★定期巡检与收集：每月至少一次现场巡检。"])
    expect(got[0].no).toBe("3.1.1")
    expect(got[0].starred).toBe(true)
  })
})

describe("buildCommitmentLetter：逐字引用", () => {
  it("每条 ★ 条款都逐字出现在承诺函里", () => {
    const clauses = extractStarClausesFromTender(TENDER)
    const text = buildCommitmentLetter(clauses.map((c) => c.text))
    expect(text).toContain("★定期巡检与收集")
    expect(text).toContain("每月至少一次现场巡检")
    expect(text).toContain("投标人（盖章）")
  })

  it("0 条条款时只有头尾（这是需要被避免的空壳状态）", () => {
    const text = buildCommitmentLetter([])
    expect(text).toContain("投标人（盖章）")
    expect(text).not.toContain("逐字引用")
  })
})

describe("buildStarResponseRows / renderStarResponseTable：招标要求的四列表", () => {
  const clauses: StarClause[] = extractStarClausesFromTender(TENDER)

  it("有正文落点时响应内容取自正文，不是招标原文", () => {
    const rows = buildStarResponseRows(clauses, {
      responseFor: () => ({ text: "我方按季度巡检并提交现场巡检报告，承诺每月至少一次现场巡检。", chapter: "巡检方案" }),
    })
    expect(rows[0].response).toContain("我方按季度巡检")
    expect(rows[0].response).not.toContain("★定期巡检与收集")
  })

  it("无落点时写完全响应 + 【待填写】，不编造页码", () => {
    const rows = buildStarResponseRows(clauses)
    expect(rows[0].response).toContain("完全响应")
    expect(rows[0].response).toContain("【待填写")
    expect(rows[0].page).toBe("")
  })

  it("渲染出招标要求的四列表头", () => {
    const md = renderStarResponseTable(buildStarResponseRows(clauses))
    expect(md).toContain(STAR_RESPONSE_TABLE_TITLE)
    expect(md).toContain("条款号")
    expect(md).toContain("磋商文件中带“★”号的条款")
    expect(md).toContain("响应内容")
    expect(md).toContain("对应响应文件页码")
    // 条款逐字进表
    expect(md).toContain("★定期巡检与收集")
  })

  it("空表不渲染（避免导出空标题）", () => {
    expect(renderStarResponseTable([])).toBe("")
  })

  it("表格里的 | 被转义，不会把表结构撑破", () => {
    const md = renderStarResponseTable([
      { no: "1", clause: "条款含 | 竖线", response: "响应", page: "" },
    ])
    const row = md.split("\n").find((l) => l.startsWith("| 1 |"))
    expect(row).toBeTruthy()
    // 一行仍只有 4 个数据列（首尾各一个 |，中间 3 个分隔）
    expect((row!.match(/\|/g) ?? []).length).toBe(5)
  })
})
