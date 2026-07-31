import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { request as httpRequest } from "node:http";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pingBridge(baseUrl, timeoutMs = 4000) {
  const raw = JSON.stringify({ action: "ping" });
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const target = new URL(`${String(baseUrl ?? "").replace(/\/$/, "")}/`);
    const port =
      target.port ||
      (target.protocol === "https:" ? "443" : target.protocol === "http:" ? "80" : "");
    const opt = {
      hostname: target.hostname,
      port: port ? Number(port) : 80,
      path: "/",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(raw, "utf8")),
      },
      timeout: timeoutMs,
    };
    const preq = httpRequest(opt, (pres) => {
      const out = [];
      pres.on("data", (c) => out.push(c));
      pres.on("end", () => {
        try {
          const parsed = JSON.parse(Buffer.concat(out).toString("utf8"));
          finish(parsed?.success === true);
        } catch {
          finish(false);
        }
      });
    });
    preq.on("error", () => finish(false));
    preq.on("timeout", () => {
      preq.destroy();
      finish(false);
    });
    preq.write(raw);
    preq.end();
  });
}

async function runLaunchScript(scriptName) {
  const scriptPath = path.join(REPO_ROOT, ".vscode", "scripts", scriptName);
  if (!existsSync(scriptPath)) {
    throw new Error(`启动脚本不存在: ${scriptPath}`);
  }
  await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
    { windowsHide: true, timeout: 120_000 },
  );
}

async function ensureBridge({
  bridgeUrl,
  launchScript,
  label,
  waitTimeoutMs = 180_000,
  /** false：只探测桥，不拉起宿主进程（TS 助手打开时不应自动开 SolidWorks） */
  autoLaunch = true,
}) {
  if (await pingBridge(bridgeUrl)) {
    return { ok: true, launched: false };
  }
  if (!autoLaunch) {
    return {
      ok: false,
      launched: false,
      message: `${label} 桥不可用（未自动启动；请先打开软件并加载插件，或点「打开 SolidWorks」）`,
    };
  }
  if (process.platform !== "win32") {
    return { ok: false, launched: false, message: `${label} 桥不可用（非 Windows）` };
  }

  try {
    console.log(`[ensure-bridge] ${label} 桥不可用，正在启动对应软件…`);
    await runLaunchScript(launchScript);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(`[ensure-bridge] 启动 ${label} 失败: ${detail}`);
  }

  const deadline = Date.now() + waitTimeoutMs;
  while (Date.now() < deadline) {
    if (await pingBridge(bridgeUrl)) {
      console.log(`[ensure-bridge] ${label} 桥已就绪`);
      return { ok: true, launched: true };
    }
    await sleep(2000);
  }

  return {
    ok: false,
    launched: true,
    message: `${label} 桥在 ${Math.round(waitTimeoutMs / 1000)}s 内未就绪，请确认插件已加载`,
  };
}

export function ensureSwBridge(options = {}) {
  const bridgeUrl =
    options.bridgeUrl ||
    process.env.SW_PLUGIN_BRIDGE_URL ||
    "http://127.0.0.1:8789";
  // SolidWorks 默认不自动启动：右侧日志轮询 get_plugin_host_info 会走到这里，
  // 若 autoLaunch 为 true，打开 TS 助手就会把 SLDWORKS.exe 拉起来。
  // 需要时请用户手动「打开 SolidWorks」，或显式传 autoLaunch: true。
  const autoLaunch =
    options.autoLaunch === true ||
    process.env.SW_BRIDGE_AUTO_LAUNCH === "1";
  return ensureBridge({
    bridgeUrl,
    launchScript: "launch-solidworks.ps1",
    label: "SolidWorks",
    waitTimeoutMs: options.waitTimeoutMs ?? 180_000,
    autoLaunch,
  });
}

export function ensureCadBridge(options = {}) {
  const bridgeUrl =
    options.bridgeUrl || process.env.CAD_BRIDGE_URL || "http://127.0.0.1:8792";
  return ensureBridge({
    bridgeUrl,
    launchScript: "launch-autocad.ps1",
    label: "AutoCAD",
    waitTimeoutMs: options.waitTimeoutMs ?? 180_000,
  });
}

export function ensurePtoolsBridge(options = {}) {
  const bridgeUrl =
    options.bridgeUrl || process.env.PTOOLS_BRIDGE_URL || "http://127.0.0.1:8790";
  return ensureBridge({
    bridgeUrl,
    launchScript: "start-ptools-bridge.ps1",
    label: "ptools",
    waitTimeoutMs: options.waitTimeoutMs ?? 30_000,
  });
}

export { pingBridge };
