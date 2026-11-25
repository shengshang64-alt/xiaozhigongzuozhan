# 优化轮 · eslint 全量重构到位（102 error / 10 warning → 0 / 0）

> 轮次口径：本文件记为 **优化轮 `opt20261125-eslint`（非 loop 轮次）**，与 `opt-20261125-firstscreen.md` 同一处理方式：
> 不推进 `_loop_state.json` 的 `round` / `history`（`round=83` 与 git 历史「R84/R85 记账」的漂移仍未对账，属 backlog B47 待用户裁定）。
> 本轮**不碰**这个需要裁定的口径问题，只把 lint 债打到零并按实测回写基线。

## 表头

| 项 | 内容 |
|---|---|
| 日期 | 2026-11-25 ~ 11-26（实测时间 11-26 凌晨） |
| 主题 | eslint 全量重构：存量 102 error / 10 warning 清零 |
| 用户裁定 | AskUserQuestion「eslint 口径」→ **全量重构到位**（即 0 error / 0 warning，不保留存量债预算桶） |
| 门禁 1 `npx tsc -b` | **pass**，exit 0 |
| 门禁 2 `vite build`（带 safe-delete 前缀） | **pass**，exit 0，`✓ built in 7.01s` |
| 门禁 3 `npx vitest run` | **pass**，`Test Files 543 passed / 3 skipped (546)`、`Tests 6186 passed / 11 skipped (6197)`、83.41s |
| 门禁 4 `npx eslint .` | **pass**，实测 **0 error / 0 warning**（evidence `.scratch/g19.json`） |
| 预算验收 `verify-eslint-budget` | **PASS**：`预算 0 = eslintBaseline 0 = gatesBaseline.eslint 0`，口径同源 |

## 结论先说

| 指标 | 改前 | 改后 | 变化 |
|---|---|---|---|
| eslint error | 102 | **0** | −102 |
| eslint warning | 10 | **0** | −10 |
| 触及文件 | — | 48 个（46 改 + 2 新建） | — |
| 新增 `eslint-disable` | — | **0 条** | 未走豁免 |
| 修改 `eslint.config.js` | — | **否** | 未放宽任何规则 |
| vitest | 546 files / 6186 passed / 11 skipped | 同左 | 零回归 |

> 复算命令（与门禁同口径，仓库根不加参数）：
> `npx eslint . -f json -o .scratch/gN.json`，再用 `node -e` 汇总 `errorCount` / `warningCount`。
> 本轮共留 16 份 JSON 快照（`g4` 起点 → `g19` 终点），阶梯如下表，每一步都可单独复算。

## 下降阶梯（每批末实测，JSON 快照留存）

| 快照 | error | warning | 对应批次 |
|---|---|---|---|
| `g4.json` | 102 | 10 | 起点（与 `eslint-budget.json` 原 totals 逐字相等） |
| `g5.json` | 86 | 10 | B1 机械批（refs / immutability / preserve-manual-memoization） |
| `g6.json` | 84 | 10 | B1 收尾 |
| `g7.json` | 82 | 10 | B2 only-export-components 部分 |
| `g8.json` | 66 | 10 | B2 完成（4 条 only-export-components 清零） |
| `g9.json` | 66 | 10 | B3 起手（bid-workspace 组件批，首轮无净变化） |
| `g10.json` | 56 | 10 | B3 完成 |
| `g11.json` | 54 | 10 | B4 起手 |
| `g12.json` | 50 | 10 | B4 完成（弹窗/外壳/知识库/PPT） |
| `g13.json` | 31 | 10 | B5 页面 hook 批（前半） |
| `g14.json` | 7 | 7 | B5 完成 |
| `g15.json` | 0 | 7 | error 清零 |
| `g16.json` | 0 | 4 | B6 exhaustive-deps（前半） |
| `g17.json` | 0 | 0 | 全清零 |
| `g18.json` | 1 | 0 | 复跑时出现 1 条新 error（`loadProjects` 抢序修法引入） |
| `g19.json` | **0** | **0** | 终态（快照与 `g17` 字节数相同：423,780 B） |

## 六批分解：规则桶 → 改法

存量 102 error 按规则分桶、按桶定改法，共三种写法，均取自 React 官方对
`react-hooks`（含 React Compiler 规则）的推荐做法，**不改规则、不加豁免**：

### 桶一 `react-hooks/set-state-in-effect` 81 → 0

「effect 体内同步 setState 会触发级联渲染」。按调用点性质分两类处理：

1. **fetch-on-mount / 挂载即取数**（15 处，主要在页面 hook）→ **微任务延后**：

```ts
useEffect(() => {
  // 挂载即取数走微任务延后：effect 体内同步 setState（loading 置 true）会触发级联渲染
  void Promise.resolve().then(() => {
    void loadProducts()
    void loadMappings()
  })
}, [loadProducts, loadMappings])
```

2. **prop / 派生值变化时重置内部 state**（66 处）→ **渲染期同化（官方「adjust state when prop changes」写法）**：

```ts
const [checked, setChecked] = useState<Record<string, boolean>>({})
// 新预览到达时在渲染期重置勾选；effect 内同步 setState 会级联渲染
const [checkedFor, setCheckedFor] = useState<RequirementExtractPreview | null>(null)
if (checkedFor !== preview) {
  setCheckedFor(preview)
  if (preview) {
    const next: Record<string, boolean> = {}
    for (const it of preview.items) next[it.norm] = true
    setChecked(next)
  }
}
```

同类落点还包括 `BidWorkspacePage.tsx` 的 `parseFocus → parseDetailsOpen`、`useBidWorkspace.ts` 的
`deviationHydrateKey`、`useAssistant.ts` 的 `floatPathKey` / `elapsedForState`、`useScopeSkills.ts` 的
`loadKey` / `pruneKey`、`useActivityFeed.ts` 的 `feed:{userId,events}` 派生等。

### 桶二 `react-refresh/only-export-components` 4 → 0

组件文件的非组件导出会让热更新失效（整文件重挂载）。做法是**先 grep 全仓消费点，确认零外部使用者再收回私有**，或拆成独立模块：

- 新建 [bidFigureSvg.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/bid-workspace/bidFigureSvg.ts)（516 行）承载
  `FigurePalette` / `tokenPalette()` / `buildFigureSvg()`，[BidFigure.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/bid-workspace/BidFigure.tsx) 缩到 89 行只导出组件；
  三个消费点（`BidWorkspace/bidFiles.ts`、`ppt-quote/SlidePreviewGrid.tsx`、`PptQuote/deckExports.ts`）改指向新模块。
- 新建 [shellAccountContext.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/shell/shellAccountContext.ts) 承载
  `ShellAccountContext`，[WorkbenchShell.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/shell/WorkbenchShell.tsx) /
  [HomePage.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/pages/Home/HomePage.tsx) /
  [useKnowledge.ts](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/pages/Knowledge/useKnowledge.ts) 改 import。
- [BidReviewSummary.tsx](file:///d:/重要文件/工作的小程序/xiaozhigongzuozhan/src/components/bid-workspace/BidReviewSummary.tsx) 的
  `export function summarizeBidResults` 收回私有（全仓无外部引用）。

### 桶三 `react-hooks/preserve-manual-memoization` 7 + `immutability` 5 + `refs` 5 → 0

这三桶根因同源：**声明前引用（TDZ）** 与 **渲染期写 ref**。

- **声明上移**：`useSolutionStudio.ts` 的 `autoSaveState` / `saveTimerRef`、`useIntelCenter.ts` 的信息源块、
  `useCustomerManagement.ts` 的 `aiSuggestions` / `suggesting`、`useKnowledge.ts` 的 `trashItems` / `trashOpen`、
  `useSolutionStudio.ts` 的 `activeChapterId` / `editingContent` —— 全部搬到首个使用点之前（运行时行为不变，编译器视角恢复稳定引用）。
- **渲染期写 ref 改 effect 同步**：`useScopeSkills.ts` 的 `userIdRef`、`usePptQuote.ts` 的
  `createAndImportQuoteFromChecklistRef`、`checklistLogic.ts` 的 `userIdRef`（改为在既有 effect 内同步）。
- `BidNodesCard.tsx` 的 `rhUid()` 调用上移出组件体。
- `BidFigure.tsx` 用 `renderedFor` 取代「effect 里 `setSvg("")` 再重算」的写法。

### 桶四 `react-hooks/exhaustive-deps` 10 warning → 0

全部是**真实遗漏**的依赖（不是靠 disable 消掉的）。集中在 `useBidWorkspace.ts`（8 处）与 `usePptQuote.ts`（2 处）：
`blockIfArchived` / `costConfirm` / `requireLogin` / `runOrchestration` / `cfgChannel` / `cfgExtras` / `cfgScope` / `cfgStar` /
`parseConfigSource` / `runParseWith` / `flushEditingContent` / `handleLlmError` / `writeStageSnapshot` / `applyAutoRepair` /
`setToolMaterial` / `globalClausesForPrompt`；同时删掉 `targetPages`（该值已由 `effectiveTargetPages` 派生，放依赖属噪声）。
另 `exportBidWord` 的 `warnExpiredQuals` 在上一条 review 修复轮已补，本轮保持。

## 关键 bug：`loadProjects` 抢序（`g18` 那 1 条 error 的由来）

B5 首批把 `useBidWorkspace` 的 `loadProjects` **整个**放进微任务后，
`useBidWorkspace.projectCrud.test.tsx` 首例立刻红：新建项目后
`projects.some(p => p.project_name === "新建标书项目")` 得到 `false`。

- **根因**：列表 GET 被推迟一个微任务，而 `createProject` 的 `setProjects([record, ...prev])` 是同步本地写入，
  两者抢顺序后列表被 GET 返回的旧结果覆盖（用户可感知：新建完项目列表里看不到）。
- **修法**：**拉取同步发起，只把「加载态置位」放进微任务**——既满足 `set-state-in-effect` 的要求，又不改变请求时序：

```ts
const loadProjects = useCallback(async (uid: string) => {
  // 加载态置位走微任务：effect 体内同步 setState 会级联渲染（react-hooks/set-state-in-effect），
  // 但拉取本身必须同步发起——否则「首屏列表」会晚一个微任务才请求，与新建/删除的本地写入抢顺序。
  void Promise.resolve().then(() => setListLoading(true))
  try { /* 原拉取逻辑，一字未改 */ } finally { setListLoading(false) }
}, [])

useEffect(() => {
  void (async () => {
    if (userId) await loadProjects(userId)
    else setProjects([])
  })()
}, [userId, loadProjects])
```

复跑后该文件 6/6 通过、`useBidWorkspace.behavior.test.tsx` 9/9 通过，`g18` 的 1 条 error 消失。

> 这条值得单独记：**修 lint 不得改变用户可感知的时序**。lint 规则只说「别在 effect 里同步 setState」，
> 它不负责保住「请求早发一步」这种行为契约；靠行为网（R57/R58 铺的项目 CRUD 簇）才当场抓到。

## 做了什么 / 没做什么（边界自查）

- **没加**任何 `eslint-disable`（`useKnowledge.ts` / `useIntelCenter.ts` 两处既有 disable 原样保留，未新增、未扩散）。
- **没改** `eslint.config.js`，`reactHooks.configs.flat.recommended` 原样生效。
- **没放宽**任何规则、没调 `eslint-budget.json` 的桶口径来「凑绿」（桶是被清空，不是被抬高）。
- **没动** `.qoder/settings.json` / hooks、没动 `pb_data`、没动 `.env`、没 push/reset/rebase。
- 依赖修正一律**补真实遗漏**，未为了消 warning 往数组里塞无关项。

## 基线三处同源（本轮已同步）

| 位置 | 改前 | 改后 |
|---|---|---|
| `eslint-budget.json` `totals` | 102 / 10 | **0 / 0**（`errorsByRule` / `warningsByRule` 清空） |
| `docs/evolution/_loop_state.json` `eslintBaseline` | 102 | **0** |
| 同上 `gatesBaseline.eslint` | 102 | **0** |
| `AGENTS.md` 门禁表第 4 条 | 102 / 10 | **0 / 0** |
| `CLAUDE.md` 门禁表第 4 条 | 102 / 10 | **0 / 0** |
| `.trae/rules/gates.md`「当前基线」 | 105 / 11（R83 快照） | **0 / 0**，并注明 B47 轮次漂移仍未对账 |

`node scripts/health/verify-eslint-budget.mjs` 实测输出：
`✓ 口径同源：预算 0 = eslintBaseline 0 = gatesBaseline.eslint 0` / `PASS`。

## 用户怎么自己验（不用看代码）

1. `npx eslint .` → 无任何输出、exit 0（此前会打印 112 行问题）。
2. `npx tsc -b` → exit 0；`npx vitest run` → 546 文件全绿（3 skipped 为既有环境夹具缺失）。
3. 打开标书工作台，新建一个项目：列表里应**立刻**出现该项目卡（这是 `loadProjects` 抢序 bug 的回归点，已实跑守住）。
4. 打开产品映射「需求提取」弹窗，换一份预览：勾选状态应随新预览重置（渲染期同化写法的回归点）。
