// Z03 前端哈希实现与服务端 REVIEW-SHARED 区、golden fixtures 三方一致性测试
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { canonicalizeReviewJson, reviewContentHash } from "@/lib/canonicalHash"

type GoldenCase = { name: string; input: unknown; canonical: string; content_hash: string }
type Golden = { algorithm: string; canonical_rules: string[]; cases: GoldenCase[] }

const FIXTURE_PATH = join(__dirname, "..", "..", "scripts", "fixtures", "review-golden.json")
const golden = JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as Golden

describe("canonicalHash：与 golden fixtures 一致（三方合同）", () => {
  it("规范化序列化逐字节一致", () => {
    for (const c of golden.cases) {
      expect(canonicalizeReviewJson(c.input), `case ${c.name}`).toBe(c.canonical)
    }
  })
  it("内容哈希逐字节一致", async () => {
    for (const c of golden.cases) {
      expect(await reviewContentHash(c.input), `case ${c.name}`).toBe(c.content_hash)
    }
  })
  it("键排序归一化：键序不同哈希相同", async () => {
    const a = await reviewContentHash({ a: 1, b: "x" })
    const b = await reviewContentHash({ b: "x", a: 1 })
    expect(a).toBe(b)
  })
  it("CRLF/CR 归一化为 LF：换行形态不同哈希相同", async () => {
    const a = await reviewContentHash({ t: "l1\r\nl2\rl3\nl4" })
    const b = await reviewContentHash({ t: "l1\nl2\nl3\nl4" })
    expect(a).toBe(b)
  })
  it("数组业务顺序保留：顺序不同哈希不同（合同要求，反例锁）", async () => {
    const a = await reviewContentHash({ arr: [1, 2, 3] })
    const b = await reviewContentHash({ arr: [3, 2, 1] })
    expect(a).not.toBe(b)
  })
  it("undefined 与 null 同为 null（与服务端 JSVM 语义一致）", async () => {
    expect(await reviewContentHash({ a: undefined })).toBe(await reviewContentHash({ a: null }))
  })
})
