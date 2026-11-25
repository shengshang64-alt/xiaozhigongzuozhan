// T3（2026-11-22）：回收站到期保护——提醒判据纯函数单测。
// 背景：原实现进入回收站视图即自动 DELETE 超过 30 天的条目（含真实项目，"0 天后自动清除"
// 下次进视图就没了，不可逆）。现改为：过期项只标记「已超过保留期 · 待人工彻底删除」，
// 删除必须人工点「彻底删除」按钮。本文件锁死提醒/到期判据。
import { describe, expect, it } from "vitest"
import { TRASH_RETAIN_DAYS, trashRemainDays, trashRemainLabel } from "./bidTypes"

describe("trashRemainDays（回收站剩余天数判据）", () => {
  const now = new Date(2026, 10, 21) // 2026-11-21 本地零点

  it("保留期常量是 30 天（红线：不许改小来「清得更快」）", () => {
    expect(TRASH_RETAIN_DAYS).toBe(30)
  })

  it("删除当天 = 剩余 30 天", () => {
    expect(trashRemainDays("2026-11-21T10:00:00.000Z", now)).toBe(30)
  })

  it("第 29 天（还剩 1 天）", () => {
    expect(trashRemainDays("2026-10-23T00:00:00.000Z", now)).toBe(1)
  })

  it("到期（整 30 天）= 剩余 0 → 待人工彻底删除，且不会被自动删除", () => {
    expect(trashRemainDays("2026-10-22T00:00:00.000Z", now)).toBe(0)
    expect(trashRemainLabel(0)).toBe("已超过保留期 · 待人工彻底删除")
  })

  it("超期（31+ 天）同样标待人工彻底删除（不再自动 DELETE）", () => {
    expect(trashRemainDays("2026-10-01T00:00:00.000Z", now)).toBe(0)
    expect(trashRemainLabel(trashRemainDays("2026-09-20T00:00:00.000Z", now))).toBe("已超过保留期 · 待人工彻底删除")
  })

  it("临近到期（≤3 天）给 destructive 提醒判据（label 仍带天数）", () => {
    expect(trashRemainLabel(3)).toBe("3 天后自动清除")
    expect(trashRemainLabel(1)).toBe("1 天后自动清除")
  })

  it("无法解析的 deletedAt 返回 null（显示「即将自动清除」口径不变）", () => {
    expect(trashRemainDays("", now)).toBeNull()
    expect(trashRemainDays(undefined, now)).toBeNull()
    expect(trashRemainDays("not-a-date", now)).toBeNull()
    expect(trashRemainLabel(null)).toBe("即将自动清除")
  })
})
