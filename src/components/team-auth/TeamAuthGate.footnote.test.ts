import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const src = readFileSync(fileURLToPath(new URL("./TeamAuthGate.tsx", import.meta.url)), "utf-8")

describe("登录脚注口径", () => {
  it("分两短句说明由管理员在团队管理里重设，不承诺自助重置", () => {
    expect(src).toContain("忘记密码？请联系工作站管理员。")
    expect(src).toContain("由管理员在团队管理里重设，当前没有自助重置。")
    expect(src).not.toContain("删除账号后重新创建即可重置")
    expect(src).not.toContain("即可重置")
  })
})
