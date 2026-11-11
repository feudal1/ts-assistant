// game-buddy（陪玩字幕，同级仓库 ../game-buddy）桥接：任务栏「AI 看摄像头」倒计时 +「AI陪玩」开关用。
//   GET  /api/game-buddy/idle-cam  → 透传 game-buddy 8797 /api/idle-cam
//                                     （闲时看一眼：下次时间/剩余秒/游戏在线/正在看；
//                                      ai_buddy 总开关；auto_* 游戏内巡视自适应间隔/下次时间/上轮看没看到人）；
//                                     game-buddy 没起 → { ok:true, online:false }，页面显示离线
//   POST /api/game-buddy/idle-look → 往 game-buddy 8796 命令口发 {"cmd":"idle_look"}，立刻看一眼
//   POST /api/game-buddy/ai-buddy  → body {on:boolean} → 8796 {"cmd":"ai_buddy","on":...}，AI陪玩开/关
//                                     （关 = 不主动说话：游戏内巡视 + 闲时看一眼都停，热键照常）
//   POST /api/game-buddy/activity  → body {level} → 8796 {"cmd":"activity","level":...}，活跃度挡位
//                                     （high/medium/low = 把节奏夹进挡位区间；摄像头第一次看到/没看到人
//                                      时 game-buddy 自动切到中挡，2026-11-03 全距 auto 挡已移除）
//   POST /api/game-buddy/start     → 陪玩程序没在跑（8796 连不上）就拉起 ../game-buddy/start-on-boot.ps1
//                                     （和开机任务同一入口，顺带起 gsv-lite）；在跑直接 200 online:true
//   POST /api/game-buddy/stop      → 8796 {"cmd":"quit"}，进程级停止（与 ai_buddy 开关/息屏暂停不冲突）
//   GET  /api/game-buddy/chat-history → 透传 game-buddy 8797 /api/chat-history?source=&limit=
//                                      （对话正本 chat_history.jsonl；GTA陪玩页带 source=gta5-story 只看
//                                       GTA 线，2026-11-04 前的旧行没标 source，过滤后不出现）
// 正本在 game-buddy/app/main.py（_idle_cam_status / _push_server）；这里只做转发，不存状态。
import net from "node:net";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const GB_PAGE_PORT = 8797; // autoshots 记录页 + /api/idle-cam
const GB_PUSH_PORT = 8796; // 推字幕/命令口（收完整段再解析：发完要关写端）
// 同级仓库 ../game-buddy：start-on-boot.ps1 是启动正本（顺带起 gsv-lite TTS）
const GB_REPO = fileURLToPath(new URL("../../game-buddy", import.meta.url));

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
    if (size > 1_000_000) throw new Error("请求体过大");
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

async function fetchIdleCamStatus() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1500);
  try {
    const r = await fetch(`http://127.0.0.1:${GB_PAGE_PORT}/api/idle-cam`, { signal: ctrl.signal });
    if (!r.ok) return { ok: true, online: false, message: `game-buddy HTTP ${r.status}` };
    const data = await r.json();
    return { ok: true, online: true, ...data };
  } catch (error) {
    return { ok: true, online: false, message: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchChatHistory(params) {
  const qs = new URLSearchParams();
  if (params.get("source")) qs.set("source", params.get("source"));
  if (params.get("limit")) qs.set("limit", params.get("limit"));
  const query = qs.toString();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    const r = await fetch(
      `http://127.0.0.1:${GB_PAGE_PORT}/api/chat-history${query ? `?${query}` : ""}`,
      { signal: ctrl.signal },
    );
    if (!r.ok) return { ok: true, online: false, entries: [], message: `game-buddy HTTP ${r.status}` };
    const entries = await r.json();
    return { ok: true, online: true, entries: Array.isArray(entries) ? entries : [] };
  } catch (error) {
    return { ok: true, online: false, entries: [], message: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

/** 往 8796 发一条命令；game-buddy 读到对端关闭才解析，所以 end() 而不是 write()。 */
function pushGameBuddyCommand(payload) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: "127.0.0.1", port: GB_PUSH_PORT });
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error("连接 game-buddy 8796 超时"));
    }, 2000);
    sock.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    sock.once("connect", () => {
      sock.end(JSON.stringify(payload), "utf8", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  });
}

/** 8796 命令口能不能连上 = game-buddy 进程在不在跑（空连接对端解析为空文本，无副作用）。 */
function pushPortAlive(timeoutMs = 800) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: "127.0.0.1", port: GB_PUSH_PORT });
    const done = (ok) => {
      clearTimeout(timer);
      sock.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    sock.once("error", () => done(false));
    sock.once("connect", () => done(true));
  });
}

export async function handleGameBuddy(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname === "/api/game-buddy/start" && req.method === "POST") {
    // 任务栏「陪玩程序」启动键：和开机任务同一入口（start-on-boot.ps1，顺带起 gsv-lite 8791）
    if (await pushPortAlive()) {
      sendJson(res, 200, { ok: true, online: true, message: "game-buddy 已在跑" });
      return true;
    }
    const script = join(GB_REPO, "start-on-boot.ps1");
    if (!existsSync(script)) {
      sendJson(res, 500, { ok: false, message: `找不到 ${script}` });
      return true;
    }
    try {
      // windowsHide = CREATE_NO_WINDOW（真不分配控制台）；不能加 detached:true——
      // Windows 下 detached = DETACHED_PROCESS，powershell/conhost 这类控制台
      // 程序没控制台会秒退、脚本根本不跑（2026-11-11 实测）。unref 让 node 不等它
      const child = spawn(
        "powershell",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script],
        { cwd: GB_REPO, stdio: "ignore", windowsHide: true },
      );
      child.unref();
      sendJson(res, 200, { ok: true, online: false, message: "已拉起 game-buddy（几秒后徽章亮起）" });
    } catch (error) {
      sendJson(res, 500, { ok: false, message: error instanceof Error ? error.message : String(error) });
    }
    return true;
  }
  if (url.pathname === "/api/game-buddy/stop" && req.method === "POST") {
    // 任务栏「陪玩程序」停止键：8796 {"cmd":"quit"} → 主线程 destroy 优雅退出
    try {
      await pushGameBuddyCommand({ cmd: "quit" });
      sendJson(res, 200, { ok: true, message: "已让 game-buddy 退出" });
    } catch (error) {
      sendJson(res, 503, {
        ok: false,
        message: `game-buddy 不在线（${error instanceof Error ? error.message : String(error)}）`,
      });
    }
    return true;
  }
  if (url.pathname === "/api/game-buddy/idle-cam" && req.method === "GET") {
    sendJson(res, 200, await fetchIdleCamStatus());
    return true;
  }
  if (url.pathname === "/api/game-buddy/chat-history" && req.method === "GET") {
    sendJson(res, 200, await fetchChatHistory(url.searchParams));
    return true;
  }
  if (url.pathname === "/api/game-buddy/idle-look" && req.method === "POST") {
    try {
      await pushGameBuddyCommand({ cmd: "idle_look" });
      sendJson(res, 200, { ok: true, message: "已让 AI 用摄像头看一眼" });
    } catch (error) {
      sendJson(res, 503, {
        ok: false,
        message: `game-buddy 不在线（${error instanceof Error ? error.message : String(error)}）`,
      });
    }
    return true;
  }
  if (url.pathname === "/api/game-buddy/ai-buddy" && req.method === "POST") {
    let on;
    try {
      const body = await readJsonBody(req);
      if (typeof body?.on !== "boolean") throw new Error("缺少 on（true/false）");
      on = body.on;
    } catch (error) {
      sendJson(res, 400, { ok: false, message: error instanceof Error ? error.message : String(error) });
      return true;
    }
    try {
      await pushGameBuddyCommand({ cmd: "ai_buddy", on });
      sendJson(res, 200, { ok: true, on, message: on ? "AI陪玩已开启" : "AI陪玩已关闭" });
    } catch (error) {
      sendJson(res, 503, {
        ok: false,
        message: `game-buddy 不在线（${error instanceof Error ? error.message : String(error)}）`,
      });
    }
    return true;
  }
  if (url.pathname === "/api/game-buddy/activity" && req.method === "POST") {
    let level;
    try {
      const body = await readJsonBody(req);
      level = String(body?.level ?? "").trim().toLowerCase();
      if (!["high", "medium", "low"].includes(level)) throw new Error("level 只能是 high/medium/low（全距 auto 挡已移除）");
    } catch (error) {
      sendJson(res, 400, { ok: false, message: error instanceof Error ? error.message : String(error) });
      return true;
    }
    try {
      await pushGameBuddyCommand({ cmd: "activity", level });
      sendJson(res, 200, { ok: true, level, message: `活跃度挡位已调到 ${level}` });
    } catch (error) {
      sendJson(res, 503, {
        ok: false,
        message: `game-buddy 不在线（${error instanceof Error ? error.message : String(error)}）`,
      });
    }
    return true;
  }
  return false;
}
