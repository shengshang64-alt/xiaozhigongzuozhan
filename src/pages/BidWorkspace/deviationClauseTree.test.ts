import { describe, expect, it } from "vitest"
import {
  DEFAULT_DEVIATION_PREAMBLE,
  applyPreambleToDeviationRows,
  buildVerbatimDeviationRows,
  composeDeviationResponse,
  extractNumberedClauseTree,
  locateTechRequirementSection,
  parseNumberedHead,
  patchDeviationRow,
  resolveDeviationClauseTree,
} from "./deviationClauseTree"

/** 合成招标文本：含第五章采购内容及要求 → 二、技术和服务要求 → 2 / 2.1 / 2.1.1 结构 */
export const SYNTHETIC_TECH_TENDER = [
  "合成招标文件",
  "第一章 招标公告",
  "本项目采用公开招标方式，欢迎合格供应商参与。",
  "",
  "第五章 采购内容及要求",
  "",
  "一、采购内容",
  "采购软件维保服务一套，不含评分细则。",
  "",
  "二、技术和服务要求",
  "",
  "2 项目维保范围",
  "本项包含软件功能完善性维护与运行保障。",
  "",
  "2.1 软件功能完善性维护",
  "对已上线软件进行缺陷修复与功能完善。",
  "",
  "2.1.1 应在接到缺陷报告后 24 小时内给出处理方案；重大缺陷须在 72 小时内完成修复。",
  "2.1.2 应根据使用方提出的合理优化需求，提供功能完善服务。",
  "",
  "2.2 运行保障",
  "2.2.1 提供 7×24 小时远程支持。",
  "",
  "3 培训与服务",
  "3.1 应提供不少于 2 场操作培训。",
  "",
  "第六章 评标办法",
  "6.1 培训资源保障有力的，得4分。",
  "",
  "第七章 合同条款",
  "质保期内免费维修。",
].join("\n")

describe("parseNumberedHead", () => {
  it("识别 2 / 2.1 / 2.1.1，不把数量写法当成条款号", () => {
    expect(parseNumberedHead("2 项目维保范围")).toEqual({ no: "2", level: 1, rest: "项目维保范围" })
    expect(parseNumberedHead("2.1 软件功能完善性维护")).toEqual({
      no: "2.1",
      level: 2,
      rest: "软件功能完善性维护",
    })
    expect(parseNumberedHead("2.1.1 应在接到缺陷报告后处理")).toEqual({
      no: "2.1.1",
      level: 3,
      rest: "应在接到缺陷报告后处理",
    })
    expect(parseNumberedHead("3 年质保")).toBeNull()
    expect(parseNumberedHead("本项包含软件功能完善性维护与运行保障。")).toBeNull()
  })
})

describe("locateTechRequirementSection", () => {
  it("从第五章采购内容及要求收窄到技术和服务要求，不带采购内容、评分办法或合同条款", () => {
    const src = locateTechRequirementSection(SYNTHETIC_TECH_TENDER)
    expect(src.how).toBe("heading")
    expect(src.heading).toContain("技术和服务要求")
    expect(src.label).toContain("第五章 采购内容及要求")
    expect(src.label).toContain("技术和服务要求")
    expect(src.body).toContain("2.1.1")
    expect(src.body).not.toContain("采购软件维保服务一套")
    expect(src.body).not.toContain("得4分")
    expect(src.body).not.toContain("质保期内免费维修")
  })

  // R301 实机事故（厦门市妇幼保健院 HIS 系统维保，46k 字招标文件）：
  // 正文里「4.5 为了更加准确清楚地说明…技术参数要求、采购文件附件…」这一整句含关键词，
  // 被当成章节标题，且因「取正文最长」压过真正的「二、技术和服务要求」；
  // 收窄时又命中同一句，把 2324 字技术正文缩成 431 字商务尾巴。
  // 结果：偏离表 34 条全是 4.6 转包 / 5.1 服务地点 / 9 违约责任，技术条款一条未进表。
  const TENDER_WITH_REFERENCE_SENTENCE = [
    "第五章 采购内容及要求",
    "",
    "一、项目概况",
    "1 项目概况",
    "本项目为某医院 HIS 系统维保服务项目。",
    "",
    "二、技术和服务要求",
    "（以 ★ 标示的内容为不允许负偏离的实质性要求）",
    "",
    "2 项目维保范围",
    "2.1 软件功能完善性维护",
    "2.1.1 采购人在用 HIS 系统相关软件功能维护。",
    "2.1.2 保证 HIS 系统及其相关接口的正常运行；配合集成平台接口维护。",
    "2.2 软件适应性维护",
    "2.2.1 已提供的功能维护。",
    "",
    "4 技术响应要求 4.1 供应商应根据服务要求，制定相应的服务方案",
    "4.5 为了更加准确清楚地说明服务项目所需设备设施的技术标准和要求，技术参数要求、采购文件附件、评分中若有引用到某一品牌或生产厂商的产品名称、产品型号或表述方式等的，以上内容并非限制，仅作为技术参数的说明，供应商可选用该品牌、型号产品进行响应，也可以选用其他品牌、型号产品进行响应。",
    "4.6 供应商成交后不得将本项目转包，否则采购人有权终止合同并追究成交供应商的违约责任。",
    "",
    // 真实文件的截断边界：下一节「三、商务条件」——与线上一致
    "三、商务条件",
    "（以 ★ 标示的内容为不允许负偏离的实质性要求）",
    "5 商务条件要求",
    "5.1 服务地点：采购人指定地点。",
  ].join("\n")

  it("R301：正文里提到「技术参数要求」的引用句不得被当成章节标题抢占定位", () => {
    const src = locateTechRequirementSection(TENDER_WITH_REFERENCE_SENTENCE)
    // 必须锚到「二、技术和服务要求」，而不是 4.5 那句正文
    expect(src.heading).toContain("技术和服务要求")
    expect(src.body).toContain("2.1.1")
    expect(src.body).toContain("2.1.2")
    // 商务/合同条款不得因锚错而进表
    expect(src.body).not.toContain("5.1 服务地点")
  })

  it("R301：收窄不得退化成一句正文（技术正文必须保留全部编号条款）", () => {
    const src = locateTechRequirementSection(TENDER_WITH_REFERENCE_SENTENCE)
    const clauses = extractNumberedClauseTree(src.body, { granularity: "l3" })
    const nos = clauses.map((c) => c.no)
    expect(nos).toContain("2.1.1")
    expect(nos).toContain("2.1.2")
    expect(nos).toContain("2.2.1")
    // 一条技术条款都不能丢
    expect(clauses.length).toBeGreaterThanOrEqual(3)
  })

  // F3 定性（2026-11-21 E2E 合成项目复验）：「第X章 XX」风格在真实体量下必须正常定位——
  // 合成夹具技术章仅 168 字时返回 none 属阈值防噪声设计，不是「第X章风格失效」。
  const THIN_BODY = "第三章 采购内容及要求\n3.1 临床信息系统\n3.1.1 电子病历编辑支持结构化模板录入\n"
  const RICH_BODY = [
    "第三章 采购内容及要求",
    "3.1 临床信息系统",
    "3.1.1 电子病历编辑支持结构化模板与自由文本混合录入，模板按科室与病种维度维护，录入时实时质控提示",
    "3.1.2 医嘱闭环支持口头医嘱补录与双人核对，闭环各环节留存操作人与时间戳，异常医嘱可追溯全过程",
    "3.2 平台与集成",
    "3.2.1 提供患者主索引，统一院内三套患者标识，合并规则支持人工审核与自动合并两种模式并可回溯",
    "3.2.2 提供集成平台视图，展示集成拓扑与消息量统计，异常消息支持重发与人工干预，统计口径按日可导出",
    "3.3 数据治理",
    "3.3.1 建立主数据管理，统一药品、收费、人员三套字典，字典变更走审批流并同步下游系统",
    "3.3.2 提供数据质量稽核报告，按月输出稽核结论，稽核规则库支持院方扩展并保留历史版本",
    "第四章 评分办法",
    "4.1 技术方案 40 分",
  ].join("\n")

  it("F3：「第X章」风格 + 足量正文 → 正常定位（真实招标文体量）", () => {
    const src = locateTechRequirementSection(RICH_BODY)
    expect(src.how).toBe("heading")
    expect(src.heading).toContain("第三章 采购内容及要求")
    expect(src.body).toContain("3.1.1")
    expect(src.body).not.toContain("4.1 技术方案")
  })

  it("F3：标题命中但正文过短 → 失败原因讲清（章节名 + 字数 + 阈值），不再笼统「未找到」", () => {
    const src = locateTechRequirementSection(THIN_BODY)
    expect(src.how).toBe("none")
    expect(src.label).toContain("已按标题定位到「第三章 采购内容及要求」")
    expect(src.label).toContain("字（低于 200 字可信阈值）")
  })
})

describe("R301：PDF 硬换行缝合", () => {
  it("版面宽度处被切断的条款要缝回一句，不留半句断行", () => {
    const wrapped = [
      "二、技术和服务要求",
      "2 项目维保范围",
      "2.1 软件功能完善性维护",
      "2.1.2 保证 HIS 系统及其相关接口的正常运行；配合集成平台接口维护，以实现互联互通业务交互",
      "。",
      "2.1.9 在不引起重大系统功能结构变化及数据结构变化的前提下，系统小功能的增加、新开展业务",
      "功能调整（如有重大变更另签协议）。",
    ].join("\n")
    const clauses = extractNumberedClauseTree(wrapped, { granularity: "l3" })
    const c212 = clauses.find((c) => c.no === "2.1.2")
    const c219 = clauses.find((c) => c.no === "2.1.9")
    expect(c212?.text).toContain("以实现互联互通业务交互。")
    expect(c212?.text).not.toMatch(/业务交互\n。/)
    expect(c219?.text).toContain("新开展业务功能调整")
    // 不得把两条不同条款缝成一条
    expect(c212?.text).not.toContain("2.1.9")
  })

  it("编号条款边界不缝合，页脚不缝合", () => {
    const src = [
      "2.1 软件功能完善性维护",
      "这是完整的一句技术说明，以句号结束。",
      "2.1.1 采购人在用 HIS 系统相关软件功能维护。",
      "【第 33 页 共 61 页】",
      "2.1.2 保证系统正常运行。",
    ].join("\n")
    const clauses = extractNumberedClauseTree(src, { granularity: "l3" })
    const nos = clauses.map((c) => c.no)
    expect(nos).toEqual(["2.1.1", "2.1.2"])
    expect(clauses[0].text).not.toContain("这是完整的一句技术说明")
  })
})

describe("extractNumberedClauseTree：按编号层级，不按分号句号拆碎", () => {
  const section = locateTechRequirementSection(SYNTHETIC_TECH_TENDER).body

  it("默认 l3：最细编号各一行，上级标题进入招标要求列，分号不断行", () => {
    const clauses = extractNumberedClauseTree(section, { granularity: "l3" })
    const nos = clauses.map((c) => c.no)
    expect(nos).toEqual(["2.1.1", "2.1.2", "2.2.1", "3.1"])
    const first = clauses[0]
    expect(first.text).toContain("2 项目维保范围")
    expect(first.text).toContain("2.1 软件功能完善性维护")
    expect(first.text).toContain("应在接到缺陷报告后 24 小时内给出处理方案；重大缺陷须在 72 小时内完成修复。")
    expect(clauses.filter((c) => c.text.includes("24 小时内给出处理方案")).length).toBe(1)
    expect(clauses.some((c) => c.text === "重大缺陷须在 72 小时内完成修复")).toBe(false)
    expect(clauses.some((c) => c.text.includes("得4分"))).toBe(false)
  })

  it("l2：二级编号整段含子条原文合成一行", () => {
    const clauses = extractNumberedClauseTree(section, { granularity: "l2" })
    const nos = clauses.map((c) => c.no)
    expect(nos).toEqual(["2.1", "2.2", "3.1"])
    const first = clauses[0]
    expect(first.text).toContain("2 项目维保范围")
    expect(first.text).toContain("2.1 软件功能完善性维护")
    expect(first.text).toContain("2.1.1")
    expect(first.text).toContain("2.1.2")
    expect(first.text).toContain("功能完善服务")
  })

  it("system：一级编号整段含子条原文合成一行", () => {
    const clauses = extractNumberedClauseTree(section, { granularity: "system" })
    const nos = clauses.map((c) => c.no)
    expect(nos).toEqual(["2", "3"])
    const first = clauses[0]
    expect(first.text).toContain("2 项目维保范围")
    expect(first.text).toContain("2.1 软件功能完善性维护")
    expect(first.text).toContain("2.1.1")
    expect(first.text).toContain("2.2.1")
    expect(clauses[1].text).toContain("3.1")
  })
})

describe("resolveDeviationClauseTree", () => {
  it("默认从技术章按编号树抽取，不混入评分办法或解析报告碎片", () => {
    const r = resolveDeviationClauseTree(SYNTHETIC_TECH_TENDER, { granularity: "l3" })
    expect(r.how).toBe("heading")
    expect(r.clauses.map((c) => c.no)).toEqual(["2.1.1", "2.1.2", "2.2.1", "3.1"])
    expect(r.clauses.every((c) => SYNTHETIC_TECH_TENDER.includes(c.no ?? ""))).toBe(true)
    expect(r.clauses.some((c) => c.text.includes("得4分"))).toBe(false)
    expect(r.clauses.some((c) => c.text.includes("采购软件维保服务一套"))).toBe(false)
  })

  it("没有技术章节时条款为空，不编造", () => {
    const r = resolveDeviationClauseTree("第一章 招标公告\n本项目采用公开招标方式。")
    expect(r.clauses).toEqual([])
    expect(r.how).toBe("none")
  })
})

describe("原文响应：前导语 + 原文，默认完全响应，不依赖正文", () => {
  const clauses = resolveDeviationClauseTree(SYNTHETIC_TECH_TENDER, { granularity: "l3" }).clauses

  it("默认生成：响应列 = 前导语 + 招标要求原文，符合情况为完全响应", () => {
    const rows = buildVerbatimDeviationRows(clauses, DEFAULT_DEVIATION_PREAMBLE)
    expect(rows).toHaveLength(clauses.length)
    expect(rows.every((r) => r.response_level === "full")).toBe(true)
    expect(rows.every((r) => r.response_node === "原文响应")).toBe(true)
    expect(rows[0].response_text).toBe(composeDeviationResponse(DEFAULT_DEVIATION_PREAMBLE, clauses[0].text))
    expect(rows[0].response_text?.startsWith(DEFAULT_DEVIATION_PREAMBLE)).toBe(true)
    expect(rows[0].response_text).toContain("2.1.1")
    expect(rows.every((r) => !r.needs_review && !r.not_verbatim)).toBe(true)
  })

  it("改前导语后再生成用新前导语", () => {
    const next = "我方完全响应如下："
    const rows = buildVerbatimDeviationRows(clauses, next)
    expect(rows.every((r) => r.response_text?.startsWith(next))).toBe(true)
    expect(rows.every((r) => r.response_text?.includes(r.clause_text))).toBe(true)
  })

  it("生成后统一更新前导语，不覆盖已手改的响应正文", () => {
    const rows = buildVerbatimDeviationRows(clauses, DEFAULT_DEVIATION_PREAMBLE)
    const edited = patchDeviationRow(rows, rows[0].clause_id, { response_text: "我方已手改本条响应。", response_level: "partial" })
    expect(edited[0].response_edited).toBe(true)
    expect(edited[0].response_level).toBe("partial")
    const updated = applyPreambleToDeviationRows(edited, DEFAULT_DEVIATION_PREAMBLE, "我方完全响应如下：")
    expect(updated[0].response_text).toBe("我方已手改本条响应。")
    expect(updated[0].response_level).toBe("partial")
    expect(updated[1].response_text?.startsWith("我方完全响应如下：")).toBe(true)
    expect(updated[1].response_text).toContain(clauses[1].text)
    expect(updated[1].response_level).toBe("full")
  })
})
