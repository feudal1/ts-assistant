#!/usr/bin/env node
// postinstall 补丁：dsh 0.2.1-rc.2 的 win32 目录弹窗 worker 会发一条父进程不认识的消息，
// dsh-host-directory-picker-native 的 assertNever 直接抛未捕获异常把整个 dsh web 进程炸掉
// （现象：网页点「添加工作区」→ dsh 秒死 → 浏览器报 directoryPicker/pick Failed to fetch）。
// 这里把未知消息改成记日志后忽略。dsh 升级后若上游布局变化，脚本自动 no-op。
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(
  root,
  "node_modules",
  "@deepseek-ai",
  "dsh-host-directory-picker-native",
  "lib",
  "index.js",
);

let text;
try {
  text = readFileSync(target, "utf8");
} catch {
  console.log("[patch-dsh-picker] 包未安装，跳过。");
  process.exit(0);
}

const original = "\t\t\t\tdefault: assertNever(message);";
const patched =
  '\t\t\t\tdefault: console.error("[dsh-picker-patch] ignoring unknown win32 dialog worker message:", JSON.stringify(message)); return;';

if (text.includes("[dsh-picker-patch]") || text.includes("[dsh-diag]")) {
  console.log("[patch-dsh-picker] 已打过补丁，跳过。");
  process.exit(0);
}
const at = text.indexOf(original);
if (at === -1) {
  console.log("[patch-dsh-picker] 未找到目标代码（dsh 版本可能已变），跳过。");
  process.exit(0);
}
text = text.slice(0, at) + patched + text.slice(at + original.length);
writeFileSync(target, text, "utf8");
console.log("[patch-dsh-picker] 已打补丁：未知 worker 消息改为忽略。");
