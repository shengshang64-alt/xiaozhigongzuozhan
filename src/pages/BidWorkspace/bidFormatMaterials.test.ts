// 合成招标夹具：路径 A 按格式生成完整材料，路径 B 在框架里补全技术且不覆盖商务原文。
import { describe, expect, it } from "vitest"
import {
  applyMaterialsToChapters,
  buildCompleteMaterialsFromTender,
  buildTechMaterialFromClauses,
  completeTechInFramework,
  describeExtractedStyle,
  extractBidFormatSection,
  materialLooksSafe,
  normalizeTemplateBlanks,
  splitFormatDocuments,
} from "./bidFormatMaterials"

/** 合成招标原文：含技术和服务要求编号树，以及磋商函/授权委托书格式模板（固定条款 + 填空）。 */
export const SYNTHETIC_TENDER = `
合成招标文件

第五章 采购内容及要求

一、采购内容
合成信息化系统维保服务。

二、技术和服务要求
2 项目维保范围
2.1 软件功能完善性维护
2.1.1 对已上线功能进行缺陷修复与适应性调整。
2.1.2 按变更流程评估需求并实施经确认的优化。
2.2 运行维护
2.2.1 提供工作日在线值守。

第六章 投标文件格式

投标文件应包括下列文件：
1. 磋商函
2. 授权委托书
3. 资格证明文件
4. 技术文件

1. 磋商函

致：________________（采购人名称）

我方已仔细研究了合成项目磋商文件的全部内容，决定参加磋商。

一、我方的磋商报价为人民币________________元（大写：________________）。

二、我方承诺按照磋商文件要求提交全部响应文件，并在磋商有效期内遵守本函各项约定。

三、本磋商函自签署之日起生效。

投标人名称：________________（盖章）
法定代表人：________________（签字或盖章）
联系人：________________
联系电话：________________
日期：________________

2. 授权委托书

本人________________（法定代表人姓名）系________________（投标人名称）的法定代表人，现委托________________（被授权人姓名）为我方代理人。代理人根据授权，以我方名义签署、澄清、说明、补正、递交、撤回、修改合成项目响应文件，并签订合同，其法律后果由我方承担。

委托期限：自本授权书签署之日起至该项目采购活动结束。

法定代表人：________________（签字或盖章）
被授权人：________________（签字或盖章）
投标人名称：________________（盖章）
日期：________________

3. 资格证明文件

【此处附营业执照、资质证书等复印件，加盖公章。】请勿在此编造证照内容。

4. 技术文件
4.1 总体设计方案
4.2 项目实施方案
`.trim()

export const SYNTHETIC_CATALOG = [
  "一、商务文件",
  "  1. 磋商函",
  "  2. 授权委托书",
  "  3. 资格证明文件",
  "二、技术文件",
  "  1. 总体设计方案",
  "  2. 项目实施方案",
].join("\n")

const LETTER_FIXED = "我方已仔细研究了合成项目磋商文件的全部内容，决定参加磋商。"
const LETTER_PROMISE = "我方承诺按照磋商文件要求提交全部响应文件，并在磋商有效期内遵守本函各项约定。"
const AUTH_FIXED =
  "代理人根据授权，以我方名义签署、澄清、说明、补正、递交、撤回、修改合成项目响应文件，并签订合同，其法律后果由我方承担。"

describe("招标格式章节截取与模板拆分", () => {
  it("定位「投标文件格式」章，不混入技术和服务要求", () => {
    const sec = extractBidFormatSection(SYNTHETIC_TENDER)
    expect(sec.heading).toContain("投标文件格式")
    expect(sec.body).toContain("磋商函")
    expect(sec.body).toContain("授权委托书")
    expect(sec.body).not.toContain("2.1.1 对已上线功能进行缺陷修复")
  })

  it("拆出磋商函与授权委托书，丢掉只有标题的目录行", () => {
    const docs = splitFormatDocuments(extractBidFormatSection(SYNTHETIC_TENDER).body)
    expect(docs.map((d) => d.title)).toEqual(["磋商函", "授权委托书", "资格证明文件"])
    expect(docs.find((d) => d.title === "磋商函")?.source).toContain(LETTER_FIXED)
    expect(docs.find((d) => d.title === "授权委托书")?.source).toContain(AUTH_FIXED)
  })
})

describe("空位待填且不编造", () => {
  it("空位改为【待填】，填写说明收进标签，签字盖章位置保留", () => {
    const src = "致：________________（采购人名称）\n投标人名称：________________（盖章）\n法定代表人：________________（签字或盖章）"
    const { body, blanks } = normalizeTemplateBlanks(src)
    expect(body).toContain("【待填：采购人名称】")
    expect(body).toContain("（盖章）")
    expect(body).toContain("（签字或盖章）")
    expect(body).not.toContain("________________")
    expect(blanks.length).toBeGreaterThanOrEqual(3)
    expect(materialLooksSafe(body)).toBe(true)
  })

  it("不编造承诺、价格、联系人、法定代表人或公司全称", () => {
    const docs = splitFormatDocuments(extractBidFormatSection(SYNTHETIC_TENDER).body)
    const letter = docs.find((d) => d.title === "磋商函")!
    const auth = docs.find((d) => d.title === "授权委托书")!
    expect(letter.body).toContain(LETTER_FIXED)
    expect(letter.body).toContain(LETTER_PROMISE)
    expect(auth.body).toContain(AUTH_FIXED)
    expect(letter.body).toContain("【待填：金额】")
    expect(letter.body).toContain("【待填：投标人名称】")
    expect(letter.body).toContain("【待填：法定代表人】")
    expect(letter.body).toMatch(/【待填：联系方式】|【待填：联系/)
    expect(letter.body).toContain("【待填：日期】")
    expect(letter.body).not.toMatch(/[¥￥]\s*\d/)
    expect(letter.body).not.toMatch(/1[3-9]\d{9}/)
    expect(letter.body).not.toContain("有限公司")
    expect(auth.body).not.toMatch(/张三|李四/)
    expect(materialLooksSafe(letter.body)).toBe(true)
    expect(materialLooksSafe(auth.body)).toBe(true)
  })
})

describe("路径 A：无框架时生成完整材料", () => {
  it("格式件套用招标原文，技术章有正文而不是只有【待填】", () => {
    const pack = buildCompleteMaterialsFromTender({
      catalogText: SYNTHETIC_CATALOG,
      tenderText: SYNTHETIC_TENDER,
    })
    expect(pack.formatSectionFound).toBe(true)
    expect(pack.techSectionFound).toBe(true)
    const letter = pack.chapters.find((c) => c.title === "磋商函")
    expect(letter?.source).toBe("tender-template")
    expect(letter?.content).toContain(LETTER_FIXED)
    expect(letter?.content).toContain("【待填：金额】")
    const auth = pack.chapters.find((c) => c.title === "授权委托书")
    expect(auth?.content).toContain(AUTH_FIXED)
    const tech = pack.chapters.find((c) => c.title === "总体设计方案")
    expect(tech?.source).toBe("tech-requirements")
    expect(tech?.content).toContain("2.1.1 对已上线功能进行缺陷修复与适应性调整。")
    expect(tech?.content).toContain("招标技术要求（原文）")
    expect(tech?.content).not.toBe("【待填】")
    const impl = pack.chapters.find((c) => c.title === "项目实施方案")
    expect(impl?.content).toMatch(/运行维护|2\.2/)
    expect(pack.outline.some((n) => n.part === "biz")).toBe(true)
    expect(pack.outline.some((n) => n.part === "tech" || n.title.includes("技术"))).toBe(true)
  })
})

describe("路径 B：在框架里补全技术且不覆盖商务原文", () => {
  const framework = [
    {
      title: "磋商函",
      level: 1,
      content: "致合成采购人\n此函为商务同事已写的框架原文，不得覆盖。",
    },
    {
      title: "授权委托书",
      level: 1,
      content: "本授权委托书框架原文应原样保留。",
    },
    { title: "总体设计方案", level: 1, content: "" },
    { title: "项目实施方案", level: 1, content: "已有技术正文，默认不覆盖。" },
  ]

  it("商务原文保留，空技术章补全，已有技术正文在 pack 中标记为保留", () => {
    const pack = completeTechInFramework({ drafts: framework, tenderText: SYNTHETIC_TENDER })
    const letter = pack.chapters.find((c) => c.title === "磋商函")
    expect(letter?.source).toBe("framework-kept")
    expect(letter?.content).toContain("此函为商务同事已写的框架原文，不得覆盖。")
    expect(letter?.content).not.toContain("【待填：金额】")
    const design = pack.chapters.find((c) => c.title === "总体设计方案")
    expect(design?.source).toBe("tech-requirements")
    expect(design?.content).toContain("2.1.1")
    const impl = pack.chapters.find((c) => c.title === "项目实施方案")
    expect(impl?.source).toBe("tech-requirements")
    expect(impl?.existingContent).toBe("已有技术正文，默认不覆盖。")
    expect(impl?.content).toContain("招标技术要求（原文）")
  })

  it("写入已建章节时：商务已有正文永不覆盖，技术默认 keep、确认后才 replace", () => {
    const pack = completeTechInFramework({ drafts: framework, tenderText: SYNTHETIC_TENDER })
    const existing = [
      { node_id: "b1", title: "磋商函", part: "biz", content: "致合成采购人\n此函为商务同事已写的框架原文，不得覆盖。" },
      { node_id: "t1", title: "总体设计方案", part: "tech", content: "" },
      { node_id: "t2", title: "项目实施方案", part: "tech", content: "已有技术正文，默认不覆盖。" },
    ]
    const kept = applyMaterialsToChapters(existing, pack.chapters, { techMode: "keep" })
    expect(kept.chapters.find((c) => c.title === "磋商函")?.content).toContain("商务同事已写的框架原文")
    expect(kept.keptBiz).toContain("磋商函")
    expect(kept.chapters.find((c) => c.title === "总体设计方案")?.content).toContain("2.1.1")
    expect(kept.applied).toContain("总体设计方案")
    expect(kept.chapters.find((c) => c.title === "项目实施方案")?.content).toBe("已有技术正文，默认不覆盖。")
    expect(kept.keptTech).toContain("项目实施方案")

    const replaced = applyMaterialsToChapters(existing, pack.chapters, { techMode: "replace" })
    expect(replaced.chapters.find((c) => c.title === "磋商函")?.content).toContain("商务同事已写的框架原文")
    expect(replaced.chapters.find((c) => c.title === "项目实施方案")?.content).toContain("招标技术要求（原文）")
  })
})

describe("技术材料与版式说明", () => {
  it("建设清单可作为附加段写入，不编造架构图", () => {
    const text = buildTechMaterialFromClauses("总体设计方案", "2.1.1 对已上线功能进行缺陷修复与适应性调整。", {
      constructionList: "- 合成系统功能完善性维护",
    })
    expect(text).toContain("建设清单")
    expect(text).toContain("合成系统功能完善性维护")
    expect(text).toContain("不使用网图或 AI 插画")
    expect(text).not.toContain("http://")
  })

  it("未识别到版式时如实说明，不宣称已复制页眉页脚", () => {
    expect(describeExtractedStyle([])).toContain("未从框架中识别到")
    expect(describeExtractedStyle([{ label: "正文字体", value: "宋体" }])).toContain("正文字体 宋体")
    expect(describeExtractedStyle([{ label: "正文字体", value: "宋体" }])).toContain("无法复制")
  })
})
