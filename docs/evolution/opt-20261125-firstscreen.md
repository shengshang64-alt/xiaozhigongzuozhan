# 优化轮 · 首屏体积与首载重依赖拆解（2026-11-25）

> 轮次口径：本文件记为 **优化轮 `opt20261125-firstscreen`（非 loop 轮次）**，与 AGENTS.md 里
> 「2026-11-25 口径对齐（优化轮，非 loop 轮次）」同一处理方式。不推进 `_loop_state.json` 的 `round`／`history`，
> 原因是该账本 `round=83` 与 git 历史里的「R84/R85 记账」已存在漂移（backlog B47，需用户裁定以哪份为准），
> 本轮不去碰这个需要裁定的口径问题，只按实测记基线。

## 表头

| 项 | 内容 |
|---|---|
| 日期 | 2026-11-25（实测时间 01:35 前后） |
| 主题 | 首屏体积与首载重依赖拆解：切断首页对 echarts / zod 的静态依赖，内联字体改独立资源 |
| 门禁 1 `npx tsc -b` | **pass**，exit 0，输出 0 行 |
| 门禁 2 `vite build`（带 safe-delete 前缀） | **pass**，exit 0，`✓ built in 10.47s` |
| 门禁 3 `npx vitest run` | **pass**，`Test Files 543 passed | 3 skipped (546)`、`Tests 6186 passed | 11 skipped (6197)`、103.01s |
| 门禁 4 `npx eslint .` | **pass（未超预算）**，实测 102 error / 10 warning，与预算 102/10 逐字相等；`pnpm verify:eslint-budget` PASS |

## 结论先说（可当场核对的三组数字）

构建产物首屏（`dist/index.html` 声明的 18 个文件）实测：

| 指标 | 改前 | 改后 | 变化 |
|---|---|---|---|
| 首屏 raw | 814,900 B | 707,092 B | **−107,808 B（−13.2%）** |
| 首屏 gzip | 301,850 B | 219,505 B | **−82,345 B（−27.3%）** |
| `index-*.css` raw | 211,439 B | 103,627 B | −107,812 B（−51.0%） |
| `index-*.css` gzip | 100,515 B | 18,167 B | **−82,348 B（−81.9%）** |
| 首页路由 chunk 静态闭包 gzip | 488,625 B / 48 文件 | 236,223 B / 43 文件 | **−252,402 B（−51.7%）** |

> 复现命令：`node .scratch/measure-r2.mjs`（读 `dist/index.html` 的 assets 引用逐个 gzip，再对 `Home-*.js` 做静态 import BFS）。
> 改前数字取自 `.scratch/baseline.json`（同一脚本口径）。

方案第 67 行要求「首屏体积没有实测下降就回滚」——本组数字为当场实跑，下降成立，**不回滚**。

## 四个问题：问题 → 根因 → 修法 → 验证

### ① 首页为画两张小图，静态拖进整个 echarts 运行时

- **问题**：`Home-*.js` 的静态闭包里挂着 `echarts-vBJTbgrk.js`（572KB raw / 192KB gz），而首页只用到商机漏斗与胜负复盘两张卡。
- **根因**：[FunnelCard.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/home/FunnelCard.tsx)、
  [BidReviewCard.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/home/BidReviewCard.tsx)
  第 3–5 行静态 `import { EChart } from "@/components/common/EChart"`；而
  [EChart.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/common/EChart.tsx) 静态引
  [lib/echarts.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/lib/echarts.ts)。更隐蔽的一层：两张卡只需要色板常量，
  但色板与 `echarts/core` 的注册代码同文件，于是「读颜色」也等于「拉运行时」。
- **修法**：
  1. 新增 [chartTheme.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/lib/chartTheme.ts)，只装 `CHART_COLORS` / `FUNNEL_STAGE_COLORS` 纯常量，零 echarts 依赖；
     [echarts.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/lib/echarts.ts#L32-L34) 改为 `export { CHART_COLORS, FUNNEL_STAGE_COLORS } from "@/lib/chartTheme"`，
     既有 import 路径与取值逐字不变（其余 5 个消费点无需改动）。
  2. 两张卡的 `EChart` 改为 `lazy(() => import("@/components/common/EChart"))` + `Suspense`（
     [FunnelCard.tsx:10](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/home/FunnelCard.tsx#L10)、
     [BidReviewCard.tsx:8](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/home/BidReviewCard.tsx#L8)）。
     组件名 `FunnelCard` / `BidReviewCard` 与内部 `EChart` 用法不变，`homeTabs.test.ts` 的命名断言不受影响。
     空态与 loading 分支本来就不渲染 `EChart`，所以新用户首屏一次 echarts 请求都不发。
- **验证**：`node .scratch/chain.mjs src/pages/Home/index.tsx "echarts"` 改前命中、改后 no hits；
  闭包 gzip 488,625 → 236,223 B。浏览器实测首页漏斗画出 canvas 条形图（见下「浏览器实测」）。

### ② 首页状态文案把 zod schema 链拖进首屏

- **问题**：`Home-*.js > pptQuoteTypes-*.js > schemas-*.js`（zod 82KB raw / 23KB gz）——首页只是要用「编制中／生成中／已完成」几个字。
- **根因**：[activeWork.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/pages/Home/activeWork.ts) 原第 1–3 行
  从 `customerTypes` / `solutionTypes` / `pptQuoteTypes` 静态引入三张 `*_STATUS_LABEL`；这些 types 文件同时导出 zod schema（`deckSchema`、`jsonTolerant` 等），
  打进来的是整条校验链，不是三个字符串常量。
- **修法**：把三张表就地内联为 `Record<string,string>`
  （[activeWork.ts:84-103](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/pages/Home/activeWork.ts#L84-L103)），
  同时去掉对 `DocStatus` / `DeckStatus` 的类型断言（查表本身就是 `Record<string,string>`）。
  文案与各页原定义逐字一致，文件头注记了三个原址，改文案时三处需同步。
- **验证**：`node .scratch/chain.mjs src/pages/Home/index.tsx "zod"` 改前命中、改后 no hits；
  `activeWork.test.ts` 里「编制中」等断言仍绿（该文件 20 例全过）。

### ③ 4 段 base64 字体把 CSS 从 7KB 撑到 98KB gz

- **问题**：`index-*.css` raw 211,439 B / gz 100,515 B，其中 80,936 B 是 4 段内联 `data:font/woff2;base64`。
- **根因**：`src/index.css` 前 36 行把 Inter 400（latin / latin-ext）与 Roboto Mono 400（latin / latin-ext）以 base64 内联。
  woff2 本身已压缩，再 gzip 几乎零收益（实测单段 gz ≈ 自身字节），于是字体体积 1:1 计入首屏 CSS 关键路径，且无法单独缓存。
- **修法**：用 `.scratch/fontextract.mjs` 从 base64 还原真实字节，写盘为
  `src/assets/fonts/{inter,roboto-mono}-400-normal-{latin,latin-ext}.woff2`（35,000 / 23,664 / 9,592 / 12,680 B，magic 均 `774f4632`），
  `@font-face` 的 `src` 改为相对 `url("./assets/fonts/*.woff2")`（[index.css:10-34](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/index.css#L10-L34)），
  `unicode-range` 与 `font-display: swap` 原样保留。
- **验证**：构建后 `dist/assets` 出现 4 个带 hash 的 `.woff2`（合计 80,936 B），`dist/assets/index-*.css` 里 `base64` 出现次数为 **false**；
  CSS gzip 100,515 → 18,167 B。字体仍在 `unicode-range` 控制下按用字拉取。

### ④ 加两道守卫，防这类泄漏回潮

- **问题**：这类「为图省事加一条静态 import」的退化没有任何测试会说话——`onDemandHeavyLibs.test.ts` 只盯 docx/xlsx/pptxgenjs。
- **修法**：在 [onDemandHeavyLibs.test.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/lib/onDemandHeavyLibs.test.ts) 末尾复用现成的
  `findStaticReach` / `cachedStaticSpecs` 新增 2 例：
  「Home 路由壳静态不可达 echarts / zod」「入口 main.tsx 静态不可达 echarts」。
  该守卫本身是源码扫描型，沿用文件既有 `\r?\n` 友好正则（`(?:^|\n)[ \t]*`），不依赖行尾。
- **验证**：`npx vitest run src/lib/onDemandHeavyLibs.test.ts` 全绿；整包 6186 passed（+2 例即来自本条）。

## 浏览器实测（真实点开，不是读代码想象）

用本机 dev（`127.0.0.1:8000`，`start-local.cmd` 起的带 `/__pb` 代理那份）实点：

| 页面 | 结果 | 证据 |
|---|---|---|
| 工作台总览 `/` | **PASS** | 商机阶段分布画出 canvas（1474×240，主色 `rgb(14,124,153)` 24,568 px，5 个阶段条）；胜负复盘因「暂无已出结果的商机」走提示行而非空白；无 `vite-error-overlay`，控制台 0 error |
| 竞品分析 `/competitors` | **PASS** | 3 个 canvas 全部非空白（着色像素 20,249 / 5,709 / 8,308）；`document.title` = 竞品分析 · 小智工作站；0 error |
| 标书工作台 `/bid-workspace` | **PASS** | 页头「进行中 4 / 已归档 22 / 回收站 1，共 27 个项目」；首屏 4 张项目卡有真实数据（如「统一支付平台（GXLJ-C2026-F027 · 钦州市第一人民医院 · 预算 40.0 万，距开标 5 天）」）；0 error |
| PPT 与报价 `/ppt-quote` | **PASS** | 汇报 PPT 3 份、5 个子 Tab 齐全；0 error |

已知无害提示：`[ECharts] Specified grid.containLabel but no use(LegacyGridContainLabel)` 是 ECharts 5 的 log 级适配提示，非异常，不阻断渲染，本轮不处理（记入遗留项）。

## 用户怎么自己验（不用看代码）

1. 跑 `npm run build`（或带前缀的 `vite build`），看 `dist/assets` 里出现 4 个 `.woff2`，且 `index-*.css` 明显变小（200KB → 约 100KB）。
2. 打开首页，按 F12 看 Network：首屏不再自动下载 `echarts-*.js`；只有把「商机阶段分布」真的显示出图形时才会拉它。
3. 首页图表照常画出来（本次已实点确认），页面标题与文案没有任何变化。

## 遗留项

- `[ECharts] containLabel` 提示可选清理：注册 `LegacyGridContainLabel` 或改用 `grid.outerBounds`（涉及 7 个图表消费点，单独一轮做）。
- `schemas` 仍出现在 BidWorkspace / Knowledge / PptQuote 闭包里，原因尚未逐条追（本轮只处理首页，不做臆断）。
- 账本轮次漂移（B47）仍未裁定，本轮按「优化轮」记账，不推进 `round`。
- 作战方案第 1 轮（eslint 全量重构到位，102 error 分布：`useBidWorkspace.ts` 5e/8w、`useSolutionStudio.ts` 11e、`useCustomerManagement.ts` 9e…）尚未开始，建议作为下一轮。

## 下一轮建议

1. **第 1 轮 eslint 全量重构到位**（用户已选定口径）：按 React 推荐模式逐文件改，改一个跑一个文件的 vitest，基线只降不升。
2. 之后进入第 3 轮 UI 审计 + 标书工作台重构。
