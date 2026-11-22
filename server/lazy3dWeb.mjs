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

export const LAZY3D_URL = "http://127.0.0.1:8897";
const LAZY3D_PORT = 8897;
const READY_TIMEOUT_MS = 30_000;
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** 懒石3D阅读器在兄弟仓库 python-tools/lazy3d（纯标准库 serve.py，端口 8897）。 */
function lazy3dDir() {
  return (
    process.env.LAZY3D_DIR ||
    path.resolve(REPO_ROOT, "..", "python-tools", "lazy3d")
  );
}

function lazy3dLogPath() {
  const dir = path.join(REPO_ROOT, ".local");
  mkdirSync(dir, { recursive: true });
  return path.join(dir, "lazy3d-web.log");
}

/** 8897 不仅要通，还得真是懒石3D页（防别的服务占位）。 */
async function httpReady() {
  try {
    const res = await fetch(LAZY3D_URL, {
      signal: AbortSignal.timeout(2000),
      redirect: "manual",
    });
    if (!(res.status > 0 && res.status < 500)) return false;
    const text = await res.text();
    return text.includes("懒石3D");
  } catch {
    return false;
  }
}

function startLazy3d(dir, logPath) {
  const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
  appendFileSync(
    logPath,
    `\n===== ${stamp} 启动 serve.py（${dir}）=====\n`,
    "utf8",
  );
  const outFd = openSync(logPath, "a");
  try {
    const child = spawn(process.env.LAZY3D_PYTHON || "python", ["serve.py", String(LAZY3D_PORT)], {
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
      return { ok: false, message: "未能创建 python 进程。", logPath };
    }
    return { ok: true, pid: child.pid, logPath };
  } catch (err) {
    return {
      ok: false,
      message: `懒石3D启动失败：${err instanceof Error ? err.message : String(err)}`,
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

async function ensureLazy3dWebOnce() {
  const dir = lazy3dDir();
  if (await httpReady()) {
    return { ok: true, started: false, url: LAZY3D_URL, message: "懒石3D阅读器已在运行。" };
  }
  if (!existsSync(dir)) {
    return {
      ok: false,
      started: false,
      url: LAZY3D_URL,
      message: `未找到懒石3D目录：${dir}（应为 python-tools/lazy3d，可用 LAZY3D_DIR 指定）。`,
    };
  }
  const logPath = lazy3dLogPath();
  const spawned = startLazy3d(dir, logPath);
  if (!spawned.ok) {
    return { ok: false, started: false, url: LAZY3D_URL, message: spawned.message };
  }
  const up = await waitUntilReady();
  if (!up) {
    return {
      ok: false,
      started: true,
      url: LAZY3D_URL,
      message: `懒石3D已启动，但 ${READY_TIMEOUT_MS / 1000} 秒内 ${LAZY3D_URL} 未就绪。日志：${logPath}`,
    };
  }
  return { ok: true, started: true, url: LAZY3D_URL, message: "已启动懒石3D阅读器。" };
}

export function ensureLazy3dWeb() {
  if (!pending) {
    pending = ensureLazy3dWebOnce().finally(() => {
      pending = null;
    });
  }
  return pending;
}
