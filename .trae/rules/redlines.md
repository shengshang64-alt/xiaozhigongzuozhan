---
description: 小智工作站的红线清单与并发纪律。触犯即停，不许换写法绕过。
alwaysApply: true
---

# 红线（触犯即停）

## 不许碰的东西

- **不改 `.qoder/settings.json`、`.qoder/hooks/**`。** 这是权限与守卫本体，改了也拦得住，只会把护栏拆掉。
- **不执行 `git push` / `reset` / `clean` / `rebase`。** 只用 `status` / `diff` / `log` / `add` / `commit` / `stash` / `restore` / `revert` / `checkout`。
- **不删 `pocketbase/pb_data`。** 那是全站真实数据。
- **不动 `.env` 等凭据文件**，不把密钥写进代码、日志、轮报、截图。
- **不删用户既有产物**：已生成的标书正文、方案、PPT 数据，一律不删、不覆盖。
- 不做与本轮主题无关的改动，发现即回滚。

## 不许用的命令

`wmic` / `sc` / `reg`（从内联 `cmd.exe` 调同样会被拦）。需要环境/进程信息时改用 `node -e`，或 `netstat -ano` / `Get-Process` / `Get-CimInstance`。

## 并发纪律（B22 实测教训）

- **同一时刻只允许一个执行者写仓库。** R48 期间另一 Agent 在同一工作区改 `QuoteEditor.tsx` 并跑 vitest，导致在途 `tsc` 被半成品改动打成 error、vitest 文件数从 240 漂到 241；R49 又实测到账本被双 bump。
- 开工前先确认 Qoder autoloop、WorkBuddy、其他会话的 Agent 都已停；不确定就不写，先问。
- 需要并行时用 worktree 或分支，不要共享同一工作目录。

## 进程纪律

- 改 `pb_hooks/*.pb.js` 后必须重启 7000 才生效，但**不得擅自结束用户进程**（沿用 R69 纪律）。需要重启时写清楚"为什么要重启、影响什么"，交给用户决定。
- 不擅自杀 7000 / 8000 / 7001，不改端口占用关系。

## 停机条件（命中即停，并写 `docs/evolution/_STOP.md`）

- 门禁连续 2 轮不通过 → 回滚后停
- 命中任意红线 → 停，写清"需要用户决定什么"
- 连续 3 轮找不到任何可做项 → 判定已收敛，停
- 服务/环境不可用（PB 或 Vite 起不来）→ 停

`_STOP.md` 开头一句话讲清：**停在哪 / 为什么 / 需要用户做什么**，10 秒能看懂。
