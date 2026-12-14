import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DSH_WEB_URL = "http://127.0.0.1:3080";
const DSH_PORT = 3080;
/** 反代后的 dsh 真身端口（见 dshWebGateway.mjs），重启时一起清掉。 */
const DSH_UPSTREAM_PORT = 3081;
const READY_TIMEOUT_MS = 90_000;
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** dsh 是本仓库依赖；旧机器上残留的全局安装只作兜底。 */
function dshBinPath() {
  const local = path.join(REPO_ROOT, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
  if (existsSync(local)) return local;
  const appData = process.env.APPDATA || "";
  return path.join(appData, "npm", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
}

function workspaceDir() {
  const dir = path.join(os.homedir(), "Documents", "Default Project", "deepseek-harness");
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** dsh 启动日志里的地址带本实例专属 token，换了实例旧 token 立即 401。 */
function readAdvertisedUrl(cwd) {
  const logPath = path.join(cwd, "dsh-web.log");
  if (!existsSync(logPath)) return DSH_WEB_URL;
  try {
    const text = readFileSync(logPath, "utf8");
    const matches = [...text.matchAll(/dsh web: (https?:\/\/\S+)/g)];
    return matches.at(-1)?.[1] || DSH_WEB_URL;
  } catch {
    return DSH_WEB_URL;
  }
}

async function advertisedUrl(cwd) {
  const deadline = Date.now() + 8_000;
  let url = readAdvertisedUrl(cwd);
  while (!url.includes("token=") && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    url = readAdvertisedUrl(cwd);
  }
  return url;
}

async function httpReady() {
  try {
    const res = await fetch(DSH_WEB_URL, {
      signal: AbortSignal.timeout(1500),
      redirect: "manual",
    });
    return res.status > 0 && res.status < 500;
  } catch {
    return false;
  }
}

/** 有效 token 返回 303，死 token / 不带 token 返回 401。 */
async function tokenAccepted(url) {
  try {
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(2000) });
    return res.status !== 401;
  } catch {
    return false;
  }
}

function listenerPids(port) {
  const out = spawnSync("netstat", ["-ano"], { encoding: "utf8", windowsHide: true }).stdout || "";
  const pids = new Set();
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)/);
    if (m && Number(m[1]) === port) pids.add(Number(m[2]));
  }
  return pids;
}

function killDshWeb() {
  for (const port of [DSH_PORT, DSH_UPSTREAM_PORT]) {
    for (const pid of listenerPids(port)) {
      spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
    }
  }
}

function startDsh(cwd) {
  const logPath = path.join(cwd, "dsh-web.log");
  const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
  appendFileSync(logPath, `\n===== ${stamp} 启动 dsh-web-gateway（局域网免 token 入口 ${DSH_PORT}，dsh 真身 ${DSH_UPSTREAM_PORT}） =====\n`, "utf8");
  const outFd = openSync(logPath, "a");
  try {
    // 由网关统一拉起 dsh 并做 0.0.0.0:3080 → 127.0.0.1:3081 的免 token 反代，
    // 这样局域网/手机开 http://<本机IP>:3080/ 也能直接进（开机脚本走同一条路）。
    const gateway = path.join(REPO_ROOT, "server", "dshWebGateway.mjs");
    const child = spawn(
      process.execPath,
      [gateway],
      {
        cwd,
        detached: true,
        windowsHide: true,
        stdio: ["ignore", outFd, outFd],
        env: process.env,
      });
    child.on("error", (err) => {
      try {
        appendFileSync(logPath, `[工作助手] 进程错误：${err instanceof Error ? err.message : String(err)}\n`, "utf8");
      } catch {
        /* 日志写失败不影响启动结果 */
      }
    });
    child.unref();
    if (!child.pid) {
      return { ok: false, message: "未能创建 dsh 进程。", logPath };
    }
    return { ok: true, pid: child.pid, logPath };
  } catch (err) {
    return {
      ok: false,
      message: `dsh 启动失败：${err instanceof Error ? err.message : String(err)}`,
      logPath,
    };
  } finally {
    try {
      closeSync(outFd);
    } catch {
      /* 父进程关掉自己的 fd，子进程已继承 */
    }
  }
}

async function waitUntilReady() {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await httpReady()) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

/** 同一时刻只拉起一次，重复点击共用同一次等待。 */
let pending = null;

async function ensureDshWebOnce() {
  const cwd = workspaceDir();
  if (await httpReady()) {
    const url = await advertisedUrl(cwd);
    if (url.includes("token=") && (await tokenAccepted(url))) {
      return { ok: true, started: false, url, message: "DeepSeek Harness 已在运行。" };
    }
    // 3080 被别的 dsh 实例占着（如手动 dsh web），日志里的 token 已作废 → 重启换新。
    killDshWeb();
  }
  const bin = dshBinPath();
  if (!existsSync(bin)) {
    return {
      ok: false,
      started: false,
      url: DSH_WEB_URL,
      message: "未找到 dsh（仓库 node_modules 与全局都没有）。请在仓库目录执行 npm install 后重试。",
    };
  }
  const spawned = startDsh(cwd);
  if (!spawned.ok) {
    return { ok: false, started: false, url: DSH_WEB_URL, message: spawned.message };
  }
  const up = await waitUntilReady();
  const url = await advertisedUrl(cwd);
  if (!up) {
    return {
      ok: false,
      started: true,
      url,
      message: `dsh 已启动，但 ${READY_TIMEOUT_MS / 1000} 秒内 ${DSH_WEB_URL} 未就绪。日志：${spawned.logPath}`,
    };
  }
  return { ok: true, started: true, url, message: "已启动 DeepSeek Harness。" };
}

export function ensureDshWeb() {
  if (!pending) {
    pending = ensureDshWebOnce().finally(() => {
      pending = null;
    });
  }
  return pending;
}
