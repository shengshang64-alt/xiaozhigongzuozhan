// ---------------------------------------------------------------------------
// 旧稿换装（sidecar，2026-12-01）
// 纯 OOXML：把已有 PPT 套到智业浅色母版。不调用 qa_zoe_remake.py，不走 COM 拼装。
// 日志只打页数与告警码，不打印页面标题或正文。
// ---------------------------------------------------------------------------

import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const MAX_SOURCE_BYTES = 80 * 1024 * 1024

export function scriptCandidates() {
  const here = dirname(fileURLToPath(import.meta.url))
  return [
    join(here, "pptRestyle.py"),
    join(here, "..", "scripts", "pptRestyle.py"),
  ]
}

export function findRestyleScript() {
  if (process.env.XIAOZHI_PPT_RESTYLE_SCRIPT) return process.env.XIAOZHI_PPT_RESTYLE_SCRIPT
  return scriptCandidates().find((p) => existsSync(p)) ?? null
}

export function templateCandidates() {
  const here = dirname(fileURLToPath(import.meta.url))
  return [
    process.env.XIAOZHI_PPT_ZOE_TEMPLATE,
    join(here, "..", "..", "..", "public", "ppt-templates", "zoe-light-internal.pptx"),
    join(here, "..", "..", "public", "ppt-templates", "zoe-light-internal.pptx"),
  ].filter(Boolean)
}

export function findZoeTemplate() {
  return templateCandidates().find((p) => existsSync(p)) ?? null
}

export function decodeBase64Pptx(b64) {
  const raw = String(b64 || "").replace(/^data:.*?;base64,/, "")
  if (!raw) return { ok: false, reason: "缺少源 PPT 数据" }
  let buf
  try {
    buf = Buffer.from(raw, "base64")
  } catch {
    return { ok: false, reason: "源 PPT 编码无法解析" }
  }
  if (buf.length < 1000) return { ok: false, reason: "源文件过短，不是有效的 pptx" }
  if (buf.length > MAX_SOURCE_BYTES) return { ok: false, reason: "源 PPT 超过 80MB 上限" }
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) return { ok: false, reason: "源文件不是有效的 pptx" }
  return { ok: true, bytes: buf }
}

function runPython(args, timeoutMs = 180_000) {
  return new Promise((resolve) => {
    const child = spawn("python", args, { windowsHide: true })
    const stdout = []
    const stderr = []
    const timer = setTimeout(() => {
      child.kill()
      resolve({ code: -1, stdout: "", stderr: "timeout" })
    }, timeoutMs)
    child.stdout.on("data", (c) => stdout.push(c))
    child.stderr.on("data", (c) => stderr.push(c))
    child.on("error", (e) => {
      clearTimeout(timer)
      resolve({ code: -1, stdout: "", stderr: e.message || "spawn error" })
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      resolve({
        code: code ?? -1,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      })
    })
  })
}

function parseJsonLine(stdout) {
  const text = String(stdout || "").trim()
  if (!text) return null
  const lines = text.split(/\r?\n/).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(lines[i])
    } catch {
      /* continue */
    }
  }
  return null
}

export function register({ route, readJson, send }) {
  route("GET", "/health/ppt-restyle", async (_req, res) => {
    const script = findRestyleScript()
    const template = findZoeTemplate()
    send(res, 200, {
      ok: Boolean(script),
      script: Boolean(script),
      template: Boolean(template),
      agendaCapacity: 5,
      reason: !script ? "未找到 pptRestyle.py" : !template ? "未找到内置智业浅色母版，请确认 public/ppt-templates 已发布。" : null,
    })
  })

  route("POST", "/ppt/restyle/inspect", async (req, res) => {
    const body = await readJson(req)
    const decoded = decodeBase64Pptx(body.sourceBase64)
    if (!decoded.ok) {
      send(res, 200, decoded)
      return
    }
    const script = findRestyleScript()
    if (!script) {
      send(res, 200, { ok: false, reason: "未找到换装脚本 pptRestyle.py" })
      return
    }
    const dir = mkdtempSync(join(tmpdir(), "ppt-restyle-"))
    try {
      const src = join(dir, "source.pptx")
      writeFileSync(src, decoded.bytes)
      const run = await runPython(["-u", script, "inspect", "--source", src], 60_000)
      const data = parseJsonLine(run.stdout)
      if (!data?.ok) {
        send(res, 200, { ok: false, reason: data?.reason || "解析旧稿失败" })
        return
      }
      send(res, 200, data)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  route("POST", "/ppt/restyle/apply", async (req, res) => {
    const body = await readJson(req, 200 * 1024 * 1024)
    const decoded = decodeBase64Pptx(body.sourceBase64)
    if (!decoded.ok) {
      send(res, 200, decoded)
      return
    }
    const script = findRestyleScript()
    if (!script) {
      send(res, 200, { ok: false, reason: "未找到换装脚本 pptRestyle.py" })
      return
    }
    const pages = Array.isArray(body.pages) ? body.pages : []
    if (!pages.length) {
      send(res, 200, { ok: false, reason: "请先确认每页角色后再生成换装稿" })
      return
    }
    const plan = { pages: pages.map((p) => ({ index: Number(p.index), role: String(p.role || "content") })) }
    const dir = mkdtempSync(join(tmpdir(), "ppt-restyle-"))
    try {
      const src = join(dir, "source.pptx")
      const planPath = join(dir, "plan.json")
      const out = join(dir, "out.pptx")
      writeFileSync(src, decoded.bytes)
      writeFileSync(planPath, JSON.stringify(plan), "utf8")
      const args = ["-u", script, "apply", "--source", src, "--plan", planPath, "--output", out]
      let template = findZoeTemplate()
      const custom = body.templateBase64 ? decodeBase64Pptx(body.templateBase64) : null
      if (custom?.ok) {
        const tpl = join(dir, "template.pptx")
        writeFileSync(tpl, custom.bytes)
        template = tpl
      }
      if (!template) {
        send(res, 200, { ok: false, reason: "找不到智业浅色母版，请先在公司模板步选择内置母版。" })
        return
      }
      args.push("--template", template)
      const run = await runPython(args, 180_000)
      const data = parseJsonLine(run.stdout)
      if (!data?.ok || !existsSync(out)) {
        send(res, 200, { ok: false, reason: data?.reason || "换装未能生成稿件" })
        return
      }
      const bytes = readFileSync(out)
      send(res, 200, {
        ok: true,
        outputPages: data.outputPages,
        sourcePages: data.sourcePages,
        skippedCount: data.skippedCount ?? 0,
        skipped: data.skipped ?? [],
        agendaCapacity: data.agendaCapacity ?? 5,
        pptxBase64: bytes.toString("base64"),
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
}
