#!/usr/bin/env node
/**
 * Cloudflare quick tunnel for local Vite (default 5173).
 * Usage:
 *   node scripts/dev-tunnel.mjs [port]
 *   TUNNEL_PORT=5173 npm run tunnel
 *
 * Prints a trycloudflare URL and writes it to my_typescript/.tunnel-url.
 * Exits with the child when the parent dies or Ctrl+C is pressed.
 */
import { existsSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const urlFile = join(root, ".tunnel-url");
const URL_RE = /https:\/\/[A-Za-z0-9-]+\.trycloudflare\.com/;

function parsePort() {
  const fromEnv = process.env.TUNNEL_PORT;
  const fromArg = process.argv[2];
  const raw = fromArg || fromEnv || "5173";
  const n = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(n) || n < 1 || n > 65535) {
    console.error(`[dev-tunnel] 无效端口: ${raw}（可用环境变量 TUNNEL_PORT 或参数覆写）`);
    process.exit(1);
  }
  return n;
}

function pathHasCloudflared() {
  const isWin = process.platform === "win32";
  const probe = isWin
    ? spawnSync("where", ["cloudflared"], { encoding: "utf8", windowsHide: true })
    : spawnSync("command", ["-v", "cloudflared"], { encoding: "utf8", shell: true });
  if (probe.status === 0) {
    const first = String(probe.stdout || "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean);
    if (first && existsSync(first)) return first;
  }
  return null;
}

function findCloudflared() {
  const isWin = process.platform === "win32";
  const exeName = isWin ? "cloudflared.exe" : "cloudflared";
  const candidates = [];

  const fromPath = pathHasCloudflared();
  if (fromPath) return fromPath;

  candidates.push(join(root, exeName));
  candidates.push(join(root, "cloudflared.exe"));
  candidates.push(join(root, "cloudflared"));
  candidates.push(join(root, "..", exeName));

  if (isWin) {
    const localApp = process.env.LOCALAPPDATA || "";
    const programFiles = process.env.ProgramFiles || "C:\\Program Files";
    const programFilesX86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    if (localApp) {
      candidates.push(join(localApp, "cloudflared", "cloudflared.exe"));
      candidates.push(join(localApp, "Programs", "cloudflared", "cloudflared.exe"));
    }
    candidates.push(join(programFiles, "cloudflared", "cloudflared.exe"));
    candidates.push(join(programFilesX86, "cloudflared", "cloudflared.exe"));
    candidates.push("C:\\cloudflared\\cloudflared.exe");
  } else {
    candidates.push("/usr/local/bin/cloudflared");
    candidates.push("/usr/bin/cloudflared");
    candidates.push("/opt/homebrew/bin/cloudflared");
    candidates.push(join(process.env.HOME || "", ".local", "bin", "cloudflared"));
  }

  for (const p of candidates) {
    if (p && existsSync(p)) return p;
  }
  return null;
}

function printInstallHint() {
  console.error("");
  console.error("[dev-tunnel] 未找到 cloudflared，无法启动内网穿透。");
  console.error("  安装方式（任选其一）：");
  console.error("  - Windows: 将 cloudflared.exe 放到 my_typescript/ 目录（仓库已常备一份），");
  console.error("    或从 https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/ 下载并加入 PATH");
  console.error("  - Linux:   https://pkg.cloudflare.com/ 安装 cloudflared");
  console.error("  - macOS:   brew install cloudflared");
  console.error("  本脚本不会静默下载大文件。");
  console.error("");
}

function announceUrl(url) {
  const line =
    `\n========== 公网穿透地址 ==========\n` +
    `  ${url}\n` +
    `  (已写入 ${urlFile})\n` +
    `==================================\n`;
  console.log(line);
  try {
    writeFileSync(urlFile, `${url}\n`, "utf8");
  } catch (err) {
    console.error(`[dev-tunnel] 写入 .tunnel-url 失败: ${err?.message || err}`);
  }
  // Best-effort: keep GitHub Gist latest.json in sync for feudal.ifree.page
  try {
    const sync = spawnSync(process.execPath, [join(root, "scripts", "sync-feudal-gist.mjs"), url], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env },
      windowsHide: true,
    });
    if (sync.stdout) process.stdout.write(sync.stdout);
    if (sync.stderr) process.stderr.write(sync.stderr);
    if (sync.status !== 0) {
      console.error("[dev-tunnel] Gist 同步失败（穿透仍可用）");
    }
  } catch (err) {
    console.error(`[dev-tunnel] Gist 同步异常: ${err?.message || err}`);
  }
}

const port = parsePort();
const bin = findCloudflared();
if (!bin) {
  printInstallHint();
  process.exit(1);
}

const target = `http://127.0.0.1:${port}`;
console.log(`[dev-tunnel] cloudflared → ${target}`);
console.log(`[dev-tunnel] 二进制: ${bin}`);

const child = spawn(bin, ["tunnel", "--url", target, "--no-autoupdate"], {
  cwd: root,
  stdio: ["ignore", "pipe", "pipe"],
  windowsHide: true,
  env: { ...process.env },
});

let announced = false;
let buf = "";
function onChunk(chunk, stream) {
  stream.write(chunk);
  if (announced) return;
  buf += chunk.toString("utf8");
  // Keep buffer bounded
  if (buf.length > 64_000) buf = buf.slice(-32_000);
  const m = buf.match(URL_RE);
  if (m) {
    announced = true;
    announceUrl(m[0]);
  }
}

child.stdout.on("data", (c) => onChunk(c, process.stdout));
child.stderr.on("data", (c) => onChunk(c, process.stderr));

child.on("error", (err) => {
  if (err.code === "ENOENT") {
    printInstallHint();
    process.exit(1);
  }
  console.error(`[dev-tunnel] 启动失败: ${err.message}`);
  process.exit(1);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[dev-tunnel] 收到 ${signal}，正在退出 cloudflared…`);
  try {
    child.kill("SIGTERM");
  } catch {
    /* ignore */
  }
  const t = setTimeout(() => {
    try {
      child.kill("SIGKILL");
    } catch {
      /* ignore */
    }
    process.exit(0);
  }, 2000);
  t.unref?.();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGHUP", () => shutdown("SIGHUP"));
process.on("disconnect", () => shutdown("disconnect"));

child.on("exit", (code, signal) => {
  if (signal) process.exit(0);
  process.exit(code ?? 1);
});
