// 共享库页级索引检索（全部假数据，不含真实机构/人物/金额）
// 运行：node --test modules/pptLibraryIndex.test.mjs

import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { facetsOf, flagWarning, readIndex, resolveThumbPath, searchPages, toListItem } from "./pptLibraryIndex.js"

const fakePages = [
  {
    id: "demo-p001",
    fileName: "04-总体架构.pptx",
    pageNo: 1,
    title: "平台分三层承载全部业务",
    excerpt: "渠道、业务、数据三层",
    chapter: "architecture",
    chapterLabel: "总体架构",
    fileKind: "content",
    role: "content",
    layoutTag: "architecture",
    year: 2024,
    flags: [],
    thumbRel: "thumbs/demo/001.jpg",
  },
  {
    id: "demo-p002",
    fileName: "09-实施规划.pptx",
    pageNo: 2,
    title: "分三期落地先试点后推广",
    excerpt: "一期打通路径",
    chapter: "implementation",
    chapterLabel: "实施规划",
    fileKind: "content",
    role: "content",
    layoutTag: "flow",
    year: 2023,
    flags: [],
  },
  {
    id: "demo-p003",
    fileName: "08-人物介绍.pptx",
    pageNo: 1,
    title: "团队组成示意页",
    excerpt: "示意用的角色分工",
    chapter: "team",
    chapterLabel: "团队介绍",
    fileKind: "content",
    role: "content",
    layoutTag: "cards",
    flags: ["person"],
  },
  {
    id: "demo-p004",
    fileName: "11-评级实施.pptx",
    pageNo: 3,
    title: "证书材料页型示意",
    excerpt: "用于展示版式的资质页示意",
    chapter: "rating",
    chapterLabel: "评级实施",
    fileKind: "content",
    role: "content",
    layoutTag: "table",
    flags: ["credential"],
  },
  {
    id: "demo-p005",
    fileName: "01-政策背景.pptx",
    pageNo: 1,
    title: "政策背景要点",
    excerpt: "上级文件要求示意",
    chapter: "policy",
    chapterLabel: "政策背景",
    fileKind: "content",
    role: "content",
    layoutTag: "cards",
    year: 2024,
    flags: [],
  },
  {
    id: "demo-p006",
    fileName: "06-优惠政策.pptx",
    pageNo: 1,
    title: "可争取的优惠政策",
    excerpt: "扶持政策示意",
    chapter: "policy",
    chapterLabel: "优惠政策",
    fileKind: "content",
    role: "content",
    layoutTag: "cards",
    year: 2024,
    flags: [],
  },
]

test("searchPages：按章节/版式/关键词过滤", () => {
  assert.equal(searchPages(fakePages, { chapter: "architecture" }).length, 1)
  assert.equal(searchPages(fakePages, { layoutTag: "flow" })[0].id, "demo-p002")
  assert.equal(searchPages(fakePages, { q: "三期落地" }).length, 1)
  assert.equal(searchPages(fakePages, { year: 2024 })[0].id, "demo-p001")
  assert.equal(searchPages(fakePages, { q: "不存在的词" }).length, 0)
})

test("toListItem：不把 excerpt 送到列表", () => {
  const item = toListItem(fakePages[0])
  assert.equal(item.id, "demo-p001")
  assert.equal(item.hasThumb, true)
  assert.equal("excerpt" in item, false)
})

test("flagWarning：人物/资质页给出软提示，不静默当普通页", () => {
  assert.ok(flagWarning(["person"]).some((m) => m.includes("人物")))
  assert.ok(flagWarning(["credential"]).some((m) => m.includes("过期")))
  assert.deepEqual(flagWarning([]), [])
})

test("facetsOf：汇总章节与年份", () => {
  const f = facetsOf(fakePages)
  assert.ok(f.chapter.some((c) => c.value === "architecture" && c.label === "总体架构"))
  assert.ok(f.year.some((y) => y.value === 2024))
})

test("readIndex / resolveThumbPath：读临时索引且拒绝路径穿越", () => {
  const dir = mkdtempSync(join(tmpdir(), "ppt-lib-idx-"))
  const prev = process.env.XIAOZHI_PPT_LIBRARY_INDEX_DIR
  process.env.XIAOZHI_PPT_LIBRARY_INDEX_DIR = dir
  try {
    writeFileSync(
      join(dir, "slides_index.json"),
      JSON.stringify({ version: 1, builtAt: "2026-12-01T00:00:00Z", fileCount: 1, pages: fakePages, files: [] }),
      "utf8",
    )
    mkdirSync(join(dir, "thumbs", "demo"), { recursive: true })
    writeFileSync(join(dir, "thumbs", "demo", "001.jpg"), "x")
    const idx = readIndex(dir)
    assert.equal(idx.ok, true)
    assert.equal(idx.pageCount, 6)
    const ok = resolveThumbPath(dir, fakePages[0])
    assert.ok(ok && ok.endsWith("001.jpg"))
    assert.equal(resolveThumbPath(dir, { thumbRel: "../slides_index.json" }), null)
    assert.equal(resolveThumbPath(dir, { thumbRel: "..\\..\\Windows\\win.ini" }), null)
    assert.equal(resolveThumbPath(dir, { thumbRel: "slides_index.json" }), null)
  } finally {
    if (prev == null) delete process.env.XIAOZHI_PPT_LIBRARY_INDEX_DIR
    else process.env.XIAOZHI_PPT_LIBRARY_INDEX_DIR = prev
    rmSync(dir, { recursive: true, force: true })
  }
})

test("searchPages / facets：按场景文件过滤，政策背景与优惠政策不并桶", () => {
  assert.equal(searchPages(fakePages, { scene: "01-policy-background" }).length, 1)
  assert.equal(searchPages(fakePages, { scene: "01-policy-background" })[0].id, "demo-p005")
  assert.equal(searchPages(fakePages, { scene: "06-preferential-policy" })[0].id, "demo-p006")
  const f = facetsOf(fakePages)
  const sceneIds = f.scene.map((s) => s.value)
  assert.ok(sceneIds.includes("01-policy-background"))
  assert.ok(sceneIds.includes("06-preferential-policy"))
  assert.notEqual(
    f.scene.find((s) => s.value === "01-policy-background").label,
    f.scene.find((s) => s.value === "06-preferential-policy").label,
  )
})

test("toListItem：带上文件级 sceneId，不把 excerpt 送到列表", () => {
  const item = toListItem(fakePages.find((p) => p.id === "demo-p006"))
  assert.equal(item.sceneId, "06-preferential-policy")
  assert.equal(item.sceneLabel, "优惠政策")
  assert.equal("excerpt" in item, false)
})
