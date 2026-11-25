// Z03 服务端复核共享区回归测试（镜像模式；先例 scripts/teamAuthShared.test.ts）
//
// 被测对象：pocketbase/pb_hooks/deliverable_reviews.pb.js
//   - ===AUTHZ-SHARED-…=== 区 × 3（submit / decide / list）
//   - ===REVIEW-SHARED-…=== 区 × 3（submit / decide / list）
// 镜像一致性 + 规范化哈希与 golden fixtures 三方一致（服务端 JSVM / 前端 TS / fixture 生成器）。
// 结构反例锁：作者回避、410 REVIEW_STALE、驳回必填意见、pending 幂等、重复审批不追加事件。
import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const HOOK_PATH = join(__dirname, "..", "pocketbase", "pb_hooks", "deliverable_reviews.pb.js")
const FIXTURE_PATH = join(__dirname, "..", "scripts", "fixtures", "review-golden.json")

type GoldenCase = { name: string; input: unknown; canonical: string; content_hash: string }
type Golden = { algorithm: string; canonical_rules: string[]; cases: GoldenCase[] }

function loadRegions(src: string, mark: string, expected: number): string[] {
  const MARK_BEGIN = `===${mark}-BEGIN===`
  const MARK_END = `===${mark}-END===`
  const sections: string[] = []
  let cursor = 0
  for (;;) {
    const b = src.indexOf(MARK_BEGIN, cursor)
    if (b < 0) break
    const e = src.indexOf(MARK_END, b)
    expect(e, `${mark} BEGIN 有而 END 缺`).toBeGreaterThan(b)
    sections.push(src.slice(src.indexOf("\n", b) + 1, src.lastIndexOf("\n", e)))
    cursor = e + MARK_END.length
  }
  expect(sections.length, `${mark} 镜像应恰好 ${expected} 份`).toBe(expected)
  for (let i = 1; i < sections.length; i++) {
    expect(sections[i], `${mark} 第 ${i + 1} 份镜像与第 1 份不一致——请同步全部站点`).toBe(sections[0])
  }
  return sections
}

function evalRegion(section: string, exposes: string[]): Record<string, unknown> {
  const body = ["var shared = {};", section, ...exposes.map((n) => `shared.${n} = ${n};`), "return shared;"].join("\n")
  return new Function(body)() as Record<string, unknown>
}

const src = readFileSync(HOOK_PATH, "utf8")
const authzSections = loadRegions(src, "AUTHZ-SHARED", 3)
const reviewSections = loadRegions(src, "REVIEW-SHARED", 3)
const review = evalRegion(reviewSections[0], ["__revCanonicalize", "REVIEW_STATUSES"]) as {
  __revCanonicalize: (v: unknown) => string
  REVIEW_STATUSES: string[]
}

// node:crypto 与 PB $security.sha256 都是对 UTF-8 字节做 SHA-256 → hex，可互为真值
const nodeSha = (s: string): string => createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex")

const golden = JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as Golden

describe("REVIEW-SHARED：规范化与 golden fixtures 一致", () => {
  it("规范化序列化逐字节一致（9 个 golden 用例）", () => {
    for (const c of golden.cases) {
      expect(review.__revCanonicalize(c.input), `case ${c.name}`).toBe(c.canonical)
    }
  })
  it("canonicalize 输出经 SHA-256 与 fixture content_hash 一致", () => {
    for (const c of golden.cases) {
      expect(nodeSha(review.__revCanonicalize(c.input)), `case ${c.name}`).toBe(c.content_hash)
    }
  })
  it("键排序/换行归一化生效；数组保序（反例锁）", () => {
    expect(review.__revCanonicalize({ b: 1, a: 2 })).toBe(review.__revCanonicalize({ a: 2, b: 1 }))
    expect(review.__revCanonicalize({ t: "a\r\nb" })).toBe(review.__revCanonicalize({ t: "a\nb" }))
    expect(review.__revCanonicalize({ arr: [1, 2] })).not.toBe(review.__revCanonicalize({ arr: [2, 1] }))
  })
  it("非有限数字归一为 null（JSON 合法性）", () => {
    expect(review.__revCanonicalize({ x: NaN })).toBe('{"x":null}')
  })
})

describe("REVIEW-SHARED：状态机常量与 API 合同结构锁", () => {
  it("状态值域 = pending/approved/rejected/superseded", () => {
    expect(review.REVIEW_STATUSES).toEqual(["pending", "approved", "rejected", "superseded"])
  })
  it("作者回避：approve/reject 对 submitted_by 自审返回 403（结构反例锁）", () => {
    expect(src).toContain('"author_self_review"')
    expect(src).toContain('String(revRec.get("submitted_by")) === res.userId')
  })
  it("expected_content_hash 不符 → 410 REVIEW_STALE；审批时重算项目哈希（三重判据）", () => {
    expect(src).toContain('"REVIEW_STALE"')
    expect(src).toContain('__revContentHash($app, projRec)')
  })
  it("驳回必须意见（400 comment_required）；重复审批按当前事件返回不追加", () => {
    expect(src).toContain('"comment_required"')
    expect(src).toContain("already_final: true")
  })
  it("同哈希 pending 幂等复用；新哈希提交作废旧 pending", () => {
    expect(src).toContain("already_pending: true")
    expect(src).toContain('event: "invalidate"')
  })
  it("内容哈希输入清单排除派生分析/工作流/结果字段", () => {
    expect(src).not.toContain("parse_report: js")
    expect(src).not.toContain("stage_gates: js")
    expect(src).not.toContain("manual_review: js")
    expect(src).not.toContain("bid_result: js")
  })
  it("review_events 只追加：两个集合规则全 null（仅 Hook 可写）", () => {
    const colDef = src.match(/name: "deliverable_reviews"[\s\S]{0,2400}?\}\)/)
    expect(colDef, "deliverable_reviews 定义应存在").toBeTruthy()
    expect(colDef![0]).toContain("listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null")
  })
})

describe("AUTHZ-SHARED：复核端点能力口径", () => {
  const authz = evalRegion(authzSections[0], ["__authzCanReview", "__authzCanWrite"]) as {
    __authzCanReview: (r: string) => boolean
    __authzCanWrite: (r: string) => boolean
  }
  it("审批能力 = reviewer/admin；提交能力 = writer/admin（reviewer 不可提交）", () => {
    expect(authz.__authzCanReview("reviewer")).toBe(true)
    expect(authz.__authzCanReview("admin")).toBe(true)
    expect(authz.__authzCanReview("writer")).toBe(false)
    expect(authz.__authzCanWrite("reviewer")).toBe(false)
  })
})

describe("通用写中间件与复核端点的边界（Z03 开口子）", () => {
  it("team_auth 中间件排除 /api/reviews（复核端点自行鉴权）", () => {
    const ta = readFileSync(join(__dirname, "..", "pocketbase", "pb_hooks", "team_auth.pb.js"), "utf8")
    expect(ta).toContain('path.indexOf("/api/reviews") !== 0')
  })
  it("bid_projects PATCH 接入内容变化失效传播（superseded + invalidate 事件）", () => {
    const bp = readFileSync(join(__dirname, "..", "pocketbase", "pb_hooks", "bid_projects.pb.js"), "utf8")
    expect(bp).toContain("reviews invalidated")
    expect(bp).toContain('set("event", "invalidate")')
    expect(bp).toContain("NON_CONTENT_FIELDS")
  })
})
