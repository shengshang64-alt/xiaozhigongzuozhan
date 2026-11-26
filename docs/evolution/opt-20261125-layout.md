# 优化轮 · 排版/布局/操作流全局突破（第 4 轮）

> 轮次口径：本文件记为 **优化轮 `opt20261125-layout`（非 loop 轮次）**，处理方式与
> `opt-20261125-eslint` / `opt-20261125-firstscreen` / `opt-20261125-ui` 一致：
> 不推进 `_loop_state.json` 的 `round`（保持 `round=83`）与 `history`。
> 原因是账本 `round` 与 `.loop/ledger.json` 的漂移仍待用户裁定（backlog B47），本轮不碰这个需要裁定的口径问题。

## 表头

| 项 | 内容 |
|---|---|
| 日期 | 2026-11-26（实测时间 16:15–16:45） |
| 主题 | 把第 3 轮设计语言推广到方案工作室 / PPT 报价页 + 新建方案操作流步数突破 |
| 上游规格 | [ui-audit-20261125.md](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/docs/evolution/ui-audit-20261125.md)、[opt-20261125-ui.md](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/docs/evolution/opt-20261125-ui.md) |
| 门禁 1 `npx tsc -b` | **pass**，`TSC_EXIT=0` |
| 门禁 2 `vite build`（带 `CODEBUDDY_SAFE_DELETE_BULK_THRESHOLD=100000` 前缀） | **pass**，`BUILD_EXIT=0`，`✓ built in 8.34s` |
| 门禁 3 `npx vitest run` | **pass**，`Test Files 543 passed \| 3 skipped (546)`、`Tests 6186 passed \| 11 skipped (6197)`、129.39s |
| 门禁 4 `npx eslint .` | **pass（0 error / 0 warning）**，`ESLINT_EXIT=0`；`verify-eslint-budget` → `✓ 口径同源：预算 0 = eslintBaseline 0 = gatesBaseline.eslint 0`、`PASS`、`VERIFY_EXIT=0` |
| 业务流 | 方案：新建 → 关联清单 → 骨架 → 确认 → 进编辑器（真实落库）；PPT/报价：列表 → 打开编辑（渲染真实数据） |

> 门禁 3/4 与基线**逐字一致**（546 / 6186 / 11、0e/0w），本轮无新增用例、无预算变更、三处同源未动。

## 1. 本轮改了什么

**只碰样式 / 布局 / 前端交互编排**，`pb_hooks/*.pb.js` **零改动**（不需要重启 7000），
数据写入路径、`solutions` / `decks` / `quotes` 的字段与时序**零改动**。标书工作台（第 3 轮已验收）**一行未动**。

| 文件 | 改动要点 |
|---|---|
| [StudioToolbar.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/solution-studio/StudioToolbar.tsx) | 删 `-mx-4 lg:-mx-6` 与配对 `px-4 lg:px-6`，修 24px 横向溢出（A32 同源） |
| [QuoteToolbar.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/ppt-quote/QuoteToolbar.tsx) | 同上；视图切换由「胶囊套胶囊」改 8px 圆角分段控件 |
| [PptStatsRow.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/ppt-quote/PptStatsRow.tsx) | 统计卡 `rounded-xl … shadow-md` + `text-3xl` → `rounded-lg` + 显式 1px 投影 + `text-2xl` |
| [SolutionListPanel.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/solution-studio/SolutionListPanel.tsx) | 页头重写为控制台式单行；卡片去位移/阴影/入场动画；圆角收口；筛选 chips 改 8px；容器宽度对齐壳层；「新建方案」主按钮直达向导 |
| [DeckListPanel.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/ppt-quote/DeckListPanel.tsx) | 页头同款重写；卡片同款收口；空态/搜索无结果密度收口 |
| [QuoteListPanel.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/ppt-quote/QuoteListPanel.tsx) | 页头同款重写；卡片同款收口；空态补主按钮；金额字阶收口 |
| [SolutionSubtabs.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/solution-studio/SolutionSubtabs.tsx) | 子屏 tab 字号 `text-[13px]/text-[11.5px]` → `text-sm/text-xs` |
| [QuoteSubtabs.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/ppt-quote/QuoteSubtabs.tsx) | 同上 |
| [SolutionStudioPage.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/pages/SolutionStudio/SolutionStudioPage.tsx) | 根去 `animate-in fade-in duration-500`（A31）；导出设置 `max-w-7xl` → `max-w-[1560px]` |
| [PptQuotePage.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/pages/PptQuote/PptQuotePage.tsx) | 根去页面级淡入（A31） |
| [useSolutionStudio.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/pages/SolutionStudio/useSolutionStudio.ts) | `handlePickChecklist` 选完清单即推进到第 2 步（见 §3） |

### 1.1 页头：三档渐变 + 入场动画 → 控制台式单行（A01 / A02 / A26 / A27）

方案工作室原页头是 `rounded-2xl bg-gradient-to-br from-background via-secondary to-card px-6 py-8 shadow-md`
＋ `animate-in fade-in slide-in-from-bottom-4 duration-500`，里面还叠了「医疗售前工作台」小字与两行长说明——
三层堆叠、零阴影，靠大幅留白硬撑「高级感」。改为与第 3 轮标书页一致的控制台式单行：

```
rounded-lg border border-border bg-card px-5 py-3.5
  ├ 左：<h1 text-xl font-bold tracking-tight>方案编制</h1> + <p text-xs>选类型 → 填项目信息 → AI 生成多级大纲 → …</p>
  └ 右：主按钮「新建方案」（实心主色 + 1px 投影）+ ghost「导出 CSV」
```

PPT 页（`医疗售前汇报 PPT 生产线`）与报价页（`医疗项目报价管理`）同款改写。

### 1.2 卡片：位移 + 零阴影 + 入场动画 → 1px 边框 + 极浅显式投影（A03 / A08 / A28）

三张列表页的 `article` 原为 `p-5 shadow-md transition-all hover:-translate-y-0.5 hover:shadow-lg animate-in …`。
本站 `shadow-md/lg` 实测渲染为 `rgba(0,0,0,0) 0px 0px 0px`（`tailwind.config.js` 的 `extend.boxShadow` 只覆盖
`none/sm/focus`），所以「抬升感」全靠位移动画硬凑。统一改为
`rounded-lg border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.06)] transition-colors hover:border-primary/40`。

### 1.3 圆角与字阶收口（A12 / A13 / A17）

- 9999px 胶囊 → 8px：类型筛选 chips、状态徽标、过滤徽标、教学区标签、系统选项胶囊、成交样本标签。
- 卡片类型 Badge `rounded-full` → `rounded-md`（表格视图同步）。
- 子屏 tab 的 13px / 11.5px 非标字阶 → `text-sm` / `text-xs`。

### 1.4 宽度口径对齐壳层

方案页 `mx-auto max-w-7xl` → `max-w-[1560px]`（与 `WorkbenchShell` 一致），导出设置面板同步；
PPT/报价页本来就走壳层宽度，未动。

### 1.5 横向溢出（A32 同源的 P0，两页都有）

`StudioToolbar` / `QuoteToolbar` 用 `-mx-4 lg:-mx-6` + 同值 `px-4 lg:px-6`，但父容器**没有**内边距，负边距无处抵消。
改后实测：

| 度量 | 方案工作室 | PPT 报价 |
|---|---|---|
| 面板 `clientWidth / scrollWidth` | 1516 / **1516** | 1516 / **1516** |
| `overflowX` | **0** | **0** |

### 1.6 审计 A07 口径更正（如实登记）

审计报告 A07 写「方案工作室各 6 个 h1」。本轮在 `[data-tab-panel="/solution-studio"]` 内实测
`querySelectorAll('h1')` = **1 个**（`方案编制`），PPT 页同为 **1 个**（`医疗售前汇报 PPT 生产线`）。
原「各 6 个」应是把 `TabbedOutlet` 里常驻的其他面板也算进去了。**A07 结论在方案/PPT 两页不成立**，本轮据此更正。

### 1.7 「48px×2 巨型字号」定位

改前 PPT 页（`DeckListPanel` 子屏）实测有 `48px × 2` 的字号（统计卡 `text-3xl`），改后为 `32px × 2`（`text-2xl`）——
即本仓 `text-3xl` = 48px、`text-2xl` = 32px。审计报告里悬空的「巨型字号来源」由此落定。

## 2. 操作流突破：新建方案 6 次点击 → 4 次（−33%）

选的高频流是**「新建方案 → 选模板 → 生成 → 精修 → 导出」的前半段**，即 `NewSolutionWizard` 三步向导。
实测路径统一为「关联建设清单」这条**零 AI、不产生费用**的路径（因为 AI 生成大纲会弹出付费确认，
用真实模型跑一次会消耗用户额度，本轮不以此作为主证据链，AI 路径仅记录步数）。

### 2.1 步数对照（只数鼠标点击，键盘输入不计）

| 路径 A：关联清单（零 AI） | 改前 | 改后 |
|---|---|---|
| 1 | 点「新建方案」下拉 | 点「新建方案」（直达） |
| 2 | 点菜单项「从向导新建方案」 | 点「关联建设清单」下拉 |
| 3 | 点「关联建设清单」下拉 | 点选中清单项 → **自动进第 2 步**，医院+系统已预填 |
| 4 | 点选中清单项 | 点「按清单组装骨架」 |
| 5 | 点「下一步」 | 点「确认大纲，进入编制」 |
| 6 | 点「按清单组装骨架」 | — |
| 7 | 点「确认大纲，进入编制」 | — |
| **合计** | **7 次** | **4 次** |

| 路径 B：AI 生成大纲 | 改前 | 改后 |
|---|---|---|
| 合计（含付费确认弹窗 1 次） | **8 次** | **7 次** |

### 2.2 两处改动的原文

1. **主按钮直达**（`SolutionListPanel.tsx`）：原「新建方案」是 `DropdownMenu`，菜单里第一项才是「从向导新建方案」，
   高频路径白付一次点击。改为 `Button onClick={openNewWizard}` 直达；低频的「公司标准模版下载」拆成独立 ghost 下拉，
   且**仅在有模版时才渲染**。
2. **选清单即推进**（`useSolutionStudio.ts` 的 `handlePickChecklist`）：该回调本来就会 `applyChecklistPrefill(rec)`
   把医院名称与勾选系统一次填齐（R150 起还写 `ref_checklist_snapshot` 供大纲 prompt 用），原实现填完仍停在
   「下一步」按钮上等用户再点一次。现在选完即 `setWizardStep(2)`——第 2 步打开时字段已全部就位，
   用户看一眼就能直接按骨架/生成，无需为「翻页」额外付费点击。

### 2.3 为什么没动第 2 步的「生成方案大纲」

`submitWizardInfo` 已走 `costConfirm.runWithCostConfirm(...)`，付费确认是**刻意的成本闸门**，不是冗余步骤。
把它与「生成」合并成一次点击等于让用户在不知情下付费，属红线级的体验倒退，**本轮不做**。

### 2.4 未缩短的部分（如实登记）

- 路径 A 仍需用户在类型卡上确认一次（默认 `planning` 已预选，可零点击通过）。
- 「精修 → 导出」半段不在本轮范围（编辑器与导出链路是 R147 之后的重活页面，本轮不动）。

## 3. 浏览器实测（1800×987，均在 `[data-tab-panel="/…"]` 内）

| # | 流程 | 结果 | 截图 |
|---|---|---|---|
| 1 | 方案：列表 → 新建方案（1 点击直接开向导） | dialog 打开，第 1 步类型卡默认选中「规划方案」 | — |
| 2 | 选「关联建设清单」→ 选中「【演练】R01-solution-20261004 建设清单」 | **自动跳到第 2 步**，`医院名称` = `三明市中西医结合医院`（清单带入）、系统已预填 | `_shots/wizard-step2-prefilled.jpg` |
| 3 | 点「按清单组装骨架」 | 进第 3 步，大纲真实渲染 10 章（1 项目背景与政策依据 … 11 效益分析与风险评估，含 5.1 安全防护） | `_shots/wizard-step3-outline.jpg` |
| 4 | 点「确认大纲，进入编制」 | 落库成功，URL 变为 `?tab=editor&solution=5le81qzc08gbgqc`，h1 为「三明市中西医结合医院规划方案」 | `_shots/after-solution-editor.jpg` |
| 5 | PPT：`/ppt-quote` → 子屏「汇报 PPT」 | 3 张卡片真实数据（`合成采购人电子病历五级评审专题汇报（E2E 复验）` 等），无空态 | `_shots/after-ppt-deck.jpg` |
| 6 | PPT 卡片 →「打开编辑」 | URL 变 `?tab=deck-editor`，渲染逐页编辑 + 讲稿 + 配图区，数据不空 | `_shots/after-ppt-editor.jpg` |
| 7 | 子屏切「报价清单」 | 3 张报价卡片，金额与版本号真实 | `_shots/after-quote-list.jpg` |

**需披露**：实测第 4 步真实创建了一个方案「三明市中西医结合医院规划方案」（`5le81qzc08gbgqc`）。
按红线「不删用户既有产物」，本轮**未删除**；若不需要请用户在编辑器内自行处理。

## 4. 截图对照

| 页面 | 改前 | 改后 | 哈希是否不同 |
|---|---|---|---|
| 方案工作室列表 | `_shots/audit-before-solution.jpg` | `_shots/after-solution-list.jpg` | 是（`6136DA192C…` → `39F604DEA4…`） |
| PPT 汇报列表 | `_shots/audit-before-ppt.jpg` | `_shots/after-ppt-deck.jpg` | 是（`FDF4469785…` → `41FEAE7CE1…`） |
| 报价清单 | — | `_shots/after-quote-list.jpg` | — |
| 方案编辑器（落库后） | — | `_shots/after-solution-editor.jpg` | — |
| PPT 编辑器 | — | `_shots/after-ppt-editor.jpg` | — |
| 向导第 2 步（预填） | — | `_shots/wizard-step2-prefilled.jpg` | — |
| 向导第 3 步（骨架） | — | `_shots/wizard-step3-outline.jpg` | — |

`_shots/` 被 `.gitignore` 排除，截图不入库。

## 5. 未闭环、如实登记

- 报价页卡片 `text-xl` 金额与 PPT 统计卡 `text-2xl`(32px) 仍是「大数字」，本轮只从 48px 收到 32px，
  未进一步压到 24px——因为统计卡的大数字本身就是视觉锚点，再压会与页头 h1（24px）打平失去层次。
- 方案编辑器（`tab=editor`）与 PPT 编辑器（`tab=deck-editor`）两个重活页面本轮**未动**样式。
- 未新增任何测试用例（本轮是纯样式 + 一处前端交互编排改动，新增用例只会是「断言自己刚写的实现」，
  违反假覆盖禁令）。改动由既有 546 个测试文件回归覆盖。

## 6. 复现路径

- 前端：`start-local.cmd`（带 `/__pb` 代理），**不要**用裸 `npm run dev`。
- 正确路由：`/solution-studio`、`/ppt-quote`（`/bid` 是 404，标书是 `/bid-workspace`）。
- 度量脚本：`browser_evaluate` 内**必须**限定 `document.querySelector('[data-tab-panel="/xxx"]')`——
  `TabbedOutlet` 是常驻多面板，不限定会把隐藏页的节点也算进去（A07 的「各 6 个 h1」就是这样误判的）。
- 步数记账口径：只数鼠标点击，键盘输入（医院名称、方案名称）不计；付费确认弹窗计 1 次。
