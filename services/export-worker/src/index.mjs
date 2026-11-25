// Z04 导出执行器主循环（单进程、无 Redis、状态权威在 PocketBase）
//   claim(Hook) → 读冻结 payload → 渲染 DOCX → tmp → 校验(zip魔数+大小) → rename outputs → complete(Hook)
//   下载：本地 127.0.0.1:7090，凭 Hook 签发的 HMAC 短时效令牌（Hook 管鉴权，本进程只验签+发字节）
// 恢复合同（设计方案第二章失败窗口表）：
//   · 生成前崩溃：lease 过期 → 重领（attempt+1）→ 从同一冻结 payload 重渲染
//   · rename 后 complete 前崩溃：同上重领；输出被同哈希覆盖后 complete
//   · complete 响应丢失：Hook 幂等（already_ready），Worker 重试 complete
//   · ready 后文件丢失：下载路径 410，不返回 200 空文件
// 启动：pnpm worker（package.json scripts.worker）
import http from "node:http"
import fs from "node:fs"
import path from "node:path"
import { renderDocx } from "./renderers/renderBidDocx.mjs"
import {
  OUTPUT_DIR,
  PAYLOAD_DIR,
  TMP_DIR,
  ensureDirs,
  loadOrCreateToken,
  sha256File,
  verifyDownloadToken,
} from "./storage.mjs"

const PB_BASE = process.env.EXPORT_PB_BASE || "http://127.0.0.1:7000"
const DOWNLOAD_PORT = Number(process.env.EXPORT_DOWNLOAD_PORT || 7090)
const POLL_MS = Number(process.env.EXPORT_POLL_MS || 3000)
const MAX_ATTEMPTS_SEEN = 5 // Hook 端 fail 路由在 attempt>=3 时转 failed；这里仅防御性观察
const WORKER_ID = `worker-${process.pid}`

ensureDirs()
const TOKEN = loadOrCreateToken()
console.log(`[worker] up pid=${process.pid} worker=${WORKER_ID} pb=${PB_BASE} download=127.0.0.1:${DOWNLOAD_PORT}`)

async function hookCall(route, body) {
  const res = await fetch(`${PB_BASE}${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "X-Worker-Token": TOKEN },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, data }
}

/** 校验 DOCX 容器完整性：ZIP 本地头魔数 + 尾部 EOCD 魔数（不解压全量；轻量校验） */
function looksLikeDocx(buf) {
  if (buf.length < 30) return false
  if (!(buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04)) return false
  // EOCD: PK\x05\x06 出现在尾部 22 字节起的签名区
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) return true
  }
  return false
}

async function processJob(job) {
  const payloadPath = String(job.payload_path || "")
  if (!payloadPath || !fs.existsSync(payloadPath)) {
    console.error(`[worker] ${job.id} payload 缺失: ${payloadPath} → fail(不重试)`)
    await hookCall("/api/exports-worker/fail", { job_id: job.id, error_code: "payload_missing", retryable: false })
    return
  }
  const payload = JSON.parse(fs.readFileSync(payloadPath, "utf8"))
  const tmpPath = path.join(TMP_DIR, `${job.id}.docx.tmp`)
  const outPath = path.join(OUTPUT_DIR, `${job.id}.docx`)
  try {
    const buf = await renderDocx(payload, job)
    if (!looksLikeDocx(buf)) throw new Error("渲染产物不是合法 DOCX 容器")
    fs.writeFileSync(tmpPath, buf)
    const size = fs.statSync(tmpPath).size
    if (size < 200) throw new Error("渲染产物过小，疑似空文档")
    // rename 后才是 outputs 正式名（ready 提交点之前文件必须先就位）
    fs.renameSync(tmpPath, outPath)
    const hash = sha256File(outPath)
    const c = await hookCall("/api/exports-worker/complete", { job_id: job.id, output_hash: hash, size_bytes: size })
    if (!c.ok) {
      console.error(`[worker] ${job.id} complete 被拒: ${c.status} ${JSON.stringify(c.data).slice(0, 160)}`)
      await hookCall("/api/exports-worker/fail", { job_id: job.id, error_code: "complete_rejected", retryable: true })
      return
    }
    console.log(`[worker] ${job.id} ready hash=${hash.slice(0, 12)} size=${size}`)
  } catch (err) {
    console.error(`[worker] ${job.id} 渲染失败: ${err && err.message}`)
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath) } catch { /* 忽略清理失败 */ }
    await hookCall("/api/exports-worker/fail", { job_id: job.id, error_code: "render_failed", retryable: true })
  }
}

let stopping = false
async function tick() {
  if (stopping) return
  try {
    const r = await hookCall("/api/exports-worker/claim", { worker_id: WORKER_ID })
    const job = r.data && r.data.job
    if (job) {
      if (Number(job.attempt || 0) > MAX_ATTEMPTS_SEEN) {
        console.error(`[worker] ${job.id} attempt=${job.attempt} 超防御上限，放弃观察`)
      } else {
        await processJob(job)
      }
    }
  } catch (err) {
    console.error(`[worker] tick 异常: ${err && err.message}`)
  }
}

// 下载服务：仅 127.0.0.1；验 HMAC 令牌 + ready 产物存在；不暴露磁盘路径
const server = http.createServer((req, res) => {
  try {
    const u = new URL(req.url, `http://127.0.0.1:${DOWNLOAD_PORT}`)
    const m = u.pathname.match(/^\/download\/([A-Za-z0-9]+)$/)
    if (!m) {
      res.writeHead(404, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ error: "not_found" }))
      return
    }
    const jobId = m[1]
    const uid = u.searchParams.get("uid") || ""
    const exp = u.searchParams.get("exp") || ""
    const sig = (u.searchParams.get("sig") || "").toLowerCase()
    if (!uid || !exp || !sig) {
      res.writeHead(400, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ error: "missing_token" }))
      return
    }
    if (new Date(exp).getTime() < Date.now()) {
      res.writeHead(410, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ error: "token_expired" }))
      return
    }
    if (!verifyDownloadToken(TOKEN, jobId, uid, exp, sig)) {
      res.writeHead(403, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ error: "bad_signature" }))
      return
    }
    const outPath = path.join(OUTPUT_DIR, `${jobId}.docx`)
    if (!fs.existsSync(outPath)) {
      res.writeHead(410, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ error: "file_missing", message: "产物文件缺失，请重新提交导出" }))
      return
    }
    const buf = fs.readFileSync(outPath)
    res.writeHead(200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${jobId}.docx"`,
      "Content-Length": buf.length,
    })
    res.end(buf)
  } catch (err) {
    res.writeHead(500, { "Content-Type": "application/json" })
    res.end(JSON.stringify({ error: "download_failed", message: String(err && err.message).slice(0, 120) }))
  }
})
server.listen(DOWNLOAD_PORT, "127.0.0.1", () => {
  console.log(`[worker] download server listening on 127.0.0.1:${DOWNLOAD_PORT}`)
})

function loop() {
  if (stopping) return
  void tick().finally(() => setTimeout(loop, POLL_MS))
}
loop()

process.on("SIGINT", () => {
  stopping = true
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 1500).unref()
})
