// ---------------------------------------------------------------------------
// PPT QA · 纯校验器（2026-11-17，方案 C·B 线）
//
// 与 pptQa.js（路由层）分离：本文件只含纯函数校验器，Node 可直接单测，
// 不 import 路由上下文、不做 IO。问题口径与前端 deckRenderCheck 的 RenderIssue 一致。
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} QaIssue
 * @property {number} page 1 基页码（0 = 整册级问题）
 * @property {string} code 问题码（qa_* 前缀）
 * @property {"error"|"warn"} severity
 * @property {string} message
 */

/**
 * 文本归一化：与 skill qa_content_integrity 同口径（去全角空格/序号分隔符/全部空白）。
 *
 * 注意：只去「数字 + 顿号/句点 + 非数字」的**序号分隔符**（如「01、项目」→「01项目」），
 * 绝不能去小数点（「1.2 倍」→「1.2倍」，若误去小数点会让金额/比率归一化后误判一致）。
 * 故用「后顾数字 + 分隔符 + 前瞻非数字」双向限定。
 */
export function normalizeText(s) {
  return String(s ?? "")
    .replace(/　/g, " ")
    .replace(/(?<=\d)[、．.](?=\D)/g, "")
    .replace(/\s+/g, "")
    .trim()
}

/**
 * 统计产出里「目录页」的页数（用于定位内容页起始偏移）。
 *
 * 为什么必须动态统计（实测暴露的集成缺陷）：
 *   初版硬编码 contentOffset = 2（假定「封面 1 页 + 目录 1 页」）。但 A 线模板保真通道
 *   在目录条目超过模板卡位（智业模板真实 5 个卡位）时会**自动拆第二张目录页**。
 *   一旦拆页，内容页实际从第 4 页开始，硬编码的偏移会让所有内容页比对整体错位，
 *   误报「全部标题/内容丢失」（实测 6 项目录 → 23 个 error 误报，正确应为 0）。
 *
 * 判定口径：页面前 2 条文本里含「目录 / CONTENTS / agenda / toc」即视为目录页。
 * 只统计**开头连续**的目录页（正文中间的"目录"字样不算）。
 *
 * @param {{texts:string[]}[]} slides 产出页解析结果
 * @returns {number} 目录页数量（0 表示没有目录页）
 */
export function countAgendaPages(slides) {
  const isAgenda = (s) => {
    const head = (s.texts ?? []).slice(0, 2).map((t) => String(t).trim())
    return head.some((t) => /^(目录|contents|agenda|toc)$/i.test(t))
  }
  // 封面固定 1 页，目录从第 2 页起；只认开头连续的目录页
  let n = 0
  for (let i = 1; i < slides.length; i++) {
    if (!isAgenda(slides[i])) break
    n += 1
  }
  return n
}

/**
 * 图片完整性校验（对齐 skill `qa_image_integrity.py` 口径，2026-11-17 补齐）。
 *
 * skill 原口径：源 PPT 的业务图片默认全部必须保留；只有计划中显式授权的删除才可跳过；
 * 按「二进制摘要 + 几何 + 旋转 + 裁剪」匹配，覆盖「在不在」与「位置对不对」两件事。
 *
 * 本站的适配（源是 deck JSON 而非 source.pptx）：
 *   · 「期望图片」= deck.slides[i].image（真实配图 dataURL）或 figures（AI 图示，导出时转 PNG）
 *   · 「实际图片」= 产出页里的 `<p:pic>` 数量 + 媒体部件是否存在
 *   · 逐页核对：有期望图的页，产出页必须至少有 1 个 `p:pic`（在不在）
 *   · 全册核对：媒体部件（ppt/media/*）数量不得少于「有图页数」（防止 rels 指向空媒体）
 *
 * 为什么必须做这一项（实测风险）：保真通道的配图是「解析 base64 → 写媒体部件 →
 * 注入 p:pic → 加 rels」四步，任一步失败（base64 非法/扩展名不支持/rels 未写）都会
 * 出现**导出成功但图没了**——这是最坏的一类失败（静默丢内容），必须由 QA 拦住。
 *
 * @param {{slides:{picCount:number}[], mediaCount:number}} parsed 产出解析结果
 * @param {object} deck 当前讲稿
 * @returns {QaIssue[]}
 */
export function checkImageIntegrity(parsed, deck) {
  /** @type {QaIssue[]} */
  const issues = []
  const slides = Array.isArray(deck?.slides) ? deck.slides : []
  if (!slides.length) return issues

  // 期望有图的页（真实配图优先；无真实配图但有 figures 的页导出时也会转 PNG 插入）
  const expectImage = slides.map((s) => {
    const hasRealImage = typeof s?.image === "string" && s.image.trim().length > 0
    const hasFigures = Array.isArray(s?.figures) && s.figures.length > 0
    return hasRealImage || hasFigures
  })
  const expectedPages = expectImage.reduce((n, v) => n + (v ? 1 : 0), 0)
  if (expectedPages === 0) return issues // 整册无图：本项无意义

  // 内容页偏移动态（与内容完整性同口径，支持目录拆页）
  const agendaCount = countAgendaPages(parsed.slides)
  const contentOffset = 1 + agendaCount

  expectImage.forEach((want, i) => {
    if (!want) return
    const page = i + 1 + contentOffset
    const parsedSlide = parsed.slides[page - 1]
    if (!parsedSlide) return // 页不存在由内容完整性/页数对账负责，这里不重复报
    const pics = Number(parsedSlide.picCount ?? 0)
    if (pics <= 0) {
      issues.push({
        page,
        code: "qa_missing_image",
        severity: "error",
        message: `第 ${page} 页应含配图，但产出该页没有图片（图片注入失败，属静默丢内容）`,
      })
    }
  })

  // 媒体部件数量兜底：有图页数 > 媒体数 → 存在「p:pic 引用了不存在的媒体」风险
  const mediaCount = Number(parsed.mediaCount ?? 0)
  if (mediaCount > 0 && mediaCount < expectedPages) {
    issues.push({
      page: 0,
      code: "qa_media_shortage",
      severity: "warn",
      message: `产出媒体部件 ${mediaCount} 个，少于应有配图页数 ${expectedPages}（部分页可能共用图片，请人工核对）`,
    })
  }
  return issues
}

/**
 * 内容完整性校验：deck 期望文本逐条须在产出中出现；标题缺失 = error，正文缺失 = warn。
 *
 * @param {{slides:{texts:string[]}[], pageCount:number}} parsed parsePptx 的产物
 * @param {object} deck 当前讲稿
 * @returns {QaIssue[]}
 */
export function checkContentIntegrity(parsed, deck) {
  /** @type {QaIssue[]} */
  const issues = []
  const slides = Array.isArray(deck?.slides) ? deck.slides : []
  // 逐页映射：产出第 1 页 = 封面，随后 N 页目录（N 由实际产出统计，支持拆页），
  // 再往后是内容页（与 deck.slides 同序），最后一页 = 结尾。
  // 标题/正文必须在其所属内容页出现，而不是只在整册任意处出现——否则目录页会把
  // 缺失的内容页标题「补上」造成漏判（实测：删掉一页后标题仍因目录页出现而判通过）。
  const pageTexts = parsed.slides.map((s) => (s.texts ?? []).map(normalizeText).join("\n"))
  const agendaCount = countAgendaPages(parsed.slides)
  const contentOffset = 1 + agendaCount // 封面(1) + 目录(N)
  const contentIndexToPage = (i) => i + 1 + contentOffset
  // 兼容合页/异常结构：找不到映射页时退回「整册任意处」判定（降级，不误报）
  const pageTextOrAll = (i) => {
    const p = contentIndexToPage(i)
    return pageTexts[p - 1] ?? pageTexts.join("\n")
  }

  slides.forEach((s, i) => {
    const page = contentIndexToPage(i)
    const lines = []
    if (s.title && String(s.title).trim()) lines.push({ text: String(s.title).trim(), isTitle: true })
    for (const b of s.bullets ?? []) {
      if (b && String(b).trim()) lines.push({ text: String(b).trim(), isTitle: false })
    }
    if (s.chart?.categories?.length) {
      if (s.chart.title) lines.push({ text: String(s.chart.title).trim(), isTitle: false })
      s.chart.categories.forEach((c) => {
        if (c && String(c).trim()) lines.push({ text: String(c).trim(), isTitle: false })
      })
    }
    for (const k of s.kpi ?? []) {
      if (k?.value !== undefined) lines.push({ text: String(k.value).trim(), isTitle: false })
      if (k?.label) lines.push({ text: String(k.label).trim(), isTitle: false })
    }
    const tableFig = s.figures?.find((f) => f?.type === "table")
    if (tableFig?.type === "table") {
      for (const col of tableFig.columns ?? []) lines.push({ text: String(col).trim(), isTitle: false })
      for (const row of tableFig.rows ?? []) for (const cell of row) lines.push({ text: String(cell).trim(), isTitle: false })
    }

    const scopeText = pageTextOrAll(i)
    for (const ln of lines) {
      if (!scopeText.includes(normalizeText(ln.text))) {
        issues.push(
          ln.isTitle
            ? {
                page,
                code: "qa_missing_title",
                severity: "error",
                message: `第 ${page} 页标题「${ln.text.slice(0, 40)}」未在该页出现（标题丢失）`,
              }
            : {
                page,
                code: "qa_missing_text",
                severity: "error",
                message: `第 ${page} 页内容「${ln.text.slice(0, 40)}」未在该页出现（内容丢失）`,
              },
        )
      }
    }
  })
  return issues
}

/**
 * 母版版式校验：产出页引用的每个 slideLayout 必须来自套用的模板；命中外来版式 = error。
 * 未传 templateBytes 时返回空（跳过该项）。
 *
 * @param {{slides:{layout:string|null}[]}} parsed
 * @param {Set<string>} templateLayouts 模板拥有的版式名集合（来自 parseTemplateLayouts）
 * @returns {QaIssue[]}
 */
export function checkMasterLayout(parsed, templateLayouts) {
  /** @type {QaIssue[]} */
  const issues = []
  if (!(templateLayouts instanceof Set)) return issues
  if (!templateLayouts.size) {
    return [{ page: 0, code: "qa_bad_template", severity: "warn", message: "套用模板里没有 slideLayout，跳过母版版式校验" }]
  }
  parsed.slides.forEach((s, i) => {
    if (s.layout && !templateLayouts.has(s.layout)) {
      issues.push({
        page: i + 1,
        code: "qa_foreign_layout",
        severity: "error",
        message: `第 ${i + 1} 页使用了模板之外的版式「${s.layout}」（母版保真被破坏）`,
      })
    }
  })
  return issues
}

/**
 * 标题层级校验：产出每页必须有非空文字（有标题或正文承载）；空白页 = error。
 *
 * @param {{slides:{texts:string[]}[]}} parsed
 * @returns {QaIssue[]}
 */
export function checkTitleHierarchy(parsed) {
  /** @type {QaIssue[]} */
  const issues = []
  parsed.slides.forEach((s, i) => {
    const hasText = s.texts.some((t) => normalizeText(t).length >= 2)
    if (!hasText) {
      issues.push({ page: i + 1, code: "qa_blank_slide", severity: "error", message: `第 ${i + 1} 页没有任何文字内容（空白页）` })
    }
  })
  return issues
}

/**
 * 目录结构校验：产出页数 ≈ 封面 + 目录(N 页，支持拆页) + 内容 + 结尾；偏差 >1 = warn。
 *
 * 目录页数按**实际产出**统计（`countAgendaPages`），不再硬编码 1 页——
 * A 线模板保真通道在条目超模板卡位时会拆第二张目录页，硬编码 1 会让页数对账误警。
 *
 * @param {{pageCount:number, slides?:{texts:string[]}[]}} parsed
 * @param {object} deck
 * @returns {QaIssue[]}
 */
export function checkAgenda(parsed, deck) {
  /** @type {QaIssue[]} */
  const issues = []
  const deckSlides = Array.isArray(deck?.slides) ? deck.slides.length : 0
  if (deckSlides === 0) return issues
  // 目录页数：优先用产出实际统计；无 slides 解析结果时退回 1 页
  const agendaCount = Array.isArray(parsed.slides) ? countAgendaPages(parsed.slides) : 1
  const effectiveAgenda = Math.max(1, agendaCount)
  const expect = deckSlides + 2 + effectiveAgenda // 封面 + 目录(N) + 内容 + 结尾
  if (Math.abs(parsed.pageCount - expect) > 1) {
    issues.push({
      page: 0,
      code: "qa_page_count_mismatch",
      severity: "warn",
      message: `产出 ${parsed.pageCount} 页，与预期约 ${expect} 页（封面+目录${effectiveAgenda > 1 ? `×${effectiveAgenda}` : ""}+${deckSlides}内容+结尾）不符，请人工核对是否拆页/合并`,
    })
  }
  return issues
}

/**
 * 交付纪律附加检查（2026-12-01）：移植 ppt-studio `ppt_audit.py` 的
 * 「反 AI 腔 / 禁用词 / 占位残留」口径。只追加，不替换既有内容/图片/母版/目录 QA。
 *
 * 占位「不出清单不交付」：每条残留占位都记入 issues，并汇总 placeholderInventory，
 * 前端必须把清单展示出来；severity=error，硬闸门阻断导出。
 */
export const BANNED_AI_PHRASES = Object.freeze([
  "话术",
  "赋能",
  "抓手",
  "颗粒度",
  "底层逻辑",
  "全方位",
  "一站式",
  "匠心",
  "经得起",
  "可查可看可量",
  "不是模板里的",
  "一句顶一万",
  "闭环思维",
  "组合拳",
  "护城河",
])

/** 与 ppt_audit.py 的 PLACEHOLDER_RE 同口径 */
export const PLACEHOLDER_RE = /【待补[^】]*】|\bTODO\b|\bXX+\b|待补充|待确认数据/g

/**
 * @param {{slides?: {texts?: string[]}[]}} parsed
 * @returns {{issues: QaIssue[], placeholderInventory: {page:number, text:string}[]}}
 */
export function checkDeliveryDiscipline(parsed) {
  /** @type {QaIssue[]} */
  const issues = []
  /** @type {{page:number, text:string}[]} */
  const placeholderInventory = []
  const slides = Array.isArray(parsed?.slides) ? parsed.slides : []
  slides.forEach((s, i) => {
    const page = i + 1
    const body = (s?.texts ?? []).map((t) => String(t)).join("")
    if (!body) return
    for (const phrase of BANNED_AI_PHRASES) {
      if (body.includes(phrase)) {
        issues.push({
          page,
          code: "qa_banned_phrase",
          severity: "error",
          message: `第 ${page} 页命中禁用词「${phrase}」（反 AI 腔，须改写后才能交付）`,
        })
      }
    }
    const re = new RegExp(PLACEHOLDER_RE.source, PLACEHOLDER_RE.flags)
    const seen = new Set()
    let m
    while ((m = re.exec(body))) {
      const text = m[0]
      const key = `${page}:${text}`
      if (seen.has(key)) continue
      seen.add(key)
      placeholderInventory.push({ page, text })
      issues.push({
        page,
        code: "qa_placeholder_leftover",
        severity: "error",
        message: `第 ${page} 页残留占位「${text}」，须补齐后才能交付（占位清单见报告）`,
      })
    }
  })
  return { issues, placeholderInventory }
}
