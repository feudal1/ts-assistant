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

export async function readHexabotConfig() {
  if (cachedConfig) return cachedConfig;
  try {
    const raw = JSON.parse(await fs.readFile(CONFIG_PATH, "utf8"));
    cachedConfig = {
      host: validHost(raw.host) || "",
      port: validPort(raw.port),
    };
  } catch {
    cachedConfig = { host: "", port: DEFAULT_PI_PORT };
  }
  return cachedConfig;
}

async function writeHexabotConfig(next) {
  cachedConfig = {
    host: validHost(next.host) || "",
    port: validPort(next.port),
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

function agentRequest({ host, port, method, pathname, body, timeoutMs = AGENT_TIMEOUT_MS }) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const request = http.request(
      {
        host,
        port,
        method,
        path: pathname,
        timeout: timeoutMs,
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
    request.on("error", (error) => {
      if (error.code === "ECONNREFUSED") reject(new Error(`树莓派 ${host}:${port} 拒绝连接（舵机代理没跑？）`));
      else if (error.code === "EHOSTUNREACH" || error.code === "ENETUNREACH") reject(new Error(`树莓派 ${host} 不可达`));
      else reject(error);
    });
    if (payload) request.write(payload);
    request.end();
  });
}

function probePort(host, port, timeoutMs = 320) {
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
    if (match) prefixes.add(match[1]);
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
  const results = [];
  await Promise.all(
    found.map(async (host) => {
      try {
        const info = await agentRequest({ host, port, method: "GET", pathname: "/info", timeoutMs: 1200 });
        if (info?.ok) results.push({ host, port, info });
      } catch {
        /* 端口开着但不是舵机代理 */
      }
    }),
  );
  results.sort((a, b) => a.host.localeCompare(b.host, undefined, { numeric: true }));
  return results;
}

export async function handleHexabot(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const pathname = url.pathname;
  if (!pathname.startsWith("/api/hexabot")) return false;

  const route = pathname.slice("/api/hexabot".length) || "/";
  try {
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
      const devices = await discover(port);
      sendJson(res, 200, { port, devices });
      return true;
    }

    const config = await readHexabotConfig();
    const target = targetFrom(req, config);
    if (!target.host) {
      sendJson(res, 400, { message: "还没有配置树莓派地址：在页面填写后点「连接」，或先运行 scripts/deploy-hexabot-pi.py" });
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
