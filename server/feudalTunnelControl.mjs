/**
 * Box-side feudal Tailscale mesh control for AboutPage manual reconnect.
 * Does NOT start public tunnels. Never logs enable tokens.
 */
import { execFile, spawn } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const WATCHDOG_DIR = "/workspace/feudal-watchdog";
const CHECK_SH = path.join(WATCHDOG_DIR, "check.sh");
const WATCHDOG_LOG = path.join(WATCHDOG_DIR, "watchdog.log");
const PID_FILE = path.join(WATCHDOG_DIR, "tunnel.pid");
const TAILSCALE_URL_FILE = path.join(WATCHDOG_DIR, ".tailscale-url");
const EH_PROXY_DIR = "/workspace/eh-proxy";
const GH_PROXY_DIR = "/workspace/github-proxy";
const KG_PROXY_DIR = "/workspace/nijiyome-proxy";
const REDIRECT_URL = "https://feudal.ifree.page/";
const MESH_DEFAULT = "http://100.115.50.86:8080";

let reconnectInFlight = null;

function tunnelUrlPath(projectRoot) {
  return path.join(projectRoot, ".tunnel-url");
}

async function readText(filePath) {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch {
    return "";
  }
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

function isMeshUrl(url) {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.endsWith(".ts.net")) return true;
    const m = /^100\.(\d+)\./.exec(host);
    if (!m) return false;
    const second = Number(m[1]);
    return second >= 64 && second <= 127;
  } catch {
    return false;
  }
}

async function curlLocalOk(port, pathSuffix = "/") {
  try {
    const { stdout } = await execFileAsync(
      "curl",
      ["-s", "-o", "/dev/null", "-w", "%{http_code}", "--max-time", "4", `http://127.0.0.1:${port}${pathSuffix}`],
      { timeout: 6000 },
    );
    const code = String(stdout || "").trim();
    return code === "200" || code === "304" || code === "204";
  } catch {
    return false;
  }
}

async function curlMeshOk(url) {
  if (!url) return false;
  try {
    const { stdout } = await execFileAsync(
      "curl",
      [
        "-s",
        "-o",
        "/dev/null",
        "-w",
        "%{http_code}",
        "--max-time",
        "8",
        `${url.replace(/\/$/, "")}/`,
      ],
      { timeout: 12000 },
    );
    const code = String(stdout || "").trim();
    return code === "200" || code === "304";
  } catch {
    return false;
  }
}

async function readStoredUrl(projectRoot) {
  for (const p of [TAILSCALE_URL_FILE, tunnelUrlPath(projectRoot), path.join(WATCHDOG_DIR, ".tunnel-url")]) {
    const raw = ((await readText(p)).trim().split(/\r?\n/)[0] || "").replace(/\s+/g, "");
    if (isMeshUrl(raw)) return raw.replace(/\/$/, "");
  }
  return MESH_DEFAULT;
}

async function tsIpProxyRunning() {
  try {
    const { stdout } = await execFileAsync(
      "bash",
      ["-c", `pgrep -f 'node .*ts-ip-proxy\\.mjs' | head -n1`],
      { timeout: 5000 },
    );
    const pid = Number(String(stdout || "").trim());
    return Number.isFinite(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

async function ensureVite(projectRoot) {
  if (await curlLocalOk(5173)) return { ok: true, started: false };
  const logFile = "/tmp/feudal-vite.log";
  const child = spawn(
    "bash",
    [
      "-c",
      `cd "${projectRoot}" && setsid npx vite --mode web --port 5173 --strictPort --host 127.0.0.1 </dev/null >>${logFile} 2>&1 &`,
    ],
    { detached: true, stdio: "ignore" },
  );
  child.unref();
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await curlLocalOk(5173)) return { ok: true, started: true };
  }
  return { ok: false, started: true, message: "Vite 5173 未能在约 15s 内就绪" };
}

async function ensureEhProxy() {
  if (await curlLocalOk(8801, "/")) return { ok: true, started: false };
  if (!existsSync(path.join(EH_PROXY_DIR, "eh-proxy.mjs"))) {
    return { ok: false, started: false, message: "缺少 /workspace/eh-proxy" };
  }
  const child = spawn(
    "bash",
    [
      "-c",
      `cd "${EH_PROXY_DIR}" && (test -d node_modules || npm ci --omit=dev) && setsid bash run-forever.sh </dev/null >>/tmp/eh-proxy-forever.log 2>&1 &`,
    ],
    { detached: true, stdio: "ignore" },
  );
  child.unref();
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await curlLocalOk(8801, "/")) return { ok: true, started: true };
  }
  return { ok: false, started: true, message: "eh-proxy 8801 未能在约 10s 内就绪" };
}

async function ensureGithubProxy() {
  if (await curlLocalOk(8802, "/__proxy_health")) return { ok: true, started: false };
  if (!existsSync(path.join(GH_PROXY_DIR, "github-proxy.mjs"))) {
    return { ok: false, started: false, message: "缺少 /workspace/github-proxy" };
  }
  const child = spawn(
    "bash",
    [
      "-c",
      `cd "${GH_PROXY_DIR}" && setsid env PUBLIC_PREFIX=/github-proxy PROXY_PORT=8802 bash run-forever.sh </dev/null >>/tmp/github-proxy-forever.log 2>&1 &`,
    ],
    { detached: true, stdio: "ignore" },
  );
  child.unref();
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await curlLocalOk(8802, "/__proxy_health")) return { ok: true, started: true };
  }
  return { ok: false, started: true, message: "github-proxy 8802 未能在约 10s 内就绪" };
}


async function ensureKaguraProxy() {
  if (await curlLocalOk(8803, "/__proxy_health")) return { ok: true, started: false };
  if (!existsSync(path.join(KG_PROXY_DIR, "nijiyome-proxy.mjs"))) {
    return { ok: false, started: false, message: "缺少 /workspace/nijiyome-proxy" };
  }
  const child = spawn(
    "bash",
    [
      "-c",
      `cd "${KG_PROXY_DIR}" && setsid env PUBLIC_PREFIX=/kagura-proxy PROXY_PORT=8803 bash run-forever.sh </dev/null >>/tmp/nijiyome-proxy-forever.log 2>&1 &`,
    ],
    { detached: true, stdio: "ignore" },
  );
  child.unref();
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await curlLocalOk(8803, "/__proxy_health")) return { ok: true, started: true };
  }
  return { ok: false, started: true, message: "nijiyome-proxy 8803 未能在约 10s 内就绪" };
}

function describeState({ meshOk, proxyPid, viteOk }) {
  if (meshOk && proxyPid && viteOk) return "up";
  if (proxyPid && !meshOk) return "starting_or_stuck";
  if (!proxyPid && meshOk) return "up";
  if (!viteOk) return "local_down";
  return "down";
}

export async function getFeudalTunnelStatus(projectRoot) {
  const meshUrl = await readStoredUrl(projectRoot);
  const [viteOk, ehOk, ghOk, kgOk, proxyPid, meshOk] = await Promise.all([
    curlLocalOk(5173),
    curlLocalOk(8801, "/"),
    curlLocalOk(8802, "/__proxy_health"),
    curlLocalOk(8803, "/__proxy_health"),
    tsIpProxyRunning(),
    meshUrl ? curlMeshOk(meshUrl) : Promise.resolve(false),
  ]);
  const wlog = await readText(WATCHDOG_LOG);
  const state = describeState({ meshOk, proxyPid, viteOk });
  const checkPresent = existsSync(CHECK_SH);

  let hint = "点「续连 / 重开组网」会确保本机 Vite/eh-proxy/github-proxy/kagura-proxy 与 Tailscale 组网代理，再同步 feudal.ifree.page。";
  if (!checkPresent) hint = "缺少 feudal-watchdog/check.sh";
  else if (!viteOk) hint = "本机 Vite(:5173) 未响应；续连时会尝试拉起。";
  else if (state === "up")
    hint =
      "组网正常。手机开好 Tailscale 后打开组网地址。入口 https://feudal.ifree.page/ 仅引导组网；也可在聊天里说「续连」。";
  else if (state === "down" || state === "starting_or_stuck")
    hint =
      "组网异常。可点续连重开。入口 https://feudal.ifree.page/ 仅引导组网；也可在聊天里说「续连」。";

  return {
    ok: state === "up",
    state,
    backend: "tailscale",
    clientRunning: Boolean(proxyPid),
    sharePid: proxyPid || null,
    publicUrl: meshUrl || null,
    publicOk: meshOk,
    redirectUrl: REDIRECT_URL,
    viteOk,
    ehProxyOk: ehOk,
    githubProxyOk: ghOk,
    kaguraProxyOk: kgOk,
    tokenPresent: true,
    checkPresent,
    reconnecting: Boolean(reconnectInFlight),
    logTail: tailLines(wlog, 10),
    hint,
    autoReconnect: false,
  };
}

async function killPublicShares() {
  try {
    await execFileAsync(
      "bash",
      [
        "-c",
        `
for p in /proc/[0-9]*; do
  [ -r "$p/cmdline" ] || continue
  cmd=$(tr '\\0' ' ' < "$p/cmdline" 2>/dev/null || true)
  case "$cmd" in
    *zrok\\ share\\ public*|*zrok2\\ share\\ public*) kill "\${p#/proc/}" 2>/dev/null || true ;;
    *ngrok\\ http*|*bin/ngrok*) kill "\${p#/proc/}" 2>/dev/null || true ;;
    *cloudflared*127.0.0.1:5173*) kill "\${p#/proc/}" 2>/dev/null || true ;;
  esac
done
`,
      ],
      { timeout: 8000 },
    );
  } catch {
    /* ignore */
  }
}

async function runCheckSh({ force = false } = {}) {
  const { stdout, stderr } = await execFileAsync("bash", [CHECK_SH], {
    cwd: WATCHDOG_DIR,
    env: {
      ...process.env,
      PATH: `/home/box/.local/bin:${process.env.PATH || ""}`,
      FORCE: force ? "1" : "0",
    },
    timeout: 120_000,
    maxBuffer: 2 * 1024 * 1024,
    encoding: "utf8",
  });
  return { stdout: String(stdout || ""), stderr: String(stderr || ""), code: 0 };
}

export async function reconnectFeudalTunnel(projectRoot) {
  if (reconnectInFlight) return reconnectInFlight;

  reconnectInFlight = (async () => {
    await killPublicShares();
    const vite = await ensureVite(projectRoot);
    if (!vite.ok) {
      const status = await getFeudalTunnelStatus(projectRoot);
      return { ok: false, message: vite.message || "本机 Vite 未就绪", status, publicUrl: status.publicUrl };
    }
    const eh = await ensureEhProxy();
    const gh = await ensureGithubProxy();
    const kg = await ensureKaguraProxy();
    let scriptResult;
    let exitCode = 0;
    try {
      scriptResult = await runCheckSh({ force: true });
    } catch (err) {
      exitCode = typeof err?.code === "number" ? err.code : 1;
      scriptResult = {
        stdout: err?.stdout ? String(err.stdout) : "",
        stderr: err?.stderr ? String(err.stderr) : err instanceof Error ? err.message : String(err),
      };
    }

    await new Promise((r) => setTimeout(r, 800));
    let status = await getFeudalTunnelStatus(projectRoot);
    if (!status.publicOk || !status.clientRunning) {
      await new Promise((r) => setTimeout(r, 1500));
      status = await getFeudalTunnelStatus(projectRoot);
    }
    const out = `${scriptResult.stdout}\n${scriptResult.stderr}`;
    const m = out.match(/https?:\/\/100\.\d+\.\d+\.\d+:\d+/i);
    const publicUrl =
      (status.publicOk && status.publicUrl) || (m ? m[0] : status.publicUrl) || MESH_DEFAULT;
    const ok = Boolean(status.clientRunning) && (status.publicOk || /OK http:\/\/100\./.test(out));

    let message;
    if (ok) {
      message = `组网就绪: ${publicUrl}`;
      if (eh.started) message += "（已拉起 eh-proxy）";
      if (gh.started) message += "（已拉起 github-proxy）";
      if (kg.started) message += "（已拉起 kagura-proxy）";
      if (vite.started) message += "（已拉起 Vite）";
    } else if (exitCode === 2 || /LOCAL_DOWN/.test(out)) {
      message = "本机 5173 未响应，未能续连。";
    } else {
      message = eh.ok
        ? "续连脚本已执行，但组网代理未就绪，请查看日志或在聊天里说「续连」。"
        : `续连未完成（${eh.message || "eh-proxy 异常"}）。组网 URL: ${publicUrl || "无"}`;
    }

    return {
      ok,
      message,
      publicUrl: publicUrl || null,
      redirectUrl: REDIRECT_URL,
      status,
      logTail: status.logTail,
      ehProxyOk: eh.ok,
      githubProxyOk: gh.ok,
    };
  })();

  try {
    return await reconnectInFlight;
  } finally {
    reconnectInFlight = null;
  }
}
