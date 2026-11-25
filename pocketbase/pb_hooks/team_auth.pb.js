/// <reference path="../pb_data/types.d.ts" />
// 团队登录与权限（R-201 阶段A → Z01 统一鉴权）
// - 账号本体复用 PocketBase 原生 users auth collection（登录走 /api/collections/users/auth-with-password，
//   密码哈希/token 签发/续期全部由 PB 原生实现，服务端不落明文）。
// - 本文件负责：team_members 档案集合（name/role）、首个管理员自助初始化、成员管理、token 校验、
//   业务 API 的统一鉴权中间件（Z01：失败关闭）。
// - Z01 角色值域：admin | writer | reviewer | viewer。旧值 editor 永久兼容为 writer
//   （归一化接受输入别名；bootstrap 一次性迁移存量档案）。
// - 数据身份仍为共享池（X-Rh-User-Id=local-user），按 userId 的数据隔离在 Z02 实施（workspace）。
//   本文件只管「谁能做什么」，不管「数据属于谁」。
//
// Z01 鉴权合同（失败关闭）：
//   · 业务写（非 /api/team、非 PB 原生、非健康检查的 POST/PATCH/PUT/DELETE）一律要求
//     「有效 users token + team_members 档案 + active + 已知角色 + 写能力（admin/writer）」。
//     任何解析异常（token 服务异常、成员查询异常等）一律拒绝，绝不放行（旧版空 catch 放行已废除）。
//   · 无 token 的匿名业务写一律 401。外部导入脚本/内部工具不得再匿名写，
//     统一改为使用管理员创建的受控服务账号登录后携带 Bearer token（显式服务身份）。
//   · /api/team/* 的成员管理接口仍仅 admin；最后一个可用管理员保护保留（R47/F19）。
//   · 审计：每次拒绝写 $app.logger() 一条 warn（reason_code），配合 PB 自带请求日志（含 request id）可回查。
//
// 路由（全部注册在 /api/team/*，走 __pb 代理）：
//   GET  /api/team/status   -> { needsSetup, userCount }
//   POST /api/team/setup    -> 仅当 users 为空时可用：{ email, password, name } 创建 admin
//   GET  /api/team/me       -> 校验 Bearer，返回 { id, email, name, role, active, capabilities }
//   GET  /api/team/members  -> admin：成员列表
//   POST /api/team/members  -> admin：新增成员 { email, password, name, role }
//   PATCH /api/team/members/{id} -> admin：改姓名/角色/启停 { name?, role?, active? }
//
// !! PocketBase JSVM 约束：每个 handler 在独立 VM 实例中重新执行，文件顶层定义的函数/globalThis
// 挂载对 handler 内部均不可见（与 product_library 把 ensureCollLocal 内联进 handler 同一约束）。
// 因此共享鉴权纯函数以 ===AUTHZ-SHARED-…=== 镜像区放在每个回调内部
// （先例：intel_center 共享区），镜像份数与一致性由 scripts/teamAuthShared.test.ts 锁定——
// 改共享区必须同步全部 5 份（middleware / me / members GET/POST/PATCH）。

// team_members 集合在 bootstrap 建好，handler 内直接查找
onBootstrap(function (e) {
  e.next()
  try {
    var __tmExisting = null
    try { __tmExisting = $app.findCollectionByNameOrId("team_members") } catch (_) { __tmExisting = null }
    if (!__tmExisting) {
      var col = new Collection({
        type: "base",
        name: "team_members",
        listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
        fields: [
          { name: "user_id", type: "text", required: true },
          { name: "name", type: "text", required: true },
          { name: "role", type: "text", required: true }, // admin | writer | reviewer | viewer（旧 editor 迁移为 writer）
          { name: "active", type: "bool" },
          { name: "created", type: "autodate", onCreate: true },
          { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
        ],
      })
      $app.save(col)
      try { $app.logger().info("team_members collection created") } catch (_) {}
    }
  } catch (err) {
    try { $app.logger().error("team_auth bootstrap: " + String(err && err.message || err)) } catch (_) {}
  }
  // Z01 一次性迁移：存量 editor 档案 → writer（幂等：只挑旧值；每次 bootstrap 清一批，直到清空）。
  // 注意：必须放在集合存在性判断之外——生产环境集合已存在，早退会跳过迁移（2026-11-16 激活验收实测踩中）。
  try {
    var legacyEditors = $app.findRecordsByFilter("team_members", "role = 'editor'", "-created", 500, 0)
    var migrated = 0
    for (var li = 0; li < legacyEditors.length; li++) {
      legacyEditors[li].set("role", "writer")
      $app.save(legacyEditors[li])
      migrated++
    }
    if (migrated > 0) {
      try { $app.logger().info("team_auth: editor→writer migrated " + migrated) } catch (_) {}
    }
  } catch (merr) {
    try { $app.logger().error("team_auth editor→writer migration: " + String(merr && merr.message || merr)) } catch (_) {}
  }
})

// ---------------------------------------------------------------------------
// Z01 统一鉴权中间件（失败关闭）：业务写要求「有效成员 + 写能力」。
// 范围与旧版一致：不触碰 /api/team/*、PB 原生路由（requestInfo() 会消费 body，破坏原生表单绑定）、
// /api/health、/api/jsvm、/api/_、/api/files、/api/realtime。
// 重要（实测坑，勿删）：JSVM 中间件里 e.next() 在下游 handler 返回错误（如 400）时会 throw。
// 若该 throw 被 try/catch 吞掉再二次调用 e.next()，会导致下游执行两次、响应变成 200 空 body
// （曾把原生 auth-with-password 的失败响应打坏）。因此 e.next()/拦截响应必须放在 try 之外。
// ---------------------------------------------------------------------------
routerUse(function (e) {
  // ===AUTHZ-SHARED-BEGIN===
  // Z01 统一鉴权共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  // 角色值域：admin | writer | reviewer | viewer；旧值 editor 永久兼容为 writer。
  // 原则：失败关闭——任何异常/缺失/未知一律拒绝，绝不放行（旧版空 catch 放行已废除）。
  var AUTHZ_ROLES = ["admin", "writer", "reviewer", "viewer"]
  var AUTHZ_LEGACY_ALIAS = { editor: "writer" }
  function __authzNormalizeRole(raw) {
    var s = String(raw === undefined || raw === null ? "" : raw).trim().toLowerCase()
    if (AUTHZ_LEGACY_ALIAS[s]) return AUTHZ_LEGACY_ALIAS[s]
    return AUTHZ_ROLES.indexOf(s) !== -1 ? s : ""
  }
  function __authzResolveMember($app, token) {
    // 输入：$app 上下文 + 已去 Bearer 前缀的 token。输出：失败关闭的成员解析结果。
    try {
      if (!token) return { ok: false, reason_code: "no_token" }
      var rec = null
      try { rec = $app.findAuthRecordByToken(token) } catch (_) { rec = null }
      if (!rec) return { ok: false, reason_code: "invalid_token" }
      var uid = String(rec.id)
      try { $app.findRecordById("users", uid) } catch (_) { return { ok: false, reason_code: "invalid_token" } }
      var found = null
      try { found = $app.findRecordsByFilter("team_members", "user_id = {:uid}", "-created", 1, 0, { uid: uid }) } catch (_) { found = null }
      if (found === null) return { ok: false, reason_code: "authz_error" }
      if (found.length === 0) return { ok: false, reason_code: "not_member" }
      var m = found[0]
      var role = __authzNormalizeRole(m.get("role"))
      if (!role) return { ok: false, reason_code: "unknown_role" }
      var active = false
      try { active = Boolean(m.get("active")) } catch (_) { active = false }
      if (!active) return { ok: false, reason_code: "inactive" }
      var email = ""
      try { email = String(rec.getString("email") || "") } catch (_) { email = "" }
      var name = ""
      try { name = String(m.get("name") || "") } catch (_) { name = "" }
      return { ok: true, role: role, userId: uid, memberId: String(m.id), email: email, name: name }
    } catch (_) {
      return { ok: false, reason_code: "authz_error" }
    }
  }
  function __authzCanWrite(role) { return role === "admin" || role === "writer" }
  function __authzCanReview(role) { return role === "admin" || role === "reviewer" }
  function __authzCanConfigure(role) { return role === "admin" }
  function __authzCanRead(role) { return role === "admin" || role === "writer" || role === "reviewer" || role === "viewer" }
  // ===AUTHZ-SHARED-END===
  var decision = null // null=放行；否则 { status, body }
  try {
    var m = String(e.request.method || "").toUpperCase()
    if (m === "POST" || m === "PATCH" || m === "PUT" || m === "DELETE") {
      var path = String(e.request.url.path || "")
      // Z03：/api/reviews/* 的审批动作由复核端点自行鉴权（reviewer/admin + 作者回避 + 哈希三重判据），
      // 不适用通用「写能力」检查——否则复核员（无写权限）会被这里挡住无法审批。
      if (path.indexOf("/api/") === 0 && path.indexOf("/api/team") !== 0 &&
          path.indexOf("/api/collections") !== 0 && path.indexOf("/api/health") !== 0 &&
          path.indexOf("/api/jsvm") !== 0 && path.indexOf("/api/_") !== 0 &&
          path.indexOf("/api/files") !== 0 && path.indexOf("/api/realtime") !== 0 &&
          path.indexOf("/api/reviews") !== 0 &&
          path.indexOf("/api/exports-worker") !== 0) {
        var hh = (e.requestInfo() || {}).headers || {}
        var hv = hh["authorization"] || ""
        var token = String(Array.isArray(hv) ? (hv[0] || "") : hv).replace(/^Bearer\s+/i, "").trim()
        var res = __authzResolveMember($app, token)
        if (res.ok) {
          // Z02：把成员身份挂到请求上下文（同请求内中间件→handler 可见，先例 zx_guard 的 rhUserId），
          // 供 workspace 守卫与业务 handler 复用，避免重复解析 token。
          e.set("authzUserId", res.userId)
          e.set("authzRole", res.role)
        }
        if (!res.ok) {
          var status = (res.reason_code === "no_token" || res.reason_code === "invalid_token") ? 401 : 403
          decision = {
            status: status,
            body: { error: "authz_denied", reason_code: res.reason_code, message: "当前身份无权执行写操作（" + res.reason_code + "）" },
          }
        } else if (!__authzCanWrite(res.role)) {
          decision = {
            status: 403,
            body: { error: "authz_denied", reason_code: "role_forbidden", message: "当前角色（" + res.role + "）无业务写权限" },
          }
        }
      }
    }
  } catch (_) {
    decision = { status: 403, body: { error: "authz_denied", reason_code: "authz_error", message: "权限判定异常，已拒绝执行写操作" } }
  }
  if (decision) {
    try {
      $app.logger().warn(
        "authz_denied method=" + String(e.request.method) + " path=" + String(e.request.url.path) +
        " reason=" + String(decision.body.reason_code))
    } catch (_) { /* 审计日志失败不影响拒绝动作本身 */ }
    return e.json(decision.status, decision.body)
  }
  return e.next()
})

// GET /api/team/status
routerAdd("GET", "/api/team/status", function (e) {
  try {
    var n = -1
    try { n = $app.findRecordsByFilter("users", "", "-created", 1, 0).length } catch (_) { n = -1 }
    return e.json(200, { needsSetup: n === 0, userCount: n < 0 ? 0 : n })
  } catch (err) {
    return e.json(500, { error: "status_failed", message: String(err && err.message || err) })
  }
})

// POST /api/team/setup — 仅当 users 为空时可执行（首个管理员自助初始化）
routerAdd("POST", "/api/team/setup", function (e) {
  try {
    var n = -1
    try { n = $app.findRecordsByFilter("users", "", "-created", 1, 0).length } catch (_) { n = -1 }
    if (n !== 0) return e.json(403, { error: "already_initialized", message: "系统已完成初始化" })
    var body = e.requestInfo().body || {}
    var email = String(body.email || "").trim().toLowerCase()
    var password = String(body.password || "")
    var name = String(body.name || "").trim()
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return e.json(400, { error: "invalid_email", message: "邮箱格式不正确" })
    if (password.length < 8) return e.json(400, { error: "weak_password", message: "密码至少 8 位" })
    if (!name) return e.json(400, { error: "invalid_name", message: "请填写姓名" })
    var usersColl = $app.findCollectionByNameOrId("users")
    var rec = new Record(usersColl)
    rec.set("email", email)
    rec.setPassword(password)
    $app.save(rec)
    var mrec = new Record($app.findCollectionByNameOrId("team_members"))
    mrec.set("user_id", String(rec.id))
    mrec.set("name", name)
    mrec.set("role", "admin")
    mrec.set("active", true)
    $app.save(mrec)
    return e.json(200, { ok: true, userId: String(rec.id) })
  } catch (err) {
    return e.json(500, { error: "setup_failed", message: String(err && err.message || err) })
  }
})

// GET /api/team/me — 校验 Bearer token 返回当前登录人档案 + 能力位（前端 UX 判定用；服务端各接口仍独立鉴权）
routerAdd("GET", "/api/team/me", function (e) {
  // ===AUTHZ-SHARED-BEGIN===
  // Z01 统一鉴权共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  // 角色值域：admin | writer | reviewer | viewer；旧值 editor 永久兼容为 writer。
  // 原则：失败关闭——任何异常/缺失/未知一律拒绝，绝不放行（旧版空 catch 放行已废除）。
  var AUTHZ_ROLES = ["admin", "writer", "reviewer", "viewer"]
  var AUTHZ_LEGACY_ALIAS = { editor: "writer" }
  function __authzNormalizeRole(raw) {
    var s = String(raw === undefined || raw === null ? "" : raw).trim().toLowerCase()
    if (AUTHZ_LEGACY_ALIAS[s]) return AUTHZ_LEGACY_ALIAS[s]
    return AUTHZ_ROLES.indexOf(s) !== -1 ? s : ""
  }
  function __authzResolveMember($app, token) {
    // 输入：$app 上下文 + 已去 Bearer 前缀的 token。输出：失败关闭的成员解析结果。
    try {
      if (!token) return { ok: false, reason_code: "no_token" }
      var rec = null
      try { rec = $app.findAuthRecordByToken(token) } catch (_) { rec = null }
      if (!rec) return { ok: false, reason_code: "invalid_token" }
      var uid = String(rec.id)
      try { $app.findRecordById("users", uid) } catch (_) { return { ok: false, reason_code: "invalid_token" } }
      var found = null
      try { found = $app.findRecordsByFilter("team_members", "user_id = {:uid}", "-created", 1, 0, { uid: uid }) } catch (_) { found = null }
      if (found === null) return { ok: false, reason_code: "authz_error" }
      if (found.length === 0) return { ok: false, reason_code: "not_member" }
      var m = found[0]
      var role = __authzNormalizeRole(m.get("role"))
      if (!role) return { ok: false, reason_code: "unknown_role" }
      var active = false
      try { active = Boolean(m.get("active")) } catch (_) { active = false }
      if (!active) return { ok: false, reason_code: "inactive" }
      var email = ""
      try { email = String(rec.getString("email") || "") } catch (_) { email = "" }
      var name = ""
      try { name = String(m.get("name") || "") } catch (_) { name = "" }
      return { ok: true, role: role, userId: uid, memberId: String(m.id), email: email, name: name }
    } catch (_) {
      return { ok: false, reason_code: "authz_error" }
    }
  }
  function __authzCanWrite(role) { return role === "admin" || role === "writer" }
  function __authzCanReview(role) { return role === "admin" || role === "reviewer" }
  function __authzCanConfigure(role) { return role === "admin" }
  function __authzCanRead(role) { return role === "admin" || role === "writer" || role === "reviewer" || role === "viewer" }
  // ===AUTHZ-SHARED-END===
  var decision = null
  try {
    var hh = (e.requestInfo() || {}).headers || {}
    var hv = hh["authorization"] || hh["Authorization"] || ""
    var token = String(Array.isArray(hv) ? (hv[0] || "") : hv).replace(/^Bearer\s+/i, "").trim()
    var res = __authzResolveMember($app, token)
    if (!res.ok) {
      decision = {
        status: 401,
        body: { error: "unauthorized", reason_code: res.reason_code, message: res.reason_code === "no_token" ? "请先登录" : "登录状态已失效，请重新登录" },
      }
    } else {
      decision = {
        status: 200,
        body: {
          id: res.userId,
          email: res.email || "",
          name: res.name || (res.email || ""),
          role: res.role,
          active: true,
          capabilities: {
            read: __authzCanRead(res.role),
            write: __authzCanWrite(res.role),
            review: __authzCanReview(res.role),
            configure: __authzCanConfigure(res.role),
          },
        },
      }
    }
  } catch (err) {
    decision = { status: 500, body: { error: "me_failed", message: String(err && err.message || err) } }
  }
  return e.json(decision.status, decision.body)
})

// GET /api/team/members — admin 成员列表
routerAdd("GET", "/api/team/members", function (e) {
  // ===AUTHZ-SHARED-BEGIN===
  // Z01 统一鉴权共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  // 角色值域：admin | writer | reviewer | viewer；旧值 editor 永久兼容为 writer。
  // 原则：失败关闭——任何异常/缺失/未知一律拒绝，绝不放行（旧版空 catch 放行已废除）。
  var AUTHZ_ROLES = ["admin", "writer", "reviewer", "viewer"]
  var AUTHZ_LEGACY_ALIAS = { editor: "writer" }
  function __authzNormalizeRole(raw) {
    var s = String(raw === undefined || raw === null ? "" : raw).trim().toLowerCase()
    if (AUTHZ_LEGACY_ALIAS[s]) return AUTHZ_LEGACY_ALIAS[s]
    return AUTHZ_ROLES.indexOf(s) !== -1 ? s : ""
  }
  function __authzResolveMember($app, token) {
    // 输入：$app 上下文 + 已去 Bearer 前缀的 token。输出：失败关闭的成员解析结果。
    try {
      if (!token) return { ok: false, reason_code: "no_token" }
      var rec = null
      try { rec = $app.findAuthRecordByToken(token) } catch (_) { rec = null }
      if (!rec) return { ok: false, reason_code: "invalid_token" }
      var uid = String(rec.id)
      try { $app.findRecordById("users", uid) } catch (_) { return { ok: false, reason_code: "invalid_token" } }
      var found = null
      try { found = $app.findRecordsByFilter("team_members", "user_id = {:uid}", "-created", 1, 0, { uid: uid }) } catch (_) { found = null }
      if (found === null) return { ok: false, reason_code: "authz_error" }
      if (found.length === 0) return { ok: false, reason_code: "not_member" }
      var m = found[0]
      var role = __authzNormalizeRole(m.get("role"))
      if (!role) return { ok: false, reason_code: "unknown_role" }
      var active = false
      try { active = Boolean(m.get("active")) } catch (_) { active = false }
      if (!active) return { ok: false, reason_code: "inactive" }
      var email = ""
      try { email = String(rec.getString("email") || "") } catch (_) { email = "" }
      var name = ""
      try { name = String(m.get("name") || "") } catch (_) { name = "" }
      return { ok: true, role: role, userId: uid, memberId: String(m.id), email: email, name: name }
    } catch (_) {
      return { ok: false, reason_code: "authz_error" }
    }
  }
  function __authzCanWrite(role) { return role === "admin" || role === "writer" }
  function __authzCanReview(role) { return role === "admin" || role === "reviewer" }
  function __authzCanConfigure(role) { return role === "admin" }
  function __authzCanRead(role) { return role === "admin" || role === "writer" || role === "reviewer" || role === "viewer" }
  // ===AUTHZ-SHARED-END===
  var decision = null
  try {
    var hh = (e.requestInfo() || {}).headers || {}
    var hv = hh["authorization"] || hh["Authorization"] || ""
    var token = String(Array.isArray(hv) ? (hv[0] || "") : hv).replace(/^Bearer\s+/i, "").trim()
    var res = __authzResolveMember($app, token)
    if (!res.ok) {
      decision = {
        status: (res.reason_code === "no_token" || res.reason_code === "invalid_token") ? 401 : 403,
        body: { error: "authz_denied", reason_code: res.reason_code, message: res.reason_code === "no_token" ? "请先登录" : "登录状态已失效，请重新登录" },
      }
    } else if (res.role !== "admin") {
      decision = { status: 403, body: { error: "forbidden", message: "仅管理员可执行此操作" } }
    } else {
      var recs = $app.findRecordsByFilter("team_members", "", "-created", 200, 0)
      var items = []
      for (var i = 0; i < recs.length; i++) {
        items.push({
          id: String(recs[i].id),
          user_id: String(recs[i].get("user_id")),
          name: String(recs[i].get("name")),
          role: String(recs[i].get("role")),
          active: Boolean(recs[i].get("active")),
        })
      }
      decision = { status: 200, body: { items: items } }
    }
  } catch (err) {
    decision = { status: 500, body: { error: "members_list_failed", message: String(err && err.message || err) } }
  }
  return e.json(decision.status, decision.body)
})

// POST /api/team/members — admin 新增成员 { email, password, name, role }
routerAdd("POST", "/api/team/members", function (e) {
  // ===AUTHZ-SHARED-BEGIN===
  // Z01 统一鉴权共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  // 角色值域：admin | writer | reviewer | viewer；旧值 editor 永久兼容为 writer。
  // 原则：失败关闭——任何异常/缺失/未知一律拒绝，绝不放行（旧版空 catch 放行已废除）。
  var AUTHZ_ROLES = ["admin", "writer", "reviewer", "viewer"]
  var AUTHZ_LEGACY_ALIAS = { editor: "writer" }
  function __authzNormalizeRole(raw) {
    var s = String(raw === undefined || raw === null ? "" : raw).trim().toLowerCase()
    if (AUTHZ_LEGACY_ALIAS[s]) return AUTHZ_LEGACY_ALIAS[s]
    return AUTHZ_ROLES.indexOf(s) !== -1 ? s : ""
  }
  function __authzResolveMember($app, token) {
    // 输入：$app 上下文 + 已去 Bearer 前缀的 token。输出：失败关闭的成员解析结果。
    try {
      if (!token) return { ok: false, reason_code: "no_token" }
      var rec = null
      try { rec = $app.findAuthRecordByToken(token) } catch (_) { rec = null }
      if (!rec) return { ok: false, reason_code: "invalid_token" }
      var uid = String(rec.id)
      try { $app.findRecordById("users", uid) } catch (_) { return { ok: false, reason_code: "invalid_token" } }
      var found = null
      try { found = $app.findRecordsByFilter("team_members", "user_id = {:uid}", "-created", 1, 0, { uid: uid }) } catch (_) { found = null }
      if (found === null) return { ok: false, reason_code: "authz_error" }
      if (found.length === 0) return { ok: false, reason_code: "not_member" }
      var m = found[0]
      var role = __authzNormalizeRole(m.get("role"))
      if (!role) return { ok: false, reason_code: "unknown_role" }
      var active = false
      try { active = Boolean(m.get("active")) } catch (_) { active = false }
      if (!active) return { ok: false, reason_code: "inactive" }
      var email = ""
      try { email = String(rec.getString("email") || "") } catch (_) { email = "" }
      var name = ""
      try { name = String(m.get("name") || "") } catch (_) { name = "" }
      return { ok: true, role: role, userId: uid, memberId: String(m.id), email: email, name: name }
    } catch (_) {
      return { ok: false, reason_code: "authz_error" }
    }
  }
  function __authzCanWrite(role) { return role === "admin" || role === "writer" }
  function __authzCanReview(role) { return role === "admin" || role === "reviewer" }
  function __authzCanConfigure(role) { return role === "admin" }
  function __authzCanRead(role) { return role === "admin" || role === "writer" || role === "reviewer" || role === "viewer" }
  // ===AUTHZ-SHARED-END===
  var decision = null
  try {
    var hh = (e.requestInfo() || {}).headers || {}
    var hv = hh["authorization"] || hh["Authorization"] || ""
    var token = String(Array.isArray(hv) ? (hv[0] || "") : hv).replace(/^Bearer\s+/i, "").trim()
    var res = __authzResolveMember($app, token)
    if (!res.ok) {
      decision = {
        status: (res.reason_code === "no_token" || res.reason_code === "invalid_token") ? 401 : 403,
        body: { error: "authz_denied", reason_code: res.reason_code, message: res.reason_code === "no_token" ? "请先登录" : "登录状态已失效，请重新登录" },
      }
    } else if (res.role !== "admin") {
      decision = { status: 403, body: { error: "forbidden", message: "仅管理员可执行此操作" } }
    } else {
      var body = e.requestInfo().body || {}
      var email = String(body.email || "").trim().toLowerCase()
      var password = String(body.password || "")
      var name = String(body.name || "").trim()
      // Z01：角色白名单走归一化（editor 别名接受），未知角色 400——不再静默降级为 editor
      var role = __authzNormalizeRole(body.role === undefined || body.role === "" ? "writer" : body.role)
      if (!role) {
        decision = { status: 400, body: { error: "invalid_role", message: "角色必须是 admin / writer / reviewer / viewer 之一" } }
      } else if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        decision = { status: 400, body: { error: "invalid_email", message: "邮箱格式不正确" } }
      } else if (password.length < 8) {
        decision = { status: 400, body: { error: "weak_password", message: "密码至少 8 位" } }
      } else if (!name) {
        decision = { status: 400, body: { error: "invalid_name", message: "请填写姓名" } }
      } else {
        try {
          var dup = $app.findRecordsByFilter("users", "email = {:em}", "-created", 1, 0, { em: email })
          if (dup.length > 0) {
            decision = { status: 409, body: { error: "email_exists", message: "该邮箱已注册" } }
          }
        } catch (_) {}
        if (!decision) {
          var usersColl = $app.findCollectionByNameOrId("users")
          var rec = new Record(usersColl)
          rec.set("email", email)
          rec.setPassword(password)
          $app.save(rec)
          var mrec = new Record($app.findCollectionByNameOrId("team_members"))
          mrec.set("user_id", String(rec.id))
          mrec.set("name", name)
          mrec.set("role", role)
          mrec.set("active", true)
          $app.save(mrec)
          decision = { status: 200, body: { ok: true, userId: String(rec.id) } }
        }
      }
    }
  } catch (err) {
    decision = { status: 500, body: { error: "member_create_failed", message: String(err && err.message || err) } }
  }
  return e.json(decision.status, decision.body)
})

// PATCH /api/team/members/{id} — admin 改姓名/角色/启停
routerAdd("PATCH", "/api/team/members/{id}", function (e) {
  // ===AUTHZ-SHARED-BEGIN===
  // Z01 统一鉴权共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  // 角色值域：admin | writer | reviewer | viewer；旧值 editor 永久兼容为 writer。
  // 原则：失败关闭——任何异常/缺失/未知一律拒绝，绝不放行（旧版空 catch 放行已废除）。
  var AUTHZ_ROLES = ["admin", "writer", "reviewer", "viewer"]
  var AUTHZ_LEGACY_ALIAS = { editor: "writer" }
  function __authzNormalizeRole(raw) {
    var s = String(raw === undefined || raw === null ? "" : raw).trim().toLowerCase()
    if (AUTHZ_LEGACY_ALIAS[s]) return AUTHZ_LEGACY_ALIAS[s]
    return AUTHZ_ROLES.indexOf(s) !== -1 ? s : ""
  }
  function __authzResolveMember($app, token) {
    // 输入：$app 上下文 + 已去 Bearer 前缀的 token。输出：失败关闭的成员解析结果。
    try {
      if (!token) return { ok: false, reason_code: "no_token" }
      var rec = null
      try { rec = $app.findAuthRecordByToken(token) } catch (_) { rec = null }
      if (!rec) return { ok: false, reason_code: "invalid_token" }
      var uid = String(rec.id)
      try { $app.findRecordById("users", uid) } catch (_) { return { ok: false, reason_code: "invalid_token" } }
      var found = null
      try { found = $app.findRecordsByFilter("team_members", "user_id = {:uid}", "-created", 1, 0, { uid: uid }) } catch (_) { found = null }
      if (found === null) return { ok: false, reason_code: "authz_error" }
      if (found.length === 0) return { ok: false, reason_code: "not_member" }
      var m = found[0]
      var role = __authzNormalizeRole(m.get("role"))
      if (!role) return { ok: false, reason_code: "unknown_role" }
      var active = false
      try { active = Boolean(m.get("active")) } catch (_) { active = false }
      if (!active) return { ok: false, reason_code: "inactive" }
      var email = ""
      try { email = String(rec.getString("email") || "") } catch (_) { email = "" }
      var name = ""
      try { name = String(m.get("name") || "") } catch (_) { name = "" }
      return { ok: true, role: role, userId: uid, memberId: String(m.id), email: email, name: name }
    } catch (_) {
      return { ok: false, reason_code: "authz_error" }
    }
  }
  function __authzCanWrite(role) { return role === "admin" || role === "writer" }
  function __authzCanReview(role) { return role === "admin" || role === "reviewer" }
  function __authzCanConfigure(role) { return role === "admin" }
  function __authzCanRead(role) { return role === "admin" || role === "writer" || role === "reviewer" || role === "viewer" }
  // ===AUTHZ-SHARED-END===
  var decision = null
  try {
    var hh = (e.requestInfo() || {}).headers || {}
    var hv = hh["authorization"] || hh["Authorization"] || ""
    var token = String(Array.isArray(hv) ? (hv[0] || "") : hv).replace(/^Bearer\s+/i, "").trim()
    var res = __authzResolveMember($app, token)
    if (!res.ok) {
      decision = {
        status: (res.reason_code === "no_token" || res.reason_code === "invalid_token") ? 401 : 403,
        body: { error: "authz_denied", reason_code: res.reason_code, message: res.reason_code === "no_token" ? "请先登录" : "登录状态已失效，请重新登录" },
      }
    } else if (res.role !== "admin") {
      decision = { status: 403, body: { error: "forbidden", message: "仅管理员可执行此操作" } }
    } else {
      var id = e.request.pathValue("id")
      var rec = null
      try { rec = $app.findRecordById("team_members", id) } catch (_) { rec = null }
      if (!rec) {
        decision = { status: 404, body: { error: "not_found" } }
      } else {
        var body = e.requestInfo().body || {}
        // R47/F19（团队管理误操作护栏）：在应用变更前拦两种「权限减少」操作——
        // 1) 不能停用/改角色自己的档案（前端 isSelf 只是藏按钮，这里防直连接口把自己锁出门）；
        // 2) 不能停用/降级最后一个可用管理员（否则 /api/team/* 写接口全 403，系统无法自救）。
        // 改姓名、对非最后管理员的常规启停/升降级均不受影响；不新增字段、不改集合 schema。
        // Z01：角色合法性走归一化——非法角色 400，而不是被白名单静默吞掉。
        var willActive = body.active !== undefined ? Boolean(body.active) : Boolean(rec.get("active"))
        var currentRole = __authzNormalizeRole(rec.get("role"))
        var willRole = currentRole
        if (body.role !== undefined) {
          var nr = __authzNormalizeRole(body.role)
          if (!nr) {
            decision = { status: 400, body: { error: "invalid_role", message: "角色必须是 admin / writer / reviewer / viewer 之一" } }
          } else {
            willRole = nr
          }
        }
        if (!decision) {
          var losesAdminRights = (Boolean(rec.get("active")) && !willActive) || (currentRole === "admin" && willRole !== "admin")
          if (losesAdminRights) {
            if (String(rec.get("user_id")) === String(res.userId)) {
              decision = { status: 400, body: { error: "self_lockout", message: "不能停用或修改自己的账号角色，如需移交权限请先由其他管理员操作" } }
            } else {
              var admins = []
              try { admins = $app.findRecordsByFilter("team_members", "role = 'admin' && active = true", "-created", 50, 0) } catch (_) { admins = [] }
              var otherActiveAdmins = 0
              for (var ai = 0; ai < admins.length; ai++) { if (String(admins[ai].id) !== String(rec.id)) otherActiveAdmins++ }
              if (otherActiveAdmins === 0) {
                decision = { status: 400, body: { error: "last_admin", message: "该账号是最后一个可用管理员，停用或降级会导致团队失去管理权限，已拦截" } }
              }
            }
          }
        }
        if (!decision) {
          if (body.name !== undefined && String(body.name).trim()) rec.set("name", String(body.name).trim())
          if (body.role !== undefined) rec.set("role", willRole)
          if (body.active !== undefined) rec.set("active", Boolean(body.active))
          $app.save(rec)
          decision = { status: 200, body: { ok: true } }
        }
      }
    }
  } catch (err) {
    decision = { status: 500, body: { error: "member_update_failed", message: String(err && err.message || err) } }
  }
  return e.json(decision.status, decision.body)
})
