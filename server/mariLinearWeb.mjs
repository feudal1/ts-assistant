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

export const MARI_LINEAR_URL = "http://127.0.0.1:8899";
const MARI_LINEAR_PORT = 8899;
const READY_TIMEOUT_MS = 30_000;
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** 换声网课播放器 server.mjs 在 H:\media\linear_algebra_mari（成片在 H:\media\…）。 */
function mariLinearDir() {
  return process.env.MARI_LINEAR_DIR || "H:\\media\\linear_algebra_mari";
}

function mariLinearLogPath() {
  const dir = path.join(REPO_ROOT, ".local");
  mkdirSync(dir, { recursive: true });
  return path.join(dir, "mari-linear-web.log");
}

const VOICE_COURSE_PLAYER_TITLE = "换声网课播放器";

/** 8899 不仅要通，还得真是换声网课播放器页（防别的服务占位）。 */
async function httpReady() {
  try {
    const res = await fetch(MARI_LINEAR_URL, {
      signal: AbortSignal.timeout(2000),
      redirect: "manual",
    });
    if (!(res.status > 0 && res.status < 500)) return false;
    const text = await res.text();
    return (
      text.includes(VOICE_COURSE_PLAYER_TITLE) ||
      text.includes("玛丽线代播放器")
    );
  } catch {
    return false;
  }
}

function startMariLinear(dir, logPath) {
  const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
  appendFileSync(
    logPath,
    `\n===== ${stamp} 启动 server.mjs（${dir}）=====\n`,
    "utf8",
  );
  const outFd = openSync(logPath, "a");
  try {
    const child = spawn(
      process.execPath,
      ["server.mjs", String(MARI_LINEAR_PORT), "0.0.0.0"],
      {
        cwd: dir,
        detached: true,
        windowsHide: true,
        stdio: ["ignore", outFd, outFd],
        env: {
          ...process.env,
          MARI_MEDIA_ROOT: process.env.MARI_MEDIA_ROOT || "H:\\media",
        },
      },
    );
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
      return { ok: false, message: "未能创建 node 进程。", logPath };
    }
    return { ok: true, pid: child.pid, logPath };
  } catch (err) {
    return {
      ok: false,
      message: `${VOICE_COURSE_PLAYER_TITLE}启动失败：${err instanceof Error ? err.message : String(err)}`,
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

async function ensureMariLinearWebOnce() {
  const dir = mariLinearDir();
  if (await httpReady()) {
    return { ok: true, started: false, url: MARI_LINEAR_URL, message: `${VOICE_COURSE_PLAYER_TITLE}已在运行。` };
  }
  if (!existsSync(path.join(dir, "server.mjs"))) {
    return {
      ok: false,
      started: false,
      url: MARI_LINEAR_URL,
      message: `未找到播放器 server.mjs：${dir}（应为 media/linear_algebra_mari，可用 MARI_LINEAR_DIR 指定）。`,
    };
  }
  const logPath = mariLinearLogPath();
  const spawned = startMariLinear(dir, logPath);
  if (!spawned.ok) {
    return { ok: false, started: false, url: MARI_LINEAR_URL, message: spawned.message };
  }
  const up = await waitUntilReady();
  if (!up) {
    return {
      ok: false,
      started: true,
      url: MARI_LINEAR_URL,
      message: `${VOICE_COURSE_PLAYER_TITLE}已启动，但 ${READY_TIMEOUT_MS / 1000} 秒内 ${MARI_LINEAR_URL} 未就绪。日志：${logPath}`,
    };
  }
  return { ok: true, started: true, url: MARI_LINEAR_URL, message: `已启动${VOICE_COURSE_PLAYER_TITLE}。` };
}

export function ensureMariLinearWeb() {
  if (!pending) {
    pending = ensureMariLinearWebOnce().finally(() => {
      pending = null;
    });
  }
  return pending;
}
