// 交付纪律附加检查（反 AI 腔 / 占位清单），接到既有 QA 之后。
// 运行：node --test modules/pptQaChecks.test.mjs modules/pptQaChecks.delivery.test.mjs
// 夹具全部用假数据，不含真实机构/人员/金额。

import { test } from "node:test"
import assert from "node:assert/strict"
import {
  checkAgenda,
  checkContentIntegrity,
  checkDeliveryDiscipline,
  BANNED_AI_PHRASES,
  PLACEHOLDER_RE,
} from "./pptQaChecks.js"

test("交付纪律：干净正文不误报", () => {
  const parsed = {
    slides: [
      { texts: ["封面：分级诊疗平台建设规划"] },
      { texts: ["目录"] },
      { texts: ["平台分三期建设", "先打通转诊路径，再扩展到检验互认"] },
    ],
  }
  const { issues, placeholderInventory } = checkDeliveryDiscipline(parsed)
  assert.deepEqual(issues, [])
  assert.deepEqual(placeholderInventory, [])
})

test("交付纪律：命中禁用词 → error，且定位到该页", () => {
  const parsed = {
    slides: [
      { texts: ["封面"] },
      { texts: ["目录"] },
      { texts: ["本方案将赋能一线业务，形成闭环思维"] },
    ],
  }
  const issues = checkDeliveryDiscipline(parsed).issues
  const banned = issues.filter((i) => i.code === "qa_banned_phrase")
  assert.ok(banned.some((i) => i.message.includes("赋能") && i.page === 3 && i.severity === "error"))
  assert.ok(banned.some((i) => i.message.includes("闭环思维") && i.page === 3))
})

test("交付纪律：【待补】/待补充/TODO/XX 残留 → error，并列入占位清单", () => {
  const parsed = {
    slides: [
      { texts: ["封面"] },
      { texts: ["接口数量【待补：联调清单】，另有 TODO 与 XX 项", "待补充开通范围"] },
    ],
  }
  const { issues, placeholderInventory } = checkDeliveryDiscipline(parsed)
  const leftovers = issues.filter((i) => i.code === "qa_placeholder_leftover")
  assert.ok(leftovers.length >= 3)
  assert.ok(leftovers.every((i) => i.severity === "error" && i.page === 2))
  const texts = placeholderInventory.map((x) => x.text)
  assert.ok(texts.some((t) => t.includes("待补")))
  assert.ok(texts.includes("TODO"))
  assert.ok(texts.includes("XX"))
  assert.ok(texts.includes("待补充"))
  assert.ok(placeholderInventory.every((x) => x.page === 2))
})

test("交付纪律：同一占位在一页出现多次只报一次", () => {
  const parsed = { slides: [{ texts: ["待补充开通范围", "请看待补充开通范围"] }] }
  const { issues, placeholderInventory } = checkDeliveryDiscipline(parsed)
  assert.equal(issues.filter((i) => i.code === "qa_placeholder_leftover").length, 1)
  assert.equal(placeholderInventory.length, 1)
})

test("交付纪律：空输入不抛错", () => {
  assert.deepEqual(checkDeliveryDiscipline({}).issues, [])
  assert.deepEqual(checkDeliveryDiscipline({ slides: [] }).issues, [])
  assert.deepEqual(checkDeliveryDiscipline({ slides: [{ texts: [] }] }).issues, [])
})

test("交付纪律：不替代既有内容完整性检查（附加而非替换）", () => {
  // 既有检查对缺标题仍应独立报错；本项只扫文本纪律
  const parsed = {
    slides: [{ texts: ["封面"] }, { texts: ["目录"] }, { texts: ["只有无关正文"] }],
    pageCount: 3,
  }
  const deck = { slides: [{ title: "能力总览", bullets: ["要点一"] }] }
  const contentIssues = checkContentIntegrity(parsed, deck)
  const delivery = checkDeliveryDiscipline(parsed)
  assert.ok(contentIssues.some((i) => i.code === "qa_missing_title"))
  assert.equal(delivery.issues.length, 0)
  // 目录对账函数仍可调用，证明本模块原导出未被挤掉
  assert.ok(typeof checkAgenda === "function")
})

test("交付纪律：词表与正则口径可被测试引用（与 ppt_audit 对齐）", () => {
  assert.ok(BANNED_AI_PHRASES.includes("赋能"))
  assert.ok(BANNED_AI_PHRASES.includes("一站式"))
  assert.ok(PLACEHOLDER_RE.test("【待补：字段】"))
})
