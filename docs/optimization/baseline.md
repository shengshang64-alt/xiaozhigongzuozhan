# Z00 基线冻结报告（baseline.md）

- 生成时间：2026-11-15 21:20（本地）
- 执行代理：Zcode（按《OpenBidKit_Yibiao 完整优化设计方案 v2》第七章 Z00 卡执行）
- 状态：**PARTIAL**（未完成项见"未解决项"）

## 1. 版本控制与工作区状态

| 项 | 值 |
|---|---|
| 仓库 | `D:\重要文件\工作的小程序\xiaozhigongzuozhan`（git 可用，未做任何初始化/清理动作） |
| 分支 | `feature/ui-phase1-homepage`（与 origin 同步） |
| Revision | `43ae3f88d2ed2afb280f82bc58fbb6a451b7d2fe` |
| 工作区状态 | **存在 21 处未提交改动**（9 个修改 + 12 个未跟踪新文件），全部位于 bid-workspace / PptQuote / MaterialLibrary 相关文件。按 Z00 原则未清理、未提交、未覆盖；后续任务卡触及相关文件时须先与用户确认归属。 |

未提交改动清单（登记以备追溯）：
- 修改：`BidChapterNavTree.tsx`、`ComposeRightRail.tsx`、`ComposeStep.tsx`、`ExportComposeScreen.tsx`、`ParseConfirmScreen.tsx`、`composeRightRail.test.ts`、`BidWorkspacePage.tsx`、`useBidWorkspace.ts`、`usePptQuote.ts`
- 新增：`AssemblyHardReqChecklist{,.test}.tsx`、`ComposeChapterExtras.tsx`、`assemblyHardRequirements{,.test}.ts`、`chapterSolutionDraft{,.test}.ts`、`architectureMatch{,.test}.ts`、`deckLocalArchitecture{,.test}.ts`

## 2. 工具链

| 项 | 值 |
|---|---|
| pnpm | 11.21.0 |
| node | v24.19.0 |
| 测试 | vitest（`pnpm test`） |
| 构建 | `tsc -b && vite build`（`pnpm build`） |

## 3. lint / test / build 实测结果（本轮为当前有效基线）

| 检查 | 结果 | 明细 |
|---|---|---|
| lint | ❌ 失败 | 154 problems（137 errors / 17 warnings），主要规则 `react-hooks/set-state-in-effect`（如 `SolutionStudio/useSolutionStudio.ts:1009,1496`）。原始输出存档于 Zcode 会话 `z00-logs/lint.log` |
| test | ❌ 部分失败 | **4 文件 / 7 用例失败**，491 文件 / 5545 用例通过，3 跳过（共 5563）。失败文件：`BidPipelineStepperEnhanced.test.tsx`（过时样式类断言）、`onDemandHeavyLibs.test.ts`、`useBidWorkspace.export.test.tsx`（交卷闸门计数 4 vs 5，疑与未提交改动相关）、`dataStatesGuard.test.ts` |
| build | ❌ 失败 | `tsc -b` 报 TS 错误（集中在 `src/pages/SolutionStudio/`：`applyStandardChapterPreview` 缺失、`module_func` 缺失、`CheckMapping[]`/`string` 类型不符等）。SolutionStudio 文件**不在**未提交改动清单内，初步判断为分支既有失败；未动用户工作区做 stash 归因 |

**失败基线登记**：以上三项的失败计数即为"只降不增"预算的起点。后续任何任务卡不得新增失败；触及目录须清零；最终 build 必须通过。

## 4. 设计方案代码锚点复核（全部按符号重新定位，非行号套用）

| 方案声明 | 实测符号 | 结论 |
|---|---|---|
| `adminOnly` 只控侧栏不拦路由 | `src/lib/routeRegistry.ts`（注释明示"只控侧栏入口显隐，不拦路由（保持 R-201 阶段A 现状）"） | ✅ 一致，需 Z01 新增真实守卫 |
| 仅 admin/editor/viewer 三角色 | `src/lib/teamAuth.ts` `TEAM_ROLE_LABELS`；`pocketbase/pb_hooks/team_auth.pb.js` | ✅ 一致，需新增 reviewer |
| viewer 写拦截空 catch 放行 | `team_auth.pb.js` 中间件 `} catch (_) { /* 判定异常按放行处理 */ }` | ✅ 一致（失败开放，Z01 改失败关闭） |
| `X-Rh-User-Id: local-user` 共享池 | `src/lib/rhLogin.ts:199`（`LOCAL_DEPLOY_USER_ID`） | ✅ 一致 |
| 全套导出仅前端闸门 | `useBidWorkspace.ts` `exportAllDocs`（交卷闸门注释+前端 stage_gates 检查） | ✅ 一致 |
| 浏览器 PPT 直出 | `usePptQuote.ts:1612` `exportPptx` | ✅ 一致 |

## 5. PocketBase 数据备份与恢复读回

| 项 | 值 |
|---|---|
| 运行实例 | `127.0.0.1:7000`（PID 20908，本项目；`--dir=…\pocketbase\pb_data --hooksDir=…\pb_hooks --migrationsDir=…\pb_migrations`）。另一实例 `:7002` 属其他项目，未触碰 |
| 备份位置（项目外） | `D:\重要文件\工作的小程序\zb-backups\z00-baseline-20261115\` |
| 备份方式 | `node:sqlite backup()` 在线一致性备份（源库 WAL 运行中） |
| 备份文件 | `data.db` 861,290,496 bytes；`auxiliary.db` 169,893,888 bytes；SHA-256 见同目录 `BACKUP_MANIFEST.json` |
| 恢复读回验证 | ✅ 两库 `PRAGMA integrity_check = ok`；12 张关键表计数与运行库**完全一致**：`users 9`、`team_members 7`、`bid_projects 30`、`bid_stage_snapshots 372`、`kb_atoms 12172`、`kb_docs 7005`、`checklists 4`、`check_products 676`、`customers 160`、`model_configs 7`、`ppt_decks 1`、`material_library 348` |
| pb_migrations | 3 个迁移文件（git 管辖，随仓库本身就是备份） |
| `pb_data/backups/` | PocketBase 内建备份约 17GB（未复制、未清理） |

**未解决项（Z00 PARTIAL 的原因）**：
1. **隔离实例启动验证未完成**：用备份副本在 7010–7023 多端口启动 PocketBase 0.40.4（空目录 / 备份副本 / 运行库原始拷贝 / node 小库 矩阵对照，bash、cmd、PowerShell 三种链路，沙箱开/关对照）复现"unable to open database file (14)"或"attempt to write a readonly database (8)"。关键证据：同一字节级相同哈希（`d4a87770…`）的 exe，21:12:25–21:13:00 窗口内两次启动成功（新建库正常），其余时间全部失败——与 **360安全卫士**（SecurityCenter2 登记）对陌生 exe 文件操作的间歇性拦截高度吻合。**建议用户将 `vibex-local\bin\windows\pocketbase.exe` 与备份目录加入 360 信任区后重跑本项**。SQLite 层验证（完整性+计数对账+哈希）已达成 Z00"备份能恢复出项目、成员、知识"的实质判据，故不阻塞后续任务卡；Z04 worker 上线前必须补齐本项。
2. **性能基线未测**：常用页面可交互时间、项目列表耗时、典型脱敏项目导出耗时需要 dev server + 真实项目会话，本轮未执行。方法已定：Z04 前（或与 Z13 灰度前）用脱敏项目补测并回填本文件。方案要求"性能门槛在实测后冻结"，在此前任何性能优化只观察不承诺。

## 6. 回滚说明

本卡对业务源码**零改动**；仅新增 `docs/optimization/baseline.md`、`docs/optimization/export-inventory.md` 两个文档。回滚 = 删除这两个文件。备份目录与 Zcode 会话日志在项目外，不受影响。
