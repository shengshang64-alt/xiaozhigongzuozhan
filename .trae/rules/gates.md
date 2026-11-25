---
description: 小智工作站的四道门禁、当前实测基线与"只认当场实跑"纪律。任何改动前后都必须按此执行。
alwaysApply: true
---

# 门禁（改完必须逐条实测）

## 项目事实（先读，别猜）

- 医疗信息化售前工作台：React 19 + TypeScript + Vite 8 前端，PocketBase 后端，本地 8000 / 7000 / 7001 三端口。
- 核心价值只有一条：**产出可对外交付的标书 / 方案 / PPT。**
- 唯一权威入口：根目录 `AGENTS.md`（本文件是它的拆分子集，冲突时以 AGENTS.md 为准）。

## 四道命令，按顺序跑，全部实测

| # | 命令 | 通过标准 |
|---|---|---|
| 1 | `npx tsc -b` | 0 error |
| 2 | `CODEBUDDY_SAFE_DELETE_BULK_THRESHOLD=100000 npx vite build` | 构建成功 |
| 3 | `npx vitest run` | 全绿（既有 skip 不算失败） |
| 4 | `npx eslint .` | error 与 warning 均不超过基线 |

第 2 条**必须带前缀**：本机注入 safe-delete 守卫，阈值 50，而 `dist/assets` 有 260+ 文件，不带前缀会被批量删除拦截。

第 3 条整包一次跑不完（沙盒 2 核、单次约 175 秒上限）。301 个测试文件要按 jsdom / node 分 15 片跑，再用文件清单做集合校验「已跑 N / 全部 N、未覆盖为空」。分片口径与整包口径不一致时，以当场实跑为准并在轮报里说明。

## 当前基线（2026-11-26 当场实测）

- `tsc`：0 error，pass
- `build`：pass
- `vitest`：546 files（543 passed + 3 skipped）/ 6186 passed / 11 skipped（单命令整包实测）
- `eslint`：**0 error / 0 warning**（2026-11-25 eslint 全量重构轮，`eslint-budget.json` 的 `totals` 与账本同步）

## 口径纪律

1. **只认当场实跑。** 没有真实命令输出，不许写"已通过"。禁止用"读代码想象"代替运行，禁止把"应该会好"写成"已修复"。
2. **基线三处同源**：`eslint-budget.json` 的 `totals`、`docs/evolution/_loop_state.json` 的 `eslintBaseline`、`AGENTS.md` 门禁表里的数字，改一处必须同时改三处，`pnpm verify:eslint-budget` 会校验。
3. ~~**目前仍有已知口径漂移**：`_loop_state.json` 记 114/116，`eslint-budget.json` 记 105/11。~~ 2026-11-25 eslint 全量重构轮后三处已统一为 0/0，`verify:eslint-budget` 实测 PASS。**轮次账本漂移（`round` 与 `.loop/ledger.json` 不一致）仍未对账**，单列 backlog B47，对账前不许顺手改 `round`。
4. **只许下降，不许上调。** 要上调必须在当轮轮报里写明理由，且不得把上限抬到高于实测值。

## 假覆盖禁令

- 不许"自己写测试断言自己刚写的逻辑"来凑覆盖率——R83 已删掉 3 例这种"测试内自算布尔式"。
- 不许为了让门禁变绿去改哨兵测试、源码接线断言、`eslint-budget.json` 的桶口径。
- 新增扫描型守卫时，行锚一律写 `\r?\n`（或先 `split(/\r?\n/)`），不要依赖文件行尾。

## 不通过怎么办

修到通过；修不动就**回滚本轮改动**（`git checkout -- <改过的文件>`），在轮报里如实写「未通过 + 原因 + 已回滚」，绝不留半成品。门禁连续 2 轮不通过即停机。
