// 旧稿换装 sidecar 辅助：假数据，不含真实机构/人物/金额
import { test } from "node:test"
import assert from "node:assert/strict"
import { decodeBase64Pptx } from "./pptRestyle.js"

test("decodeBase64Pptx：拒绝非 zip 与空数据", () => {
  assert.equal(decodeBase64Pptx("").ok, false)
  assert.equal(decodeBase64Pptx(Buffer.from("not-a-pptx").toString("base64")).ok, false)
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, ...Buffer.alloc(1200)])
  assert.equal(decodeBase64Pptx(zip.toString("base64")).ok, true)
})
