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

export const DEVIN_DASHBOARD_URL = "http://127.0.0.1:8817";
const READY_TIMEOUT_MS = 30_000;
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Devin 会话总览在兄弟仓库 devin-dashboard（零依赖 server.mjs，端口 8817）。 */
function dashboardDir() {
  return (
    process.env.DEVIN_DASHBOARD_DIR ||
    path.resolve(REPO_ROOT, "..", "devin-dashboard")
  );
}

function dashboardLogPath() {
  const dir = path.join(REPO_ROOT, ".local");
  mkdirSync(dir, { recursive: true });
  return path.join(dir, "devin-dashboard.log");
}

/** 8817 不仅要通，还得真是 devin-dashboard（防别的服务占位）。 */
async function httpReady() {
  try {
    const res = await fetch(`${DEVIN_DASHBOARD_URL}/api/health`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return false;
    const data = await res.json();
    return data?.ok === true && typeof data?.dbPath === "string" && "cloud" in data;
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
        /* 日志写失败不影响启动结果 */
      }
    });
    child.unref();
    if (!child.pid) {
      return { ok: false, message: "未能创建 devin-dashboard 进程。", logPath };
    }
    return { ok: true, pid: child.pid, logPath };
  } catch (err) {
    return {
      ok: false,
      message: `Devin 会话总览启动失败：${err instanceof Error ? err.message : String(err)}`,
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
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return false;
}

/** 同一时刻只拉起一次，重复点击共用同一次等待。 */
let pending = null;

async function ensureDevinDashboardOnce() {
  const dir = dashboardDir();
  if (await httpReady()) {
    return { ok: true, started: false, url: DEVIN_DASHBOARD_URL, message: "Devin 会话总览已在运行。" };
  }
  const entry = path.join(dir, "server.mjs");
  if (!existsSync(entry)) {
    return {
      ok: false,
      started: false,
      url: DEVIN_DASHBOARD_URL,
      message: `未找到 Devin 会话总览：${entry}（应为 devin-dashboard/server.mjs，可用 DEVIN_DASHBOARD_DIR 指定）。`,
    };
  }
  const logPath = dashboardLogPath();
  const spawned = startDashboard(dir, logPath);
  if (!spawned.ok) {
    return { ok: false, started: false, url: DEVIN_DASHBOARD_URL, message: spawned.message };
  }
  const up = await waitUntilReady();
  if (!up) {
    return {
      ok: false,
      started: true,
      url: DEVIN_DASHBOARD_URL,
      message: `Devin 会话总览已启动，但 ${READY_TIMEOUT_MS / 1000} 秒内 ${DEVIN_DASHBOARD_URL} 未就绪。日志：${logPath}`,
    };
  }
  return { ok: true, started: true, url: DEVIN_DASHBOARD_URL, message: "已启动 Devin 会话总览。" };
}

export function ensureDevinDashboard() {
  if (!pending) {
    pending = ensureDevinDashboardOnce().finally(() => {
      pending = null;
    });
  }
  return pending;
}

/** 把 /devin-dashboard-proxy/* 反代到本机 8817，远程打开工作助手时 iframe 不必访问访客自己的回环地址。 */
export function proxyDevinDashboard(req, res) {
  const original = new URL(req.url || "/", "http://127.0.0.1");
  let upstreamPath = original.pathname.slice("/devin-dashboard-proxy".length) || "/";
  if (!upstreamPath.startsWith("/")) upstreamPath = `/${upstreamPath}`;
  const headers = { ...req.headers, host: "127.0.0.1:8817" };
  delete headers.connection;
  delete headers["proxy-connection"];
  delete headers.upgrade;
  const proxyReq = httpRequest(
    {
      hostname: "127.0.0.1",
      port: 8817,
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
  proxyReq.on("timeout", () => proxyReq.destroy(new Error("devin-dashboard 响应超时")));
  proxyReq.on("error", (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`devin-dashboard 代理失败：${err instanceof Error ? err.message : String(err)}`);
    } else {
      res.destroy(err);
    }
  });
  req.pipe(proxyReq);
}
