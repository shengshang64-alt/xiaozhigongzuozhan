import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const src = readFileSync(fileURLToPath(new URL("./BidProjectList.tsx", import.meta.url)), "utf-8")

describe("标书列表归档/删除入口", () => {
  it("卡片上的归档/删除不再主要靠 hover 才出现", () => {
    expect(src).not.toMatch(/opacity-0 transition-opacity group-hover:opacity-100/)
    expect(src).toContain('title="归档项目"')
    expect(src).toContain('title="删除（移入回收站）"')
    expect(src).toContain('title="彻底删除（不可恢复）"')
  })

  it("彻底删除仍走二次确认，不直接在卡片上真删", () => {
    expect(src).toContain("pendingDelete")
    expect(src).toContain("彻底删除投标项目")
    expect(src).toContain("此操作不可恢复")
  })
})
