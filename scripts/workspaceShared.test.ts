// Z02 工作区共享区回归测试（镜像模式，先例：scripts/teamAuthShared.test.ts）
//
// 被测对象：pocketbase/pb_hooks/workspace_auth.pb.js 的 ===WS-SHARED-BEGIN===…END=== 区。
// 本文件共 2 份镜像（bootstrap + 守卫中间件），测试锁行为 + 锁镜像一致性。
//
// 反例来源 = Z02 验收：跨工作区直接 ID 访问拒绝；legacy 空工作区记录按默认工作区处理；
// 查询异常按安全值处理（默认工作区空串 → 守卫跳过兼容迁移未跑；成员查询异常 → 空数组按不匹配拒绝）。
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const HOOK_PATH = join(__dirname, "..", "pocketbase", "pb_hooks", "workspace_auth.pb.js")
const EXPECTED_MIRRORS = 2

type Shared = {
  __wsDefaultId: ($app: unknown) => string
  __wsUserIds: ($app: unknown, userId: string) => string[]
  __wsNormalizeRole: (raw: unknown) => string
}

function loadShared(): Shared {
  const src = readFileSync(HOOK_PATH, "utf8")
  const MARK_BEGIN = "===WS-SHARED-BEGIN==="
  const MARK_END = "===WS-SHARED-END==="
  const sections: string[] = []
  let cursor = 0
  for (;;) {
    const b = src.indexOf(MARK_BEGIN, cursor)
    if (b < 0) break
    const e = src.indexOf(MARK_END, b)
    expect(e, "BEGIN 有而 END 缺").toBeGreaterThan(b)
    sections.push(src.slice(src.indexOf("\n", b) + 1, src.lastIndexOf("\n", e)))
    cursor = e + MARK_END.length
  }
  expect(sections.length, `共享区镜像应恰好 ${EXPECTED_MIRRORS} 份`).toBe(EXPECTED_MIRRORS)
  for (let i = 1; i < sections.length; i++) {
    expect(sections[i], `第 ${i + 1} 份镜像与第 1 份不一致——工作区判定漂移是隔离缺陷，请同步全部站点`).toBe(sections[0])
  }
  const body = [
    "var shared = {};",
    sections[0],
    "shared.__wsDefaultId = __wsDefaultId;",
    "shared.__wsUserIds = __wsUserIds;",
    "shared.__wsNormalizeRole = __wsNormalizeRole;",
    "return shared;",
  ].join("\n")
  return new Function(body)() as Shared
}

const shared = loadShared()

describe("WS 共享区：默认工作区解析", () => {
  it("存在 is_default 记录时返回其 id", () => {
    const app = {
      // 只声明前两个形参：sort/limit/offset 由调用方多传，JS 自动忽略（并避开 no-unused-vars after-used）
      findRecordsByFilter(coll: string, filter: string) {
        if (coll === "workspaces" && String(filter).includes("is_default")) return [{ id: "ws-1", get: (f: string) => (f === "workspace_id" ? "" : true) }]
        return []
      },
    }
    expect(shared.__wsDefaultId(app)).toBe("ws-1")
  })
  it("无默认工作区（迁移未跑/集合缺失）→ 空串（守卫跳过，兼容态）", () => {
    const app = { findRecordsByFilter() { throw new Error("missing collection") } }
    expect(shared.__wsDefaultId(app)).toBe("")
    const empty = { findRecordsByFilter() { return [] } }
    expect(shared.__wsDefaultId(empty)).toBe("")
  })
})

describe("WS 共享区：用户工作区列表", () => {
  it("返回 active 成员关系的全部 workspace_id", () => {
    const app = {
      findRecordsByFilter(_c: string, _f: string, _s: string, _l: number, _o: number, params: { uid: string }) {
        if (params.uid !== "u1") return []
        return [
          { id: "wm1", get: (f: string) => (f === "workspace_id" ? "ws-1" : "") },
          { id: "wm2", get: (f: string) => (f === "workspace_id" ? "ws-2" : "") },
        ]
      },
    }
    expect(shared.__wsUserIds(app, "u1")).toEqual(["ws-1", "ws-2"])
  })
  it("成员查询异常 → 空数组（调用方按不匹配拒绝，失败关闭）", () => {
    const app = { findRecordsByFilter() { throw new Error("members store unavailable") } }
    expect(shared.__wsUserIds(app, "u1")).toEqual([])
  })
  it("无成员关系 → 空数组", () => {
    const app = { findRecordsByFilter() { return [] } }
    expect(shared.__wsUserIds(app, "u1")).toEqual([])
  })
})

describe("WS 共享区：角色归一化（与 team_auth 同口径）", () => {
  it("editor→writer；四标准角色通过；未知→空串", () => {
    expect(shared.__wsNormalizeRole("editor")).toBe("writer")
    expect(shared.__wsNormalizeRole("admin")).toBe("admin")
    expect(shared.__wsNormalizeRole("reviewer")).toBe("reviewer")
    expect(shared.__wsNormalizeRole("viewer")).toBe("viewer")
    expect(shared.__wsNormalizeRole("hacker")).toBe("")
  })
})

describe("Z02 守卫合同（设计反例的静态结构锁）", () => {
  const src = () => readFileSync(HOOK_PATH, "utf8")
  it("中间件对 /api/bid_projects 生效且无团队身份时放行（旧 reader 兼容）", () => {
    const s = src()
    expect(s).toContain('path.indexOf("/api/bid_projects") !== 0')
    expect(s).toContain("if (!uid) return e.next()")
  })
  it("跨工作区拒绝与校验异常拒绝（失败关闭）都在守卫中", () => {
    const s = src()
    expect(s).toContain('"cross_workspace"')
    expect(s).toContain('"workspace_error"')
  })
  it("bid_projects PATCH 有 expected_revision 乐观锁合同且 409 带最新 revision", () => {
    const bp = readFileSync(join(__dirname, "..", "pocketbase", "pb_hooks", "bid_projects.pb.js"), "utf8")
    expect(bp).toContain('"expected_revision" in body')
    expect(bp).toContain('"revision_conflict"')
    expect(bp).toContain("latest_revision")
  })
  it("revision 不在 PATCH 白名单（客户端不可伪造），由服务端单调递增", () => {
    const bp = readFileSync(join(__dirname, "..", "pocketbase", "pb_hooks", "bid_projects.pb.js"), "utf8")
    const wl = bp.match(/KNOWN_FIELDS = \[([^\]]*)\]/)
    expect(wl, "PATCH 白名单应存在").toBeTruthy()
    expect(wl![1]).not.toContain('"revision"')
    expect(bp).toContain('__currentRevision + 1')
  })
})
