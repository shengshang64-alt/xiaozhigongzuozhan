/**
 * 主流程「当前在哪一步 / 下一步做什么」的一句话指引（P1，纯逻辑零 AI）。
 *
 * 为什么需要：七个步骤各自讲清楚了自己那屏，但用户从一份真实招标走到成稿，
 * 中间最常问的是「我现在该干哪件事、卡在哪」。原来这句话只在各处 toast 里零散出现，
 * 而且文案各写各的（与流程条名称漂移）。这里集中成一个纯函数：
 *   · 步骤名与「下一步」全部取自 PIPELINE_STEPS 同一真源；
 *   · 每一步的判断只看既有产物（招标文本 / 解析报告 / 章节 / 偏离表 / 闸门 / 归档），
 *     不新增状态、不改任何落库字段；
 *   · 结论分三档：可以往下走 / 先做本级这件事 / 本级已完成但有风险要看。
 */
import { PIPELINE_STEPS, hasDeviationRows, stepGateConfirmed, type BidProjectRecord } from "@/pages/BidWorkspace/bidTypes"

export type StepGuidanceTone = "ok" | "action" | "warn"

export type StepGuidance = {
  step: number
  /** 步骤名（取自 PIPELINE_STEPS） */
  stepLabel: string
  /** 一句话：这一步要做什么 */
  doing: string
  /** 一句话：下一步做什么（最后一步为「导出后归档复盘」） */
  next: string
  tone: StepGuidanceTone
}

function labelOf(step: number): string {
  return PIPELINE_STEPS.find((s) => s.step === step)?.label ?? "相关环节"
}

/** 有正文的技术章数（商务骨架章不计） */
function doneTechChapters(proj: BidProjectRecord | null): number {
  return (proj?.bid_chapters ?? []).filter((c) => c.part !== "biz" && (c.content ?? "").trim().length > 0).length
}

function techChapterCount(proj: BidProjectRecord | null): number {
  return (proj?.bid_chapters ?? []).filter((c) => c.part !== "biz").length
}

/**
 * 按当前步骤给出指引。proj 为空的空态也给出指引（第一步该做什么），不留空白。
 */
export function stepGuidance(step: number, proj: BidProjectRecord | null): StepGuidance {
  const stepLabel = labelOf(step)
  if (!proj) {
    return {
      step,
      stepLabel,
      doing: "还没有打开投标项目",
      next: "在投标列表打开一个项目，或新建项目后从第 1 步导入招标文件",
      tone: "action",
    }
  }
  switch (step) {
    case 1: {
      const hasText = (proj.tender_text ?? "").trim().length > 0
      return {
        step,
        stepLabel,
        doing: hasText ? "招标文件已导入" : "导入招标文件（docx/pdf/txt 或粘贴原文）",
        next: hasText ? `去「${labelOf(2)}」跑解析并逐条确认` : "先导入招标文件，才能解析",
        tone: hasText ? "ok" : "action",
      }
    }
    case 2: {
      const hasReport = !!proj.parse_report
      return {
        step,
        stepLabel,
        doing: hasReport ? "核对解析结果：编号条款 / 重点条款 / 废标 / 技术参数" : "还没有解析报告",
        next: hasReport ? `去「${labelOf(3)}」编制大纲（确认后才放行正文）` : "先跑解析，再逐条确认",
        tone: hasReport ? "ok" : "action",
      }
    }
    case 3: {
      const chapters = proj.bid_chapters ?? []
      const confirmed = stepGateConfirmed(3, proj.stage_gates) || chapters.length > 0
      return {
        step,
        stepLabel,
        doing: chapters.length
          // T2（2026-11-22）：标明数据来源——这里数的是章节清单（bid_chapters），
          // 与大纲树（草稿/已确认大纲）是两套字段，不标来源就会出现「同一大纲两个章数」
          ? `编制大纲与范围（章节清单已建 ${chapters.length} 章）`
          : "生成或导入大纲，选定商务/技术范围",
        next: confirmed
          ? `去「${labelOf(4)}」逐章生成正文（已有正文不会被确认大纲清空）`
          : "确认大纲后进入正文编写；确认前会先给出结构变更预览",
        tone: confirmed ? "ok" : "action",
      }
    }
    case 4: {
      const done = doneTechChapters(proj)
      const total = techChapterCount(proj)
      const partial = total > 0 && done < total
      return {
        step,
        stepLabel,
        doing: total ? `逐章生成与编辑正文（已完成 ${done}/${total} 章）` : "确认大纲后才会有章节清单",
        next: partial
          ? `先把剩余 ${total - done} 章写完；每章生成后看越界检查、知识库依据与条款覆盖`
          : `去「${labelOf(5)}」核对偏离表（默认摘录正文原文）与条款一对一`,
        tone: !total ? "action" : partial ? "action" : "ok",
      }
    }
    case 5: {
      const hasDev = hasDeviationRows(proj)
      return {
        step,
        stepLabel,
        doing: hasDev ? "核对偏离表与参数响应（默认摘录正文原文；重新生成会按当前正文整体重算）" : "还没有偏离表",
        next: hasDev ? `去「${labelOf(6)}」做交卷自查（闸门未过不能导出）` : "生成偏离表后再逐条核对",
        tone: hasDev ? "ok" : "action",
      }
    }
    case 6: {
      const gap = [1, 2, 3, 4, 5, 6, 7].filter((s) => s < 7 && !stepGateConfirmed(s, proj.stage_gates))
      return {
        step,
        stepLabel,
        doing: "查重 / 废标项 / 合规闸门；闸门全过才解锁导出",
        next: gap.length
          ? `还有 ${gap.length} 个闸门未确认（先处理未过项，再导出）`
          : `去「${labelOf(7)}」组卷导出`,
        tone: gap.length ? "warn" : "ok",
      }
    }
    case 7:
      return {
        step,
        stepLabel,
        doing: "组卷顺序 / 版式 / 清单 / 导出（导出前会跑结构自检）",
        next: "导出后归档复盘：回填中标结果，沉淀可复用表述到知识库",
        tone: "ok",
      }
    default:
      return { step, stepLabel, doing: "", next: "", tone: "ok" }
  }
}

/** 指引的一句话（界面直接展示，不拼英文/内部词） */
export function stepGuidanceLine(g: StepGuidance): string {
  const head = `第 ${g.step} 步 · ${g.stepLabel}`
  const tail = g.doing ? `：${g.doing}；下一步：${g.next}` : `：${g.next}`
  return `${head}${tail}`
}
