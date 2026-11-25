# R81（.loop/ledger.json 计数）｜资质核验闸门：主按钮旁路 + 核验失败静默放行

- 本轮编号说明：`.loop/ledger.json` round 80 → **81**；`docs/evolution/_loop_state.json` 由并发
  执行者推到 82，本轮在其 history 追加为 **R083**。两套计数属同一仓库的两个执行者（F49-1 已记），
  本轮在两边都写明了编号来源。
- 域：BidWorkspace ⑦ 组卷导出（`useBidWorkspace.ts` 的资质闸门）
- 收口项：**B43-qual-gate-fail-open**（backlog）＋ 巡检新发现的**主按钮旁路**（本轮升为 P1，先于 B43 修）
- 数据模型：**零 collection、零 pb_hooks 改动、无迁移**；提示词：**未动**（无 B 类流程）
- 既有裁定维持：① 硬拦截「默认拦 / 只有显式 "0" 才放行」不动；② 核验本身失败仍「只报告不拦截」，
  本轮没有把它升级成新的硬门禁；③ lint-debt-01（`exportBidWord` 的 exhaustive-deps 欠账）不重构，
  只保证本轮不新增第三处（`exportAllDocs` 的依赖表补齐）。

## 1. 缺陷与证据

### 1a. 主按钮旁路（本轮主要修复，P1）

「导出硬拦截」这个开关（`localStorage qual_hard_block`，R66 已把口径收敛成单一真源）此前只罩住了
**一条**路径：

| 导出入口 | 是否过资质核验 | 证据（HEAD 原文） |
| --- | --- | --- |
| ⑦ 组卷页「导出投标文件」`exportBidWord` | 过 | `useBidWorkspace.ts:10373` `const blocked = await warnExpiredQuals(); if (blocked) return` |
| ⑦ 组卷页**主按钮**「全套导出」`exportAllDocs` | **完全不过** | `useBidWorkspace.ts:10540-10563`：只判 `submissionGatesConfirmed`，紧接着 `setExportBusy("all")` → `await exportBidDocx(cur)` |

而 `exportAllDocs` 内部导出的正是**投标文件本体**（`exportBidDocx(cur)`）外加偏离表与三份报告。
后果：库里挂着已过期 ISO 认证、用户明明开着「导出硬拦截」，从主按钮照样能整包导出——
R66 修的是「开关显示与实际相反」，这次是「开关对一半的入口根本不生效」。同一族病灶，
本仓已第 N 次出现（F66-1 / F67-1 / F80-1：同一个口径各处各写一套、只有一半生效）。

### 1b. B43：核验失败静默放行（fail-open）

`warnExpiredQuals` 的 catch 分支原文是一条空注释：

```ts
} catch {
  /* 台账未建或网络异常时静默跳过，核验失败不阻断导出 */
}
return false
```

`/api/qual_certs/summary` 非 200（未建台账 / 401 未登录 / 500）、JSON 解析失败、断网，全部落到这里，
`return false` = 「没有风险」。**用户既没做成资质体检、也看不到任何提示，界面上却已经出现导出成功。**
这正是 F67-2 点名的「静默 continue 是最坏的失败方式」。可达路径逐条核对过：`src/lib/pbJson.ts:62,70-77`
（`!res.ok` 抛错、`res.json()` 抛错）、`pocketbase/pb_hooks/qual_certs.pb.js:144,210`（401/500）。

### 1c. 顺带查出：R71 留下的三例「Export Gate Integration」是假绿

`src/lib/qualHardBlock.test.ts:120-159` 三例的内容是：在测试里**自己手写**一个 `riskyAlerts` 数组，
再自己算 `isBlocked && riskyAlerts.length > 0` 并断言——既不 import 闸门、也不发请求，
证明的是布尔代数而不是真实闸门。并且这三例是被 R71 **嵌进**「跨文件哨兵」describe 里追加的
（文件末尾多一个 `})`，用例全名因此变成 `跨文件哨兵… > Export Gate Integration > Scenario A`）。
这与 R051/R069 反复点名的形态一致：断言「看起来覆盖了」，实际删掉真实接线它照样全绿。

## 2. 修法

| 位置 | 改动 |
| --- | --- |
| `useBidWorkspace.ts` `exportAllDocs` | 交卷闸门判定之后、`setExportBusy("all")` **之前**补 `const blockedByQuals = await warnExpiredQuals(); if (blockedByQuals) return`；依赖表补 `warnExpiredQuals`（否则新欠一条 exhaustive-deps）；文档行同步口径 |
| `useBidWorkspace.ts` `warnExpiredQuals` | catch 分支由静默改为可见告知（`toast.warning`，12s），**仍然 `return false`**——维持「只报告不拦截」；顺带修掉函数头 10330-10334 已走偏的注释（原文写「静默跳过」） |
| `src/lib/qualHardBlock.ts` | 仅补文档纪律：开关口径统一 ≠ 开关覆盖面统一，凡产出投标文件（含全套归档）的入口必须过同一道核验；只做内部留痕的报告类导出不套用 |
| `useBidWorkspace.export.test.tsx` | 新增 4 例真实端到端（见 §3） |
| `qualHardBlock.test.ts` | 删除 R71 三例假覆盖，换成 2 例源码接线哨兵；修正嵌套/多余 `})`；文件头补第④条约束说明 |

用户可见文案（新增一条，无删除）：

| 场景 | 旧 | 新 |
| --- | --- | --- |
| 资质核验接口不可用 | （无任何提示） | `资质核验未能完成，本次导出未做证书体检，请自行确认证书有效期` |

措辞按规范自检：不写「核验未通过」（未做核验 ≠ 不合格），不出现 `qual_hard_block` /
`/api/qual_certs/summary` / `bucket` / `alerts` 等内部字段名、接口路径或阶段编号。

## 3. 验证（四门 + 反向验证）

基线（本轮开工时实测，未改动前）：`Test Files 1 failed | 541 passed | 3 skipped (545)`，
`Tests 1 failed | 6165 passed | 11 skipped (6177)`；唯一失败
`src/components/bid-workspace/bidProjectListTable.test.ts`（B46/F68-1，BidWorkspace 并发在途，非本轮）。

1. **vitest 全量**：`541 passed files / 1 failed（同一条在途失败）/ 3 skipped`，
   `Tests 6168 passed | 11 skipped (6180)` —— 相对基线 **+3**（本文件净增：行为网 7→11、
   哨兵 13→12），无新增回归。
   - `useBidWorkspace.export.test.tsx` 新增 4 例：全套导出 ×（硬拦截开→阻断、零导出）、
     全套导出 ×（显式关→警告但照常导出）、单件导出 ×（接口抛错→照常导出但有可见告知）、
     全套导出 ×（接口抛错→照常导出但有可见告知）。这四例走的是真实链路：挂载 `useBidWorkspace`，
     mock `pbJsonRequest`（可切抛错）与 `./bidFiles`（记录调用顺序），不手写布尔式。
   - `qualHardBlock.test.ts` 新增 2 例哨兵：从 God Hook 源码里切出函数体（定位失败即显式报错，
     不允许 slice 出空串让断言空过——R051 的假绿形态），断言
     ① `exportBidWord` 与 `exportAllDocs` **都**调用 `warnExpiredQuals()`，且核验下标早于
     `exportBidDocx(`（否则「拦截」是马后炮）；② `warnExpiredQuals` 最后一个 catch 之后必须有
     `toast.warning` 且不得出现 `return true`，函数体收尾仍必须是放行。
2. **反向验证（证明用例不空过）**：`scripts/r81_reverse_verify.py on` 把两处修法精确退回旧写法 →
   目标 2 文件 **6 failed / 17 passed**（哨兵 2 例全红 + 行为网 4 例全红）；`off` 还原后逐字节一致
   （`restored identical=True`）。
3. **tsc**：`npx tsc -b` exit 2，**触及文件 0 error**；全仓仅 IntelCenter 9 条既有 error
   （`IntelCenterPage.tsx` ×8、`intelLedger.ts` ×1），本轮开工前后完全同列表 —— 并发在途（F80-2），
   未碰、不记在本轮头上。
4. **eslint**：按「同规则集对补丁前副本再跑一遍」取证（`scripts/r81_eslint_base.py`，把 `.orig` 备份
   以点文件放进原目录跑 `--no-ignore`，用完即删）：
   `useBidWorkspace.ts` 改前 **5 error / 9 warning** ≡ 改后 **5 error / 9 warning**（零新增）；
   `qualHardBlock.ts`、`qualHardBlock.test.ts`、`useBidWorkspace.export.test.tsx` 改前后均 **0/0**。
   那 5 条 error 全在 1645/1773/1836/3596/8889（HEAD 既有 `set-state-in-effect`），本轮 5 处 hunk 均在
   10330+ 且不含 effect/setState；10392 那条 exhaustive-deps warning 是 `exportBidWord` 的 lint-debt-01 既有欠账。
   临时点文件已全部删除，`git status` 无残留。本轮沾污足迹逐项可核：开工 87 → 收尾 92，
   多出的 5 项 = 3 个源文件（`qualHardBlock.ts`、`qualHardBlock.test.ts`、
   `useBidWorkspace.export.test.tsx`，开工时均干净）+ 本报告 + `docs/evolution/_loop_state.json`；
   `useBidWorkspace.ts` 开工即已被并发批次沾污，不计入本轮新增。
5. **vite build**：exit 0。
6. **真实库当场读数**（`:7000 /api/qual_certs/summary`，`X-Rh-User-Id: local-user`）：
   `total 34 / buckets {expired:4, critical:0, warning:0, ok:5, unknown:25} / alerts 4`。
   即当前库里就有 4 条已过期证书——本轮之前，这 4 条拦得住「导出投标文件」、拦不住「全套导出」；
   本轮之后两条主路径同口径。`unknown:25`（占四分之三）另开 B48，见 §4。

**本轮取证层级说明（不冒充更强的证据）**：真实库 API 读数 + 端到端 hook 行为网（挂载真
`useBidWorkspace`、mock 网络与 docx 输出汇）+ 源码接线哨兵 + 反向验证。

**未做浏览器点验，原因当场量出来了**（`scripts/r81_live_probe.py`，:7000 真实库）：
24 个未删除投标项目里，四个交卷闸门（parse/outline/compose/check）全确认的只有 **1 个**，
而这个项目 `bid_chapters` 没有正文；**同时**满足「四闸门确认 + 有正文」的候选为 **0 个**——
也就是真实库里没有任何项目能自然点到 ⑦ 组卷页那个「全套导出」主按钮并真的出文件。
要现场点验就必须先给某个真实项目补闸门确认与正文，那是造数据而不是验证，本轮不做。
这与 F38-3（真实库仅 1 个项目可进模拟评标）是同一个既有限制。该缺口如实留在这里，不当作已实机验证。

## 4. 为什么这样修、以及没修什么

- **不推翻「只报告不拦截」**：1b 只把静默改成可见，`return false` 一字未动；哨兵第②条正是把这个裁定
  钉住（将来谁想把核验失败升级成阻断，测试会红并要求先取得裁定变更）。
- **不新增 collection / 不改 pb_hooks**：全套导出复用同一次 summary 请求，会话内判定，零后端改动。
- **未套用到偏离表/技术参数/采购清单三条导出**：`bidFiles.ts` 注释自陈偏离表「属投标文件组成部分」，
  是否应与正文同闸门属产品判断，本轮不擅自扩大拦截面 → 已开单 **B47**（见账本 backlog）。
- **`unknown` 桶（库里 34 条证书有 25 条未登记有效期）对闸门完全不可见**：这是口径问题不是接线问题，
  改判定口径需真实语料驱动，不在本轮动；已正式开单 **B48-qual-unknown-bucket-invisible**。
- **在途保护**：`useBidWorkspace.ts` 的在途改动经核对是 **T3（2026-11-22）回收站策略**——删掉
  「进入回收站视图即对超 30 天条目静默发 DELETE」的 useEffect，改为标记「待人工彻底删除」（-29/+5，
  集中在 1505/1808 两区）。`git diff -U0` 对 `warnExpiredQuals|readQualHardBlock|qual_certs|exportBidWord|exportAllDocs`
  四个关键字在在途 hunk 里命中 **0 处**，即闸门代码是已提交内容、只是文件级被并发批次占着；
  本轮 5 处补丁全部锚在 10330+ 的已提交区，收尾 `git diff` 复核 T3 两区 hunk 原样保留。
  顺带记下：那条「静默自动彻底删除」被改成人工确认，与本仓「删除一律先入回收站、不许物理删」的
  纪律同向，本轮不评判其归属，但它是同一类「静默不可逆动作」病灶的又一次收口。

## 5. 文件清单

| 文件 | 状态 | 本轮改动 |
| --- | --- | --- |
| `src/pages/BidWorkspace/useBidWorkspace.ts` | 在途（并发批次）| 5 处 hunk：全套导出补核验、依赖表补齐、catch 可见化、两处注释口径 |
| `src/pages/BidWorkspace/useBidWorkspace.export.test.tsx` | 本轮沾污（原干净）| +4 例端到端；mock 增加可控抛错开关 |
| `src/lib/qualHardBlock.test.ts` | 本轮沾污（原干净）| −3 例假覆盖、+2 例接线哨兵、修正嵌套、文件头补第④条 |
| `src/lib/qualHardBlock.ts` | 本轮沾污（原干净）| 仅文档纪律 |
| `scripts/r81_qual_gate.py` | 工作区（MedPreSales）| 补丁脚本，15 个锚点先 check 后 apply，全部 `assert count==1` |
| `scripts/r81_fix_sentinel.py` | 同上 | 哨兵收尾判据修正（`fnBody` 切到收尾行之前，不能断言包含收尾行） |
| `scripts/r81_reverse_verify.py` / `r81_eslint_base.py` | 同上 | 反向验证 / eslint 改前改后同规则集对照 |
| `scripts/r81_live_probe.py` | 同上 | 真实库探测：资质 summary 读数 + 有没有项目能自然点到「全套导出」 |
| `scripts/r81_paths.py` / `r81_gate.py` / `r81_vitfail.py` / `r81_vitsum.py` | 同上 | 跨工作区跑四门的通用外壳与 UTF-8 摘要提取（绕开控制台 GBK 乱码） |
| `scripts/r81_diffcheck.py` / `r81_verify_diff.py` / `r81_dirty_delta.py` / `r81_final_audit.py` | 同上 | 在途避让核对 / 补丁后 diff 复核 / 沾污足迹对账 / 收尾自检 |

## 6. 规律（写入 newFindings）

- **F81-1**：开关类配置修完「口径」之后必须再问一遍「**覆盖面**」——R66 统一了 `qual_hard_block`
  的读法，却没人检查有哪些导出入口根本不读它。判据：改任何持久化开关，除了 grep 读取点，
  还要列出「该开关声称管辖的所有动作」逐条核对是否真的走到判定。
- **F81-2**：**「静默跳过」的 catch 是最容易长回 fail-open 的地方**；修法必须同时给出
  「可见告知 + 单测能注入失败」两件事，否则下一轮又会退化成注释。
- **F81-3**：测试若在自己内部重算被测量（手写数组 + 布尔式），它永远绿。哨兵要盯**接线**
  （谁调了谁、顺序对不对），端到端要盯**行为**（mock 到边界，断言真实调用与提示）。
