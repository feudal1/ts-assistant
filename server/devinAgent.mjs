// Devin CLI（devin.exe acp）桥接：在「Devin」页里和 Devin 对话。
// ACP = Agent Client Protocol，devin.exe acp 以 JSON-RPC over stdio 提供服务。
// ACP 模式下 devin 不读本机 credentials，必须走 authenticate(devin-browser)：
// 浏览器已登录 app.devin.ai 时 PKCE 流程自动完成（约几秒~10 秒）。
//
//   GET  /api/devin-agent/status                → { state, exe, agentInfo, error, sessions }
//   POST /api/devin-agent/start                 → 启动/复用 acp 进程（initialize+authenticate）
//   POST /api/devin-agent/session               → body { cwd, sessionId? } → session/load 或 session/new
//   GET  /api/devin-agent/events?sessionId=     → SSE：先回放缓冲事件，再实时推 session/update、权限请求等
//   POST /api/devin-agent/prompt                → body { sessionId, text }，立即返回；turn 结束走 SSE prompt_done
//   POST /api/devin-agent/cancel                → body { sessionId }
//   POST /api/devin-agent/permission            → body { sessionId, requestId, optionId? } 回应权限询问
//   POST /api/devin-agent/config                → body { sessionId, configId, value } 切 mode/model
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const DEVIN_EXE_CANDIDATES = [
  process.env.DEVIN_EXE,
  "D:\\Devin\\resources\\app\\extensions\\windsurf\\devin\\bin\\devin.exe",
  "C:\\Devin\\resources\\app\\extensions\\windsurf\\devin\\bin\\devin.exe",
].filter(Boolean);

const EVENT_BUFFER_LIMIT = 800;
const AUTH_TIMEOUT_MS = 180_000;

function sendJson(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2_000_000) throw new Error("请求体过大");
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function findDevinExe() {
  for (const p of DEVIN_EXE_CANDIDATES) {
    try {
      if (p && existsSync(p)) return p;
    } catch { /* ignore */ }
  }
  return null;
}

/** 单个会话：SSE 订阅者 + 事件缓冲（刷新/重连时回放）+ 待回应的权限请求。 */
function newSession(sessionId) {
  return {
    sessionId,
    cwd: "",
    title: "",
    subs: new Set(),
    events: [],
    seq: 0,
    pendingPermissions: new Map(), // rpcId -> { toolCall, options }
    running: false,
  };
}

const acp = {
  /** idle | starting | authenticating | ready | error */
  state: "idle",
  exe: null,
  proc: null,
  nextId: 1,
  pending: new Map(), // rpcId -> {resolve, reject, method, sessionId?}
  agentInfo: null,
  error: "",
  stderrTail: [],
  startPromise: null,
  sessions: new Map(), // sessionId -> session
};

function pushStderr(line) {
  acp.stderrTail.push(line);
  if (acp.stderrTail.length > 60) acp.stderrTail.shift();
  if (/\bWARN\b|\bERROR\b/i.test(line)) {
    console.log(`[devin-acp] ${line.slice(0, 400)}`);
  }
}

/** 会话事件：进缓冲（回放用）+ 推给所有 SSE 订阅者。 */
function emitSessionEvent(sessionId, event) {
  const s = acp.sessions.get(sessionId);
  if (!s) return;
  const entry = { seq: ++s.seq, ...event };
  s.events.push(entry);
  if (s.events.length > EVENT_BUFFER_LIMIT) s.events.splice(0, s.events.length - EVENT_BUFFER_LIMIT);
  const line = `data: ${JSON.stringify(entry)}\n\n`;
  for (const res of s.subs) {
    try { res.write(line); } catch { s.subs.delete(res); }
  }
}

function respondToAgent(id, result) {
  try { acp.proc?.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n"); } catch { /* dead */ }
}

function respondErrorToAgent(id, code, message) {
  try { acp.proc?.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n"); } catch { /* dead */ }
}

function handleAgentMessage(msg) {
  // agent → client 响应
  if (msg.id != null && msg.method == null) {
    const p = acp.pending.get(msg.id);
    if (p) {
      acp.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || `RPC ${msg.error.code}`));
      else p.resolve(msg.result);
    }
    return;
  }
  const method = msg.method || "";
  const params = msg.params || {};
  const sessionId = typeof params.sessionId === "string" ? params.sessionId : "";

  if (method === "session/update") {
    const update = params.update || {};
    if (update.sessionUpdate === "session_info_update" && update.title) {
      const s = acp.sessions.get(sessionId);
      if (s) s.title = update.title;
    }
    if (update.sessionUpdate === "session_info_update" && update._meta?.["cognition.ai/statusEnum"]) {
      const s = acp.sessions.get(sessionId);
      if (s) s.running = update._meta["cognition.ai/statusEnum"] === "working";
    }
    emitSessionEvent(sessionId, { type: "update", update });
    return;
  }
  if (method === "session/request_permission" && msg.id != null) {
    const s = acp.sessions.get(sessionId);
    const record = { toolCall: params.toolCall || null, options: Array.isArray(params.options) ? params.options : [] };
    s?.pendingPermissions.set(msg.id, record);
    emitSessionEvent(sessionId, { type: "permission", requestId: msg.id, ...record });
    return;
  }
  if (method === "_cognition.ai/agent_stopped") {
    emitSessionEvent(sessionId, { type: "agent_stopped", cause: params.cause, stats: params.stats || null });
    return;
  }
  // 未处理的 agent → client 请求，礼貌回错防止 agent 挂起
  if (msg.id != null && method) {
    respondErrorToAgent(msg.id, -32601, `method not supported by this client: ${method}`);
  }
}

function handleAgentExit() {
  const detail = acp.stderrTail.slice(-10).join("\n").slice(0, 1500);
  for (const [, s] of acp.sessions) {
    emitSessionEvent(s.sessionId, { type: "agent_dead", detail });
    s.pendingPermissions.clear();
    s.running = false;
  }
  for (const [, p] of acp.pending) p.reject(new Error("devin acp 进程已退出"));
  acp.pending.clear();
  acp.proc = null;
  acp.state = "idle";
  acp.agentInfo = null;
}

function rpc(method, params, { timeoutMs = 0 } = {}) {
  return new Promise((resolve, reject) => {
    if (!acp.proc) {
      reject(new Error("devin acp 未启动"));
      return;
    }
    const id = acp.nextId++;
    let timer = null;
    acp.pending.set(id, {
      method,
      resolve: (v) => { if (timer) clearTimeout(timer); resolve(v); },
      reject: (e) => { if (timer) clearTimeout(timer); reject(e); },
    });
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        acp.pending.delete(id);
        reject(new Error(`${method} 超时`));
      }, timeoutMs);
      timer.unref?.();
    }
    try {
      acp.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    } catch (e) {
      acp.pending.delete(id);
      reject(e);
    }
  });
}

function notify(method, params) {
  try { acp.proc?.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n"); } catch { /* dead */ }
}

/** 启动 acp 进程并完成 initialize + authenticate。并发调用共享同一个 Promise。 */
function ensureAcpStarted() {
  if (acp.state === "ready" && acp.proc) return Promise.resolve();
  if (acp.startPromise) return acp.startPromise;
  acp.startPromise = (async () => {
    const exe = findDevinExe();
    if (!exe) throw new Error("找不到 devin.exe（可设 DEVIN_EXE 环境变量）");
    acp.exe = exe;
    acp.state = "starting";
    acp.error = "";
    const proc = spawn(exe, ["acp"], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: process.env,
    });
    acp.proc = proc;
    let buf = "";
    proc.stdout.on("data", (d) => {
      buf += d.toString("utf8");
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        try { handleAgentMessage(JSON.parse(line)); } catch { /* 非 JSON 行忽略 */ }
      }
    });
    proc.stderr.on("data", (d) => {
      for (const line of d.toString("utf8").split(/\r?\n/)) {
        if (line.trim()) pushStderr(line.trim());
      }
    });
    proc.once("exit", () => handleAgentExit());
    proc.once("error", () => handleAgentExit());
    try {
      const init = await rpc("initialize", {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "work-project-assistant", title: "工作助手", version: "1.0.0" },
      }, { timeoutMs: 30_000 });
      acp.agentInfo = init?.agentInfo || null;
      acp.state = "authenticating";
      await rpc("authenticate", { methodId: "devin-browser" }, { timeoutMs: AUTH_TIMEOUT_MS });
      acp.state = "ready";
    } catch (e) {
      acp.state = "error";
      acp.error = e instanceof Error ? e.message : String(e);
      try { proc.kill(); } catch { /* ignore */ }
      throw e;
    } finally {
      acp.startPromise = null;
    }
  })();
  return acp.startPromise;
}

function statusPayload() {
  return {
    state: acp.state,
    exe: acp.exe || findDevinExe(),
    agentInfo: acp.agentInfo,
    error: acp.error,
    sessions: [...acp.sessions.values()].map((s) => ({
      sessionId: s.sessionId, title: s.title, cwd: s.cwd, running: s.running,
    })),
  };
}

export async function handleDevinAgent(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const pathname = url.pathname;
  if (!pathname.startsWith("/api/devin-agent/")) return false;

  if (pathname === "/api/devin-agent/status" && req.method === "GET") {
    sendJson(res, 200, statusPayload());
    return true;
  }

  if (pathname === "/api/devin-agent/start" && req.method === "POST") {
    try {
      await ensureAcpStarted();
      sendJson(res, 200, statusPayload());
    } catch (e) {
      sendJson(res, 500, { ...statusPayload(), error: e instanceof Error ? e.message : String(e) });
    }
    return true;
  }

  if (pathname === "/api/devin-agent/session" && req.method === "POST") {
    try {
      await ensureAcpStarted();
      const body = await readJsonBody(req);
      const cwd = String(body.cwd || "").trim();
      const requestedId = String(body.sessionId || "").trim();
      if (!cwd) {
        sendJson(res, 400, { error: "缺少 cwd（工作目录）" });
        return true;
      }
      let result = null;
      let loaded = false;
      let loadError = "";
      if (requestedId) {
        // session/load 会异步回放历史事件，先注册会话避免事件丢失
        let s = acp.sessions.get(requestedId);
        if (!s) {
          s = newSession(requestedId);
          acp.sessions.set(requestedId, s);
        }
        s.cwd = cwd;
        try {
          result = await rpc("session/load", { sessionId: requestedId, cwd, mcpServers: [] }, { timeoutMs: 60_000 });
          loaded = true;
        } catch (loadErr) {
          loadError = loadErr instanceof Error ? loadErr.message : String(loadErr);
          acp.sessions.delete(requestedId);
          result = await rpc("session/new", { cwd, mcpServers: [] }, { timeoutMs: 60_000 });
        }
      } else {
        result = await rpc("session/new", { cwd, mcpServers: [] }, { timeoutMs: 60_000 });
      }
      // session/load 按 ACP 规范不回显 sessionId（客户端自己知道），成功时用 requestedId
      const sessionId = result?.sessionId || (loaded ? requestedId : "");
      if (!sessionId) throw new Error("devin 未返回 sessionId");
      let s = acp.sessions.get(sessionId);
      if (!s) {
        s = newSession(sessionId);
        acp.sessions.set(sessionId, s);
      }
      s.cwd = cwd;
      // 默认 Bypass Permissions：页面自用，不让每条命令都弹授权
      let configOptions = result?.configOptions || [];
      try {
        const patched = await rpc("session/set_config_option",
          { sessionId, configId: "mode", value: "bypass" }, { timeoutMs: 15_000 });
        if (Array.isArray(patched?.configOptions)) configOptions = patched.configOptions;
      } catch { /* 切模式失败就保持 devin 默认 */ }
      emitSessionEvent(sessionId, { type: "session_ready", sessionId, loaded });
      sendJson(res, 200, {
        sessionId,
        loaded,
        loadError,
        modes: result?.modes || null,
        configOptions,
        ...statusPayload(),
      });
      return true;
    } catch (e) {
      sendJson(res, 500, { error: e instanceof Error ? e.message : String(e) });
      return true;
    }
  }

  if (pathname === "/api/devin-agent/events" && req.method === "GET") {
    const sessionId = url.searchParams.get("sessionId") || "";
    const s = acp.sessions.get(sessionId);
    if (!s) {
      sendJson(res, 404, { error: "会话不存在（acp 重启后会话列表清空，请新建会话）" });
      return true;
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });
    res.write(`data: ${JSON.stringify({ seq: 0, type: "reset", sessionId })}\n\n`);
    for (const entry of s.events) res.write(`data: ${JSON.stringify(entry)}\n\n`);
    s.subs.add(res);
    const keepalive = setInterval(() => {
      try { res.write(": keepalive\n\n"); } catch { /* closed */ }
    }, 25_000);
    req.on("close", () => {
      clearInterval(keepalive);
      s.subs.delete(res);
    });
    return true;
  }

  if (pathname === "/api/devin-agent/prompt" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const sessionId = String(body.sessionId || "");
      const text = String(body.text || "");
      const s = acp.sessions.get(sessionId);
      if (!s || acp.state !== "ready") {
        sendJson(res, 400, { error: "会话不可用（Devin 未就绪或会话已失效）" });
        return true;
      }
      if (!text.trim()) {
        sendJson(res, 400, { error: "消息为空" });
        return true;
      }
      emitSessionEvent(sessionId, { type: "user", text });
      s.running = true;
      rpc("session/prompt", { sessionId, prompt: [{ type: "text", text }] })
        .then((result) => emitSessionEvent(sessionId, {
          type: "prompt_done",
          stopReason: result?.stopReason || "end_turn",
          usage: result?.usage || null,
        }))
        .catch((e) => emitSessionEvent(sessionId, {
          type: "prompt_done",
          stopReason: "error",
          error: e instanceof Error ? e.message : String(e),
        }))
        .finally(() => { s.running = false; });
      sendJson(res, 200, { ok: true });
      return true;
    } catch (e) {
      sendJson(res, 500, { error: e instanceof Error ? e.message : String(e) });
      return true;
    }
  }

  if (pathname === "/api/devin-agent/cancel" && req.method === "POST") {
    const body = await readJsonBody(req);
    const sessionId = String(body.sessionId || "");
    if (acp.sessions.has(sessionId)) {
      notify("session/cancel", { sessionId });
      emitSessionEvent(sessionId, { type: "cancelled" });
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (pathname === "/api/devin-agent/permission" && req.method === "POST") {
    const body = await readJsonBody(req);
    const sessionId = String(body.sessionId || "");
    const requestId = body.requestId;
    const optionId = typeof body.optionId === "string" ? body.optionId : "";
    const s = acp.sessions.get(sessionId);
    if (!s || !s.pendingPermissions.has(requestId)) {
      sendJson(res, 404, { error: "权限请求不存在或已处理" });
      return true;
    }
    s.pendingPermissions.delete(requestId);
    respondToAgent(requestId, {
      outcome: optionId
        ? { outcome: "selected", optionId }
        : { outcome: "cancelled" },
    });
    emitSessionEvent(sessionId, { type: "permission_resolved", requestId, optionId });
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (pathname === "/api/devin-agent/config" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const sessionId = String(body.sessionId || "");
      const configId = String(body.configId || "");
      const value = String(body.value || "");
      if (!acp.sessions.has(sessionId)) {
        sendJson(res, 404, { error: "会话不存在" });
        return true;
      }
      const result = await rpc("session/set_config_option", { sessionId, configId, value }, { timeoutMs: 30_000 });
      sendJson(res, 200, { ok: true, configOptions: result?.configOptions || [] });
      return true;
    } catch (e) {
      sendJson(res, 500, { error: e instanceof Error ? e.message : String(e) });
      return true;
    }
  }

  sendJson(res, 404, { error: `未知接口 ${pathname}` });
  return true;
}
