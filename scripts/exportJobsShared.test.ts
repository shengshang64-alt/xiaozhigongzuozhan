// Z04 导出执行器回归测试：镜像一致性 + 门禁合同结构锁 + 渲染器容器校验
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const HOOK_PATH = join(__dirname, "..", "pocketbase", "pb_hooks", "export_jobs.pb.js")
const WORKER_INDEX = join(__dirname, "..", "services", "export-worker", "src", "index.mjs")
const WORKER_STORAGE = join(__dirname, "..", "services", "export-worker", "src", "storage.mjs")

function countMarks(src: string, mark: string): number {
  return (src.match(new RegExp(`===${mark}-BEGIN===`, "g")) || []).length
}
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

const src = readFileSync(HOOK_PATH, "utf8")

describe("export_jobs.pb.js：镜像一致性", () => {
  it("AUTHZ-SHARED × 2（submit/status）", () => {
    expect(countMarks(src, "AUTHZ-SHARED")).toBe(2)
    loadRegions(src, "AUTHZ-SHARED", 2)
  })
  it("REVIEW-SHARED × 2（submit/seed）", () => {
    expect(countMarks(src, "REVIEW-SHARED")).toBe(2)
    loadRegions(src, "REVIEW-SHARED", 2)
  })
  it("EXPORT-SHARED × 7（submit/status + 5 worker 路由）", () => {
    expect(countMarks(src, "EXPORT-SHARED")).toBe(7)
    loadRegions(src, "EXPORT-SHARED", 7)
  })
})

describe("Z04 提交门禁合同（结构锁）", () => {
  it("正式导出必须 approved 复核：无复核 403 REVIEW_REQUIRED", () => {
    expect(src).toContain('"REVIEW_REQUIRED"')
    expect(src).toContain("status = 'approved'")
  })
  it("导出前第三次哈希重算：不符 409 REVIEW_STALE 并置 superseded", () => {
    expect(src).toContain('"REVIEW_STALE"')
    expect(src).toContain("__revContentHash($app, rec)")
  })
  it("幂等：(requester, idempotency_key) 唯一索引 + 重复提交返回原任务", () => {
    expect(src).toContain("idx_export_jobs_idem")
    expect(src).toContain("requester = {:uid} && idempotency_key = {:k}")
  })
  it("ready 是提交点：complete 先验文件存在（存在性+大小校验），文件先于状态", () => {
    expect(src).toContain('"output_missing"')
    expect(src).toContain("already_ready")
  })
  it("worker 通道：X-Worker-Token 三变体读取（x_worker_token 优先，PB JSVM headers 键形式）", () => {
    expect(src).toContain('hh["x_worker_token"]')
  })
  it("claim 响应携带 payload_path（worker 依赖；2026-11-16 实测缺字段导致 payload_missing）", () => {
    expect(src).toContain('payload_path: String(rec.get("payload_path") || "")')
  })
  it("lease：claim 置 lease_owner/lease_expires_at；过期 running 可重领（崩溃恢复窗口）", () => {
    expect(src).toContain("lease_expires_at < {:now}")
    expect(src).toContain("lease_expires_at\", leaseEnd")
  })
  it("fail 语义：retryable 且 attempt<3 回 queued，否则 failed", () => {
    expect(src).toContain('attempt < 3')
  })
  it("seed 任务显式标记 test_ 前缀（演练产物不冒充正式件）", () => {
    expect(src).toContain('"test_" + kind')
  })
  it("worker 路由自带 fail-closed：token 缺失/不匹配一律 403", () => {
    expect((src.match(/worker_unauthorized/g) || []).length).toBeGreaterThanOrEqual(5)
  })
})

describe("Worker（Node 侧）合同", () => {
  const idx = readFileSync(WORKER_INDEX, "utf8")
  const sto = readFileSync(WORKER_STORAGE, "utf8")
  it("渲染走 tmp → rename outputs（ready 提交点前文件先就位）", () => {
    expect(idx).toContain("TMP_DIR")
    expect(idx).toContain("renameSync")
  })
  it("产物容器校验：ZIP 本地头 + EOCD，异常不 complete", () => {
    expect(idx).toContain("looksLikeDocx")
  })
  it("ready 后文件缺失：下载 410，不返回 200 空文件", () => {
    expect(idx).toContain('"file_missing"')
  })
  it("下载令牌：HMAC 与 sha256 退化双口径验签（与 Hook __expDownloadToken 同构）", () => {
    expect(sto).toContain("createHmac")
    expect(sto).toContain("timingSafeEqual")
  })
  it("payload 缺失 → fail 不重试（避免空转）", () => {
    expect(idx).toContain('"payload_missing", retryable: false')
  })
})
