/**
 * R301：格式补丁合并必须「以当前项目配置为底」，不能以系统缺省为底。
 *
 * 实测事故：补链路 extractedToFields 的每个 apply 都以 DEFAULT_FORMAT_SETTINGS 起底
 * （`t.body = { ...(t.body ?? def.body), font: mapped }`），而 FormatSyncDialog /
 * DraftMergePanel 传进来的 patch 初值是 `{}` —— 于是「t.body ?? def.body」永远取默认。
 * 用户只勾选「正文行距」一项执行同步，首行缩进 / 对齐 / 其余五项标题就被静默重置成
 * 系统缺省（firstIndent 甚至不在可勾选项里，必然被重置为 2）。
 * 这就是「我调好的排版同步一次就变回去」的根因。
 */
import { describe, expect, it } from "vitest"
import { DEFAULT_FORMAT_SETTINGS, mergeFormatPatch, type FormatSettings } from "./bidTypes"

/** 用户已调好的项目配置：正文仿宋小四、首行缩进 2、两端对齐、行距 2 倍、3 级标题楷体 */
const USER_TUNED = {
  ...DEFAULT_FORMAT_SETTINGS,
  body: { font: "仿宋", size: "小四", firstIndent: 2, align: "justify", lineSpacing: "2倍" },
  heading: DEFAULT_FORMAT_SETTINGS.heading.map((h, i) =>
    i === 2 ? { font: "楷体", size: "四号", align: "center" } : h,
  ),
  margins: { top: 2.5, bottom: 2.5, left: 2.8, right: 2.6 },
} as FormatSettings

describe("mergeFormatPatch：只覆盖补丁里出现的字段", () => {
  it("只改正文行距时，首行缩进/对齐/字体全部保留", () => {
    const merged = mergeFormatPatch(USER_TUNED, { body: { lineSpacing: "1.5倍" } })
    const body = merged.body as FormatSettings["body"]
    expect(body.lineSpacing).toBe("1.5倍")
    // 这三项若被重置，正是旧实现在做的事
    expect(body.firstIndent).toBe(2)
    expect(body.align).toBe("justify")
    expect(body.font).toBe("仿宋")
    expect(body.size).toBe("小四")
  })

  it("只改 2 级标题时，其余 5 级标题保持当前项目值", () => {
    const merged = mergeFormatPatch(USER_TUNED, {
      heading: [{}, { font: "黑体", size: "三号", align: "left" }, {}, {}, {}, {}],
    })
    const heading = merged.heading as FormatSettings["heading"]
    expect(heading[1].font).toBe("黑体")
    // 3 级是用户调过的楷体，不能被默认的黑体覆盖
    expect(heading[2].font).toBe("楷体")
    expect(heading[2].align).toBe("center")
    expect(heading.length).toBe(6)
  })

  it("只改上边距时，其余三边保留", () => {
    const merged = mergeFormatPatch(USER_TUNED, { margins: { top: 3 } })
    const m = merged.margins as FormatSettings["margins"]
    expect(m.top).toBe(3)
    expect(m.left).toBeCloseTo(2.8, 5)
    expect(m.right).toBeCloseTo(2.6, 5)
  })

  it("只改表格边框时，表格内容字体保留", () => {
    const merged = mergeFormatPatch(USER_TUNED, { table: { border: "1pt" } })
    const t = merged.table as FormatSettings["table"]
    expect(t.border).toBe("1pt")
    expect(t.contentFont).toBe(USER_TUNED.table.contentFont)
  })

  it("顶层标量正常覆盖（纸张）", () => {
    const merged = mergeFormatPatch(USER_TUNED, { paper: "A3" })
    expect(merged.paper).toBe("A3")
  })

  it("当前项目没有配置时，以系统缺省为底（不报错）", () => {
    const merged = mergeFormatPatch(null, { body: { lineSpacing: "单倍" } })
    const body = merged.body as FormatSettings["body"]
    expect(body.lineSpacing).toBe("单倍")
    expect(body.font).toBe(DEFAULT_FORMAT_SETTINGS.body.font)
  })

  it("非法当前值不炸，回落到缺省后再合并", () => {
    const merged = mergeFormatPatch("garbage" as unknown as FormatSettings, { paper: "16K" })
    expect(merged.paper).toBe("16K")
    expect(merged.heading).toHaveLength(6)
  })

  it("空补丁 = 原样保留（幂等）", () => {
    const merged = mergeFormatPatch(USER_TUNED, {})
    const body = merged.body as FormatSettings["body"]
    expect(body).toEqual(USER_TUNED.body)
    expect(merged.paper).toBe(USER_TUNED.paper)
  })
})
