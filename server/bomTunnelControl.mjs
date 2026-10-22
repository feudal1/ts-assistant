import { execFile, spawn } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const BOM_REDIRECT_URL = "https://rjbbom.ifree.page/";
const CONTROL_UA = "bom-tunnel-control/1.0";
let reconnectInFlight = null;

function configPath(projectRoot) {
  return path.join(projectRoot, "bom-tunnel.config.json");
}

function logPath(projectRoot) {
  return path.join(projectRoot, "bom-tunnel.log");
}

function scriptPath(projectRoot) {
  return path.join(projectRoot, "bom-tunnel.ps1");
}

async function readJsonFile(filePath) {
  try {
    let raw = await fs.readFile(filePath, "utf8");
    if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function cfgStr(cfg, name, fallback = "") {
  if (!cfg || typeof cfg !== "object") return fallback;
  const v = cfg[name];
  return v == null ? fallback : String(v).trim();
}

function resolveBackend(cfg) {
  const raw = cfgStr(cfg, "tunnelBackend", "cloudflared");
  const allowed = new Set(["ngrok", "cloudflared", "localhost.run"]);
  if (!allowed.has(raw)) return "cloudflared";
  return raw;
}

const PUBLIC_TUNNEL_URL_RE =
  /https:\/\/[A-Za-z0-9-]+\.(?:trycloudflare\.com|ngrok(-free)?\.(?:app|dev)|ngrok\.io|lhr\.life|shares\.zrok\.io)/i;

function parsePublicUrlFromLog(content) {
  if (!content) return null;
  const m = content.match(PUBLIC_TUNNEL_URL_RE);
  return m ? m[0] : null;
}

function tailLines(content, n = 8) {
  if (!content) return "";
  const lines = content
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);
  return lines.slice(-n).join("\n");
}

async function listProcessPids(processName) {
  if (process.platform !== "win32") return [];
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `(Get-Process -Name ${processName} -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id) -join ','`,
      ],
      { windowsHide: true, timeout: 8000 },
    );
    return String(stdout || "")
      .trim()
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
  } catch {
    return [];
  }
}

function processNameForBackend(backend) {
  switch (backend) {
    case "ngrok":
      return "ngrok";
    case "cloudflared":
      return "cloudflared";
    case "localhost.run":
      return "ssh";
    default:
      return "cloudflared";
  }
}

async function fetchGistLatestUrl(gistId, githubToken) {
  if (!gistId || !githubToken) return null;
  try {
    const res = await fetch(`https://api.github.com/gists/${gistId}`, {
      headers: {
        Authorization: `Bearer ${githubToken}`,
        Accept: "application/vnd.github+json",
        "User-Agent": CONTROL_UA,
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
    if (!res.ok) return null;
    const gist = await res.json();
    const content = gist?.files?.["latest.json"]?.content;
    if (!content) return null;
    const parsed = JSON.parse(content);
    const url = typeof parsed?.url === "string" ? parsed.url.trim() : "";
    const backend = typeof parsed?.backend === "string" ? parsed.backend.trim() : "";
    const updatedAt = parsed?.updatedAt ?? null;
    return url ? { url, backend, updatedAt } : null;
  } catch {
    return null;
  }
}

export async function getBomTunnelStatus(projectRoot) {
  const cfg = await readJsonFile(configPath(projectRoot));
  const logFile = logPath(projectRoot);
  let logContent = "";
  try {
    logContent = await fs.readFile(logFile, "utf8");
  } catch {
    logContent = "";
  }

  const backend = resolveBackend(cfg);
  const procName = processNameForBackend(backend);
  const clientPids = await listProcessPids(procName);
  const leftoverFrpPids = [
    ...(await listProcessPids("mefrpc")),
    ...(await listProcessPids("frpc")),
  ];
  const logUrl = parsePublicUrlFromLog(logContent);
  const gistId = cfgStr(cfg, "gistId");
  const githubToken = cfgStr(cfg, "githubToken");
  const gist = await fetchGistLatestUrl(gistId, githubToken);
  const publicUrl = logUrl || gist?.url || "";
  const clientRunning = clientPids.length > 0;

  let state = "unknown";
  if (reconnectInFlight) state = "reconnecting";
  else if (clientRunning && publicUrl) state = "up";
  else if (clientRunning) state = "starting_or_stuck";
  else if (publicUrl) state = "down_stale_url";
  else state = "down";

  const leftoverHint =
    leftoverFrpPids.length > 0
      ? ` 检测到残留 mefrpc/frpc（PID ${leftoverFrpPids.join(",")}），请停掉，避免和当前隧道抢连接。`
      : "";

  return {
    ok: true,
    state,
    backend,
    clientRunning,
    clientPids,
    leftoverFrpPids,
    publicUrl: publicUrl || null,
    redirectUrl: BOM_REDIRECT_URL,
    assemblyBomPath: publicUrl ? `${publicUrl.replace(/\/$/, "")}/assembly-bom` : null,
    gistUrl: gist?.url || null,
    gistBackend: gist?.backend || null,
    gistUpdatedAt: gist?.updatedAt ?? null,
    reconnecting: Boolean(reconnectInFlight),
    logTail: tailLines(logContent, 10),
    configPresent: Boolean(cfg),
    hint:
      state === "down" || state === "down_stale_url"
        ? `隧道客户端未运行。可点「重启隧道」重新拉起。${leftoverHint}`
        : state === "up"
          ? `隧道客户端在跑，可用下方公网地址访问装配体 BOM。${leftoverHint}`
          : `状态不明，可尝试重连。${leftoverHint}`,
  };
}

async function runBomTunnelKickScript(projectRoot) {
  const ps1 = scriptPath(projectRoot);
  if (!existsSync(ps1)) {
    throw new Error(`找不到 ${ps1}`);
  }
  const { stdout, stderr } = await execFileAsync(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      ps1,
      "--force",
      "--kick",
    ],
    {
      cwd: projectRoot,
      windowsHide: true,
      timeout: 120_000,
      maxBuffer: 2 * 1024 * 1024,
      encoding: "utf8",
    },
  );
  return { stdout: String(stdout || ""), stderr: String(stderr || "") };
}

export async function reconnectBomTunnel(projectRoot) {
  if (reconnectInFlight) {
    return reconnectInFlight;
  }

  reconnectInFlight = (async () => {
    const before = await getBomTunnelStatus(projectRoot);
    if (!before.configPresent) {
      return {
        ok: false,
        message: "缺少 bom-tunnel.config.json",
        status: before,
      };
    }

    let scriptResult;
    try {
      scriptResult = await runBomTunnelKickScript(projectRoot);
    } catch (err) {
      const status = await getBomTunnelStatus(projectRoot);
      const detail = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        message: `重连脚本失败: ${detail}`,
        stdout: err?.stdout ? String(err.stdout) : "",
        stderr: err?.stderr ? String(err.stderr) : "",
        status,
      };
    }

    const status = await getBomTunnelStatus(projectRoot);
    const out = `${scriptResult.stdout}\n${scriptResult.stderr}`;
    const urlFromOut = (() => {
      const m = out.match(/public URL:\s*(\S+)/i);
      return m ? m[1].trim() : null;
    })();
    const publicUrl = status.publicUrl || urlFromOut;
    const ok = Boolean(publicUrl) && status.clientRunning;

    return {
      ok,
      message: ok
        ? `重连成功: ${publicUrl}`
        : "脚本已执行，但未拿到可用公网 URL，请查看日志。",
      publicUrl: publicUrl || null,
      redirectUrl: BOM_REDIRECT_URL,
      status,
      logTail: status.logTail,
    };
  })();

  try {
    return await reconnectInFlight;
  } finally {
    reconnectInFlight = null;
  }
}

/** 后台轻量触发（不 await 完整 120s）；供将来扩展。当前 About 走同步 reconnect。 */
export function spawnBomTunnelKickDetached(projectRoot) {
  const ps1 = scriptPath(projectRoot);
  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps1, "--force", "--kick"],
    {
      cwd: projectRoot,
      windowsHide: true,
      detached: true,
      stdio: "ignore",
    },
  );
  child.unref();
  return child.pid ?? null;
}

let restartTInFlightUntil = 0;

function restartTKickPath(projectRoot) {
  return path.join(projectRoot, "restart-t-kick.ps1");
}

function tPs1Path(projectRoot) {
  return path.join(projectRoot, "t.ps1");
}

/**
 * 远程重启一体化入口：detached 拉起 restart-t-kick.ps1（先等 2 秒再跑 t.ps1）。
 * 必须 detached：t.ps1 会杀掉 chat-proxy（本进程），子进程若不脱离会被一起干掉。
 * gitPull: 先 git pull --rebase --autostash，失败则中止、不杀现有服务。
 */
export function spawnRestartTPs1(projectRoot, options = {}) {
  if (process.platform !== "win32") {
    throw new Error("重启 t.ps1 仅支持 Windows");
  }
  const gitPull = Boolean(options.gitPull);
  const now = Date.now();
  if (now < restartTInFlightUntil) {
    return {
      ok: true,
      accepted: true,
      alreadyQueued: true,
      gitPull,
      pid: null,
      delaySeconds: 2,
    };
  }

  const kick = restartTKickPath(projectRoot);
  const tps1 = tPs1Path(projectRoot);
  if (!existsSync(tps1)) {
    throw new Error(`找不到 ${tps1}`);
  }
  if (!existsSync(kick)) {
    throw new Error(`找不到 ${kick}`);
  }

  const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", kick];
  if (gitPull) args.push("-GitPull");

  const child = spawn("powershell.exe", args, {
    cwd: projectRoot,
    windowsHide: true,
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  restartTInFlightUntil = now + 60_000;
  return {
    ok: true,
    accepted: true,
    alreadyQueued: false,
    gitPull,
    pid: child.pid ?? null,
    delaySeconds: 2,
  };
}
