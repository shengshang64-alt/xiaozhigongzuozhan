import { describe, expect, it } from "vitest"
import { buildLocalDepRows, wpsExportDegradeMessage, type LocalDepProbeInput } from "./localDeps"
import type { RenderCapability } from "@/pages/PptQuote/deckRenderClient"

const missingRender: RenderCapability = {
  ok: false,
  soffice: null,
  python: false,
  pymupdf: false,
  hint: "未找到 Python/PyMuPDF",
}

function input(over: Partial<LocalDepProbeInput> = {}): LocalDepProbeInput {
  return {
    sidecarOk: false,
    sidecarReason: "增强服务未启动",
    render: missingRender,
    wps: { ok: false, hint: "无法拉起 Python", version: null },
    anytxt: { online: false, message: "未连上 AnyTXT" },
    ...over,
  }
}

describe("buildLocalDepRows", () => {
  it("增强服务不可用时，各依赖都标不可用，并写清影响与修法", () => {
    const rows = buildLocalDepRows(input())
    expect(rows.map((r) => r.key)).toEqual(["sidecar", "python", "pymupdf", "libreoffice", "wps", "anytxt"])
    expect(rows.every((r) => r.status === "missing")).toBe(true)
    const wps = rows.find((r) => r.key === "wps")!
    expect(wps.impact).toContain("沿用原字节")
    expect(wps.impact).toContain("不做 WPS 收尾")
    expect(rows[0].detail).toContain("增强服务未启动")
  })

  it("sidecar 可用但 Python / PyMuPDF / WPS / AnyTXT / LibreOffice 缺失时，分行写清缺什么", () => {
    const rows = buildLocalDepRows(
      input({
        sidecarOk: true,
        render: { ok: false, soffice: null, python: false, pymupdf: false, hint: "未找到 Python" },
        wps: { ok: false, hint: "无法拉起 Python", version: null },
        anytxt: { online: false, message: "AnyTXT 9920 未连上" },
      }),
    )
    expect(rows[0].status).toBe("ready")
    expect(rows.find((r) => r.key === "python")!.detail).toContain("未找到本机 Python")
    expect(rows.find((r) => r.key === "pymupdf")!.fix).toContain("先装好 Python")
    expect(rows.find((r) => r.key === "wps")!.status).toBe("missing")
    expect(rows.find((r) => r.key === "anytxt")!.detail).toContain("9920")
    expect(rows.find((r) => r.key === "libreoffice")!.fix).toContain("LibreOffice")
  })

  it("全部就绪时每行都是已就绪", () => {
    const rows = buildLocalDepRows(
      input({
        sidecarOk: true,
        render: { ok: true, soffice: "C:\\\\soffice.exe", python: true, pymupdf: true, hint: "" },
        wps: { ok: true, hint: "", version: "12.0" },
        anytxt: { online: true, message: "已连接" },
      }),
    )
    expect(rows.every((r) => r.status === "ready")).toBe(true)
    expect(rows.find((r) => r.key === "wps")!.detail).toContain("12.0")
  })
})

describe("wpsExportDegradeMessage", () => {
  it("WPS 可用且已开启收尾 → 不提示降级", () => {
    expect(wpsExportDegradeMessage(true, true)).toBeNull()
  })

  it("WPS 不可用时当面说明沿用原文件、不做收尾", () => {
    expect(wpsExportDegradeMessage(false, true)).toContain("沿用原导出文件")
    expect(wpsExportDegradeMessage(false, false)).toContain("不做 WPS 收尾")
  })
})
