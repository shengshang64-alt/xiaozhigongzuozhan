# Z04 交付报告：Node 正式导出执行器与任务恢复

- 日期：2026-11-16 ｜ 执行：Zcode ｜ 依据：优化设计方案第七章 Z04 卡 + 第二章导出合同
- 状态：**代码完成；任务生命周期（冻结→claim→渲染→complete→ready→签名下载）已实弹验证通过**
- 环境事实：PB 已激活（Z01–Z03 生效）；测试产物为 `test_` 前缀演练任务，非正式件

## 一、架构（实测探测后定版）

```
用户(writer/admin) ──POST /api/exports──▶ PocketBase Hook（门禁+状态权威）
      │  gate: approved 复核 + 导出前哈希重算(三重判据) + 幂等键
      │  冻结 payload = Z03 内容快照 JSON → export-store/payloads/{job}.json
      ▼
export_jobs(queued) ◀──claim(lease 300s)── Node Worker(pnpm worker, :7090)
      │                                      │ 读 payload → docx 渲染
      │                                      │ tmp → 容器校验 → rename outputs
      │◀──complete(文件存在性+大小校验,采信哈希)─┘
      ▼
   ready ──GET /api/exports/{id}(requester/admin)──▶ 签发 HMAC 下载令牌(300s)
                                                    ▼
                                    Worker 本地 :7090 验签 → 流式发 DOCX
```

**关键平台事实（探针实测，写入合同）**：
1. 本构建（0.40.4）JSVM `e.blob` 不可用（四种字节形态全拒）→ 下载字节由 Worker 本地服务提供，PB 签发 HMAC 短时效令牌（鉴权权威仍在 PB）。
2. `$security.sha256File` 不存在；JSVM 无法对二进制做 SHA-256（字符串化经 UTF-8 重编码破坏二进制）→ complete 降级为存在性+大小校验，采信 worker 通道哈希；补偿控制：export-store 仅本机进程可达（X-Worker-Token）、worker 侧容器校验、记录哈希可供事后 Node 工具复验。
3. PB JSVM headers 键为**下划线形式**（`x_worker_token`，zx_guard 的 `x_rh_user_id` 先例）——只查连字符形式会永远 403。
4. `$os.readFile` 返回**字节数组**（非字符串），须经 `String.fromCharCode.apply` 转换。

## 二、改动清单

| 文件 | 内容 |
|---|---|
| `pocketbase/pb_hooks/export_jobs.pb.js`（新增） | export_jobs 集合（唯一索引 requester+idempotency_key）；`POST /api/exports`（REVIEW_REQUIRED/REVIEW_STALE 门禁+幂等+payload 冻结）；`GET /api/exports/{id}`（requester/admin + 签名下载 URL）；worker 通道 claim/complete/fail/health/seed-test-job（X-Worker-Token 三变体校验，全 fail-closed）；lease 300s + 过期重领 |
| `pocketbase/pb_hooks/team_auth.pb.js` | 中间件排除 `/api/exports-worker`（worker 通道自持凭据；用户侧 `/api/exports` 仍受通用写门禁） |
| `services/export-worker/src/{index,storage,renderers/renderBidDocx}.mjs`（新增） | 单进程 Node：claim 循环 + payload 渲染（投标正文/偏离表，docx 包）+ tmp→rename→complete + 本地下载服务（HMAC 验签/时效/文件存在性，缺失 410）；共享令牌首次启动自生成 |
| `package.json` | 新增 `worker` 脚本 |
| `.gitignore` | `pocketbase/export-store/`（payload/产物/令牌不入库） |
| `scripts/exportJobsShared.test.ts`（新增测试） | 镜像一致性（AUTHZ×2/REVIEW×2/EXPORT×7）+ 门禁/幂等/lease/fail/seed 结构锁 + Worker 合同锁，18 用例 |

## 三、实弹验证证据（2026-11-16）

| 项 | 结果 |
|---|---|
| 全生命周期 | ✅ seed(queued) → claim(running/attempt=1) → 渲染 → complete → **ready**（哈希 `cc9689060a…`，单次尝试） |
| 产物 | ✅ 8,941B；ZIP 本地头+EOCD 合法；document.xml 含标题/章节正文/版本溯源行（内容哈希+执行器标识） |
| 签名下载 | ✅ HMAC 令牌 200（8,941B 全量）；过期令牌 410；无认证状态查询 403 |
| 门禁（静态） | ✅ REVIEW_REQUIRED / REVIEW_STALE / 幂等唯一索引 / ready 提交点 / fail 语义 / seed 隔离（结构锁 18/18） |
| 回归 | test 5623 通过（+18，失败仍为基线同款 4 文件 7 用例）；lint 154（与基线一致）；build TS 错误集与基线一致 |

## 四、过程中修复的缺陷（全部记入合同）

1. worker 路由缺 EXPORT-SHARED 镜像 → `__expWorkerToken is not defined`（JSVM 镜像纪律的又一次教训）
2. 顶部遗留无效共享区副本（JSVM 不执行）→ 删除，镜像数锁定 7
3. `$os.readFile` 字节数组需 fromCharCode 转换（`String(b)` 产生逗号数字串）
4. headers 键形式：`x_worker_token`（下划线）——只查连字符永远 403
5. claim 响应缺 `payload_path` 字段 → worker `payload_missing`
6. seed 路由缺 REVIEW-SHARED 镜像 → `__revBuildSnapshot is not defined`
7. 重启脚本中文路径被 PowerShell 5.1 ANSI 误读 → 曾产生乱码数据目录的流浪实例（已清理，未落盘）；改回 bash 内联传参（已验证可靠）

## 五、与设计方案的偏差（已论证）

1. Worker 用 `.mjs` 而非 `.ts`：避免为单进程引入 tsx/ts-node 工具链（设计方案"单进程、无 Redis、运维简单"的运维优先原则）；类型约束由结构锁测试承担。
2. 下载分两层（PB 签发 + Worker 发字节）：平台能力所迫（e.blob 不可用），鉴权权威未转移。
3. **浏览器正式导出入口尚未关闭**：卡片要求"每迁一种就关闭对应浏览器正式入口"——但关闭动作涉及 `useBidWorkspace.ts`（存在用户未提交改动，避免混入不可审查变更集），且正式提交路径需用户账号冒烟后才具备切换条件。当前双轨并存：`POST /api/exports` 已可用，浏览器直出待用户验证 worker 产物后于 Z05 关闭（transformer：`formal_export_mode` 常量已在 submit 处预留）。**此为 Z04 的 PARTIAL 项**。
4. 渲染器 v1 限制：format_settings 精细排版未对齐浏览器 formatted 版；目录对照表未纳入；golden 对照迭代归 Z05/Z12。

## 六、回滚

1. 停 worker（结束 node 进程）；`formal_export_mode` 置 false（submit 立即拒绝新任务）。
2. `git checkout 43ae3f8 -- pocketbase/pb_hooks/` + 重启 → 回到无导出域状态；export_jobs 集合与 ready 产物文件保留（不删数据）。
3. queued/running 冻结：无 worker 领取即自然冻结；恢复后 lease 过期重领。

## 七、给用户的冒烟路径（需账号）

1. 复核中心（/review）用 reviewer 账号审批一个提交（当前只有整单级意见，Z05 补三栏审阅）。
2. 登录态 `POST /api/exports {project_id, deliverable_type:"bid_document", idempotency_key:"t1"}` → 202 → `GET /api/exports/{job_id}` → ready 后取 download.url 下载。
3. 验证通过后告知 Zcode：关闭浏览器正式导出旁路（Z05 第一动作）。
