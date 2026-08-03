import { execFile, spawn } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const BOM_REDIRECT_URL = "https://rjbbom.ifree.page/";
const MEFRP_KICK_URL = "https://api.mefrp.com/api/auth/proxy/kick";
const MEFRP_UA = "bom-tunnel-control/1.0";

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

function parseMefrpUrlFromLog(content) {
  if (!content) return null;
  const m = content.match(/\[((?:\d{1,3}\.){3}\d{1,3}:\d+)\]/);
  return m ? `http://${m[1]}` : null;
}

function detectOnlineLock(content) {
  if (!content) return false;
  return /隧道当前在线|强制下线/.test(content);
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

async function listMefrpcPids() {
  if (process.platform !== "win32") return [];
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        "(Get-Process -Name mefrpc -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id) -join ','",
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

async function fetchGistLatestUrl(gistId, githubToken) {
  if (!gistId || !githubToken) return null;
  try {
    const res = await fetch(`https://api.github.com/gists/${gistId}`, {
      headers: {
        Authorization: `Bearer ${githubToken}`,
        Accept: "application/vnd.github+json",
        "User-Agent": MEFRP_UA,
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

  const mefrpcPids = await listMefrpcPids();
  const logUrl = parseMefrpUrlFromLog(logContent);
  const onlineLocked = detectOnlineLock(logContent);
  const gistId = cfgStr(cfg, "gistId");
  const githubToken = cfgStr(cfg, "githubToken");
  const gist = await fetchGistLatestUrl(gistId, githubToken);
  const publicUrl = logUrl || gist?.url || cfgStr(cfg, "mefrpPublicUrl") || "";
  const hasApiToken = Boolean(cfgStr(cfg, "mefrpApiToken"));
  const backend = cfgStr(cfg, "tunnelBackend", "mefrp");
  const tunnelId = cfgStr(cfg, "mefrpTunnelId");

  let state = "unknown";
  if (reconnectInFlight) state = "reconnecting";
  else if (onlineLocked && !logUrl) state = "online_locked";
  else if (mefrpcPids.length > 0 && publicUrl) state = "up";
  else if (mefrpcPids.length > 0) state = "starting_or_stuck";
  else if (publicUrl) state = "down_stale_url";
  else state = "down";

  return {
    ok: true,
    state,
    backend,
    tunnelId,
    mefrpcRunning: mefrpcPids.length > 0,
    mefrpcPids,
    publicUrl: publicUrl || null,
    redirectUrl: BOM_REDIRECT_URL,
    assemblyBomPath: publicUrl ? `${publicUrl.replace(/\/$/, "")}/assembly-bom` : null,
    gistUrl: gist?.url || null,
    gistBackend: gist?.backend || null,
    gistUpdatedAt: gist?.updatedAt ?? null,
    onlineLocked,
    hasMefrpApiToken: hasApiToken,
    reconnecting: Boolean(reconnectInFlight),
    logTail: tailLines(logContent, 10),
    configPresent: Boolean(cfg),
    hint:
      state === "online_locked"
        ? "ME Frp 判定隧道仍在线。点「强制下线并重连」；若失败请在 bom-tunnel.config.json 填写 mefrpApiToken（控制台访问密钥）。"
        : state === "down" || state === "down_stale_url"
          ? "隧道客户端未运行。可点「强制下线并重连」重新拉起。"
          : state === "up"
            ? "隧道客户端在跑，可用下方公网地址访问装配体 BOM。"
            : "状态不明，可尝试重连。",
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
    const kickedOk = /kick OK/i.test(out);
    const kickFailed = /kick failed/i.test(out);
    const urlFromOut = (() => {
      const m = out.match(/public URL:\s*(\S+)/i);
      return m ? m[1].trim() : null;
    })();
    const publicUrl = status.publicUrl || urlFromOut;
    const ok = Boolean(publicUrl) && status.mefrpcRunning && !status.onlineLocked;

    return {
      ok,
      message: ok
        ? `重连成功: ${publicUrl}`
        : kickFailed && !status.hasMefrpApiToken
          ? "重连未完成：kick 需要 mefrpApiToken（ME Frp 访问密钥）。可先在网页强制下线，填好密钥后再点重连。"
          : status.onlineLocked
            ? "仍报隧道在线。请填写 mefrpApiToken 或到 ME Frp 控制台强制下线后再试。"
            : "脚本已执行，但未拿到可用公网 URL，请查看日志。",
      kickedOk,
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
