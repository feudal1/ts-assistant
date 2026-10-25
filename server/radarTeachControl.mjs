import { spawn } from "node:child_process";
import http from "node:http";

const PORT = 8876;
const ROOT = "E:\\code\\rl-aircraft";
const URL = `http://127.0.0.1:${PORT}/`;

let child = null;
let starting = null;

function probe() {
  return new Promise((resolve) => {
    const req = http.get(`${URL}api/state`, { timeout: 1200 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

function spawnServer() {
  const log = { text: "" };
  const proc = spawn("py", ["-3.12", "scripts/radar_web.py"], {
    cwd: ROOT,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const take = (chunk) => {
    log.text = (log.text + chunk.toString()).slice(-2000);
  };
  proc.stdout?.on("data", take);
  proc.stderr?.on("data", take);
  proc.on("exit", () => {
    if (child === proc) child = null;
  });
  child = proc;
  return log;
}

async function waitUntilUp(log) {
  for (let i = 0; i < 40; i++) {
    if (await probe()) return { ok: true, already: false, url: URL };
    if (child && child.exitCode != null) {
      return { ok: false, message: log.text.trim() || `示教服务退出，代码 ${child.exitCode}` };
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return { ok: false, message: log.text.trim() || "雷达示教服务没有在 8876 起来" };
}

export function startRadarTeach() {
  if (!starting) {
    starting = (async () => {
      if (await probe()) return { ok: true, already: true, url: URL };
      const log = spawnServer();
      return waitUntilUp(log);
    })().finally(() => {
      starting = null;
    });
  }
  return starting;
}

function send(res, status, body) {
  const raw = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(raw);
}

export async function handleRadarTeach(req, res) {
  const path = String(req.url || "").split("?")[0];
  if (path !== "/api/radar-teach/start") return false;
  if (req.method !== "POST") {
    send(res, 405, { ok: false, message: "请用 POST" });
    return true;
  }
  try {
    const result = await startRadarTeach();
    send(res, result.ok ? 200 : 500, result);
  } catch (err) {
    send(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
  }
  return true;
}
