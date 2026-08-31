#!/usr/bin/env node
// dev 前置校验：package.json 声明的依赖必须都存在于 node_modules，缺了自动 npm install。
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const declared = Object.keys({
  ...pkg.dependencies,
  ...pkg.devDependencies,
  ...pkg.optionalDependencies,
});

const missing = declared.filter(
  (name) => !existsSync(join(root, "node_modules", name, "package.json")),
);
if (missing.length === 0) process.exit(0);

console.log(`[check-deps] 缺少依赖: ${missing.join(", ")}`);
console.log("[check-deps] 执行 npm install ...");
const result = spawnSync("npm", ["install", "--no-audit", "--no-fund"], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
});
process.exit(result.status ?? 1);
