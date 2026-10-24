import { applyDimKey, evalDimExpr, sanitizeDimExpr } from "../src/dimExpr.ts";

function eq(actual: number | null, expected: number | null, label: string) {
  const ok = actual === null || expected === null
    ? actual === expected
    : Math.abs(actual - expected) < 1e-9;
  if (!ok) throw new Error(`${label}：期望 ${expected}，得到 ${actual}`);
}

eq(evalDimExpr("60/2"), 30, "除法");
eq(evalDimExpr("60 / 2"), 30, "空格");
eq(evalDimExpr("60÷2"), 30, "除号");
eq(evalDimExpr("100-20"), 80, "减法");
eq(evalDimExpr("3*20"), 60, "乘法");
eq(evalDimExpr("60+2*3"), 66, "先乘后加");
eq(evalDimExpr("(80+20)/2"), 50, "括号");
eq(evalDimExpr("-10"), -10, "负数");
eq(evalDimExpr("60.5/2"), 30.25, "小数");
eq(evalDimExpr("60."), 60, "尾点");
eq(evalDimExpr("60*-2"), -120, "乘负");
eq(evalDimExpr("60/0"), null, "除零");
eq(evalDimExpr("60/"), null, "半截算式");
eq(evalDimExpr("abc"), null, "非法");
eq(evalDimExpr(""), null, "空");
if (sanitizeDimExpr("60/2mm") !== "60/2") throw new Error("过滤应去掉单位字母");

let step = applyDimKey("60", "/", true);
if (step.text !== "60/" || step.fresh) throw new Error("首个除号应接在当前值后");
step = applyDimKey(step.text, "2", step.fresh);
if (step.text !== "60/2") throw new Error("接上除数");
eq(evalDimExpr(step.text), 30, "键盘 60/2");
step = applyDimKey("60.5", ".", false);
if (step.text !== "60.5") throw new Error("同一节不能两个小数点");
step = applyDimKey("60/", ".", false);
if (step.text !== "60/0.") throw new Error("运算符后的小数点");
step = applyDimKey("120", "3", true);
if (step.text !== "3") throw new Error("首个数字应替换预填值");

console.log("dim expr ok");
