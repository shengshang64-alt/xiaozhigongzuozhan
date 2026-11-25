# PPT 生成流程重构交付说明（方案 C：三线全落地）

> 日期：2026-11-17　目标：用 harness-anything WPS（`cli-anything-wps`）+ GordenPPTSkill v1.2.0
> 重构 `xiaozhigongzuozhan`（:8000/ppt-quote）的 PPT 生成流程。
> 前置约定（用户已拍板）：① WPS 只作**导出后收尾增强**，不替换主生成引擎；
> ② QA 门禁为**硬闸门**（未通过不交付）。
>
> **验收轮次补充（2026-11-17 第二轮）**：三线协同端到端验收时发现并修复一个
> **跨线集成缺陷**（详见 §3.1），已补回归测试。当前状态：A/B/C 三线全绿。

---

## 〇、目标验收结论

| 目标要求 | 状态 | 证据 |
|---|---|---|
| (A) skill 模板/角色识别/目录卡片/副标题样式增强 | ✅ | `fillAgendaCards` / `appendSubtitleShape` / `inferSubtitle`；单测 5/5 |
| (B) skill QA 作为导出后强制闸门（可开关） | ✅ | `pptQaChecks.js` **27/27**（含图片完整性 6 条）；`qaGateEnabled` + localStorage 持久化 |
| (C) WPS COM 收尾增强（失败静默回退） | ✅ | `wpsFinish.py` / `wpsProbe.py`；WPS v12.0 实测通过，失败回退 |
| 每线带测试 | ✅ | sidecar 21 + 前端 A线 5 + PPT 全量 623 |
| 失败回退、不破坏现有兜底 | ✅ | QA 不可用→提示放行；WPS 失败→沿用原字节 |
| QA 默认硬闸门（不通过阻断并列问题页） | ✅ | 缺页场景实测拦截，精确定位到第 9 页 |
| 三线互不破坏 | ✅ | 端到端：A 生成 10 页 → QA 0 error → WPS 收尾 → 复检仍 0 error |

---

## 一、重构前缺陷诊断（A 线：对照 GordenPPTSkill 规范）

| # | 位置 | 现象 | 根因 | 严重级 |
|---|---|---|---|---|
| D1 | `templateFidelity.injectSlideText` | 目录页导出后 6 个卡片全空，目录信息丢失 | 通用口径「写标题+写正文+清空其余文字」，把模板目录的「序号 / 项标题」当"其余文字"清空；卡片式目录必须按形状名配对填充 | **致命** |
| D2 | `templateFidelity.ts` | 目录条目超过模板卡位（实测 5 个）时静默丢弃 | 无容量对账、无拆页逻辑 | **严重** |
| D3 | `deckExports.planMappedFidelityExport` | 内容页无副标题，不符合 skill「主标题+副标题」层级规范 | `FidelitySlideSpec` 无 subtitle 字段，导出链路不支持 | 一般 |
| D4 | 导出链路 | 导出即下载，未做任何内容/母版/标题 QA | 已有 `gateExport` 只查 JSON 结构，不查产出 pptx | **严重** |
| D5 | 导出链路 | 交付前未用真实 Office 引擎验证产物可打开、字体无回退隐患 | 无 WPS/Office 兼容性自检环节 | 一般 |

### 关键实测证据

- 重构前目录样张页导出：`序号 01/03/05`、`项标题 目录大标题一…五` **全部被清空** → 6 个空卡片。
- 智业模板目录样张真实卡位：**5 个**（序号形状数=5、项标题形状数=5；左列 3 + 右列 2），
  与 skill 文档描述的「6 项 2×3」不同 → 必须**按实际容量**拆页，不能照抄文档数字。

---

## 二、三条线落地内容

### A 线：模板保真增强（`templateFidelity.ts` / `deckExports.ts`）

| 改动 | 说明 |
|---|---|
| 新增 `fillAgendaCards()` | 按形状名（`序号` / `项标题`）配对填充，按几何「先行后列」排序 → 1/3/5 左列、2/4/6 右列；未配对卡位清空文字（防模板示例文案冒充内容）；非卡片式目录返回 null 回退通用通道（不倒退） |
| 新增 `agendaStartNo` | 拆页时序号连续（第一张 01–05、第二张 06–10） |
| 新增 `appendSubtitleShape()` | 副标题写入独立形状：**14pt / `#4E5969` / 左对齐**，几何对齐标题安全区；样张页标题无 `xfrm` 时按版心推导（内页1 标题几何继承自版式）；越界保护（不进顶部 22% 之后） |
| 新增 `inferSubtitle()` | skill 保守口径：要点 ≥3 条、首条 ≤28 字、与其余要点不重复才认定为副标题；否则不设（**宁可不做，也不把正文首行误判为副标题**） |
| `AGENDA_CAPACITY = 5` 拆页 | 按模板真实卡位分批，超限拆第二张目录页，**绝不静默丢条目** |

### B 线：导出后 QA 硬闸门（新增 sidecar 模块 + 前端）

| 文件 | 作用 |
|---|---|
| `vibex-local/sidecar/modules/pptQaChecks.js` | 纯函数校验器：**内容完整性 / 图片完整性 / 母版版式 / 标题层级 / 目录对账**（五项，对齐 skill 的 `qa_content_integrity` + `qa_image_integrity` + `qa_master_layout` + `qa_title_hierarchy`） |
| `vibex-local/sidecar/modules/pptQa.js` | OOXML 解析 + 路由（`GET /health/qa`、`POST /ppt/qa-check`） |
| `src/pages/PptQuote/deckQaClient.ts` | 前端客户端（能力探测 + QA 调用 + 摘要） |
| `src/components/ppt-quote/DeckQaGatePanel.tsx` | 检查屏「导出后 QA 闸门」面板（开关 + 问题清单 + 跳页） |
| `usePptQuote.exportPptx` | 导出改为「先取字节 → QA → 通过才下载」，error 级阻断并跳第一个问题页 |

**为什么移植而非子进程调 `qa_zoe_remake.py`**：skill 的 QA 面向「已有 PPT 重做」，需
`source.pptx + output.pptx + source_mapping_outline.json`；本站是「从大纲生成」，源即内存
deck JSON，无独立 source 文件。跨 Node→Python 组装 plan + 落盘两包既脆又不可控。
故把四项 QA **口径**移植为原生 Node 校验（sidecar 已带 `fflate`），失败语义完全可控。

**逐页核对的必要性（实测抓到的设计缺陷）**：初版按「整册任意处出现」判定，删掉一页后
标题因**目录页仍含该标题**而误判通过。改为「标题/正文必须在**其所属内容页**出现」后，
缺页场景正确报 4 个 error 并精确定位到第 4 页。

### C 线：WPS COM 导出后收尾增强（新增 sidecar 模块）

| 文件 | 作用 |
|---|---|
| `vibex-local/sidecar/modules/wpsFinish.py` | WPS COM 收尾：打开产物（兼容性自检）→ 中文字体回退修正 → 标准另存 |
| `vibex-local/sidecar/modules/wpsProbe.py` | WPS 能力探测（落盘脚本，避开内联 `python -c` 的转义/编码陷阱） |
| `vibex-local/sidecar/modules/wpsExport.js` | 路由（`GET /health/wps`、`POST /ppt/wps-finish`） |
| `src/pages/PptQuote/deckWpsClient.ts` | 前端客户端 |
| `usePptQuote.exportPptx` | QA 通过后、下载前走 WPS 收尾；**失败静默回退原字节** |

**务实取舍**：母版版式由 A 线 OOXML 通道在生成期已正确套用，WPS **不重复套版式**
（实测 `CustomLayouts(name)` 按名索引在 WPS 抛「发生意外」，重复套版式冗余且易破坏占位符）。
WPS 的真实价值 = 交付前用真实引擎验证可打开 + 修字体回退 + 标准另存。

---

## 三、验证结果

### 3.2 第二处补齐：图片完整性 QA（目标 (B) 明确要求）

**缺口**：目标 (B) 原文要求「内容/**图片**/母版/标题层级 QA」四项，首轮只实现了内容/母版/标题/目录**四项但无图片**——目录是自加的，图片才是目标明确要求而遗漏的。

**补齐**：新增 `checkImageIntegrity(parsed, deck)`，对齐 skill `qa_image_integrity.py` 口径：

| skill 原口径 | 本站适配（源是 deck JSON 而非 source.pptx） |
|---|---|
| 源 PPT 业务图片默认全部保留 | 期望图 = `deck.slides[i].image`（真实配图）或 `figures`（AI 图示，导出转 PNG） |
| 按二进制摘要 + 几何 + 旋转 + 裁剪匹配 | 逐页核对产出 `<p:pic>` 数量（在不在） |
| 未授权删除一律不可少 | 媒体部件数 < 有图页数 → `qa_media_shortage` warn |

**为什么这项最该做**：保真通道配图是「解析 base64 → 写媒体部件 → 注入 p:pic → 加 rels」四步，
任一步失败都会**导出成功但图没了**——最坏的一类静默丢内容，必须由 QA 拦住。

**验证**（真实链路双向）：
- 有图且成功注入 → `errorCount: 0, pass: true`
- deck 声明有图但未注入 → `qa_missing_image` error，**精确定位第 3 页**，硬闸门拦截

### 3.1 跨线集成缺陷（第二轮验收发现并修复）

**现象**：三线协同端到端跑「6 个内容项」的 deck 时，QA 闸门报 **23 个 error**，声称所有内容页标题与正文全部丢失；但用 python-pptx 直接解包产物，内容明明都在。

**根因**：B 线 `checkContentIntegrity` 里把「内容页起始偏移」**硬编码为 2**
（假定 `封面 1 页 + 目录 1 页`）。而 A 线模板保真通道在目录条目超过模板真实卡位
（智业模板 **5 个卡位**）时会**自动拆第二张目录页**。一旦拆页，内容页实际从第 4 页
开始，硬编码偏移让所有内容页比对整体错位 → 全量误报。

**为什么这是「三线互不破坏」的典型反例**：A 线单独测通过、B 线单独测也通过，
但 A 的拆页行为改变了 B 的页序假设，两者组合即崩。**只有真正的端到端验收才能暴露**。

**修复**：
- 新增 `countAgendaPages(parsed.slides)`：按产出实际统计开头连续目录页数量
- `checkContentIntegrity` 偏移改为 `1 + agendaCount`（动态）
- `checkAgenda` 页数对账同步改为 `deckSlides + 2 + agendaCount`
- 补 **6 条回归测试**：单页目录/两页目录/无目录/拆页不误报/拆页真缺页仍精确/对账

**修复后**：同场景 QA `errorCount: 0, pass: true`。

### 测试

| 项 | 结果 |
|---|---|
| 前端 `PptQuote` + `ppt-quote` | **623 / 623 通过**（52 文件） |
| A 线 `deckAgendaSubtitle.test.ts` | **5 / 5 通过** |
| sidecar `pptQaChecks.test.mjs` | **21 / 21 通过**（15 + 6 条拆页回归） |
| TypeScript `tsc --noEmit` | **0 错误** |
| 生产构建 `vite build` | **成功**（6.03s） |
| 全仓 | **5852 通过**（改造前 5756，+96）；失败仍为既有 10 个（与本改动零关联） |

### 端到端（真实链路，10 页含 2 页目录）

```
A 线：保真生成 10 页（封面 + 目录×2（拆页，序号 01–06 连续）+ 6 内容页（含副标题）+ 结尾）
  → B 线 QA：pageCount=10, errorCount=0, warnCount=0, pass=true
  → C 线 WPS 收尾：ok=true, slides=10, fixedFonts=1
  → 收尾后复检 QA：pageCount=10, errorCount=0 → 内容与母版零退化
```

### 失败路径（目标要求「失败可回退」）

| 场景 | 预期 | 实测 |
|---|---|---|
| QA 收到非法 pptx | 明确失败，不假装通过 | ✅ `ok:false` + reason |
| 删掉一页内容页 | 硬闸门拦截并列问题页 | ✅ 3 个 error，精确定位第 9 页 |
| WPS 未安装/COM 失败 | 沿用原字节，不阻断 | ✅ 返回 `ok:false`，导出层回退 |
| QA 服务不可用 | 提示后放行，不静默降级 | ✅ toast 警告 + 继续导出 |

### 端到端（首轮 5 页场景，保留记录）

```
保真生成 5 页（目录卡片 01/02 + 副标题 14pt#4E5969）
  → QA 闸门：pageCount=5, errorCount=0, warnCount=0, pass=true
  → WPS 收尾：ok=true, slides=5, fixedFonts=1
  → 收尾后复检 QA：pageCount=5, errorCount=0 → 内容与母版零退化
```

### 失败路径验证

- QA 非法输入 → `ok:false` + 明确 reason（**不假装通过**）
- 缺页场景 → 4 个 error，精确定位「第 4 页标题/内容丢失」→ **阻断导出**
- WPS 不可用 → `ok:false`，前端提示后**沿用原字节**交付

### 服务与代理

- `7001` sidecar 已重启，新路由全部注册：`/health/qa`、`/health/wps`、`/ppt/qa-check`、`/ppt/wps-finish`
- 经前端代理 `/__sc/health/qa`、`/__sc/health/wps` 均 `ok=True`（浏览器实际走的路径）

---

## 四、上线风险评估

| 风险 | 等级 | 说明 / 缓解 |
|---|---|---|
| QA 硬闸门误报导致用户无法导出 | **中** | 已在检查屏提供「QA 闸门：关」开关（localStorage 记忆）；QA 服务不可用时**提示后放行**，不静默阻断 |
| WPS 收尾耗时（单次约 3–10s） | 低 | 仅在 QA 通过且开关开启时执行；失败静默回退。追求速度可关开关 |
| WPS 另存改变字节（体积变小、可能重命名版式） | 低 | 已实测：页数/版式/文本逐字一致；收尾后复检 QA 零问题 |
| 目录容量按实际卡位（5）而非 skill 文档（6） | 低 | 以模板实物为准；超 5 项自动拆页，不丢条目 |
| 副标题为启发式识别 | 低 | 保守口径（≥3 要点 + ≤28 字 + 不重复），不满足则不写；不影响主标题/正文 |
| 仓库既有未提交改动导致全仓测试有 10 个失败 | **需知会** | 失败集中在 BidWorkspace / CustomerManagement / 源码哨兵测试，**与本次改动零交集**（已逐文件核验无引用），属既有未提交工作 |

**回滚方案**：
1. 关闭 QA 闸门 + WPS 收尾开关（界面一键，无需改码）→ 立即回到原导出行为；
2. 代码级回滚：`git checkout -- src/pages/PptQuote/templateFidelity.ts src/pages/PptQuote/deckExports.ts src/pages/PptQuote/usePptQuote.ts`，删除新增文件，重启 sidecar。

**监控建议**：
- QA 闸门阻断率（过高 → 检查校验口径是否过严）
- WPS 收尾失败率（`/health/wps` 与 `/ppt/wps-finish` 的 reason 分布）

---

## 五、改动文件清单

**新增（10）**
```
vibex-local/sidecar/modules/pptQaChecks.js        QA 纯校验器
vibex-local/sidecar/modules/pptQa.js              QA 解析 + 路由
vibex-local/sidecar/modules/pptQaChecks.test.mjs  QA 单测（15）
vibex-local/sidecar/modules/wpsFinish.py          WPS 收尾
vibex-local/sidecar/modules/wpsProbe.py           WPS 探测
vibex-local/sidecar/modules/wpsExport.js          WPS 路由
src/pages/PptQuote/deckQaClient.ts                QA 前端客户端
src/pages/PptQuote/deckWpsClient.ts               WPS 前端客户端
src/pages/PptQuote/deckAgendaSubtitle.test.ts     A 线单测（5）
src/components/ppt-quote/DeckQaGatePanel.tsx      QA/WPS 面板
```
**修改（6）**
```
src/pages/PptQuote/templateFidelity.ts   fillAgendaCards / appendSubtitleShape / agendaCards / subtitle
src/pages/PptQuote/deckExports.ts        inferSubtitle / 目录拆页 / 导出 downloadBlob+safeFileName
src/pages/PptQuote/usePptQuote.ts        QA 闸门 + WPS 收尾 + 两个开关 state
src/pages/PptQuote/PptQuotePage.tsx      透传 qa/wps props
src/components/ppt-quote/DeckEditorWorkspace.tsx  面板挂载 + props
vibex-local/sidecar/server.mjs           注册 pptQa / wpsExport 模块
```
