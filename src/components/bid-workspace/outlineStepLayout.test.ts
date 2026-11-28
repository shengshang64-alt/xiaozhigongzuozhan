// ③ 大纲编制 三栏结构守卫（UX-v2：prototype/bid/outline.html）
//
// 钉住三件事，防止后续回退成「两栏 + 中栏缺失」的塌陷布局：
//   ① 三栏齐全：左大纲树 / 中章节编辑 / 右评分点覆盖；
//   ② 中栏是真表单（标题可改 / 字数预算 / 评分点关联 / 子节清单），不是占位；
//   ③ 评分点关联读节点真标注（[响应:Rx]），字数预算读 chapterBudgets，不写演示值。
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const readSrc = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf-8")

const COMPOSE = readSrc("./ComposeStep.tsx")
const EDITOR = readSrc("./OutlineNodeEditor.tsx")
const TREE = readSrc("../solution-studio/OutlineTreeEditor.tsx")

describe("① 三栏齐全（原型 split--3col）", () => {
  it("网格是三栏：加宽左树与中、右栏齐高", () => {
    expect(COMPOSE).toContain("xl:grid-cols-[380px_minmax(0,1fr)_340px]")
    expect(COMPOSE).toContain("items-stretch")
    expect(COMPOSE).toContain("xl:h-[calc(100dvh-13rem)]")
  })

  it("中栏挂章节编辑 + 编号与层级，右栏挂评分点覆盖", () => {
    expect(COMPOSE).toContain("<OutlineNodeEditor")
    expect(COMPOSE).toContain("编号与层级")
    expect(COMPOSE).toContain("<ScoreCoverageRail")
    // 顺序：编辑器在评分点覆盖之前（左→中→右）
    expect(COMPOSE.indexOf("<OutlineNodeEditor")).toBeLessThan(COMPOSE.indexOf("<ScoreCoverageRail"))
  })
})

describe("② 中栏是真表单（不是占位）", () => {
  it("含章节标题输入 / 层级 / 字数预算 / 是否必写 / 关联评分点 / 子节清单", () => {
    for (const part of ["章节标题", "层级", "字数预算", "是否必写", "关联评分点", "子节"]) {
      expect(EDITOR.includes(part), `中栏缺字段：${part}`).toBe(true)
    }
  })

  it("标题改动接既有 onRename（即时生效，不另起写库通道）", () => {
    expect(EDITOR).toContain("onRename(node.id")
  })

  it("未选中节点时给空态而非空白页", () => {
    expect(EDITOR).toContain("在左侧大纲树里点选一章或一节")
  })
})

describe("③ 接真数据，不写演示值", () => {
  it("评分点关联读节点 description 的 [响应:Rx] 真标注", () => {
    expect(EDITOR).toContain("响应|Response")
    expect(EDITOR).toContain("responseCodesOf")
  })

  it("字数预算来自 chapterBudgets（不是硬编码演示数字）", () => {
    expect(COMPOSE).toContain("p.chapterBudgets[")
  })

  it("中栏不含原型演示值", () => {
    for (const fake of ["8,000", "2,600", "2,700", "缺 2", "缺 1"]) {
      expect(EDITOR.includes(fake), `中栏出现演示值：${fake}`).toBe(false)
    }
  })

  it("左树支持点选（未传 onSelect 时保持原行为）", () => {
    expect(TREE).toContain("selectedId")
    expect(TREE).toContain("onSelect")
  })
})


// --------------------------- P2（2026-11-28 目视评审）：空草稿态不得自称「大纲为空」 ---------------------------
// 实测问题：项目已有 5 章 22 节已确认大纲，右栏「编号与层级」按它统计且校验通过；
// 左树没有未确认草稿，却显示「0 章 · 0 节」+「大纲为空，点右上角「添加章」手动搭建」——
// 同屏两套互斥数字，人会以为大纲丢了去手动重建。
describe("P2 · 空草稿态不渲染「0 章 · 0 节」，文案指向「已确认大纲仍在」", () => {
  it("树头在 nodes 为空时不拼「章 · 节」统计", () => {
    expect(TREE).toContain("nodes.length === 0")
    expect(TREE).toMatch(/nodes\.length === 0[\s\S]{0,80}?description/)
  })

  it("空态文案可由调用侧覆盖，标书大纲页传「已确认大纲不受影响」", () => {
    expect(TREE).toContain("emptyHint")
    expect(COMPOSE).toContain('emptyHint={')
    expect(COMPOSE).toContain("已确认大纲不受影响")
  })
})

describe("④ 大纲树展示与生成/导入入口", () => {
  it("左树标题为「大纲树」，按商务/技术分组并撑满剩余高度", () => {
    expect(COMPOSE).toContain('heading="大纲树"')
    expect(COMPOSE).toContain("groupByPart")
    expect(COMPOSE).toContain("fillHeight")
  })

  it("方案编制页默认仍保留「方案大纲」与限高，以免误改另一屏", () => {
    expect(TREE).toContain('heading = "方案大纲"')
    expect(TREE).toContain("max-h-96")
  })

  it("生成入口改为「生成大纲」，生成前必选技术/商务/商务+技术", () => {
    expect(COMPOSE).toContain("生成大纲")
    expect(COMPOSE).toContain("商务+技术")
    expect(COMPOSE).toContain("生成范围（必选）")
    expect(COMPOSE).not.toContain("全新生成技术标大纲")
  })

  it("大纲页有真正可上传的「导入商务框架」入口，不做假的从模板分段控件", () => {
    expect(COMPOSE).toContain("<BizFrameworkPanel")
    expect(COMPOSE).toContain("导入商务框架")
    expect(COMPOSE).not.toContain("从模板（作为参考参与生成）")
  })

  it("条款覆盖不放在左树上方挤占高度", () => {
    const leftTree = COMPOSE.indexOf('heading="大纲树"')
    const coverageInOutline = COMPOSE.indexOf("<OutlineCoverage")
    const midEditor = COMPOSE.indexOf("<OutlineNodeEditor")
    expect(leftTree).toBeGreaterThan(0)
    // 大纲屏的覆盖块在中栏编辑器之前（移出左树）
    expect(coverageInOutline).toBeLessThan(midEditor)
    expect(coverageInOutline).toBeGreaterThan(COMPOSE.indexOf("条款覆盖移到中栏"))
  })
})

// --------------------------- T2（2026-11-22）：同一大纲四处章数一致 ---------------------------
// 页头/全纲校验/大纲树三处都必须走 countOutlineTree 递归口径（此前校验列表只数直接子节点，
// 同一大纲一处 3 节一处 17 节）；指引「已建 N 章」数的是章节清单，必须标来源「章节清单」。
describe("T2 · 大纲章/节计数单一口径", () => {
  it("全纲校验列表与大纲树头共用 countOutlineTree（单一真源）", () => {
    expect(COMPOSE).toContain("countOutlineTree(outlineTree)")
    expect(TREE).toContain("countOutlineTree(nodes)")
    // 页头徽标也是同一口径（F2 真页实测：页头 3 节与树内 22 节并存就是这里漏改）
    expect(COMPOSE).toContain("countOutlineTree(outlineTree)")
    expect(COMPOSE).not.toContain('outlineTree.reduce((s, n) => s + (n.children?.length ?? 0), 0)} 节')
  })

  it("递归口径：孙层也计入节数（与树头渲染一致）", async () => {
    const { countOutlineTree } = await import("@/pages/SolutionStudio/solutionTypes")
    const tree = [
      { id: "c1", title: "甲章", children: [{ id: "s1", title: "一节", children: [{ id: "g1", title: "孙层", children: [] }] }, { id: "s2", title: "二节", children: [] }] },
      { id: "c2", title: "乙章", children: [] },
    ]
    expect(countOutlineTree(tree)).toEqual({ chapters: 2, sections: 3 })
  })

  it("指引的章数标明来源（章节清单），不与大纲树混称", () => {
    const GUIDE = readSrc("./stepGuidance.ts")
    expect(GUIDE).toContain("章节清单已建 ${chapters.length} 章")
  })
})
