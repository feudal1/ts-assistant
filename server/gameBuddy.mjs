// game-buddy（陪玩字幕，同级仓库 ../game-buddy）桥接：任务栏「AI 看摄像头」倒计时用。
//   GET  /api/game-buddy/idle-cam  → 透传 game-buddy 8797 /api/idle-cam
//                                     （闲时看一眼：下次时间/剩余秒/游戏在线/正在看）；
//                                     game-buddy 没起 → { ok:true, online:false }，页面显示离线
//   POST /api/game-buddy/idle-look → 往 game-buddy 8796 命令口发 {"cmd":"idle_look"}，立刻看一眼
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
  return false;
}
