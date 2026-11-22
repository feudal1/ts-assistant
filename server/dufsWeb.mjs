import { spawn } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  symlinkSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FILE_BROWSER_URL = "http://127.0.0.1:8788";
const DUFS_PORT = Number(process.env.DUFS_PORT || 8788);
const READY_TIMEOUT_MS = 15_000;
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** dufs 可执行文件：python-tools 仓库 bin/ 下，可用 DUFS_EXE 覆盖。 */
function dufsExe() {
  return (
    process.env.DUFS_EXE ||
    path.resolve(REPO_ROOT, "..", "python-tools", "bin", "dufs.exe")
  );
}

/** dufs 服务根：里面是每个盘一个 junction（C -> C:\、E -> E:\），网页地址 /E/... = E:\。 */
function dufsRoot() {
  return (
    process.env.DUFS_ROOT_DIR ||
    path.resolve(REPO_ROOT, "..", "python-tools", "bin", "dufs-root")
  );
}

function dufsLogPath() {
  const dir = path.join(REPO_ROOT, ".local");
  mkdirSync(dir, { recursive: true });
  return path.join(dir, "dufs-web.log");
}

/** 补齐根目录下的盘符 junction：扫 A-Z，存在的盘各建一个，缺哪个补哪个。 */
function ensureDriveJunctions(root) {
  mkdirSync(root, { recursive: true });
  for (let code = 65; code <= 90; code += 1) {
    const letter = String.fromCharCode(code);
    const target = `${letter}:\\`;
    if (!existsSync(target)) continue;
    const link = path.join(root, letter);
    try {
      if (existsSync(link) || lstatSync(link).isSymbolicLink()) continue;
    } catch {
      // lstat 抛错说明路径不存在，直接建
    }
    try {
      symlinkSync(target, link, "junction");
    } catch {
      // 已有同名项/权限问题等，跳过不阻塞启动
    }
  }
}

/** 8788 不仅要通，还得真是 dufs（防别的服务占位）。 */
async function httpReady() {
  try {
    const res = await fetch(`${FILE_BROWSER_URL}/`, {
      signal: AbortSignal.timeout(2000),
      redirect: "manual",
    });
    if (!(res.status > 0 && res.status < 500)) return false;
    const text = await res.text();
    return text.includes("dufs");
  } catch {
    return false;
  }
}

function startDufs(exe, root, logPath) {
  const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
  appendFileSync(logPath, `\n===== ${stamp} 启动 dufs（${root}）=====\n`, "utf8");
  const outFd = openSync(logPath, "a");
  try {
    const child = spawn(
      exe,
      [root, "-b", "0.0.0.0", "-p", String(DUFS_PORT), "--allow-search", "--allow-symlink", "--allow-archive"],
      {
        cwd: path.dirname(exe),
        detached: true,
        windowsHide: true,
        stdio: ["ignore", outFd, outFd],
        env: process.env,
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
      return { ok: false, message: "未能创建 dufs 进程。", logPath };
    }
    return { ok: true, pid: child.pid, logPath };
  } catch (err) {
    return {
      ok: false,
      message: `文件浏览器启动失败：${err instanceof Error ? err.message : String(err)}`,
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

async function ensureDufsWebOnce() {
  if (await httpReady()) {
    return { ok: true, started: false, url: FILE_BROWSER_URL, message: "文件浏览器已在运行。" };
  }
  const exe = dufsExe();
  if (!existsSync(exe)) {
    return {
      ok: false,
      started: false,
      url: FILE_BROWSER_URL,
      message: `未找到 dufs.exe：${exe}（应为 python-tools/bin/dufs.exe，可用 DUFS_EXE 指定）。`,
    };
  }
  const root = dufsRoot();
  try {
    ensureDriveJunctions(root);
  } catch (err) {
    return {
      ok: false,
      started: false,
      url: FILE_BROWSER_URL,
      message: `建盘符入口目录失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const logPath = dufsLogPath();
  const spawned = startDufs(exe, root, logPath);
  if (!spawned.ok) {
    return { ok: false, started: false, url: FILE_BROWSER_URL, message: spawned.message };
  }
  const up = await waitUntilReady();
  if (!up) {
    return {
      ok: false,
      started: true,
      url: FILE_BROWSER_URL,
      message: `dufs 已启动，但 ${READY_TIMEOUT_MS / 1000} 秒内 ${FILE_BROWSER_URL} 未就绪（8788 可能被别的服务占用）。日志：${logPath}`,
    };
  }
  return { ok: true, started: true, url: FILE_BROWSER_URL, message: "已启动文件浏览器。" };
}

export function ensureDufsWeb() {
  if (!pending) {
    pending = ensureDufsWebOnce().finally(() => {
      pending = null;
    });
  }
  return pending;
}
