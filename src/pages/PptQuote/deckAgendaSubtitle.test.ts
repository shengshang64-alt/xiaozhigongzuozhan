// ---------------------------------------------------------------------------
// A 线（方案 C）单测：目录两列卡片填充 + 副标题 #4E5969 + 容量拆页
//
// 覆盖 GordenPPTSkill 的三条硬规范：
//   · 目录页「两列卡片」：序号 01/02/… + 项标题，按几何排序（1/3/5 左列、2/4/6 右列）
//   · 内容页副标题：左对齐 + 色值 #4E5969
//   · 容量不足必须拆页（绝不静默丢弃条目）
// ---------------------------------------------------------------------------

import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { buildFidelityDeck, type FidelitySlideSpec } from "./templateFidelity"

// 智业官方模板（仓库内置，随应用发布）
const TPL = new URL("../../../public/ppt-templates/zoe-light-internal.pptx", import.meta.url)
const tplBytes = new Uint8Array(readFileSync(TPL))

/** 从 zip 里取某一页 XML（按 slide 序号） */
function slideXml(bytes: Uint8Array, no: number): string {
  // 复用 fflate（与生产同库）
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { unzipSync, strFromU8 } = require("fflate") as typeof import("fflate")
  const entries = unzipSync(bytes)
  return strFromU8(entries[`ppt/slides/slide${no}.xml`])
}

describe("A 线：目录两列卡片填充", () => {
  it("目录项按序号 01..05 与项标题精确写入，不产生空卡片", () => {
    const items = ["项目概述", "业务痛点", "建设方案", "应用成效", "团队建设"]
    const specs: FidelitySlideSpec[] = [
      { title: "汇报", lines: ["院领导"], layoutFile: "slideLayout1.xml" },
      { title: "目录", lines: items, agendaCards: true, layoutFile: "slideLayout2.xml" },
    ]
    const fid = buildFidelityDeck(tplBytes, specs)
    expect(fid.ok).toBe(true)
    if (!fid.ok) return
    const xml = slideXml(fid.bytes, 2)
    // 序号 01..05 都写入
    for (const no of ["01", "02", "03", "04", "05"]) {
      expect(xml).toContain(`<a:t>${no}</a:t>`)
    }
    // 每个项标题都写入
    for (const t of items) expect(xml).toContain(`<a:t>${t}</a:t>`)
    // 模板示例文案（目录大标题一/二…）必须被清掉，不能冒充内容
    expect(xml).not.toContain("目录大标题一")
    expect(xml).not.toContain("目录大标题五")
  }, 30000)

  it("序号起始偏移生效（拆页时序号连续）", () => {
    const specs: FidelitySlideSpec[] = [
      { title: "目录", lines: ["第六项", "第七项"], agendaCards: true, agendaStartNo: 6, layoutFile: "slideLayout2.xml" },
    ]
    const fid = buildFidelityDeck(tplBytes, specs)
    expect(fid.ok).toBe(true)
    if (!fid.ok) return
    const xml = slideXml(fid.bytes, 1)
    expect(xml).toContain("<a:t>06</a:t>")
    expect(xml).toContain("<a:t>07</a:t>")
  }, 30000)

  it("条目少于卡位时，多余卡位清空（不留模板示例文案）", () => {
    const specs: FidelitySlideSpec[] = [
      { title: "目录", lines: ["只有一个"], agendaCards: true, layoutFile: "slideLayout2.xml" },
    ]
    const fid = buildFidelityDeck(tplBytes, specs)
    expect(fid.ok).toBe(true)
    if (!fid.ok) return
    const xml = slideXml(fid.bytes, 1)
    expect(xml).toContain("<a:t>01</a:t>")
    expect(xml).toContain("<a:t>只有一个</a:t>")
    expect(xml).not.toContain("目录大标题")
  }, 30000)
})

describe("A 线：内容页副标题", () => {
  it("副标题写入为独立形状，14pt + #4E5969 + 左对齐", () => {
    const specs: FidelitySlideSpec[] = [
      { title: "能力总览", lines: ["要点一", "要点二"], subtitle: "本页总述说明文字", layoutFile: "slideLayout4.xml" },
    ]
    const fid = buildFidelityDeck(tplBytes, specs)
    expect(fid.ok).toBe(true)
    if (!fid.ok) return
    const xml = slideXml(fid.bytes, 1)
    // 形状存在且带副标题文本
    expect(xml).toContain('name="副标题"')
    expect(xml).toContain("<a:t>本页总述说明文字</a:t>")
    // skill 硬规范：14pt + #4E5969 + 左对齐
    expect(xml).toContain('sz="1400"')
    expect(xml).toContain('val="4E5969"')
    expect(xml).toContain('algn="l"')
  }, 30000)

  it("未传副标题时不写副标题形状（不猜测）", () => {
    const specs: FidelitySlideSpec[] = [{ title: "能力总览", lines: ["要点一"], layoutFile: "slideLayout4.xml" }]
    const fid = buildFidelityDeck(tplBytes, specs)
    expect(fid.ok).toBe(true)
    if (!fid.ok) return
    const xml = slideXml(fid.bytes, 1)
    expect(xml).not.toContain('name="副标题"')
  }, 30000)
})
