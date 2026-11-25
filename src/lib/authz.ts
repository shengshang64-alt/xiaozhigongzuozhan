// Z01 前端能力映射（UX 判定层）——镜像服务端 pb_hooks/team_auth.pb.js AUTHZ-SHARED 区的角色矩阵。
// 权威在服务端：本文件只决定按钮显隐与路由守卫的体验，任何接口仍由服务端 Hook 独立鉴权。
// 原则：失败关闭——角色缺失/未知一律全拒绝；隐藏按钮不是验收证据，只是体验。
import type { TeamRole } from "@/lib/teamAuth"

/** 团队能力键（对照设计方案第二章角色能力表） */
export type TeamCapability =
  | "read" // 查看被授权项目、来源和版本
  | "project.write" // 新建/编辑项目、条款、正文、偏离
  | "quality.rerun" // 重跑只读质检
  | "review.submit" // 提交复核
  | "review.decide" // 通过/驳回复核（服务端另有作者回避）
  | "export.draft" // 内部草稿导出（前端强制水印）
  | "config.admin" // 成员、规则、提示词发布、工作区配置

export type CapabilityDecision = { allow: boolean; reason_code: string }

const MATRIX: Record<TeamCapability, ReadonlySet<TeamRole>> = {
  read: new Set(["admin", "writer", "reviewer", "viewer"]),
  "project.write": new Set(["admin", "writer"]),
  "quality.rerun": new Set(["admin", "reviewer"]),
  "review.submit": new Set(["admin", "writer"]),
  "review.decide": new Set(["admin", "reviewer"]),
  "export.draft": new Set(["admin", "writer", "reviewer"]),
  "config.admin": new Set(["admin"]),
}

export const TEAM_CAPABILITY_KEYS: readonly TeamCapability[] = [
  "read",
  "project.write",
  "quality.rerun",
  "review.submit",
  "review.decide",
  "export.draft",
  "config.admin",
]

/** 判定角色是否具备能力；角色缺失/未知 → 一律拒绝（reason_code=unknown_role）。 */
export function requireCapability(role: TeamRole | null | undefined, cap: TeamCapability): CapabilityDecision {
  if (!role) return { allow: false, reason_code: "no_role" }
  const set = MATRIX[cap]
  if (!set) return { allow: false, reason_code: "unknown_capability" }
  if (!set.has(role)) return { allow: false, reason_code: "role_forbidden" }
  return { allow: true, reason_code: "ok" }
}

/** 布尔便捷封装（UI 显隐用）。 */
export function can(role: TeamRole | null | undefined, cap: TeamCapability): boolean {
  return requireCapability(role, cap).allow
}

/**
 * Z01 路由展示层降级开关（回滚用）：置 false 时 RouteGuard/能力显隐恢复旧行为
 * （adminOnly 仅侧栏隐藏、直连 URL 不拦）。注意：只恢复「展示」，服务端中间件的
 * 写鉴权与匿名写封锁不随此开关回退（回滚合同见 docs/optimization/z01-report）。
 * Z02 引入 workspace 后，此开关将由服务端按工作区读取的功能开关取代。
 */
export const AUTHZ_V2 = true
