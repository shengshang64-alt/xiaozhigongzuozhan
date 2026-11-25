# R80 事实接地三类待核事实单一真源化 + 跨文件哨兵

- 账本线：`.loop/ledger.json` round 79 → 80（本地自动化线）。
  注意：权威账本 `docs/evolution/_loop_state.json` 已在 round 82（另一并发执行者线，R082）；
  两线长期不同步属既有事实（F49-2）。本轮按任务范围仅回写 `.loop/ledger.json`，未动权威线以免并发覆盖。
- 域：SolutionStudio（方案编制·用户优先域，整域 git 完全干净，无在途冲突）。
- 缺陷类：F66-2「同一件事两处各写一套」——本项目反复点名、且其标准修法就是「抽 lib + 哨兵钉住两端口径」。

## 选题依据
- 优先项 quote-history-01 经核实是「幽灵」：R79 把「计划」当「已交付」入账——`QuoteHistoryDashboard.tsx`、
  `quoteRecommendation.ts` 实测都不存在、pb_hooks 未扩字段、gates 标 pending。已登记 F80-1 记为未完成，不当闭环。
- 优先项 prompt-fabscan-03 落点在 BidWorkspace 的 `bidTypes.ts` / `useBidWorkspace.ts`，实测均为未提交在途代码
  （命中在途新功能），按规则绕开并记录。
- 遂在完全干净的优先域 SolutionStudio 巡检，命中一个真实且可上锁的实质缺陷。

## 命中缺陷
`FactGroundingRail.tsx`（编辑器右栏）与 `SolutionDeliveryScreen.tsx`（交付检查屏 `FactGroundingColumn`）
各自硬编码了一份「数值 / 厂商名 / 资质」三类待核事实清单，且两处 `desc` 文案已经走偏：
- Rail：`数值` desc =「正文里的峰值 / 人数 / 时长等数字，是否在知识库或客户附件有出处」
- Screen：`数值` desc =「峰值 / 人数 / 时长等数字在知识库或客户附件是否有出处」

同一份要展示给用户的说明，两处各写一遍、已经开始漂移——正是 F66-2 / F67-1 反复出现的口径分裂。

## 修法（单一真源 + 上锁）
1. `solFactGrounding.ts` 新增导出：
   - `type FactGroundingCategory = { key: "number" | "vendor" | "qualification"; label; desc }`
   - `FACT_GROUNDING_CATEGORIES: FactGroundingCategory[]`（以 Rail 版更完整措辞为规范口径）。
2. `FactGroundingRail.tsx`：删除本地 `PLANNED_CHECKS` 硬编码数组，改 `const PLANNED_CHECKS = FACT_GROUNDING_CATEGORIES`。
3. `SolutionDeliveryScreen.tsx`：删除本地 `planned` 硬编码数组，改 `const planned = FACT_GROUNDING_CATEGORIES`。
4. `solFactGrounding.test.ts` +2 用例：
   - 常量形状断言（key 顺序 = number/vendor/qualification，label/desc 非空）。
   - 跨文件哨兵：`readFileSync` 断言两个消费面都引用 `FACT_GROUNDING_CATEGORIES`，
     且不再内联 `{ label: "厂商名" }` 字面量、不再出现旧的走偏措辞「峰值 / 人数 / 时长等数字在知识库」。

## 未推翻的既有裁定
事实接地引擎仍守「不造假条目 / 不误伤」：`detectUngroundedNumbers` 虽已实现且有单测，
但只有喂入可信 KB 语料才不会把「合法但仅出自 KB 的数字」误报成幻觉；激活它属产品决策（需 KB 引用落库），
本轮不动，只做去重与文案统一。`solDeliveryCheck.ts` 里预留却从不产出的 `fact_ungrounded` 规则与该裁定一致，保留。

## 四门验证
- tsc `-b`：本轮触及 4 文件 0 error；仅 IntelCenter 在途既有 9 处 error（非本轮，属并发未提交代码）。
- vitest run：6165 passed / 11 skipped，本文件 +2 用例全绿，无新增回归。
  唯一 1 处失败 `bid-workspace/bidProjectListTable.test.ts`（TrashRemainChip/daysUntil，对应 F68-1 B46）
  已用 `git stash` pathspec 反证为并发在途既有失败。
- eslint：4 个触及文件 0 error / 0 warning。
- vite build：成功（5.79s）。

## 遗留 / 建议（收尾复核后订正）
- quote-history-01：复核确认「成交参考区间智能推荐」其实**已完成**——真实实现是 `src/pages/PptQuote/quoteRecommend.ts`（R102 建模 + R176 床位归一化投影，`quoteRecommend.test.ts` 19 单测全过），经 `usePptQuote.ts` 计算、`QuoteEditor.tsx` 渲染 total_range/per_bed_range/projected_total/matches/module_ranges 全字段。R79 记的 `QuoteHistoryDashboard.tsx` / `src/lib/quoteRecommendation.ts` 是幽灵文件名，据实订正为 F49-5「已完成却挂待办」，**不要重造**；B5 仅『胜率趋势看板』另一半仍开放。（教训：判『未做』前须按功能语义 grep，不能只认上一轮记的文件名。）
- prompt-fabscan-03：落点在在途 BidWorkspace（bidTypes.ts / useBidWorkspace.ts 均未提交），本轮按规则绕开并登记 F80-3，待该域在途落地后再做，与 B42/B46 同堵一处。
- round 双线（.loop/ledger=80 vs 权威 _loop_state=82）建议约定不重叠号段或单一写者，延续 F49-1 处置思路。

## 补丁与文件
- 补丁脚本：`scripts/r80_fact_grounding_single_source.py`、`scripts/r80_ledger_writeback.py`
- 改动文件：solFactGrounding.ts、FactGroundingRail.tsx、SolutionDeliveryScreen.tsx、solFactGrounding.test.ts、.loop/ledger.json
