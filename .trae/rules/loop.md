---
description: 在小智工作站执行一轮自主迭代时的流程、落盘口径与轮报格式。当需要"跑一轮/继续迭代/收尾记账/写轮报"时使用。
alwaysApply: false
---

# 自主迭代一轮（收尾落盘口径）

## 一轮只做一件事

宁可小而实，不要大而虚。做不完就做到哪算哪并如实记录，不留半成品。

## 开工先读，别重复劳动

1. `docs/evolution/_loop_state.json`（不存在视为首轮）
2. `docs/evolution/` 下**最近 3 份**轮报：上几轮做了什么、留了什么待办
3. `git status --porcelain`：有与本轮无关的残留改动，先提交或回滚，别把脏状态带进来
4. 任务选择顺序：P1 上轮轮报的"下一步" → P2 `_loop_state.json` 的 backlog 最高优先级 → P3 GitHub 对标缺口（每 3 轮至少一次）→ P4 自己实测可复现的真缺陷

## 收尾三件，缺一不可

**① 轮报** `docs/evolution/R{轮次}_{YYYYMMDD}.md`

- 表头：轮次 / 日期 / 主题 / 四门结果
- 每条问题用「问题 → 根因 → 修法 → 验证」四段式，附 `文件:行号` 与实测数字
- 「下一轮建议」+「遗留项」
- **写给非程序员看**：让用户自己点几下就能验证

**② 更新状态** `docs/evolution/_loop_state.json`

- `round` +1、`lastRound`（id / theme / verdict）
- `gates` 四个 pass/fail
- `backlog` 增删、`history` 追加
- 基线数字改动必须与 `eslint-budget.json` 和 `AGENTS.md` 三处同源

**③ 提交** `git add -A && git commit -m "R{轮次} {主题一句话}"`，只提交本轮相关改动，无关改动排除。

## 证据纪律

- 每条结论附「命令原文 + 关键输出几行」。没有实际运行输出，不许写结论。
- 能拿真实数据验证的（PB 真实记录 / 真实招标文件 / 真实产物），不要只跑单测。
- 数字要可核对：字数、条数、`文件:行号`，让人一眼能复查。
- 轮报与账本不一致时，以**当场实跑**为准，并在轮报里写明差异。

## 与本轮相关的技能

- 完整版作业手册：`Qoder自主迭代提示词-v2.md`（驱动器 `scripts/autoloop.mjs` 抽取 `PROMPT-BEGIN/END` 之间正文）
- 一轮迭代 + 并发安全落盘：技能 `xiaozhi-autoloop-round`
- 源码回传约束：技能 `vibex-app-source-roundtrip`
