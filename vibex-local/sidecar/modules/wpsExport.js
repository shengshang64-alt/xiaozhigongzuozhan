// ---------------------------------------------------------------------------
// PPT 导出后 WPS COM 收尾增强（sidecar 模块，2026-11-17，方案 C·C 线）
//
// 需求：「导出后用 WPS COM 做收尾增强，失败静默回退现有字节」。
//
// 定位（务实）：现有 OOXML 保真通道（前端 templateFidelity）已在生成期正确套用
//   智业母版版式，WPS 收尾**不重复套版式**，只做三件高价值的事：
//     ① 兼容性自检：用真实 WPS 引擎打开产物，确认可被 Office/WPS 正常解析；
//     ② 字体回退修正：缺失/占位中文字体统一回微软雅黑，避免方块字；
//     ③ 标准另存：WPS 重新写出 PPTX，完成一次真实排版，复杂对象（图表）保真。
//
// 为什么直接用 Python+COM 而不是 cli-anything-wps：
//   · CLI 的 impress 命令是「逐元素增删改」粒度，不适合整册收尾；
//   · CLI 底层也是这套 WPS COM（Kwpp.Application），直接调更可控、错误语义更清晰。
//
// 失败回退（核心约束）：任何一步失败都返回 ok:false + reason，由前端**沿用原字节**
//   交付——绝不因 WPS 收尾失败而阻断导出或产出一个更差的文件。
// ---------------------------------------------------------------------------

import { spawn } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const WPS_FINISH_PY = fileURLToPath(new URL("./wpsFinish.py", import.meta.url))
const WPS_PROBE_PY = fileURLToPath(new URL("./wpsProbe.py", import.meta.url))

/** 跑子进程并收集输出（带超时，防 WPS COM 卡死） */
function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(cmd, args, { windowsHide: true, ...opts })
    } catch (e) {
      resolve({ code: -1, stdout: "", stderr: String(e?.message ?? e) })
      return
    }
    let stdout = ""
    let stderr = ""
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL")
      } catch {
        /* ignore */
      }
    }, opts.timeoutMs ?? 90_000)
    child.stdout?.on("data", (d) => {
      stdout += String(d)
    })
    child.stderr?.on("data", (d) => {
      stderr += String(d)
    })
    child.on("error", (e) => {
      clearTimeout(timer)
      resolve({ code: -1, stdout, stderr: stderr + String(e?.message ?? e) })
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? -1, stdout, stderr })
    })
  })
}

/**
 * 对导出 pptx 字节做 WPS 收尾增强。纯函数式：进字节、出字节，不碰数据库。
 *
 * @param {Uint8Array} pptxBytes 导出 pptx 字节（OOXML 保真产物）
 * @returns {Promise<{ok:true, bytes:Uint8Array, slides:number, fixedFonts:number}
 *                 | {ok:false, reason:string}>}
 *   ok:false 时调用方**沿用原字节**（静默回退）。
 */
export async function wpsFinishDeck(pptxBytes) {
  if (!(pptxBytes instanceof Uint8Array) || pptxBytes.length < 1000) {
    return { ok: false, reason: "pptx_bytes_invalid" }
  }
  let dir = null
  try {
    dir = await mkdtemp(join(tmpdir(), "zx-wps-"))
    const inPath = join(dir, "in.pptx")
    const outPath = join(dir, "out.pptx")
    await writeFile(inPath, pptxBytes)

    const res = await run("python", [WPS_FINISH_PY, inPath, outPath], {
      timeoutMs: 90_000,
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
    })
    // 取最后一行 JSON（python 可能往 stdout 打了别的）
    const line = res.stdout.trim().split("\n").filter(Boolean).pop()
    let parsed = null
    try {
      parsed = JSON.parse(line)
    } catch {
      return { ok: false, reason: `wps_output_unparseable: ${res.stdout.slice(0, 200) || res.stderr.slice(0, 200)}` }
    }
    if (!parsed?.ok) return { ok: false, reason: String(parsed?.reason ?? `exit ${res.code}`) }

    const outBytes = await readFile(outPath)
    if (!outBytes?.length || outBytes.length < 1000) return { ok: false, reason: "wps_output_empty" }
    return { ok: true, bytes: new Uint8Array(outBytes), slides: Number(parsed.slides ?? 0), fixedFonts: Number(parsed.fixed_fonts ?? 0) }
  } catch (e) {
    return { ok: false, reason: `wps_finish_exception: ${e?.message ?? e}` }
  } finally {
    if (dir) {
      try {
        await rm(dir, { recursive: true, force: true })
      } catch {
        /* 临时目录清理失败不影响结果 */
      }
    }
  }
}

export function register({ route, readJson, send }) {
  /**
   * GET /health/wps — WPS COM 能力自检（前端据此决定是否提供"WPS 收尾增强"开关）
   * 做一次真实 Dispatch 探测（不打开文件），确认 WPS 可用。
   */
  route("GET", "/health/wps", async (_req, res) => {
    // 落盘脚本探测（内联 python -c 在 Windows 下受引号转义+控制台编码影响，
    // 实测会「明明 WPS 可用却报不可用」，故统一走 wpsProbe.py 文件版）
    const probe = await run("python", [WPS_PROBE_PY], {
      timeoutMs: 25_000,
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
    })
    const line = probe.stdout.trim().split("\n").filter(Boolean).pop()
    let data = { ok: false, version: null, reason: undefined }
    try {
      data = JSON.parse(line)
    } catch {
      /* 保持默认不可用；保留 stderr 摘要便于排查 */
      data = { ok: false, version: null, reason: (probe.stderr || probe.stdout).slice(0, 200) || "probe_output_unparseable" }
    }
    send(res, 200, {
      ok: Boolean(data.ok),
      version: data.version ?? null,
      hint: data.ok
        ? `WPS COM 可用（v${data.version}），导出后收尾增强可用`
        : `未检测到 WPS（Kwpp.Application）${data.reason ? `：${data.reason}` : ""}；导出后收尾增强不可用，将沿用原导出字节`,
    })
  })

  /**
   * POST /ppt/wps-finish
   *
   * 请求体：{ pptxBase64: string }
   * 响应（成功）：{ ok:true, pptxBase64, slides, fixedFonts }  —— 收尾后的新字节
   * 响应（失败）：{ ok:false, reason }                        —— 前端沿用原字节
   */
  route("POST", "/ppt/wps-finish", async (req, res) => {
    try {
      const body = await readJson(req, 120 * 1024 * 1024)
      const b64 = String(body.pptxBase64 || "")
      if (!b64) {
        send(res, 400, { ok: false, reason: "pptx_required" })
        return
      }
      const bytes = new Uint8Array(Buffer.from(b64, "base64"))
      const result = await wpsFinishDeck(bytes)
      if (!result.ok) {
        send(res, 200, { ok: false, reason: result.reason })
        return
      }
      send(res, 200, {
        ok: true,
        pptxBase64: Buffer.from(result.bytes).toString("base64"),
        slides: result.slides,
        fixedFonts: result.fixedFonts,
      })
    } catch (e) {
      send(res, 500, { ok: false, reason: String(e?.message ?? e) })
    }
  })
}
