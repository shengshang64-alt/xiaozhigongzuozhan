// 正文编写页页顶「交卷结论」：把评分点与条款覆盖收成一句话，并分开注明口径。
import type { CoverageSummary } from "./clauseCoverageAudit"
import type { ScoreCheckup } from "./scoreCoverageCheckup"

export type DraftDeliveryConclusion = {
  /** 正文页检查是否暂无缺口（不等于第 6 步体检已通过） */
  clear: boolean
  headline: string
  notes: string[]
}

export function draftDeliveryConclusion(input: {
  writtenChapters: number
  totalChapters: number
  score: ScoreCheckup
  clauses: CoverageSummary
  uncoveredTechParams?: number
}): DraftDeliveryConclusion {
  const gaps: string[] = []
  const notes: string[] = []

  if (input.totalChapters <= 0) {
    return {
      clear: false,
      headline: "还不能交卷：尚未建章，请先在第 3 步确认大纲。",
      notes: [],
    }
  }

  const empty = Math.max(0, input.totalChapters - input.writtenChapters)
  if (empty > 0) {
    gaps.push(`还差 ${empty} 章正文未写（已写 ${input.writtenChapters}/${input.totalChapters} 章）`)
  }

  if (input.score.hasScoring) {
    notes.push(
      `评分点按大纲章节承接计：已落点 ${input.score.techLanded}/${input.score.techTotal} 分`,
    )
    if (input.score.techMissing > 0) {
      gaps.push(`评分点还差 ${input.score.techMissing} 分未落点`)
    }
  }

  if (input.clauses.total > 0) {
    notes.push(
      `条款覆盖按正文落点计：已响应 ${input.clauses.covered}/${input.clauses.total} 条`,
    )
    if (input.clauses.missing > 0) {
      gaps.push(`技术条款还有 ${input.clauses.missing} 条未响应`)
    } else if (input.clauses.weak > 0) {
      gaps.push(`技术条款还有 ${input.clauses.weak} 条待确认`)
    }
  }

  const uncovered = input.uncoveredTechParams ?? 0
  if (uncovered > 0) {
    gaps.push(`还有 ${uncovered} 项技术参数未进偏离表或大纲`)
  }

  if (gaps.length === 0) {
    return {
      clear: true,
      headline: "正文页检查暂无缺口，可以进入第 6 步交卷自查；是否能交卷以体检结果为准。",
      notes,
    }
  }

  return {
    clear: false,
    headline: `还差：${gaps.join("；")}。`,
    notes,
  }
}
