# Z03 交付报告：复核领域、内容哈希与失效传播

- 日期：2026-11-16 ｜ 执行：Zcode ｜ 依据：优化设计方案第七章 Z03 卡 + 第二章复核合同
- 状态：**代码完成、测试通过；随下次 PocketBase 重启激活**（与 Z01/Z02 同批）

## 一、改动清单

| 文件 | 变更 |
|---|---|
| `pocketbase/pb_hooks/deliverable_reviews.pb.js`（新增） | ① bootstrap 幂等创建 `deliverable_reviews` / `review_events`（规则全 null，仅 Hook 可写；事件集合无 update 语义）；② 内容身份：`content_hash = sha256(canonicalJson(内容快照))`，规范化 = UTF-8 + 字符串 CRLF/CR→LF + 对象键码点排序 + 数组保序 + 紧凑序列化；快照按第二章清单（含封面元数据的保守扩展），排除派生分析/工作流/结果字段；③ `POST /api/bid_projects/{id}/reviews/submit`：服务端重算，client 不符 409 CONTENT_CHANGED，同哈希 pending 幂等返回，新哈希作废旧 pending；④ `POST /api/reviews/{id}/{action}`（approve/reject，设计稿 `:action` 记法按本项目 `{param}` 风格实现）：reviewer/admin 能力 + **作者回避（管理员同样受限）** + expected_hash 410 + **审批时项目内容重算**（三重判据）+ 驳回必填意见 + 重复审批返回终态不追加事件；⑤ `GET /api/reviews`：writer 仅见自己提交，reviewer/admin 全量（workspace 服务端过滤 Z10 收口）；⑥ 冻结来源清单 `source_manifest`（每字段 sha256+长度，不落正文）+ `source_manifest_hash` |
| `pocketbase/pb_hooks/bid_projects.pb.js` | PATCH 保存后**内容变化失效传播**：补集判据（非内容字段白名单外的一切字段变更都算内容变化，失败关闭方向），该项目 pending/approved 复核全部置 superseded 并写 invalidate 事件；即便此处遗漏，审批与导出前重算兜底（三重判据） |
| `pocketbase/pb_hooks/team_auth.pb.js` | 通用写中间件排除 `/api/reviews`（复核端点自行鉴权——否则复核员会被"写能力"检查挡住无法审批）；不影响其他业务写的收口 |
| `src/lib/canonicalHash.ts`（新增） | 前端同口径规范化 + WebCrypto SHA-256；用于提交前 client_content_hash 预检与三方对齐测试；正式判定以服务端为准 |
| `src/pages/Review/`（新增：index/ReviewPage/useReview） | 复核中心最小可用版：状态筛选（待复核/已通过/已驳回/已失效）、哈希前 12 位、驳回必填意见、审批确认框明示"内容哈希冻结 + 请先在工作台完成审阅"（防盲审）；按钮按 `review.decide` 能力显隐 |
| `src/lib/routeRegistry.ts` | 注册 `/review` 复核中心路由 |
| `scripts/fixtures/review-golden.json`（新增） | 9 个 golden 用例（键序/CRLF/数组序/嵌套/Unicode/null）+ 规范化规则文档，三方（服务端 JSVM/前端 TS/生成器）对齐基准 |
| `scripts/deliverableReviewShared.test.ts`、`src/lib/canonicalHash.test.ts`（新增测试） | 镜像一致性锁（AUTHZ×3 + REVIEW×3）+ golden 三方一致 + 作者回避/410/驳回必填/幂等/事件不追加/输入清单排除项的结构反例锁，20 用例 |

## 二、测试证据

| 检查 | 基线 | Z03 后 | 结论 |
|---|---|---|---|
| 新增测试 | — | 20/20 通过（服务端 10 + 前端 6 + 合同结构 4） | ✅ |
| 全量 vitest | 4 文件/7 用例失败，5545 通过 | **同样 4 文件/7 用例失败，5605 通过**（+60 = Z01 30 + Z02 10 + Z03 20） | ✅ 零新增失败 |
| eslint | 154（137e/17w） | **154（137e/17w）**（中途 3 处新告警已修复：未用常量/require 导入/effect 内同步 setState） | ✅ 零新增 |
| build tsc | 21 个既有 TS 错误 | **21 个，与基线 diff 为空**（中途 ReviewPage 未用导入 1 个，已修） | ✅ 零新增 |
| Hooks 语法 | — | `node --check` 全过 | ✅ |

## 三、验收对照（Z03 卡）

| 验收判据 | 达成方式 |
|---|---|
| 同输入 hash 相同；键序/换行规范化；数组顺序变化会变化 | golden fixtures 9 用例三方锁定（含反例锁） |
| 作者自审 403 | approve/reject 端点 `submitted_by === caller` → 403 author_self_review（管理员同受） |
| 复核员审批成功 | 能力 = reviewer/admin；approve 全链路（expected→重算→approved+事件） |
| 重复审批不重复事件 | 非 pending → 200 already_final，不写事件 |
| 驳回必须意见 | 400 comment_required |
| 任一输入变化得到 REVIEW_STALE | expected 不符 410；审批时项目重算不符 → superseded + 410 |
| 无法通过 PATCH stage_gates/manual_review 构造 approved | approved 唯一来源 = approve 端点；这两个字段已降级 checklist，不参与任何授权判定 |
| 审批事件可追溯到冻结来源清单 | review_events 只追加 + source_manifest 按字段哈希冻结 |

## 四、激活前检查单（与 Z01/Z02 同批重启）

1. 重启后 bootstrap 日志应出现 `deliverable_reviews collection created` / `review_events collection created`。
2. **运行时验证 `$security.sha256` 可用**（本卡唯一无法静态验证的 PB JSVM 依赖）：带 writer token 调 submit，若 500 且 message 指向 sha256 → 需替换为 `$app.db()` 自建哈希或 JSVM crypto 扩展（预案记录于此）。
3. 闭环冒烟：writer 提交 → reviewer 在另一账号审批通过 → PATCH 修改正文 → 复核自动 superseded → 再提交 → 驳回（填意见）→ 修改 → 再提交。
4. 回滚：`git checkout 43ae3f8 -- pocketbase/pb_hooks/` 并重启即回到无复核域状态；新增集合与事件记录保留（数据不删）。`ff_review_v2` 服务端开关随 Z04 导出门禁一并落位（本卡无正式导出路径，无回退风险面）。

## 五、未解决项

1. 生产实例未重启（Z01/Z02/Z03 同批待激活）；360 信任区问题同前（Z00 记录）。
2. 质检阻断门（approve 前置 quality_run 检查）依赖 Z07 规则引擎，本卡置空——approve 只做身份+哈希判据。
3. 三栏审阅 UI（左条款/中正文/右来源）与意见锚点（target_type/target_id/quote）按第四章完整规范在 Z05 落地；本卡复核意见为整单级。
4. 知识原子/模板版本的哈希输入项待 Z06（知识来源合同）后并入快照（当前清单已预留 schema 字段）。
