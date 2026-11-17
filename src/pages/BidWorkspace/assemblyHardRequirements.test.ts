import { describe, expect, it } from "vitest"
import {
  extractAssemblyHardRequirements,
  mergeAssemblyOverrides,
  NOT_EXTRACTED,
  parseCnOrArabicCount,
  reportFromResponseSection,
} from "./assemblyHardRequirements"
import type { ParseReport } from "./bidTypes"

function reportWith(
  response: { content?: string; structured?: unknown },
  extras: ParseReport["sections"] = [],
): ParseReport {
  const base = reportFromResponseSection({
    content: response.content ?? "",
    structured: response.structured,
  })
  return { ...base, sections: [...(base.sections ?? []), ...extras] }
}

const fields = (pairs: { label: string; value: string }[]) => ({
  kind: "fields" as const,
  fields: pairs,
})

describe("parseCnOrArabicCount", () => {
  it("阿拉伯数字与常见中文份数", () => {
    expect(parseCnOrArabicCount("1")).toBe(1)
    expect(parseCnOrArabicCount("4")).toBe(4)
    expect(parseCnOrArabicCount("一")).toBe(1)
    expect(parseCnOrArabicCount("两")).toBe(2)
    expect(parseCnOrArabicCount("十")).toBe(10)
    expect(parseCnOrArabicCount("十二")).toBe(12)
    expect(parseCnOrArabicCount("二十")).toBe(20)
    expect(parseCnOrArabicCount("")).toBeNull()
  })
})

describe("extractAssemblyHardRequirements · 有抽到", () => {
  it("从结构化「装订份数」字段抽出装订、正副本，不编造未出现的项", () => {
    const r = extractAssemblyHardRequirements(
      reportWith({
        structured: fields([
          { label: "装订份数", value: "投标文件正本一份、副本四份，胶装成册" },
          { label: "格式与签章要求", value: "双面打印，加盖公章" },
        ]),
      }),
    )
    const byKey = Object.fromEntries(r.items.map((i) => [i.key, i]))
    expect(byKey.binding.found).toBe(true)
    expect(byKey.binding.value).toBe("胶装成册")
    expect(byKey.binding.sourceLabel).toContain("装订份数")
    expect(byKey.copies.found).toBe(true)
    expect(byKey.copies.value).toBe("正本一份，副本四份")
    expect(byKey.copies.normalized).toBe("正本1，副本4")
    expect(byKey.sealed.found).toBe(false)
    expect(byKey.sealed.value).toBeNull()
    expect(r.foundCount).toBe(2)
    expect(r.missingCount).toBe(1)
  })

  it("老报告摊平行「装订份数：…」也能抽到", () => {
    const r = extractAssemblyHardRequirements(
      reportWith({
        content: "响应文件组成：商务标与技术标\n装订份数：正本 1 份，副本 2 份，左侧装订\n递交方式：现场递交",
      }),
    )
    const byKey = Object.fromEntries(r.items.map((i) => [i.key, i]))
    expect(byKey.binding.value).toBe("左侧装订")
    expect(byKey.copies.value).toBe("正本1份，副本2份")
    expect(byKey.binding.sourceLabel).toContain("装订份数")
  })

  it("评标要求里写「采用暗标评审」时抽到暗标=是，出处指向该分区", () => {
    const r = extractAssemblyHardRequirements(
      reportWith(
        { content: "正本一份，副本四份" },
        [{ key: "eval_req", title: "评标要求", content: "本项目采用暗标评审，技术标不得出现投标人名称。" }],
      ),
    )
    const sealed = r.items.find((i) => i.key === "sealed")
    expect(sealed?.found).toBe(true)
    expect(sealed?.normalized).toBe("yes")
    expect(sealed?.value).toBe("是（暗标）")
    expect(sealed?.sourceLabel).toContain("评标要求")
    expect(sealed?.excerpt).toContain("暗标")
  })

  it("原文写明标时抽到暗标=否", () => {
    const r = extractAssemblyHardRequirements(
      reportWith({ content: "本项目为明标评审，投标文件应胶装。" }),
    )
    const sealed = r.items.find((i) => i.key === "sealed")
    expect(sealed?.found).toBe(true)
    expect(sealed?.normalized).toBe("no")
  })
})

describe("extractAssemblyHardRequirements · 未抽到且不编造", () => {
  it("空报告三项都是未抽到，value 为 null", () => {
    const r = extractAssemblyHardRequirements(null)
    expect(r.items).toHaveLength(3)
    expect(r.items.every((i) => !i.found && i.value == null)).toBe(true)
    expect(r.foundCount).toBe(0)
    expect(r.missingCount).toBe(3)
  })

  it("有响应文件要求但没有装订/份数/暗标语句，不编默认份数", () => {
    const r = extractAssemblyHardRequirements(
      reportWith({
        structured: fields([
          { label: "签字盖章", value: "逐页加盖公章并由法定代表人签字" },
          { label: "递交方式", value: "电子平台上传" },
        ]),
      }),
    )
    expect(r.items.every((i) => !i.found)).toBe(true)
    expect(r.items.every((i) => i.value == null)).toBe(true)
  })

  it("「密封装订」不当成暗标", () => {
    const r = extractAssemblyHardRequirements(
      reportWith({ content: "投标文件应密封装订后递交。" }),
    )
    const sealed = r.items.find((i) => i.key === "sealed")
    expect(sealed?.found).toBe(false)
    const binding = r.items.find((i) => i.key === "binding")
    // 「密封装订」里的「装订」不是一种装订方式短语，不应误抽为「装订」
    expect(binding?.found).toBe(false)
  })

  it("同时出现明标与暗标时不擅自裁定", () => {
    const r = extractAssemblyHardRequirements(
      reportWith({ content: "技术标采用暗标评审，商务标为明标。" }),
    )
    expect(r.items.find((i) => i.key === "sealed")?.found).toBe(false)
  })

  it("字段值为「没有提及」视为未抽到", () => {
    const r = extractAssemblyHardRequirements(
      reportWith({ structured: fields([{ label: "装订份数", value: "没有提及" }]) }),
    )
    expect(r.items.every((i) => !i.found)).toBe(true)
  })

  it("只有正本时不编造副本份数", () => {
    const r = extractAssemblyHardRequirements(reportWith({ content: "须提交正本一份。" }))
    const copies = r.items.find((i) => i.key === "copies")
    expect(copies?.found).toBe(true)
    expect(copies?.value).toBe("正本一份")
    expect(copies?.value).not.toMatch(/副本/)
  })
})

describe("mergeAssemblyOverrides", () => {
  it("未抽到时展示「未抽到、需人工确认」；补填后标记 overridden，抽取出处保留", () => {
    const extracted = extractAssemblyHardRequirements(null)
    const rows = mergeAssemblyOverrides(extracted, { binding: "胶装" })
    const binding = rows.find((r) => r.key === "binding")
    expect(binding?.displayValue).toBe("胶装")
    expect(binding?.overridden).toBe(true)
    expect(binding?.found).toBe(false)
    const copies = rows.find((r) => r.key === "copies")
    expect(copies?.displayValue).toBe(NOT_EXTRACTED)
    expect(copies?.overridden).toBe(false)
  })
})
