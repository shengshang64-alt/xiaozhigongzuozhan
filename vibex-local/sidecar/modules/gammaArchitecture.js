// ---------------------------------------------------------------------------
// Gamma 官方架构图生图（sidecar 模块）
//
// 只服务「架构图」：密钥只在服务端（环境变量 ZX_GAMMA_API_KEY，或本模块旁
// secrets/gamma-api-key 文件），前端不得传 Key、也不得把本通道接到产品界面、
// 资质、Logo 或氛围配图。
//
// 官方接口（developers.gamma.app）：
//   POST https://public-api.gamma.app/v1.0/images     创建异步任务
//   GET  https://public-api.gamma.app/v1.0/images/{id} 每 5 秒轮询至 completed/failed
// 鉴权头：X-API-KEY（大小写敏感）
// ---------------------------------------------------------------------------

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export const GAMMA_API_BASE = "https://public-api.gamma.app/v1.0"
export const DEFAULT_TYPE = "illustration"
export const DEFAULT_SIZE_PRESET = "slide"
export const GAMMA_TYPES = Object.freeze(["abstract", "illustration", "photo", "scene"])
export const GAMMA_SIZE_PRESETS = Object.freeze([
  "banner",
  "slide",
  "social-portrait",
  "social-square",
  "story",
])

/** 产品界面 / 资质 / Logo 等禁止走本通道的关键词（与素材库架构图口径对齐） */
export const FORBIDDEN_ARCHITECTURE_TERMS = Object.freeze([
  "产品界面",
  "系统截图",
  "界面截图",
  "界面",
  "截图",
  "Logo",
  "logo",
  "标志",
  "证书",
  "资质",
  "认证",
  "营业执照",
  "授权书",
  "合同",
  "政策文件",
  "报表数据",
])

const PROMPT_PREFIX =
  "Professional technical architecture diagram for a pre-sales enterprise or hospital IT proposal. Clean labeled boxes, layers and connections, readable structure, no decorative scenery, no logos, no UI screenshots, no certificates: "

const KEY_FILE_NAMES = ["gamma-api-key", "gamma-api-key.txt"]

export function redactSecrets(text, key) {
  let out = String(text ?? "")
  const k = String(key ?? "").trim()
  if (k) out = out.split(k).join("[redacted]")
  out = out.replace(/sk-gamma-[A-Za-z0-9_-]+/g, "[redacted]")
  return out
}

export function looksLikeGammaApiKey(value) {
  const k = String(value ?? "").trim()
  return k.startsWith("sk-gamma-") && k.length >= 20
}

export function normalizeType(value) {
  const v = String(value ?? "").trim()
  return GAMMA_TYPES.includes(v) ? v : DEFAULT_TYPE
}

export function normalizeSizePreset(value) {
  const v = String(value ?? "").trim()
  return GAMMA_SIZE_PRESETS.includes(v) ? v : DEFAULT_SIZE_PRESET
}

export function canUseGammaForArchitecture(prompt, title) {
  const raw = String(prompt ?? "").trim()
  if (!raw) return { ok: false, reason: "请填写架构图描述" }
  if (raw.length > 5000) return { ok: false, reason: "描述不能超过 5000 字" }
  const hay = `${raw} ${String(title ?? "")}`
  const hit = FORBIDDEN_ARCHITECTURE_TERMS.find((term) => hay.includes(term))
  if (hit) {
    return {
      ok: false,
      reason: `内容涉及「${hit}」，产品界面、资质和 Logo 须使用本地原图，不能走 Gamma 官方生图`,
    }
  }
  return { ok: true }
}

export function buildGammaArchitecturePrompt(userPrompt) {
  const p = String(userPrompt ?? "").trim()
  const out = PROMPT_PREFIX + p
  return out.length > 5000 ? out.slice(0, 5000) : out
}

export function buildCreatePayload({ prompt, type, sizePreset }) {
  return {
    prompt: buildGammaArchitecturePrompt(prompt),
    type: normalizeType(type),
    sizePreset: normalizeSizePreset(sizePreset),
  }
}

export function mapGammaHttpError(status, body) {
  const message = typeof body?.message === "string" ? body.message : ""
  if (status === 401) {
    return { message: "Gamma 官方密钥无效或已失效，请检查服务端配置（不展示密钥）", notConfigured: false }
  }
  if (status === 402) {
    return { message: "Gamma 工作区积分不足。免费档为一次性 400 分，且没有按月定额补给。", notConfigured: false }
  }
  if (status === 403) {
    return { message: "Gamma 拒绝访问：当前工作区可能未开放该能力。", notConfigured: false }
  }
  if (status === 429) {
    return {
      message: "Gamma 限流，或免费档用 API Key 发起的待处理生图任务过多，请稍后再试。",
      notConfigured: false,
    }
  }
  if (status === 400) {
    return { message: message || "请求参数无效", notConfigured: false }
  }
  return { message: message || `Gamma 接口错误（HTTP ${status}）`, notConfigured: false }
}

function secretsDir() {
  return path.join(__dirname, "..", "secrets")
}

/** 读取服务端密钥；调用方不得把返回值写入日志、响应或抛出信息。 */
export function readGammaApiKeyFromStore() {
  const fromEnv = String(process.env.ZX_GAMMA_API_KEY || "").trim()
  if (fromEnv) return fromEnv
  const dir = secretsDir()
  for (const name of KEY_FILE_NAMES) {
    const file = path.join(dir, name)
    try {
      if (fs.existsSync(file)) {
        const k = fs.readFileSync(file, "utf8").trim()
        if (k) return k
      }
    } catch {
      /* 读失败视为未配置，不把错误细节（可能含路径外的内容）打到响应 */
    }
  }
  return ""
}

export function gammaKeyStatus(key) {
  const k = String(key ?? "").trim()
  if (!k) {
    return {
      configured: false,
      formatOk: false,
      hint: "未配置 Gamma 官方密钥。请把密钥放到 sidecar 服务端秘密存储（环境变量 ZX_GAMMA_API_KEY，或 vibex-local/sidecar/secrets/gamma-api-key），不要写进前端或仓库。",
    }
  }
  const formatOk = looksLikeGammaApiKey(k)
  return {
    configured: true,
    formatOk,
    hint: formatOk
      ? "已在服务端配置 Gamma 官方密钥（不展示值）。生图会消耗工作区积分：免费档一次性 400 分、无按月补给，标准生图约 2–15 分/张。"
      : "服务端已有密钥，但格式不像官方 API Key。请核对后重新写入服务端秘密存储（不展示值）。",
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function gammaFetch(pathname, key, init) {
  const res = await fetch(`${GAMMA_API_BASE}${pathname}`, {
    ...init,
    headers: {
      Accept: "application/json",
      "X-API-KEY": key,
      ...(init?.headers || {}),
    },
  })
  let body = null
  const txt = await res.text()
  try {
    body = txt ? JSON.parse(txt) : null
  } catch {
    body = { message: txt ? txt.slice(0, 200) : "" }
  }
  return { res, body }
}

async function pollImageGeneration(id, key, { intervalMs = 5000, maxAttempts = 36 } = {}) {
  let last = null
  for (let i = 0; i < maxAttempts; i += 1) {
    await sleep(intervalMs)
    const { res, body } = await gammaFetch(`/images/${encodeURIComponent(id)}`, key, { method: "GET" })
    if (!res.ok) {
      const mapped = mapGammaHttpError(res.status, body)
      throw new Error(redactSecrets(mapped.message, key))
    }
    last = body
    const status = String(body?.status || "")
    if (status === "completed") return body
    if (status === "failed") {
      const msg = body?.error?.message || "架构图生成失败"
      throw new Error(redactSecrets(msg, key))
    }
  }
  throw new Error("架构图生成超时，请稍后在素材库重试")
}

async function downloadAsDataUrl(url, mimeHint, key) {
  const img = await fetch(url)
  if (!img.ok) throw new Error("下载生成结果失败")
  const buf = Buffer.from(await img.arrayBuffer())
  const mime = String(mimeHint || img.headers.get("content-type") || "image/png").split(";")[0].trim() || "image/png"
  return `data:${mime};base64,${buf.toString("base64")}`
}

export function register({ route, readJson, send }) {
  /** GET /architecture-image/health — 只做本地配置校验，不调用 Gamma 接口、不消耗积分 */
  route("GET", "/architecture-image/health", async (_req, res) => {
    const key = readGammaApiKeyFromStore()
    const st = gammaKeyStatus(key)
    send(res, 200, {
      ok: st.configured && st.formatOk,
      configured: st.configured,
      formatOk: st.formatOk,
      provider: "gamma",
      hint: st.hint,
    })
  })

  /**
   * POST /architecture-image/generate
   * 请求：{ prompt, type?, sizePreset?, name? }  — 不含密钥
   * 响应：成功含 dataUrl；失败含 message，绝不回传密钥
   */
  route("POST", "/architecture-image/generate", async (req, res) => {
    const key = readGammaApiKeyFromStore()
    const st = gammaKeyStatus(key)
    if (!st.configured) {
      send(res, 200, { ok: false, notConfigured: true, error: "not_configured", message: st.hint })
      return
    }
    let body
    try {
      body = await readJson(req, 256 * 1024)
    } catch {
      send(res, 400, { ok: false, error: "invalid_json", message: "请求体无法解析" })
      return
    }
    const prompt = String(body?.prompt || "").trim()
    const name = String(body?.name || "").trim()
    const guard = canUseGammaForArchitecture(prompt, name)
    if (!guard.ok) {
      send(res, 200, { ok: false, error: "forbidden_use", message: guard.reason })
      return
    }
    const payload = buildCreatePayload({
      prompt,
      type: body?.type,
      sizePreset: body?.sizePreset,
    })
    try {
      const created = await gammaFetch("/images", key, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      if (!created.res.ok) {
        const mapped = mapGammaHttpError(created.res.status, created.body)
        send(res, 200, {
          ok: false,
          error: "create_failed",
          notConfigured: Boolean(mapped.notConfigured),
          message: redactSecrets(mapped.message, key),
        })
        return
      }
      const imageGenerationId = String(created.body?.imageGenerationId || "").trim()
      if (!imageGenerationId) {
        send(res, 200, { ok: false, error: "create_failed", message: "未拿到生成任务编号" })
        return
      }
      const done = await pollImageGeneration(imageGenerationId, key)
      const image = done?.image || {}
      const url = String(image.url || "").trim()
      if (!url) {
        send(res, 200, { ok: false, error: "generate_failed", message: "任务完成但没有图片地址" })
        return
      }
      const dataUrl = await downloadAsDataUrl(url, image.mimeType, key)
      const credits = done?.credits && typeof done.credits === "object"
        ? {
            deducted: Number(done.credits.deducted),
            remaining: Number(done.credits.remaining),
          }
        : undefined
      send(res, 200, {
        ok: true,
        provider: "gamma",
        dataUrl,
        imageGenerationId,
        width: image.width,
        height: image.height,
        format: image.format,
        mimeType: image.mimeType,
        credits,
        warnings: Array.isArray(created.body?.warnings) ? created.body.warnings : done?.warnings,
      })
    } catch (e) {
      send(res, 200, {
        ok: false,
        error: "generate_failed",
        message: redactSecrets(e?.message ?? e, key),
      })
    }
  })
}
