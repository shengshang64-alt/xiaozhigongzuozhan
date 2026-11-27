/** @vitest-environment jsdom */
/**
 * R66（2026-10-29）资质「导出硬拦截」开关：口径单一真源 + 跨文件防回流哨兵。
 * P0-2（2026-11-27）按实测反馈翻正默认值：默认放行，只有显式 "1" 才拦。
 *
 * 问题史：同一个 localStorage 键两处各写一套判定，且默认值相反——
 *   资质台账页 `=== "1"`（键不存在 → 显示「关」）
 *   导出闸门   `!== "0"`（键不存在 → 实际在拦）
 * R66 把判定收成一份并把默认定为「拦」；但实测中默认拦把主路径堵死了：库里长期挂着
 * 历史项目遗留的过期/临期证书，一个从没碰过开关的人点导出就被红字挡回，连导出来自查都做不到。
 * 现行口径：**默认放行**，命中风险时弹确认框（由用户当场判断）；只有显式 "1" 才硬拦。
 *
 * 本文件四组断言：
 *   ① readQualHardBlock 的三种状态口径（缺失/关/开/脏值）+ storage 不可用降级；
 *   ② 写入必须是 "0"/"1"（显式落盘两个值，状态必须能被读回）；
 *   ③ **跨文件哨兵**：台账页不得再内联判定；导出闸门必须走 readQualHardBlock()
 *      （若哪天闸门改成别的口径，这里立刻变红，强制两边一起改）；
 *   ④ R81 补：开关口径统一之后，还要钉住**开关覆盖得到的每条导出路径**——凡产出投标文件
 *      的入口都必须先过资质核验，且核验接口异常不许再被吞成「无风险」。
 */
import { describe, expect, it, beforeEach } from "vitest"
import { QUAL_HARD_BLOCK_KEY, readQualHardBlock, writeQualHardBlock } from "./qualHardBlock"
import { countMatches, HOOK_PATH, sourceText } from "@/testing/hookSources"

const QUALS_HOOK = "src/pages/QualCerts/useQualCerts.ts"
// 导出闸门所在文件一律用单一入口的 HOOK_PATH，不在这里另写路径字面量
// （src/testing/hookSourcesConvergence.test.ts 的边界①盯着这条）。
const BID_HOOK = HOOK_PATH

describe("readQualHardBlock · 默认放行，只有显式 \"1\" 才拦（P0-2 翻正）", () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it("键不存在（新用户/清缓存）→ 放行（命中风险改走确认框）", () => {
    expect(window.localStorage.getItem(QUAL_HARD_BLOCK_KEY)).toBeNull()
    expect(readQualHardBlock()).toBe(false)
  })

  it("用户显式关闭写 \"0\" → 放行", () => {
    window.localStorage.setItem(QUAL_HARD_BLOCK_KEY, "0")
    expect(readQualHardBlock()).toBe(false)
  })

  it("用户显式开启写 \"1\" → 拦", () => {
    window.localStorage.setItem(QUAL_HARD_BLOCK_KEY, "1")
    expect(readQualHardBlock()).toBe(true)
  })

  it("脏值（空串 / true / 大小写变体）一律按「放行」——脏值不得静默开启硬门禁", () => {
    for (const dirty of ["", "true", "false", " 0", "0 ", "null", "01"]) {
      window.localStorage.setItem(QUAL_HARD_BLOCK_KEY, dirty)
      expect(readQualHardBlock(), `脏值「${dirty}」被当成了硬拦截`).toBe(false)
    }
  })

  it("localStorage 不可用（读抛错）→ 放行并按软警告处理，不把导出全锁死", () => {
    const original = Object.getOwnPropertyDescriptor(window, "localStorage")
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("SecurityError: storage disabled")
      },
    })
    try {
      expect(readQualHardBlock()).toBe(false)
    } finally {
      if (original) Object.defineProperty(window, "localStorage", original)
    }
  })
})

describe("writeQualHardBlock · 写值必须能被读回同一状态", () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it("关 → 落盘 \"0\"（显式值，不删键，保证开关状态可读回）", () => {
    writeQualHardBlock(false)
    expect(window.localStorage.getItem(QUAL_HARD_BLOCK_KEY)).toBe("0")
    expect(readQualHardBlock()).toBe(false)
  })

  it("开 → 落盘 \"1\"", () => {
    writeQualHardBlock(true)
    expect(window.localStorage.getItem(QUAL_HARD_BLOCK_KEY)).toBe("1")
    expect(readQualHardBlock()).toBe(true)
  })

  it("往返：开 → 关 → 开，三次读回都正确", () => {
    writeQualHardBlock(true)
    expect(readQualHardBlock()).toBe(true)
    writeQualHardBlock(false)
    expect(readQualHardBlock()).toBe(false)
    writeQualHardBlock(true)
    expect(readQualHardBlock()).toBe(true)
  })
})

describe("跨文件哨兵 · 台账页与导出闸门不许再各写一套判定", () => {
  it("台账页走单一真源，且不得退回 `=== \"1\"` 的旧判定", () => {
    const src = sourceText(QUALS_HOOK)
    expect(countMatches(src, /readQualHardBlock\(\)/g)).toBe(1)
    expect(countMatches(src, /writeQualHardBlock\(/g)).toBe(1)
    // 旧判定（默认关）必须彻底消失：它正是「界面说关、实际在拦」的根因
    expect(countMatches(src, /qual_hard_block[\s\S]{0,80}===\s*"1"/g)).toBe(0)
  })

  it("导出闸门已接入单一真源 readQualHardBlock()（R69 完成 B42 接线）", () => {
    const src = sourceText(BID_HOOK)
    const viaShared = countMatches(src, /readQualHardBlock\(\)/g)
    const viaInline = countMatches(src, /qual_hard_block"\)\s*!==\s*"0"/g)
    // R69 起：闸门必须走 readQualHardBlock()，不再允许内联 !== "0"（B42 闭合）
    expect(viaShared, "导出闸门未调用 readQualHardBlock()——B42 接线已回退").toBeGreaterThan(0)
    expect(viaInline, "导出闸门仍使用内联 !== \"0\"——B42 要求改用 readQualHardBlock()").toBe(0)
    // P0-2：默认放行只允许由单一真源决定，闸门里不得再出现「默认拦」的等价写法
    expect(countMatches(src, /qual_hard_block"\)\s*!==\s*"1"/g), "导出闸门又退回「只有 0 才放行」的反向判定").toBe(0)
  })
})

// ---------------------------------------------------------------------------
// R81（B43 + 巡检新发现）：复核 R71 留下的 "Export Gate Integration" 三例。
// 那三例在测试里自己手写一个 riskyAlerts 数组、自己算 isBlocked && riskyAlerts.length > 0，
// 既不 import 闸门也不发请求，证明的是布尔代数而不是真实闸门——本仓点过名的「假绿」形态。
// 真实的端到端覆盖在 useBidWorkspace.export.test.tsx（挂载 hook + mock 网络与导出器），
// 这里只补两条「接线不许被绕过」的源码哨兵。
// ---------------------------------------------------------------------------

describe("导出闸门的真实接线（R81）：凡产出投标文件的入口都必须先过资质核验", () => {
  /**
   * 从 God Hook 里切出一个 useCallback 的函数体。
   * 收尾判据是「两空格缩进的 }, [ 或 })」——本仓函数体内层缩进都 >=4，不会误切。
   * 定位失败时显式报错，绝不允许 slice 出空串让断言空过（R051 点名的假绿形态）。
   */
  const fnBody = (name: string): string => {
    const src = sourceText(HOOK_PATH)
    const at = src.indexOf(`const ${name} = useCallback(`)
    expect(at, `God Hook 里没找到 ${name}，哨兵需同步`).toBeGreaterThan(-1)
    const rest = src.slice(at)
    const end = rest.search(/\n {2}\}, \[|\n {2}\}\)/)
    expect(end, `${name} 的收尾没能定位，哨兵正则需更新`).toBeGreaterThan(-1)
    return rest.slice(0, end)
  }

  it("单件导出与全套导出都调用 warnExpiredQuals，且核验早于落盘", () => {
    const bid = fnBody("exportBidWord")
    const all = fnBody("exportAllDocs")
    expect(bid, "单件导出投标文件不再做资质核验").toContain("warnExpiredQuals()")
    expect(all, "全套导出又回到不做资质核验的旁路（R81 修掉的缺陷）").toContain("warnExpiredQuals()")
    // 核验必须排在真正的导出器调用之前，否则「拦截」只是马后炮
    expect(all.indexOf("warnExpiredQuals()")).toBeLessThan(all.indexOf("exportBidDocx("))
    expect(bid.indexOf("warnExpiredQuals()")).toBeLessThan(bid.indexOf("exportBidDocx("))
  })

  it("核验接口异常不得再被吞成「无风险」，也不得就地升级成硬门禁", () => {
    const gate = fnBody("warnExpiredQuals")
    // 只看最后一个 catch（前一个是 localStorage 降级，口径本就该是软处理）
    const afterCatch = gate.slice(gate.lastIndexOf("catch {"))
    // ① catch 分支里必须有可见提示——旧写法是一条空注释的静默跳过
    expect(afterCatch, "资质核验失败又变回静默跳过").toContain("toast.warning(")
    expect(afterCatch, "核验失败的提示文案不见了").toContain("资质核验未能完成")
    // ② 维持既有裁定：核验不可用「只报告不拦截」——该分支不得落成 blocked
    expect(afterCatch, "核验不可用的分支被改成了阻断（推翻「只报告不拦截」裁定）").not.toContain('state: "blocked"')
    // ③ 整个闸门的收尾仍是放行（P0-2 起返回三态，放行档是 { state: "ok" }）
    expect(gate.trimEnd(), "warnExpiredQuals 的收尾不再是放行").toMatch(/\n {4}return { state: "ok" }$/)
  })
})
