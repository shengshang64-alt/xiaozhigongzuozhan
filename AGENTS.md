# 小智工作站 · 项目约定（供 AI 助手阅读）

> 本文件与 `CLAUDE.md` 内容一致，均为项目约定的权威入口。

## 项目是什么

医疗信息化售前工作台。前端 React + TypeScript + Vite（**本地 8000**，由 `vibex-local/vite.local.config.ts` 启动，见 `start-local.cmd`），后端 PocketBase（本地 7000，前端经 `/__pb` 代理访问）。
模块：方案工作室 / 标书工作台 / PPT 报价 / 知识库 / 情报竞品 / 大模型通道 / 助手。
**核心价值只有一条：产出可对外交付的标书 / 方案 / PPT。**

### 本地三个端口（2026-11-04 补全；此前只写了 7000/8000，7001 长期无文档）

| 端口 | 服务 | 启动方式 | 停掉会怎样 | 备注 |
|---|---|---|---|---|
| **8000** | 前端 Vite dev server | `start-local.cmd`（用 `vibex-local/vite.local.config.ts`，带 `/__pb` 代理） | 页面打不开 | `npm run dev` 用的是根配置、**没有代理**，界面能开但数据全空；两者都声明 `port 8000 + strictPort`，不能同时起 |
| **7000** | PocketBase（数据库 + 全部自定义 API） | `start-local.cmd` 一并拉起 | 全站数据为空、所有 `/api/*` 404 | **JSVM hooks（`pb_hooks/*.pb.js`）不热加载**，改 hook 必须重启本端口才生效 |
| **7001** | Node sidecar（AI 生图 / 渲染等重活） | `vibex-local/sidecar/server.mjs` 独立进程 | 「AI 插画」「PPT 渲染」类功能报错，其它功能不受影响 | 端口在前端 `src/lib/sidecarClient.ts` 硬编码 7001；服务端可用 `ZX_SIDECAR_PORT` 覆盖（两者必须一致） |

一键起停：`start-local.cmd` / `stop-local.cmd`（**stop 会同时停 7000 和 8000**，需要单独保留 one 时注意）。
只验证某一层是否活着：`curl -s -o NUL -w "%{http_code}" http://127.0.0.1:8000/`（或 7000 的 `/api/health`）。

> 注意：`npm run dev`（裸 `vite`）用的是**根** `vite.config.ts`，**没有 `/__pb` 代理**，会表现为「界面能开但数据全空」；
> 且它与 `start-local.cmd` 都声明 `port 8000 + strictPort`，两者不能同时起。日常开发一律走 `start-local.cmd`。

## 门禁（任何改动后必须逐条实测，禁止凭想象结论）

| # | 命令 | 通过标准 |
|---|---|---|
| 1 | `npx tsc -b` | 0 error |
| 2 | `CODEBUDDY_SAFE_DELETE_BULK_THRESHOLD=100000 npx vite build` | 构建成功 |
| 3 | `npx vitest run` | 全绿（基线 **548 files（545 passed + 3 skipped 文件） / 6272 passed / 11 skipped**，2026-11-30 单命令整包实测；较 6251 多 21 例，为 Midscene 目视评审 P26 偏离表生成失败留持久失败条 + 就地重试（`DeviationPanel.test.tsx` 6 例 + `deviationPanelWiring.test.ts` 4 例）+ P27 页头「仅导出标书」导出中转圈换文案（`exportComposeWiring.test.ts` 2 例）+ P28 暗标闸门不再把「没跑过体检」显示成通过（`checkGateModel.test.ts` 3 例）+ P29 换册即清「导出后报告」（`deckReportScopeOnSwitch.test.ts` 4 例）+ P31 材料台账全为「人工确认」时不得说「无缺失」（`materialLedger.test.ts` 1 例）+ P32 废标闸门标题不再在偏离表未全应答时说「偏离表已应答」（`checkGateModel.test.ts` 1 例） |
| 4 | `npx eslint .` | error ≤ **0** 且 warning ≤ **0**（2026-11-25 eslint 全量重构轮按当场实测下调 102/10 → 0/0，见 `eslint-budget.json`） |

> 第 3、4 条基线随轮次下降，**以 `eslint-budget.json` 与 `docs/evolution/_loop_state.json` 的 `gatesBaseline` 为准**（两者必须同源，
> `pnpm verify:eslint-budget` 会校验；不同源直接 exit 1）。改基线必须**同时**改这三处，否则会重演历史上「151 / 160 / 163 三个数字并存」的口径分裂。
>
> 第 3 条（vitest）的真源是账本 `baseline.r{最新轮次}`，每轮加/减用例后**必须同步本行**：R55 收尾时实测此处仍是 R52 期的
> 273 files / 3244 passed（R54 自己已记 3248，即本行落后 4 例、无人复算），已按 R55 实测值更正；R56 收尾时按当场实跑同步为
> 279 files / 3290 passed（+4 文件 / +26 例）；**R57 收尾时按当场实跑同步为 282 files / 3308 passed**（+3 文件 / +18 例：
> `hookSources.test.ts` 8 + `hookSourcesConvergence.test.ts` 5 + `useBidWorkspace.behavior.test.tsx` 5）；R58 收修（B28/B29）时
> 按当场实跑同步为 283 files / 3324 passed（+1 文件 / +16 例：`parseDegradation.test.ts` 11 例 + `parseCoverage.test.ts` +3 例 +
> `useBidWorkspace.behavior.test.tsx` +2 例）；R58（B32 项目 CRUD 行为网）时同步为 296 files / 3486 passed（+1 文件 / +6 例：
> `useBidWorkspace.projectCrud.test.tsx`）；R59（B32 正文精修）时同步为 **297 files / 3491 passed**（+1 文件 / +5 例：
> `useBidWorkspace.chapterRefine.test.tsx`）。R58 的 296 / 3486 与 R62 的 300 / 3509 只写进过轮报与账本、**本行当时没跟着改**（R63 对账时
> 才发现）；R63 按分片实测同步为 **301 files / 3513 passed / 7 skipped**（+1 文件 `bidVisibilityCorpus2.test.ts` 5 例、
> `bidVisibility.test.ts` +6 例；另有 5 例因「本机夹具 / 盘符路径缺失」转 skip）。**R63 的分片口径照实理解**：沙盒 2 核、单次调用约 175 秒上限，
> 整包一次跑不完，是把 301 个文件按 jsdom/node 分 15 片跑完、再用文件清单做集合校验「已跑 301 / 全部 301、未覆盖为空」得到的总数；
> 宿主上单命令复跑如有 ±数例差异，以复跑为准。数字与账本不一致时以**当场实跑**为准。
>
> **2026-11-25 口径对齐（优化轮，非 loop 轮次）**：`npx vitest run` 在当前宿主上**整包单命令一次跑得完**（实测 80.97s），
> 当场实测 **545 files（542 passed + 3 skipped 文件）/ 6169 passed / 11 skipped**，上表第 3 条已按此同步。
> 与账本 `baseline.r083` 记的 6168 passed 差 1 例——以当场实跑为准；该差额来源是 R083 收尾时 `bidProjectListTable`
> 为在途失败态（记 541 passed + 1 failed），现该文件已全绿。旧的分片口径（301 files / 3513 passed）属 R63 时期快照，
> 保留在下方历史叙述中，不再作为基线。
>
> **同日正文串章修复轮**新增 `src/pages/BidWorkspace/bidChapterOwnership.test.ts`（6 例），实测 **546 files（543 passed + 3 skipped）/ 6175 passed / 11 skipped**，
> 上表第 3 条已按此再同步（+1 文件 / +6 例）。**同日「快照恢复假成功」修复轮**在 `useBidWorkspace.behavior.test.tsx` 新增 1 例
> （R84：PATCH 失败不得谎报成功），实测 **546 files（543 passed + 3 skipped）/ 6176 passed / 11 skipped**，上表再同步。
> **同日 section_stats 漂移修复轮**新增 6 例（chapterCompletion.test.ts：按标题行重算统计，含「改写后旧统计切片漂移」回归），
> 实测 **546 files（543 passed + 3 skipped）/ 6182 passed / 11 skipped**，上表再同步。
> **同日 review 修复轮**（回收站徽标不再承诺自动清除 / 快照恢复认不出小节标题不清空 stats 且降 status）
> 新增 2 例（bidTrashRetention.test.ts +1 例「徽标不得出现自动清除」、useBidWorkspace.behavior.test.tsx +1 例
> 「认不出小节标题不得清空 stats 也不得标 done」），
> 实测 **546 files（543 passed + 3 skipped）/ 6184 passed / 11 skipped**；同轮把 `exportBidWord` 漏列的
> `warnExpiredQuals` 补进依赖数组，全仓 eslint warning 11→10，上表第 3、4 条各按当场实测同步。
>
> **同日首屏体积优化轮（非 loop 轮次）**新增 2 例守卫（`onDemandHeavyLibs.test.ts`：Home 路由壳与 `main.tsx` 静态不可达
> echarts / zod），实测 **546 files（543 passed + 3 skipped）/ 6186 passed / 11 skipped**，上表第 3 条再同步。
> 同轮把首页两条静态泄漏链切断（`EChart` 改 `React.lazy` + `Suspense`、色板抽到零依赖 `src/lib/chartTheme.ts`、
> `activeWork.ts` 三张状态文案表就地内联），并把 `index.css` 的 4 段内联 base64 字体（80,936 B）还原为独立
> `src/assets/fonts/*.woff2`；实测首屏 18 文件 gzip **301,850 → 219,505 B（−27.3%）**、`index-*.css` gzip
> **100,515 → 18,167 B（−81.9%）**、Home 路由闭包 gzip **488,625 → 236,223 B（−51.7%）**，报告见
> `docs/evolution/opt-20261125-firstscreen.md`。第 4 条（102 error / 10 warning）与基线逐字相等，未变。

**第 2 条的前缀是必需的**：本机沙箱通过 `NODE_OPTIONS` 注入了 safe-delete 守卫，
`vite build` 清空 `dist/` 时会触发批量删除拦截（阈值 50，`dist/assets` 有 260+ 文件）。

**行尾纪律（R52 新增）**：仓库根有 `.gitattributes`（`* text=auto eol=lf`）保证文本文件统一以 LF 存储与检出。
本仓曾因 `.gitattributes` 为空 + `core.autocrlf=true` 导致工作区行尾混乱（实测 351 CRLF / 394 LF / 21 混合），
并因此让「读源码做正则断言」的守卫测试**假红**——`proseFallbackWiring.test.ts` 的 `/\n\s*"bid-outline",\n/`
在 CRLF 下静默匹配 0 处，把「接线完好」误判成「接线缺失」。
**新增此类扫描型守卫时，行锚一律写 `\r?\n`（或先 `split(/\r?\n/)`），不要依赖文件行尾。**

## 自主迭代机制（v2）

- 提示词：`Qoder自主迭代提示词-v2.md`
- 驱动器：`scripts/autoloop.mjs`（`--check` / `--gate-only` / `--dry-run` / `--rounds N`）
- 状态：`docs/evolution/_loop_state.json`　轮报：`docs/evolution/R{轮次}_{YYYYMMDD}.md`
- 一键启动：`qoder-auto.cmd run N`（睡前多轮用）

## 红线（触犯即停）

- 不改 `.qoder/settings.json`、`.qoder/hooks/**`
- 不执行 `git push` / `reset` / `clean` / `rebase`；不删 `pocketbase/pb_data`
- 不动 `.env` 等凭据文件；密钥不得进代码或日志
- **不删用户既有产物**（已生成的标书正文、方案、PPT 数据）

## 源码来源

本项目源码由 VibeX 导出。改动或准备回传文件前，请先读
`.vibex/skills/vibex-app-source-roundtrip/SKILL.md`，保持 VibeX app id 与平台集成不变。
