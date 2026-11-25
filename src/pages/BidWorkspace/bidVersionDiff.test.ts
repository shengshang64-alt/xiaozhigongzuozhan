import { describe, expect, it } from "vitest"
import {
  CHANGE_KIND_LABEL,
  chapterDisplayTitle,
  chaptersFromPayload,
  chaptersOfSnapshot,
  changedChapters,
  diffBidVersions,
  diffNumbers,
  normalizeBodyText,
  valueChangedChapters,
  type ChapterDiff,
} from "./bidVersionDiff"

// 版本对比的行为锈死网：node_id 对齐 / 标题变更不误报增删 / 数字变化单独拎出 /
// 纯排版差异不误报 / 快照缺 chapters 不炸。
// 这几条是「改稿复盘」这件事的全部判据，任何一条退化都会让人工复核失效。

const ch = (over: Record<string, unknown> = {}) =>
  ({
    node_id: "n1",
    title: "技术方案",
    sections: ["总体架构"],
    content: "本方案采用微服务架构。",
    gen_status: "done",
    ...over,
  }) as never

const payload = (chapters: unknown[], extra: Record<string, unknown> = {}) => ({ chapters, ...extra })

describe("chaptersFromPayload", () => {
  it("正常取数组", () => {
    expect(chaptersFromPayload(payload([ch()]))).toHaveLength(1)
  })

  it("缺 chapters / 非数组 / payload 为 null 一律空数组（不抛错）", () => {
    expect(chaptersFromPayload(null)).toEqual([])
    expect(chaptersFromPayload(undefined)).toEqual([])
    expect(chaptersFromPayload({})).toEqual([])
    expect(chaptersFromPayload({ chapters: "nope" })).toEqual([])
    expect(chaptersFromPayload({ chapters: null })).toEqual([])
  })

  it("过滤掉没有 node_id 的脏记录", () => {
    const out = chaptersFromPayload(payload([ch(), { title: "无 id" }, null, 42]))
    expect(out).toHaveLength(1)
    expect(out[0].node_id).toBe("n1")
  })
})

describe("normalizeBodyText", () => {
  it("抹平换行风格与多余空白", () => {
    expect(normalizeBodyText("a\r\nb")).toBe("a\nb")
    expect(normalizeBodyText("a   b")).toBe("a b")
    expect(normalizeBodyText("  前后空白  ")).toBe("前后空白")
    expect(normalizeBodyText("行尾  \n下一行")).toBe("行尾\n下一行")
  })

  it("不抹标点差异（标点改动在标书里是实质改动）", () => {
    expect(normalizeBodyText("承诺工期为 30 天。")).not.toBe(normalizeBodyText("承诺工期为 30 天；"))
  })

  it("null/undefined 归一为空串", () => {
    expect(normalizeBodyText(null)).toBe("")
    expect(normalizeBodyText(undefined)).toBe("")
  })
})

describe("diffNumbers", () => {
  it("数字变了就报，带上下文", () => {
    const out = diffNumbers("承诺工期为 30 天，金额 100 万元", "承诺工期为 45 天，金额 100 万元")
    expect(out).toHaveLength(1)
    expect(out[0].before).toBe("30")
    expect(out[0].after).toBe("45")
    expect(out[0].context).toContain("45")
  })

  it("千分位归一后再比，1200000 与 1,200,000 算未变", () => {
    expect(diffNumbers("金额 1200000 元", "金额 1,200,000 元")).toEqual([])
  })

  it("新增数字（旧版没有）也报出来", () => {
    const out = diffNumbers("无金额", "预算 500 万元")
    expect(out.some((c) => c.after === "500")).toBe(true)
  })

  it("删除数字：kind=removed，after 为空串", () => {
    const out = diffNumbers("预算 500 万元", "无金额")
    expect(out.some((c) => c.before === "500" && c.after === "" && c.kind === "removed")).toBe(true)
  })

  it("两侧都没数字 → 空", () => {
    expect(diffNumbers("纯文字承诺", "另一段纯文字")).toEqual([])
  })

  it("最多报 20 条，防报告膨胀", () => {
    const before = Array.from({ length: 40 }, (_, i) => String(i)).join(" ")
    const after = Array.from({ length: 40 }, (_, i) => String(i + 1000)).join(" ")
    expect(diffNumbers(before, after)).toHaveLength(20)
  })

  // 回归：真实库「技术部分」章 8948 字 → 19841 字（页数补齐扩写）。
  // 旧实现按位配对，中段插入一个数字后全体错位，112 个数字被误报成「变化」，报告不可用。
  it("扩写（纯追加数字）不把原有数字误报成变化", () => {
    const before = "第1章 预算 500 万元，工期 30 天，质保 3 年"
    const after = "第1章 预算 500 万元，工期 30 天，质保 3 年。新增内容：并发 2000 用户、响应 2 秒、可用性 99.9%"
    const out = diffNumbers(before, after)
    // 原有 500/30/3 一个都不能被报成变化
    expect(out.filter((c) => ["500", "30", "3"].includes(c.before))).toEqual([])
    // 新增的 2000/2/99.9 要报出来
    expect(out.some((c) => c.after === "2000")).toBe(true)
    expect(out.some((c) => c.after === "99.9")).toBe(true)
  })

  it("真正的改值仍能报出（扩写 + 改值混合）", () => {
    const before = "工期 30 天，并发 500 用户"
    const after = "工期 45 天，并发 500 用户。新增可用性 99.9%"
    const out = diffNumbers(before, after)
    expect(out.some((c) => c.before === "30" && c.after === "45" && c.kind === "value")).toBe(true)
    // 未改的 500 不报
    expect(out.filter((c) => c.before === "500")).toEqual([])
  })

  it("分类正确：改值/新增/删除三种 kind 各自可辨", () => {
    const before = "甲 100 乙 200"
    const after = "甲 100 乙 999 丙 300"
    const out = diffNumbers(before, after)
    expect(out.some((c) => c.kind === "value" && c.before === "200" && c.after === "999")).toBe(true)
    expect(out.some((c) => c.kind === "added" && c.after === "300")).toBe(true)
    // 未动的 100 不出现
    expect(out.filter((c) => c.before === "100" || c.after === "100")).toEqual([])
  })

  // —— 以下三条来自真实库标定（2026-11-17）：「服务承诺函」4 版实测残留 5 处 / 3 处 / 2 处假改值，
  //    加入量级 + 结构性序号 + 邻域相似度三重过滤后降到 1 / 0 / 0，同时真实改值全部保留。

  it("真实改值必须报出（工期/预算/并发三项标定）", () => {
    expect(diffNumbers("承诺工期 30 天，质保 3 年", "承诺工期 45 天，质保 3 年").some((c) => c.kind === "value" && c.before === "30" && c.after === "45")).toBe(true)
    expect(diffNumbers("项目预算 500 万元", "项目预算 480 万元").some((c) => c.kind === "value" && c.before === "500" && c.after === "480")).toBe(true)
    expect(diffNumbers("并发 500 用户", "并发 800 用户").some((c) => c.kind === "value" && c.before === "500" && c.after === "800")).toBe(true)
  })

  it("结构性序号变动不报成业务改值（第6章→第199条）", () => {
    const out = diffNumbers("本项目按第6章要求执行", "本项目按第199条要求执行")
    expect(out.filter((c) => c.kind === "value")).toHaveLength(0)
  })

  it("跨句子错配不报成改值（不同语境里的两个数字）", () => {
    // 「每月巡检 8 次」与「详见第 1 条承诺」是两处无关内容，不该算 8→1 的改值
    const out = diffNumbers(
      "每月巡检 8 次并留存记录。服务团队配置齐全",
      "详见第 1 条承诺。服务团队配置齐全",
    )
    expect(out.filter((c) => c.kind === "value")).toHaveLength(0)
  })

  it("量级悬殊不配成改值（100 与 15000 不是同一指标）", () => {
    const out = diffNumbers("单次响应 100 元", "年度预算 15000 元")
    expect(out.filter((c) => c.kind === "value")).toHaveLength(0)
  })

  it("扩写量很大时报告条数仍受 20 条上限约束", () => {
    const before = "预算 100 万元"
    const after = "预算 100 万元" + Array.from({ length: 60 }, (_, i) => `，新增指标 ${i + 1}`).join("")
    expect(diffNumbers(before, after).length).toBeLessThanOrEqual(20)
  })
})

describe("diffBidVersions 章节对齐", () => {
  it("内容相同的章判未变", () => {
    const r = diffBidVersions({ label: "A", payload: payload([ch()]) }, { label: "B", payload: payload([ch()]) })
    expect(r.chapters[0].kind).toBe("unchanged")
    expect(r.summary.unchanged).toBe(1)
    expect(changedChapters(r)).toHaveLength(0)
  })

  it("改了正文 → modified，并算字数增减", () => {
    const r = diffBidVersions(
      { payload: payload([ch({ content: "短" })]) },
      { payload: payload([ch({ content: "这是一段明显更长的正文" })]) },
    )
    const d = r.chapters[0]
    expect(d.kind).toBe("modified")
    expect(d.charBefore).toBe(1)
    expect(d.charAfter).toBe(11)
    expect(d.charDelta).toBe(10)
  })

  it("只改标题 → modified 且带 titleBefore，不误报成「删一章+加一章」", () => {
    const r = diffBidVersions(
      { payload: payload([ch({ title: "旧标题" })]) },
      { payload: payload([ch({ title: "新标题" })]) },
    )
    expect(r.summary.added).toBe(0)
    expect(r.summary.removed).toBe(0)
    expect(r.summary.modified).toBe(1)
    expect(r.chapters[0].titleBefore).toBe("旧标题")
    expect(r.chapters[0].title).toBe("新标题")
  })

  it("纯排版差异（换行/空格）不算改动", () => {
    const r = diffBidVersions(
      { payload: payload([ch({ content: "第一句。\r\n第二句。" })]) },
      { payload: payload([ch({ content: "第一句。\n\n第二句。" })]) },
    )
    expect(r.chapters[0].kind).toBe("unchanged")
  })

  it("新增章节 → added，带预览", () => {
    const r = diffBidVersions(
      { payload: payload([ch()]) },
      { payload: payload([ch(), ch({ node_id: "n2", title: "售后承诺", content: "质保三年。" })]) },
    )
    const added = r.chapters.find((d) => d.kind === "added") as ChapterDiff
    expect(added.title).toBe("售后承诺")
    expect(added.preview).toContain("质保三年")
    expect(added.charAfter).toBe(5)
    expect(r.summary.added).toBe(1)
  })

  it("删除章节 → removed，charDelta 为负", () => {
    const r = diffBidVersions(
      { payload: payload([ch(), ch({ node_id: "n2", title: "将被删", content: "四字正文" })]) },
      { payload: payload([ch()]) },
    )
    const removed = r.chapters.find((d) => d.kind === "removed") as ChapterDiff
    expect(removed.title).toBe("将被删")
    expect(removed.charDelta).toBe(-4)
    expect(removed.sectionsRemoved).toEqual(["总体架构"])
    expect(r.summary.removed).toBe(1)
  })

  it("小节增删单独记录", () => {
    const r = diffBidVersions(
      { payload: payload([ch({ sections: ["甲", "乙"] })]) },
      { payload: payload([ch({ sections: ["乙", "丙"] })]) },
    )
    const d = r.chapters[0]
    expect(d.kind).toBe("modified")
    expect(d.sectionsAdded).toEqual(["丙"])
    expect(d.sectionsRemoved).toEqual(["甲"])
  })

  it("章归属变化（biz↔tech）算改动", () => {
    const r = diffBidVersions(
      { payload: payload([ch({ part: "tech" })]) },
      { payload: payload([ch({ part: "biz" })]) },
    )
    expect(r.chapters[0].kind).toBe("modified")
    expect(r.chapters[0].partBefore).toBe("tech")
    expect(r.chapters[0].partAfter).toBe("biz")
  })

  it("正文里数字变化 → 章标 modified 且 summary.withNumericChange 计数", () => {
    const r = diffBidVersions(
      { payload: payload([ch({ content: "工期 30 天" })]) },
      { payload: payload([ch({ content: "工期 45 天" })]) },
    )
    expect(r.summary.withNumericChange).toBe(1)
    expect(r.chapters[0].numericChanges[0]).toMatchObject({ before: "30", after: "45" })
  })

  it("一侧完全没有 chapters（如检查快照）→ 全量新增，不抛错", () => {
    const r = diffBidVersions({ payload: {} }, { payload: payload([ch()]) })
    expect(r.summary.added).toBe(1)
    expect(r.totalBefore).toBe(0)
    expect(r.totalAfter).toBe(1)
  })

  it("两侧都空 → 空报告", () => {
    const r = diffBidVersions({ payload: null }, { payload: null })
    expect(r.chapters).toEqual([])
    expect(r.summary).toMatchObject({ added: 0, removed: 0, modified: 0, unchanged: 0, totalCharDelta: 0 })
  })

  it("保留两侧标题与章数，供报告抬头展示", () => {
    const r = diffBidVersions(
      { label: "投标前", payload: payload([ch()]) },
      { label: "澄清后", payload: payload([ch(), ch({ node_id: "n2" })]) },
    )
    expect(r.labelBefore).toBe("投标前")
    expect(r.labelAfter).toBe("澄清后")
    expect(r.totalBefore).toBe(1)
    expect(r.totalAfter).toBe(2)
  })

  it("totalCharDelta 汇总所有章的字数增减", () => {
    const r = diffBidVersions(
      { payload: payload([ch({ node_id: "a", content: "一二" }), ch({ node_id: "b", content: "一二三" })]) },
      { payload: payload([ch({ node_id: "a", content: "一二三四" }), ch({ node_id: "b", content: "一" })]) },
    )
    // a: +2, b: -2
    expect(r.summary.totalCharDelta).toBe(0)
  })
})

describe("chaptersOfSnapshot 真实快照形态兼容", () => {
  // 这一组是本模块的「保命测试」：2026-11-17 实测真实库 200 条快照里 139 条是
  // 单章形态 {chapter_id,title,content}，不是 chapters 数组。若这里退化，
  // 「对比两版」在真实数据上会永远显示「没有章节正文」——功能看着在、实际全不可用。

  it("单章形态 {chapter_id,title,content} → 转成单元素章节数组", () => {
    const out = chaptersOfSnapshot({ chapter_id: "nmwip29q4us8evl", title: "巡检方案", content: "正文…" })
    expect(out).toHaveLength(1)
    expect(out[0].node_id).toBe("nmwip29q4us8evl")
    expect(out[0].title).toBe("巡检方案")
    expect(out[0].content).toBe("正文…")
  })

  it("chapters 数组形态原样沿用（优先于单章形态）", () => {
    const out = chaptersOfSnapshot({ chapters: [ch(), ch({ node_id: "n2" })], chapter_id: "ignored" })
    expect(out).toHaveLength(2)
  })

  it("chapter_id 为空/非字符串时不造章节", () => {
    expect(chaptersOfSnapshot({ chapter_id: "", title: "x", content: "y" })).toEqual([])
    expect(chaptersOfSnapshot({ chapter_id: 42, content: "y" })).toEqual([])
    expect(chaptersOfSnapshot({ title: "只有标题" })).toEqual([])
    expect(chaptersOfSnapshot(null)).toEqual([])
  })

  it("单章形态缺 content 也能取到身份（content 归一为空串）", () => {
    const out = chaptersOfSnapshot({ chapter_id: "id1", title: "空章" })
    expect(out).toHaveLength(1)
    expect(out[0].content).toBe("")
  })

  it("两版都是单章同一 id → 比得出 modified（真实主路径）", () => {
    const r = diffBidVersions(
      { label: "生成", payload: { chapter_id: "c1", title: "巡检方案", content: "每月巡检 1 次，工期 30 天" } },
      { label: "改写", payload: { chapter_id: "c1", title: "巡检方案", content: "每月巡检 2 次，工期 45 天" } },
    )
    expect(r.summary.modified).toBe(1)
    expect(r.chapters[0].numericChanges.length).toBeGreaterThan(0)
    expect(r.chapters[0].title).toBe("巡检方案")
  })

  it("两版 chapter_id 不同 → 拒绝对比并说明是不同章节（不报假的新增/删除）", () => {
    const r = diffBidVersions(
      { payload: { chapter_id: "c1", title: "甲", content: "甲正文" } },
      { payload: { chapter_id: "c2", title: "乙", content: "乙正文" } },
    )
    expect(r.blockedReason).toBeTruthy()
    expect(r.blockedReason).toContain("两个不同章节")
    expect(r.blockedReason).toContain("甲")
    expect(r.blockedReason).toContain("乙")
  })

  it("同一 chapter_id 的单章两版可对比（真实主路径）", () => {
    const r = diffBidVersions(
      { payload: { chapter_id: "c1", title: "巡检方案", content: "每月 1 次" } },
      { payload: { chapter_id: "c1", title: "巡检方案", content: "每月 2 次" } },
    )
    expect(r.blockedReason).toBeNull()
    expect(r.summary.modified).toBe(1)
  })

  it("一侧无正文 → 拒绝并说明选错了记录", () => {
    const r = diffBidVersions({ payload: { parse_report: {} } }, { payload: { chapter_id: "c1", content: "x" } })
    expect(r.blockedReason).toBeTruthy()
    expect(r.blockedReason).toContain("没有章节正文")
  })

  it("两侧都无正文 → 拒绝并说明", () => {
    const r = diffBidVersions({ payload: null }, { payload: {} })
    expect(r.blockedReason).toBeTruthy()
    expect(r.blockedReason).toContain("都没有章节正文")
  })

  it("全量 chapters 备份之间对比不设 blockedReason", () => {
    const r = diffBidVersions({ payload: payload([ch()]) }, { payload: payload([ch()]) })
    expect(r.blockedReason).toBeNull()
  })
})

describe("chapterDisplayTitle", () => {
  it("有 title 用 title", () => {
    expect(chapterDisplayTitle(ch({ title: "培训方案" }))).toBe("培训方案")
  })

  it("title 为空时退到正文首行（真实旧快照常见）", () => {
    const c = ch({ title: "", content: "第13章 巡检方案\n\n本章落实…" })
    expect(chapterDisplayTitle(c)).toBe("第13章 巡检方案")
  })

  it("首行过长截断到 40 字", () => {
    const c = ch({ title: "", content: "长".repeat(100) })
    expect(chapterDisplayTitle(c)).toHaveLength(40)
  })

  it("标题与正文都空 → 占位文案", () => {
    expect(chapterDisplayTitle(ch({ title: "", content: "" }))).toBe("（未命名章节）")
  })

  it("正文以空行开头时跳过空行取第一行有效文字", () => {
    expect(chapterDisplayTitle(ch({ title: "", content: "\n\n  真正首行  " }))).toBe("真正首行")
  })
})

describe("valueChangedChapters 只看改值", () => {
  it("纯扩写（只有新增数字）不算改值章", () => {
    const r = diffBidVersions(
      { payload: payload([ch({ content: "预算 500 万元" })]) },
      { payload: payload([ch({ content: "预算 500 万元，新增并发 2000 用户" })]) },
    )
    expect(valueChangedChapters(r)).toHaveLength(0)
  })

  it("改值章被单独挑出来", () => {
    const r = diffBidVersions(
      { payload: payload([ch({ node_id: "a", content: "工期 30 天" }), ch({ node_id: "b", content: "预算 500 万" })]) },
      { payload: payload([ch({ node_id: "a", content: "工期 45 天" }), ch({ node_id: "b", content: "预算 500 万，新增 3 人" })]) },
    )
    const hit = valueChangedChapters(r)
    expect(hit).toHaveLength(1)
    expect(hit[0].nodeId).toBe("a")
  })
})

describe("CHANGE_KIND_LABEL", () => {
  it("四类变更都有中文标签（UI 与导出共用）", () => {
    expect(CHANGE_KIND_LABEL).toEqual({ added: "新增", removed: "删除", modified: "修改", unchanged: "未变" })
  })
})
