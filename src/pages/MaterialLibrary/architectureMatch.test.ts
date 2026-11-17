import { describe, expect, it } from "vitest"
import {
  activeArchitectureMaterials,
  isActiveArchitectureMaterial,
  matchArchitectureMaterials,
} from "./architectureMatch"
import type { MaterialItem } from "./materialTypes"

function item(over: Partial<MaterialItem>): MaterialItem {
  return {
    id: over.id ?? "m1",
    name: over.name ?? "总体架构图",
    category: over.category ?? "01_架构图",
    tags: over.tags ?? ["总体架构"],
    source: over.source ?? "manual",
    sourceUrl: "",
    license: "",
    licenseChecked: true,
    width: 800,
    height: 600,
    bytes: 100,
    sha256: "x",
    orientation: "landscape",
    photographer: "",
    usage: over.usage ?? 1,
    note: "",
    trashed: over.trashed,
    created: "2026-01-01",
    ...over,
  }
}

describe("isActiveArchitectureMaterial · 只要在用的 01_架构图", () => {
  it("本地上传、未回收的 01_架构图可用", () => {
    expect(isActiveArchitectureMaterial(item({}))).toBe(true)
  })

  it("回收站、系统截图分类、图库来源都排除", () => {
    expect(isActiveArchitectureMaterial(item({ trashed: true }))).toBe(false)
    expect(isActiveArchitectureMaterial(item({ category: "02_系统截图" }))).toBe(false)
    expect(isActiveArchitectureMaterial(item({ category: "03_现场照片" }))).toBe(false)
    expect(isActiveArchitectureMaterial(item({ category: "04_资质案例" }))).toBe(false)
    expect(isActiveArchitectureMaterial(item({ category: "05_图库素材" }))).toBe(false)
    expect(isActiveArchitectureMaterial(item({ source: "pexels" }))).toBe(false)
    expect(isActiveArchitectureMaterial(item({ source: "unsplash" }))).toBe(false)
    expect(isActiveArchitectureMaterial(item({ source: "pixabay" }))).toBe(false)
  })

  it("误分到 01_架构图的氛围图 / 资质 / 截图按名称排除", () => {
    expect(isActiveArchitectureMaterial(item({ name: "门诊大厅氛围图", tags: [] }))).toBe(false)
    expect(isActiveArchitectureMaterial(item({ name: "营业执照", tags: ["资质"] }))).toBe(false)
    expect(isActiveArchitectureMaterial(item({ name: "系统截图-登录页", tags: [] }))).toBe(false)
  })
})

describe("matchArchitectureMaterials", () => {
  const library = [
    item({ id: "arch", name: "HIS 总体架构图", tags: ["HIS", "总体架构"] }),
    item({ id: "photo", name: "医院走廊", category: "03_现场照片", tags: ["走廊"], source: "pexels" }),
    item({ id: "shot", name: "HIS 系统截图", category: "02_系统截图", tags: ["HIS"] }),
    item({ id: "stock", name: "架构插画", category: "01_架构图", tags: ["架构"], source: "unsplash" }),
    item({ id: "trash", name: "旧版总体架构", tags: ["总体架构"], trashed: true }),
  ]

  it("只在在用架构图里按标题命中，不拿现场照或网图顶上", () => {
    const picks = matchArchitectureMaterials({ title: "HIS 系统总体架构" }, library)
    expect(picks.map((p) => p.item.id)).toEqual(["arch"])
    expect(activeArchitectureMaterials(library).map((i) => i.id)).toEqual(["arch"])
  })

  it("没有匹配时返回空，不编一条", () => {
    expect(matchArchitectureMaterials({ title: "实施计划与培训安排" }, library)).toEqual([])
    expect(matchArchitectureMaterials({ title: "" }, library)).toEqual([])
    expect(matchArchitectureMaterials({ title: "HIS 架构" }, [])).toEqual([])
  })
})
