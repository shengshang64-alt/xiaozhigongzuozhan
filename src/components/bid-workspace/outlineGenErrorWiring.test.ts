// P0-1 红线收口守卫：大纲生成失败必须**持久可见**（toast 会消失，不能只剩空树）。
//
// 背景：真实 E2E 实测——Key 失效导致大纲生成失败，toast 过期后第 3 步只剩「大纲为空 0 章 0 节」，
// 没有任何失败痕迹。失败诊断本体（recordOutlineDiag）已写快照，但消费面板（StageHistoryPanel）
// 只在归档复盘渲染，第 3 步当场看不到。本守卫锁住补上的会话内持久横幅链路。
import { HOOK_PATH, sourceText } from "@/testing/hookSources"
import { describe, expect, it } from "vitest"

const HOOK = sourceText(HOOK_PATH)
const COMPOSE = sourceText("src/components/bid-workspace/ComposeStep.tsx")
const PAGE = sourceText("src/pages/BidWorkspace/BidWorkspacePage.tsx")

describe("大纲生成失败横幅：可见、可解释、可重试", () => {
  it("失败时写入会话内持久错误（复用 classifyOutlineFailure 的人话原因）", () => {
    const catchIdx = HOOK.indexOf("handleLlmError(e, \"大纲生成失败，请重试\")")
    expect(catchIdx).toBeGreaterThan(0)
    const tail = HOOK.slice(catchIdx, catchIdx + 400)
    expect(tail).toContain("setOutlineGenError(")
    expect(tail).toContain("cls.reason")
  })

  it("生成开始与切项目时清除（不把旧失败带到新上下文）", () => {
    expect(HOOK).toContain("setOutlineGenError(null)")
    const openIdx = HOOK.indexOf("const openProject = useCallback")
    const openBody = HOOK.slice(openIdx, openIdx + 600)
    expect(openBody).toContain("setOutlineGenError(null)")
  })

  it("横幅渲染在第 3 步大纲视图：role=alert、带原因与重试指引", () => {
    expect(COMPOSE).toContain('data-outline-gen-error')
    expect(COMPOSE).toContain('role="alert"')
    expect(COMPOSE).toContain("上次大纲生成失败")
    expect(COMPOSE).toContain("再点「生成大纲」重试")
    expect(COMPOSE).toContain("模型状态与接口账户额度")
  })

  it("页面显式补传（ComposeStep 两处实例各一次）", () => {
    const n = PAGE.split("outlineGenError={p.outlineGenError}").length - 1
    expect(n).toBe(2)
  })

  it("诊断本体仍写快照（归档复盘可跨会话复盘）——不被横幅替代", () => {
    expect(HOOK).toContain("recordOutlineDiag(")
    expect(HOOK).toContain("handleLlmError(e, \"大纲生成失败，请重试\")")
  })
})

describe("横幅跨刷新持久化：从快照历史派生", () => {
  it("从 stageHistory 最近一条 outline 快照派生失败诊断", () => {
    expect(HOOK).toContain("parseOutlineDiag(snap.payload)")
    expect(HOOK).toContain("lastOutlineDiagFromHistory")
  })

  it("仅当大纲仍为空时展示（生成成功后失败描述自动解除）", () => {
    const idx = HOOK.indexOf("outlineGenErrorPersistent")
    const body = HOOK.slice(idx, idx + 700)
    expect(body).toContain("outlineStillEmpty")
    expect(body).toContain("bid_outline")
  })

  it("会话内横幅优先于历史派生（刚失败的一次即时显示）", () => {
    const idx = HOOK.indexOf("outlineGenErrorPersistent")
    const body = HOOK.slice(idx, idx + 700)
    expect(body).toContain("if (outlineGenError) return outlineGenError")
  })
})
