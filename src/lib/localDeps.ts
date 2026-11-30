// 本机依赖检查：把 sidecar / Python / 转图 / WPS / 本地检索的既有探测收成一页给人看的行。
// 探测本身复用现成客户端，不另开接口；本文件只负责把结果整理成统一行模型。

import { probeAnytxt, type AnytxtHealth } from "@/lib/anytxtClient"
import { probeSidecar, sidecarUnavailableReason } from "@/lib/sidecarClient"
import { probeRenderCapability, type RenderCapability } from "@/pages/PptQuote/deckRenderClient"
import { probeWpsCapability } from "@/pages/PptQuote/deckWpsClient"

export type LocalDepStatus = "ready" | "missing" | "degraded" | "unknown"

export type LocalDepRow = {
  key: string
  name: string
  status: LocalDepStatus
  statusLabel: string
  /** 缺什么 / 当前状况 */
  detail: string
  /** 影响哪条能力 */
  impact: string
  /** 一句修法 */
  fix: string
}

export type LocalDepProbeInput = {
  sidecarOk: boolean
  sidecarReason?: string
  render: RenderCapability
  wps: { ok: boolean; hint: string; version: string | null }
  anytxt: AnytxtHealth
}

export function localDepStatusLabel(status: LocalDepStatus): string {
  if (status === "ready") return "已就绪"
  if (status === "degraded") return "部分可用"
  if (status === "missing") return "不可用"
  return "未检查"
}

/** 把各路探测结果整理成给使用者看的行（纯函数，单测不打网）。 */
export function buildLocalDepRows(input: LocalDepProbeInput): LocalDepRow[] {
  const sidecarOk = input.sidecarOk
  const sidecarReason = input.sidecarReason || sidecarUnavailableReason()
  const render = input.render
  const wps = input.wps
  const anytxt = input.anytxt

  const sidecar: LocalDepRow = sidecarOk
    ? {
        key: "sidecar",
        name: "本机增强服务",
        status: "ready",
        statusLabel: localDepStatusLabel("ready"),
        detail: "sidecar（7001）可访问",
        impact: "WPS 收尾、PDF 转图、本机检索都经过这一层",
        fix: "保持 sidecar 运行即可",
      }
    : {
        key: "sidecar",
        name: "本机增强服务",
        status: "missing",
        statusLabel: localDepStatusLabel("missing"),
        detail: sidecarReason,
        impact: "WPS 收尾、PDF 转图、本机检索都会降级或不可用",
        fix: "在本机启动工作站 sidecar（默认端口 7001）后刷新本页",
      }

  const pythonReady = sidecarOk && render.python
  const python: LocalDepRow = pythonReady
    ? {
        key: "python",
        name: "Python",
        status: "ready",
        statusLabel: localDepStatusLabel("ready"),
        detail: "已检测到本机 Python",
        impact: "WPS 收尾脚本、PDF 转图都需要它",
        fix: "无需处理",
      }
    : {
        key: "python",
        name: "Python",
        status: "missing",
        statusLabel: localDepStatusLabel("missing"),
        detail: sidecarOk ? "未找到本机 Python" : "增强服务不可用，无法探测 Python",
        impact: "无法拉起 WPS 收尾，也无法把 PDF 转成图片做渲染质检",
        fix: "安装 Python 3，并确保命令行里输入 python 可用，然后刷新本页",
      }

  const pymupdfReady = sidecarOk && render.pymupdf
  const pymupdf: LocalDepRow = pymupdfReady
    ? {
        key: "pymupdf",
        name: "PyMuPDF（转图）",
        status: "ready",
        statusLabel: localDepStatusLabel("ready"),
        detail: "已安装 PyMuPDF（fitz）",
        impact: "导出后的渲染质检可以把 PDF 转成页面图",
        fix: "无需处理",
      }
    : {
        key: "pymupdf",
        name: "PyMuPDF（转图）",
        status: "missing",
        statusLabel: localDepStatusLabel("missing"),
        detail: sidecarOk ? "未安装 PyMuPDF，无法把 PDF 转成图片" : "增强服务不可用，无法探测转图能力",
        impact: "渲染质检不可用；导出文件仍可下载，只是不能在本机预览实际页面效果",
        fix: pythonReady ? "在本机执行 pip install pymupdf 后刷新本页" : "先装好 Python，再执行 pip install pymupdf",
      }

  const sofficeReady = sidecarOk && Boolean(render.soffice)
  const soffice: LocalDepRow = sofficeReady
    ? {
        key: "libreoffice",
        name: "LibreOffice",
        status: "ready",
        statusLabel: localDepStatusLabel("ready"),
        detail: `已找到 ${render.soffice}`,
        impact: "把 PPT 真实排版成 PDF，供渲染质检",
        fix: "无需处理",
      }
    : {
        key: "libreoffice",
        name: "LibreOffice",
        status: "missing",
        statusLabel: localDepStatusLabel("missing"),
        detail: sidecarOk ? "未找到 LibreOffice（soffice）" : "增强服务不可用，无法探测 LibreOffice",
        impact: "无法做 PPT 渲染质检；导出本身不受影响",
        fix: "安装 LibreOffice，并确保 soffice 在系统 PATH 中，然后刷新本页",
      }

  const wpsReady = sidecarOk && wps.ok
  const wpsRow: LocalDepRow = wpsReady
    ? {
        key: "wps",
        name: "WPS",
        status: "ready",
        statusLabel: localDepStatusLabel("ready"),
        detail: wps.version ? `WPS 可用（${wps.version}）` : "WPS 可用",
        impact: "导出 PPT 后可做兼容性自检、中文字体回退和标准另存",
        fix: "无需处理",
      }
    : {
        key: "wps",
        name: "WPS",
        status: "missing",
        statusLabel: localDepStatusLabel("missing"),
        detail: sidecarOk ? (wps.hint || "无法拉起 WPS") : "增强服务不可用，无法探测 WPS",
        impact: "导出时将沿用原字节、不做 WPS 收尾，文件仍可交付",
        fix: "安装 WPS 并确保可用后刷新本页；在此之前导出将直接使用原文件",
      }

  const anytxtReady = sidecarOk && anytxt.online
  const anytxtRow: LocalDepRow = anytxtReady
    ? {
        key: "anytxt",
        name: "本地全文检索（AnyTXT）",
        status: "ready",
        statusLabel: localDepStatusLabel("ready"),
        detail: anytxt.message || "AnyTXT 已连接",
        impact: "可检索本机历史标书、方案等未入库资料",
        fix: "无需处理",
      }
    : {
        key: "anytxt",
        name: "本地全文检索（AnyTXT）",
        status: "missing",
        statusLabel: localDepStatusLabel("missing"),
        detail: sidecarOk ? (anytxt.message || "未连上 AnyTXT（默认端口 9920）") : "增强服务不可用，无法探测本地检索",
        impact: "知识库与素材库仍可用，但搜不到尚未入库的本机文件",
        fix: "启动 AnyTXT，把资料目录加入索引，确认 9920 端口可访问后刷新本页",
      }

  return [sidecar, python, pymupdf, soffice, wpsRow, anytxtRow]
}

/** 导出 PPT 时，本机做不了 WPS 收尾时要当面说清的那句话。 */
export function wpsExportDegradeMessage(wpsReady: boolean, finishEnabled: boolean): string | null {
  if (wpsReady && finishEnabled) return null
  if (!finishEnabled && wpsReady) {
    return "未开启 WPS 收尾，将沿用原导出文件交付"
  }
  return "本机 WPS 收尾不可用，将沿用原导出文件交付，不做 WPS 收尾"
}

export async function probeLocalDeps(): Promise<LocalDepRow[]> {
  const sidecarOk = await probeSidecar(true)
  const [render, wps, anytxt] = await Promise.all([
    probeRenderCapability(),
    probeWpsCapability(),
    probeAnytxt(true),
  ])
  return buildLocalDepRows({
    sidecarOk,
    sidecarReason: sidecarOk ? undefined : sidecarUnavailableReason(),
    render,
    wps,
    anytxt,
  })
}
