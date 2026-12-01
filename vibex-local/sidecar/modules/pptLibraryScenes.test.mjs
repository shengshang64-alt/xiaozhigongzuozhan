// 场景文件匹配（全部假数据，不含真实机构/人物/金额）
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  classifyFile,
  matchOutlinePages,
  pickContentScene,
  CONTENT_SCENES,
} from "./pptLibraryScenes.js"

const ALL_IDS = CONTENT_SCENES.map((s) => s.id)

function fakePage(fileName, pageNo, title, extra = {}) {
  return {
    id: `${fileName}-${pageNo}`,
    fileName,
    pageNo,
    title,
    excerpt: extra.excerpt || title,
    chapter: "x",
    chapterLabel: extra.label || "",
    layoutTag: extra.layoutTag || "content",
    role: extra.role || "content",
    fileKind: "content",
    flags: extra.flags || [],
  }
}

const index = [
  fakePage("01-政策背景.pptx", 1, "政策背景要点", { layoutTag: "cards" }),
  fakePage("01-政策背景.pptx", 2, "上级文件要求示意", { layoutTag: "table" }),
  fakePage("01医院简介、现状及分析.pptx", 1, "医院简介页型示意", { layoutTag: "content" }),
  fakePage("02-医院介绍.pptx", 1, "医院介绍页型示意", { layoutTag: "image-text" }),
  fakePage("02建设依据、目标和架构.pptx", 1, "建设依据与目标示意", { layoutTag: "flow" }),
  fakePage("03-总体设计.pptx", 1, "总体设计思路示意", { layoutTag: "cards" }),
  fakePage("04-总体架构.pptx", 1, "平台分三层承载全部业务", { layoutTag: "architecture" }),
  fakePage("04-总体架构.pptx", 2, "技术架构示意", { layoutTag: "architecture" }),
  fakePage("05-现状分析.pptx", 1, "现状分析要点", { layoutTag: "table" }),
  fakePage("06-优惠政策.pptx", 1, "可争取的优惠政策", { layoutTag: "cards" }),
  fakePage("07-地方案例.pptx", 1, "地方建设案例示意", { layoutTag: "cards", flags: ["org"] }),
  fakePage("08-人物介绍.pptx", 1, "团队组成示意页", { layoutTag: "cards", flags: ["person"] }),
  fakePage("09-实施规划.pptx", 1, "分三期落地先试点后推广", { layoutTag: "flow" }),
  fakePage("11-评级实施.pptx", 1, "评级实施路径示意", { layoutTag: "flow" }),
  fakePage("12-标准解读.pptx", 1, "标准条款解读示意", { layoutTag: "table" }),
  fakePage("00-PPT模板（首页、目录页、过渡页、尾页）.pptx", 1, "封面母版", { role: "cover", fileKind: "template" }),
  fakePage("ppt模板-浅色.pptx", 1, "浅色封面", { role: "cover", fileKind: "template" }),
  fakePage("2022023售前培训之PPT制作技巧分享.pptx", 1, "培训页", {}),
]

test("classifyFile：母版与培训不进入内容场景，简介/介绍不合并", () => {
  assert.equal(classifyFile("00-PPT模板（首页、目录页、过渡页、尾页）.pptx").kind, "template")
  assert.equal(classifyFile("ppt模板-浅色.pptx").kind, "template")
  assert.equal(classifyFile("2022023售前培训之PPT制作技巧分享.pptx").kind, "training")
  assert.equal(classifyFile("01-政策背景.pptx").sceneId, "01-policy-background")
  assert.equal(classifyFile("06-优惠政策.pptx").sceneId, "06-preferential-policy")
  assert.equal(classifyFile("01医院简介、现状及分析.pptx").sceneId, "01-hospital-profile")
  assert.equal(classifyFile("02-医院介绍.pptx").sceneId, "02-hospital-intro")
  assert.notEqual(classifyFile("01医院简介、现状及分析.pptx").sceneId, classifyFile("02-医院介绍.pptx").sceneId)
  assert.notEqual(classifyFile("02建设依据、目标和架构.pptx").sceneId, classifyFile("04-总体架构.pptx").sceneId)
})

test("pickContentScene：相近主题不并桶", () => {
  assert.equal(pickContentScene({ title: "国家政策背景与要求", intent: "", kind: "bullets" }, ALL_IDS).id, "01-policy-background")
  assert.equal(pickContentScene({ title: "可争取的优惠政策", intent: "列出可申报的扶持政策", kind: "bullets" }, ALL_IDS).id, "06-preferential-policy")
  assert.equal(pickContentScene({ title: "医院简介与现状及分析", intent: "", kind: "bullets" }, ALL_IDS).id, "01-hospital-profile")
  assert.equal(pickContentScene({ title: "医院介绍", intent: "介绍机构基本情况", kind: "bullets" }, ALL_IDS).id, "02-hospital-intro")
  assert.equal(pickContentScene({ title: "建设依据、目标与架构", intent: "", kind: "architecture" }, ALL_IDS).id, "02-build-basis")
  assert.equal(pickContentScene({ title: "平台总体架构", intent: "分三层说明", kind: "architecture" }, ALL_IDS).id, "04-overall-architecture")
  assert.equal(pickContentScene({ title: "总体设计思路", intent: "", kind: "bullets" }, ALL_IDS).id, "03-overall-design")
  assert.equal(pickContentScene({ title: "业务现状分析", intent: "问题与差距", kind: "table" }, ALL_IDS).id, "05-status-analysis")
  assert.equal(pickContentScene({ title: "地方建设案例", intent: "", kind: "bullets" }, ALL_IDS).id, "07-local-cases")
  assert.equal(pickContentScene({ title: "项目团队介绍", intent: "", kind: "bullets" }, ALL_IDS).id, "08-team-intro")
  assert.equal(pickContentScene({ title: "分三期落地实施规划", intent: "先试点后推广", kind: "flow" }, ALL_IDS).id, "09-implementation")
  assert.equal(pickContentScene({ title: "等级评审实施路径", intent: "评级实施安排", kind: "flow" }, ALL_IDS).id, "11-rating-implementation")
  assert.equal(pickContentScene({ title: "相关标准条款解读", intent: "", kind: "bullets" }, ALL_IDS).id, "12-standard-reading")
})

test("pickContentScene：不够明确或两强信号冲突时不强配", () => {
  assert.equal(pickContentScene({ title: "谢谢聆听", intent: "", kind: "summary" }, ALL_IDS), null)
  assert.equal(pickContentScene({ title: "开场说明", intent: "", kind: "cover" }, ALL_IDS), null)
  assert.equal(pickContentScene({ title: "本期工作安排", intent: "", kind: "bullets" }, ALL_IDS), null)
  // 同时命中优惠政策与实施规划，不强行猜
  assert.equal(pickContentScene({ title: "落实优惠政策并完善实施规划", intent: "", kind: "bullets" }, ALL_IDS), null)
})

test("matchOutlinePages：只在命中的场景文件内抽页，最多 3 条；母版不抽", () => {
  const outline = [
    { id: "s1", title: "平台总体架构分三层", intent: "讲清分层", kind: "architecture" },
    { id: "s2", title: "可争取的优惠政策", intent: "", kind: "bullets" },
    { id: "s3", title: "谢谢聆听", intent: "", kind: "summary" },
  ]
  const results = matchOutlinePages(outline, index)
  assert.equal(results[0].status, "matched")
  assert.equal(results[0].sceneId, "04-overall-architecture")
  assert.equal(results[0].fileName, "04-总体架构.pptx")
  assert.ok(results[0].pages.length >= 1 && results[0].pages.length <= 3)
  assert.ok(results[0].pages.every((p) => p.fileName === "04-总体架构.pptx"))
  assert.equal(results[0].pages[0].title, "平台分三层承载全部业务")
  assert.equal(results[1].status, "matched")
  assert.equal(results[1].sceneId, "06-preferential-policy")
  assert.equal(results[1].fileName, "06-优惠政策.pptx")
  assert.equal(results[2].status, "missing")
  assert.equal(results[2].pages.length, 0)
  assert.ok(!results.some((r) => String(r.fileName || "").includes("模板") || String(r.fileName || "").includes("培训")))
})

test("matchOutlinePages：索引缺少该场景文件时标缺现成页，不编造", () => {
  const onlyArch = index.filter((p) => p.fileName.startsWith("04-总体架构"))
  const results = matchOutlinePages([{ id: "s1", title: "可争取的优惠政策", kind: "bullets" }], onlyArch)
  assert.equal(results[0].status, "missing")
  assert.equal(results[0].pages.length, 0)
})
