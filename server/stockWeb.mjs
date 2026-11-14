import { spawn } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const STOCK_WEB_URL = "http://localhost:5174";
const STOCK_PORT = 5174;
const READY_TIMEOUT_MS = 60_000;
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** 股票模拟页在兄弟仓库 stock-sim-qqbot/web（独立 Vite 应用，端口 5174）。 */
function stockWebDir() {
  return (
    process.env.STOCK_WEB_DIR ||
    path.resolve(REPO_ROOT, "..", "stock-sim-qqbot", "web")
  );
}

function stockWebLogPath() {
  const dir = path.join(REPO_ROOT, ".local");
  mkdirSync(dir, { recursive: true });
  return path.join(dir, "stock-web.log");
}

/** 5174 不仅要通，还得真是股票页（防别的服务占位）。 */
async function httpReady() {
  try {
    const res = await fetch(STOCK_WEB_URL, {
      signal: AbortSignal.timeout(2000),
      redirect: "manual",
    });
    if (!(res.status > 0 && res.status < 500)) return false;
    const text = await res.text();
    return text.includes("股票模拟") || text.includes("stock");
  } catch {
    return false;
  }
}

function startStockWeb(dir, logPath) {
  const viteBin = path.join(dir, "node_modules", "vite", "bin", "vite.js");
  const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
  appendFileSync(
    logPath,
    `\n===== ${stamp} 启动 vite（${dir}）=====\n`,
    "utf8",
  );
  const outFd = openSync(logPath, "a");
  try {
    const child = spawn(process.execPath, [viteBin], {
      cwd: dir,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", outFd, outFd],
      env: process.env,
    });
    child.on("error", (err) => {
      try {
        appendFileSync(
          logPath,
          `[工作助手] 进程错误：${err instanceof Error ? err.message : String(err)}\n`,
          "utf8",
        );
      } catch {
        /* 日志写失败不影响启动结果 */
      }
    });
    child.unref();
    if (!child.pid) {
      return { ok: false, message: "未能创建 vite 进程。", logPath };
    }
    return { ok: true, pid: child.pid, logPath };
  } catch (err) {
    return {
      ok: false,
      message: `股票页启动失败：${err instanceof Error ? err.message : String(err)}`,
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

async function ensureStockWebOnce() {
  const dir = stockWebDir();
  if (await httpReady()) {
    return { ok: true, started: false, url: STOCK_WEB_URL, message: "股票模拟已在运行。" };
  }
  if (!existsSync(dir)) {
    return {
      ok: false,
      started: false,
      url: STOCK_WEB_URL,
      message: `未找到股票页目录：${dir}（应为 stock-sim-qqbot/web，可用 STOCK_WEB_DIR 指定）。`,
    };
  }
  const viteBin = path.join(dir, "node_modules", "vite", "bin", "vite.js");
  if (!existsSync(viteBin)) {
    return {
      ok: false,
      started: false,
      url: STOCK_WEB_URL,
      message: `未找到 vite，请先在 ${dir} 执行 npm install。`,
    };
  }
  const logPath = stockWebLogPath();
  const spawned = startStockWeb(dir, logPath);
  if (!spawned.ok) {
    return { ok: false, started: false, url: STOCK_WEB_URL, message: spawned.message };
  }
  const up = await waitUntilReady();
  if (!up) {
    return {
      ok: false,
      started: true,
      url: STOCK_WEB_URL,
      message: `股票页已启动，但 ${READY_TIMEOUT_MS / 1000} 秒内 ${STOCK_WEB_URL} 未就绪。日志：${logPath}`,
    };
  }
  return { ok: true, started: true, url: STOCK_WEB_URL, message: "已启动股票模拟。" };
}

export function ensureStockWeb() {
  if (!pending) {
    pending = ensureStockWebOnce().finally(() => {
      pending = null;
    });
  }
  return pending;
}
