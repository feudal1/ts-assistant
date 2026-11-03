import assert from "node:assert/strict";
import { test } from "node:test";
import { repairMathDelims } from "../server/mathRepair.mjs";
import { extractJson } from "../server/kaoyanQuiz.mjs";

// 修模型吐坏的 \( \) 定界符：段内嵌套定界符丢弃 + 缺括号吸收 + 孤儿闭合丢弃。
// 首个用例是 2026-11-03 真实落盘的坏题干（\(X\sim N(2,4\()\))）。

test("真实翻车样例：嵌套 \\( 丢弃、差一个 ) 从段后吸收", () => {
  const bad = "设随机变量 \\(X\\sim N(2,4\\()\\))，则 \\(P(X<4)=\\)（　）。（已知 \\(\\Phi(1)=0.8413\\)）";
  const fixed = "设随机变量 \\(X\\sim N(2,4)\\)，则 \\(P(X<4)=\\)（　）。（已知 \\(\\Phi(1)=0.8413\\)）";
  assert.equal(repairMathDelims(bad), fixed);
});

test("正确的定界文本原样保留", () => {
  const ok = "设 \\(f(x)=x^2\\)，则 \\(\\int_0^1 f\\,dx=\\frac13\\)。";
  assert.equal(repairMathDelims(ok), ok);
});

test("pmatrix 换行 \\\\ 不作定界符起点，矩阵题原样保留", () => {
  const ok = "设 \\(A=\\begin{pmatrix} 1 & 2 \\\\ (3 & 4) \\end{pmatrix}\\)，求 \\(r(A)\\)。";
  assert.equal(repairMathDelims(ok), ok);
});

test("段内嵌套 \\( \\) 丢弃后括号自配平", () => {
  // 模型把 N(2,4) 的 ) 和公式收尾都写成定界符样式
  assert.equal(repairMathDelims("\\(X\\sim N(2,4\\()\\))"), "\\(X\\sim N(2,4)\\)");
});

test("缺闭合的 \\( 按普通文本放行，不吞后面内容", () => {
  const bad = "面积 \\(S=\\pi r^2，半径为 r";
  assert.equal(repairMathDelims(bad), bad);
});

test("真实翻车样例：缺闭合段内 \\$ 当收尾 \\) 就地闭合", () => {
  // 2026-11-03 真实落盘：模型把收尾 \\) 写成 \\$，KaTeX 整段不渲染
  const bad = "计算反常积分 \\(\\displaystyle\\int_1^{e}\\frac{\\ln x}{x}\\,\\mathrm{d}x=\\$（　）";
  const fixed = "计算反常积分 \\(\\displaystyle\\int_1^{e}\\frac{\\ln x}{x}\\,\\mathrm{d}x=\\)（　）";
  assert.equal(repairMathDelims(bad), fixed);
});

test("缺闭合段内裸 $ 同样当收尾闭合", () => {
  assert.equal(repairMathDelims("算 \\(\\int_0^1 x\\,dx=$（　）"), "算 \\(\\int_0^1 x\\,dx=\\)（　）");
});

test("copyText 多段合并文本：$ 闭合后后面的选项段正常解析", () => {
  // 题干坏的 \\$ 不能借后面选项的 \\) 提前闭合，把选项吞进公式
  const bad =
    "计算反常积分 \\(\\displaystyle\\int_1^{e}\\frac{\\ln x}{x}\\,\\mathrm{d}x=\\$（　）\nA. \\(\\dfrac{1}{2}\\)\nB. \\(1\\)";
  const fixed =
    "计算反常积分 \\(\\displaystyle\\int_1^{e}\\frac{\\ln x}{x}\\,\\mathrm{d}x=\\)（　）\nA. \\(\\dfrac{1}{2}\\)\nB. \\(1\\)";
  assert.equal(repairMathDelims(bad), fixed);
});

test("缺闭合段内没有 $ 时维持放行不变", () => {
  const bad = "面积 \\(S=\\pi r^2，半径为 r";
  assert.equal(repairMathDelims(bad), bad);
});

test("孤儿 \\)（没有开段）丢弃", () => {
  assert.equal(repairMathDelims("半径 r\\)，求周长"), "半径 r，求周长");
});

test("$ 定界不处理，原样保留", () => {
  const ok = "设 $x>0$，则 $y$。";
  assert.equal(repairMathDelims(ok), ok);
});

test("幂等：修复结果再修一遍不变", () => {
  const bad = "设随机变量 \\(X\\sim N(2,4\\()\\))，则 \\(P(X<4)=\\)";
  const once = repairMathDelims(bad);
  assert.equal(repairMathDelims(once), once);
  const dollarBad = "计算反常积分 \\(\\displaystyle\\int_1^{e}\\frac{\\ln x}{x}\\,\\mathrm{d}x=\\$（　）\nA. \\(\\dfrac{1}{2}\\)";
  const dollarOnce = repairMathDelims(dollarBad);
  assert.equal(repairMathDelims(dollarOnce), dollarOnce);
});

test("空与非字符串输入返回空串", () => {
  assert.equal(repairMathDelims(""), "");
  assert.equal(repairMathDelims(null), "");
  assert.equal(repairMathDelims(undefined), "");
});

test("集成：非法转义 JSON 里带坏定界符的题干，parse + 修复后干净", () => {
  // 模型真实形态：LaTeX 没按 JSON 转义（\( \sim 属非法转义），落库前要修
  const raw =
    '{"stem":"设随机变量 \\(X\\sim N(2,4\\()\\))，则 \\(P(X<4)=\\)（　）。", "answer":"B"}';
  const q = extractJson(raw);
  assert.equal(
    repairMathDelims(q.stem),
    "设随机变量 \\(X\\sim N(2,4)\\)，则 \\(P(X<4)=\\)（　）。",
  );
});
