// ---------------------------------------------------------------------------
// 售前共享库 · 场景文件目录与大纲匹配（2026-12-01）
//
// 主键是「拆好的场景文件」，不要把不同文件扁平成同一章节桶
//（例如不要把「优惠政策」并进 policy，也不要把「医院简介」和「医院介绍」合成一个概况）。
// 母版文件只当版式来源，不参与内容场景匹配。培训课件排除。
// ---------------------------------------------------------------------------

export const LIBRARY_REF_LIMIT = 3

export const EXCLUDED_FILE_NAMES = new Set(["2022023售前培训之PPT制作技巧分享.pptx"])

/** 母版 / 版式文件：不作为内容场景抽取。 */
export const TEMPLATE_SCENES = [
  { id: "template-official", filePrefix: "00-PPT模板", label: "官方角色页母版" },
  { id: "template-light", filePrefix: "ppt模板-浅色", label: "浅色模板" },
]

/**
 * 内容场景：一条记录对应一个文件，id / filePrefix 都不可合并。
 * exclusive 命中才算强信号；keywords 为辅助。不要用过短的「政策/架构/实施/现状」单字。
 */
export const CONTENT_SCENES = [
  {
    id: "01-policy-background",
    filePrefix: "01-政策背景",
    label: "政策背景",
    exclusive: ["政策背景", "政策依据", "政策要求", "上级文件", "国家政策", "行业政策"],
    keywords: ["政策文件", "文件依据"],
    kinds: [],
  },
  {
    id: "01-hospital-profile",
    filePrefix: "01医院简介",
    label: "医院简介、现状及分析",
    exclusive: ["医院简介", "现状及分析", "简介、现状", "医院简介与现状"],
    keywords: ["简介和现状"],
    kinds: [],
  },
  {
    id: "02-hospital-intro",
    filePrefix: "02-医院介绍",
    label: "医院介绍",
    exclusive: ["医院介绍"],
    keywords: ["医院概况", "医院基本情况"],
    kinds: [],
  },
  {
    id: "02-build-basis",
    filePrefix: "02建设依据",
    label: "建设依据、目标和架构",
    exclusive: ["建设依据", "目标和架构", "建设目标"],
    keywords: ["目标与架构", "依据和目标"],
    kinds: [],
  },
  {
    id: "03-overall-design",
    filePrefix: "03-总体设计",
    label: "总体设计",
    exclusive: ["总体设计"],
    keywords: ["设计思路", "总体方案设计"],
    kinds: [],
  },
  {
    id: "04-overall-architecture",
    filePrefix: "04-总体架构",
    label: "总体架构",
    exclusive: ["总体架构", "平台架构", "系统架构", "分层架构"],
    keywords: ["分三层", "技术架构"],
    kinds: ["architecture"],
  },
  {
    id: "05-status-analysis",
    filePrefix: "05-现状分析",
    label: "现状分析",
    exclusive: ["现状分析", "问题分析"],
    keywords: ["痛点分析", "差距分析"],
    kinds: [],
  },
  {
    id: "06-preferential-policy",
    filePrefix: "06-优惠政策",
    label: "优惠政策",
    exclusive: ["优惠政策", "扶持政策"],
    keywords: ["补贴政策", "资金支持", "政策优惠"],
    kinds: [],
  },
  {
    id: "07-local-cases",
    filePrefix: "07-地方案例",
    label: "地方案例",
    exclusive: ["地方案例", "建设案例"],
    keywords: ["标杆案例", "案例分享", "案例启示"],
    kinds: [],
  },
  {
    id: "08-team-intro",
    filePrefix: "08-人物介绍",
    label: "人物介绍",
    exclusive: ["人物介绍", "团队介绍"],
    keywords: ["专家团队", "项目团队", "人员组成"],
    kinds: [],
  },
  {
    id: "09-implementation",
    filePrefix: "09-实施规划",
    label: "实施规划",
    exclusive: ["实施规划", "实施路径", "分期落地"],
    keywords: ["分三期", "实施计划", "推进计划", "先试点后推广"],
    kinds: ["flow"],
  },
  {
    id: "11-rating-implementation",
    filePrefix: "11-评级实施",
    label: "评级实施",
    exclusive: ["评级实施", "等级评审", "等评实施"],
    keywords: ["等级保护实施", "评级路径", "评审实施"],
    kinds: [],
  },
  {
    id: "12-standard-reading",
    filePrefix: "12-标准解读",
    label: "标准解读",
    exclusive: ["标准解读", "条款解读"],
    keywords: ["标准规范", "规范解读", "标准条款"],
    kinds: [],
  },
]

const ALL_FILE_SCENES = [
  ...CONTENT_SCENES.map((s) => ({ ...s, kind: "content" })),
  ...TEMPLATE_SCENES.map((s) => ({ ...s, kind: "template" })),
]

export function isExcludedFile(fileName) {
  const name = String(fileName || "")
  return EXCLUDED_FILE_NAMES.has(name) || name.includes("售前培训之PPT制作技巧")
}

export function classifyFile(fileName) {
  const name = String(fileName || "")
  if (!name) return { kind: "other", sceneId: "other", sceneLabel: "其他", filePrefix: "" }
  if (isExcludedFile(name)) return { kind: "training", sceneId: "training", sceneLabel: "培训课件（已排除）", filePrefix: "" }
  for (const scene of ALL_FILE_SCENES) {
    if (name.startsWith(scene.filePrefix) || name.includes(scene.filePrefix)) {
      return { kind: scene.kind, sceneId: scene.id, sceneLabel: scene.label, filePrefix: scene.filePrefix }
    }
  }
  if (name.includes("模板")) return { kind: "template", sceneId: "template-other", sceneLabel: "模板页", filePrefix: "" }
  return { kind: "other", sceneId: "other", sceneLabel: "其他", filePrefix: "" }
}

function blobOf(query) {
  return `${query?.title ?? ""} ${query?.intent ?? ""}`
}

export function scoreScene(scene, query) {
  const blob = blobOf(query)
  let score = 0
  let exclusiveHit = false
  for (const k of scene.exclusive || []) {
    if (k && blob.includes(k)) {
      score += 8
      exclusiveHit = true
    }
  }
  for (const k of scene.keywords || []) {
    if (k && blob.includes(k)) score += 3
  }
  if (query?.kind && (scene.kinds || []).includes(query.kind)) score += 2
  return { score, exclusiveHit }
}

/**
 * 在已出现于索引中的内容场景里选一个。没有足够区分度时返回 null（由调用方标「缺现成页」）。
 */
export function pickContentScene(query, availableSceneIds) {
  const available = new Set(availableSceneIds)
  const kind = query?.kind
  if (kind === "cover" || kind === "agenda" || kind === "summary") {
    // 角色页默认不抽内容场景；只有标题明确命中时才配。
  }
  const ranked = []
  for (const scene of CONTENT_SCENES) {
    if (!available.has(scene.id)) continue
    const { score, exclusiveHit } = scoreScene(scene, query)
    if (score > 0) ranked.push({ scene, score, exclusiveHit })
  }
  ranked.sort((a, b) => b.score - a.score)
  const best = ranked[0]
  const second = ranked[1]
  if (!best || best.score < 3) return null
  // 两个场景都有强信号且分差很小：标缺页，不要猜。
  if (best.exclusiveHit && second?.exclusiveHit && best.score - second.score < 2) return null
  const distinctive = best.exclusiveHit || best.score - (second?.score ?? 0) >= 2
  if (!distinctive) return null
  return best.scene
}

function tokenize(text) {
  const raw = String(text || "")
  const parts = raw.split(/[\s,，。；;、:：/|]+/).map((s) => s.trim()).filter((s) => s.length >= 2)
  return [...new Set(parts)]
}

function layoutMatchesKind(layoutTag, kind) {
  if (!layoutTag || !kind) return false
  const map = {
    architecture: ["architecture"],
    flow: ["flow"],
    chart: ["chart", "kpi"],
    kpi: ["kpi", "chart"],
    table: ["table"],
  }
  return (map[kind] || []).includes(layoutTag)
}

export function scorePageInScene(page, query) {
  const title = String(query?.title || "")
  const pageTitle = String(page?.title || "")
  const blob = `${pageTitle} ${page?.excerpt ?? ""} ${page?.layoutTag ?? ""} ${page?.chapterLabel ?? ""}`
  let score = 0
  if (pageTitle && title && (title.includes(pageTitle) || pageTitle.includes(title))) score += 5
  for (const word of tokenize(`${title} ${query?.intent ?? ""}`)) {
    if (blob.includes(word)) score += 2
  }
  if (layoutMatchesKind(page?.layoutTag, query?.kind)) score += 3
  if (page?.role === "content") score += 1
  if (page?.role === "cover" || page?.role === "ending" || page?.role === "agenda") score -= 2
  return score
}

export function rankPagesInScene(pages, query, limit = LIBRARY_REF_LIMIT) {
  const cap = Math.min(LIBRARY_REF_LIMIT, Math.max(1, Number(limit) || LIBRARY_REF_LIMIT))
  return [...(pages || [])]
    .map((p) => ({ page: p, score: scorePageInScene(p, query) }))
    .sort((a, b) => b.score - a.score || (a.page.pageNo ?? 0) - (b.page.pageNo ?? 0))
    .slice(0, cap)
    .map((x) => x.page)
}

export function groupIndexByContentScene(indexPages) {
  const groups = new Map()
  for (const page of indexPages || []) {
    if (isExcludedFile(page?.fileName)) continue
    const info = classifyFile(page.fileName)
    if (info.kind !== "content") continue
    if (!groups.has(info.sceneId)) {
      groups.set(info.sceneId, { scene: CONTENT_SCENES.find((s) => s.id === info.sceneId), fileName: page.fileName, pages: [] })
    }
    groups.get(info.sceneId).pages.push(page)
  }
  return groups
}

/**
 * @param {{ id?: string, title?: string, intent?: string, kind?: string }[]} outline
 * @param {object[]} indexPages
 */
export function matchOutlinePages(outline, indexPages, limit = LIBRARY_REF_LIMIT) {
  const groups = groupIndexByContentScene(indexPages)
  const available = [...groups.keys()]
  return (outline || []).map((item, idx) => {
    const id = String(item?.id || `s${idx + 1}`)
    const scene = pickContentScene(item, available)
    if (!scene) {
      return { id, status: "missing", pages: [] }
    }
    const group = groups.get(scene.id)
    const pages = rankPagesInScene(group?.pages || [], item, limit)
    if (!pages.length) {
      return { id, status: "missing", sceneId: scene.id, sceneLabel: scene.label, fileName: group?.fileName, pages: [] }
    }
    return {
      id,
      status: "matched",
      sceneId: scene.id,
      sceneLabel: scene.label,
      fileName: group?.fileName || "",
      pages,
      activeRefPageId: pages[0].id,
    }
  })
}
