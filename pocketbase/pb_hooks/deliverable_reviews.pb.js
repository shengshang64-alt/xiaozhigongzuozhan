/// <reference path="../pb_data/types.d.ts" />
// pb_hooks/deliverable_reviews.pb.js — Z03 复核领域：交付物复核、内容哈希与状态机
//
// 合同来源：优化设计方案第二章（复核对象、内容身份与状态机）+ 第七章 Z03 卡。
//
// 集合（bootstrap 幂等创建，规则全 null，仅经 Hook 访问）：
//   deliverable_reviews: id/workspace_id/project_id/deliverable_type/content_hash/
//     source_manifest_hash/source_manifest(json)/quality_run_id/status/submitted_by/
//     submitted_at/reviewed_by/reviewed_at/comment/created/updated
//     status ∈ pending | approved | rejected | superseded
//     约束：同一 (project_id, deliverable_type, content_hash) 最多一条 pending（代码保证）
//   review_events（只追加）: review_id/project_id/deliverable_type/content_hash/
//     event/actor/comment/created
//     event ∈ submit | approve | reject | invalidate | withdraw
//
// 内容身份（content_hash）：
//   = sha256(canonicalJson(内容快照))。规范化：UTF-8 + 字符串内 CRLF→LF + 对象键排序 +
//   数组保业务顺序 + 紧凑序列化（无显示空白）；禁止时间戳/随机 ID/用户名进入输入清单。
//   快照字段 = 设计方案第二章清单（内容字段 + 封面元数据），不含派生分析产物
//   （parse_report/dup_report/void_check/ai_review/text_audit/submission_check）、
//   不含工作流字段（stage/stage_gates/manual_review）、不含结果字段（bid_result 等）。
//   前端 src/lib/canonicalHash.ts 与本文件共用 golden fixtures
//   （scripts/fixtures/review-golden.json），正式判定以服务端重算为准。
//
// 路由（设计稿的 `:action` 记法在本项目路由风格下实现为 /{action}，语义不变）：
//   POST /api/bid_projects/{id}/reviews/submit   body {deliverable_type?, client_content_hash?}
//     -> 服务端重算；client 不符 409 CONTENT_CHANGED；同哈希 pending 幂等返回；新哈希创建 pending
//   POST /api/reviews/{id}/{action}              action ∈ approve | reject
//     body {expected_content_hash, comment}（reject 的 comment 必填）
//     非 reviewer/admin 403；作者自审 403；expected 不符或项目内容已变 410 REVIEW_STALE；
//     重复审批返回当前事件不追加
//   GET  /api/reviews?status=pending&page=1&perPage=50
//     writer 仅见自己的提交；reviewer/admin 见全部（workspace 服务端过滤在 Z10 收口）
//
// 审批同意前的三重判据（设计方案第二章）：expected_content_hash 校验 + 项目当前内容重算 +
// （Z04 起）导出前第三次重算。任何不匹配 → REVIEW_STALE / superseded。
// 质检阻断门（quality_run_id）依赖 Z07 规则引擎，本卡置空并在 Z07 接入。
//
// 作者回避：submitted_by 与审批人同 id 即 403——管理员同样受限（设计方案第三章第四节）。
//
// JSVM 约束：共享纯函数以镜像区放在每个回调内部（先例 team_auth/intel_center）。
// 本文件：AUTHZ-SHARED × 3（submit/decide/list）+ REVIEW-SHARED × 3（submit/decide/list）。
// 一致性由 scripts/deliverableReviewShared.test.ts 锁定。

// ---------------------------------------------------------------------------
// 集合创建（bootstrap 幂等）
// ---------------------------------------------------------------------------
onBootstrap(function (e) {
  e.next()
  try {
    try { $app.findCollectionByNameOrId("deliverable_reviews"); } catch (_) {
      var col = new Collection({
        type: "base",
        name: "deliverable_reviews",
        listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
        fields: [
          { name: "workspace_id", type: "text" },
          { name: "project_id", type: "text", required: true },
          { name: "deliverable_type", type: "text", required: true }, // v1 固定 bid_project
          { name: "content_hash", type: "text", required: true },
          { name: "source_manifest_hash", type: "text" },
          { name: "source_manifest", type: "json" },
          { name: "quality_run_id", type: "text" },
          { name: "status", type: "text", required: true }, // pending|approved|rejected|superseded
          { name: "submitted_by", type: "text", required: true },
          { name: "submitted_at", type: "text" },
          { name: "reviewed_by", type: "text" },
          { name: "reviewed_at", type: "text" },
          { name: "comment", type: "text", max: 20000 },
          { name: "created", type: "autodate", onCreate: true },
          { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
        ],
        indexes: ["CREATE INDEX idx_deliv_reviews_lookup ON deliverable_reviews (project_id, deliverable_type, status)"],
      })
      $app.save(col)
      try { $app.logger().info("deliverable_reviews collection created") } catch (_) {}
    }
    try { $app.findCollectionByNameOrId("review_events"); } catch (_) {
      var evCol = new Collection({
        type: "base",
        name: "review_events",
        listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
        fields: [
          { name: "review_id", type: "text", required: true },
          { name: "project_id", type: "text", required: true },
          { name: "deliverable_type", type: "text", required: true },
          { name: "content_hash", type: "text" },
          { name: "event", type: "text", required: true }, // submit|approve|reject|invalidate|withdraw
          { name: "actor", type: "text" },
          { name: "comment", type: "text", max: 20000 },
          { name: "created", type: "autodate", onCreate: true },
        ],
        indexes: ["CREATE INDEX idx_review_events_review ON review_events (review_id, created)"],
      })
      $app.save(evCol)
      try { $app.logger().info("review_events collection created") } catch (_) {}
    }
  } catch (err) {
    try { $app.logger().error("deliverable_reviews bootstrap: " + String(err && err.message || err)) } catch (_) {}
  }
})

// POST /api/bid_projects/{id}/reviews/submit
routerAdd("POST", "/api/bid_projects/{id}/reviews/submit", function (e) {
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
  // ===REVIEW-SHARED-BEGIN===
  // Z03 复核共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  var REVIEW_STATUSES = ["pending", "approved", "rejected", "superseded"]
  // 规范化 JSON：对象键排序 + 数组保序 + 字符串 CRLF/CR→LF + 紧凑序列化（无显示空白）
  function __revCanonicalize(v) {
    if (v === null || v === undefined) return "null"
    var t = typeof v
    if (t === "number") return isFinite(v) ? JSON.stringify(v) : "null"
    if (t === "boolean") return JSON.stringify(v)
    if (t === "string") return JSON.stringify(String(v).replace(/\r\n/g, "\n").replace(/\r/g, "\n"))
    if (Array.isArray(v)) {
      var parts = []
      for (var i = 0; i < v.length; i++) parts.push(__revCanonicalize(v[i]))
      return "[" + parts.join(",") + "]"
    }
    var keys = []
    for (var k in v) { if (Object.prototype.hasOwnProperty.call(v, k)) keys.push(k) }
    keys.sort()
    var segs = []
    for (var j = 0; j < keys.length; j++) {
      segs.push(JSON.stringify(keys[j]) + ":" + __revCanonicalize(v[keys[j]]))
    }
    return "{" + segs.join(",") + "}"
  }
  function __revSha256Hex($app, s) {
    // PB JSVM $security.sha256 → hex；不可用时抛错（失败关闭：无哈希不审批）
    return $security.sha256(s)
  }
  // 内容快照（第二章清单；排除派生分析/工作流/结果字段；封面元数据按保守原则纳入）
  function __revBuildSnapshot(rec) {
    function txt(f) { try { var v = rec.get(f); return v === null || v === undefined ? "" : String(v) } catch (_) { return "" } }
    function js(f) { try { var v = rec.get(f); return v === undefined ? null : v } catch (_) { return null } }
    function num(f) { try { return Number(rec.get(f) || 0) } catch (_) { return 0 } }
    function boo(f) { try { return !!rec.get(f) } catch (_) { return false } }
    return {
      schema: "openbidkit.review-content/v1",
      deliverable: "bid_project",
      project_id: String(rec.id),
      workspace_id: txt("workspace_id"),
      // 封面元数据（保守纳入：变化即失效）
      project_name: txt("project_name"),
      tender_no: txt("tender_no"),
      hospital: txt("hospital"),
      bid_open_date: txt("bid_open_date"),
      // 招标原文与解析配置
      tender_text: txt("tender_text"),
      tender_files: js("tender_files"),
      tender_tables: js("tender_tables"),
      parse_config: js("parse_config"),
      // 条款响应与章节正文
      bid_outline: js("bid_outline"),
      bid_chapters: js("bid_chapters"),
      response_map: js("response_map"),
      // 全局事实 / 组卷配置 / 模板与引用素材 / 图表源
      global_facts: txt("global_facts"),
      orchestration: js("orchestration"),
      gen_options: js("gen_options"),
      max_figures: num("max_figures"),
      section_words: num("section_words"),
      target_pages: num("target_pages"),
      outline_level: num("outline_level"),
      figures_enabled: boo("figures_enabled"),
      clause_granularity: txt("clause_granularity"),
      compilation_basis_extra: js("compilation_basis_extra"),
      basis_style: txt("basis_style"),
      format_settings: js("format_settings"),
      format_check_items: js("format_check_items"),
      ref_template_text: txt("ref_template_text"),
      ref_materials_text: txt("ref_materials_text"),
      identity_words: txt("identity_words"),
      bid_source_mode: txt("bid_source_mode"),
      bid_external_text: txt("bid_external_text"),
      bid_defense: js("bid_defense"),
      subjective_confirmations: js("subjective_confirmations"),
    }
  }
  function __revContentHash($app, rec) {
    return __revSha256Hex($app, __revCanonicalize(__revBuildSnapshot(rec)))
  }
  // 冻结来源清单（可追溯、体积小：每字段哈希 + 长度，不落正文）
  function __revBuildManifest($app, rec) {
    var snap = __revBuildSnapshot(rec)
    var fields = {}
    for (var k in snap) {
      if (!Object.prototype.hasOwnProperty.call(snap, k)) continue
      var c = __revCanonicalize(snap[k])
      fields[k] = { sha256: __revSha256Hex($app, c), length: c.length }
    }
    return { schema: "openbidkit.review-manifest/v1", fields: fields }
  }
  function __revAppendEvent($app, args) {
    try {
      var evRec = new Record($app.findCollectionByNameOrId("review_events"))
      evRec.set("review_id", args.review_id)
      evRec.set("project_id", args.project_id)
      evRec.set("deliverable_type", args.deliverable_type)
      evRec.set("content_hash", args.content_hash || "")
      evRec.set("event", args.event)
      evRec.set("actor", args.actor || "")
      evRec.set("comment", args.comment || "")
      $app.save(evRec)
      return String(evRec.id)
    } catch (_) {
      return ""
    }
  }
  // ===REVIEW-SHARED-END===
  var decision = null
  try {
    var hh = (e.requestInfo() || {}).headers || {}
    var hv = hh["authorization"] || hh["Authorization"] || ""
    var token = String(Array.isArray(hv) ? (hv[0] || "") : hv).replace(/^Bearer\s+/i, "").trim()
    var res = __authzResolveMember($app, token)
    if (!res.ok || !__authzCanWrite(res.role)) {
      decision = { status: 403, body: { error: "forbidden", message: "仅编写员/管理员可提交复核" } }
    } else {
      var id = e.request.pathValue("id")
      var rec = null
      try { rec = $app.findRecordById("bid_projects", id) } catch (_) { rec = null }
      if (!rec) {
        decision = { status: 404, body: { error: "not_found" } }
      } else {
        var body = e.requestInfo().body || {}
        var deliverableType = String(body.deliverable_type || "bid_project")
        var contentHash = __revContentHash($app, rec)
        var clientHash = String(body.client_content_hash || "")
        if (clientHash && clientHash !== contentHash) {
          // 客户端提交时内容已变（本地编辑未保存）→ 要求刷新后重提
          decision = { status: 409, body: { error: "CONTENT_CHANGED", message: "提交时内容与服务端当前内容不一致，请刷新后重新提交", latest_content_hash: contentHash } }
        } else {
          // 同 (project, deliverable, hash) 的 pending 幂等返回；pending 存在但哈希不同 → 旧 pending 作废
          var existing = []
          try {
            existing = $app.findRecordsByFilter("deliverable_reviews", "project_id = {:pid} && deliverable_type = {:dt} && status = 'pending'", "-created", 5, 0, { pid: id, dt: deliverableType })
          } catch (_) { existing = [] }
          var reuse = null
          for (var ei = 0; ei < existing.length; ei++) {
            if (String(existing[ei].get("content_hash")) === contentHash) { reuse = existing[ei]; break }
          }
          if (reuse) {
            decision = {
              status: 200,
              body: { review_id: String(reuse.id), content_hash: contentHash, status: "pending", already_pending: true },
            }
          } else {
            for (var si = 0; si < existing.length; si++) {
              try {
                existing[si].set("status", "superseded")
                $app.save(existing[si])
                __revAppendEvent($app, { review_id: String(existing[si].id), project_id: id, deliverable_type: deliverableType, content_hash: String(existing[si].get("content_hash")), event: "invalidate", actor: res.userId, comment: "重新提交新版本内容" })
              } catch (_) {}
            }
            var manifest = __revBuildManifest($app, rec)
            var manifestHash = __revSha256Hex($app, __revCanonicalize(manifest))
            var nowIso = new Date().toISOString()
            var revCol = $app.findCollectionByNameOrId("deliverable_reviews")
            var revRec = new Record(revCol)
            revRec.set("workspace_id", String(rec.get("workspace_id") || ""))
            revRec.set("project_id", id)
            revRec.set("deliverable_type", deliverableType)
            revRec.set("content_hash", contentHash)
            revRec.set("source_manifest_hash", manifestHash)
            revRec.set("source_manifest", manifest)
            revRec.set("quality_run_id", "")
            revRec.set("status", "pending")
            revRec.set("submitted_by", res.userId)
            revRec.set("submitted_at", nowIso)
            revRec.set("comment", "")
            $app.save(revRec)
            var evId = __revAppendEvent($app, { review_id: String(revRec.id), project_id: id, deliverable_type: deliverableType, content_hash: contentHash, event: "submit", actor: res.userId, comment: "" })
            decision = {
              status: 200,
              body: { review_id: String(revRec.id), event_id: evId, content_hash: contentHash, source_manifest_hash: manifestHash, status: "pending" },
            }
          }
        }
      }
    }
  } catch (err) {
    decision = { status: 500, body: { error: "review_submit_failed", message: String(err && err.message || err) } }
  }
  return e.json(decision.status, decision.body)
})

// POST /api/reviews/{id}/{action} — action ∈ approve | reject
routerAdd("POST", "/api/reviews/{id}/{action}", function (e) {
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
  // ===REVIEW-SHARED-BEGIN===
  // Z03 复核共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  var REVIEW_STATUSES = ["pending", "approved", "rejected", "superseded"]
  // 规范化 JSON：对象键排序 + 数组保序 + 字符串 CRLF/CR→LF + 紧凑序列化（无显示空白）
  function __revCanonicalize(v) {
    if (v === null || v === undefined) return "null"
    var t = typeof v
    if (t === "number") return isFinite(v) ? JSON.stringify(v) : "null"
    if (t === "boolean") return JSON.stringify(v)
    if (t === "string") return JSON.stringify(String(v).replace(/\r\n/g, "\n").replace(/\r/g, "\n"))
    if (Array.isArray(v)) {
      var parts = []
      for (var i = 0; i < v.length; i++) parts.push(__revCanonicalize(v[i]))
      return "[" + parts.join(",") + "]"
    }
    var keys = []
    for (var k in v) { if (Object.prototype.hasOwnProperty.call(v, k)) keys.push(k) }
    keys.sort()
    var segs = []
    for (var j = 0; j < keys.length; j++) {
      segs.push(JSON.stringify(keys[j]) + ":" + __revCanonicalize(v[keys[j]]))
    }
    return "{" + segs.join(",") + "}"
  }
  function __revSha256Hex($app, s) {
    // PB JSVM $security.sha256 → hex；不可用时抛错（失败关闭：无哈希不审批）
    return $security.sha256(s)
  }
  // 内容快照（第二章清单；排除派生分析/工作流/结果字段；封面元数据按保守原则纳入）
  function __revBuildSnapshot(rec) {
    function txt(f) { try { var v = rec.get(f); return v === null || v === undefined ? "" : String(v) } catch (_) { return "" } }
    function js(f) { try { var v = rec.get(f); return v === undefined ? null : v } catch (_) { return null } }
    function num(f) { try { return Number(rec.get(f) || 0) } catch (_) { return 0 } }
    function boo(f) { try { return !!rec.get(f) } catch (_) { return false } }
    return {
      schema: "openbidkit.review-content/v1",
      deliverable: "bid_project",
      project_id: String(rec.id),
      workspace_id: txt("workspace_id"),
      // 封面元数据（保守纳入：变化即失效）
      project_name: txt("project_name"),
      tender_no: txt("tender_no"),
      hospital: txt("hospital"),
      bid_open_date: txt("bid_open_date"),
      // 招标原文与解析配置
      tender_text: txt("tender_text"),
      tender_files: js("tender_files"),
      tender_tables: js("tender_tables"),
      parse_config: js("parse_config"),
      // 条款响应与章节正文
      bid_outline: js("bid_outline"),
      bid_chapters: js("bid_chapters"),
      response_map: js("response_map"),
      // 全局事实 / 组卷配置 / 模板与引用素材 / 图表源
      global_facts: txt("global_facts"),
      orchestration: js("orchestration"),
      gen_options: js("gen_options"),
      max_figures: num("max_figures"),
      section_words: num("section_words"),
      target_pages: num("target_pages"),
      outline_level: num("outline_level"),
      figures_enabled: boo("figures_enabled"),
      clause_granularity: txt("clause_granularity"),
      compilation_basis_extra: js("compilation_basis_extra"),
      basis_style: txt("basis_style"),
      format_settings: js("format_settings"),
      format_check_items: js("format_check_items"),
      ref_template_text: txt("ref_template_text"),
      ref_materials_text: txt("ref_materials_text"),
      identity_words: txt("identity_words"),
      bid_source_mode: txt("bid_source_mode"),
      bid_external_text: txt("bid_external_text"),
      bid_defense: js("bid_defense"),
      subjective_confirmations: js("subjective_confirmations"),
    }
  }
  function __revContentHash($app, rec) {
    return __revSha256Hex($app, __revCanonicalize(__revBuildSnapshot(rec)))
  }
  // 冻结来源清单（可追溯、体积小：每字段哈希 + 长度，不落正文）
  function __revBuildManifest($app, rec) {
    var snap = __revBuildSnapshot(rec)
    var fields = {}
    for (var k in snap) {
      if (!Object.prototype.hasOwnProperty.call(snap, k)) continue
      var c = __revCanonicalize(snap[k])
      fields[k] = { sha256: __revSha256Hex($app, c), length: c.length }
    }
    return { schema: "openbidkit.review-manifest/v1", fields: fields }
  }
  function __revAppendEvent($app, args) {
    try {
      var evRec = new Record($app.findCollectionByNameOrId("review_events"))
      evRec.set("review_id", args.review_id)
      evRec.set("project_id", args.project_id)
      evRec.set("deliverable_type", args.deliverable_type)
      evRec.set("content_hash", args.content_hash || "")
      evRec.set("event", args.event)
      evRec.set("actor", args.actor || "")
      evRec.set("comment", args.comment || "")
      $app.save(evRec)
      return String(evRec.id)
    } catch (_) {
      return ""
    }
  }
  // ===REVIEW-SHARED-END===
  var decision = null
  try {
    var action = String(e.request.pathValue("action") || "").toLowerCase()
    if (action !== "approve" && action !== "reject") {
      decision = { status: 400, body: { error: "invalid_action", message: "action 必须是 approve 或 reject" } }
    } else {
      var hh = (e.requestInfo() || {}).headers || {}
      var hv = hh["authorization"] || hh["Authorization"] || ""
      var token = String(Array.isArray(hv) ? (hv[0] || "") : hv).replace(/^Bearer\s+/i, "").trim()
      var res = __authzResolveMember($app, token)
      if (!res.ok || !__authzCanReview(res.role)) {
        decision = { status: 403, body: { error: "forbidden", message: "仅复核员/管理员可执行审批动作" } }
      } else {
        var body = e.requestInfo().body || {}
        var comment = body.comment === undefined || body.comment === null ? "" : String(body.comment)
        if (action === "reject" && !comment.trim()) {
          decision = { status: 400, body: { error: "comment_required", message: "驳回必须填写复核意见" } }
        } else {
          var id = e.request.pathValue("id")
          var revRec = null
          try { revRec = $app.findRecordById("deliverable_reviews", id) } catch (_) { revRec = null }
          if (!revRec) {
            decision = { status: 404, body: { error: "not_found" } }
          } else {
            var status = String(revRec.get("status") || "")
            var pid = String(revRec.get("project_id") || "")
            var dtype = String(revRec.get("deliverable_type") || "")
            var frozenHash = String(revRec.get("content_hash") || "")
            if (status !== "pending") {
              // 重复审批：按当前事件返回，不追加事件（设计方案 API 合同）
              decision = {
                status: 200,
                body: { review_id: id, status: status, already_final: true, content_hash: frozenHash },
              }
            } else if (String(revRec.get("submitted_by")) === res.userId) {
              // 作者回避：复核员与管理员都不得审自己的提交
              decision = { status: 403, body: { error: "author_self_review", message: "不得审批自己提交的复核" } }
            } else {
              var expected = String(body.expected_content_hash || "")
              if (expected && expected !== frozenHash) {
                decision = { status: 410, body: { error: "REVIEW_STALE", message: "复核已过期（审批请求携带的内容哈希与冻结哈希不一致）", content_hash: frozenHash } }
              } else {
                // 第三重判据：以项目当前内容重算哈希（内容已变 → 失效并拒绝）
                var projRec = null
                try { projRec = $app.findRecordById("bid_projects", pid) } catch (_) { projRec = null }
                var currentHash = projRec ? __revContentHash($app, projRec) : ""
                if (!projRec || currentHash !== frozenHash) {
                  try {
                    revRec.set("status", "superseded")
                    $app.save(revRec)
                  } catch (_) {}
                  __revAppendEvent($app, { review_id: id, project_id: pid, deliverable_type: dtype, content_hash: frozenHash, event: "invalidate", actor: res.userId, comment: "审批时项目内容已变化" })
                  decision = { status: 410, body: { error: "REVIEW_STALE", message: "项目内容在提交后已变化，本次复核已失效，请重新提交复核", content_hash: currentHash } }
                } else if (action === "approve") {
                  try {
                    revRec.set("status", "approved")
                    revRec.set("reviewed_by", res.userId)
                    revRec.set("reviewed_at", new Date().toISOString())
                    revRec.set("comment", comment)
                    $app.save(revRec)
                  } catch (_) {}
                  var evId = __revAppendEvent($app, { review_id: id, project_id: pid, deliverable_type: dtype, content_hash: frozenHash, event: "approve", actor: res.userId, comment: comment })
                  decision = { status: 200, body: { review_id: id, event_id: evId, status: "approved", content_hash: frozenHash, reviewed_by: res.userId } }
                } else {
                  try {
                    revRec.set("status", "rejected")
                    revRec.set("reviewed_by", res.userId)
                    revRec.set("reviewed_at", new Date().toISOString())
                    revRec.set("comment", comment)
                    $app.save(revRec)
                  } catch (_) {}
                  var evId2 = __revAppendEvent($app, { review_id: id, project_id: pid, deliverable_type: dtype, content_hash: frozenHash, event: "reject", actor: res.userId, comment: comment })
                  decision = { status: 200, body: { review_id: id, event_id: evId2, status: "rejected", content_hash: frozenHash, reviewed_by: res.userId } }
                }
              }
            }
          }
        }
      }
    }
  } catch (err) {
    decision = { status: 500, body: { error: "review_decide_failed", message: String(err && err.message || err) } }
  }
  return e.json(decision.status, decision.body)
})

// GET /api/reviews?status=pending&page=1&perPage=50
routerAdd("GET", "/api/reviews", function (e) {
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
  // ===REVIEW-SHARED-BEGIN===
  // Z03 复核共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  var REVIEW_STATUSES = ["pending", "approved", "rejected", "superseded"]
  // 规范化 JSON：对象键排序 + 数组保序 + 字符串 CRLF/CR→LF + 紧凑序列化（无显示空白）
  function __revCanonicalize(v) {
    if (v === null || v === undefined) return "null"
    var t = typeof v
    if (t === "number") return isFinite(v) ? JSON.stringify(v) : "null"
    if (t === "boolean") return JSON.stringify(v)
    if (t === "string") return JSON.stringify(String(v).replace(/\r\n/g, "\n").replace(/\r/g, "\n"))
    if (Array.isArray(v)) {
      var parts = []
      for (var i = 0; i < v.length; i++) parts.push(__revCanonicalize(v[i]))
      return "[" + parts.join(",") + "]"
    }
    var keys = []
    for (var k in v) { if (Object.prototype.hasOwnProperty.call(v, k)) keys.push(k) }
    keys.sort()
    var segs = []
    for (var j = 0; j < keys.length; j++) {
      segs.push(JSON.stringify(keys[j]) + ":" + __revCanonicalize(v[keys[j]]))
    }
    return "{" + segs.join(",") + "}"
  }
  function __revSha256Hex($app, s) {
    // PB JSVM $security.sha256 → hex；不可用时抛错（失败关闭：无哈希不审批）
    return $security.sha256(s)
  }
  // 内容快照（第二章清单；排除派生分析/工作流/结果字段；封面元数据按保守原则纳入）
  function __revBuildSnapshot(rec) {
    function txt(f) { try { var v = rec.get(f); return v === null || v === undefined ? "" : String(v) } catch (_) { return "" } }
    function js(f) { try { var v = rec.get(f); return v === undefined ? null : v } catch (_) { return null } }
    function num(f) { try { return Number(rec.get(f) || 0) } catch (_) { return 0 } }
    function boo(f) { try { return !!rec.get(f) } catch (_) { return false } }
    return {
      schema: "openbidkit.review-content/v1",
      deliverable: "bid_project",
      project_id: String(rec.id),
      workspace_id: txt("workspace_id"),
      // 封面元数据（保守纳入：变化即失效）
      project_name: txt("project_name"),
      tender_no: txt("tender_no"),
      hospital: txt("hospital"),
      bid_open_date: txt("bid_open_date"),
      // 招标原文与解析配置
      tender_text: txt("tender_text"),
      tender_files: js("tender_files"),
      tender_tables: js("tender_tables"),
      parse_config: js("parse_config"),
      // 条款响应与章节正文
      bid_outline: js("bid_outline"),
      bid_chapters: js("bid_chapters"),
      response_map: js("response_map"),
      // 全局事实 / 组卷配置 / 模板与引用素材 / 图表源
      global_facts: txt("global_facts"),
      orchestration: js("orchestration"),
      gen_options: js("gen_options"),
      max_figures: num("max_figures"),
      section_words: num("section_words"),
      target_pages: num("target_pages"),
      outline_level: num("outline_level"),
      figures_enabled: boo("figures_enabled"),
      clause_granularity: txt("clause_granularity"),
      compilation_basis_extra: js("compilation_basis_extra"),
      basis_style: txt("basis_style"),
      format_settings: js("format_settings"),
      format_check_items: js("format_check_items"),
      ref_template_text: txt("ref_template_text"),
      ref_materials_text: txt("ref_materials_text"),
      identity_words: txt("identity_words"),
      bid_source_mode: txt("bid_source_mode"),
      bid_external_text: txt("bid_external_text"),
      bid_defense: js("bid_defense"),
      subjective_confirmations: js("subjective_confirmations"),
    }
  }
  function __revContentHash($app, rec) {
    return __revSha256Hex($app, __revCanonicalize(__revBuildSnapshot(rec)))
  }
  // 冻结来源清单（可追溯、体积小：每字段哈希 + 长度，不落正文）
  function __revBuildManifest($app, rec) {
    var snap = __revBuildSnapshot(rec)
    var fields = {}
    for (var k in snap) {
      if (!Object.prototype.hasOwnProperty.call(snap, k)) continue
      var c = __revCanonicalize(snap[k])
      fields[k] = { sha256: __revSha256Hex($app, c), length: c.length }
    }
    return { schema: "openbidkit.review-manifest/v1", fields: fields }
  }
  function __revAppendEvent($app, args) {
    try {
      var evRec = new Record($app.findCollectionByNameOrId("review_events"))
      evRec.set("review_id", args.review_id)
      evRec.set("project_id", args.project_id)
      evRec.set("deliverable_type", args.deliverable_type)
      evRec.set("content_hash", args.content_hash || "")
      evRec.set("event", args.event)
      evRec.set("actor", args.actor || "")
      evRec.set("comment", args.comment || "")
      $app.save(evRec)
      return String(evRec.id)
    } catch (_) {
      return ""
    }
  }
  // ===REVIEW-SHARED-END===
  var decision = null
  try {
    var hh = (e.requestInfo() || {}).headers || {}
    var hv = hh["authorization"] || hh["Authorization"] || ""
    var token = String(Array.isArray(hv) ? (hv[0] || "") : hv).replace(/^Bearer\s+/i, "").trim()
    var res = __authzResolveMember($app, token)
    if (!res.ok || !__authzCanRead(res.role)) {
      decision = { status: 403, body: { error: "forbidden", message: "请登录后访问复核列表" } }
    } else {
      var info = e.requestInfo()
      var query = info.query || {}
      var status = String(query.status || "pending")
      if (REVIEW_STATUSES.indexOf(status) === -1) status = "pending"
      var page = parseInt(String(query.page || "1"), 10) || 1
      var perPage = parseInt(String(query.perPage || "50"), 10) || 50
      if (perPage > 200) perPage = 200
      var filter = "status = {:st}"
      var params = { st: status }
      // writer 仅见自己的提交（不能审，但能看到自己提交的状态）
      if (!__authzCanReview(res.role)) {
        filter += " && submitted_by = {:uid}"
        params.uid = res.userId
      }
      var recs = []
      try { recs = $app.findRecordsByFilter("deliverable_reviews", filter, "-created", perPage, (page - 1) * perPage, params) } catch (_) { recs = [] }
      var items = []
      for (var i = 0; i < recs.length; i++) {
        var r = recs[i]
        items.push({
          id: String(r.id),
          project_id: String(r.get("project_id") || ""),
          deliverable_type: String(r.get("deliverable_type") || ""),
          content_hash: String(r.get("content_hash") || ""),
          source_manifest_hash: String(r.get("source_manifest_hash") || ""),
          status: String(r.get("status") || ""),
          submitted_by: String(r.get("submitted_by") || ""),
          submitted_at: String(r.get("submitted_at") || ""),
          reviewed_by: String(r.get("reviewed_by") || ""),
          reviewed_at: String(r.get("reviewed_at") || ""),
          comment: String(r.get("comment") || ""),
        })
      }
      decision = { status: 200, body: { items: items, page: page, perPage: perPage, status: status } }
    }
  } catch (err) {
    decision = { status: 500, body: { error: "review_list_failed", message: String(err && err.message || err) } }
  }
  return e.json(decision.status, decision.body)
})
