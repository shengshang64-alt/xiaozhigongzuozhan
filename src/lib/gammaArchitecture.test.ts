import { describe, expect, it } from "vitest"
import { AI_PROVIDER_PRESETS } from "@/pages/PptQuote/aiImageProvider"
import { canUseGammaForArchitecture, FORBIDDEN_ARCHITECTURE_TERMS, GAMMA_ARCHITECTURE_CATEGORY } from "./gammaArchitecture"

describe("Gamma 官方架构图：前端守卫", () => {
  it("未填描述被拒绝；合格的架构图描述可以通过", () => {
    expect(canUseGammaForArchitecture("").ok).toBe(false)
    expect(canUseGammaForArchitecture("区域全民健康信息平台总体架构").ok).toBe(true)
  })

  it("产品界面、资质、Logo 不得走本通道", () => {
    const blocked = ["请生成产品界面", "加上客户 Logo", "用证书做配图", "营业执照"]
    for (const prompt of blocked) {
      const r = canUseGammaForArchitecture(prompt)
      expect(r.ok).toBe(false)
    }
    expect(FORBIDDEN_ARCHITECTURE_TERMS).toContain("资质")
  })

  it("入库分类固定为 01_架构图，且不把 Gamma 接到通用 AI 配图 Provider", () => {
    expect(GAMMA_ARCHITECTURE_CATEGORY).toBe("01_架构图")
    expect(Object.keys(AI_PROVIDER_PRESETS)).not.toContain("gamma")
  })
})
