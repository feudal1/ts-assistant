import { promises as fs } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 蜘蛛机器人页面 → 树莓派舵机代理。
 * 页面调 /api/hexabot/*，本模块转发到树莓派上 firmware/hexabot/pi_servo_agent.py
 * （默认 http://<pi>:8770）。树莓派地址存 .local/hexabot-pi.json，页面也可按请求传。
 */

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG_PATH = path.join(PROJECT_ROOT, ".local", "hexabot-pi.json");
const DEFAULT_PROFILE_PATH = path.join(PROJECT_ROOT, "firmware", "hexabot", "default-profile.json");
const DEFAULT_PI_PORT = 8770;
const AGENT_TIMEOUT_MS = 5000;

let cachedConfig = null;

function sendJson(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 256 * 1024) {
        reject(new Error("请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new Error("请求体不是合法 JSON"));
      }
    });
    req.on("error", reject);
  });
}

function validHost(value) {
  const host = String(value || "").trim();
  if (!host || host.length > 64) return "";
  if (!/^[A-Za-z0-9._-]+$/.test(host)) return "";
  return host;
}

function validPort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PI_PORT;
}

async function loadDefaultServoProfile() {
  try {
    const raw = JSON.parse(await fs.readFile(DEFAULT_PROFILE_PATH, "utf8"));
    return raw?.servo && typeof raw.servo === "object" ? raw.servo : null;
  } catch {
    return null;
  }
}

export async function readHexabotConfig() {
  if (cachedConfig) return cachedConfig;
  try {
    const raw = JSON.parse(await fs.readFile(CONFIG_PATH, "utf8"));
    cachedConfig = {
      host: validHost(raw.host) || "",
      port: validPort(raw.port),
      servo: raw.servo && typeof raw.servo === "object" ? raw.servo : await loadDefaultServoProfile(),
    };
  } catch {
    cachedConfig = { host: "", port: DEFAULT_PI_PORT, servo: await loadDefaultServoProfile() };
  }
  return cachedConfig;
}

async function writeHexabotConfig(next) {
  const current = cachedConfig || await readHexabotConfig();
  cachedConfig = {
    host: validHost(next.host) || current.host || "",
    port: validPort(next.port ?? current.port),
    servo: next.servo !== undefined ? next.servo : (current.servo || null),
  };
  await fs.mkdir(path.dirname(CONFIG_PATH), { recursive: true });
  await fs.writeFile(CONFIG_PATH, JSON.stringify(cachedConfig, null, 2), "utf8");
  return cachedConfig;
}

function targetFrom(req, config) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const host = validHost(url.searchParams.get("host")) || config.host;
  const port = validPort(url.searchParams.get("port") || config.port);
  return { host, port };
}

/** 把底层错误翻成人话：socket hang up 这类“端口通但没回话”最容易被误读成断网。 */
function friendlyAgentError(error, host, port) {
  const code = (error && error.code) || "";
  const message = error instanceof Error ? error.message : String(error);
  if (code === "ECONNREFUSED") return new Error(`树莓派 ${host}:${port} 拒绝连接（舵机代理没跑？）`);
  if (code === "EHOSTUNREACH" || code === "ENETUNREACH") return new Error(`树莓派 ${host} 不可达`);
  if (code === "ECONNRESET" || code === "EPIPE" || /socket hang up/i.test(message)) {
    return new Error(
      `${host}:${port} 端口能连上，但代理没回数据就断开了（socket hang up）：` +
        "树莓派上跑的舵机代理多半是旧版本或进程卡死，重新部署一次（python scripts/deploy-hexabot-pi.py --host " +
        `${host}）或重启 hexabot-servo 服务`,
    );
  }
  if (code === "ETIMEDOUT" || /超时|timeout/i.test(message)) {
    return new Error(`连接 ${host}:${port} 超时（树莓派 WiFi 抖动 / 代理卡住）`);
  }
  return error instanceof Error ? error : new Error(message);
}

function agentRequestOnce({ host, port, method, pathname, body, timeoutMs = AGENT_TIMEOUT_MS }) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const request = http.request(
      {
        host,
        port,
        method,
        path: pathname,
        timeout: timeoutMs,
        // 不复用连接：树莓派那边重启/关掉空闲连接时，keep-alive 池里的死 socket 会报 socket hang up。
        agent: false,
        headers: {
          Accept: "application/json",
          ...(payload ? { "Content-Type": "application/json", "Content-Length": payload.length } : {}),
        },
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = text ? JSON.parse(text) : {};
          } catch {
            return reject(new Error(`树莓派返回的不是 JSON（HTTP ${response.statusCode}）`));
          }
          if (response.statusCode >= 400) {
            const reason = json?.message || `HTTP ${response.statusCode}`;
            return reject(new Error(String(reason)));
          }
          resolve(json);
        });
      },
    );
    request.on("timeout", () => request.destroy(new Error(`连接 ${host}:${port} 超时`)));
    request.on("error", (error) => reject(error));
    if (payload) request.write(payload);
    request.end();
  });
}

/**
 * 带一次静默重试的请求：连接被对端重置（socket hang up）时换新连接再来一次。
 * 树莓派重启、WiFi 抖动都只丢一条连接，不该直接判「连不上」。
 */
async function agentRequest(options) {
  const { host, port } = options;
  let last = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await agentRequestOnce(options);
    } catch (error) {
      last = error;
      const code = (error && error.code) || "";
      if (attempt === 0 && (code === "ECONNRESET" || code === "EPIPE")) continue;
      break;
    }
  }
  throw friendlyAgentError(last, host, port);
}

function probePort(host, port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

async function discover(port) {
  const prefixes = new Set();
  const config = await readHexabotConfig();
  const collect = (host) => {
    const match = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(host || "");
    if (!match) return;
    const [a, b] = match[1].split(".").map(Number);
    // 回环、APIPA 169.254.x.x（蓝牙/虚拟网卡常挂这种地址）、Tailscale 100.64/10 都不是树莓派所在局域网，
    // 每多扫一个 /24 就多等几秒，而且会让页面误以为局域网没扫完。
    if (a === 0 || a === 127 || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)) return;
    prefixes.add(match[1]);
  };
  collect(config.host);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === "IPv4" && !entry.internal) collect(entry.address);
    }
  }
  const hosts = [];
  for (const prefix of prefixes) {
    for (let last = 1; last <= 254; last += 1) hosts.push(`${prefix}.${last}`);
  }
  const found = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < hosts.length) {
      const host = hosts[cursor++];
      if (await probePort(host, port)) found.push(host);
    }
  };
  await Promise.all(Array.from({ length: Math.min(64, hosts.length) }, worker));
  const devices = [];
  const broken = [];
  await Promise.all(
    found.map(async (host) => {
      try {
        const info = await agentRequest({ host, port, method: "GET", pathname: "/info", timeoutMs: 3000 });
        if (!info?.ok) return;
        // /info 通了不算数：旧版代理能回 /info，读状态却直接断连。再验一次 /status 才好判断。
        try {
          await agentRequest({ host, port, method: "GET", pathname: "/status?ids=1", timeoutMs: 6000 });
          devices.push({ host, port, info });
        } catch (error) {
          broken.push({ host, port, error: error instanceof Error ? error.message : String(error) });
        }
      } catch {
        /* 端口开着但不是舵机代理 */
      }
    }),
  );
  const byHost = (a, b) => a.host.localeCompare(b.host, undefined, { numeric: true });
  devices.sort(byHost);
  broken.sort(byHost);
  return { devices, broken };
}

export async function handleHexabot(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const pathname = url.pathname;
  if (!pathname.startsWith("/api/hexabot")) return false;

  const route = pathname.slice("/api/hexabot".length) || "/";
  try {
    if (route === "/profile" || route === "/profile/") {
      const current = await readHexabotConfig();
      if (req.method === "GET") {
        sendJson(res, 200, { servo: current.servo || null });
        return true;
      }
      if (req.method === "PUT" || req.method === "POST") {
        const body = await readBody(req);
        const servo = body.servo && typeof body.servo === "object" ? body.servo : null;
        const saved = await writeHexabotConfig({ ...current, servo });
        sendJson(res, 200, { servo: saved.servo || null });
        return true;
      }
      sendJson(res, 405, { message: "只支持 GET/PUT" });
      return true;
    }

    if (route === "/config" || route === "/config/") {
      if (req.method === "GET") {
        sendJson(res, 200, await readHexabotConfig());
        return true;
      }
      if (req.method === "PUT" || req.method === "POST") {
        const body = await readBody(req);
        sendJson(res, 200, await writeHexabotConfig(body));
        return true;
      }
      sendJson(res, 405, { message: "只支持 GET/PUT" });
      return true;
    }

    if (route === "/discover" || route === "/discover/") {
      if (req.method !== "POST") {
        sendJson(res, 405, { message: "只支持 POST" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const port = validPort(body.port || (await readHexabotConfig()).port);
      const scan = await discover(port);
      sendJson(res, 200, { port, devices: scan.devices, broken: scan.broken });
      return true;
    }

    const config = await readHexabotConfig();
    const target = targetFrom(req, config);
    if (!target.host) {
      sendJson(res, 400, { message: "还没有配置树莓派地址：在页面填写后点「连接」，或先运行 scripts/deploy-hexabot-pi.py" });
      return true;
    }

    // 逐项体检：哪一步断的，说清楚（页面连不上时自动带上这段结论）。
    if (route === "/diag" || route === "/diag/") {
      if (req.method !== "GET") {
        sendJson(res, 405, { message: "只支持 GET" });
        return true;
      }
      const report = { host: target.host, port: target.port, info: null, status: null, problems: [] };
      try {
        report.info = await agentRequest({ ...target, method: "GET", pathname: "/info", timeoutMs: 4000 });
      } catch (error) {
        report.problems.push(`/info：${error instanceof Error ? error.message : String(error)}`);
      }
      if (report.info) {
        try {
          report.status = await agentRequest({ ...target, method: "GET", pathname: "/status?ids=1", timeoutMs: 8000 });
        } catch (error) {
          report.problems.push(`/status：${error instanceof Error ? error.message : String(error)}`);
        }
      }
      sendJson(res, 200, report);
      return true;
    }

    if (route === "/status" || route === "/status/") {
      if (req.method !== "GET") {
        sendJson(res, 405, { message: "只支持 GET" });
        return true;
      }
      const query = url.searchParams.get("ids");
      const suffix = query ? `?ids=${encodeURIComponent(query)}` : "";
      const data = await agentRequest({ ...target, method: "GET", pathname: `/status${suffix}`, timeoutMs: 8000 });
      sendJson(res, 200, { ...data, host: target.host, port: target.port });
      return true;
    }

    if (route === "/move" || route === "/move/" || route === "/unload" || route === "/unload/" || route === "/scan" || route === "/scan/") {
      if (req.method !== "POST") {
        sendJson(res, 405, { message: "只支持 POST" });
        return true;
      }
      const body = await readBody(req);
      if (route === "/move" || route === "/move/") {
        const items = Array.isArray(body.items) ? body.items : [];
        if (!items.length) {
          sendJson(res, 400, { message: "items 不能为空" });
          return true;
        }
        if (items.length > 24) {
          sendJson(res, 400, { message: "一次最多 24 路舵机" });
          return true;
        }
        const clean = [];
        for (const row of items) {
          const id = Number(row.id);
          const pos = Number(row.pos);
          if (!Number.isInteger(id) || id < 1 || id > 253) {
            sendJson(res, 400, { message: `舵机 ID 不合法：${row.id}` });
            return true;
          }
          if (!Number.isFinite(pos) || pos < 0 || pos > 1000) {
            sendJson(res, 400, { message: `舵机 ${id} 位置必须在 0..1000` });
            return true;
          }
          clean.push({ id, pos: Math.round(pos) });
        }
        const data = await agentRequest({
          ...target,
          method: "POST",
          pathname: "/move",
          body: { items: clean, ms: body.ms },
          timeoutMs: 4000,
        });
        sendJson(res, 200, { ...data, host: target.host, port: target.port });
        return true;
      }
      if (route === "/scan" || route === "/scan/") {
        const data = await agentRequest({
          ...target,
          method: "POST",
          pathname: "/scan",
          body: { ids: body.ids },
          timeoutMs: 20000,
        });
        sendJson(res, 200, { ...data, host: target.host, port: target.port });
        return true;
      }
      const data = await agentRequest({
        ...target,
        method: "POST",
        pathname: "/unload",
        body: { ids: body.ids },
        timeoutMs: 6000,
      });
      sendJson(res, 200, { ...data, host: target.host, port: target.port });
      return true;
    }

    sendJson(res, 404, { message: `未知的舵机接口：${route}` });
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sendJson(res, 502, { message });
    return true;
  }
}
