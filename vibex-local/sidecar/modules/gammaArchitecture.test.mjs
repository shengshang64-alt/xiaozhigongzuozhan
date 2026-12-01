// ---------------------------------------------------------------------------
// Gamma 官方架构图生图：纯函数单测（不发网络请求、不含真实密钥）
// 运行：node --test modules/gammaArchitecture.test.mjs
// ---------------------------------------------------------------------------

import { test } from "node:test"
import assert from "node:assert/strict"
import {
  buildCreatePayload,
  buildGammaArchitecturePrompt,
  canUseGammaForArchitecture,
  DEFAULT_SIZE_PRESET,
  DEFAULT_TYPE,
  gammaKeyStatus,
  looksLikeGammaApiKey,
  mapGammaHttpError,
  normalizeSizePreset,
  normalizeType,
  redactSecrets,
} from "./gammaArchitecture.js"

test("未填描述或超长描述被拒绝", () => {
  assert.equal(canUseGammaForArchitecture("").ok, false)
  assert.equal(canUseGammaForArchitecture("   ").ok, false)
  assert.equal(canUseGammaForArchitecture("医院信息平台总体架构，含业务中台与数据中台").ok, true)
  assert.equal(canUseGammaForArchitecture("x".repeat(5001)).ok, false)
})

test("产品界面、资质、Logo 等禁止走本通道", () => {
  const cases = ["请画系统登录界面", "公司 Logo 放左上角", "把资质证书做成架构图", "营业执照扫描件"]
  for (const prompt of cases) {
    const r = canUseGammaForArchitecture(prompt)
    assert.equal(r.ok, false, prompt)
    assert.match(r.reason, /本地原图/)
  }
})

test("真正的架构图描述可以通过", () => {
  const r = canUseGammaForArchitecture("分级诊疗平台总体架构，展示医院、区域平台、医保与公卫对接")
  assert.equal(r.ok, true)
})

test("画幅与风格非法值回落到架构图默认值", () => {
  assert.equal(normalizeType("photo"), "photo")
  assert.equal(normalizeType("unknown"), DEFAULT_TYPE)
  assert.equal(normalizeType(""), DEFAULT_TYPE)
  assert.equal(normalizeSizePreset("banner"), "banner")
  assert.equal(normalizeSizePreset("wide"), DEFAULT_SIZE_PRESET)
  assert.equal(DEFAULT_TYPE, "illustration")
  assert.equal(DEFAULT_SIZE_PRESET, "slide")
})

test("请求体只含官方字段，prompt 带架构图约束且不超过 5000 字", () => {
  const payload = buildCreatePayload({
    prompt: "智慧医院集成平台分层架构",
    type: "nope",
    sizePreset: "nope",
  })
  assert.equal(payload.type, "illustration")
  assert.equal(payload.sizePreset, "slide")
  assert.equal(Object.keys(payload).sort().join(","), "prompt,sizePreset,type")
  assert.match(payload.prompt, /architecture diagram/i)
  assert.match(payload.prompt, /智慧医院集成平台分层架构/)
  assert.ok(payload.prompt.length <= 5000)
  assert.equal(buildGammaArchitecturePrompt("分层架构").includes("分层架构"), true)
})

test("HTTP 错误映射不泄漏密钥，并覆盖积分不足与限流", () => {
  assert.match(mapGammaHttpError(401, { message: "Invalid API key." }).message, /不展示密钥/)
  assert.match(mapGammaHttpError(402, {}).message, /积分不足/)
  assert.match(mapGammaHttpError(429, {}).message, /限流|并发/)
  assert.match(mapGammaHttpError(400, { message: "bad theme" }).message, /bad theme/)
})

test("脱敏会去掉伪密钥，不会把明文留在文案里", () => {
  const fake = "sk-gamma-EXAMPLEONLY_not_a_real_secret_value"
  const out = redactSecrets(`上游报错：${fake} 无效`, fake)
  assert.equal(out.includes(fake), false)
  assert.match(out, /\[redacted\]/)
  assert.equal(looksLikeGammaApiKey(fake), true)
  assert.equal(looksLikeGammaApiKey(""), false)
  assert.equal(looksLikeGammaApiKey("not-a-key"), false)
})

test("密钥状态只描述是否已配置，不回传密钥值", () => {
  const empty = gammaKeyStatus("")
  assert.equal(empty.configured, false)
  assert.match(empty.hint, /未配置/)
  const st = gammaKeyStatus("sk-gamma-EXAMPLEONLY_not_a_real_secret_value")
  assert.equal(st.configured, true)
  assert.equal(st.formatOk, true)
  assert.equal(st.hint.includes("sk-gamma-EXAMPLEONLY"), false)
  assert.equal(JSON.stringify(st).includes("EXAMPLEONLY"), false)
})
