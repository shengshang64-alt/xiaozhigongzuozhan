// Z01 统一鉴权共享区回归测试（镜像模式，先例：scripts/intelShared.test.ts）
//
// 被测对象：pocketbase/pb_hooks/team_auth.pb.js 的 ===AUTHZ-SHARED-BEGIN===…END=== 区。
// PocketBase v0.40 把回调重定位到生成的 pb.js 执行，文件顶层作用域对回调不可见，
// 所以共享纯函数以镜像区存在（同 intel_center 先例）；本测试既锁行为、也锁镜像一致性。
//
// 反例来源 = Z01 验收要求：无 token、假 token、inactive、未知角色、存储异常全部拒绝；
// editor 旧值永久兼容为 writer；能力矩阵与设计方案第二章角色表逐格对应。
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const HOOK_PATH = join(__dirname, "..", "pocketbase", "pb_hooks", "team_auth.pb.js")

// 共享区必须出现在这些站点（middleware + bootstrap + me + members POST/PATCH）。
// 数量变化（新增/删除镜像站点）时必须同步更新此处——多一份少一份都意味着有站点
// 没接统一鉴权或残留旧内联逻辑。
const EXPECTED_MIRRORS = 5

type Shared = {
  AUTHZ_ROLES: string[]
  AUTHZ_LEGACY_ALIAS: Record<string, string>
  __authzNormalizeRole: (raw: unknown) => string
  __authzResolveMember: ($app: unknown, token: string) => { ok: boolean; reason_code?: string; role?: string; userId?: string; memberId?: string }
  __authzCanWrite: (role: string) => boolean
  __authzCanReview: (role: string) => boolean
  __authzCanConfigure: (role: string) => boolean
  __authzCanRead: (role: string) => boolean
}

function loadShared(): Shared {
  const src = readFileSync(HOOK_PATH, "utf8")
  const MARK_BEGIN = "===AUTHZ-SHARED-BEGIN==="
  const MARK_END = "===AUTHZ-SHARED-END==="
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
    expect(sections[i], `第 ${i + 1} 份镜像与第 1 份不一致——鉴权逻辑漂移是安全缺陷，请同步全部站点`).toBe(sections[0])
  }
  // 与 intelShared 同一约束：用 Function 构造受控作用域，不引入文件级依赖
  const body = [
    "var shared = {};",
    sections[0],
    "shared.AUTHZ_ROLES = AUTHZ_ROLES;",
    "shared.AUTHZ_LEGACY_ALIAS = AUTHZ_LEGACY_ALIAS;",
    "shared.__authzNormalizeRole = __authzNormalizeRole;",
    "shared.__authzResolveMember = __authzResolveMember;",
    "shared.__authzCanWrite = __authzCanWrite;",
    "shared.__authzCanReview = __authzCanReview;",
    "shared.__authzCanConfigure = __authzCanConfigure;",
    "shared.__authzCanRead = __authzCanRead;",
    "return shared;",
  ].join("\n")
  return new Function(body)() as Shared
}

// ---- mock $app ----
// team_members 行字段对齐 PocketBase：id=记录 id，user_id=指向 users 的外键（Hook 按 user_id 过滤）
type MemberRow = { id: string; user_id: string; role: string; active: boolean }
function makeApp(opts: {
  tokenUser?: string
  members?: MemberRow[]
  failTokenLookup?: boolean
  failUsersLookup?: boolean
  failMembersQuery?: boolean
}) {
  return {
    findAuthRecordByToken(token: string) {
      if (opts.failTokenLookup) throw new Error("token store unavailable")
      if (opts.tokenUser && token === "tok-" + opts.tokenUser) return { id: opts.tokenUser }
      throw new Error("invalid or expired token")
    },
    findRecordById(collection: string, id: string) {
      if (opts.failUsersLookup) throw new Error("users store unavailable")
      if (collection === "users" && id === opts.tokenUser) return { id }
      throw new Error("not found")
    },
    findRecordsByFilter(collection: string, _filter: string, _sort: string, _limit: number, _offset: number, params: Record<string, string>) {
      if (opts.failMembersQuery) throw new Error("members store unavailable")
      if (collection !== "team_members") return []
      return (opts.members || [])
        .filter((m) => m.user_id === params.uid)
        .map((m) => ({
          id: m.id,
          // 模拟 PocketBase Record 的 .get() 语义（Hook 用 get 取字段）
          get: (field: string) => (field === "role" ? m.role : field === "active" ? m.active : field === "name" ? "测试" : ""),
        }))
    },
  }
}

const shared = loadShared()

describe("AUTHZ 共享区：角色归一化", () => {
  it("四个标准角色全部通过且小写化去空白", () => {
    expect(shared.__authzNormalizeRole("admin")).toBe("admin")
    expect(shared.__authzNormalizeRole("writer")).toBe("writer")
    expect(shared.__authzNormalizeRole("reviewer")).toBe("reviewer")
    expect(shared.__authzNormalizeRole("viewer")).toBe("viewer")
    expect(shared.__authzNormalizeRole(" Writer ")).toBe("writer")
  })
  it("旧值 editor 永久兼容为 writer（反例：迁移后旧档案不得变成未知角色）", () => {
    expect(shared.__authzNormalizeRole("editor")).toBe("writer")
    expect(shared.__authzNormalizeRole("EDITOR")).toBe("writer")
  })
  it("未知角色返回空串（反例：拼错的角色名不得静默降级为可写角色）", () => {
    expect(shared.__authzNormalizeRole("superadmin")).toBe("")
    expect(shared.__authzNormalizeRole("")).toBe("")
    expect(shared.__authzNormalizeRole(null)).toBe("")
    expect(shared.__authzNormalizeRole(undefined)).toBe("")
  })
})

describe("AUTHZ 共享区：成员解析（失败关闭）", () => {
  it("有效成员正常解析出角色与 id", () => {
    const app = makeApp({ tokenUser: "u1", members: [{ id: "m1", user_id: "u1", role: "writer", active: true }] })
    const r = shared.__authzResolveMember(app, "tok-u1")
    expect(r.ok).toBe(true)
    expect(r.role).toBe("writer")
    expect(r.userId).toBe("u1")
  })
  it("无 token → no_token 拒绝（反例：匿名写必须被拦）", () => {
    const r = shared.__authzResolveMember(makeApp({}), "")
    expect(r.ok).toBe(false)
    expect(r.reason_code).toBe("no_token")
  })
  it("假/过期 token → invalid_token 拒绝", () => {
    const app = makeApp({ tokenUser: "u1" })
    const r = shared.__authzResolveMember(app, "tok-forged")
    expect(r.ok).toBe(false)
    expect(r.reason_code).toBe("invalid_token")
  })
  it("users 校验异常 → invalid_token 拒绝", () => {
    const app = makeApp({ tokenUser: "u1", failUsersLookup: true })
    const r = shared.__authzResolveMember(app, "tok-u1")
    expect(r.ok).toBe(false)
    expect(r.reason_code).toBe("invalid_token")
  })
  it("无成员档案 → not_member 拒绝", () => {
    const app = makeApp({ tokenUser: "u1", members: [] })
    const r = shared.__authzResolveMember(app, "tok-u1")
    expect(r.ok).toBe(false)
    expect(r.reason_code).toBe("not_member")
  })
  it("成员停用 → inactive 拒绝（反例：停用账号不得继续写）", () => {
    const app = makeApp({ tokenUser: "u1", members: [{ id: "m1", user_id: "u1", role: "admin", active: false }] })
    const r = shared.__authzResolveMember(app, "tok-u1")
    expect(r.ok).toBe(false)
    expect(r.reason_code).toBe("inactive")
  })
  it("未知角色档案 → unknown_role 拒绝", () => {
    const app = makeApp({ tokenUser: "u1", members: [{ id: "m1", user_id: "u1", role: "superadmin", active: true }] })
    const r = shared.__authzResolveMember(app, "tok-u1")
    expect(r.ok).toBe(false)
    expect(r.reason_code).toBe("unknown_role")
  })
  it("成员存储异常 → authz_error 拒绝（反例：空 catch 放行的旧缺陷不得复发）", () => {
    const app = makeApp({ tokenUser: "u1", failMembersQuery: true })
    const r = shared.__authzResolveMember(app, "tok-u1")
    expect(r.ok).toBe(false)
    expect(r.reason_code).toBe("authz_error")
  })
  it("token 服务异常 → invalid_token 拒绝", () => {
    const app = makeApp({ failTokenLookup: true })
    const r = shared.__authzResolveMember(app, "tok-u1")
    expect(r.ok).toBe(false)
    expect(r.reason_code).toBe("invalid_token")
  })
})

describe("AUTHZ 共享区：能力矩阵（对照设计方案第二章角色表）", () => {
  it("写能力：admin/writer 是，reviewer/viewer 否", () => {
    expect(shared.__authzCanWrite("admin")).toBe(true)
    expect(shared.__authzCanWrite("writer")).toBe(true)
    expect(shared.__authzCanWrite("reviewer")).toBe(false)
    expect(shared.__authzCanWrite("viewer")).toBe(false)
    expect(shared.__authzCanWrite("")).toBe(false)
  })
  it("复核能力：admin/reviewer 是，writer/viewer 否", () => {
    expect(shared.__authzCanReview("admin")).toBe(true)
    expect(shared.__authzCanReview("reviewer")).toBe(true)
    expect(shared.__authzCanReview("writer")).toBe(false)
    expect(shared.__authzCanReview("viewer")).toBe(false)
  })
  it("配置能力：仅 admin", () => {
    expect(shared.__authzCanConfigure("admin")).toBe(true)
    expect(shared.__authzCanConfigure("writer")).toBe(false)
    expect(shared.__authzCanConfigure("reviewer")).toBe(false)
    expect(shared.__authzCanConfigure("viewer")).toBe(false)
  })
  it("读能力：四角色全可", () => {
    for (const r of shared.AUTHZ_ROLES) expect(shared.__authzCanRead(r)).toBe(true)
    expect(shared.__authzCanRead("")).toBe(false)
  })
})
