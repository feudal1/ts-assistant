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

test("裸 LaTeX 的 \\bigg \\frac 不再被吃成控制字符（2026-11-05 真实翻车样例）", () => {
  // 模型真实形态：JSON 里裸写 \bigg、\frac。\b \f 是合法 JSON 转义，旧 parseLoose
  // 放行后被 JSON.parse 解析成退格/换页控制字符（\bigg|→退格+igg|、\frac→换页+rac）。
  // 修复规则：bfnrt 后紧跟小写字母的按 LaTeX 字面量补成 \\ 放行。
  const raw =
    '{"stem":"设函数 \\(f(x,y)=x^{2}y\\)，则偏导数 \\(\\dfrac{\\partial f}{\\partial x}\\bigg|_{(1,2)}=\\)（　）",' +
    '"choices":["\\\\(2\\\\)","4","1","\\(\\frac{1}{2}\\)"],"answer":"B"}';
  const q = extractJson(raw);
  assert.equal(
    q.stem,
    "设函数 \\(f(x,y)=x^{2}y\\)，则偏导数 \\(\\dfrac{\\partial f}{\\partial x}\\bigg|_{(1,2)}=\\)（　）",
  );
  // 已按 JSON 转义写法的 \\(2\\) 走老路，不受影响
  assert.equal(q.choices[0], "\\(2\\)");
  assert.equal(q.choices[3], "\\(\\frac{1}{2}\\)");
});

test("常见 bfnrt 开头 LaTeX 命令全部字面量放行", () => {
  const raw =
    '{"stem":"\\(\\bar{x}\\neq y\\)，其中 \\(\\rho>0\\)，且 \\(\\theta\\sim N(0,1)\\)、\\(\\nabla f\\cdot\\mathbf{v}\\ne0\\)"}';
  const q = extractJson(raw);
  assert.equal(
    q.stem,
    "\\(\\bar{x}\\neq y\\)，其中 \\(\\rho>0\\)，且 \\(\\theta\\sim N(0,1)\\)、\\(\\nabla f\\cdot\\mathbf{v}\\ne0\\)",
  );
});

test("真换行仍按控制转义放行：\\n 后跟汉字不受影响", () => {
  const raw = '{"stem":"第一行\\n第二行 \\(x\\neq y\\)"}';
  const q = extractJson(raw);
  assert.equal(q.stem, "第一行\n第二行 \\(x\\neq y\\)");
});

test("旧数据救援：退格/换页控制字符还原成 \\b \\f（2026-11-05 坏题落盘形态）", () => {
  // 下面字符串里的 \b \f 是 JS 转义写法，即真实落盘数据里的 U+0008 / U+000C
  const badStem = "设函数 \\(f(x,y)=x^{2}y\\)，则偏导数 \\(\\dfrac{\\partial f}{\\partial x}\bigg|_{(1,2)}=\\)（　）";
  assert.equal(
    repairMathDelims(badStem),
    "设函数 \\(f(x,y)=x^{2}y\\)，则偏导数 \\(\\dfrac{\\partial f}{\\partial x}\\bigg|_{(1,2)}=\\)（　）",
  );
  const badChoice = "\\(\frac{1}{2}\\)";
  assert.equal(repairMathDelims(badChoice), "\\(\\frac{1}{2}\\)");
});

test("救援幂等：还原结果再修一遍不变", () => {
  const once = repairMathDelims("\\(\frac{1}{2}\\)");
  assert.equal(repairMathDelims(once), once);
});

test("正常换行与制表符不是坏数据，原样保留", () => {
  const ok = "第一行\n第二行\t缩进内容";
  assert.equal(repairMathDelims(ok), ok);
});

test("矩阵换行被 JSON 吃成单个 \\ 时还原（2026-11-21 glm-5.3 真实翻车样例）", () => {
  // glm-5.3 出题真实形态：JSON 里 pmatrix 行分隔写成 \\（合法转义→解析成 \），
  // 多行矩阵被 KaTeX 挤成一行（(1 34 5) 形态）。
  const bad =
    "\\(A=\\begin{pmatrix}2 & 0 & 0\\ 0 & 2 & 0\\ 0 & 0 & 4\\end{pmatrix}\\)，\\(B=\\begin{pmatrix}1 & 3 \\ 4 & 5\\end{pmatrix}\\)";
  const fixed =
    "\\(A=\\begin{pmatrix}2 & 0 & 0\\\\ 0 & 2 & 0\\\\ 0 & 0 & 4\\end{pmatrix}\\)，\\(B=\\begin{pmatrix}1 & 3 \\\\ 4 & 5\\end{pmatrix}\\)";
  assert.equal(repairMathDelims(bad), fixed);
});

test("矩阵换行 \\ 被吃成 \\ + 数字 / 负号 / 括号 同样还原", () => {
  assert.equal(
    repairMathDelims("\\(\\begin{pmatrix}1\\3\\4\\5\\end{pmatrix}\\)"),
    "\\(\\begin{pmatrix}1\\\\3\\\\4\\\\5\\end{pmatrix}\\)",
  );
  assert.equal(
    repairMathDelims("\\(\\begin{pmatrix}1\\-1\\end{pmatrix}\\)"),
    "\\(\\begin{pmatrix}1\\\\-1\\end{pmatrix}\\)",
  );
  assert.equal(
    repairMathDelims("\\(\\begin{pmatrix}1&2\\ (3,4)\\end{pmatrix}\\)"),
    "\\(\\begin{pmatrix}1&2\\\\ (3,4)\\end{pmatrix}\\)",
  );
});

test("矩阵环境内合法写法不受影响：\\\\[2pt] 行距、\\ 控制空格、正常命令", () => {
  const ok =
    "\\(\\begin{pmatrix}\\frac{2}{3}&-\\frac{1}{3}\\\\[2pt]-\\frac{1}{3}&\\frac{2}{3}\\end{pmatrix}\\)";
  assert.equal(repairMathDelims(ok), ok);
  // cases 环境里 \\ + \\dfrac 的控制空格是题库真实用法，不能改成换行
  const okCases =
    "\\(f(x)=\\begin{cases}\\dfrac{1}{x},&x>0,\\ \\dfrac{1}{x^2},&x<0\\\\0,&x=0\\end{cases}\\)";
  assert.equal(repairMathDelims(okCases), okCases);
});

test("矩阵环境外的 \\ 空格不受影响", () => {
  const ok = "\\(a\\ b+c\\)，其中 \\(a\\) 与 \\(b\\)。 ";
  assert.equal(repairMathDelims(ok), ok);
});

test("矩阵修复幂等：修过的结果再修不变", () => {
  const once = repairMathDelims(
    "\\(\\begin{pmatrix}2 & 0 & 0\\ 0 & 2 & 0\\end{pmatrix}\\)",
  );
  assert.equal(repairMathDelims(once), once);
});

test("集成：JSON 里 \\ 写法的矩阵，parse + 修复后还原成 \\\\", () => {
  const raw =
    '{"stem":"设矩阵 \\\\(A=\\\\begin{pmatrix}2&1\\\\\\\\1&2\\\\end{pmatrix}\\\\) 与 \\\\(B=\\\\begin{pmatrix}1 & 3 \\\\ 4 & 5\\\\end{pmatrix}\\\\)"}';
  const q = extractJson(raw);
  // 写法正确的 \\\\ → \\ 不受影响；写法坏的 \\ → \ 被还原回 \\
  assert.equal(
    repairMathDelims(q.stem),
    "设矩阵 \\(A=\\begin{pmatrix}2&1\\\\1&2\\end{pmatrix}\\) 与 \\(B=\\begin{pmatrix}1 & 3 \\\\ 4 & 5\\end{pmatrix}\\)",
  );
});
