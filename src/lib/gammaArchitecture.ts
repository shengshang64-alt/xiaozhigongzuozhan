/**
 * Gamma 官方架构图生图 —— 前端客户端。
 *
 * 前端只发「描述 + 画幅 + 风格」，**不碰密钥**。实际调用走 sidecar
 * `/architecture-image/*`，密钥只存在服务端秘密存储。
 * 本通道仅用于素材库「01_架构图」，不得接到产品界面、资质、Logo 或氛围配图。
 */
import { describeSidecarUnavailable, sidecarFetch } from "@/lib/sidecarBase"

export const GAMMA_ARCHITECTURE_CATEGORY = "01_架构图"

export const GAMMA_ARCHITECTURE_CREDIT_HINT =
  "这是 Gamma 官方生图（REST 接口），只用于架构图，会消耗 Gamma 工作区积分。免费档注册时一次性发放 400 分，没有按月定额补给；标准生图大约 2–15 分/张。产品界面、资质和 Logo 请继续用本地原图，不会走这条通道。"

export type GammaImageType = "abstract" | "illustration" | "photo" | "scene"
export type GammaSizePreset = "banner" | "slide" | "social-portrait" | "social-square" | "story"

export const GAMMA_TYPE_OPTIONS: { value: GammaImageType; label: string }[] = [
  { value: "illustration", label: "示意图（推荐）" },
  { value: "abstract", label: "抽象" },
  { value: "photo", label: "写实" },
  { value: "scene", label: "场景（不套用主题色）" },
]

export const GAMMA_SIZE_OPTIONS: { value: GammaSizePreset; label: string }[] = [
  { value: "slide", label: "幻灯片画幅（推荐）" },
  { value: "banner", label: "横幅" },
  { value: "social-square", label: "方形" },
  { value: "social-portrait", label: "竖图" },
  { value: "story", label: "故事画幅" },
]

/** 与 sidecar 模块保持同一份禁止词，避免前端漏拦后还打到付费接口 */
export const FORBIDDEN_ARCHITECTURE_TERMS = [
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
] as const

export function canUseGammaForArchitecture(
  prompt: string,
  title = "",
): { ok: true } | { ok: false; reason: string } {
  const raw = (prompt ?? "").trim()
  if (!raw) return { ok: false, reason: "请填写架构图描述" }
  if (raw.length > 5000) return { ok: false, reason: "描述不能超过 5000 字" }
  const hay = `${raw} ${title ?? ""}`
  const hit = FORBIDDEN_ARCHITECTURE_TERMS.find((term) => hay.includes(term))
  if (hit) {
    return {
      ok: false,
      reason: `内容涉及「${hit}」，产品界面、资质和 Logo 须使用本地原图，不能走 Gamma 官方生图`,
    }
  }
  return { ok: true }
}

export type GammaArchitectureHealth = {
  ok: boolean
  configured: boolean
  formatOk?: boolean
  provider?: string
  hint: string
}

export type GammaArchitectureResult =
  | {
      ok: true
      dataUrl: string
      provider: string
      imageGenerationId?: string
      width?: number
      height?: number
      format?: string
      credits?: { deducted?: number; remaining?: number }
    }
  | { ok: false; reason: string; notConfigured: boolean }

export async function probeGammaArchitecture(): Promise<GammaArchitectureHealth> {
  try {
    const res = await sidecarFetch("/architecture-image/health", undefined, { timeoutMs: 8000 })
    const data = (await res.json()) as Partial<GammaArchitectureHealth>
    return {
      ok: Boolean(data.ok),
      configured: Boolean(data.configured),
      formatOk: data.formatOk,
      provider: data.provider,
      hint: String(data.hint ?? ""),
    }
  } catch (e) {
    return {
      ok: false,
      configured: false,
      hint: describeSidecarUnavailable(e instanceof Error ? e.message : String(e)),
    }
  }
}

export async function generateGammaArchitecture(input: {
  prompt: string
  name?: string
  type?: GammaImageType
  sizePreset?: GammaSizePreset
}): Promise<GammaArchitectureResult> {
  const guard = canUseGammaForArchitecture(input.prompt, input.name)
  if (!guard.ok) return { ok: false, reason: guard.reason, notConfigured: false }

  let res: Response
  try {
    res = await sidecarFetch(
      "/architecture-image/generate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: input.prompt.trim(),
          name: input.name?.trim() || undefined,
          type: input.type,
          sizePreset: input.sizePreset,
        }),
      },
      { timeoutMs: 200_000 },
    )
  } catch (e) {
    return {
      ok: false,
      reason: describeSidecarUnavailable(e instanceof Error ? e.message : String(e)),
      notConfigured: true,
    }
  }

  type ApiBody = {
    ok?: boolean
    dataUrl?: string
    provider?: string
    imageGenerationId?: string
    width?: number
    height?: number
    format?: string
    credits?: { deducted?: number; remaining?: number }
    message?: string
    error?: string
    notConfigured?: boolean
  }
  let data: ApiBody
  try {
    data = (await res.json()) as ApiBody
  } catch {
    return { ok: false, reason: "架构图服务返回内容无法解析", notConfigured: false }
  }
  if (!data.ok || !data.dataUrl) {
    return {
      ok: false,
      reason: String(data.message ?? data.error ?? "架构图生成失败"),
      notConfigured: Boolean(data.notConfigured),
    }
  }
  return {
    ok: true,
    dataUrl: data.dataUrl,
    provider: String(data.provider ?? "gamma"),
    imageGenerationId: data.imageGenerationId,
    width: data.width,
    height: data.height,
    format: data.format,
    credits: data.credits,
  }
}
