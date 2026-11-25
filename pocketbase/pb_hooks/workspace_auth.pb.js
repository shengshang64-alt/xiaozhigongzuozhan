/// <reference path="../pb_data/types.d.ts" />
// pb_hooks/workspace_auth.pb.js — Z02 默认工作区与跨工作区隔离
//
// 目标（优化设计方案第七章 Z02 卡）：
//   1. 新增 workspaces / workspace_members 集合（bootstrap 幂等创建，先例 team_auth）。
//   2. 默认工作区回填：现有 active 成员全部进入默认工作区（editor→writer 迁移由 team_auth 完成）；
//      存量 bid_projects 记录 workspace_id 回填为默认工作区（每次 bootstrap 清一批，直到清空）。
//   3. 跨工作区守卫中间件：/api/bid_projects 的单记录访问与全部写操作，要求调用者团队身份
//      （team_auth 中间件注入的 e.get("authzUserId")）与记录工作区匹配。
//      - 记录 workspace_id 为空（legacy 共享池记录）→ 视为默认工作区。
//      - 调用者无团队身份（e.get 为空）→ 不拦截，走既有 rh_user_id owner 校验（过渡期旧 reader 兼容，
//        设计方案：「旧代码只能看到原共享池」；正式隔离在新版本唯一运行后生效）。
//      - 团队身份存在但解析异常 → 失败关闭（403 workspace_error）。
//   4. 旧 rh_user_id=local-user 完全不动（双写期数据身份不变）。
//
// 回滚合同（Z02 卡）：停止新 writer 即可（本文件不删不改动旧数据语义）；新增集合与字段保留，
// 不得通过删除新集合回滚（设计方案明文）。紧急回退 = 移除本文件并重启 PB（守卫消失，其余不受影响）。
//
// JSVM 约束：共享纯函数以 ===WS-SHARED-…=== 镜像区放在每个回调内部（先例 team_auth/intel_center），
// 一致性由 scripts/workspaceShared.test.ts 锁定。本文件共 2 份镜像（bootstrap + 守卫中间件）。

// ---------------------------------------------------------------------------
// 集合创建 + 默认工作区回填（幂等）
// ---------------------------------------------------------------------------
onBootstrap(function (e) {
  e.next()
  // ===WS-SHARED-BEGIN===
  // Z02 工作区共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  // 原则：查询异常一律返回安全值（默认工作区查不到 → 空串 = 守卫跳过，兼容迁移未跑的状态）
  function __wsDefaultId($app) {
    try {
      var found = $app.findRecordsByFilter("workspaces", "is_default = true", "-created", 1, 0)
      return found.length > 0 ? String(found[0].id) : ""
    } catch (_) {
      return ""
    }
  }
  function __wsUserIds($app, userId) {
    // 返回该用户 active 成员关系的全部 workspace_id；查询异常 → 空数组（调用方按不匹配拒绝）
    var out = []
    try {
      var found = $app.findRecordsByFilter("workspace_members", "user_id = {:uid} && active = true", "-created", 50, 0, { uid: userId })
      for (var i = 0; i < found.length; i++) {
        try { out.push(String(found[i].get("workspace_id") || "")) } catch (_) {}
      }
    } catch (_) {}
    return out
  }
  function __wsNormalizeRole(raw) {
    var s = String(raw === undefined || raw === null ? "" : raw).trim().toLowerCase()
    if (s === "editor") return "writer"
    if (s === "admin" || s === "writer" || s === "reviewer" || s === "viewer") return s
    return ""
  }
  // ===WS-SHARED-END===
  try {
    // 1. workspaces 集合
    try { $app.findCollectionByNameOrId("workspaces"); } catch (_) {
      var wsCol = new Collection({
        type: "base",
        name: "workspaces",
        listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
        fields: [
          { name: "name", type: "text", required: true, max: 100 },
          { name: "slug", type: "text", max: 64 },
          { name: "description", type: "text", max: 500 },
          { name: "is_default", type: "bool" },
          { name: "created", type: "autodate", onCreate: true },
          { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
        ],
        indexes: ["CREATE UNIQUE INDEX idx_workspaces_slug ON workspaces (slug)"],
      })
      $app.save(wsCol)
      try { $app.logger().info("workspace_auth: workspaces collection created") } catch (_) {}
    }
    // 2. workspace_members 集合
    try { $app.findCollectionByNameOrId("workspace_members"); } catch (_) {
      var wmCol = new Collection({
        type: "base",
        name: "workspace_members",
        listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
        fields: [
          { name: "workspace_id", type: "text", required: true },
          { name: "user_id", type: "text", required: true },
          { name: "role", type: "text", required: true }, // admin | writer | reviewer | viewer
          { name: "active", type: "bool" },
          { name: "added_by", type: "text" },
          { name: "created", type: "autodate", onCreate: true },
          { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
        ],
        indexes: ["CREATE UNIQUE INDEX idx_ws_members ON workspace_members (workspace_id, user_id)"],
      })
      $app.save(wmCol)
      try { $app.logger().info("workspace_auth: workspace_members collection created") } catch (_) {}
    }
    // 3. 默认工作区（幂等：无 is_default 记录才建；slug 固定 default）
    var defId = __wsDefaultId($app)
    if (!defId) {
      var defCol = $app.findCollectionByNameOrId("workspaces")
      var defRec = new Record(defCol)
      defRec.set("name", "默认工作区")
      defRec.set("slug", "default")
      defRec.set("is_default", true)
      $app.save(defRec)
      defId = String(defRec.id)
      try { $app.logger().info("workspace_auth: default workspace created " + defId) } catch (_) {}
    }
    // 4. 存量 bid_projects.workspace_id 回填（幂等：只挑空值；每批 500，多次 bootstrap 收敛）。
    //    PB 未设置的可选 text 字段在库里是 ''（非 NULL），单条件 `= ''` 即可命中；
    //    切勿拼 `|| field = null`——整条筛选器会语法报错（2026-11-16 激活实测踩中两次）。
    //    JSVM 的 newQuery().all() 在本构建（0.40.4）报 "Invalid variable type: must be a pointer"，不可用。
    if (defId) {
      try {
        var stale = $app.findRecordsByFilter("bid_projects", "workspace_id = ''", "-created", 500, 0)
        var filled = 0
        for (var si = 0; si < stale.length; si++) {
          try {
            stale[si].set("workspace_id", defId)
            $app.save(stale[si])
            filled++
          } catch (_) {}
        }
        if (filled > 0) {
          try { $app.logger().info("workspace_auth: bid_projects workspace_id backfilled " + filled) } catch (_) {}
        }
      } catch (serr) {
        try { $app.logger().error("workspace_auth backfill: " + String(serr && serr.message || serr)) } catch (_) {}
      }
      // 5. 现有 active 团队成员 → 默认工作区成员（幂等：唯一索引兜底；editor→writer 归一化）
      try {
        var members = $app.findRecordsByFilter("team_members", "active = true", "-created", 200, 0)
        var added = 0
        for (var mi = 0; mi < members.length; mi++) {
          var uid = String(members[mi].get("user_id") || "")
          if (!uid) continue
          var role = __wsNormalizeRole(members[mi].get("role"))
          if (!role) continue
          var dup = []
          try { dup = $app.findRecordsByFilter("workspace_members", "workspace_id = {:wid} && user_id = {:uid}", "-created", 1, 0, { wid: defId, uid: uid }) } catch (_) { dup = [] }
          if (dup.length > 0) continue
          try {
            var wmRec = new Record($app.findCollectionByNameOrId("workspace_members"))
            wmRec.set("workspace_id", defId)
            wmRec.set("user_id", uid)
            wmRec.set("role", role)
            wmRec.set("active", true)
            $app.save(wmRec)
            added++
          } catch (_) {}
        }
        if (added > 0) {
          try { $app.logger().info("workspace_auth: default workspace members added " + added) } catch (_) {}
        }
      } catch (_) {}
    }
  } catch (err) {
    try { $app.logger().error("workspace_auth bootstrap: " + String(err && err.message || err)) } catch (_) {}
  }
})

// ---------------------------------------------------------------------------
// Z02 跨工作区守卫中间件：/api/bid_projects 单记录访问与全部写操作
// 团队身份由 team_auth 的统一鉴权中间件注入（e.get("authzUserId")，重启后生效）；
// 无团队身份时不拦截（过渡期旧 reader 共享池兼容，owner 校验仍由各 handler 负责）。
// ---------------------------------------------------------------------------
routerUse(function (e) {
  // ===WS-SHARED-BEGIN===
  // Z02 工作区共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  // 原则：查询异常一律返回安全值（默认工作区查不到 → 空串 = 守卫跳过，兼容迁移未跑的状态）
  function __wsDefaultId($app) {
    try {
      var found = $app.findRecordsByFilter("workspaces", "is_default = true", "-created", 1, 0)
      return found.length > 0 ? String(found[0].id) : ""
    } catch (_) {
      return ""
    }
  }
  function __wsUserIds($app, userId) {
    // 返回该用户 active 成员关系的全部 workspace_id；查询异常 → 空数组（调用方按不匹配拒绝）
    var out = []
    try {
      var found = $app.findRecordsByFilter("workspace_members", "user_id = {:uid} && active = true", "-created", 50, 0, { uid: userId })
      for (var i = 0; i < found.length; i++) {
        try { out.push(String(found[i].get("workspace_id") || "")) } catch (_) {}
      }
    } catch (_) {}
    return out
  }
  function __wsNormalizeRole(raw) {
    var s = String(raw === undefined || raw === null ? "" : raw).trim().toLowerCase()
    if (s === "editor") return "writer"
    if (s === "admin" || s === "writer" || s === "reviewer" || s === "viewer") return s
    return ""
  }
  // ===WS-SHARED-END===
  var path = String(e.request.url.path || "")
  if (path.indexOf("/api/bid_projects") !== 0) return e.next()
  var m = String(e.request.method || "").toUpperCase()
  var isWrite = m === "POST" || m === "PATCH" || m === "PUT" || m === "DELETE"
  var idMatch = path.match(/^\/api\/bid_projects\/([^\/]+)$/)
  // 写操作全部校验；GET 只校验单记录（直接 ID 访问不泄露内容）；列表过滤由 Z10 统一收口
  if (!isWrite && !idMatch) return e.next()
  var uid = String(e.get("authzUserId") || "")
  if (!uid) return e.next() // 过渡期：无团队身份 → 旧 owner 校验兜底
  var deny = null
  try {
    var recWs = ""
    if (idMatch) {
      var rec = null
      try { rec = $app.findRecordById("bid_projects", idMatch[1]) } catch (_) { rec = null }
      if (!rec) return e.next() // 记录不存在 → 由 handler 返回 404，不在这里泄露存在性
      try { recWs = String(rec.get("workspace_id") || "") } catch (_) { recWs = "" }
    }
    if (!recWs) recWs = __wsDefaultId($app)
    if (recWs) {
      var mine = __wsUserIds($app, uid)
      if (mine.indexOf(recWs) === -1) {
        deny = { status: 403, body: { error: "cross_workspace", message: "无权访问其他工作区的项目" } }
      }
    }
  } catch (_) {
    deny = { status: 403, body: { error: "workspace_error", message: "工作区校验异常，已拒绝访问" } }
  }
  if (deny) {
    try {
      $app.logger().warn("ws_guard_denied method=" + m + " path=" + path + " user=" + uid)
    } catch (_) {}
    return e.json(deny.status, deny.body)
  }
  return e.next()
})
