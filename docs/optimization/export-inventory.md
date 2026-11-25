# Z00 导出入口清单（export-inventory.md）

> 依据 Z00 要求枚举全部 `export*Docx / export*Pptx / export*Xlsx / saveAs / download` 业务导出入口，并按"正式（外发交付）/ 内部（分析留档）/ 内部工作材料"标注。行号为 2026-11-15 revision `43ae3f8` 快照，后续以符号定位为准。
> 全库 `saveAs(` 直连调用：0 处（全部经封装的下载工具）；入口函数即事实边界。

## 一、正式交付类（Z04 起收口为服务端执行器 + 独立复核）

| 入口函数 | 定义位置 | 调用方 | 内容 |
|---|---|---|---|
| `exportBidDocx` | `src/pages/BidWorkspace/bidFiles.ts:1311` | `useBidWorkspace.ts:9631,9805` | 投标正文 Word |
| `exportDeviationDocx` | `bidFiles.ts:2201` | `useBidWorkspace.ts:9671,9807`（UI 经 `exportDeviationWord` wrapper `useBidWorkspace.ts:9660` → `DeviationPanel.tsx:122`） | 技术/商务偏离表 Word |
| `exportTechParamDocx` | `bidFiles.ts:1407` | `useBidWorkspace.ts:9738` | 技术参数偏离表 Word |
| `exportPurchaseListDocx` | `bidFiles.ts:1440` | `useBidWorkspace.ts:9721` | 采购清单 Word |
| `exportAllDocs` | `src/pages/BidWorkspace/useBidWorkspace.ts:9794` | `BidWorkspacePage.tsx:1233` | 全套组卷（串行调用 bid/deviation/report 等；当前闸门=前端 `stage_gates`，Z03 起降级为 checklist） |
| `exportDeckPptx` | `src/pages/PptQuote/deckExports.ts:278` | `usePptQuote.ts`（`exportPptx` :1612） | PPT 成品（第八章双引擎整合对象） |
| `exportSpeechDocx` | `deckExports.ts:765` | PptQuote 页面 | 演讲稿 Word |
| `exportQuoteDocx` / `exportQuoteXlsx` | `src/pages/PptQuote/quoteExports.ts:203/92` | PptQuote 页面 | 报价单 Word/Excel |

## 二、内部分析类（不冒充正式审批，保留浏览器导出 + 水印/标识）

| 入口函数 | 定义位置 | 用途 |
|---|---|---|
| `exportReportDocx(kind)` | `bidFiles.ts:2054` | 解析报告/模拟评标等报告（kind 决定） |
| `exportTextAuditDocx` | `bidFiles.ts:2148` | 文字校验报告（`SubmissionCheckPanel.tsx:1150` 动态 import 调用） |

## 三、内部工作材料（xlsx/清单，暂不纳入正式门禁）

| 入口函数 | 定义位置 | 用途 |
|---|---|---|
| `exportProducts` | `src/pages/SolutionStudio/checklistExports.ts:60` | 建设清单产品表 |
| `exportTechParamsXlsx` | `checklistExports.ts:157` | 技术参数表 |
| `exportChecklistXlsx` | `checklistExports.ts:181` | 建设清单总表 |

## 四、Z05 前须关闭/收口的旁路清单

1. `useBidWorkspace.ts` 内六个正式 Word 入口全部为浏览器直出——Z04 逐类迁移服务端后逐个关闭。
2. `exportAllDocs` 的交卷闸门仅读前端项目状态——Z03 起 `stage_gates` 降级 checklist，正式全套走服务端。
3. `exportPptx`（`usePptQuote.ts:1612`）在公司正式配置下不得成为旁路——见第八章 Z15/Z18。
4. 报价单/演讲稿当前无复核要求——Z10 交付物矩阵纳入后统一处理。
5. 本清单以 `export` 前缀函数 + 调用方交叉验证得出；`clipboard/copy` 类与纯预览未计入。
