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

export const JLC3D_URL = "http://127.0.0.1:8898";
const JLC3D_PORT = 8898;
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** 机电工坊3D阅读器在兄弟仓库 python-tools/jlc3d（纯标准库 serve.py，端口 8898）。 */
function jlc3dDir() {
  return (
    process.env.JLC3D_DIR ||
    path.resolve(REPO_ROOT, "..", "python-tools", "jlc3d")
  );
}

function jlc3dLogPath() {
  const dir = path.join(REPO_ROOT, ".local");
  mkdirSync(dir, { recursive: true });
  return path.join(dir, "jlc3d-web.log");
}

async function httpReady() {
  try {
    const res = await fetch(JLC3D_URL, {
      signal: AbortSignal.timeout(2000),
      redirect: "manual",
    });
    if (!(res.status > 0 && res.status < 500)) return false;
    const text = await res.text();
    return text.includes("机电工坊3D");
  } catch {
    return false;
  }
}

function startJlc3d(dir, logPath) {
  const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
  appendFileSync(
    logPath,
    `\n===== ${stamp} 启动 serve.py（${dir}）=====\n`,
    "utf8",
  );
  const outFd = openSync(logPath, "a");
  try {
    const child = spawn(process.env.JLC3D_PYTHON || "python", ["serve.py", String(JLC3D_PORT)], {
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
      return { ok: false, message: "未能创建 python 进程。", logPath };
    }
    return { ok: true, pid: child.pid, logPath };
  } catch (err) {
    return {
      ok: false,
      message: `机电工坊3D启动失败：${err instanceof Error ? err.message : String(err)}`,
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
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await httpReady()) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

let pending = null;

async function ensureJlc3dWebOnce() {
  const dir = jlc3dDir();
  if (await httpReady()) {
    return { ok: true, started: false, url: JLC3D_URL, message: "机电工坊3D阅读器已在运行。" };
  }
  if (!existsSync(dir)) {
    return {
      ok: false,
      started: false,
      url: JLC3D_URL,
      message: `未找到机电工坊3D目录：${dir}（应为 python-tools/jlc3d，可用 JLC3D_DIR 指定）。`,
    };
  }
  const logPath = jlc3dLogPath();
  const spawned = startJlc3d(dir, logPath);
  if (!spawned.ok) {
    return { ok: false, started: false, url: JLC3D_URL, message: spawned.message };
  }
  const up = await waitUntilReady();
  if (!up) {
    return {
      ok: false,
      started: true,
      url: JLC3D_URL,
      message: `机电工坊3D已启动，但 30 秒内 ${JLC3D_URL} 未就绪。日志：${logPath}`,
    };
  }
  return { ok: true, started: true, url: JLC3D_URL, message: "已启动机电工坊3D阅读器。" };
}

export function ensureJlc3dWeb() {
  if (!pending) {
    pending = ensureJlc3dWebOnce().finally(() => {
      pending = null;
    });
  }
  return pending;
}