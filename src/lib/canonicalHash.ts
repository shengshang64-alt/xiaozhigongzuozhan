// Z03 前端内容哈希（复核域）——与 pocketbase/pb_hooks/deliverable_reviews.pb.js 的
// REVIEW-SHARED 区严格同口径。服务端重算才是正式判定（设计方案第二章），本文件用于：
//   1. 提交复核前的 client_content_hash 预检（409 CONTENT_CHANGED 提前暴露）
//   2. golden fixtures 对齐测试（scripts/fixtures/review-golden.json 三方一致）
// 规范化合同：UTF-8 + 对象键按码点排序 + 数组保业务顺序 + 字符串内 CRLF/CR→LF +
// 紧凑序列化（无显示空白）；时间戳/随机 ID/用户名不得进入输入清单（由快照构建方保证）。

export function canonicalizeReviewJson(v: unknown): string {
  if (v === null || v === undefined) return "null"
  const t = typeof v
  if (t === "number") return Number.isFinite(v) ? JSON.stringify(v) : "null"
  if (t === "boolean") return JSON.stringify(v)
  if (t === "string") return JSON.stringify(String(v).replace(/\r\n/g, "\n").replace(/\r/g, "\n"))
  if (Array.isArray(v)) {
    const parts: string[] = []
    for (let i = 0; i < v.length; i++) parts.push(canonicalizeReviewJson(v[i]))
    return `[${parts.join(",")}]`
  }
  const obj = v as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  const segs: string[] = []
  for (const k of keys) segs.push(`${JSON.stringify(k)}:${canonicalizeReviewJson(obj[k])}`)
  return `{${segs.join(",")}}`
}

/** WebCrypto 异步 SHA-256（hex）；不可用时抛错，由调用方失败关闭。 */
export async function sha256Hex(s: string): Promise<string> {
  const data = new TextEncoder().encode(s)
  const digest = await crypto.subtle.digest("SHA-256", data)
  const bytes = new Uint8Array(digest)
  let hex = ""
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, "0")
  return hex
}

/** 内容哈希 = sha256(canonicalJson(snapshot))。与 pb_hooks __revContentHash 同口径。 */
export async function reviewContentHash(snapshot: unknown): Promise<string> {
  return sha256Hex(canonicalizeReviewJson(snapshot))
}
