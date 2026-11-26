// ---------------------------------------------------------------------------
// 第 5 轮突破点 A：广告法违禁词体检（纯本地、零 AI、零 collection 变更）
//
// 为什么要有这一层：全仓此前只有 `ABSOLUTE_PROMISE_RE`（9 条「确保通过/保证中标」类绝对化承诺），
// 落在 `meta_leftover` 规则里；而《广告法》第九条禁用的**绝对化用语**（最好/最佳/行业第一/国家级/
// 世界级/填补空白）与**贬低同业表述**（远超同行/其他厂商无法企及）在标书正文里几乎每章都有——
// AI 生成的技术方案天然爱写这套话术，评标时被对手或监管抓住就是硬伤。此前**零实现**。
//
// 设计三条硬约束：
//  ① 零误伤优先：中文里「第一」「唯一」「最高」大量出现在合法语境（第一人民医院 / 唯一标识 /
//     最高限价 / 第一阶段），裸词一律不报，只报**已被限定成优势宣称**的短语。
//  ② 与既有规则**不重叠**：`ABSOLUTE_PROMISE_RE` 已覆盖「确保通过 / 保证中标 / 万无一失 / 零风险 /
//     百分百通过 / 100% 满足」等承诺式表述，本模块刻意**不含**这些词，避免同一句话在体检里出现两遍。
//  ③ 只报不拦：与部门基础要求同口径（`level: "warn"`），是否升级为导出前硬门禁交给用户拍板。
//
// 每条规则都给出**可执行的合规替代表达**——体检不只告诉你「这里有问题」，
// 还要告诉你「改成什么能过」，否则用户拿着 20 条告警仍然不知道怎么改。
// ---------------------------------------------------------------------------

/** 违禁语类别（展示层分组、待改清单分块共用同一口径） */
export type ForbiddenCategory = "extreme" | "promise" | "disparage"

export const FORBIDDEN_CATEGORY_LABEL: Record<ForbiddenCategory, string> = {
  extreme: "绝对化用语",
  promise: "过度承诺",
  disparage: "贬低同业",
}

export type ForbiddenWordRule = {
  id: string
  category: ForbiddenCategory
  /** 命中正则。**必须写成「限定短语」而非裸词**，见文件头约束① */
  re: RegExp
  /** 合规替代表达（用户可直接照抄改） */
  suggestion: string
  /**
   * 语境豁免（真实语料校准）：命中位置**之前** 40 字内若出现该正则，判为「照录招标/合同条款」而跳过。
   * 例：售后条款「所提供软件存在自身缺陷的，终身免费升级修复」是招标原文与行业通行写法，
   * 与「宣传性过度承诺」性质不同——放过它，避免整条规则被用户判定为噪声。
   */
  contextExempt?: RegExp
}

/** 售后/缺陷处置语境：此类段落里出现的「免费/根治」属条款义务，不是宣传性承诺 */
const SERVICE_CLAUSE = /缺陷|瑕疵|故障|损坏|报修|维修|售后|质保|保修/

/**
 * 规则表。新增一条前请先在真实标书正文里 grep 一遍候选正则，
 * 确认不会命中「第一人民医院 / 唯一标识 / 最高限价 / 第一阶段」这类合法语境。
 */
export const FORBIDDEN_WORD_RULES: ForbiddenWordRule[] = [
  // —— 绝对化用语（广告法第九条） ——
  {
    id: "superlative_quality",
    category: "extreme",
    re: /最好|最佳|最优|最强|最先进|最完善|最专业|最权威|最成熟|最高级/,
    suggestion: "改为可核验的指标对比（如「响应时间 ≤ 200ms，优于招标要求的 500ms」）",
  },
  {
    id: "rank_first",
    category: "extreme",
    re: /(?:行业|全国|全省|全市|国内|国际|市场|销量|份额|排名|水平|技术)(?:第一|第一梯队|排名榜首)|榜首|销量冠军/,
    suggestion: "删除排名宣称，改用「已在本省 N 家三级医院上线」这类可核实的事实",
  },
  {
    id: "only_one",
    category: "extreme",
    re: /唯一(?:选择|供应商|渠道|方案|一家|标准|实现方式)|独一无二|独家(?:拥有|提供|授权|代理)|首屈一指/,
    suggestion: "改为「本项目采用…方案」，不加唯一性断言",
  },
  {
    id: "top_tier",
    category: "extreme",
    re: /顶级|顶尖|极致|遥遥领先|(?:国际|国内|行业)领先|领先水平|世界级|国家级(?:水平|平台|团队)|填补(?:了)?空白|史无前例|无与伦比|登峰造极|完美/,
    suggestion: "改为具体能力与量化指标（如「支持 5000 并发，P95 延迟 <300ms」）",
  },
  {
    id: "first_ever",
    category: "extreme",
    re: /(?:全球|国内|行业|省内)首创|首创(?:提出|实现)|首个(?:提出|实现)|首家(?:推出|实现)/,
    suggestion: "改为「在本项目首次落地…」，把首创限定到本项目范围内",
  },
  {
    id: "lowest_price",
    category: "extreme",
    re: /(?:全网|全市|全国|行业)最低价|价格最低|最便宜/,
    suggestion: "改为「报价见开标一览表」，价格不做比较级宣称",
  },
  // —— 过度承诺（与 ABSOLUTE_PROMISE_RE 刻意不重叠） ——
  {
    id: "lifetime_free",
    category: "promise",
    re: /终身免费|永久免费|终生免费|永久(?:授权|使用|升级)/,
    suggestion: "改为明确期限与范围（如「质保期内免费升级，质保期 3 年」）",
    contextExempt: SERVICE_CLAUSE,
  },
  {
    id: "zero_defect",
    category: "promise",
    re: /零故障|零缺陷|零投诉|零宕机|零丢失|零差错/,
    suggestion: "改为可测的可靠性指标（如「年可用率 ≥99.9%，RTO ≤30 分钟」）",
  },
  {
    id: "cure_all",
    category: "promise",
    re: /包治|根治|彻底解决(?:所有|一切)|一劳永逸/,
    suggestion: "改为「解决本项目招标范围内的…问题」，去掉全称量化",
    contextExempt: SERVICE_CLAUSE,
  },
  // —— 贬低同业（不正当竞争风险） ——
  {
    id: "far_better",
    category: "disparage",
    re: /远超(?:同类|其他|同行|竞品|对手)|全面超越(?:同类|其他|同行)|无出其右/,
    suggestion: "删除与他方的比较，只陈述自身指标与招标要求的对应关系",
  },
  {
    id: "others_cannot",
    category: "disparage",
    re: /(?:同行|其他厂商|竞品|同类产品)无法(?:企及|比拟|做到|实现)|无人能及|其他厂商不具备/,
    suggestion: "删除对同业能力的断言，改为「本方案具备…能力，详见第 N 章」",
  },
]

/** 单条正文最多报出的违禁词条数（防长文刷屏挤掉体检其它类，与 DEPT_RULE_CAP 同量级） */
export const FORBIDDEN_WORD_CAP = 20

/** 命中行窗口只取关键词前后一段，避免只截行首把关键词切掉（与 bidDeptRulesHits.lineWindow 同口径） */
function windowAround(line: string, at: number, span = 40): string {
  const start = Math.max(0, at - Math.floor(span / 3))
  return (start > 0 ? "…" : "") + line.slice(start, start + span)
}

export type ForbiddenWordHit = {
  /** 命中的原文片段（如「行业领先」） */
  word: string
  rule_id: string
  category: ForbiddenCategory
  /** 首次出现所在行号（1 起） */
  line: number
  /** 全文出现次数（同词同规则合并，避免「领先」出现 30 次就刷 30 条） */
  count: number
  /** 首次命中处的上下文窗口 */
  quote: string
  suggestion: string
}

/**
 * 扫描一段正文，返回违禁词命中（按首次出现行号排序，同词同规则合并计数）。
 * 空文本返回空数组——「没正文」不等于「没问题」，调用方需自行区分（见 deptRulesHits 的 bid 分支）。
 */
export function findForbiddenWords(text: string): ForbiddenWordHit[] {
  const src = String(text ?? "")
  if (!src.trim()) return []
  const byKey = new Map<string, ForbiddenWordHit>()
  const lines = src.split(/\r?\n/)
  lines.forEach((line, i) => {
    if (!line) return
    for (const rule of FORBIDDEN_WORD_RULES) {
      // 每次重置 lastIndex：正则带 g 与否都能安全复用（这里统一不带 g）
      const m = rule.re.exec(line)
      if (!m) continue
      // 语境豁免：命中点前 40 字内有售后/缺陷处置语境 → 属条款义务，不报（真实语料校准，见 contextExempt）
      if (rule.contextExempt) {
        const before = line.slice(Math.max(0, m.index - 40), m.index)
        if (rule.contextExempt.test(before)) continue
      }
      const key = `${rule.id}::${m[0]}`
      const prev = byKey.get(key)
      if (prev) {
        prev.count += 1
        continue
      }
      byKey.set(key, {
        word: m[0],
        rule_id: rule.id,
        category: rule.category,
        line: i + 1,
        count: 1,
        quote: windowAround(line, m.index),
        suggestion: rule.suggestion,
      })
    }
  })
  return Array.from(byKey.values())
    .sort((a, b) => a.line - b.line || a.word.length - b.word.length)
    .slice(0, FORBIDDEN_WORD_CAP)
}

/**
 * 待改清单文本（复制给撰稿人 / 贴进群）：按类别分块，每条给「原文 → 建议」。
 * 无命中返回空串（调用方据此不渲染按钮），与 buildRequirementPendingText 同语义。
 */
export function buildForbiddenWordFixList(hits: ForbiddenWordHit[], total = hits.length): string {
  if (!hits.length) return ""
  const blocks: string[] = []
  for (const cat of ["extreme", "promise", "disparage"] as ForbiddenCategory[]) {
    const rows = hits.filter((h) => h.category === cat)
    if (!rows.length) continue
    const lines = rows.map(
      (h) => `- 「${h.word}」×${h.count} 处（第 ${h.line} 行）→ ${h.suggestion}`,
    )
    blocks.push(`【${FORBIDDEN_CATEGORY_LABEL[cat]} ${rows.length} 条】\n${lines.join("\n")}`)
  }
  if (!blocks.length) return ""
  return `【广告法违禁词待改清单】共 ${total} 处\n${blocks.join("\n")}`
}

/**
 * 整册口径：把各章命中的「原词 ×次数」跨章合并（同一违规话术往往在 5 个章节各写一遍），
 * 供交卷体检面板一键复制。章内行号在整册口径下无意义，故 quote 换成「首见章节 · 上下文」。
 */
export function buildForbiddenWordFixListForChapters(
  chapters: { title: string; content: string }[],
): string {
  const byKey = new Map<string, ForbiddenWordHit & { chapter: string }>()
  for (const c of chapters ?? []) {
    for (const h of findForbiddenWords(c.content ?? "")) {
      const key = `${h.rule_id}::${h.word}`
      const prev = byKey.get(key)
      if (prev) {
        prev.count += h.count
        continue
      }
      byKey.set(key, { ...h, chapter: (c.title ?? "").trim() || "（未命名章节）" })
    }
  }
  const rows = Array.from(byKey.values()).sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
  const total = rows.reduce((s, h) => s + h.count, 0)
  const blocks: string[] = []
  for (const cat of ["extreme", "promise", "disparage"] as ForbiddenCategory[]) {
    const list = rows.filter((h) => h.category === cat)
    if (!list.length) continue
    blocks.push(
      `【${FORBIDDEN_CATEGORY_LABEL[cat]} ${list.length} 条】\n` +
        list.map((h) => `- 「${h.word}」共 ${h.count} 处（首见 ${h.chapter}）→ ${h.suggestion}`).join("\n"),
    )
  }
  if (!blocks.length) return ""
  return `【广告法违禁词待改清单】共 ${total} 处\n${blocks.join("\n")}`
}
