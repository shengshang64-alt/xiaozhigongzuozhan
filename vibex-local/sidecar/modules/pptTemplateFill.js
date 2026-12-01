// 共享库模版页：抽页填字并保留原图（2026-12-01）
import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { readIndex } from "./pptLibraryIndex.js"

const here = dirname(fileURLToPath(import.meta.url))

export function findFillScript() {
  const candidates = [join(here, "pptTemplateFill.py"), join(here, "..", "scripts", "pptTemplateFill.py")]
  return candidates.find((p) => existsSync(p)) || null
}

export function resolveLibraryFile(fileName, indexDir) {
  const idx = readIndex(indexDir)
  if (!idx.ok) return { ok: false, reason: idx.reason || "共享库索引不可用" }
  const name = String(fileName || "").trim()
  if (!name || name.includes("..") || name.includes("/") || name.includes("\\")) {
    return { ok: false, reason: "模版文件名不合法" }
  }
  const libraryDir = idx.libraryDir || (idx.status && idx.status.libraryDir) || ""
  // readIndex 当前返回未必带 libraryDir，回退到索引里的原始 payload
  let root = libraryDir
  if (!root) {
    try {
      const raw = JSON.parse(readFileSync(join(idx.indexDir, "slides_index.json"), "utf8"))
      root = raw.libraryDir || ""
    } catch {
      root = ""
    }
  }
  if (!root) return { ok: false, reason: "索引里没有共享库目录" }
  const full = join(root, name)
  if (!existsSync(full)) return { ok: false, reason: "共享库中找不到该模版文件" }
  return { ok: true, path: full }
}

function runPython(script, args, timeoutMs = 60_000) {
  return new Promise((resolve) => {
    const child = spawn("python", [script, ...args], { windowsHide: true })
    let out = ""
    let err = ""
    const timer = setTimeout(() => {
      child.kill()
      resolve({ ok: false, reason: "填模版超时" })
    }, timeoutMs)
    child.stdout.on("data", (c) => {
      out += c.toString()
    })
    child.stderr.on("data", (c) => {
      err += c.toString()
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      try {
        const data = JSON.parse(out || "{}")
        resolve(data)
      } catch {
        resolve({ ok: false, reason: err.trim() || `填模版脚本退出码 ${code}` })
      }
    })
  })
}

export async function fillLibraryPage({ fileName, pageNo, title, bullets, notes }) {
  const script = findFillScript()
  if (!script) return { ok: false, reason: "未找到填模版脚本" }
  const resolved = resolveLibraryFile(fileName)
  if (!resolved.ok) return resolved
  const dir = mkdtempSync(join(tmpdir(), "ppt-fill-"))
  const dest = join(dir, "filled.pptx")
  try {
    const result = await runPython(script, [
      "--src",
      resolved.path,
      "--page",
      String(pageNo),
      "--title",
      String(title || ""),
      "--bullets",
      JSON.stringify(Array.isArray(bullets) ? bullets : []),
      "--notes",
      String(notes || ""),
      "--dest",
      dest,
      "--keep-only",
    ])
    return result
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

export function register({ route, readJson, send }) {
  route("POST", "/ppt/library-fill-page", async (req, res) => {
    const body = (await readJson(req)) || {}
    const fileName = String(body.fileName || "").trim()
    const pageNo = Number(body.pageNo) || 0
    if (!fileName || pageNo < 1) {
      send(res, 200, { ok: false, reason: "请提供模版文件名和页码" })
      return
    }
    const result = await fillLibraryPage({
      fileName,
      pageNo,
      title: String(body.title || ""),
      bullets: Array.isArray(body.bullets) ? body.bullets.map((x) => String(x)) : [],
      notes: String(body.notes || ""),
    })
    if (result.ok && result.imageB64) {
      result.imageDataUrl = `data:image/png;base64,${result.imageB64}`
    }
    // 不把整份 pptx 打进常规日志；响应里保留 base64 供导出组装，密钥不会出现在这里
    send(res, 200, result)
  })
}
