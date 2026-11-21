import { describe, expect, it, vi } from "vitest"
import {
  buildAvailableModels,
  buildFailoverCandidates,
  costTextForModel,
  PERSONAL_TIMEOUT_MSG,
  personalTimeoutError,
  nextDegradedBudget,
  shouldDegradeRetry,
  TIMEOUT_RETRY_MIN_TOKENS,
  modelRefKey,
  modelRefLabel,
  modelMismatchNotice,
  pickUsablePersonalRef,
  type AvailableModels,
  type GatewayConfig,
  type GatewayConfigModel,
  type ModelRef,
} from "./modelGateway"

// R203：modelGateway 因「回退成功的可见提示」开始 import sonner；
// node 测试环境无 DOM，按项目既有惯例（clipboard.test.ts / globalErrorCatch.test.ts）mock 掉。
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }))

const mkCfg = (over: Partial<GatewayConfig> & { id: string }): GatewayConfig => ({
  config_name: over.id,
  base_url: "https://example.test/v1",
  api_key_masked: "sk-****",
  has_key: true,
  models: [],
  default_model: "",
  is_platform: false,
  last_check_status: "",
  last_check_error: "",
  last_checked_at: "",
  created: "",
  updated: "",
  ...over,
})

const en = (id: string): GatewayConfigModel => ({ id, enabled: true })

describe("buildAvailableModels", () => {
  it("空配置返回空集合", () => {
    expect(buildAvailableModels([])).toEqual({ models: [], defaultRef: null, platformRef: null })
  })

  it("跳过未启用与空模型", () => {
    const cfg = mkCfg({
      id: "c1",
      models: [en("gpt-a"), { id: "gpt-b", enabled: false }, null as unknown as GatewayConfigModel],
    })
    const r = buildAvailableModels([cfg])
    expect(r.models.map((m) => m.modelId)).toEqual(["gpt-a"])
  })

  it("平台配置映射 source=platform 且成为 platformRef", () => {
    const cfg = mkCfg({ id: "plat", is_platform: true, models: [en("gpt-5.5")] })
    const r = buildAvailableModels([cfg])
    expect(r.platformRef?.source).toBe("platform")
    expect(r.models[0]).toMatchObject({ source: "platform", configId: "plat", modelId: "gpt-5.5" })
  })

  it("无显式默认时 defaultRef 回退到平台模型", () => {
    const cfg = mkCfg({ id: "plat", is_platform: true, default_model: "", models: [en("gpt-5.5")] })
    const r = buildAvailableModels([cfg])
    expect(r.defaultRef?.modelId).toBe("gpt-5.5")
    expect(r.defaultRef).toEqual(r.platformRef)
  })

  it("个人配置的 default_model 命中该模型且优先于平台回退", () => {
    const plat = mkCfg({ id: "plat", is_platform: true, models: [en("gpt-5.5")] })
    const personal = mkCfg({
      id: "p1",
      config_name: "myacct",
      default_model: "deepseek-chat",
      models: [en("deepseek-chat")],
    })
    const r = buildAvailableModels([plat, personal])
    expect(r.defaultRef?.source).toBe("personal")
    expect(r.defaultRef?.modelId).toBe("deepseek-chat")
    expect(r.platformRef?.modelId).toBe("gpt-5.5")
  })

  it("无任何 default_model 声明时默认回落个人接入点，平台只殿底（2026-11-21）", () => {
    // 渲染冒烟/E2E 复验实测：工作站登录失效 → 记住的模型选择随用户丢失 →
    // 旧逻辑 defaultRef 直接落 platformRef → 用户莫名打到 Key 失效的平台通道。
    const plat = mkCfg({ id: "plat", is_platform: true, models: [en("gpt-5.5")] })
    const personal = mkCfg({ id: "p1", config_name: "myacct", models: [en("deepseek-chat")] })
    const r = buildAvailableModels([plat, personal])
    expect(r.defaultRef?.source).toBe("personal")
    expect(r.defaultRef?.modelId).toBe("deepseek-chat")
    expect(r.platformRef?.modelId).toBe("gpt-5.5")
  })

  it("只有平台可用时仍回退平台（不误伤最后兜底）", () => {
    const cfg = mkCfg({ id: "plat", is_platform: true, models: [en("gpt-5.5")] })
    const r = buildAvailableModels([cfg])
    expect(r.defaultRef?.modelId).toBe("gpt-5.5")
    expect(r.defaultRef).toEqual(r.platformRef)
  })

  it("默认模型未启用则不入选（defaultRef 与 models 皆空）", () => {
    const cfg = mkCfg({ id: "p1", default_model: "off", models: [{ id: "off", enabled: false }] })
    const r = buildAvailableModels([cfg])
    expect(r.models).toHaveLength(0)
    expect(r.defaultRef).toBeNull()
  })
})

// R302：兜底挑通道时必须看健康档案。
// 实测背景（2026-10-27）：工作站网关上「已停用 / 上游下线 / Key 失效」的通道一旦被记账，
// 配置页会标红，但 pickFirstPersonalModelRef 原先完全不读健康档案，仍会挑中它——
// 用户看到的就是「刚说修好了，一发问还是同一个错」。
describe("pickUsablePersonalRef（兜底挑通道叠加健康档案）", () => {
  it("跳过已挂账的通道，选下一个未挂账的", () => {
    const a = mkCfg({ id: "a", config_name: "坏通道", models: [en("dead-model")] })
    const b = mkCfg({ id: "b", config_name: "好通道", models: [en("live-model")] })
    const ref = pickUsablePersonalRef([a, b], (k) => k === "personal:a:dead-model")
    expect(ref?.modelId).toBe("live-model")
    expect(ref?.configName).toBe("好通道")
  })

  it("配置声明的默认模型优先于数组顺序", () => {
    const plain = mkCfg({ id: "p1", config_name: "普通", models: [en("m1")] })
    const starred = mkCfg({
      id: "p2",
      config_name: "标了默认",
      default_model: "m2",
      models: [en("m2")],
    })
    expect(pickUsablePersonalRef([plain, starred], () => false)?.modelId).toBe("m2")
  })

  it("默认模型被停用时退回该配置首个启用模型（不硬发已停用模型）", () => {
    const cfg = mkCfg({
      id: "p1",
      default_model: "gone",
      models: [{ id: "gone", enabled: false }, en("alive")],
    })
    expect(pickUsablePersonalRef([cfg], () => false)?.modelId).toBe("alive")
  })

  it("全部挂账时仍返回首选，而不是直接判无数可用", () => {
    const cfg = mkCfg({ id: "p1", models: [en("only")] })
    expect(pickUsablePersonalRef([cfg], () => true)?.modelId).toBe("only")
  })

  it("缺 Key / 平台配置 / 无启用模型都不入选", () => {
    const noKey = mkCfg({ id: "nk", has_key: false, models: [en("m")] })
    const plat = mkCfg({ id: "plat", is_platform: true, models: [en("gpt-5.5")] })
    const noEnabled = mkCfg({ id: "ne", models: [{ id: "x", enabled: false }] })
    expect(pickUsablePersonalRef([noKey, plat, noEnabled], () => false)).toBeNull()
  })

  it("用户偏好命中的配置排最前（即使别的配置声明了默认模型）", () => {
    const starred = mkCfg({ id: "p0", default_model: "s0", models: [en("s0")] })
    const liked = mkCfg({ id: "p9", models: [en("liked")] })
    const ref = pickUsablePersonalRef([starred, liked], () => false, "personal:p9:liked")
    expect(ref?.configId).toBe("p9")
  })
})

describe("modelRefKey / modelRefLabel / costTextForModel", () => {
  const personal: ModelRef = { source: "personal", configId: "c1", configName: "myacct", modelId: "deepseek-chat" }
  const platform: ModelRef = { source: "platform", configId: "plat", configName: "platform", modelId: "gpt-5.5" }

  it("modelRefKey 拼三段唯一键", () => {
    expect(modelRefKey(personal)).toBe("personal:c1:deepseek-chat")
    expect(modelRefKey(platform)).toBe("platform:plat:gpt-5.5")
  })

  it("modelRefLabel 平台/个人两种文案", () => {
    const platLabel = modelRefLabel(platform)
    expect(platLabel).toContain("gpt-5.5")
    expect(platLabel).toContain("\u5e73\u53f0\u5185\u7f6e")
    const perLabel = modelRefLabel(personal)
    expect(perLabel).toContain("myacct")
    expect(perLabel).toContain("deepseek-chat")
  })

  it("costTextForModel 个人承担 vs 平台扣费", () => {
    expect(costTextForModel(personal)).toContain("\u8d39\u7528\u7531\u8be5\u8d26\u6237\u627f\u62c5")
    expect(costTextForModel(platform)).toContain("token")
    expect(costTextForModel(null)).toBe(costTextForModel(platform))
  })
})

describe("R177 个人模型超时文案与归一", () => {
  it("PERSONAL_TIMEOUT_MSG 给可执行 remedy，且不再把用户推向本地禁用的平台内置模型", () => {
    expect(PERSONAL_TIMEOUT_MSG).toContain("更快的已配置模型")
    // 上限数字必须与真实出站上限一致：model_gateway.pb.js 的 doChat 传 300（原本 120，
    // 长请求放宽后文案已改 300，本条断言当时漏改、红了一次）。只断言「文案里写到的秒数」
    // 就等于服务端实际值，防以后再各写一套。
    expect(PERSONAL_TIMEOUT_MSG).toContain("300")
    expect(PERSONAL_TIMEOUT_MSG).not.toContain("120")
    expect(PERSONAL_TIMEOUT_MSG).not.toContain("切换平台内置模型")
    expect(PERSONAL_TIMEOUT_MSG).toMatch(/[一-鿿]/)
  })

  it("personalTimeoutError 命中客户端/服务端超时串一律归一", () => {
    expect(personalTimeoutError("个人模型请求超时（可能网络波动或服务重启）")).toBe(PERSONAL_TIMEOUT_MSG)
    expect(personalTimeoutError("请求超时，对方接口未在限定时间内返回，可稍后重试或切换模型")).toBe(PERSONAL_TIMEOUT_MSG)
    expect(personalTimeoutError("Upstream request timed out after 120s")).toBe(PERSONAL_TIMEOUT_MSG)
  })

  it("非超时返回 null，保留原始可读信息", () => {
    expect(personalTimeoutError("内容审核未通过，请调整措辞后重试")).toBeNull()
    expect(personalTimeoutError("")).toBeNull()
    expect(personalTimeoutError()).toBeNull()
  })
})

describe("R178 超时降级重试恢复契约（纯函数，锁死 R177 修复防回退）", () => {
  it("nextDegradedBudget 逐次折半且不低于下限", () => {
    expect(nextDegradedBudget(8192)).toBe(4096)
    expect(nextDegradedBudget(4096)).toBe(TIMEOUT_RETRY_MIN_TOKENS)
    expect(nextDegradedBudget(TIMEOUT_RETRY_MIN_TOKENS)).toBe(TIMEOUT_RETRY_MIN_TOKENS)
    expect(nextDegradedBudget(1024)).toBe(TIMEOUT_RETRY_MIN_TOKENS)
  })

  it("shouldDegradeRetry 仅对超时失败为真", () => {
    expect(shouldDegradeRetry(false, PERSONAL_TIMEOUT_MSG)).toBe(true)
    expect(shouldDegradeRetry(false, "请求超时，对方接口未在限定时间内返回，可稍后重试")).toBe(true)
    expect(shouldDegradeRetry(false, "Upstream request timed out after 120s")).toBe(true)
  })

  it("成功 / 取消 / 非超时失败一律不触发降级（避免无谓重试计费）", () => {
    expect(shouldDegradeRetry(true, "")).toBe(false)
    expect(shouldDegradeRetry(false, "user_cancelled")).toBe(false)
    expect(shouldDegradeRetry(false, "内容审核未通过，请调整措辞后重试")).toBe(false)
  })
})

describe("R203 buildFailoverCandidates（自动回退候选口径，纯函数）", () => {
  const avOf = (configs: GatewayConfig[]): AvailableModels => ({
    configs,
    ...buildAvailableModels(configs),
  })

  it("只保留文本生成模型：向量 / 图像 / 视频 / 语音模型绝不作为回退候选", () => {
    const cfg = mkCfg({
      id: "p1",
      models: [
        en("deepseek-chat"),
        en("bge-m3"),
        en("jimeng-4k"),
        en("sora-v"),
        en("cosyvoice-v1"),
        en("whisper"),
      ],
    })
    const items = buildFailoverCandidates(avOf([cfg]))
    expect(items.map((c) => c.ref.modelId)).toEqual(["deepseek-chat"])
    expect(items[0].key).toBe("personal:p1:deepseek-chat")
    expect(items[0].configId).toBe("p1")
  })

  it("未启用的模型不入选（沿用 buildAvailableModels 单一真源口径）", () => {
    const cfg = mkCfg({
      id: "p1",
      models: [en("deepseek-chat"), { id: "glm-4.5", enabled: false }],
    })
    expect(buildFailoverCandidates(avOf([cfg])).map((c) => c.ref.modelId)).toEqual(["deepseek-chat"])
  })

  it("标记各配置自身的默认模型，平台配置同样按 platform: 前缀命中", () => {
    const plat = mkCfg({
      id: "plat",
      is_platform: true,
      default_model: "gpt-5.5",
      models: [en("gpt-5.5"), en("gpt-4")],
    })
    const p1 = mkCfg({
      id: "p1",
      config_name: "myacct",
      default_model: "glm-4.5",
      models: [en("glm-4.5"), en("deepseek-chat")],
    })
    const items = buildFailoverCandidates(avOf([plat, p1]))
    const hit = (key: string) => items.find((c) => c.key === key)?.isConfigDefault
    expect(hit("personal:p1:glm-4.5")).toBe(true)
    expect(hit("personal:p1:deepseek-chat")).toBe(false)
    expect(hit("platform:plat:gpt-5.5")).toBe(true)
    expect(hit("platform:plat:gpt-4")).toBe(false)
  })

  it("都没设默认模型时全为 false（不抛错、不影响候选可用性）", () => {
    const cfg = mkCfg({ id: "p1", default_model: "", models: [en("deepseek-chat")] })
    const items = buildFailoverCandidates(avOf([cfg]))
    expect(items).toHaveLength(1)
    expect(items[0].isConfigDefault).toBe(false)
  })

  it("空清单返回空数组（无备用通道时上层原样透出首调错误）", () => {
    expect(buildFailoverCandidates(avOf([]))).toEqual([])
  })
})

// R216 缺陷修复配套测试：模型回显一致性校验。
// 回归价值：原实现直接把网关回显的 model 透传给上层，从不与所选模型比对，
// 上游一旦改道（别名 / 降级 / 网关重写）用户完全无感——这正是「选 A 调 B」能长期潜伏的原因。
describe("R216 modelMismatchNotice（实际模型与所选模型不一致须可见）", () => {
  it("完全一致 → 不提示（正常路径零打扰）", () => {
    expect(modelMismatchNotice("sensenova-6.8-flash-lite", "sensenova-6.8-flash-lite")).toBeNull()
  })

  it("不一致 → 给出同时含「实际」与「所选」的告警文案", () => {
    const msg = modelMismatchNotice("sensenova-6.8-flash-lite", "Ling-3.1-flash")
    expect(msg).not.toBeNull()
    expect(msg).toContain("Ling-3.1-flash")
    expect(msg).toContain("sensenova-6.8-flash-lite")
  })

  it("上游未回显模型 → 不提示（缺信息不误报，避免制造噪音）", () => {
    expect(modelMismatchNotice("m-a", undefined)).toBeNull()
    expect(modelMismatchNotice("m-a", null)).toBeNull()
    expect(modelMismatchNotice("m-a", "")).toBeNull()
  })

  it("未传所选模型（兜底场景）→ 不提示", () => {
    expect(modelMismatchNotice("", "Ling-3.1-flash")).toBeNull()
  })

  it("两端空白差异视为一致（上游偶发带空格不应误报）", () => {
    expect(modelMismatchNotice("  m-a  ", "m-a")).toBeNull()
  })

  it("仅大小写不同的模型 ID 视为不一致（模型 ID 大小写敏感，必须提示）", () => {
    expect(modelMismatchNotice("Model-A", "model-a")).not.toBeNull()
  })
})
