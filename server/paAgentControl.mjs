// PA_Agent 浏览器端控制：把 Electron 主进程的 pa-agent:* IPC 能力（启动/停止/
// 状态/日志）搬到 chat-proxy，经 Vite 的 /api 代理暴露为 /api/pa-agent/*。
// 桌面版 Electron 没开、纯浏览器（局域网/隧道访问 Vite）时也能管理 PA_Agent。
// 进程管理逻辑与 electron/main.ts 的 pa-agent:* 处理器保持一致：同一台机器、
// 同一份 E:\别人的code\PA_Agent 部署与 data/pa_agent_launcher.log，两个入口互不冲突。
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
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const PA_AGENT_PROJECT_DIR = "E:\\别人的code\\PA_Agent";
const PA_AGENT_LOG_REL = path.join("data", "pa_agent_launcher.log");
const PA_AGENT_LOG_MAX_CHARS = 400_000;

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

function paAgentPythonPath(projectDir) {
  return path.join(projectDir, ".venv", "Scripts", "python.exe");
}

function paAgentLauncherLogPath(projectDir) {
  return path.join(projectDir, PA_AGENT_LOG_REL);
}

function paAgentInstalled(projectDir) {
  return (
    existsSync(paAgentPythonPath(projectDir)) &&
    existsSync(path.join(projectDir, "run.py"))
  );
}

/** 找出命令行含 run.py 且命令行/可执行路径指向 PA_Agent 目录的 python 引导进程 */
async function findPaAgentPids() {
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-CimInstance Win32_Process -Filter \"Name='python.exe' OR Name='pythonw.exe'\" | Where-Object { ($_.CommandLine -match 'run\\.py') -and (($_.CommandLine -match 'PA_Agent') -or ($_.ExecutablePath -match 'PA_Agent')) } | ForEach-Object { $_.ProcessId }",
      ],
      { timeout: 10_000, windowsHide: true },
    );
    return stdout
      .split(/\r?\n/)
      .map((line) => Number(line.trim()))
      .filter((pid) => Number.isInteger(pid) && pid > 0);
  } catch {}
  return [];
}

function spawnPaAgentHidden(projectDir) {
  const python = paAgentPythonPath(projectDir);
  mkdirSync(path.join(projectDir, "data"), { recursive: true });
  const logPath = paAgentLauncherLogPath(projectDir);
  const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
  appendFileSync(logPath, `\n===== ${stamp} 启动 PA_Agent（后台无窗口） =====\n`, "utf8");
  const outFd = openSync(logPath, "a");
  try {
    const child = spawn(python, ["-u", "run.py"], {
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
          `[PA_Agent] 进程错误：${err instanceof Error ? err.message : String(err)}\n`,
          "utf8",
        );
      } catch {}
    });
    child.unref();
    if (!child.pid) {
      return { success: false, message: "未能创建 PA_Agent 进程（无 PID）。" };
    }
    return {
      success: true,
      message: "已在后台启动 PA_Agent（不弹出终端），程序窗口出现后即可使用，日志在本页下方。",
      detached: true,
    };
  } catch (err) {
    return {
      success: false,
      message: `PA_Agent 启动失败：${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    try {
      closeSync(outFd);
    } catch {}
  }
}

/**
 * /api/pa-agent/* 路由：命中返回 true（请求已处理），否则返回 false 交给后续处理器。
 * 与 kiraAssistantControl 的挂接方式一致，由 chat-proxy 在最前面调用。
 */
export async function handlePaAgent(req, res) {
  const pathname = String(req.url || "").split(/[?#]/)[0];
  if (!pathname.startsWith("/api/pa-agent/")) return false;

  try {
    if (req.method === "GET" && pathname === "/api/pa-agent/status") {
      const pids = process.platform === "win32" ? await findPaAgentPids() : [];
      json(res, 200, {
        running: pids.length > 0,
        pids,
        installed: paAgentInstalled(PA_AGENT_PROJECT_DIR),
        projectDir: PA_AGENT_PROJECT_DIR,
        pythonPath: paAgentPythonPath(PA_AGENT_PROJECT_DIR),
        logPath: paAgentLauncherLogPath(PA_AGENT_PROJECT_DIR),
        platform: process.platform,
      });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/pa-agent/start") {
      if (process.platform !== "win32") {
        json(res, 200, { success: false, message: "PA_Agent 管理当前仅在 Windows 上可用。" });
        return true;
      }
      if (!paAgentInstalled(PA_AGENT_PROJECT_DIR)) {
        json(res, 200, {
          success: false,
          message: `未找到 PA_Agent 部署（需同时存在 run.py 与 .venv\\Scripts\\python.exe）：${PA_AGENT_PROJECT_DIR}`,
        });
        return true;
      }
      const existing = await findPaAgentPids();
      if (existing.length > 0) {
        json(res, 200, {
          success: true,
          message: `PA_Agent 已在运行（PID ${existing.join("、")}），无需再次启动。`,
        });
        return true;
      }
      json(res, 200, spawnPaAgentHidden(PA_AGENT_PROJECT_DIR));
      return true;
    }

    if (req.method === "POST" && pathname === "/api/pa-agent/stop") {
      if (process.platform !== "win32") {
        json(res, 200, { success: false, message: "PA_Agent 管理当前仅在 Windows 上可用。" });
        return true;
      }
      const pids = await findPaAgentPids();
      if (pids.length === 0) {
        json(res, 200, { success: true, message: "PA_Agent 未在运行。" });
        return true;
      }
      const errors = [];
      for (const pid of pids) {
        try {
          await execFileAsync("taskkill", ["/F", "/T", "/PID", String(pid)]);
        } catch (err) {
          errors.push(`PID ${pid}：${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (errors.length > 0) {
        json(res, 200, { success: false, message: `结束 PA_Agent 进程失败：${errors.join("；")}` });
        return true;
      }
      json(res, 200, { success: true, message: `已结束 PA_Agent 进程树（${pids.length} 个进程）。` });
      return true;
    }

    if (req.method === "GET" && pathname === "/api/pa-agent/log") {
      const logPath = paAgentLauncherLogPath(PA_AGENT_PROJECT_DIR);
      if (!existsSync(logPath)) {
        json(res, 200, { exists: false, content: "", mtimeMs: 0, size: 0, path: logPath });
        return true;
      }
      try {
        const st = statSync(logPath);
        let content = readFileSync(logPath, "utf8");
        if (content.length > PA_AGENT_LOG_MAX_CHARS) content = content.slice(-PA_AGENT_LOG_MAX_CHARS);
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

    if (req.method === "POST" && pathname === "/api/pa-agent/log/clear") {
      const logPath = paAgentLauncherLogPath(PA_AGENT_PROJECT_DIR);
      if (!existsSync(logPath)) {
        json(res, 200, { ok: false, error: "还没有 PA_Agent 启动日志文件" });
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

    json(res, 404, { success: false, message: `未知的 PA_Agent 接口：${req.method} ${pathname}` });
  } catch (err) {
    json(res, 500, {
      success: false,
      message: err instanceof Error ? err.message : String(err),
    });
  }
  return true;
}
