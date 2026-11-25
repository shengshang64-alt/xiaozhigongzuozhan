// Z01 前端能力映射测试（UX 判定层；服务端 pb_hooks/lib 同矩阵才是权威）
// 反例：未知/缺失角色必须全拒绝（失败关闭）；writer 不得拿到审批权；reviewer 不得拿到写权。
import { describe, expect, it } from "vitest"
import { requireCapability, can, TEAM_CAPABILITY_KEYS, type TeamCapability } from "@/lib/authz"

describe("authz.requireCapability", () => {
  it("writer：可写项目/提交复核/草稿导出，不可审批与配置", () => {
    expect(requireCapability("writer", "project.write").allow).toBe(true)
    expect(requireCapability("writer", "review.submit").allow).toBe(true)
    expect(requireCapability("writer", "export.draft").allow).toBe(true)
    expect(requireCapability("writer", "review.decide").allow).toBe(false)
    expect(requireCapability("writer", "config.admin").allow).toBe(false)
  })
  it("reviewer：可审批、可重跑只读质检，不可写正文、不可配置", () => {
    expect(requireCapability("reviewer", "review.decide").allow).toBe(true)
    expect(requireCapability("reviewer", "quality.rerun").allow).toBe(true)
    expect(requireCapability("reviewer", "project.write").allow).toBe(false)
    expect(requireCapability("reviewer", "review.submit").allow).toBe(false)
    expect(requireCapability("reviewer", "config.admin").allow).toBe(false)
  })
  it("admin：全能力", () => {
    for (const cap of TEAM_CAPABILITY_KEYS) {
      expect(requireCapability("admin", cap).allow).toBe(true)
    }
  })
  it("viewer：只读（read 唯一放行，其余全拒绝）", () => {
    expect(requireCapability("viewer", "read").allow).toBe(true)
    for (const cap of TEAM_CAPABILITY_KEYS) {
      if (cap === "read") continue
      expect(requireCapability("viewer", cap).allow).toBe(false)
    }
  })
  it("缺失/未知角色全拒绝（失败关闭，反例：undefined 不得按 editor 放行）", () => {
    for (const cap of TEAM_CAPABILITY_KEYS) {
      expect(requireCapability(undefined, cap).allow).toBe(false)
      expect(requireCapability(null, cap).allow).toBe(false)
    }
    expect(requireCapability("superadmin" as never, "read" as TeamCapability).allow).toBe(false)
  })
  it("拒绝时带 reason_code 供 UI 决定动作", () => {
    const r = requireCapability("viewer", "project.write")
    expect(r.allow).toBe(false)
    expect(r.reason_code.length).toBeGreaterThan(0)
  })
  it("can() 布尔便捷封装与 requireCapability 一致", () => {
    expect(can("writer", "project.write")).toBe(true)
    expect(can("viewer", "project.write")).toBe(false)
  })
})
