// Z04 导出执行器 — 存储层：目录约定、共享令牌、哈希工具
// 目录：pocketbase/export-store/{payloads,outputs,tmp}（与 pb_data 同级，不入 git）
// 令牌：worker-token.txt 由本进程首次启动生成（32B hex），PocketBase Hook 每次校验时读取
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const HERE = path.dirname(fileURLToPath(import.meta.url))
// services/export-worker/src/storage.mjs → 项目根在三级之上
export const PROJECT_ROOT = path.resolve(HERE, "..", "..", "..")
export const STORE_DIR = path.join(PROJECT_ROOT, "pocketbase", "export-store")
export const PAYLOAD_DIR = path.join(STORE_DIR, "payloads")
export const OUTPUT_DIR = path.join(STORE_DIR, "outputs")
export const TMP_DIR = path.join(STORE_DIR, "tmp")
export const TOKEN_PATH = path.join(STORE_DIR, "worker-token.txt")

export function ensureDirs() {
  for (const d of [STORE_DIR, PAYLOAD_DIR, OUTPUT_DIR, TMP_DIR]) fs.mkdirSync(d, { recursive: true })
}

export function loadOrCreateToken() {
  ensureDirs()
  try {
    const t = fs.readFileSync(TOKEN_PATH, "utf8").trim()
    if (t.length >= 32) return t
  } catch {
    /* 首次启动 */
  }
  const t = crypto.randomBytes(32).toString("hex")
  fs.writeFileSync(TOKEN_PATH, t + "\n", { encoding: "utf8" })
  return t
}

export function sha256File(p) {
  const h = crypto.createHash("sha256")
  h.update(fs.readFileSync(p))
  return h.digest("hex")
}

/** 与 Hook 端 __expDownloadToken 同口径：优先 HS256，退化 sha256(secret|msg) */
export function downloadToken(secret, jobId, uid, expIso) {
  const msg = `${jobId}|${uid}|${expIso}`
  return crypto.createHmac("sha256", secret).update(msg).digest("hex")
}

/** Hook 可能用 hs256 或退化 sha256(secret|msg)；两者任一匹配即通过 */
export function verifyDownloadToken(secret, jobId, uid, expIso, sig) {
  const msg = `${jobId}|${uid}|${expIso}`
  const hmac = crypto.createHmac("sha256", secret).update(msg).digest("hex")
  if (timingSafeEq(hmac, sig)) return true
  const sha = crypto.createHash("sha256").update(`${secret}|${msg}`).digest("hex")
  return timingSafeEq(sha, sig)
}

function timingSafeEq(a, b) {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ba.length !== bb.length) return false
  return crypto.timingSafeEqual(ba, bb)
}
