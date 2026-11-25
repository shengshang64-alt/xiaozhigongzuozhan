// ---------------------------------------------------------------------------
// PPT QA 纯校验器单测（方案 C·B 线）
// 运行：node --test modules/pptQaChecks.test.mjs
// 覆盖：正常 / 异常 / 边界 / 空输入 / 极端内容
// ---------------------------------------------------------------------------

import { test } from "node:test"
import assert from "node:assert/strict"
import {
  checkAgenda,
  checkContentIntegrity,
  checkImageIntegrity,
  checkMasterLayout,
  checkTitleHierarchy,
  countAgendaPages,
  normalizeText,
} from "./pptQaChecks.js"

// ---------- checkImageIntegrity：图片完整性（对齐 skill qa_image_integrity）----------
test("图片完整性：有图页都有图 → 无问题", () => {
  const parsed = {
    slides: [
      { texts: ["封面"], picCount: 0 },
      { texts: ["目录"], picCount: 0 },
      { texts: ["内容1"], picCount: 1 },
      { texts: ["内容2"], picCount: 1 },
    ],
    pageCount: 4,
    mediaCount: 2,
  }
  const deck = {
    slides: [
      { title: "内容1", image: "data:image/png;base64,AAA" },
      { title: "内容2", image: "data:image/png;base64,BBB" },
    ],
  }
  assert.deepEqual(checkImageIntegrity(parsed, deck), [])
})

test("图片完整性：应含配图但产出无图 → error（静默丢内容）", () => {
  const parsed = {
    slides: [{ texts: ["封面"], picCount: 0 }, { texts: ["目录"], picCount: 0 }, { texts: ["内容1"], picCount: 0 }],
    pageCount: 3,
    mediaCount: 0,
  }
  const deck = { slides: [{ title: "内容1", image: "data:image/png;base64,AAA" }] }
  const issues = checkImageIntegrity(parsed, deck)
  assert.equal(issues.length, 1)
  assert.equal(issues[0].code, "qa_missing_image")
  assert.equal(issues[0].severity, "error")
  assert.equal(issues[0].page, 3)
})

test("图片完整性：figures（AI 图示）也视为期望图", () => {
  const parsed = {
    slides: [{ texts: ["封面"], picCount: 0 }, { texts: ["目录"], picCount: 0 }, { texts: ["内容1"], picCount: 0 }],
    pageCount: 3,
    mediaCount: 0,
  }
  const deck = { slides: [{ title: "内容1", figures: [{ type: "flow" }] }] }
  const issues = checkImageIntegrity(parsed, deck)
  assert.equal(issues.length, 1)
  assert.equal(issues[0].code, "qa_missing_image")
})

test("图片完整性：整册无图 → 本项跳过（不误报）", () => {
  const parsed = { slides: [{ texts: ["a"], picCount: 0 }], pageCount: 1, mediaCount: 0 }
  const deck = { slides: [{ title: "纯文字页", bullets: ["x"] }] }
  assert.deepEqual(checkImageIntegrity(parsed, deck), [])
})

test("图片完整性：目录拆页时图片页偏移同步顺延", () => {
  const parsed = {
    slides: [
      { texts: ["封面"], picCount: 0 },
      { texts: ["目录"], picCount: 0 },
      { texts: ["目录"], picCount: 0 }, // 拆页
      { texts: ["内容1"], picCount: 1 }, // p4
    ],
    pageCount: 4,
    mediaCount: 1,
  }
  const deck = { slides: [{ title: "内容1", image: "data:image/png;base64,AAA" }] }
  assert.deepEqual(checkImageIntegrity(parsed, deck), [])
})

test("图片完整性：媒体部件少于有图页数 → warn 兜底", () => {
  const parsed = {
    slides: [
      { texts: ["封面"], picCount: 0 },
      { texts: ["目录"], picCount: 0 },
      { texts: ["内容1"], picCount: 1 },
      { texts: ["内容2"], picCount: 1 },
    ],
    pageCount: 4,
    mediaCount: 1,
  }
  const deck = {
    slides: [
      { title: "内容1", image: "data:image/png;base64,AAA" },
      { title: "内容2", image: "data:image/png;base64,BBB" },
    ],
  }
  const issues = checkImageIntegrity(parsed, deck)
  assert.ok(issues.some((i) => i.code === "qa_media_shortage" && i.severity === "warn"))
})

// ---------- countAgendaPages：目录拆页支持（实测集成缺陷的回归测试）----------
test("countAgendaPages：单页目录 → 1", () => {
  const slides = [{ texts: ["封面"] }, { texts: ["目录", "01 能力总览"] }, { texts: ["能力总览"] }]
  assert.equal(countAgendaPages(slides), 1)
})

test("countAgendaPages：目录拆两页 → 2（A 线超模板卡位自动拆页）", () => {
  const slides = [
    { texts: ["封面"] },
    { texts: ["目录", "01 a", "02 b"] },
    { texts: ["目录", "06 f"] }, // 第二张目录页
    { texts: ["内容页1"] },
  ]
  assert.equal(countAgendaPages(slides), 2)
})

test("countAgendaPages：无目录 → 0；正文中出现「目录」二字不算", () => {
  assert.equal(countAgendaPages([{ texts: ["封面"] }, { texts: ["内容"] }]), 0)
  // 正文页第 3 条以后出现"目录"不算目录页（只看前 2 条）
  const slides = [{ texts: ["封面"] }, { texts: ["某内容", "x", "目录"] }]
  assert.equal(countAgendaPages(slides), 0)
})

// ---------- 目录拆页时内容页偏移必须动态（回归：曾硬编码 2 → 误报 23 error）----------
test("内容完整性：目录拆两页时内容页偏移自动顺延，不误报", () => {
  const parsed = {
    slides: [
      { texts: ["封面标题"] },
      { texts: ["目录", "01 能力总览", "02 业务痛点"] }, // 目录页 1
      { texts: ["目录", "03 建设方案"] }, // 目录页 2（拆页）
      { texts: ["能力总览", "要点一"] }, // p4 = deck.slides[0]
      { texts: ["业务痛点", "痛点一"] }, // p5 = deck.slides[1]
      { texts: ["建设方案", "方案一"] }, // p6 = deck.slides[2]
    ],
    pageCount: 6,
  }
  const deck = {
    slides: [
      { title: "能力总览", bullets: ["要点一"] },
      { title: "业务痛点", bullets: ["痛点一"] },
      { title: "建设方案", bullets: ["方案一"] },
    ],
  }
  const issues = checkContentIntegrity(parsed, deck)
  assert.deepEqual(issues, [], "目录拆页导致内容页错位误报")
})

test("内容完整性：目录拆两页时真缺页仍能精确识别", () => {
  const parsed = {
    slides: [
      { texts: ["封面"] },
      { texts: ["目录", "01 能力总览", "02 业务痛点"] },
      { texts: ["目录", "03 建设方案"] },
      { texts: ["能力总览", "要点一"] }, // p4 正常
      // p5 缺失（业务痛点整页被删）
      { texts: ["建设方案", "方案一"] }, // p5 实际是建设方案
    ],
    pageCount: 5,
  }
  const deck = {
    slides: [
      { title: "能力总览", bullets: ["要点一"] },
      { title: "业务痛点", bullets: ["痛点一"] },
      { title: "建设方案", bullets: ["方案一"] },
    ],
  }
  const issues = checkContentIntegrity(parsed, deck)
  assert.ok(issues.some((i) => i.code === "qa_missing_title" && i.severity === "error"))
})

// ---------- checkAgenda：目录页数按实际统计对账 ----------
test("目录对账：目录拆两页时预期页数随之增加（不误警）", () => {
  const deck = { slides: [{ title: "a" }, { title: "b" }, { title: "c" }] }
  // 封面1 + 目录2 + 内容3 + 结尾1 = 7
  const parsed = {
    pageCount: 7,
    slides: [
      { texts: ["封面"] },
      { texts: ["目录", "01 a"] },
      { texts: ["目录", "04 d"] },
      { texts: ["a"] },
      { texts: ["b"] },
      { texts: ["c"] },
      { texts: ["谢谢"] },
    ],
  }
  assert.deepEqual(checkAgenda(parsed, deck), [])
})

// ---------- normalizeText ----------
test("normalizeText：去全角空格/数字后分隔符/全部空白", () => {
  assert.equal(normalizeText("01、项目概述"), "01项目概述")
  assert.equal(normalizeText("  智慧　医疗  "), "智慧医疗")
  assert.equal(normalizeText("1.2 倍"), "1.2倍") // 数字间的小数点保留？→ 归一化去空白
  assert.equal(normalizeText(null), "")
  assert.equal(normalizeText(undefined), "")
  assert.equal(normalizeText(""), "")
})

// ---------- checkContentIntegrity ----------
test("内容完整性：标题与正文都在所属页 → 无问题", () => {
  const parsed = {
    slides: [
      { texts: ["封面标题"] }, // p1 封面
      { texts: ["目录", "01 能力总览", "02 业务痛点"] }, // p2 目录
      { texts: ["能力总览", "要点一", "要点二"] }, // p3 = deck.slides[0]
      { texts: ["业务痛点", "痛点一"] }, // p4 = deck.slides[1]
    ],
    pageCount: 4,
  }
  const deck = {
    slides: [
      { title: "能力总览", bullets: ["要点一", "要点二"] },
      { title: "业务痛点", bullets: ["痛点一"] },
    ],
  }
  const issues = checkContentIntegrity(parsed, deck)
  assert.deepEqual(issues, [])
})

test("内容完整性：标题丢失 → error 且定位到该页", () => {
  const parsed = {
    slides: [
      { texts: ["封面"] },
      { texts: ["目录", "01 能力总览", "02 业务痛点"] }, // 目录里有"业务痛点"
      { texts: ["能力总览", "要点一"] },
      { texts: ["谢谢"] }, // p4 缺 deck.slides[1] 的标题与正文
    ],
    pageCount: 4,
  }
  const deck = {
    slides: [
      { title: "能力总览", bullets: ["要点一"] },
      { title: "业务痛点", bullets: ["痛点一"] },
    ],
  }
  const issues = checkContentIntegrity(parsed, deck)
  // 标题"业务痛点"虽在目录页出现，但不在其所属内容页 → 必须报 error（防目录补位漏判）
  assert.ok(issues.some((i) => i.code === "qa_missing_title" && i.severity === "error" && i.page === 4))
  assert.ok(issues.some((i) => i.code === "qa_missing_text" && i.severity === "error"))
})

test("内容完整性：图表/KPI/表格文本也纳入校验", () => {
  const parsed = {
    slides: [{ texts: ["封面"] }, { texts: ["目录"] }, { texts: ["数据页", "门诊量"] }],
    pageCount: 3,
  }
  const deck = {
    slides: [
      {
        title: "数据页",
        chart: { title: "门诊量", categories: ["一月", "二月"], series: [{ data: [100, 200] }] },
        kpi: [{ value: "98%", label: "满意度" }],
        figures: [{ type: "table", columns: ["科室", "人数"], rows: [["内科", "30"]] }],
      },
    ],
  }
  const issues = checkContentIntegrity(parsed, deck)
  // "一月""二月""98%""满意度""科室""内科"等都未在该页出现 → 应报多条 error
  assert.ok(issues.length >= 3)
  assert.ok(issues.every((i) => i.severity === "error"))
})

test("内容完整性：空 deck → 无问题（不报错）", () => {
  const parsed = { slides: [{ texts: ["封面"] }], pageCount: 1 }
  assert.deepEqual(checkContentIntegrity(parsed, {}), [])
  assert.deepEqual(checkContentIntegrity(parsed, { slides: [] }), [])
})

// ---------- checkMasterLayout ----------
test("母版版式：产出版式都在模板内 → 无问题", () => {
  const parsed = { slides: [{ layout: "slideLayout1.xml" }, { layout: "slideLayout4.xml" }] }
  const tpl = new Set(["slideLayout1.xml", "slideLayout4.xml", "slideLayout6.xml"])
  assert.deepEqual(checkMasterLayout(parsed, tpl), [])
})

test("母版版式：混入外来版式 → error", () => {
  const parsed = { slides: [{ layout: "slideLayout1.xml" }, { layout: "slideLayout9.xml" }] }
  const tpl = new Set(["slideLayout1.xml"])
  const issues = checkMasterLayout(parsed, tpl)
  assert.equal(issues.length, 1)
  assert.equal(issues[0].code, "qa_foreign_layout")
  assert.equal(issues[0].severity, "error")
  assert.equal(issues[0].page, 2)
})

test("母版版式：无模板版式集（空 Set）→ warn 跳过", () => {
  const parsed = { slides: [{ layout: "slideLayout1.xml" }] }
  const issues = checkMasterLayout(parsed, new Set())
  assert.equal(issues.length, 1)
  assert.equal(issues[0].severity, "warn")
})

test("母版版式：未传模板（非 Set）→ 跳过返回空", () => {
  const parsed = { slides: [{ layout: "slideLayout1.xml" }] }
  assert.deepEqual(checkMasterLayout(parsed, undefined), [])
})

test("母版版式：页未引用版式（layout=null）→ 不误报", () => {
  const parsed = { slides: [{ layout: null }] }
  const tpl = new Set(["slideLayout1.xml"])
  assert.deepEqual(checkMasterLayout(parsed, tpl), [])
})

// ---------- checkTitleHierarchy ----------
test("标题层级：空白页 → error", () => {
  const parsed = { slides: [{ texts: ["标题"] }, { texts: [] }, { texts: ["  ", ""] }] }
  const issues = checkTitleHierarchy(parsed)
  assert.equal(issues.length, 2) // p2 空数组、p3 全空白
  assert.ok(issues.every((i) => i.code === "qa_blank_slide" && i.severity === "error"))
})

test("标题层级：每页有文字 → 无问题", () => {
  const parsed = { slides: [{ texts: ["标题一"] }, { texts: ["内容"] }] }
  assert.deepEqual(checkTitleHierarchy(parsed), [])
})

// ---------- checkAgenda ----------
test("目录对账：页数匹配 → 无问题", () => {
  const deck = { slides: [{ title: "a" }, { title: "b" }] } // 2 内容页 → 预期 5 页
  assert.deepEqual(checkAgenda({ pageCount: 5 }, deck), [])
  assert.deepEqual(checkAgenda({ pageCount: 4 }, deck), []) // 容差 ±1
  assert.deepEqual(checkAgenda({ pageCount: 6 }, deck), [])
})

test("目录对账：页数偏差 >1 → warn", () => {
  const deck = { slides: [{ title: "a" }, { title: "b" }] }
  const issues = checkAgenda({ pageCount: 10 }, deck)
  assert.equal(issues.length, 1)
  assert.equal(issues[0].code, "qa_page_count_mismatch")
  assert.equal(issues[0].severity, "warn")
})

test("目录对账：空 deck → 跳过", () => {
  assert.deepEqual(checkAgenda({ pageCount: 3 }, {}), [])
})
