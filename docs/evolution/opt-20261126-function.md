# 优化轮 · 核心产出链路功能质变（第 5 轮）

> 轮次口径：本文件记为 **优化轮 `opt20261126-function`（非 loop 轮次）**，处理方式与
> `opt-20261125-eslint` / `-firstscreen` / `-ui` / `-layout` 一致：不推进 `_loop_state.json` 的
> `round`（保持 `round=83`）与 `history`。原因是账本 `round` 与 `.loop/ledger.json` 的漂移仍待用户裁定
> （backlog B47），本轮不碰这个需要裁定的口径问题。

## 表头

| 项 | 内容 |
|---|---|
| 日期 | 2026-11-26（实测时间 22:00–23:00） |
| 主题 | 核心产出链路的功能质变：**广告法违禁词体检**（突破点 A，1 个，宁少勿滥） |
| 上游规格 | [小智工作站-Trae优化作战方案.md](file:///c:/Users/Administrator/Doubao/chats/2026-11-25/new-chat/小智工作站-Trae优化作战方案.md) 第 5 轮 |
| 门禁 1 `npx tsc -b` | **pass**，`TSC_EXIT=0` |
| 门禁 2 `vite build`（带 `CODEBUDDY_SAFE_DELETE_BULK_THRESHOLD=100000` 前缀） | **pass**，`BUILD_EXIT=0`，`✓ built in 7.19s` |
| 门禁 3 `npx vitest run` | **pass**，`Test Files 544 passed \| 3 skipped (547)`、`Tests 6210 passed \| 11 skipped (6221)`、130.79s |
| 门禁 4 `npx eslint .` | **pass（0 error / 0 warning）**，`ESLINT_EXIT=0`，1469 文件全量（`-f json` 复算 error 0 / warning 0）；`verify-eslint-budget` → `PASS`、`VERIFY_EXIT=0` |
| 真实语料实证 | 5 份历史标书正文 **267,920 字** → 命中 1 条 / 2 处（**唯一命中是真违规**），零误报 |
| pb_hooks | **零改动**（不需要重启 7000） |
| 模型额度 | **零消耗**（本轮功能纯本地纯函数；交卷体检的 AI 深度审计仍由用户主动点「重新审计」并确认费用） |

## 1. 三个候选突破点与选型理由

先通读标书/方案/PPT 产出链路（`bidTypes.formatCheckReport` → `BidCheck/rules/format` → `SubmissionCheckPanel`；
`SolutionStudio/solDeliveryCheck`；`requirementCoverage`；PPT 讲稿与母版路径），结合售前实战痛点提三个候选：

| 候选 | 内容 | 结论 |
|---|---|---|
| **A 广告法违禁词体检** | 在「格式体检」里新增一项确定性扫描：绝对化用语（最好/第一/唯一/领先/填补空白）、过度承诺（终身免费/零缺陷/根治）、贬低同业；命中给定位 + 合规替代表达 | **当选**。纯本地纯函数、零 AI、零 pb_hooks、结果确定性可做真实行为测试；且是**真实交付风险**（《广告法》第九条，评标对手可直接引用），此前全链路**零检测** |
| B 清单一键仿写/扩写/精简 | 章节级改写质感提升 | **落选（不重复造）**。探查确认 `src/pages/SolutionStudio/requirementCoverage.ts`（R162）已实现「客户建设需求条目四态落位核验（full/partial/outline/missing）+ 待补清单 + 覆盖率」，方案侧已有该能力，再做一个即重复实现 |
| C PPT 整册讲稿口语化 | 演示脚本去 AI 味 | **落选**。需真实模型调用（消耗用户额度）、产出不可确定性断言，与作战方案「必须配套真实行为测试（断言外部可观察行为）」直接冲突 |

选 A 的额外理由：它落在**交卷前的最后一道确定性关口**上——不需要花钱、不需要等模型，且能给出「改哪里、改成什么」的可执行清单，
符合本项目「核心价值只有一条：产出可对外交付的标书/方案/PPT」。

## 2. 突破点 A 实现

### 2.1 新增（纯函数内核 + 行为测试）

| 文件 | 内容 |
|---|---|
| [bidForbiddenWords.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/pages/BidWorkspace/bidForbiddenWords.ts) | 11 条规则 / 三类（`extreme` 绝对化用语、`promise` 过度承诺、`disparage` 贬低同业）；`findForbiddenWords(text)` 逐行扫描、同词合并 count、按行升序、`CAP=20`；`buildForbiddenWordFixList(hits)` 与 `buildForbiddenWordFixListForChapters(chapters)` 产出可直接照抄的待改清单（整册口径：同词跨章合并、quote 换「首见章节 · 上下文」、按 count 降序、三类分块）；**售后语境豁免**（命中点前 40 字内有「缺陷/故障/报修/质保」等条款处置语境时，`终身免费` `根治` 属合同义务，不报） |
| [bidForbiddenWords.test.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/pages/BidWorkspace/bidForbiddenWords.test.ts) | **23 例**真实行为测试，分四块：内核 12 例（含「第一人民医院采用唯一标识，最高限价 300 万元，第一阶段上线」→ **零误报**、招标条款零误报、不与 `ABSOLUTE_PROMISE_RE` 重叠、售后语境豁免、同词跨章合并、CRLF/空文本安全、CAP 合并计数）、待改清单 3 例、整册清单 3 例、**`formatCheckReport` 接线 6 例**（断言外部可观察输出：勾选→产出 `rule=forbidden_words / level=warn / chapter / quote`；未勾选→0 条；同章同规则最多 2 条限流；不同 `rule_id` 不共享额度；空正文 0 条；`normalizeFormatCheckReport` 白名单存活） |

文件头写死三条硬约束（也是本轮的验收口径）：
1. **零误伤优先**：只报被限定成优势宣称的短语，裸词「第一/唯一/最高」一律不报；
2. 与既有 `ABSOLUTE_PROMISE_RE`（`meta_leftover` 里的「确保通过/保证中标/万无一失」）**刻意不重叠**，避免同一处正文被两条规则重复计分；
3. **只报不拦**：`level: "warn"`，不阻断导出，交给人改。

### 2.2 接线（一进标书、一进方案）

| 文件 | 改动 |
|---|---|
| [bidTypes.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/pages/BidWorkspace/bidTypes.ts#L4842-L4852) | `FormatCheckKey` / `FORMAT_CHECK_KEYS` / `FORMAT_CHECK_LABEL` / `FormatCheckRule` / `FORMAT_RULE_LABEL` 五处白名单加 `forbidden_words`；`formatCheckReport` 内 `wantForbidden` 分支调用 `findForbiddenWords` 并入统一 `push`（沿用既有「同章同规则同 sub 最多 2 条」限流，不新开通道） |
| [checkConfig.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/pages/BidCheck/config/checkConfig.ts#L28-L40) | `DEFAULT_FORMAT_KEYS` 末尾加 `forbidden_words`（**默认勾选**，理由写进注释：26.7 万字真实语料校准过，零误报） |
| [format.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/pages/BidCheck/rules/format.ts#L41-L46) | `KEY_SEVERITY.forbidden_words = "medium"`（`info/medium` → 条目状态 `warn`，不进 `fail`） |
| [solDeliveryCheck.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/pages/SolutionStudio/solDeliveryCheck.ts#L57-L62) | `SOL_DELIVERY_ITEMS` 追加 `forbidden_words`（6→7）——方案是直接递医院的对外交付物，违禁词风险比标书更高；`SOL_CHECK_RULES` 随之 13→14 |
| [SubmissionCheckPanel.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/bid-workspace/SubmissionCheckPanel.tsx#L743-L755) | 命中时出现「复制违禁词待改清单（N 处）」按钮，复制内容是**整册口径**清单（同词跨章合并，避免逐章各列一遍）；面板说明文字补「广告法违禁词（绝对化用语·过度承诺·贬低同业）」 |
| [solDeliveryCheck.test.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/pages/SolutionStudio/solDeliveryCheck.test.ts) | 长度哨兵 6→7 与规则数 13→14 同步；**+1 例**「广告法违禁词纳入方案交付体检并被报出」（断言 `hit.quote` 含「行业领先」、`hit.label === FORMAT_RULE_LABEL.forbidden_words`） |

合计 **11 个文件**（2 新建 + 9 改，其中 `AGENTS.md` / `CLAUDE.md` / `_loop_state.json` 属基线同步）。

## 3. 真实语料实证（当场实跑，零 AI 零网络）

数据源为项目内历史真实产物 `test_results/审查正文-{三明,安庆,海沧,福安,芜湖}.txt`，直接调本轮新函数全量扫描：

| 文件 | 正文字数 | 命中条数 | 命中处数 |
|---|---|---|---|
| 审查正文-三明.txt | 47,046 | 0 | 0 |
| 审查正文-安庆.txt | 50,171 | 0 | 0 |
| 审查正文-海沧.txt | 41,640 | **1** | **2** |
| 审查正文-福安.txt | 72,467 | 0 | 0 |
| 审查正文-芜湖.txt | 56,255 | 0 | 0 |
| **合计** | **267,920** | **1** | **2** |

产物：
- [r5-forbidden-words-sample.md](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/test_results/r5-forbidden-words-sample.md)（逐份命中统计 + 整册待改清单）
- [r5-forbidden-words-before-after.md](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/test_results/r5-forbidden-words-before-after.md)（同上 + 新旧产出对比）

**零误报的实证意义**：这 5 份正文里「**第一**人民医院」「**唯一**标识」「**最高**限价」「投标报价具有**唯一性**」「**第一**阶段上线」等高频合法语境全部未被误伤——
说明规则表「只报被限定成优势宣称的短语」这条硬约束在真实语料上站得住，不是靠词表裸匹配。

## 4. 新旧产出对比（突破在哪）

**旧产出（体检前，海沧第 96 行原文）**

> 在技术架构层面，招标文件要求平台采用面向对象的 SOA 架构，数据库管理系统采用业界领先成熟的大型关系型数据库，
> 设计立足先进技术使项目具备**国内领先**地位。电子病历共享文档库以 XML 文档形式存储……

- 此前**任何门禁都不报**（`ABSOLUTE_PROMISE_RE` 只覆盖「确保通过/保证中标」类承诺句，不管绝对化用语）；
- 风险现实：评标对手/监管可依《广告法》第九条主张绝对化用语；且「国内领先」无量化支撑，技术分档也不加分。

**体检输出（用户侧可见，可直接照抄）**

```
【广告法违禁词待改清单】共 2 处
【绝对化用语 1 条】
- 「国内领先」共 2 处（首见 海沧）→ 改为具体能力与量化指标（如「支持 5000 并发，P95 延迟 <300ms」）
```

**按建议改写后**

> 平台采用面向对象的 SOA 架构，数据库管理系统采用成熟的大型关系型数据库；设计以先进技术为基线，
> **通过电子病历共享文档库以 XML 文档形式存储、经 Orion 网关注册至 FTP 服务器、由集成平台提供文档注册服务
> 并支持替换/重排/加密/截断/掩码五类脱敏配置**等可核验能力，响应招标文件对互联互通测评工具的要求。

突破点归纳：**从「零检测」到「定位到具体词 + 给出可照抄的合规替代表达」**；改写方向不是换个形容词，而是把
「无法证伪的自我评价」换成「招标文件本身要求、可逐条核验的功能事实」——这才是对外交付物的质感提升。

## 5. 端到端（UI）实证

浏览器实跑（8000 端口，项目「统一支付平台」）：

- 第 4 步「正文编写」→「格式与暗标设置」折叠头显示 **「检查项 15/15 · 已保存」**；展开后
  `广告法违禁词（绝对化用语/过度承诺/贬低同业）` **`checked: true`** —— 说明默认勾选生效，且 UI 由
  `FORMAT_CHECK_LABEL` 自动渲染，**组件无需改动**；
- 第 6 步「交卷自查 → 合规检查」→「交卷体检」面板说明文字已含「/ 广告法违禁词（绝对化用语·过度承诺·贬低同业）/」。

未做的一件事（如实记录）：**没有点「重新审计」**。`startSubmissionCheck` 会先走 `costConfirm.runWithCostConfirm(...)`
弹费用确认（AI 深度审计要花额度），按红线「不擅自消耗用户额度」本轮不点；因此面板上现存的「格式检查命中 24 处」
仍是 **2026-11-25 改动前的存量报告**，不含违禁词规则的命中。违禁词这条规则的端到端证据以 §3 的
`test_results` 真实语料实证为准（同一函数、同一口径）。

> 另：本轮稍后 PB（7000）已处于停止状态（`8000=200 / 7000=down / 7001=down`），因此 UI 截图未能留存；
> 按进程纪律不擅自拉起/结束用户服务。上述 UI 结论均为当时页面实读结果。

## 6. 门禁实跑与基线同步

| # | 命令 | 当场结果 |
|---|---|---|
| 1 | `npx tsc -b` | `TSC_EXIT=0`（0 error） |
| 2 | `$env:CODEBUDDY_SAFE_DELETE_BULK_THRESHOLD=100000; npx vite build` | `BUILD_EXIT=0`，`✓ built in 7.19s` |
| 3 | `npx vitest run` | `Test Files 544 passed \| 3 skipped (547)`；`Tests 6210 passed \| 11 skipped (6221)`；130.79s |
| 4 | `npx eslint .` | `ESLINT_EXIT=0`；`-f json` 复算 `files=1469 errors=0 warnings=0` |

门禁 3 补记（如实）：同一命令首跑出现 **7 例 `[vitest-pool] Failed to start forks worker`（worker 启动超时，非用例失败）**，
汇总为 `537 passed / 3 skipped (540)`、`6134 passed`；按红队口径不以带环境故障的跑次计基线，随即**整包复跑一次**
得到上表全绿结果（547 / 6210 / 11）。开工基线 546 / 6186 / 11 → 本轮 **+1 文件 23 例**（`bidForbiddenWords.test.ts`）
**+1 例**（`solDeliveryCheck.test.ts`）= 6210，逐字对得上。

基线三处同源同步（`round` 保持 83）：

- `AGENTS.md` 门禁表第 3 行：546 → **547 files（544 passed + 3 skipped）/ 6210 passed / 11 skipped**；
- `CLAUDE.md` 同步（该文件与 `AGENTS.md` 声明内容一致，实测两边此行为同一行文本，必须同改）；
- `docs/evolution/_loop_state.json`：新增 `baseline.opt20261126-function` 一条（沿用第 4 轮 `opt-20261125-firstscreen` 的先例，
  **不动** `round` / `history`）；
- `eslint` 未变（0/0），故 `eslint-budget.json` 与 `eslintBaseline` / `gatesBaseline.eslint` 无需动，
  `node scripts/health/verify-eslint-budget.mjs` → `✓ 口径同源：预算 0 = eslintBaseline 0 = gatesBaseline.eslint 0`、`PASS`。

## 7. 红线声明（本轮逐条自查）

- 未改 `.qoder/settings.json`、`.qoder/hooks/**`；
- 未执行 `git push` / `reset` / `clean` / `rebase`；
- 未动 `pocketbase/pb_data`、未动 `.env`；
- **未删/未覆盖任何用户既有产物**（`test_results/审查正文-*.txt` 只读扫描，原文件未变；新增两份 md 为新建）；
- `pb_hooks/*.pb.js` **零改动**；
- 未启动/结束任何用户服务进程（7000/7001 保持用户既有状态）；
- 临时端到端脚本 `src/pages/BidWorkspace/__tmpE2eForbidden.test.ts` 用后即删（走回收站），未进提交。

## 8. 遗留与下一步

- **建议（需用户决定，不在本轮做）**：`normalizeCheckConfig` 对 `formatKeys` 只做字符串过滤、不白名单，
  因此老 localStorage 配置里没有 `forbidden_words` 的用户**不会自动获得**新键（需手动勾选或清缓存）。
  本轮选择「不擅自改用户既有配置的补齐逻辑」，留作后续观察——若用户希望新默认项对所有老配置生效，
  再单独做一次配置迁移（涉及 `checkConfig` 的 `normalize` 口径，应当独立验证）。
- B47（`round` 与 `.loop/ledger.json` 漂移）仍未对账，本轮按约定不碰。
