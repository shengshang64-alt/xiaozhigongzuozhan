# Z01–Z03 激活验收报告

- 日期：2026-11-16 ｜ 执行：Zcode ｜ 前置：用户授权重启，重启前新鲜备份
- 结果：**激活成功，全部验收项通过；过程中发现并修复 2 个 bootstrap 缺陷**

## 一、激活前备份

| 项 | 值 |
|---|---|
| 备份位置 | `D:\重要文件\工作的小程序\zb-backups\z03-activation-20261116\` |
| 验证 | `integrity_check ok` × 2；12 关键表计数与运行库一致（bid_projects 30 / users 9 / team_members 7） |

## 二、重启与验收（PocketBase 0.40.4，原参数重启）

| # | 检查项 | 结果 |
|---|---|---|
| 1 | 服务健康 | ✅ 200 |
| 2 | Z01 匿名业务写 | ✅ 401 `{error:"authz_denied", reason_code:"no_token"}`（新中间件签名） |
| 3 | Z01 匿名 /api/team/me | ✅ 401 + reason_code |
| 4 | Z01 editor→writer 迁移 | ✅ 修复后 3 条迁移（admin×2 / writer×3 / viewer×2） |
| 5 | Z02 集合与默认工作区 | ✅ workspaces(1, is_default) / workspace_members(4 active) |
| 6 | Z02 bid_projects 回填 | ✅ workspace_id 30/30；workspace_id/created_by/updated_by/revision 四列就位 |
| 7 | Z03 集合 | ✅ deliverable_reviews / review_events 建表 |
| 8 | Z03 路由 | ✅ `/api/reviews` 403（匿名）、submit 路由命中中间件（匿名 401） |
| 9 | `$security.sha256` | ✅ 临时探针哈希逐字节吻合（`3b6a467d…2975`），验证后已删除探针并重启 |
| 10 | 激活后全量回归 | ✅ 测试 5605 通过 / 失败仍为基线同款 4 文件 7 用例；lint 154 与基线一致 |

## 三、发现并修复的缺陷（激活验收的价值）

1. **Z01 迁移不可达**：editor→writer 迁移代码位于 team_members 集合存在时的早退 `return` 之后，生产环境（集合已存在）永远执行不到。修复：集合创建改为条件分支，迁移移出早退路径（team_auth.pb.js onBootstrap）。
2. **Z02 回填静默失败（两次）**：① 筛选器拼 `|| workspace_id = null` 语法报错被空 catch 吞掉——PB 未设置的可选 text 字段存 `''` 而非 NULL，单条件 `= ''` 即可命中；② 改用 `$app.db().newQuery(...).all()` 后报 `Invalid variable type: must be a pointer`——本构建（0.40.4）JSVM 不支持该调用形态。修复：回到单条件筛选 + 失败必记 `$app.logger().error`（日志位于 auxiliary.db `_logs` 表——本次排查确认的日志位置，后续卡片沿用）。

## 四、给用户的冒烟建议（需真实账号，Zcode 无法代办）

1. 浏览器登录后新建/打开任一项目，应正常读写（身份仍为共享池 local-user，无体感变化）。
2. 「标书工作台」保存项目后，数据库中该记录应出现 `revision=1`、`workspace_id=默认工作区`、`updated_by=用户ID`。
3. 侧栏出现「复核中心」；无 token 直接 POST 业务接口应被拒。
4. 完整复核闭环（提交→审批→改内容自动失效）需要至少一名 writer + 一名独立 reviewer 账号，属 Z13 业务验收范围。

## 五、遗留

1. 360 信任区仍未加入（Z00 遗留 PARTIAL）——本次四次重启均成功，360 干扰未复现，但 Z04 worker 的子进程能力仍建议加入信任区后再验证。
2. `userCount: 1`（/api/team/status）与库内 users=9 不一致为既有行为（非本轮改动），登记备查不阻塞。
