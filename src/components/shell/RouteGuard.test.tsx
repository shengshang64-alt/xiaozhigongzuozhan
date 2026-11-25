// Z01 路由守卫测试（反例：直接 URL 访问 adminOnly 页面必须被拦，隐藏菜单不是防线）
// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"
import { RouteGuard } from "@/components/shell/RouteGuard"
import type { TeamRole } from "@/lib/teamAuth"

function setProfile(role: TeamRole | null, active = true) {
  if (role === null) {
    window.localStorage.removeItem("xiaozhi-team-profile")
    return
  }
  window.localStorage.setItem(
    "xiaozhi-team-profile",
    JSON.stringify({ id: "u1", email: "a@b.c", name: "测试", role, active }),
  )
}

describe("RouteGuard", () => {
  beforeEach(() => {
    cleanup()
    window.localStorage.clear()
  })

  it("admin 访问 adminOnly 页面：放行", () => {
    setProfile("admin")
    render(
      <RouteGuard adminOnly>
        <div>管理页内容</div>
      </RouteGuard>,
    )
    expect(screen.getByText("管理页内容")).toBeTruthy()
  })

  it("writer 直接输入 adminOnly 页 URL：渲染 403 且不渲染页面内容", () => {
    setProfile("writer")
    render(
      <RouteGuard adminOnly>
        <div>模型配置内容</div>
      </RouteGuard>,
    )
    expect(screen.queryByText("模型配置内容")).toBeNull()
    expect(screen.getByText(/无权访问/)).toBeTruthy()
  })

  it("reviewer / viewer 访问 adminOnly 页面：同样拦截", () => {
    for (const role of ["reviewer", "viewer"] as const) {
      setProfile(role)
      render(
        <RouteGuard adminOnly>
          <div>团队管理内容</div>
        </RouteGuard>,
      )
      expect(screen.queryByText("团队管理内容")).toBeNull()
      expect(screen.getByText(/无权访问/)).toBeTruthy()
      cleanup()
    }
  })

  it("无登录档案访问 adminOnly 页面：拦截（失败关闭）", () => {
    setProfile(null)
    render(
      <RouteGuard adminOnly>
        <div>机密内容</div>
      </RouteGuard>,
    )
    expect(screen.queryByText("机密内容")).toBeNull()
    expect(screen.getByText(/无权访问/)).toBeTruthy()
  })

  it("未知角色档案访问 adminOnly 页面：拦截", () => {
    window.localStorage.setItem(
      "xiaozhi-team-profile",
      JSON.stringify({ id: "u1", email: "a@b.c", name: "测试", role: "superadmin", active: true }),
    )
    render(
      <RouteGuard adminOnly>
        <div>机密内容</div>
      </RouteGuard>,
    )
    expect(screen.queryByText("机密内容")).toBeNull()
  })

  it("停用账号访问 adminOnly 页面：拦截", () => {
    setProfile("admin", false)
    render(
      <RouteGuard adminOnly>
        <div>机密内容</div>
      </RouteGuard>,
    )
    expect(screen.queryByText("机密内容")).toBeNull()
    expect(screen.getByText(/无权访问/)).toBeTruthy()
  })

  it("非 adminOnly 页面：任意角色（含无档案）放行", () => {
    setProfile(null)
    render(
      <RouteGuard adminOnly={false}>
        <div>普通页面</div>
      </RouteGuard>,
    )
    expect(screen.getByText("普通页面")).toBeTruthy()
  })
})
