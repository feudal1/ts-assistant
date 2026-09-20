// KiraAI 浏览器端控制：把 Electron 主进程的 kira:* IPC 能力（启动/重启/日志/
// 自动登录/镜像下载）搬到 chat-proxy，经 Vite 的 /api 代理暴露为 /api/kira/*。
// 局域网或隧道里用纯浏览器访问 http://<主机>:5173 时也能一键启动 KiraAI。
// 进程管理逻辑与 electron/main.ts 的 kira:* 处理器保持一致：同一台机器、
// 同一份 KiraAI 项目目录与 data/kira_assistant.log，两个入口互不冲突。
import { execFile, spawn } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const serverDataDir = path.join(moduleDir, "data");
const KIRA_WEBUI_PORT = 5267;
const KIRA_ASSISTANT_LOG_REL = path.join("data", "kira_assistant.log");
const KIRA_LOG_MAX_CHARS = 400_000;
/** 浏览器端没有桌面版 app-cache，项目地址存服务端，任意设备配置一次全局域网生效 */
const KIRA_PROJECT_PATH_FILE = path.join(serverDataDir, "kira-project-path.json");
const KIRA_REPO_URL = "https://github.com/xxynet/KiraAI.git";
const KIRA_MIRROR_PREFIXES = [
  "https://gh-proxy.com/",
  "https://ghfast.top/",
  "https://github.moeyy.xyz/",
];

function json(res, statusCode, body) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) throw new Error("请求体过大");
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

async function readSavedProjectPath() {
  try {
    const parsed = JSON.parse(await fs.readFile(KIRA_PROJECT_PATH_FILE, "utf8"));
    return typeof parsed.projectPath === "string" ? parsed.projectPath.trim() : "";
  } catch {
    return "";
  }
}

async function writeSavedProjectPath(value) {
  await fs.mkdir(serverDataDir, { recursive: true });
  await fs.writeFile(KIRA_PROJECT_PATH_FILE, JSON.stringify({ projectPath: value }, null, 2), "utf8");
}

/** 与 electron/main.ts 的候选序一致：请求指定 > 服务端保存 > 仓库旁 KiraAI > E:\code\KiraAI */
async function kiraProjectCandidatesAsync(payloadProjectPath) {
  const saved = await readSavedProjectPath();
  return [
    typeof payloadProjectPath === "string" ? payloadProjectPath.trim() : "",
    saved,
    path.resolve(moduleDir, "..", "..", "..", "KiraAI"),
    "E:\\code\\KiraAI",
  ].filter((candidate) => candidate.length > 0);
}

function findKiraProjectDir(candidates) {
  for (const projectDir of candidates) {
    const python = path.join(projectDir, "venv", "Scripts", "python.exe");
    const mainPy = path.join(projectDir, "main.py");
    if (existsSync(python) && existsSync(mainPy)) return projectDir;
  }
  return null;
}

function kiraAssistantLogPath(projectDir) {
  return path.join(projectDir, KIRA_ASSISTANT_LOG_REL);
}

function resolveKiraAssistantLogPath(candidates) {
  for (const projectDir of candidates) {
    const logPath = kiraAssistantLogPath(projectDir);
    if (existsSync(logPath)) return logPath;
  }
  const projectDir = findKiraProjectDir(candidates);
  return projectDir ? kiraAssistantLogPath(projectDir) : null;
}

async function findKiraPidByPort() {
  try {
    const { stdout } = await execFileAsync("netstat.exe", ["-ano"]);
    for (const line of stdout.split("\n")) {
      if (!line.includes(`:${KIRA_WEBUI_PORT} `) || !line.includes("LISTENING")) continue;
      const columns = line.trim().split(/\s+/);
      const pid = Number(columns[columns.length - 1]);
      if (Number.isInteger(pid) && pid > 0) return pid;
    }
  } catch {}
  return null;
}

function spawnKiraHidden(projectDir) {
  const python = path.join(projectDir, "venv", "Scripts", "python.exe");
  const dataDir = path.join(projectDir, "data");
  mkdirSync(dataDir, { recursive: true });
  const logPath = kiraAssistantLogPath(projectDir);
  const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
  appendFileSync(logPath, `\n===== ${stamp} 启动 KiraAI（后台无窗口，浏览器端触发） =====\n`, "utf8");
  const outFd = openSync(logPath, "a");
  try {
    const child = spawn(python, ["-u", "main.py", "--disable-webui-auth"], {
      cwd: projectDir,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", outFd, outFd],
      env: {
        ...process.env,
        PYTHONUNBUFFERED: "1",
        PYTHONIOENCODING: "utf-8",
      },
    });
    child.on("error", (err) => {
      try {
        appendFileSync(
          logPath,
          `[工作助手] 进程错误：${err instanceof Error ? err.message : String(err)}\n`,
          "utf8",
        );
      } catch {}
    });
    child.unref();
    if (!child.pid) {
      return { success: false, message: "未能创建 KiraAI 进程（无 PID）。" };
    }
    return {
      success: true,
      message: "已在后台启动 KiraAI（不弹出终端），日志在本页下方，服务就绪后会自动加载。",
      detached: true,
    };
  } catch (err) {
    return {
      success: false,
      message: `KiraAI 启动失败：${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    try {
      closeSync(outFd);
    } catch {}
  }
}

async function kiraAutoLogin() {
  try {
    const candidates = await kiraProjectCandidatesAsync(undefined);
    let accessToken = "";
    for (const projectDir of candidates) {
      try {
        const parsed = JSON.parse(
          await fs.readFile(path.join(projectDir, "data", "webui.json"), "utf8"),
        );
        if (parsed.access_token) {
          accessToken = parsed.access_token;
          break;
        }
      } catch {}
    }
    if (!accessToken) {
      return { error: "未找到 KiraAI 访问令牌（KiraAI\\data\\webui.json）" };
    }
    const resp = await fetch(`http://127.0.0.1:${KIRA_WEBUI_PORT}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ access_token: accessToken }),
    });
    if (!resp.ok) return { error: `KiraAI 登录失败（HTTP ${resp.status}）` };
    const data = await resp.json();
    if (!data.access_token) return { error: "KiraAI 登录响应缺少 token" };
    return { jwt: data.access_token };
  } catch (err) {
    return { error: `KiraAI 登录异常：${String(err)}` };
  }
}

/** 镜像下载任务状态：/api/kira/download 启动，/api/kira/download-progress 轮询 */
let downloadJob = null;

async function runKiraDownload(parentDir) {
  const projectPath = path.join(parentDir, "KiraAI");
  const update = (patch) => {
    downloadJob = { ...downloadJob, ...patch };
  };
  const urls = [...KIRA_MIRROR_PREFIXES.map((prefix) => `${prefix}${KIRA_REPO_URL}`), KIRA_REPO_URL];
  for (const url of urls) {
    update({ phase: "clone", url, percent: undefined, message: `正在下载：${url}` });
    // 上一轮镜像失败可能留下残缺目录；进入循环前已确保目录为空或不存在，可直接清掉再试
    await fs.rm(projectPath, { recursive: true, force: true });
    try {
      await new Promise((resolve, reject) => {
        // GIT_TERMINAL_PROMPT=0：仓库需要凭据时立即失败换下一个源，而不是挂起等输入
        const child = spawn("git", ["clone", "--progress", url, projectPath], {
          windowsHide: true,
          env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        });
        let lastPercent = -1;
        let errTail = "";
        child.stderr?.on("data", (chunk) => {
          const text = chunk.toString();
          const matches = [...text.matchAll(/(\d{1,3})%/g)];
          if (matches.length > 0) {
            const percent = Number(matches[matches.length - 1][1]);
            if (percent !== lastPercent) {
              lastPercent = percent;
              update({ phase: "clone", url, percent, message: "正在下载…" });
            }
          }
          errTail = (errTail + text).slice(-2000);
        });
        child.on("error", (err) => {
          if (err && err.code === "ENOENT") {
            reject(new Error("未找到 git，请先在服务器上安装 Git（https://git-scm.com）并加入 PATH。"));
          } else {
            reject(err);
          }
        });
        child.on("close", (code) => {
          if (code === 0) {
            resolve();
            return;
          }
          const lastLine = errTail.trim().split("\n").filter(Boolean).pop();
          reject(new Error(lastLine || `git clone 退出码 ${code}`));
        });
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      if (reason.startsWith("未找到 git")) {
        await fs.rm(projectPath, { recursive: true, force: true });
        update({ ok: false, message: reason });
        return;
      }
      continue; // 该镜像不可用，试下一个
    }
    update({
      phase: "done",
      url,
      percent: 100,
      message: `下载完成：${projectPath}`,
      ok: true,
      projectPath,
    });
    return;
  }
  await fs.rm(projectPath, { recursive: true, force: true });
  update({ ok: false, message: "所有镜像与直连均下载失败，请检查网络后重试。" });
}

/**
 * /api/kira/* 路由：命中返回 true（请求已处理），否则返回 false 交给后续处理器。
 * 与 feudal-exact-proxy 的挂接方式一致，由 chat-proxy 在最前面调用。
 */
export async function handleKiraAssistant(req, res) {
  const pathname = String(req.url || "").split(/[?#]/)[0];
  if (!pathname.startsWith("/api/kira/")) return false;

  try {
    if (req.method === "GET" && pathname === "/api/kira/status") {
      const pid = await findKiraPidByPort();
      const candidates = await kiraProjectCandidatesAsync(undefined);
      json(res, 200, {
        running: pid !== null,
        pid,
        projectDir: findKiraProjectDir(candidates),
        platform: process.platform,
      });
      return true;
    }

    if (req.method === "GET" && pathname === "/api/kira/project-path") {
      json(res, 200, { projectPath: await readSavedProjectPath() });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/kira/project-path") {
      const body = await readJsonBody(req);
      const value = typeof body.projectPath === "string" ? body.projectPath.trim() : "";
      await writeSavedProjectPath(value);
      json(res, 200, { ok: true, projectPath: value });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/kira/start") {
      if (process.platform !== "win32") {
        json(res, 200, { success: false, message: "KiraAI 启动当前仅在 Windows 上可用。" });
        return true;
      }
      const body = await readJsonBody(req);
      if ((await findKiraPidByPort()) !== null) {
        json(res, 200, { success: true, message: "KiraAI 已在运行（端口已监听），无需再次启动。" });
        return true;
      }
      const candidates = await kiraProjectCandidatesAsync(body.projectPath);
      const projectDir = findKiraProjectDir(candidates);
      if (!projectDir) {
        json(res, 200, {
          success: false,
          message:
            "未找到 KiraAI（目录下需同时存在 main.py 与 venv\\Scripts\\python.exe）。请在通用设置中填写服务器上的项目地址。",
        });
        return true;
      }
      json(res, 200, spawnKiraHidden(projectDir));
      return true;
    }

    if (req.method === "POST" && pathname === "/api/kira/restart") {
      if (process.platform !== "win32") {
        json(res, 200, { success: false, message: "KiraAI 重启当前仅在 Windows 上可用。" });
        return true;
      }
      const body = await readJsonBody(req);
      const pid = await findKiraPidByPort();
      if (pid === null) {
        json(res, 200, {
          success: false,
          message: `未发现正在运行的 KiraAI（端口 ${KIRA_WEBUI_PORT} 无监听进程）。`,
        });
        return true;
      }
      try {
        await execFileAsync("taskkill", ["/F", "/T", "/PID", String(pid)]);
      } catch (err) {
        json(res, 200, {
          success: false,
          message: `结束 KiraAI 进程失败：${err instanceof Error ? err.message : String(err)}`,
        });
        return true;
      }
      // 等端口释放（最多 10 秒），避免新进程绑不上端口
      for (let i = 0; i < 20; i++) {
        if ((await findKiraPidByPort()) === null) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      const candidates = await kiraProjectCandidatesAsync(body.projectPath);
      const projectDir = findKiraProjectDir(candidates);
      if (!projectDir) {
        json(res, 200, {
          success: false,
          message:
            "重启时未找到 KiraAI（目录下需同时存在 main.py 与 venv\\Scripts\\python.exe）。请在通用设置中填写服务器上的项目地址。",
        });
        return true;
      }
      const result = spawnKiraHidden(projectDir);
      json(res, 200, result.success ? { ...result, message: "已后台重启 KiraAI，日志在本页下方，服务就绪后会自动恢复。" } : result);
      return true;
    }

    if (req.method === "GET" && pathname === "/api/kira/log") {
      const requestUrl = new URL(req.url || "", "http://127.0.0.1");
      const candidates = await kiraProjectCandidatesAsync(requestUrl.searchParams.get("projectPath") || "");
      const logPath = resolveKiraAssistantLogPath(candidates);
      if (!logPath || !existsSync(logPath)) {
        json(res, 200, { exists: false, content: "", mtimeMs: 0, size: 0, path: logPath ?? "" });
        return true;
      }
      try {
        const st = statSync(logPath);
        let content = readFileSync(logPath, "utf8");
        if (content.length > KIRA_LOG_MAX_CHARS) content = content.slice(-KIRA_LOG_MAX_CHARS);
        json(res, 200, { exists: true, content, mtimeMs: st.mtimeMs, size: st.size, path: logPath });
      } catch (err) {
        json(res, 200, {
          exists: false,
          content: "",
          mtimeMs: 0,
          size: 0,
          path: logPath,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === "POST" && pathname === "/api/kira/log/clear") {
      const body = await readJsonBody(req);
      const candidates = await kiraProjectCandidatesAsync(body.projectPath);
      const logPath = resolveKiraAssistantLogPath(candidates);
      if (!logPath) {
        json(res, 200, { ok: false, error: "未找到 KiraAI 日志文件" });
        return true;
      }
      try {
        writeFileSync(logPath, "", "utf8");
        json(res, 200, { ok: true });
      } catch (err) {
        json(res, 200, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return true;
    }

    if (req.method === "POST" && pathname === "/api/kira/auto-login") {
      json(res, 200, await kiraAutoLogin());
      return true;
    }

    if (req.method === "POST" && pathname === "/api/kira/download") {
      if (process.platform !== "win32") {
        json(res, 200, { success: false, message: "KiraAI 下载当前仅在 Windows 上可用。" });
        return true;
      }
      const body = await readJsonBody(req);
      const parentDir = typeof body.parentDir === "string" ? body.parentDir.trim() : "";
      if (!parentDir) {
        json(res, 200, { success: false, message: "未指定下载文件夹。" });
        return true;
      }
      if (!existsSync(parentDir)) {
        json(res, 200, { success: false, message: `文件夹不存在（需为服务器上的路径）：${parentDir}` });
        return true;
      }
      const projectPath = path.join(parentDir, "KiraAI");
      if (existsSync(path.join(projectPath, "main.py"))) {
        json(res, 200, { success: false, message: `该文件夹下已有 KiraAI（存在 main.py）：${projectPath}` });
        return true;
      }
      if (existsSync(projectPath) && (await fs.readdir(projectPath)).length > 0) {
        json(res, 200, {
          success: false,
          message: `该文件夹下已有同名 KiraAI 目录且非空，请换一个文件夹或手动清空后重试：${projectPath}`,
        });
        return true;
      }
      if (downloadJob && downloadJob.running) {
        json(res, 200, { success: false, message: "已有下载任务在进行中，请在「下载进度」里等待完成。" });
        return true;
      }
      downloadJob = {
        running: true,
        phase: "clone",
        url: "",
        message: "正在准备下载…",
        ok: false,
        projectPath: undefined,
      };
      void runKiraDownload(parentDir)
        .catch((err) => {
          downloadJob = {
            running: false,
            phase: "done",
            url: "",
            message: `下载异常：${err instanceof Error ? err.message : String(err)}`,
            ok: false,
          };
        })
        .finally(() => {
          if (downloadJob) downloadJob.running = false;
        });
      json(res, 200, { started: true });
      return true;
    }

    if (req.method === "GET" && pathname === "/api/kira/download-progress") {
      json(res, 200, downloadJob ?? { running: false, phase: "done", message: "" });
      return true;
    }

    json(res, 404, { message: `未知的 KiraAI 接口：${pathname}` });
    return true;
  } catch (err) {
    json(res, 500, { message: err instanceof Error ? err.message : String(err) });
    return true;
  }
}
