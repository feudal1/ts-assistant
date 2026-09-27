#!/usr/bin/env node
// 快速释放端口：先用 net 试探，空闲直接退出（常见路径 ~10ms），
// 只有真的被占用才升级到 kill-port，避免 npx 启动开销进启动关键路径。
import { createServer } from "node:net";
import { spawnSync } from "node:child_process";

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error(`[free-port] 用法: node scripts/free-port.mjs <port>（收到: ${process.argv[2]}）`);
  process.exit(1);
}

const t0 = Date.now();
const inUse = await new Promise((resolve) => {
  const probe = createServer();
  probe.once("error", () => resolve(true));
  probe.once("listening", () => probe.close(() => resolve(false)));
  probe.listen(port, "0.0.0.0");
});

if (!inUse) {
  console.log(`[free-port] ${port} 空闲，跳过（${Date.now() - t0}ms）`);
  process.exit(0);
}

console.log(`[free-port] ${port} 被占用，执行 kill-port ...`);
const result = spawnSync("npx", ["kill-port", String(port)], {
  stdio: "inherit",
  shell: process.platform === "win32",
});
process.exit(result.status ?? 1);
