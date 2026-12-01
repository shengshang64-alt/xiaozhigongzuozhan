// ---------------------------------------------------------------------------
// 售前共享 PPT 库页级索引（sidecar，2026-12-01）
//
// 只读本机索引目录（默认 %LOCALAPPDATA%/xiaozhigongzuozhan/ppt-library-index），
// 不把原件或整页导出写入仓库。列表接口可按章节/版式/年份/关键词检索。
// 正文摘录只用于服务端检索，不写进日志。
// ---------------------------------------------------------------------------

import { spawn } from "node:child_process"
import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, extname, join, normalize, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { classifyFile, matchOutlinePages, LIBRARY_REF_LIMIT } from "./pptLibraryScenes.js"

const DEFAULT_REL = join("xiaozhigongzuozhan", "ppt-library-index")

export function defaultIndexDir() {
  if (process.env.XIAOZHI_PPT_LIBRARY_INDEX_DIR) return process.env.XIAOZHI_PPT_LIBRARY_INDEX_DIR
  const local = process.env.LOCALAPPDATA || join(process.env.USERPROFILE || "", "AppData", "Local")
  return join(local, DEFAULT_REL)
}

export function readIndex(indexDir = defaultIndexDir()) {
  const indexPath = join(indexDir, "slides_index.json")
  const statusPath = join(indexDir, "status.json")
  let status = null
  if (existsSync(statusPath)) {
    try {
      status = JSON.parse(readFileSync(statusPath, "utf8"))
    } catch {
      status = null
    }
  }
  if (!existsSync(indexPath)) {
    return { ok: false, reason: "共享库页级索引尚未建立。请先在本机运行 scripts/build-ppt-library-index.py。", status, pages: [], files: [] }
  }
  let data
  try {
    data = JSON.parse(readFileSync(indexPath, "utf8"))
  } catch {
    return { ok: false, reason: "索引文件无法解析，请重新运行索引脚本。", status, pages: [], files: [] }
  }
  const pages = Array.isArray(data.pages) ? data.pages : []
  const files = Array.isArray(data.files) ? data.files : []
  return {
    ok: true,
    reason: null,
    status: status ?? { state: "ready", pageCount: pages.length },
    builtAt: data.builtAt ?? null,
    pageCount: pages.length,
    fileCount: data.fileCount ?? files.filter((f) => !f.excluded).length,
    pages,
    files,
    indexDir,
    libraryDir: data.libraryDir ?? null,
  }
}

export function flagWarning(flags) {
  const set = new Set(flags ?? [])
  const msgs = []
  if (set.has("credential")) msgs.push("该页可能含资质或证书，选用时请核对是否过期，不要当作普通参考页直接使用。")
  if (set.has("person")) msgs.push("该页可能含人物信息，只借鉴版式与叙述结构，不要搬用姓名或联系方式。")
  if (set.has("org")) msgs.push("该页可能含机构或案例信息，只借鉴版式与叙述结构，不要搬用机构名或项目数据。")
  return msgs
}

/**
 * @param {object[]} pages
 * @param {{ q?: string, chapter?: string, layoutTag?: string, year?: number|string, role?: string, fileKind?: string, limit?: number }} query
 */
export function searchPages(pages, query = {}) {
  const q = String(query.q ?? "").trim().toLowerCase()
  const chapter = String(query.chapter ?? "").trim()
  const layoutTag = String(query.layoutTag ?? "").trim()
  const role = String(query.role ?? "").trim()
  const fileKind = String(query.fileKind ?? "").trim()
  const scene = String(query.scene ?? query.sceneId ?? "").trim()
  const yearRaw = query.year
  const year = yearRaw === "" || yearRaw == null ? null : Number(yearRaw)
  const limit = Math.min(200, Math.max(1, Number(query.limit) || 80))

  const hits = []
  for (const p of pages) {
    if (chapter && p.chapter !== chapter) continue
    if (layoutTag && p.layoutTag !== layoutTag) continue
    if (role && p.role !== role) continue
    if (fileKind && p.fileKind !== fileKind) continue
    if (scene) {
      const info = classifyFile(p.fileName)
      if (info.sceneId !== scene && p.fileName !== scene) continue
    }
    if (Number.isFinite(year) && p.year !== year) continue
    if (q) {
      const blob = `${p.title ?? ""} ${p.fileName ?? ""} ${p.chapterLabel ?? ""} ${p.layoutTag ?? ""} ${p.excerpt ?? ""}`.toLowerCase()
      if (!blob.includes(q)) continue
    }
    hits.push(p)
    if (hits.length >= limit) break
  }
  return hits
}

export function facetsOf(pages) {
  const count = (key) => {
    const map = new Map()
    for (const p of pages) {
      const v = p[key]
      if (v == null || v === "") continue
      map.set(v, (map.get(v) ?? 0) + 1)
    }
    return [...map.entries()].map(([value, n]) => ({ value, n })).sort((a, b) => b.n - a.n)
  }
  return {
    chapter: count("chapter").map((x) => {
      const sample = pages.find((p) => p.chapter === x.value)
      return { value: x.value, label: sample?.chapterLabel ?? x.value, n: x.n }
    }),
    layoutTag: count("layoutTag"),
    role: count("role"),
    year: count("year"),
    fileKind: count("fileKind"),
    scene: (() => {
      const map = new Map()
      for (const p of pages) {
        const info = classifyFile(p.fileName)
        if (info.kind !== "content") continue
        const cur = map.get(info.sceneId) ?? { value: info.sceneId, label: info.sceneLabel, fileName: p.fileName, n: 0 }
        cur.n += 1
        if (!cur.fileName && p.fileName) cur.fileName = p.fileName
        map.set(info.sceneId, cur)
      }
      return [...map.values()].sort((a, b) => b.n - a.n)
    })(),
  }
}

/** 列表对外字段：不含 excerpt，避免把大段原文送进前端日志。 */
export function toListItem(p) {
  const flags = Array.isArray(p.flags) ? p.flags : []
  const scene = classifyFile(p.fileName)
  return {
    id: p.id,
    fileName: p.fileName,
    pageNo: p.pageNo,
    title: p.title || `第 ${p.pageNo} 页`,
    chapter: p.chapter,
    chapterLabel: p.chapterLabel,
    sceneId: scene.sceneId,
    sceneLabel: scene.sceneLabel,
    sceneKind: scene.kind,
    fileKind: p.fileKind || scene.kind,
    role: p.role,
    layoutTag: p.layoutTag,
    year: p.year ?? null,
    flags,
    warnings: flagWarning(flags),
    hasThumb: Boolean(p.thumbRel),
  }
}

export function resolveThumbPath(indexDir, page) {
  const rel = String(page?.thumbRel ?? "").replace(/\\/g, "/")
  if (!rel || rel.includes("..")) return null
  if (!rel.startsWith("thumbs/")) return null
  const ext = extname(rel).toLowerCase()
  if (![".jpg", ".jpeg", ".png", ".webp"].includes(ext)) return null
  const abs = normalize(join(indexDir, rel))
  const root = normalize(indexDir) + sep
  if (!abs.toLowerCase().startsWith(root.toLowerCase())) return null
  if (!existsSync(abs)) return null
  if (!statSync(abs).isFile()) return null
  return abs
}

function scriptCandidates() {
  const here = dirname(fileURLToPath(import.meta.url))
  return [
    join(here, "..", "..", "..", "scripts", "build-ppt-library-index.py"),
    join(here, "..", "scripts", "build-ppt-library-index.py"),
  ]
}

export function findIndexerScript() {
  if (process.env.XIAOZHI_PPT_LIBRARY_INDEXER) return process.env.XIAOZHI_PPT_LIBRARY_INDEXER
  return scriptCandidates().find((p) => existsSync(p)) ?? null
}

export function register({ route, readJson, send }) {
  route("GET", "/health/ppt-library", async (_req, res) => {
    const idx = readIndex()
    send(res, 200, {
      ok: idx.ok,
      ready: Boolean(idx.ok && idx.pages.length),
      pageCount: idx.pageCount ?? 0,
      fileCount: idx.fileCount ?? 0,
      builtAt: idx.builtAt ?? null,
      state: idx.status?.state ?? (idx.ok ? "ready" : "missing"),
      reason: idx.ok ? null : idx.reason,
    })
  })

  route("GET", "/ppt/library-index", async (_req, res, ctx) => {
    const idx = readIndex()
    if (!idx.ok) {
      send(res, 200, { ok: false, reason: idx.reason, state: idx.status?.state ?? "missing", pages: [], facets: facetsOf([]), pageCount: 0 })
      return
    }
    const url = ctx?.url
    const query = {
      q: url?.searchParams.get("q") ?? "",
      chapter: url?.searchParams.get("chapter") ?? "",
      layoutTag: url?.searchParams.get("layoutTag") ?? "",
      year: url?.searchParams.get("year") ?? "",
      role: url?.searchParams.get("role") ?? "",
      fileKind: url?.searchParams.get("fileKind") ?? "",
      scene: url?.searchParams.get("scene") ?? url?.searchParams.get("sceneId") ?? "",
      limit: url?.searchParams.get("limit") ?? "",
    }
    const hits = searchPages(idx.pages, query)
    send(res, 200, {
      ok: true,
      state: idx.status?.state ?? "ready",
      builtAt: idx.builtAt,
      pageCount: idx.pageCount,
      fileCount: idx.fileCount,
      returned: hits.length,
      facets: facetsOf(idx.pages),
      pages: hits.map(toListItem),
    })
  })

  route("GET", "/ppt/library-thumb", async (_req, res, ctx) => {
    const id = String(ctx?.url?.searchParams.get("id") ?? "")
    if (!id) {
      send(res, 400, { ok: false, reason: "缺少 id" })
      return
    }
    const idx = readIndex()
    if (!idx.ok) {
      send(res, 404, { ok: false, reason: idx.reason })
      return
    }
    const page = idx.pages.find((p) => p.id === id)
    const abs = resolveThumbPath(idx.indexDir, page)
    if (!abs) {
      send(res, 404, { ok: false, reason: "没有这张缩略图" })
      return
    }
    const buf = readFileSync(abs)
    const ext = extname(abs).toLowerCase()
    const type = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : "image/png"
    send(res, 200, new Uint8Array(buf), { "Content-Type": type, "Cache-Control": "private, max-age=86400" })
  })

  route("POST", "/ppt/library-index/rebuild", async (_req, res) => {
    const script = findIndexerScript()
    if (!script) {
      send(res, 200, { ok: false, reason: "未找到 scripts/build-ppt-library-index.py，无法在服务内重建索引。" })
      return
    }
    const statusPath = join(defaultIndexDir(), "status.json")
    try {
      if (existsSync(statusPath)) {
        const st = JSON.parse(readFileSync(statusPath, "utf8"))
        if (st.state === "building") {
          send(res, 200, { ok: true, started: false, state: "building", reason: "索引正在重建，请稍后刷新。" })
          return
        }
      }
    } catch {
      /* ignore */
    }
    const child = spawn("python", [script], {
      windowsHide: true,
      detached: true,
      stdio: "ignore",
      env: process.env,
    })
    child.unref()
    send(res, 200, { ok: true, started: true, state: "building" })
  })

  route("POST", "/ppt/library-match", async (req, res) => {
    const idx = readIndex()
    if (!idx.ok) {
      send(res, 200, { ok: false, reason: idx.reason, results: [] })
      return
    }
    let body = {}
    try {
      body = typeof readJson === "function" ? await readJson(req) : {}
    } catch {
      body = {}
    }
    const outline = Array.isArray(body.pages) ? body.pages : []
    const limit = Number(body.limit) || LIBRARY_REF_LIMIT
    const results = matchOutlinePages(outline, idx.pages, limit).map((r) => ({
      id: r.id,
      status: r.status,
      sceneId: r.sceneId ?? null,
      sceneLabel: r.sceneLabel ?? null,
      fileName: r.fileName ?? null,
      activeRefPageId: r.activeRefPageId ?? null,
      pages: (r.pages || []).map(toListItem),
    }))
    send(res, 200, { ok: true, state: idx.status?.state ?? "ready", pageCount: idx.pageCount, results })
  })
}
