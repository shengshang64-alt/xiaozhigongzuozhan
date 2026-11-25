// Z04 渲染器：冻结 payload（openbidkit.review-content/v1 快照）→ DOCX
// 边界：只消费 payload JSON，不读项目库、不做业务判断（门禁都在 Hook 端）。
// 形态防御：chapters/response_map 的键名按多候选兼容（历史 JSON 结构有差异）。
// v1 已知限制（登记于 z04-report）：format_settings 的精细排版（页边距/字号表）未对齐
//   浏览器 formatted 渲染；目录对照表（buildCatalogIndex）未纳入。二者按 golden 对照迭代。
import { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType } from "docx"

const FONT_BODY = { name: "DengXian", fallback: "Microsoft YaHei" }
const SIZE_BODY = 21 // half-points = 10.5pt
const SIZE_TITLE = 32 // 16pt

function run(text, opts = {}) {
  return new TextRun({ text: String(text ?? ""), size: SIZE_BODY, font: FONT_BODY, ...opts })
}

function para(text, opts = {}) {
  return new Paragraph({ spacing: { after: 120, line: 320 }, children: [run(text)], ...opts })
}

function title(text) {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 240 },
    children: [new TextRun({ text: String(text ?? ""), bold: true, size: SIZE_TITLE, font: FONT_BODY })],
  })
}

function cell(text, { bold = false } = {}) {
  return new TableCell({
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: [new Paragraph({ spacing: { after: 0 }, children: [run(text, { bold })] })],
  })
}

function table(rows) {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: rows.map(
      (r, ri) =>
        new TableRow({
          ...(ri === 0 ? { tableHeader: true } : {}),
          children: r.map((c, ci) => cell(c, { bold: ri === 0 && ci === 0 ? true : ri === 0 })),
        }),
    ),
  })
}

/** 章节数组防御性归一：兼容 content/body/text、title/name/chapter_title */
function normalizeChapters(payload) {
  const raw = Array.isArray(payload.bid_chapters) ? payload.bid_chapters : []
  return raw.map((c, i) => {
    const o = c && typeof c === "object" ? c : {}
    const title = o.title ?? o.chapter_title ?? o.name ?? `第${i + 1}章`
    const content = o.content ?? o.body ?? o.text ?? ""
    const part = o.part ?? ""
    return { index: i + 1, title: String(title), content: String(content), part: String(part) }
  })
}

/** 偏离行防御性归一：response_map.rows[] 的 clause_text/response_level/response_text 等 */
function normalizeDeviationRows(payload) {
  const rm = payload.response_map && typeof payload.response_map === "object" ? payload.response_map : null
  const raw = rm && Array.isArray(rm.rows) ? rm.rows : []
  return raw.map((r, i) => {
    const o = r && typeof r === "object" ? r : {}
    return {
      index: i + 1,
      clause: String(o.clause_text ?? o.clause ?? o.requirement_text ?? ""),
      level: String(o.response_level ?? o.level ?? o.deviation_type ?? ""),
      response: String(o.response_text ?? o.response ?? o.conclusion ?? ""),
    }
  })
}

function trailer(payload, kindLabel) {
  const hash = String(payload.content_hash || "").slice(0, 12)
  return new Paragraph({
    spacing: { before: 360 },
    children: [
      new TextRun({
        text: `〔版本溯源〕${kindLabel} · 内容哈希 ${hash} · 由正式导出执行器生成（需与审批记录一致）`,
        size: 16,
        color: "808080",
        font: FONT_BODY,
      }),
    ],
  })
}

/** 生成 DOCX Buffer。payload = 冻结快照；meta.content_hash/review_id 用于版本溯源行 */
export async function renderDocx(payload, job) {
  const kind = String(job.deliverable_type || "")
  const meta = {
    content_hash: job.content_hash || "",
    review_id: job.review_id || "",
  }
  const p = { ...payload, content_hash: meta.content_hash }
  const projName = String(p.project_name || "未命名项目")
  let children
  if (kind === "deviation_table") {
    const rows = normalizeDeviationRows(p)
    children = [
      title(`${projName} 技术/商务偏离表`),
      para(`共 ${rows.length} 条。本表由冻结内容生成；响应结论以复核通过版本为准。`),
      table([
        ["序号", "招标条款原文", "响应结论", "响应说明"],
        ...rows.map((r) => [String(r.index), r.clause, r.level, r.response || "—"]),
      ]),
      trailer(p, "偏离表"),
    ]
  } else {
    const chapters = normalizeChapters(p).filter((c) => c.content.trim() || c.part === "biz" || c.title)
    children = [
      title(`${projName} 投标文件`),
      para(
        [
          p.hospital ? `采购对象：${p.hospital}` : "",
          p.tender_no ? `项目编号：${p.tender_no}` : "",
          p.bid_open_date ? `开标时间：${p.bid_open_date}` : "",
        ]
          .filter(Boolean)
          .join("　｜　") || "（封面信息以复核通过版本为准）",
      ),
      ...chapters.flatMap((c) => [
        new Paragraph({
          spacing: { before: 240, after: 120 },
          children: [new TextRun({ text: `${c.index}. ${c.title}`, bold: true, size: 26, font: FONT_BODY })],
        }),
        ...String(c.content)
          .split(/\n+/)
          .filter((line) => line.trim())
          .map((line) => para(line.trim().replace(/^[-·•]\s*/, "· "))),
      ]),
      trailer(p, "投标正文"),
    ]
  }
  const doc = new Document({ sections: [{ properties: {}, children }] })
  return Packer.toBuffer(doc)
}
