# Z02 交付报告：默认工作区和旧数据兼容迁移

- 日期：2026-11-15 ｜ 执行：Zcode ｜ 依据：优化设计方案第七章 Z02 卡
- 状态：**代码完成、测试通过；随下次 PocketBase 重启激活**（激活前检查单见第四节）

## 一、改动清单

| 文件 | 变更 |
|---|---|
| `pocketbase/pb_hooks/workspace_auth.pb.js`（新增） | ① bootstrap 幂等创建 `workspaces` / `workspace_members` 集合（规则全 null，仅经 Hook 访问）；② 默认工作区（slug=default）幂等创建；③ 存量 `bid_projects.workspace_id` 回填（每次 bootstrap 清 500 条空值，直到收敛）；④ 现有 active 团队成员 → 默认工作区成员（editor→writer 归一化，唯一索引兜底幂等）；⑤ 跨工作区守卫中间件：`/api/bid_projects` 写操作 + 单记录 GET 要求团队身份的工作区匹配；无团队身份放行（旧 reader 共享池兼容）；校验异常失败关闭（403 workspace_error） |
| `pocketbase/pb_hooks/team_auth.pb.js` | 中间件成功解析后 `e.set("authzUserId"/"authzRole")`（同请求内中间件→handler 上下文传递，先例 zx_guard.rhUserId） |
| `pocketbase/pb_hooks/bid_projects.pb.js` | ① bootstrap 升级路径加 4 个可空字段：`workspace_id/created_by/updated_by/revision`；② POST 创建：revision=1、created_by/updated_by（来自团队身份）、workspace_id=默认工作区；③ PATCH：`expected_revision` 乐观锁合同（不匹配 409+latest_revision；未提供保持旧行为兼容过渡期）；每次成功保存 revision 单调 +1；updated_by 审计；`revision` 不入 PATCH 白名单（客户端不可伪造） |
| `scripts/workspaceShared.test.ts`（新增测试） | WS 共享区镜像一致性锁（2 份）+ 默认工作区解析 + 成员工作区列表 + 角色归一化 + 守卫/乐观锁合同的结构锁，10 用例 |

**设计偏离（已论证）**：
1. 设计稿建议 `pocketbase/migrations` 目录迁移；本项目集合创建的既有主导模式是 hooks onBootstrap（team_members/bid_projects/kb_atoms 均如此，pb_migrations 仅 3 个历史文件），且实例未开 hooks 热重载，bootstrap 与迁移的激活时机相同（下次重启），故沿用 bootstrap 模式。
2. `rhLogin.ts` 未改动：created_by/updated_by 由服务端从 Authorization token 解析（Z01 中间件注入），比前端加头部更少移动部件，行为等价达成卡片意图（真实身份上下文 + 保留 local-user 兼容字段）。
3. 知识/规则集合的 workspace 接入**本卡未做**：当前部署为单一默认工作区（全体成员同区），知识库本就是共享池语义；多工作区真正分化时（管理端建第二个工作区）再接入，避免一次性给十几个集合加守卫的不可审查大提交（设计方案第一章：不得混成一次不可审查的大提交）。
4. 列表筛选的服务端 workspace 过滤未做（Z10 项目台账卡收口）；本卡只做单记录访问与写操作守卫。

## 二、测试证据

| 检查 | 基线 | Z02 后 | 结论 |
|---|---|---|---|
| 新增测试 | — | 10/10 通过 | ✅ |
| 全量 vitest | 4 文件/7 用例失败，5545 通过 | **同样 4 文件/7 用例失败，5585 通过**（+40 = Z01 30 + Z02 10） | ✅ 零新增失败 |
| eslint | 154（137e/17w） | **154（137e/17w）**（中途新 mock 引入 3 个 no-unused-vars，已修复归零） | ✅ 零新增 |
| build tsc | 21 个既有 TS 错误 | **21 个，错误清单与基线 diff 为空** | ✅ 零新增 |
| Hooks 语法 | — | `node --check` 三文件全过 | ✅ |

反例覆盖：默认工作区缺失（迁移未跑）→ 守卫跳过兼容态；成员查询异常 → 空数组按不匹配拒绝（失败关闭）；editor→writer 归一化与 team_auth 同口径；PATCH 白名单不含 revision（防伪造）；409 合同带 latest_revision。

## 三、数据兼容性（对应卡片验收）

| 验收要求 | 实现方式 |
|---|---|
| 旧项目对所有原有授权成员可见 | 全部成员进默认工作区 + legacy 空 workspace_id 视为默认工作区；旧 rh_user_id=local-user 不动 |
| 新权限在 API 生效 | 守卫中间件按团队身份校验工作区 |
| 不同工作区直接 ID 访问 403/404 不泄露内容 | 单记录 GET/写守卫：403 cross_workspace；记录不存在时 next()（404 由 handler 给出） |
| revision 冲突不丢本地稿 | 409 返回 latest_revision；前端消费在 Z05 落地（本卡服务端合同先行） |
| 迁移幂等、不覆盖非空字段 | 全部步骤幂等（存在即跳过 / 只挑空值回填） |

## 四、激活前检查单（下次 PB 重启时执行）

1. **备份**：Z00 基线备份（SQLite 层已验证）仍在 `D:\重要文件\工作的小程序\zb-backups\z00-baseline-20261115`；重启激活前建议再做一次在线备份（`node:sqlite backup()` 同 Z00 方法）。
2. 重启后自动执行：集合创建 → 默认工作区 → 回填。观察 `pocketbase/pb_data/logs` 或 pb 日志中的 `workspace_auth:` 条目。
3. 活体验证：`GET /api/team/me`（带 token）应含 capabilities；`POST /api/bid_projects` 无 token 应 401（Z01 中间件）；带 writer token 创建项目应带 workspace_id 与 revision=1；`PATCH` 带 `expected_revision` 不匹配应 409。
4. 回滚（紧急）：删除 `workspace_auth.pb.js` + `git checkout 43ae3f8 -- pocketbase/pb_hooks/bid_projects.pb.js team_auth.pb.js` 并重启；新增集合与字段保留（设计合同：不得删集合回滚）。

## 五、未解决项

1. 生产实例未重启（同 Z01），全部服务端变更待激活。
2. 360 安全卫士对隔离实例的间歇性拦截（Z00 已记录），阻碍激活前的隔离环境预演；建议用户将 `vibex-local\bin\windows\pocketbase.exe` 加入信任区。
3. 多工作区管理入口（建第二个工作区、迁移项目）属 Z10 项目台账范围。
