import { describe, expect, it, beforeEach } from "vitest"
import {
  attachBizSkeletonHeadings,
  buildBizOutlineFromCatalog,
  clipFramework,
  countOutlineTree,
  draftsToOutline,
  groupOutlineByPart,
  inferOutlinePart,
  isEmptyOutlineReq,
  mergeOutlineByScope,
  outlineNeedsConfirm,
  parseCatalogTree,
  resetBizOutlineIdSeq,
  skeletonLooksPlaceholder,
  hasChapterBody,
} from "./bidBizOutline"
import { bizSkeletonSectionTitles, buildBizSkeleton } from "./bidBizSkeleton"
import type { OutlineNode } from "@/pages/SolutionStudio/solutionTypes"

beforeEach(() => resetBizOutlineIdSeq())

const CATALOG = [
  "一、报价文件",
  "  1. 开标一览表",
  "  2. 投标函",
  "二、商务文件",
  "  1. 法定代表人授权书",
  "  2. 资格声明",
  "三、技术文件",
  "  1. 总体设计方案",
  "  2. 系统功能设计",
  "  3. 实施方案",
].join("\n")

describe("目录树解析与归属", () => {
  it("空或占位目录不编造节点", () => {
    expect(isEmptyOutlineReq("")).toBe(true)
    expect(isEmptyOutlineReq("原文未提及")).toBe(true)
    expect(parseCatalogTree("")).toEqual([])
    expect(parseCatalogTree("原文未提及")).toEqual([])
  })

  it("按编号与缩进解出树，并分成商务 / 技术", () => {
    const tree = parseCatalogTree(CATALOG)
    const { biz, tech } = groupOutlineByPart(tree)
    expect(biz.map((n) => n.title)).toEqual(["报价文件", "商务文件"])
    expect(tech.map((n) => n.title)).toEqual(["技术文件"])
    expect(biz[0].children.map((c) => c.title)).toEqual(["开标一览表", "投标函"])
    expect(tech[0].children.map((c) => c.title)).toEqual(["总体设计方案", "系统功能设计", "实施方案"])
    expect(tree.every((n) => n.origin === "tender")).toBe(true)
  })

  it("标题完整保留，不会截成残缺字", () => {
    const tree = parseCatalogTree("13.3.2 运维服务方案与应急响应\n")
    expect(tree[0].title).toBe("运维服务方案与应急响应")
    expect(inferOutlinePart(tree[0].title)).toBe("tech")
  })
})

describe("商务骨架：只有标题与【待填】", () => {
  it("按目录抽出商务章并挂骨架小节，不编造金额或联系方式", () => {
    const nodes = buildBizOutlineFromCatalog(CATALOG, bizSkeletonSectionTitles)
    expect(nodes.length).toBeGreaterThan(0)
    expect(nodes.every((n) => n.part === "biz")).toBe(true)
    expect(nodes.some((n) => n.title === "技术文件" || n.children.some((c) => c.title.includes("总体设计")))).toBe(false)
    const letter = findTitle(nodes, "投标函")
    expect(letter).toBeTruthy()
    expect((letter?.children ?? []).length).toBeGreaterThan(0)
    expect(letter?.children.every((c) => c.description === "【待填】")).toBe(true)
    const text = buildBizSkeleton("投标函").content
    expect(skeletonLooksPlaceholder(text)).toBe(true)
    expect(text).toContain("【待填】")
    expect(text).not.toMatch(/[¥￥]\s*\d/)
  })

  it("已有子节时不覆盖原标题，只补【待填】描述", () => {
    const existing: OutlineNode[] = [
      {
        id: "b1",
        title: "投标函",
        part: "biz",
        children: [{ id: "b1-1", title: "已有小节", children: [] }],
      },
    ]
    const next = attachBizSkeletonHeadings(existing, bizSkeletonSectionTitles)
    expect(next[0].children).toHaveLength(1)
    expect(next[0].children[0].title).toBe("已有小节")
    expect(next[0].children[0].description).toBe("【待填】")
  })
})

describe("导入底稿落成大纲", () => {
  it("商务章保留原文框架，技术章只留标题", () => {
    const nodes = draftsToOutline([
      { title: "投标函", level: 1, content: "致招标人\n【待填：单位全称】" },
      { title: "总体设计方案", level: 1, content: "这里是不应写入技术章的底稿正文" },
      { title: "架构说明", level: 2, content: "小节正文也不进技术大纲" },
    ])
    expect(nodes).toHaveLength(2)
    expect(nodes[0].part).toBe("biz")
    expect(nodes[0].description).toContain("致招标人")
    expect(nodes[1].part).toBe("tech")
    expect(nodes[1].description).toBeUndefined()
    expect(nodes[1].children[0].title).toBe("架构说明")
    expect(nodes[1].children[0].description).toBeUndefined()
  })

  it("clipFramework 只截断不改写", () => {
    expect(clipFramework("  框架原文  ")).toBe("框架原文")
    expect(clipFramework("abcdefghij", 4)).toBe("abcd\n…")
    expect(clipFramework("   ")).toBeUndefined()
  })
})

describe("按范围合并与覆盖确认", () => {
  const biz: OutlineNode = { id: "b", title: "投标函", part: "biz", children: [] }
  const tech: OutlineNode = { id: "t", title: "总体设计方案", part: "tech", children: [] }
  const incomingBiz: OutlineNode = { id: "b2", title: "授权书", part: "biz", children: [] }
  const incomingTech: OutlineNode = { id: "t2", title: "实施方案", part: "tech", children: [] }

  it("keep 只补缺失、不覆盖已有章", () => {
    const next = mergeOutlineByScope([biz, tech], [{ ...biz, title: "投标函" }, incomingBiz], "biz", "keep")
    expect(next.map((n) => n.title)).toEqual(["投标函", "总体设计方案", "授权书"])
    expect(next[0].id).toBe("b")
  })

  it("replace 只替换范围内的章，另一侧保留", () => {
    const next = mergeOutlineByScope([biz, tech], [incomingBiz, incomingTech], "biz", "replace")
    expect(next.map((n) => `${n.part}:${n.title}`)).toEqual(["biz:授权书", "tech:总体设计方案"])
  })

  it("both + replace 用新树整体替换；空树不需要确认", () => {
    const next = mergeOutlineByScope([biz, tech], [incomingBiz, incomingTech], "both", "replace")
    expect(next).toEqual([incomingBiz, incomingTech])
    expect(outlineNeedsConfirm([], "both")).toBe(false)
    expect(outlineNeedsConfirm([tech], "biz")).toBe(false)
    expect(outlineNeedsConfirm([tech], "tech")).toBe(true)
  })

  it("已有正文字段可被检测，但合并函数本身不改章节正文", () => {
    expect(hasChapterBody([{ content: "" }, { content: "  " }])).toBe(false)
    expect(hasChapterBody([{ content: "已写正文" }])).toBe(true)
  })
})

describe("树统计", () => {
  it("章数按顶层，节数含全部子级", () => {
    const { chapters, sections } = countOutlineTree([
      { id: "1", title: "A", children: [{ id: "1.1", title: "A1", children: [{ id: "1.1.1", title: "A11", children: [] }] }] },
      { id: "2", title: "B", children: [] },
    ])
    expect(chapters).toBe(2)
    expect(sections).toBe(2)
  })
})

function findTitle(nodes: OutlineNode[], title: string): OutlineNode | undefined {
  for (const n of nodes) {
    if (n.title === title) return n
    const hit = findTitle(n.children ?? [], title)
    if (hit) return hit
  }
  return undefined
}
