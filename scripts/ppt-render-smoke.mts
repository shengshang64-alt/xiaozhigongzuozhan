// 渲染冒烟（免模型）：当前 HEAD 的真实 PPT 导出链路，双通道各出一册。
//
// 为什么需要它：模型相关 E2E 依赖凭据，而导出/渲染链路的回归**不需要模型**——
// 纯函数构造合成册 → 真实 exportDeckPptx（现通道 + 保真通道）→ 人工用 LibreOffice
// 转 PDF/PNG 逐页查验。2026-11-21 实战战绩：抓到「映射通道表格页双重渲染」
// 与「无正文页 01— 占位卡」两个真问题（见 docs/迭代进展-第二轮-2026-11-21.md 第十四/十六场）。
//
// 用法：
//   npx tsx scripts/ppt-render-smoke.mts
// 产物（.scratch/ppt-smoke/，不入库）：
//   standard-channel.pptx / template-channel.pptx —— 双通道交付物字节
// 之后建议：soffice --headless --convert-to pdf *.pptx → PyMuPDF 转 PNG → 逐页查验。
// 注意：跑本脚本前 vite dev server 若在跑，需 vite.local.config.ts 已含 .scratch watcher 忽略
// （2026-11-21 起），否则 LibreOffice 的锁定临时文件会以 EBUSY 杀死 dev server。
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { exportDeckPptx } from "../src/pages/PptQuote/deckExports.ts"
import { parseTemplateOutline, recommendMapping } from "../src/pages/PptQuote/templateLayouts.ts"
import type { DeckRecord, Slide } from "../src/pages/PptQuote/pptQuoteTypes.ts"

mkdirSync(".scratch/ppt-smoke", { recursive: true })

const sl = (patch: Partial<Slide> & { id: string; title: string }): Slide => ({
  bullets: [],
  notes: "",
  ...patch,
})

const deck: DeckRecord = {
  id: "smoke-1",
  rh_user_id: "local-user",
  deck_name: "渲染冒烟-合成项目",
  deck_type: "presale",
  audience: "评审专家",
  duration_min: 15,
  material_ref: "",
  doc_status: "draft",
  created: "2026-11-21T00:00:00Z",
  updated: "2026-11-21T00:00:00Z",
  slides: [
    sl({ id: "s1", title: "区域医疗信息化平台建设方案", kind: "cover", bullets: [] }),
    sl({
      id: "s2",
      title: "平台总体架构：四层承载全院业务",
      kind: "architecture",
      bullets: [],
      figures: [
        {
          type: "architecture",
          title: "总体架构",
          layers: [
            { name: "业务层", modules: ["临床服务", "运营管理", "患者服务"], arrowLabel: "服务调用" },
            { name: "平台层", modules: ["集成平台", "主索引", "CDSS 辅助决策"] },
            { name: "数据层", modules: ["业务库", "数据仓", "ODS"] },
            { name: "基础设施层", modules: ["超融合", "备份", "安全设备"] },
          ],
          crossCutting: ["信息安全体系", "运维监控体系"],
        },
      ],
    }),
    sl({
      id: "s3",
      title: "分四期落地：先试点后推广",
      kind: "flow",
      bullets: [],
      figures: [
        {
          type: "flow",
          title: "实施路径",
          steps: [
            { name: "调研设计", desc: "3 周" },
            { name: "平台建设", desc: "5 个月" },
            { name: "试点上线", desc: "2 个月" },
            { name: "全面推广", desc: "4 个月" },
            { name: "验收移交", desc: "1 个月" },
          ],
        },
      ],
    }),
    sl({
      id: "s4",
      title: "现状与目标能力对照",
      kind: "table",
      bullets: [],
      figures: [
        {
          type: "table",
          title: "能力对照",
          columns: ["能力维度", "现状", "建设后"],
          rows: [
            ["电子病历", "4 级", "5 级"],
            ["互联互通", "未测评", "四级甲等"],
            ["数据标准", "三套字典并存", "统一主索引"],
          ],
        },
      ],
    }),
    sl({
      id: "s5",
      title: "建设目标是硬指标",
      kind: "kpi",
      bullets: [],
      kpi: [
        { value: "5 级", label: "电子病历应用水平" },
        { value: "四级甲等", label: "互联互通成熟度" },
        { value: "99.9%", label: "核心业务可用性" },
      ],
    }),
    sl({
      id: "s6",
      title: "质量保障：三道闸门",
      kind: "bullets",
      bullets: ["解析、生成、导出全程留痕可回溯", "条款逐条响应，禁止扩大范围", "知识库未覆盖如实标注"],
      notes: "验收口径与交付清单对齐",
    }),
    sl({ id: "s7", title: "谢谢聆听", kind: "summary", bullets: [] }),
  ],
}

function save(name: string, bytes: Uint8Array) {
  writeFileSync(`.scratch/ppt-smoke/${name}`, bytes)
  console.log(`written: ${name} (${bytes.length} bytes)`)
}

// ---- ① 现通道（无模板）：架构/流程/表格页走原生可编辑形状 ----
const path1 = await exportDeckPptx(deck, {
  skipDownload: true,
  onBytes: (b) => save("standard-channel.pptx", b),
})
console.log("standard channel ->", path1)

// ---- ② 保真通道（内置公司模板 + 按页型映射版式 + 原生图示） ----
const tpl = readFileSync("public/ppt-templates/zoe-light-internal.pptx")
const outline = parseTemplateOutline(new Uint8Array(tpl))
if (outline.failure) throw new Error(`模板解析失败：${outline.failure}`)
const mapping = recommendMapping(outline)
console.log("layoutMapping:", JSON.stringify(mapping))
const path2 = await exportDeckPptx(deck, {
  skipDownload: true,
  onBytes: (b) => save("template-channel.pptx", b),
  templateBytes: new Uint8Array(tpl),
  layoutMapping: mapping,
  onLayoutReport: (report) => {
    const noLayout = report.filter((r) => !r.layoutName)
    console.log(`layout report: ${report.length} pages, ${noLayout.length} without mapped layout`)
  },
})
console.log("template channel ->", path2)
console.log("SMOKE OK")
