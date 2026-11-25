// ---------------------------------------------------------------------------
// PPT 导出后 WPS COM 收尾增强 · 前端客户端（2026-11-17，方案 C·C 线）
//
// 需求：「导出后用 WPS COM 做收尾增强，失败静默回退现有字节」。
//
// 收尾做什么：用真实 WPS 引擎打开导出产物 → 兼容性自检 + 中文字体回退修正 +
//   标准另存（WPS 重新写出，完成一次真实排版，复杂对象保真）。
//   已实测：对 OOXML 保真产物，页数/版式/文本逐字一致，WPS 重新打包还能优化体积。
//
// 失败回退（核心约束）：WPS 未安装 / COM 失败 / 输出异常时，返回 ok:false，
//   导出层**沿用原字节**交付——绝不因收尾失败而阻断导出或产出更差的文件。
// ---------------------------------------------------------------------------

import { describeSidecarUnavailable, sidecarFetch } from "@/lib/sidecarBase"

/** 探测后端 WPS COM 能力（前端据此决定是否显示"WPS 收尾增强"开关） */
export async function probeWpsCapability(): Promise<{ ok: boolean; hint: string; version: string | null }> {
  try {
    const res = await sidecarFetch("/health/wps", { method: "GET" }, { timeoutMs: 25_000 })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = (await res.json()) as { ok?: boolean; hint?: string; version?: string | null }
    return { ok: Boolean(data.ok), hint: String(data.hint ?? ""), version: data.version ?? null }
  } catch (e) {
    return { ok: false, hint: describeSidecarUnavailable(e instanceof Error ? e.message : String(e)), version: null }
  }
}

export type WpsFinishResult =
  | { ok: true; bytes: Uint8Array; slides: number; fixedFonts: number }
  | { ok: false; reason: string }

/**
 * 对导出 pptx 字节做 WPS 收尾增强。
 *
 * @param bytes 导出 pptx 字节（OOXML 保真产物）
 * @returns 成功返回收尾后的新字节；失败返回 ok:false（调用方沿用原字节）
 */
export async function wpsFinishDeck(bytes: Uint8Array): Promise<WpsFinishResult> {
  let b64: string
  try {
    b64 = bytesToBase64(bytes)
  } catch (e) {
    return { ok: false, reason: `PPTX 编码失败：${e instanceof Error ? e.message : String(e)}` }
  }
  try {
    const res = await sidecarFetch(
      "/ppt/wps-finish",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pptxBase64: b64 }) },
      { timeoutMs: 120_000 },
    )
    const data = (await res.json()) as { ok?: boolean; pptxBase64?: string; slides?: number; fixedFonts?: number; reason?: string }
    if (!data.ok || !data.pptxBase64) return { ok: false, reason: String(data.reason ?? "WPS 收尾失败") }
    return { ok: true, bytes: base64ToBytes(data.pptxBase64), slides: Number(data.slides ?? 0), fixedFonts: Number(data.fixedFonts ?? 0) }
  } catch (e) {
    return { ok: false, reason: describeSidecarUnavailable(e instanceof Error ? e.message : String(e)) }
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000
  let binary = ""
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[])
  return btoa(binary)
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
