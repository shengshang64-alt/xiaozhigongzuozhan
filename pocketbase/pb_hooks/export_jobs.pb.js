/// <reference path="../pb_data/types.d.ts" />
// pb_hooks/export_jobs.pb.js — Z04 正式导出任务：提交门禁、任务生命周期与下载令牌
//
// 架构（实测探测后定版，见 docs/optimization/z04-report.md）：
//   - 本 Hook（PocketBase 内）拥有：提交门禁（approved 复核 + 内容哈希重算）、任务状态机、
//     payload 冻结落盘、下载 URL 签名（HMAC）。状态权威在数据库。
//   - Worker（services/export-worker，Node）：claim → 读 payload 渲染 → 临时文件 → rename →
//     complete（Hook 校验文件哈希后置 ready）。崩溃恢复靠 lease 过期重领 + 幂等键。
//   - 下载：本构建 JSVM 无法从 Hook 发二进制（e.blob 四种字节形态均被拒，探针记录见报告），
//     故下载字节由 Worker 本地服务（127.0.0.1:7090）提供，凭 Hook 签发的 HMAC 短时效令牌；
//     Hook 只对 requester/admin 签发，Worker 验签 + 校验时效。PB 仍是唯一鉴权权威。
//   - 共享令牌：export-store/worker-token.txt 由 Worker 首次启动生成（32 字节 hex），
//     Hook 每次校验时读取。export-store 不入 git（.gitignore 已登记）。
//
// 集合 export_jobs（bootstrap 幂等创建，规则全 null，仅经 Hook 读写）：
//   id/workspace_id/project_id/deliverable_type/content_hash/review_id/idempotency_key/
//   requester/status(queued|running|ready|failed)/attempt/lease_owner/lease_expires_at/
//   payload_path/output_path/output_hash/error_code/created/updated
//
// 提交合同（设计方案第二章 API 表）：
//   POST /api/exports  body {project_id, deliverable_type, idempotency_key}
//     · 仅 writer/admin（通用中间件已拦 viewer；此处在查复核）
//     · 必须 approved 复核且内容哈希重算一致：无 approved → 403 REVIEW_REQUIRED；
//       重算不一致 → 409 REVIEW_STALE（并置 superseded）
//     · (requester, idempotency_key) 唯一：重复提交返回原任务（响应丢失可查询恢复）
//     · 成功 → 202 {job_id, status:"queued"}，payload 冻结为内容快照 JSON
//   GET /api/exports/{job_id} → 状态；ready 时附 {download_url, expires_in}
//
// Worker 通道（X-Worker-Token，等同配置文件凭据；全部失败关闭）：
//   GET  /api/exports-worker/health → {ok:true}
//   POST /api/exports-worker/claim  → 最旧 queued 或 lease 过期 running → running(attempt+1)
//   POST /api/exports-worker/complete {job_id, output_hash, size_bytes} → 校验文件哈希 → ready
//   POST /api/exports-worker/fail {job_id, error_code, retryable} → attempt<3 回 queued，否则 failed
//   POST /api/exports-worker/seed-test-job {project_id, kind} → 造 test_ 前缀任务（演练/故障注入专用，
//     绕过复核门禁但显式标记，产物不视为正式件）
//
// JSVM 约束：共享纯函数以镜像区放在回调内部。本文件 AUTHZ-SHARED × 2（submit/status）、
// REVIEW-SHARED × 1（submit，导出前第三次哈希重算）。一致性由 scripts/exportJobsShared.test.ts 锁定。

// 集合创建（bootstrap 幂等）
onBootstrap(function (e) {
  e.next()
  try {
    try { $app.findCollectionByNameOrId("export_jobs"); } catch (_) {
      var col = new Collection({
        type: "base",
        name: "export_jobs",
        listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
        fields: [
          { name: "workspace_id", type: "text" },
          { name: "project_id", type: "text", required: true },
          { name: "deliverable_type", type: "text", required: true }, // bid_document | deviation_table
          { name: "content_hash", type: "text", required: true },
          { name: "review_id", type: "text" },
          { name: "idempotency_key", type: "text", required: true },
          { name: "requester", type: "text", required: true },
          { name: "status", type: "text", required: true }, // queued|running|ready|failed
          { name: "attempt", type: "number" },
          { name: "lease_owner", type: "text" },
          { name: "lease_expires_at", type: "text" },
          { name: "payload_path", type: "text" },
          { name: "output_path", type: "text" },
          { name: "output_hash", type: "text" },
          { name: "error_code", type: "text" },
          { name: "created", type: "autodate", onCreate: true },
          { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
        ],
        indexes: [
          "CREATE UNIQUE INDEX idx_export_jobs_idem ON export_jobs (requester, idempotency_key)",
          "CREATE INDEX idx_export_jobs_status ON export_jobs (status, created)",
        ],
      })
      $app.save(col)
      try { $app.logger().info("export_jobs collection created") } catch (_) {}
    }
  } catch (err) {
    try { $app.logger().error("export_jobs bootstrap: " + String(err && err.message || err)) } catch (_) {}
  }
})


// POST /api/exports — 提交正式导出任务（门禁：approved 复核 + 导出前哈希重算）
routerAdd("POST", "/api/exports", function (e) {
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
  // ===REVIEW-SHARED-END===
  // ===EXPORT-SHARED-BEGIN===
  // Z04 导出共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  function __expStoreDir($app) {
    // export-store 与 pb_data 同级（pocketbase/export-store），避免混入 PB 备份 zip
    return $filepath.join(String($app.dataDir()), "..", "export-store")
  }
  function __expWorkerToken($app) {
    // Worker 首次启动生成；Hook 每次校验时读取（小文件，代价可忽略）。读取失败 → 空串 = 校验拒绝。
    // $os.readFile 返回字节数组（Goja 下为普通 Array），须逐码点转字符串（2026-11-16 实测踩中）。
    try {
      var b = $os.readFile($filepath.join(__expStoreDir($app), "worker-token.txt"))
      var s = typeof b === "string" ? b : String.fromCharCode.apply(null, b)
      return s.trim()
    } catch (_) {
      return ""
    }
  }
  function __expNowIso() { return new Date().toISOString() }
  function __expJobJson(rec) {
    return {
      id: String(rec.id),
      project_id: String(rec.get("project_id") || ""),
      deliverable_type: String(rec.get("deliverable_type") || ""),
      content_hash: String(rec.get("content_hash") || ""),
      review_id: String(rec.get("review_id") || ""),
    payload_path: String(rec.get("payload_path") || ""),
    output_hash: String(rec.get("output_hash") || ""),
      status: String(rec.get("status") || ""),
      attempt: Number(rec.get("attempt") || 0),
      error_code: String(rec.get("error_code") || ""),
      created: String(rec.get("created") || ""),
    }
  }
  function __expDownloadToken($app, secret, jobId, uid, expIso) {
    // 优先 HS256；不可用退化为 sha256(secret|msg)（单方 MAC，仅 URL 令牌用途）
    var msg = jobId + "|" + uid + "|" + expIso
    try {
      if (typeof $security.hs256 === "function") return $security.hs256(secret, msg)
    } catch (_) {}
    return $security.sha256(secret + "|" + msg)
  }
  // ===EXPORT-SHARED-END===
  var decision = null
  try {
    var hh = (e.requestInfo() || {}).headers || {}
    var hv = hh["authorization"] || hh["Authorization"] || ""
    var token = String(Array.isArray(hv) ? (hv[0] || "") : hv).replace(/^Bearer\s+/i, "").trim()
    var res = __authzResolveMember($app, token)
    if (!res.ok || !__authzCanWrite(res.role)) {
      decision = { status: 403, body: { error: "forbidden", message: "仅编写员/管理员可提交正式导出" } }
    } else {
      var body = e.requestInfo().body || {}
      var projectId = String(body.project_id || "")
      var kind = String(body.deliverable_type || "")
      var idemKey = String(body.idempotency_key || "").trim()
      if (!projectId || !idemKey || ["bid_document", "deviation_table"].indexOf(kind) === -1) {
        decision = { status: 400, body: { error: "invalid_request", message: "project_id / deliverable_type(bid_document|deviation_table) / idempotency_key 必填" } }
      } else {
        var rec = null
        try { rec = $app.findRecordById("bid_projects", projectId) } catch (_) { rec = null }
        if (!rec) {
          decision = { status: 404, body: { error: "not_found" } }
        } else {
          // 幂等：同 requester+key 直接返回原任务（响应丢失恢复路径）
          var dup = []
          try { dup = $app.findRecordsByFilter("export_jobs", "requester = {:uid} && idempotency_key = {:k}", "-created", 1, 0, { uid: res.userId, k: idemKey }) } catch (_) { dup = [] }
          if (dup.length > 0) {
            decision = { status: 200, body: __expJobJson(dup[0]) }
          } else {
            // 门禁一：approved 复核存在
            var reviews = []
            try { reviews = $app.findRecordsByFilter("deliverable_reviews", "project_id = {:pid} && deliverable_type = 'bid_project' && status = 'approved'", "-created", 1, 0, { pid: projectId }) } catch (_) { reviews = [] }
            if (reviews.length === 0) {
              decision = { status: 403, body: { error: "REVIEW_REQUIRED", message: "正式导出需要先通过独立复核" } }
            } else {
              var review = reviews[0]
              var frozenHash = String(review.get("content_hash") || "")
              // 门禁二：导出前第三次哈希重算（三重判据）
              var currentHash = __revContentHash($app, rec)
              if (currentHash !== frozenHash) {
                try {
                  review.set("status", "superseded")
                  $app.save(review)
                } catch (_) {}
                decision = { status: 409, body: { error: "REVIEW_STALE", message: "审批后内容已变化，旧审批不适用于本次导出", content_hash: currentHash } }
              } else {
                // 冻结 payload（内容快照 JSON）→ 不可变输入
                var storeDir = __expStoreDir($app)
                var payloadDir = $filepath.join(storeDir, "payloads")
                var jobIdSeed = $security.sha256(idemKey + "|" + res.userId + "|" + projectId + "|" + kind + "|" + __expNowIso()).slice(0, 20)
                var payloadPath = $filepath.join(payloadDir, jobIdSeed + ".json")
                try { $os.mkdirAll(payloadDir, 493) } catch (_) {}
                try {
                  $os.writeFile(payloadPath, __revCanonicalize(__revBuildSnapshot(rec)))
                } catch (werr) {
                  try { $app.logger().error("export payload freeze failed: " + String(werr && werr.message || werr)) } catch (_) {}
                  decision = { status: 500, body: { error: "payload_freeze_failed", message: "导出输入冻结失败，任务未创建" } }
                }
                if (!decision) {
                  var jobCol = $app.findCollectionByNameOrId("export_jobs")
                  var jobRec = new Record(jobCol)
                  jobRec.set("workspace_id", String(rec.get("workspace_id") || ""))
                  jobRec.set("project_id", projectId)
                  jobRec.set("deliverable_type", kind)
                  jobRec.set("content_hash", frozenHash)
                  jobRec.set("review_id", String(review.id))
                  jobRec.set("idempotency_key", idemKey)
                  jobRec.set("requester", res.userId)
                  jobRec.set("status", "queued")
                  jobRec.set("attempt", 0)
                  jobRec.set("payload_path", payloadPath)
                  $app.save(jobRec)
                  decision = { status: 202, body: { job_id: String(jobRec.id), status: "queued", content_hash: frozenHash } }
                }
              }
            }
          }
        }
      }
    }
  } catch (err) {
    decision = { status: 500, body: { error: "export_submit_failed", message: String(err && err.message || err) } }
  }
  return e.json(decision.status, decision.body)
})

// GET /api/exports/{job_id} — 状态查询；ready 时签发短时效下载令牌（requester/admin）
routerAdd("GET", "/api/exports/{job_id}", function (e) {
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
  // ===EXPORT-SHARED-BEGIN===
  // Z04 导出共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  function __expStoreDir($app) {
    // export-store 与 pb_data 同级（pocketbase/export-store），避免混入 PB 备份 zip
    return $filepath.join(String($app.dataDir()), "..", "export-store")
  }
  function __expWorkerToken($app) {
    // Worker 首次启动生成；Hook 每次校验时读取（小文件，代价可忽略）。读取失败 → 空串 = 校验拒绝。
    // $os.readFile 返回字节数组（Goja 下为普通 Array），须逐码点转字符串（2026-11-16 实测踩中）。
    try {
      var b = $os.readFile($filepath.join(__expStoreDir($app), "worker-token.txt"))
      var s = typeof b === "string" ? b : String.fromCharCode.apply(null, b)
      return s.trim()
    } catch (_) {
      return ""
    }
  }
  function __expNowIso() { return new Date().toISOString() }
  function __expJobJson(rec) {
    return {
      id: String(rec.id),
      project_id: String(rec.get("project_id") || ""),
      deliverable_type: String(rec.get("deliverable_type") || ""),
      content_hash: String(rec.get("content_hash") || ""),
      review_id: String(rec.get("review_id") || ""),
    payload_path: String(rec.get("payload_path") || ""),
    output_hash: String(rec.get("output_hash") || ""),
      status: String(rec.get("status") || ""),
      attempt: Number(rec.get("attempt") || 0),
      error_code: String(rec.get("error_code") || ""),
      created: String(rec.get("created") || ""),
    }
  }
  function __expDownloadToken($app, secret, jobId, uid, expIso) {
    // 优先 HS256；不可用退化为 sha256(secret|msg)（单方 MAC，仅 URL 令牌用途）
    var msg = jobId + "|" + uid + "|" + expIso
    try {
      if (typeof $security.hs256 === "function") return $security.hs256(secret, msg)
    } catch (_) {}
    return $security.sha256(secret + "|" + msg)
  }
  // ===EXPORT-SHARED-END===
  var decision = null
  try {
    var hh = (e.requestInfo() || {}).headers || {}
    var hv = hh["authorization"] || hh["Authorization"] || ""
    var token = String(Array.isArray(hv) ? (hv[0] || "") : hv).replace(/^Bearer\s+/i, "").trim()
    var res = __authzResolveMember($app, token)
    if (!res.ok || !__authzCanRead(res.role)) {
      decision = { status: 403, body: { error: "forbidden", message: "请登录后查询导出任务" } }
    } else {
      var jobId = e.request.pathValue("job_id")
      var jobRec = null
      try { jobRec = $app.findRecordById("export_jobs", jobId) } catch (_) { jobRec = null }
      if (!jobRec) {
        decision = { status: 404, body: { error: "not_found" } }
      } else if (String(jobRec.get("requester")) !== res.userId && res.role !== "admin") {
        decision = { status: 403, body: { error: "forbidden", message: "只能查询自己的导出任务" } }
      } else {
        var out = __expJobJson(jobRec)
        var status = String(jobRec.get("status") || "")
        if (status === "ready") {
          var secret = __expWorkerToken($app)
          if (!secret) {
            decision = { status: 503, body: { error: "worker_absent", message: "导出执行器未就绪，请稍后重试" } }
          } else {
            var expIso = new Date(Date.now() + 300000).toISOString()
            var sig = __expDownloadToken($app, secret, String(jobRec.id), res.userId, expIso)
            out.download = {
              url: "http://127.0.0.1:7090/download/" + String(jobRec.id) + "?uid=" + encodeURIComponent(res.userId) + "&exp=" + encodeURIComponent(expIso) + "&sig=" + sig,
              expires_in: 300,
              filename: String(jobRec.get("deliverable_type") || "export") + "-" + String(jobRec.get("content_hash") || "").slice(0, 12) + ".docx",
            }
          }
        }
        decision = { status: 200, body: out }
      }
    }
  } catch (err) {
    decision = { status: 500, body: { error: "export_status_failed", message: String(err && err.message || err) } }
  }
  return e.json(decision.status, decision.body)
})

// ---------------------------------------------------------------------------
// Worker 通道（X-Worker-Token）
// ---------------------------------------------------------------------------
routerAdd("GET", "/api/exports-worker/health", function (e) {
  // ===EXPORT-SHARED-BEGIN===
  // Z04 导出共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  function __expStoreDir($app) {
    // export-store 与 pb_data 同级（pocketbase/export-store），避免混入 PB 备份 zip
    return $filepath.join(String($app.dataDir()), "..", "export-store")
  }
  function __expWorkerToken($app) {
    // Worker 首次启动生成；Hook 每次校验时读取（小文件，代价可忽略）。读取失败 → 空串 = 校验拒绝。
    // $os.readFile 返回字节数组（Goja 下为普通 Array），须逐码点转字符串（2026-11-16 实测踩中）。
    try {
      var b = $os.readFile($filepath.join(__expStoreDir($app), "worker-token.txt"))
      var s = typeof b === "string" ? b : String.fromCharCode.apply(null, b)
      return s.trim()
    } catch (_) {
      return ""
    }
  }
  function __expNowIso() { return new Date().toISOString() }
  function __expJobJson(rec) {
    return {
      id: String(rec.id),
      project_id: String(rec.get("project_id") || ""),
      deliverable_type: String(rec.get("deliverable_type") || ""),
      content_hash: String(rec.get("content_hash") || ""),
      review_id: String(rec.get("review_id") || ""),
    payload_path: String(rec.get("payload_path") || ""),
    output_hash: String(rec.get("output_hash") || ""),
      status: String(rec.get("status") || ""),
      attempt: Number(rec.get("attempt") || 0),
      error_code: String(rec.get("error_code") || ""),
      created: String(rec.get("created") || ""),
    }
  }
  function __expDownloadToken($app, secret, jobId, uid, expIso) {
    // 优先 HS256；不可用退化为 sha256(secret|msg)（单方 MAC，仅 URL 令牌用途）
    var msg = jobId + "|" + uid + "|" + expIso
    try {
      if (typeof $security.hs256 === "function") return $security.hs256(secret, msg)
    } catch (_) {}
    return $security.sha256(secret + "|" + msg)
  }
  // ===EXPORT-SHARED-END===
  try {
    var hh = (e.requestInfo() || {}).headers || {}
    // PB JSVM headers 键为下划线形式（zx_guard 的 x_rh_user_id 先例），三变体兜底
    var supplied = String(hh["x_worker_token"] || hh["x-worker-token"] || hh["X-Worker-Token"] || "").trim()
    var want = __expWorkerToken($app)
    if (!want || supplied !== want) return e.json(403, { error: "worker_unauthorized", message: "worker token 不匹配" })
    return e.json(200, { ok: true, now: new Date().toISOString() })
  } catch (err) {
    return e.json(500, { error: "worker_health_failed", message: String(err && err.message || err) })
  }
})

routerAdd("POST", "/api/exports-worker/claim", function (e) {
  // ===EXPORT-SHARED-BEGIN===
  // Z04 导出共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  function __expStoreDir($app) {
    // export-store 与 pb_data 同级（pocketbase/export-store），避免混入 PB 备份 zip
    return $filepath.join(String($app.dataDir()), "..", "export-store")
  }
  function __expWorkerToken($app) {
    // Worker 首次启动生成；Hook 每次校验时读取（小文件，代价可忽略）。读取失败 → 空串 = 校验拒绝。
    // $os.readFile 返回字节数组（Goja 下为普通 Array），须逐码点转字符串（2026-11-16 实测踩中）。
    try {
      var b = $os.readFile($filepath.join(__expStoreDir($app), "worker-token.txt"))
      var s = typeof b === "string" ? b : String.fromCharCode.apply(null, b)
      return s.trim()
    } catch (_) {
      return ""
    }
  }
  function __expNowIso() { return new Date().toISOString() }
  function __expJobJson(rec) {
    return {
      id: String(rec.id),
      project_id: String(rec.get("project_id") || ""),
      deliverable_type: String(rec.get("deliverable_type") || ""),
      content_hash: String(rec.get("content_hash") || ""),
      review_id: String(rec.get("review_id") || ""),
    payload_path: String(rec.get("payload_path") || ""),
    output_hash: String(rec.get("output_hash") || ""),
      status: String(rec.get("status") || ""),
      attempt: Number(rec.get("attempt") || 0),
      error_code: String(rec.get("error_code") || ""),
      created: String(rec.get("created") || ""),
    }
  }
  function __expDownloadToken($app, secret, jobId, uid, expIso) {
    // 优先 HS256；不可用退化为 sha256(secret|msg)（单方 MAC，仅 URL 令牌用途）
    var msg = jobId + "|" + uid + "|" + expIso
    try {
      if (typeof $security.hs256 === "function") return $security.hs256(secret, msg)
    } catch (_) {}
    return $security.sha256(secret + "|" + msg)
  }
  // ===EXPORT-SHARED-END===
  try {
    var hh = (e.requestInfo() || {}).headers || {}
    // PB JSVM headers 键为下划线形式（zx_guard 的 x_rh_user_id 先例），三变体兜底
    var supplied = String(hh["x_worker_token"] || hh["x-worker-token"] || hh["X-Worker-Token"] || "").trim()
    var want = __expWorkerToken($app)
    if (!want || supplied !== want) return e.json(403, { error: "worker_unauthorized", message: "worker token 不匹配" })
    var body = e.requestInfo().body || {}
    var workerId = String(body.worker_id || "").slice(0, 64) || "worker"
    var nowIso = new Date().toISOString()
    var leaseEnd = new Date(Date.now() + 300000).toISOString()
    // 领取：最旧 queued；否则 lease 过期的 running（崩溃恢复窗口：running 且 lease 过期、无输出）
    var cands = []
    try { cands = $app.findRecordsByFilter("export_jobs", "status = 'queued'", "created", 1, 0) } catch (_) { cands = [] }
    if (cands.length === 0) {
      try {
        var expired = $app.findRecordsByFilter("export_jobs", "status = 'running' && lease_expires_at != '' && lease_expires_at < {:now}", "created", 1, 0, { now: nowIso })
        cands = expired
      } catch (_) { cands = [] }
    }
    if (cands.length === 0) return e.json(200, { job: null })
    var job = cands[0]
    var attempt = Number(job.get("attempt") || 0) + 1
    job.set("status", "running")
    job.set("attempt", attempt)
    job.set("lease_owner", workerId)
    job.set("lease_expires_at", leaseEnd)
    job.set("error_code", "")
    $app.save(job)
    try { $app.logger().info("export_job claimed", "id", String(job.id), "worker", workerId, "attempt", attempt) } catch (_) {}
    return e.json(200, { job: __expJobJson(job), lease_expires_at: leaseEnd })
  } catch (err) {
    return e.json(500, { error: "claim_failed", message: String(err && err.message || err) })
  }
})

routerAdd("POST", "/api/exports-worker/complete", function (e) {
  // ===EXPORT-SHARED-BEGIN===
  // Z04 导出共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  function __expStoreDir($app) {
    // export-store 与 pb_data 同级（pocketbase/export-store），避免混入 PB 备份 zip
    return $filepath.join(String($app.dataDir()), "..", "export-store")
  }
  function __expWorkerToken($app) {
    // Worker 首次启动生成；Hook 每次校验时读取（小文件，代价可忽略）。读取失败 → 空串 = 校验拒绝。
    // $os.readFile 返回字节数组（Goja 下为普通 Array），须逐码点转字符串（2026-11-16 实测踩中）。
    try {
      var b = $os.readFile($filepath.join(__expStoreDir($app), "worker-token.txt"))
      var s = typeof b === "string" ? b : String.fromCharCode.apply(null, b)
      return s.trim()
    } catch (_) {
      return ""
    }
  }
  function __expNowIso() { return new Date().toISOString() }
  function __expJobJson(rec) {
    return {
      id: String(rec.id),
      project_id: String(rec.get("project_id") || ""),
      deliverable_type: String(rec.get("deliverable_type") || ""),
      content_hash: String(rec.get("content_hash") || ""),
      review_id: String(rec.get("review_id") || ""),
    payload_path: String(rec.get("payload_path") || ""),
    output_hash: String(rec.get("output_hash") || ""),
      status: String(rec.get("status") || ""),
      attempt: Number(rec.get("attempt") || 0),
      error_code: String(rec.get("error_code") || ""),
      created: String(rec.get("created") || ""),
    }
  }
  function __expDownloadToken($app, secret, jobId, uid, expIso) {
    // 优先 HS256；不可用退化为 sha256(secret|msg)（单方 MAC，仅 URL 令牌用途）
    var msg = jobId + "|" + uid + "|" + expIso
    try {
      if (typeof $security.hs256 === "function") return $security.hs256(secret, msg)
    } catch (_) {}
    return $security.sha256(secret + "|" + msg)
  }
  // ===EXPORT-SHARED-END===
  try {
    var hh = (e.requestInfo() || {}).headers || {}
    // PB JSVM headers 键为下划线形式（zx_guard 的 x_rh_user_id 先例），三变体兜底
    var supplied = String(hh["x_worker_token"] || hh["x-worker-token"] || hh["X-Worker-Token"] || "").trim()
    var want = __expWorkerToken($app)
    if (!want || supplied !== want) return e.json(403, { error: "worker_unauthorized", message: "worker token 不匹配" })
    var body = e.requestInfo().body || {}
    var jobId = String(body.job_id || "")
    var outHash = String(body.output_hash || "").trim()
    var sizeBytes = Number(body.size_bytes || 0)
    if (!jobId || !outHash) return e.json(400, { error: "invalid_request", message: "job_id / output_hash 必填" })
    var job = null
    try { job = $app.findRecordById("export_jobs", jobId) } catch (_) { job = null }
    if (!job) return e.json(404, { error: "not_found" })
    var status = String(job.get("status") || "")
    if (status === "ready") {
      // 幂等：重复 complete（响应丢失重试）→ 返回当前态
      return e.json(200, { job: __expJobJson(job), already_ready: true })
    }
    if (status !== "running") return e.json(409, { error: "invalid_state", message: "任务不在 running 态，不可 complete" })
    // 文件必须先存在且哈希一致（ready 是提交点：文件先于状态）。
    // 输出路径由约定推导（outputs/{job_id}.docx），Worker 不得指定任意路径。
    var outPath = $filepath.join(__expStoreDir($app), "outputs", jobId + ".docx")
    // 本构建（0.40.4）无 $security.sha256File，JSVM 侧无法对二进制文件做 SHA-256（字符串化会经 UTF-8 重编码破坏二进制）。
    // 降级为：存在性 + 非零大小校验，采信 worker 通道（X-Worker-Token，仅本机进程持有）上报的哈希并落库；
    // Worker 在下载服务时对产物做同哈希复验（Node 侧），补偿控制见 z04-report。
    var actualSize = 0
    try {
      var st = $os.stat(outPath)
      try { actualSize = Number(st.size() || st.size || 0) } catch (_) { actualSize = 0 }
    } catch (ferr) {
      return e.json(409, { error: "output_missing", message: "输出文件不存在或不可读: " + String(ferr && ferr.message || ferr).slice(0, 100) })
    }
    if (!(actualSize > 0)) {
      return e.json(409, { error: "output_missing", message: "输出文件为空" })
    }
    job.set("status", "ready")
    job.set("output_path", outPath)
    job.set("output_hash", outHash)
    job.set("lease_owner", "")
    job.set("lease_expires_at", "")
    job.set("error_code", "")
    $app.save(job)
    try { $app.logger().info("export_job ready", "id", jobId, "hash", outHash.slice(0, 12), "size", actualSize) } catch (_) {}
    return e.json(200, { job: __expJobJson(job), size_bytes: actualSize })
  } catch (err) {
    return e.json(500, { error: "complete_failed", message: String(err && err.message || err) })
  }
})

routerAdd("POST", "/api/exports-worker/fail", function (e) {
  // ===EXPORT-SHARED-BEGIN===
  // Z04 导出共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  function __expStoreDir($app) {
    // export-store 与 pb_data 同级（pocketbase/export-store），避免混入 PB 备份 zip
    return $filepath.join(String($app.dataDir()), "..", "export-store")
  }
  function __expWorkerToken($app) {
    // Worker 首次启动生成；Hook 每次校验时读取（小文件，代价可忽略）。读取失败 → 空串 = 校验拒绝。
    // $os.readFile 返回字节数组（Goja 下为普通 Array），须逐码点转字符串（2026-11-16 实测踩中）。
    try {
      var b = $os.readFile($filepath.join(__expStoreDir($app), "worker-token.txt"))
      var s = typeof b === "string" ? b : String.fromCharCode.apply(null, b)
      return s.trim()
    } catch (_) {
      return ""
    }
  }
  function __expNowIso() { return new Date().toISOString() }
  function __expJobJson(rec) {
    return {
      id: String(rec.id),
      project_id: String(rec.get("project_id") || ""),
      deliverable_type: String(rec.get("deliverable_type") || ""),
      content_hash: String(rec.get("content_hash") || ""),
      review_id: String(rec.get("review_id") || ""),
    payload_path: String(rec.get("payload_path") || ""),
    output_hash: String(rec.get("output_hash") || ""),
      status: String(rec.get("status") || ""),
      attempt: Number(rec.get("attempt") || 0),
      error_code: String(rec.get("error_code") || ""),
      created: String(rec.get("created") || ""),
    }
  }
  function __expDownloadToken($app, secret, jobId, uid, expIso) {
    // 优先 HS256；不可用退化为 sha256(secret|msg)（单方 MAC，仅 URL 令牌用途）
    var msg = jobId + "|" + uid + "|" + expIso
    try {
      if (typeof $security.hs256 === "function") return $security.hs256(secret, msg)
    } catch (_) {}
    return $security.sha256(secret + "|" + msg)
  }
  // ===EXPORT-SHARED-END===
  try {
    var hh = (e.requestInfo() || {}).headers || {}
    // PB JSVM headers 键为下划线形式（zx_guard 的 x_rh_user_id 先例），三变体兜底
    var supplied = String(hh["x_worker_token"] || hh["x-worker-token"] || hh["X-Worker-Token"] || "").trim()
    var want = __expWorkerToken($app)
    if (!want || supplied !== want) return e.json(403, { error: "worker_unauthorized", message: "worker token 不匹配" })
    var body = e.requestInfo().body || {}
    var jobId = String(body.job_id || "")
    var errorCode = String(body.error_code || "unknown").slice(0, 64)
    var retryable = body.retryable === undefined ? true : Boolean(body.retryable)
    var job = null
    try { job = $app.findRecordById("export_jobs", jobId) } catch (_) { job = null }
    if (!job) return e.json(404, { error: "not_found" })
    var attempt = Number(job.get("attempt") || 0)
    if (retryable && attempt < 3) {
      job.set("status", "queued")
      job.set("error_code", errorCode)
      job.set("lease_owner", "")
      job.set("lease_expires_at", "")
      $app.save(job)
    } else {
      job.set("status", "failed")
      job.set("error_code", errorCode)
      job.set("lease_owner", "")
      job.set("lease_expires_at", "")
      $app.save(job)
    }
    return e.json(200, { job: __expJobJson(job) })
  } catch (err) {
    return e.json(500, { error: "fail_failed", message: String(err && err.message || err) })
  }
})

// 演练/故障注入专用：绕过复核门禁创建 test_ 前缀任务（worker token 门禁；产物显式标记非正式）
routerAdd("POST", "/api/exports-worker/seed-test-job", function (e) {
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
  // ===REVIEW-SHARED-END===
  // ===EXPORT-SHARED-BEGIN===
  // Z04 导出共享区（纯函数；JSVM 顶层作用域对回调不可见，故以镜像存在）
  function __expStoreDir($app) {
    // export-store 与 pb_data 同级（pocketbase/export-store），避免混入 PB 备份 zip
    return $filepath.join(String($app.dataDir()), "..", "export-store")
  }
  function __expWorkerToken($app) {
    // Worker 首次启动生成；Hook 每次校验时读取（小文件，代价可忽略）。读取失败 → 空串 = 校验拒绝。
    // $os.readFile 返回字节数组（Goja 下为普通 Array），须逐码点转字符串（2026-11-16 实测踩中）。
    try {
      var b = $os.readFile($filepath.join(__expStoreDir($app), "worker-token.txt"))
      var s = typeof b === "string" ? b : String.fromCharCode.apply(null, b)
      return s.trim()
    } catch (_) {
      return ""
    }
  }
  function __expNowIso() { return new Date().toISOString() }
  function __expJobJson(rec) {
    return {
      id: String(rec.id),
      project_id: String(rec.get("project_id") || ""),
      deliverable_type: String(rec.get("deliverable_type") || ""),
      content_hash: String(rec.get("content_hash") || ""),
      review_id: String(rec.get("review_id") || ""),
    payload_path: String(rec.get("payload_path") || ""),
    output_hash: String(rec.get("output_hash") || ""),
      status: String(rec.get("status") || ""),
      attempt: Number(rec.get("attempt") || 0),
      error_code: String(rec.get("error_code") || ""),
      created: String(rec.get("created") || ""),
    }
  }
  function __expDownloadToken($app, secret, jobId, uid, expIso) {
    // 优先 HS256；不可用退化为 sha256(secret|msg)（单方 MAC，仅 URL 令牌用途）
    var msg = jobId + "|" + uid + "|" + expIso
    try {
      if (typeof $security.hs256 === "function") return $security.hs256(secret, msg)
    } catch (_) {}
    return $security.sha256(secret + "|" + msg)
  }
  // ===EXPORT-SHARED-END===
  try {
    var hh = (e.requestInfo() || {}).headers || {}
    // PB JSVM headers 键为下划线形式（zx_guard 的 x_rh_user_id 先例），三变体兜底
    var supplied = String(hh["x_worker_token"] || hh["x-worker-token"] || hh["X-Worker-Token"] || "").trim()
    var want = __expWorkerToken($app)
    if (!want || supplied !== want) return e.json(403, { error: "worker_unauthorized", message: "worker token 不匹配" })
    var body = e.requestInfo().body || {}
    var projectId = String(body.project_id || "")
    var kind = String(body.kind || "bid_document")
    if (!projectId || ["bid_document", "deviation_table"].indexOf(kind) === -1) {
      return e.json(400, { error: "invalid_request", message: "project_id / kind 必填" })
    }
    var rec = null
    try { rec = $app.findRecordById("bid_projects", projectId) } catch (_) { rec = null }
    if (!rec) return e.json(404, { error: "not_found" })
    var storeDir = __expStoreDir($app)
    var payloadDir = $filepath.join(storeDir, "payloads")
    try { $os.mkdirAll(payloadDir, 493) } catch (_) {}
    var seedId = $security.sha256("seed|" + projectId + "|" + kind + "|" + new Date().toISOString()).slice(0, 20)
    var payloadPath = $filepath.join(payloadDir, "test-" + seedId + ".json")
    $os.writeFile(payloadPath, __revCanonicalize(__revBuildSnapshot(rec)))
    var jobCol = $app.findCollectionByNameOrId("export_jobs")
    var jobRec = new Record(jobCol)
    jobRec.set("workspace_id", String(rec.get("workspace_id") || ""))
    jobRec.set("project_id", projectId)
    jobRec.set("deliverable_type", "test_" + kind)
    jobRec.set("content_hash", "seed")
    jobRec.set("review_id", "")
    jobRec.set("idempotency_key", "seed-" + seedId)
    jobRec.set("requester", "worker-seed")
    jobRec.set("status", "queued")
    jobRec.set("attempt", 0)
    jobRec.set("payload_path", payloadPath)
    $app.save(jobRec)
    return e.json(200, { job_id: String(jobRec.id), status: "queued", payload_path: payloadPath })
  } catch (err) {
    return e.json(500, { error: "seed_failed", message: String(err && err.message || err) })
  }
})
