// Grok Build / Cursor Agent CLI（agent acp）桥接：在「Build」页里对话。
// ACP = Agent Client Protocol，agent acp 以 JSON-RPC over stdio 提供服务。
// 认证走 authenticate(cursor_login)；也可预设 GROK_BUILD_API_KEY / CURSOR_API_KEY。
// 本机 CLI 通常在 %LOCALAPPDATA%\cursor-agent（与桌面 Cursor/Grok Build 同源）。
//
//   GET  /api/build-agent/status                → { state, exe, agentInfo, error, sessions, launcher }
//   POST /api/build-agent/start                 → 启动/复用 acp 进程（initialize+authenticate）
//   POST /api/build-agent/session               → body { cwd, sessionId? } → session/load 或 session/new
//   GET  /api/build-agent/events?sessionId=     → SSE：先回放缓冲事件，再实时推 session/update、权限请求等
//   POST /api/build-agent/prompt                → body { sessionId, text }，立即返回；turn 结束走 SSE prompt_done
//   POST /api/build-agent/cancel                → body { sessionId }
//   POST /api/build-agent/permission            → body { sessionId, requestId, optionId? } 回应权限询问
//   POST /api/build-agent/config                → body { sessionId, configId, value } 切 mode/model
//   POST /api/build-agent/ask-answer            → body { sessionId, requestId, outcome } 回应 cursor/ask_question
//   POST /api/build-agent/plan-answer           → body { sessionId, requestId, outcome } 回应 cursor/create_plan
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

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

function versionKey(name) {
  return (name.match(/\d+/g) ?? []).map((n) => n.padStart(3, "0")).join("-");
}

/** 解析本机 Grok Build / Cursor Agent CLI：返回 { file, args, label } 或 null。 */
function findBuildAgentLauncher() {
  const homeOverride = process.env.BUILD_AGENT_HOME || process.env.CHAT_LITE_CURSOR_HOME || process.env.CURSOR_AGENT_HOME;
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const homes = [
    homeOverride,
    path.join(localApp, "cursor-agent"),
    path.join(localApp, "Programs", "cursor", "resources", "app", "bin"),
    path.join(localApp, "Programs", "Cursor", "resources", "app", "bin"),
    path.join(localApp, "Programs", "GrokBuild", "resources", "app", "bin"),
    path.join(localApp, "Programs", "Build", "resources", "app", "bin"),
    "D:\\cursor\\resources\\app\\bin",
  ].filter(Boolean);

  for (const home of homes) {
    try {
      if (!home || !existsSync(home)) continue;
      // node.exe + index.js（cursor-agent 布局）
      const directIndex = path.join(home, "index.js");
      const directNode = path.join(home, "node.exe");
      if (existsSync(directNode) && existsSync(directIndex)) {
        return { file: directNode, args: [directIndex, "acp"], label: home };
      }
      const versionsDir = path.join(home, "versions");
      if (existsSync(versionsDir)) {
        const versionRe = /^\d{4}\.\d{1,2}\.\d{1,2}(?:-\d{2}-\d{2}-\d{2})?-[a-f0-9]+$/;
        let best = null;
        let bestKey = "";
        for (const name of readdirSync(versionsDir)) {
          if (!versionRe.test(name)) continue;
          const key = versionKey(name);
          if (key > bestKey) {
            bestKey = key;
            best = name;
          }
        }
        if (best) {
          const versionDir = path.join(versionsDir, best);
          const nodeExe = path.join(versionDir, "node.exe");
          const indexJs = path.join(versionDir, "index.js");
          if (existsSync(nodeExe) && existsSync(indexJs)) {
            return { file: nodeExe, args: [indexJs, "acp"], label: `${home} @ ${best}` };
          }
        }
      }
      // agent.exe / cursor-agent.exe
      for (const exeName of ["agent.exe", "cursor-agent.exe", "agent.cmd"]) {
        const exe = path.join(home, exeName);
        if (existsSync(exe)) {
          return { file: exe, args: ["acp"], label: exe };
        }
      }
    } catch {
      /* ignore */
    }
  }

  // 显式指定可执行文件
  const exeOverride = process.env.BUILD_AGENT_EXE || process.env.CURSOR_AGENT_EXE;
  if (exeOverride && existsSync(exeOverride)) {
    return { file: exeOverride, args: ["acp"], label: exeOverride };
  }
  return null;
}

function newSession(sessionId) {
  return {
    sessionId,
    cwd: "",
    title: "",
    subs: new Set(),
    events: [],
    seq: 0,
    pendingPermissions: new Map(),
    pendingAsks: new Map(),
    pendingPlans: new Map(),
    running: false,
  };
}

const acp = {
  state: "idle",
  exe: null,
  launcherLabel: "",
  proc: null,
  nextId: 1,
  pending: new Map(),
  agentInfo: null,
  authMethods: [],
  error: "",
  stderrTail: [],
  startPromise: null,
  sessions: new Map(),
};

function pushStderr(line) {
  acp.stderrTail.push(line);
  if (acp.stderrTail.length > 60) acp.stderrTail.shift();
  if (/\bWARN\b|\bERROR\b/i.test(line)) {
    console.log(`[build-acp] ${line.slice(0, 400)}`);
  }
}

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
  if (method === "cursor/ask_question" && msg.id != null) {
    const s = acp.sessions.get(sessionId);
    const record = {
      toolCallId: params.toolCallId,
      title: params.title || "需要回答",
      questions: Array.isArray(params.questions) ? params.questions : [],
    };
    s?.pendingAsks.set(msg.id, record);
    emitSessionEvent(sessionId, { type: "ask_question", requestId: msg.id, ...record });
    return;
  }
  if (method === "cursor/create_plan" && msg.id != null) {
    const s = acp.sessions.get(sessionId);
    const record = {
      toolCallId: params.toolCallId,
      name: params.name || "",
      overview: params.overview || "",
      plan: params.plan || "",
    };
    s?.pendingPlans.set(msg.id, record);
    emitSessionEvent(sessionId, { type: "create_plan", requestId: msg.id, ...record });
    return;
  }
  if (method === "cursor/update_todos" || method === "cursor/task" || method === "cursor/generate_image") {
    emitSessionEvent(sessionId || [...acp.sessions.keys()][0] || "", { type: "cursor_notify", method, params });
    if (msg.id != null) respondToAgent(msg.id, {});
    return;
  }
  if (msg.id != null && method) {
    respondErrorToAgent(msg.id, -32601, `method not supported by this client: ${method}`);
  }
}

function handleAgentExit() {
  const detail = acp.stderrTail.slice(-10).join("\n").slice(0, 1500);
  for (const [, s] of acp.sessions) {
    emitSessionEvent(s.sessionId, { type: "agent_dead", detail });
    s.pendingPermissions.clear();
    s.pendingAsks.clear();
    s.pendingPlans.clear();
    s.running = false;
  }
  for (const [, p] of acp.pending) p.reject(new Error("build acp 进程已退出"));
  acp.pending.clear();
  acp.proc = null;
  acp.state = "idle";
  acp.agentInfo = null;
}

function rpc(method, params, { timeoutMs = 0 } = {}) {
  return new Promise((resolve, reject) => {
    if (!acp.proc) {
      reject(new Error("build acp 未启动"));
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

function ensureAcpStarted() {
  if (acp.state === "ready" && acp.proc) return Promise.resolve();
  if (acp.startPromise) return acp.startPromise;
  acp.startPromise = (async () => {
    const launcher = findBuildAgentLauncher();
    if (!launcher) {
      throw new Error("找不到 Grok Build / Cursor Agent CLI（%LOCALAPPDATA%\\cursor-agent），可用 BUILD_AGENT_HOME 或 BUILD_AGENT_EXE 指定");
    }
    acp.exe = launcher.file;
    acp.launcherLabel = launcher.label;
    acp.state = "starting";
    acp.error = "";
    const proc = spawn(launcher.file, launcher.args, {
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
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
          _meta: { parameterizedModelPicker: true },
        },
        clientInfo: { name: "work-project-assistant-build", title: "Build 控制页", version: "1.0.0" },
      }, { timeoutMs: 30_000 });
      acp.agentInfo = init?.agentInfo || null;
      acp.authMethods = Array.isArray(init?.authMethods) ? init.authMethods : [];
      acp.state = "authenticating";
      const methods = acp.authMethods;
      const prefer =
        methods.find((m) => (m?.id || m?.methodId) === "cursor_login") ||
        methods[0];
      const methodId = prefer?.id || prefer?.methodId || "cursor_login";
      try {
        await rpc("authenticate", { methodId }, { timeoutMs: AUTH_TIMEOUT_MS });
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : String(authErr);
        const hasKey = Boolean(process.env.GROK_BUILD_API_KEY || process.env.CURSOR_API_KEY || process.env.CURSOR_AUTH_TOKEN);
        // 已登录 / 不需要再认证 / 已有 API Key 时继续；其它错误抛出
        if (!hasKey && !/already|not required|no auth|authenticated/i.test(msg)) {
          throw authErr;
        }
        console.log(`[build-acp] authenticate 跳过：${msg.slice(0, 200)}`);
      }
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
  const launcher = findBuildAgentLauncher();
  return {
    state: acp.state,
    exe: acp.exe || launcher?.file || null,
    launcher: acp.launcherLabel || launcher?.label || null,
    agentInfo: acp.agentInfo,
    error: acp.error,
    sessions: [...acp.sessions.values()].map((s) => ({
      sessionId: s.sessionId, title: s.title, cwd: s.cwd, running: s.running,
    })),
  };
}

export async function handleBuildAgent(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const pathname = url.pathname;
  if (!pathname.startsWith("/api/build-agent/")) return false;

  if (pathname === "/api/build-agent/status" && req.method === "GET") {
    sendJson(res, 200, statusPayload());
    return true;
  }

  if (pathname === "/api/build-agent/start" && req.method === "POST") {
    try {
      await ensureAcpStarted();
      sendJson(res, 200, statusPayload());
    } catch (e) {
      sendJson(res, 500, { ...statusPayload(), error: e instanceof Error ? e.message : String(e) });
    }
    return true;
  }

  if (pathname === "/api/build-agent/session" && req.method === "POST") {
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
      if (requestedId) {
        let s = acp.sessions.get(requestedId);
        if (!s) {
          s = newSession(requestedId);
          acp.sessions.set(requestedId, s);
        }
        s.cwd = cwd;
        try {
          result = await rpc("session/load", { sessionId: requestedId, cwd, mcpServers: [] }, { timeoutMs: 60_000 });
          loaded = true;
        } catch {
          acp.sessions.delete(requestedId);
          result = await rpc("session/new", { cwd, mcpServers: [] }, { timeoutMs: 60_000 });
        }
      } else {
        result = await rpc("session/new", { cwd, mcpServers: [] }, { timeoutMs: 60_000 });
      }
      const sessionId = result?.sessionId || (loaded ? requestedId : "");
      if (!sessionId) throw new Error("Build Agent 未返回 sessionId");
      let s = acp.sessions.get(sessionId);
      if (!s) {
        s = newSession(sessionId);
        acp.sessions.set(sessionId, s);
      }
      s.cwd = cwd;
      let configOptions = result?.configOptions || [];
      // 默认 agent 模式（可写可读）；失败则保持默认
      try {
        const patched = await rpc("session/set_config_option",
          { sessionId, configId: "mode", value: "agent" }, { timeoutMs: 15_000 });
        if (Array.isArray(patched?.configOptions)) configOptions = patched.configOptions;
      } catch { /* 切模式失败就保持默认 */ }
      emitSessionEvent(sessionId, { type: "session_ready", sessionId, loaded });
      sendJson(res, 200, {
        sessionId,
        loaded,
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

  if (pathname === "/api/build-agent/events" && req.method === "GET") {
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

  if (pathname === "/api/build-agent/prompt" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const sessionId = String(body.sessionId || "");
      const text = String(body.text || "");
      const s = acp.sessions.get(sessionId);
      if (!s || acp.state !== "ready") {
        sendJson(res, 400, { error: "会话不可用（Build Agent 未就绪或会话已失效）" });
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

  if (pathname === "/api/build-agent/cancel" && req.method === "POST") {
    const body = await readJsonBody(req);
    const sessionId = String(body.sessionId || "");
    if (acp.sessions.has(sessionId)) {
      notify("session/cancel", { sessionId });
      emitSessionEvent(sessionId, { type: "cancelled" });
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (pathname === "/api/build-agent/permission" && req.method === "POST") {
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

  if (pathname === "/api/build-agent/ask-answer" && req.method === "POST") {
    const body = await readJsonBody(req);
    const sessionId = String(body.sessionId || "");
    const requestId = body.requestId;
    const s = acp.sessions.get(sessionId);
    if (!s || !s.pendingAsks.has(requestId)) {
      sendJson(res, 404, { error: "提问不存在或已处理" });
      return true;
    }
    s.pendingAsks.delete(requestId);
    const outcome = body.outcome || { outcome: "cancelled" };
    respondToAgent(requestId, { outcome });
    emitSessionEvent(sessionId, { type: "ask_resolved", requestId, outcome });
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (pathname === "/api/build-agent/plan-answer" && req.method === "POST") {
    const body = await readJsonBody(req);
    const sessionId = String(body.sessionId || "");
    const requestId = body.requestId;
    const s = acp.sessions.get(sessionId);
    if (!s || !s.pendingPlans.has(requestId)) {
      sendJson(res, 404, { error: "计划确认不存在或已处理" });
      return true;
    }
    s.pendingPlans.delete(requestId);
    const outcome = body.outcome || { outcome: "cancelled" };
    respondToAgent(requestId, { outcome });
    emitSessionEvent(sessionId, { type: "plan_resolved", requestId, outcome });
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (pathname === "/api/build-agent/config" && req.method === "POST") {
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
