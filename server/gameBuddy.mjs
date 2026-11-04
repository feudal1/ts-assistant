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
//   GET  /api/game-buddy/chat-history → 透传 game-buddy 8797 /api/chat-history?source=&limit=
//                                      （对话正本 chat_history.jsonl；GTA陪玩页带 source=gta5-story 只看
//                                       GTA 线，2026-11-04 前的旧行没标 source，过滤后不出现）
// 正本在 game-buddy/app/main.py（_idle_cam_status / _push_server）；这里只做转发，不存状态。
import net from "node:net";

const GB_PAGE_PORT = 8797; // autoshots 记录页 + /api/idle-cam
const GB_PUSH_PORT = 8796; // 推字幕/命令口（收完整段再解析：发完要关写端）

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

export async function handleGameBuddy(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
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
