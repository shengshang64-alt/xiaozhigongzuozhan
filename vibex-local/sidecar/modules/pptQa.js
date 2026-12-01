// ---------------------------------------------------------------------------
// PPT 导出后 QA 闸门（sidecar 模块，2026-11-17，方案 C·B 线）
//
// 需求：把 GordenPPTSkill v1.2.0 的「导出后 QA 门禁」接进现有 PPT 生成流程，
//   未通过 QA 不交付（用户已拍板：QA 默认硬闸门）。
//
// 为什么不直接子进程调 skill 的 qa_zoe_remake.py：
//   · skill 的 QA 面向「已有 PPT 重做」，入参要 source.pptx + output.pptx +
//     source_mapping_outline.json（python-pptx 模型），而本站是「从大纲生成」，
//     源即内存里的 deck JSON（无独立 source.pptx 文件）；
//   · 跨 Node(ESM)→Python 组装 plan + 落盘两个 pptx，脆且失败语义不可控；
//   · sidecar 已自带 fflate，且前端 templateFidelity.ts 的 OOXML 解析口径已被
//     渲染质检实测验证过。
// 因此把 skill 的四项核心 QA 口径**移植**为 sidecar 原生 Node 校验（见 pptQaChecks.js）：
//   ① 内容完整性  ② 母版版式  ③ 标题层级  ④ 目录结构
// 问题口径与前端 deckRenderCheck 的 RenderIssue 一致，可与渲染质检同一面板展示。
//
// 设计原则：
//   · 无状态：接收产出 pptx 字节 + deck JSON + 可选模板字节 → 返回结构化报告，不碰数据库
//   · 校验器在 pptQaChecks.js（纯函数），本文件只做解析与路由，便于单测
//   · 失败可降级：QA 自身异常返回明确原因（不假装通过），由前端决定放行与否
// ---------------------------------------------------------------------------

import { unzipSync, strFromU8 } from "fflate"
import { checkAgenda, checkContentIntegrity, checkDeliveryDiscipline, checkImageIntegrity, checkMasterLayout, checkTitleHierarchy } from "./pptQaChecks.js"

const SLIDE_RE = /^ppt\/slides\/slide(\d+)\.xml$/
const SLIDE_LAYOUT_TARGET_RE = /Target="[^"]*?(slideLayout\d+\.xml)"/

/**
 * 从 pptx 字节解析「每页纯文本行 + 每页引用的版式文件名」。只读、零副作用。
 *
 * @param {Uint8Array} bytes 产出 pptx 字节
 * @returns {{ok:true, slides:{texts:string[], layout:string|null, picCount:number}[], pageCount:number, mediaCount:number}
 *         | {ok:false, reason:string}}
 */
function parsePptx(bytes) {
  let entries
  try {
    entries = unzipSync(bytes)
  } catch {
    return { ok: false, reason: "产出文件不是有效的 pptx（zip 解不开）" }
  }
  const slideNames = Object.keys(entries)
    .filter((n) => SLIDE_RE.test(n))
    .sort((a, b) => Number(SLIDE_RE.exec(a)[1]) - Number(SLIDE_RE.exec(b)[1]))
  if (!slideNames.length) return { ok: false, reason: "产出 pptx 里没有页面（slides）" }

  const slides = []
  for (const name of slideNames) {
    const idx = Number(SLIDE_RE.exec(name)[1])
    const xml = strFromU8(entries[name])
    const texts = [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)]
      .map((m) => (m[1] ?? "").trim())
      .filter((t) => t.length > 0)
    const relName = `ppt/slides/_rels/slide${idx}.xml.rels`
    const relsXml = entries[relName] ? strFromU8(entries[relName]) : ""
    const layout = SLIDE_LAYOUT_TARGET_RE.exec(relsXml)?.[1] ?? null
    // 2026-11-17（图片完整性 QA）：统计该页图片元素数量（<p:pic> 块）
    const picCount = (xml.match(/<p:pic\b/g) ?? []).length
    slides.push({ texts, layout, picCount })
  }
  // 媒体部件数量（供「媒体短缺」兜底核对）
  const mediaCount = Object.keys(entries).filter((n) => /^ppt\/media\/[^/]+$/.test(n)).length
  return { ok: true, slides, pageCount: slides.length, mediaCount }
}

/**
 * 解析模板「拥有」的版式名集合（供母版版式校验，O(1) 查）。
 * 模板不是合法 pptx / 无版式时返回空集（调用方据此跳过或告警）。
 *
 * @param {Uint8Array} templateBytes
 * @returns {Set<string>}
 */
function parseTemplateLayouts(templateBytes) {
  if (!(templateBytes instanceof Uint8Array) || !templateBytes.length) return new Set()
  let entries
  try {
    entries = unzipSync(templateBytes)
  } catch {
    return new Set()
  }
  return new Set(
    Object.keys(entries)
      .filter((n) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(n))
      .map((n) => n.split("/").pop()),
  )
}

/**
 * QA 总入口（纯函数，供路由与单测共用）。
 *
 * @param {Uint8Array} pptxBytes 产出 pptx 字节（与交付给用户的一致）
 * @param {{deck?: object, templateBytes?: Uint8Array}} ctx
 *   deck: 当前打开的讲稿（内容完整性/目录对账数据源）
 *   templateBytes: 套用的模板字节（母版版式校验数据源；缺省跳过该项）
 * @returns {{ok:true, report: object} | {ok:false, reason: string}}
 */
export function qaPptx(pptxBytes, ctx = {}) {
  if (!(pptxBytes instanceof Uint8Array) || pptxBytes.length < 1000) {
    return { ok: false, reason: "PPTX 字节缺失或过短，无法做 QA" }
  }
  const parsed = parsePptx(pptxBytes)
  if (!parsed.ok) return { ok: false, reason: parsed.reason }

  const templateLayouts = parseTemplateLayouts(ctx.templateBytes)
  const delivery = checkDeliveryDiscipline(parsed)
  const all = [
    ...checkContentIntegrity(parsed, ctx.deck ?? {}),
    // 2026-11-17：图片完整性（对齐 skill qa_image_integrity，补上此前遗漏的一项）
    ...checkImageIntegrity(parsed, ctx.deck ?? {}),
    ...checkMasterLayout(parsed, templateLayouts),
    ...checkTitleHierarchy(parsed),
    ...checkAgenda(parsed, ctx.deck ?? {}),
    // 2026-12-01：反 AI 腔 / 占位清单，附加在既有 QA 之后，不替换
    ...delivery.issues,
  ]
  const errorCount = all.filter((i) => i.severity === "error").length
  const warnCount = all.filter((i) => i.severity === "warn").length
  return {
    ok: true,
    report: {
      pageCount: parsed.pageCount,
      issues: all,
      errorCount,
      warnCount,
      placeholderInventory: delivery.placeholderInventory,
      // 硬闸门口径：无 error 才算通过（warn 仍放行，由界面提示）
      pass: errorCount === 0,
    },
  }
}

export function register({ route, readJson, send }) {
  /** GET /health/qa — QA 能力自检（QA 是纯 Node 校验，sidecar 活着就能用） */
  route("GET", "/health/qa", async (_req, res) => {
    send(res, 200, {
      ok: true,
      engine: "native-ooxml",
      checks: ["content_integrity", "image_integrity", "master_layout", "title_hierarchy", "agenda", "delivery_discipline"],
    })
  })

  /**
   * POST /ppt/qa-check
   *
   * 请求体：
   *   pptxBase64: string            产出 pptx 字节（base64）
   *   templateBase64?: string       套用模板字节（base64，可选；缺省跳过母版版式校验）
   *   deck?: object                  当前讲稿（内容完整性/目录对账数据源）
   * 响应：{ ok, report?, reason? }   report 与渲染质检同口径
   */
  route("POST", "/ppt/qa-check", async (req, res) => {
    try {
      const body = await readJson(req, 120 * 1024 * 1024)
      const b64 = String(body.pptxBase64 || "")
      if (!b64) {
        send(res, 400, { ok: false, reason: "缺少 pptxBase64" })
        return
      }
      const bytes = Buffer.from(b64, "base64")
      const templateBytes = body.templateBase64 ? Buffer.from(String(body.templateBase64), "base64") : undefined
      const result = qaPptx(new Uint8Array(bytes), { deck: body.deck ?? {}, templateBytes })
      if (!result.ok) {
        send(res, 200, { ok: false, reason: result.reason })
        return
      }
      send(res, 200, { ok: true, report: result.report })
    } catch (e) {
      send(res, 500, { ok: false, reason: String(e?.message ?? e) })
    }
  })
}
