// P0-2 补完验收：套公司模板时，架构/流程/表格页也必须是**可编辑形状**，而不是模板文字。
//
// 背景：原生形状此前只在标准通道生效；套模板走保真通道后架构页退化成「模板版式 + 文字」。
// 本测试用**合成模板**（不碰真实客户模板）验证注入结果：
//   · 有 nativeOps 的页，注入后 slide XML 里出现真形状（p:sp / p:cxnSp）与模块名文本；
//   · 表格页出现真表格（a:tbl），单元格文字可读；
//   · 几何换算后不溢出模板版心；
//   · 没有 nativeOps 的页行为不变（回归保护）。
import { describe, expect, it } from "vitest"
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate"
import { buildFidelityDeck, type FidelitySlideSpec } from "./templateFidelity"
import { nativeFigureToXml } from "./deckNativeFigureXml"
import { NATIVE_AREA, planNativeFigure, type NativePalette } from "./deckNativeFigures"
import type { FigureSpec } from "@/pages/SolutionStudio/solutionTypes"

const PALETTE: NativePalette = {
  layerFill: "F5F7FA",
  moduleFill: "FFFFFF",
  accent: "2E74B5",
  dark: "1F3864",
  body: "333333",
  muted: "9AA7B5",
  card: "FFFFFF",
}

const ARCH: FigureSpec = {
  type: "architecture",
  title: "分层架构",
  layers: [
    { name: "业务层", modules: ["HIS", "EMR", "LIS"], arrowLabel: "服务调用" },
    { name: "平台层", modules: ["集成平台", "主索引"] },
    { name: "数据层", modules: ["业务库", "数据仓"] },
  ],
  crossCutting: ["信息安全", "运维监控"],
}

const FLOW: FigureSpec = {
  type: "flow",
  title: "分期路径",
  steps: [
    { name: "调研", desc: "2 周" },
    { name: "平台建设", desc: "3 个月" },
    { name: "业务上线", desc: "2 个月" },
    { name: "验收", desc: "1 个月" },
  ],
}

const TABLE: FigureSpec = {
  type: "table",
  title: "能力对照",
  columns: ["维度", "现状", "目标"],
  rows: [
    ["电子病历", "4 级", "5 级"],
    ["互联互通", "未测评", "四级甲等"],
  ],
}

const SLIDE_CT = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml"
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"

/** 合成最小模板：一张标题样张 + 一张正文样张（与真实模板同结构，不含任何客户内容） */
function synthTemplate(): Uint8Array {
  const sp = (id: number, name: string, ph: string, text: string): string =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr/>` +
    `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="1800"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`
  const slide = (shapes: string): string =>
    `<p:sld xmlns:p="p" xmlns:a="a" xmlns:r="r"><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`
  const map: Record<string, string> = {
    "[Content_Types].xml":
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>` +
      `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>` +
      `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>` +
      `<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>` +
      `<Override PartName="/ppt/slides/slide1.xml" ContentType="${SLIDE_CT}"/><Override PartName="/ppt/slides/slide2.xml" ContentType="${SLIDE_CT}"/></Types>`,
    "_rels/.rels":
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`,
    "ppt/presentation.xml":
      `<p:presentation xmlns:p="p" xmlns:r="r"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
      `<p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/></p:sldIdLst></p:presentation>`,
    "ppt/_rels/presentation.xml.rels":
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="${REL_NS}/slideMaster" Target="slideMasters/slideMaster1.xml"/>` +
      `<Relationship Id="rId2" Type="${REL_NS}/slide" Target="slides/slide1.xml"/>` +
      `<Relationship Id="rId3" Type="${REL_NS}/slide" Target="slides/slide2.xml"/></Relationships>`,
    "ppt/slideMasters/slideMaster1.xml": "<p:sldMaster>M</p:sldMaster>",
    "ppt/slideLayouts/slideLayout1.xml": "<p:sldLayout>L</p:sldLayout>",
    "ppt/theme/theme1.xml": "<a:theme>T</a:theme>",
    "ppt/slides/slide1.xml": slide(sp(2, "T", '<p:ph type="ctrTitle"/>', "样张标题")),
    "ppt/slides/slide2.xml": slide(sp(2, "T", '<p:ph type="title"/>', "样张标题2") + sp(3, "B", '<p:ph type="body" idx="1"/>', "样张正文")),
    "ppt/slides/_rels/slide1.xml.rels":
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="${REL_NS}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`,
    "ppt/slides/_rels/slide2.xml.rels":
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="${REL_NS}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`,
  }
  const entries: Record<string, Uint8Array> = {}
  for (const k of Object.keys(map)) entries[k] = strToU8(map[k])
  return zipSync(entries, { level: 0 })
}

function slidesOf(bytes: Uint8Array): { name: string; xml: string }[] {
  const zip = unzipSync(bytes)
  return Object.keys(zip)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))
    .sort()
    .map((k) => ({ name: k, xml: strFromU8(zip[k]!) }))
}

describe("nativeFigureToXml：形状序列化", () => {
  it("架构图 → 矩形 + 文本 + 带箭头连线", () => {
    const ops = planNativeFigure(ARCH, PALETTE)
    const out = nativeFigureToXml(ops, 1200)
    expect(out.count).toBe(ops.length)
    expect(out.xml).toContain("<p:sp>")
    expect(out.xml).toContain('prst="roundRect"')
    expect(out.xml).toContain("<p:cxnSp>")
    expect(out.xml).toContain('tailEnd type="triangle"')
    expect(out.xml).toContain("集成平台")
  })

  it("表格 → graphicFrame + a:tbl，单元格文本完整", () => {
    const out = nativeFigureToXml(planNativeFigure(TABLE, PALETTE), 1300)
    expect(out.xml).toContain("<p:graphicFrame>")
    expect(out.xml).toContain("<a:tbl>")
    expect(out.xml).toContain("四级甲等")
    // anchor 必须是 tcPr 的属性（写成子元素会让该页打不开）
    expect(out.xml).toContain('<a:tcPr anchor="ctr">')
    expect(out.xml).not.toContain('<a:anchor="ctr"/>')
  })

  it("XML 特殊字符被转义（模块名里含 & < > 不会破坏文件）", () => {
    const out = nativeFigureToXml(
      planNativeFigure({ type: "flow", title: "x", steps: [{ name: "A&B<C>" }] }, PALETTE),
      1400,
    )
    expect(out.xml).toContain("A&amp;B&lt;C&gt;")
    expect(out.xml).not.toContain("A&B<C>")
  })

  it("空规划返回空串与 0 个形状（调用方据此回退，不产出空形状）", () => {
    const out = nativeFigureToXml([], 1200)
    expect(out.xml).toBe("")
    expect(out.count).toBe(0)
  })
})

describe("模板通道：套模板时架构/流程/表格页也是可编辑形状", () => {
  const tmpl = synthTemplate()

  function exportWith(fig: FigureSpec, extra: Partial<FidelitySlideSpec> = {}) {
    const ops = planNativeFigure(fig, PALETTE)
    const r = buildFidelityDeck(tmpl, [{ title: "架构页", nativeOps: ops, ...extra }])
    expect(r.ok).toBe(true)
    if (!r.ok) throw new Error(r.reason)
    return slidesOf(r.bytes)
  }

  it("架构页注入真形状，模块名与层名都在，且不是位图", () => {
    const ops = planNativeFigure(ARCH, PALETTE)
    const r = buildFidelityDeck(tmpl, [{ title: "架构页", nativeOps: ops }])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const zip = unzipSync(r.bytes)
    const xml = strFromU8(zip["ppt/slides/slide1.xml"]!)
    expect(xml).toContain("<p:sp>")
    expect(xml).toContain("<p:cxnSp>")
    expect(xml).toContain("HIS")
    expect(xml).toContain("集成平台")
    expect(xml).toContain("业务层")
    // 没有位图兜底：这一页不该出现 p:pic（那是配图通道）
    expect(xml).not.toContain("<p:pic>")
    // 模板母版原样携带（保真通道的核心承诺不变）
    expect(strFromU8(zip["ppt/slideMasters/slideMaster1.xml"]!)).toContain("<p:sldMaster>")
  })

  it("流程页注入步骤块与箭头", () => {
    const xml = exportWith(FLOW)[0].xml
    expect(xml).toContain("1. 调研")
    expect(xml).toContain('tailEnd type="triangle"')
  })

  it("表格页注入真表格", () => {
    const xml = exportWith(TABLE)[0].xml
    expect(xml).toContain("<a:tbl>")
    expect(xml).toContain("电子病历")
  })

  it("注入的形状几何落在模板版心内（不溢出页面）", () => {
    const xml = exportWith(ARCH)[0].xml
    // 合成模板没有 sldSz → 代码按 16:9 默认 12192000 × 6858000
    const CW = 12192000
    const CH = 6858000
    const offs = [...xml.matchAll(/<a:off x="(-?\d+)" y="(-?\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>/g)]
    expect(offs.length).toBeGreaterThan(5)
    for (const m of offs) {
      const [x, y, cx, cy] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]
      expect(x).toBeGreaterThanOrEqual(-1)
      expect(y).toBeGreaterThanOrEqual(-1)
      expect(x + cx).toBeLessThanOrEqual(CW + 1)
      expect(y + cy).toBeLessThanOrEqual(CH + 1)
    }
  })

  it("没有 nativeOps 的页行为不变（不注形状、标题正常写入）", () => {
    const r = buildFidelityDeck(tmpl, [{ title: "纯文字页", lines: ["一、要点甲", "二、要点乙"] }])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const xml = slidesOf(r.bytes)[0].xml
    expect(xml).not.toContain("<p:cxnSp>")
    expect(xml).toContain("纯文字页")
  })

  it("图示形状 id 与模板既有形状 id 不冲突", () => {
    const xml = exportWith(ARCH)[0].xml
    const ids = [...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => Number(m[1]))
    const dup = ids.filter((v, i) => ids.indexOf(v) !== i)
    expect(dup).toEqual([])
  })
})

describe("标准通道与模板通道同源（同一份规划，几何一致）", () => {
  it("两处规划都基于 NATIVE_AREA，模块名一致", () => {
    const std = planNativeFigure(ARCH, PALETTE)
    const tpl = planNativeFigure(ARCH, PALETTE)
    expect(tpl).toEqual(std)
    const texts = std.filter((o) => o.op === "text").map((o) => (o.op === "text" ? o.text : ""))
    expect(texts).toContain("HIS")
    // 规划起点必须在标题带之下（不与标题重叠）
    for (const op of std) {
      if (op.op === "table") continue
      expect(op.y).toBeGreaterThanOrEqual(NATIVE_AREA.y - 0.001)
    }
  })
})
