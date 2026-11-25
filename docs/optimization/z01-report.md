# Z01 交付报告：统一鉴权与三角色路由

- 日期：2026-11-15 ｜ 执行：Zcode ｜ 依据：优化设计方案第七章 Z01 卡
- 状态：**代码完成，测试通过；生产实例重启后生效**（见"未解决项"）

## 一、改动清单

| 文件 | 变更 |
|---|---|
| `pocketbase/pb_hooks/team_auth.pb.js` | ① 业务写统一鉴权中间件：失败关闭（无 token 401 / 假 token 401 / 非成员·停用·未知角色 403 / 判定异常 403），废除空 catch 放行；② 角色值域扩为 `admin/writer/reviewer/viewer`，旧 `editor` 永久兼容为 `writer`，bootstrap 幂等迁移存量档案；③ 成员接口角色校验：未知角色 400（废除静默降级 editor）；④ `/api/team/me` 返回 `capabilities` 位；⑤ 拒绝事件写 `$app.logger()` 审计（reason_code）；⑥ 最后管理员保护（R47/F19）保留；⑦ 共享纯函数以 `===AUTHZ-SHARED-…===` 镜像区存于 5 个回调内（JSVM 顶层作用域不可见约束，先例 intel_center），一致性由测试锁定 |
| `src/lib/authz.ts`（新增） | 前端能力映射（7 能力 × 4 角色），失败关闭；`AUTHZ_V2` 展示层降级开关 |
| `src/lib/teamAuth.ts` | `TeamRole` 扩四角色；`normalizeTeamRole`（editor→writer，未知→null）；缓存档案读取侧归一化；`TEAM_ROLE_LABELS` 更新 |
| `src/components/shell/RouteGuard.tsx`（新增） | adminOnly 路由直连 URL 渲染 403 页；无档案/停用/未知角色一律拦截 |
| `src/components/shell/TabbedOutlet.tsx` | 页面渲染包 `RouteGuard`（体验层守卫） |
| `src/pages/Team/useTeam.ts`、`TeamPage.tsx` | 角色选项/描述更新为四角色 |
| `scripts/teamAuthShared.test.ts`（新增测试） | 镜像一致性锁（5 份字节级）+ 归一化/解析/能力矩阵 19 用例 |
| `src/lib/authz.test.ts`、`src/components/shell/RouteGuard.test.tsx`（新增测试） | 能力矩阵 + 路由守卫反例（writer/reviewer/viewer/无档案/未知角色/停用访问 adminOnly 页全部拦截） |

**设计偏离（已论证）**：设计稿命名 `pb_hooks/lib/authz.js`；因 PB v0.40 回调重定位使文件顶层作用域对回调不可见（项目内 intel_center 已验证并有注释警告），require 加载未在本环境实证，鉴权属关键路径，故改用项目已验证的镜像共享区模式。功能等价，单测锁一致性。

**设计偏离 2**：`ff_authz_v2` 服务端按工作区开关依赖 Z02 的 workspace 集合，本卡先落地展示层单点常量 `AUTHZ_V2`（`src/lib/authz.ts`），Z02 引入 workspace 后由服务端开关取代。

## 二、测试证据

| 检查 | 基线（Z00） | Z01 后 | 结论 |
|---|---|---|---|
| 新增测试 | — | **30/30 通过** | ✅ |
| 全量 vitest | 4 文件/7 用例失败，5545 通过 | **同样 4 文件/7 用例失败，5575 通过** | ✅ 零新增失败（+30 全为新增用例） |
| build `tsc -b` | 21 个 TS 错误（SolutionStudio 等，既有） | **21 个，错误清单 diff 为空** | ✅ 零新增 |
| eslint | 154 problems（137e/17w） | **154（137e/17w）** | ✅ 零新增 |
| Hooks 语法 | — | `node --check` 通过；5 镜像；空 catch 放行已移除 | ✅ |

反例覆盖（对应验收"无 token、假 token、inactive、未知 role、存储异常均拒绝"）：`teamAuthShared.test.ts` 9 个解析反例 + 能力矩阵 4 组 + 归一化 3 组；`RouteGuard.test.tsx` 7 个直连 URL 反例。作者回避在 Z03 复核域实现（本卡能力矩阵已含 `review.decide`，服务端 API 尚无审批端点可测）。

## 三、生效条件与未解决项

1. **生产实例未重启**：PocketBase（PID 20908，:7000）在旧 Hooks 上运行，本卡服务端变更需重启后生效。重启属用户生产操作，未擅自执行。重启后建议按顺序验证：`GET /api/team/status`（200）→ 无 token POST 业务接口（应 401）→ viewer token 写（应 403）。
2. **360 安全卫士干扰**：Z00 已记录的隔离实例启动问题同样阻碍本卡的服务端集成测试（备选方案：用户将 `vibex-local\bin\windows\pocketbase.exe` 加入 360 信任区）。
3. **旧前端版本的 editor 显示**：老 reader 对 `writer` 显示原始值（无标签映射），只读不受影响——符合设计方案"旧 reader 对未知角色只读"预期。

## 四、回滚步骤

1. 展示层：`src/lib/authz.ts` 中 `AUTHZ_V2 = false`（恢复旧"隐藏菜单"行为，直连 URL 不拦）。
2. 服务端：`git checkout 43ae3f8 -- pocketbase/pb_hooks/team_auth.pb.js` 并重启 PocketBase。**注意**：回退后旧中间件不再拦匿名写（旧缺陷回归），仅限紧急情况，且按设计方案不得恢复"无复核正式导出"。
3. 数据：bootstrap 迁移只把 `editor`→`writer`，不删不改其他字段；如需逆向前提是先回退 Hooks 再手工 `UPDATE team_members SET role='editor' WHERE role='writer'`（不建议——写能力等价，仅标签差异）。
