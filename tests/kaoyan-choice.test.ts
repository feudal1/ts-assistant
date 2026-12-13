import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveChoiceKey } from "../src/kaoyanChoice";

// 草稿纸 A/B/C/D 按钮的本地判卷：从参考答案里抠正确选项字母，不调 AI。
// 判不出时必须返回 null，前端只显示选了哪个，不误判对错。

const choices = [
  { key: "A", text: "1" },
  { key: "B", text: "2" },
  { key: "C", text: "3" },
  { key: "D", text: "4" },
];

test("裸字母 / 带括号 / 带标点", () => {
  assert.equal(resolveChoiceKey("A", choices), "A");
  assert.equal(resolveChoiceKey("（B）", choices), "B");
  assert.equal(resolveChoiceKey("(C)", choices), "C");
  assert.equal(resolveChoiceKey("D。", choices), "D");
});

test("前缀写法：答案：C / 选 D / 应选 B", () => {
  assert.equal(resolveChoiceKey("答案：C", choices), "C");
  assert.equal(resolveChoiceKey("选 D", choices), "D");
  assert.equal(resolveChoiceKey("应选 B", choices), "B");
  assert.equal(resolveChoiceKey("正确答案：（A）", choices), "A");
});

test("字母后跟选项原文：A. xxx", () => {
  assert.equal(resolveChoiceKey("A. \\(x=1\\)", choices), "A");
  assert.equal(resolveChoiceKey("B、2", choices), "B");
});

test("答案直接贴选项原文时按文本反查", () => {
  const opts = [
    { key: "A", text: "\\(e^{x}\\)" },
    { key: "B", text: "\\(\\ln x\\)" },
    { key: "C", text: "\\(x^{2}\\)" },
    { key: "D", text: "\\(\\sin x\\)" },
  ];
  assert.equal(resolveChoiceKey("\\(\\ln x\\)", opts), "B");
});

test("判不出来返回 null：没选项 / 没答案 / 多选 / 纯数值", () => {
  assert.equal(resolveChoiceKey("A", []), null);
  assert.equal(resolveChoiceKey("A", null), null);
  assert.equal(resolveChoiceKey("", choices), null);
  assert.equal(resolveChoiceKey("AB", choices), null);
  assert.equal(resolveChoiceKey("42", choices), null);
});

test("答案字母不在选项里时不硬判", () => {
  assert.equal(resolveChoiceKey("A", [{ key: "B", text: "2" }]), null);
});
