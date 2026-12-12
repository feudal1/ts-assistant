import { spawn } from "node:child_process";
import { request as httpRequest } from "node:http";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const CURSOR_DASHBOARD_URL = "http://127.0.0.1:8818";
const READY_TIMEOUT_MS = 30_000;
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function dashboardDir() {
  return (
    process.env.CURSOR_DASHBOARD_DIR ||
    path.resolve(REPO_ROOT, "..", "cursor-dashboard")
  );
}

function dashboardLogPath() {
  const dir = path.join(REPO_ROOT, ".local");
  mkdirSync(dir, { recursive: true });
  return path.join(dir, "cursor-dashboard.log");
}

async function httpReady() {
  try {
    const res = await fetch(`${CURSOR_DASHBOARD_URL}/api/health`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return false;
    const data = await res.json();
    return data?.ok === true && typeof data?.projectsDir === "string";
  } catch {
    return false;
  }
}

function startDashboard(dir, logPath) {
  const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
  appendFileSync(
    logPath,
    `\n===== ${stamp} 启动 server.mjs（${dir}）=====\n`,
    "utf8",
  );
  const outFd = openSync(logPath, "a");
  try {
    const child = spawn(process.execPath, ["server.mjs"], {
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
        /* ignore */
      }
    });
    child.unref();
    if (!child.pid) {
      return { ok: false, message: "未能创建 cursor-dashboard 进程。", logPath };
    }
    return { ok: true, pid: child.pid, logPath };
  } catch (err) {
    return {
      ok: false,
      message: `Cursor 会话总览启动失败：${err instanceof Error ? err.message : String(err)}`,
      logPath,
    };
  } finally {
    try {
      closeSync(outFd);
    } catch {
      /* ignore */
    }
  }
}

async function waitUntilReady() {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await httpReady()) return true;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return false;
}

let pending = null;

async function ensureCursorDashboardOnce() {
  const dir = dashboardDir();
  if (await httpReady()) {
    return { ok: true, started: false, url: CURSOR_DASHBOARD_URL, message: "Cursor 会话总览已在运行。" };
  }
  const entry = path.join(dir, "server.mjs");
  if (!existsSync(entry)) {
    return {
      ok: false,
      started: false,
      url: CURSOR_DASHBOARD_URL,
      message: `未找到 Cursor 会话总览：${entry}（应为 cursor-dashboard/server.mjs，可用 CURSOR_DASHBOARD_DIR 指定）。`,
    };
  }
  const logPath = dashboardLogPath();
  const spawned = startDashboard(dir, logPath);
  if (!spawned.ok) {
    return { ok: false, started: false, url: CURSOR_DASHBOARD_URL, message: spawned.message };
  }
  const up = await waitUntilReady();
  if (!up) {
    return {
      ok: false,
      started: true,
      url: CURSOR_DASHBOARD_URL,
      message: `Cursor 会话总览已启动，但 ${READY_TIMEOUT_MS / 1000} 秒内 ${CURSOR_DASHBOARD_URL} 未就绪。日志：${logPath}`,
    };
  }
  return { ok: true, started: true, url: CURSOR_DASHBOARD_URL, message: "已启动 Cursor 会话总览。" };
}

export function ensureCursorDashboard() {
  if (!pending) {
    pending = ensureCursorDashboardOnce().finally(() => {
      pending = null;
    });
  }
  return pending;
}

export function proxyCursorDashboard(req, res) {
  const original = new URL(req.url || "/", "http://127.0.0.1");
  let upstreamPath = original.pathname.slice("/cursor-dashboard-proxy".length) || "/";
  if (!upstreamPath.startsWith("/")) upstreamPath = `/${upstreamPath}`;
  const headers = { ...req.headers, host: "127.0.0.1:8818" };
  delete headers.connection;
  delete headers["proxy-connection"];
  delete headers.upgrade;
  const proxyReq = httpRequest(
    {
      hostname: "127.0.0.1",
      port: 8818,
      path: `${upstreamPath}${original.search}`,
      method: req.method,
      headers,
      timeout: 35_000,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on("timeout", () => proxyReq.destroy(new Error("cursor-dashboard 响应超时")));
  proxyReq.on("error", (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`cursor-dashboard 代理失败：${err instanceof Error ? err.message : String(err)}`);
    } else {
      res.destroy(err);
    }
  });
  req.pipe(proxyReq);
}