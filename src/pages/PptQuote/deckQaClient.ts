// ---------------------------------------------------------------------------
// PPT 导出后 QA 闸门 · 前端客户端（2026-11-17，方案 C·B 线）
//
// 需求：「导出后跑 GordenPPTSkill 的内容/母版/标题/目录 QA，未通过不交付」。
//
// 与渲染质检（deckRenderClient）的分工：
//   · 渲染质检 = 真实渲染成图查「版面」（空白/越界/重叠），慢（几十秒）、按需触发
//   · QA 闸门  = OOXML 结构查「内容/母版保真」（文本丢失/外来版式/空白页/页数对账），
//     快（亚秒）、可放进导出主链路做硬闸门
// 两者互补，报告口径一致（pageCount/issues/errorCount/warnCount/pass），同一面板可展示。
//
// 设计：
//   · 调用前先探测 /health/qa，不可用时返回明确原因（不假装通过），由导出层决定放行
//   · QA 是纯 Node 校验（sidecar 活着即可用），不依赖 LibreOffice/Python
// ---------------------------------------------------------------------------

import { describeSidecarUnavailable, sidecarFetch } from "@/lib/sidecarBase"

export type QaIssue = {
  page: number
  code: string
  severity: "error" | "warn"
  message: string
}

export type QaPlaceholderItem = {
  page: number
  text: string
}

export type QaReport = {
  pageCount: number
  issues: QaIssue[]
  errorCount: number
  warnCount: number
  pass: boolean
  /** 残留占位清单：有条目即不可交付，须在面板上展示 */
  placeholderInventory?: QaPlaceholderItem[]
}

export type QaCheckApiResult =
  | { ok: true; report: QaReport }
  | { ok: false; reason: string; /** 是否属于"环境不支持"（区别于"内容有问题"） */ capabilityMissing: boolean }

/** 探测后端 QA 能力（前端据此决定是否提供"导出后 QA"入口） */
export async function probeQaCapability(): Promise<{ ok: boolean; hint: string }> {
  try {
    const res = await sidecarFetch("/health/qa", { method: "GET" }, { timeoutMs: 8000 })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = (await res.json()) as { ok?: boolean }
    return { ok: Boolean(data.ok), hint: data.ok ? "QA 闸门可用" : "QA 服务未就绪" }
  } catch (e) {
    return { ok: false, hint: describeSidecarUnavailable(e instanceof Error ? e.message : String(e)) }
  }
}

/**
 * 对导出后的 PPTX 字节做内容/母版/标题/目录 QA。
 *
 * @param bytes 导出的 pptx 字节（与用户下载的完全一致，保证"检查的就是交付物"）
 * @param opts.templateBytes 套用的模板字节（母版版式校验数据源；缺省跳过该项）
 * @param opts.deck 当前讲稿（内容完整性/目录对账数据源）
 */
export async function qaCheckDeck(
  bytes: Uint8Array,
  opts: { templateBytes?: Uint8Array; deck?: unknown },
): Promise<QaCheckApiResult> {
  let b64: string
  try {
    b64 = bytesToBase64(bytes)
  } catch (e) {
    return { ok: false, reason: `PPTX 编码失败：${e instanceof Error ? e.message : String(e)}`, capabilityMissing: false }
  }

  let res: Response
  try {
    res = await sidecarFetch(
      "/ppt/qa-check",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pptxBase64: b64,
          ...(opts.templateBytes?.length ? { templateBase64: bytesToBase64(opts.templateBytes) } : {}),
          deck: opts.deck ?? {},
        }),
      },
      { timeoutMs: 60_000 },
    )
  } catch (e) {
    return { ok: false, reason: describeSidecarUnavailable(e instanceof Error ? e.message : String(e)), capabilityMissing: true }
  }

  if (!res.ok) return { ok: false, reason: `QA 服务返回 HTTP ${res.status}`, capabilityMissing: false }

  type ApiBody = { ok?: boolean; reason?: string; report?: QaReport }
  let data: ApiBody
  try {
    data = (await res.json()) as ApiBody
  } catch {
    return { ok: false, reason: "QA 服务返回内容无法解析", capabilityMissing: false }
  }
  if (!data.ok || !data.report) return { ok: false, reason: String(data.reason ?? "QA 检查失败"), capabilityMissing: false }
  return { ok: true, report: data.report }
}

/** QA 报告 → 一行摘要（toast 用） */
export function qaReportSummary(report: QaReport): string {
  const placeholders = report.placeholderInventory?.length ?? 0
  if (report.pass && report.warnCount === 0) return `QA 通过：${report.pageCount} 页，内容/母版/标题/目录/交付纪律校验均无问题`
  if (!report.pass && placeholders) {
    return `QA 未通过：占位清单 ${placeholders} 项未清零，不可交付`
  }
  if (report.pass) return `QA 通过（${report.pageCount} 页），${report.warnCount} 项提示`
  const pages = Array.from(new Set(report.issues.filter((i) => i.severity === "error").map((i) => i.page))).sort((a, b) => a - b)
  return `QA 未通过：${report.errorCount} 项错误${pages.length ? `（第 ${pages.join("、")} 页）` : ""}`
}

/** Uint8Array → base64（分块，避免大文件爆栈） */
function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000
  let binary = ""
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[])
  }
  return btoa(binary)
}
