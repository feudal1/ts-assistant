#!/usr/bin/env node
/** Poll .tunnel-url every 30s and sync Gist when it changes. */
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sync = join(root, "scripts", "sync-feudal-gist.mjs");
function run() {
  const child = spawn(process.execPath, [sync], { cwd: root, stdio: "inherit", env: process.env });
  child.on("exit", () => {});
}
run();
setInterval(run, 30_000);
console.log("[watch-tunnel-gist] polling .tunnel-url every 30s");
