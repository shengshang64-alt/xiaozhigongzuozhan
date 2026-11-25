// Z01 路由守卫（体验层）——adminOnly 路由直连 URL 时渲染 403 页。
// 边界：这里只拦「直接 URL」这种最便宜的绕过；真正的防线是服务端 Hook 鉴权
// （team_auth.pb.js 统一中间件 + 各业务接口独立校验），隐藏菜单/前端守卫都不是安全边界。
// 角色读取沿用 SidebarNav/RhAccountMenu 的既有模式（getCachedTeamProfile 直读缓存），
// 登录门禁（TeamAuthGate）保证本地域进入工作台前已有有效会话。
import type { ReactNode } from "react"
import { AUTHZ_V2 } from "@/lib/authz"
import { getCachedTeamProfile } from "@/lib/teamAuth"

function Forbidden() {
  return (
    <div className="flex h-full min-h-[60vh] w-full flex-col items-center justify-center gap-2 p-8 text-center">
      <div className="text-3xl font-semibold text-destructive">403</div>
      <p className="text-base font-medium">无权访问该页面</p>
      <p className="max-w-md text-sm text-muted-foreground">
        此页面仅管理员可用。如需权限，请联系工作站管理员在「团队管理」中调整角色。
      </p>
    </div>
  )
}

export function RouteGuard({ adminOnly, children }: { adminOnly?: boolean; children: ReactNode }) {
  // Z01 降级开关：AUTHZ_V2=false 时仅恢复旧「隐藏菜单」行为，不拦截直连 URL
  if (!adminOnly || !AUTHZ_V2) return <>{children}</>
  const profile = getCachedTeamProfile()
  // 失败关闭：无档案 / 停用 / 未知角色一律拦截（旧 editor 档案已在 teamAuth 读取侧归一化为 writer）
  if (!profile || !profile.active || profile.role !== "admin") return <Forbidden />
  return <>{children}</>
}
