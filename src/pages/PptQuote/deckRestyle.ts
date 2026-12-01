// 旧稿换装 · 前端客户端（2026-12-01）
// 只把源 PPT 交给 sidecar 做预览与套版，不在浏览器日志里打印页面正文。

import { describeSidecarUnavailable, sidecarFetch } from "@/lib/sidecarBase"

export const RESTYLE_AGENDA_CAPACITY = 5

export type RestyleRole = "cover" | "agenda" | "section" | "content" | "ending"

export type RestylePage = {
  index: number
  role: RestyleRole
  roleLabel: string
  title: string
  flags: string[]
  warnings: string[]
  agendaItemCount: number
  agendaSplitPages: number
  hasUnmovedObject: boolean
}

export type RestyleInspectResult =
  | { ok: true; pageCount: number; agendaCapacity: number; pages: RestylePage[] }
  | { ok: false; reason: string; capabilityMissing?: boolean }

export type RestyleApplyResult =
  | {
      ok: true
      outputPages: number
      sourcePages: number
      skippedCount: number
      skipped: { page: number; code: string; reason: string }[]
      agendaCapacity: number
      bytes: Uint8Array
    }
  | { ok: false; reason: string; capabilityMissing?: boolean }

function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let bin = ""
  const chunk = 0x8000
  for (let i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode(...u8.subarray(i, i + chunk))
  }
  return btoa(bin)
}

export async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  return toBase64(buf)
}

export async function inspectRestyleSource(sourceBase64: string): Promise<RestyleInspectResult> {
  try {
    const res = await sidecarFetch("/ppt/restyle/inspect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceBase64 }),
    }, { timeoutMs: 60_000 })
    if (!res.ok) return { ok: false, reason: `换装预览返回 HTTP ${res.status}` }
    const data = (await res.json()) as RestyleInspectResult
    if (!data.ok) return { ok: false, reason: data.reason || "无法解析旧稿" }
    return data
  } catch (e) {
    return { ok: false, reason: describeSidecarUnavailable(e instanceof Error ? e.message : String(e)), capabilityMissing: true }
  }
}

export async function applyRestyle(opts: {
  sourceBase64: string
  pages: { index: number; role: RestyleRole }[]
  templateBase64?: string
}): Promise<RestyleApplyResult> {
  try {
    const res = await sidecarFetch("/ppt/restyle/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceBase64: opts.sourceBase64,
        pages: opts.pages,
        ...(opts.templateBase64 ? { templateBase64: opts.templateBase64 } : { templateKey: "zoe-light-internal" }),
      }),
    }, { timeoutMs: 180_000 })
    if (!res.ok) return { ok: false, reason: `换装生成返回 HTTP ${res.status}` }
    const data = (await res.json()) as (RestyleApplyResult & { ok: true; pptxBase64?: string }) | { ok: false; reason?: string }
    if (!data.ok) return { ok: false, reason: data.reason || "换装未能生成稿件" }
    const raw = data.pptxBase64 || ""
    const bin = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))
    if (bin.length < 1000) return { ok: false, reason: "换装产出不是有效的 pptx" }
    return {
      ok: true,
      outputPages: data.outputPages,
      sourcePages: data.sourcePages,
      skippedCount: data.skippedCount,
      skipped: data.skipped,
      agendaCapacity: data.agendaCapacity,
      bytes: bin,
    }
  } catch (e) {
    return { ok: false, reason: describeSidecarUnavailable(e instanceof Error ? e.message : String(e)), capabilityMissing: true }
  }
}

export function downloadPptxBytes(bytes: Uint8Array, fileName: string) {
  const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = fileName.endsWith(".pptx") ? fileName : `${fileName}.pptx`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
