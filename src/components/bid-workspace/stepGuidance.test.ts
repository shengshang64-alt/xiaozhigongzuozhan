// P1：主流程「当前在哪一步 / 下一步做什么」的指引文案（纯函数）。
//
// 口径：
//   · 步骤名必须来自 PIPELINE_STEPS（不另写一套名字）；
//   · 只读既有产物（招标文本 / 解析报告 / 章节 / 偏离表 / 闸门），不改数据；
//   · 空态、未完成、已完成三类都要给出可执行的下一步，不留「自己去想」。
import { describe, expect, it } from "vitest"
import { stepGuidance, stepGuidanceLine } from "./stepGuidance"
import { PIPELINE_STEPS, type BidProjectRecord } from "@/pages/BidWorkspace/bidTypes"

const EMPTY = { bid_chapters: [], stage_gates: { gates: [] } } as unknown as BidProjectRecord

const LABEL = (s: number) => PIPELINE_STEPS.find((x) => x.step === s)?.label ?? ""

describe("stepGuidance：每一步都说清当前与下一步", () => {
  it("没有打开项目时也给第一步的下一步（不留空白）", () => {
    const g = stepGuidance(1, null)
    expect(g.doing).toContain("还没有打开投标项目")
    expect(g.next).toContain("导入招标文件")
    expect(g.tone).toBe("action")
  })

  it("所有步骤名都取自流程条（不漂移）", () => {
    for (const s of PIPELINE_STEPS) {
      expect(stepGuidance(s.step, EMPTY).stepLabel).toBe(s.label)
    }
  })

  it("第 1 步：没文本时提示先导入，有文本时指向解析", () => {
    expect(stepGuidance(1, EMPTY).tone).toBe("action")
    const withText = { ...EMPTY, tender_text: "第一章 招标公告" } as BidProjectRecord
    const g = stepGuidance(1, withText)
    expect(g.tone).toBe("ok")
    expect(g.next).toContain(LABEL(2))
  })

  it("第 3 步：确认大纲的下一步是正文，并说明已有正文不会被清空", () => {
    const withChapters = { ...EMPTY, bid_chapters: [{ node_id: "n1", title: "章", sections: [], content: "", gen_status: "pending" }] } as unknown as BidProjectRecord
    const g = stepGuidance(3, withChapters)
    expect(g.next).toContain(LABEL(4))
    expect(g.next).toContain("不会被确认大纲清空")
  })

  it("第 4 步：按真实完成章数给进度，未写完优先写完", () => {
    const half = {
      ...EMPTY,
      bid_chapters: [
        { node_id: "n1", title: "技术一", sections: [], content: "正文", gen_status: "done" },
        { node_id: "n2", title: "技术二", sections: [], content: "", gen_status: "pending" },
      ],
    } as unknown as BidProjectRecord
    const g = stepGuidance(4, half)
    expect(g.doing).toContain("1/2")
    expect(g.next).toContain("剩余 1 章")
    expect(g.tone).toBe("action")
  })

  it("第 4 步：商务骨架章不计入技术章进度", () => {
    const withBiz = {
      ...EMPTY,
      bid_chapters: [
        { node_id: "n1", title: "技术一", sections: [], content: "正文", gen_status: "done" },
        { node_id: "n2", title: "投标函", sections: [], content: "", gen_status: "pending", part: "biz" },
      ],
    } as unknown as BidProjectRecord
    const g = stepGuidance(4, withBiz)
    expect(g.doing).toContain("1/1")
    expect(g.tone).toBe("ok")
    expect(g.next).toContain(LABEL(5))
  })

  // P23：默认生成方式已从 verbatim（原文响应）改为 grounded（摘录正文原文），
  // 步骤指引这两处写死的旧口径会与偏离表面板当场打架；且「重新生成」会按当前正文
  // 整体重建 rows，手改行不保留，所以不能承诺「手改不被覆盖」。
  it("第 4 步与第 5 步都按 grounded 口径说默认生成方式", () => {
    const withChapters = { ...EMPTY, bid_chapters: [{ node_id: "n1", title: "章", sections: [], content: "正文", gen_status: "done" }] } as unknown as BidProjectRecord
    expect(stepGuidance(4, withChapters).next).toContain("摘录正文原文")
    expect(stepGuidance(4, withChapters).next).not.toContain("原文响应")
  })

  it("第 5 步：不再承诺「手改不被覆盖」，并说清重新生成会整体重算", () => {
    const withDev = {
      ...EMPTY,
      response_map: { rows: [{ clause_id: "c1", clause_text: "条款", response_level: "full", response_text: "响应" }] },
    } as unknown as BidProjectRecord
    const g = stepGuidance(5, withDev)
    expect(g.doing).toContain("摘录正文原文")
    expect(g.doing).not.toContain("手改不被覆盖")
    expect(g.doing).not.toContain("默认原文响应")
    expect(g.doing).toContain("重新生成会按当前正文整体重算")
  })

  it("第 6 步：闸门未确认时明确报数量并提示先处理", () => {
    const g = stepGuidance(6, EMPTY)
    expect(g.tone).toBe("warn")
    expect(g.next).toMatch(/还有 \d+ 个闸门未确认/)
  })

  it("第 7 步：导出之后的下一步是归档复盘，不是再回流程", () => {
    const g = stepGuidance(7, EMPTY)
    expect(g.next).toContain("归档复盘")
    expect(g.tone).toBe("ok")
  })

  it("一句话文案带步骤名与「下一步」，不出现英文/内部词", () => {
    const line = stepGuidanceLine(stepGuidance(4, EMPTY))
    expect(line).toContain("第 4 步")
    expect(line).toContain(LABEL(4))
    expect(line).toContain("下一步")
    expect(line).not.toMatch(/undefined|null|NaN/)
  })
})
