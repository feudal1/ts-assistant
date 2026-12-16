// game-buddy（陪玩字幕，同级仓库 ../game-buddy）桥接：任务栏「AI 看摄像头」倒计时 +「AI陪玩」开关用。
//   GET  /api/game-buddy/idle-cam  → 透传 game-buddy 8797 /api/idle-cam
//                                     （闲时看一眼：下次时间/剩余秒/游戏在线/正在看；
//                                      ai_buddy 总开关；auto_* 游戏内巡视自适应间隔/下次时间/上轮看没看到人）；
//                                     game-buddy 没起 → { ok:true, online:false }，页面显示离线
//   POST /api/game-buddy/idle-look → 往 game-buddy 8796 命令口发 {"cmd":"idle_look"}，立刻看一眼
//   POST /api/game-buddy/ai-buddy  → body {on:boolean} → 8796 {"cmd":"ai_buddy","on":...}，AI陪玩开/关
//                                     （关 = 不主动说话：游戏内巡视 + 闲时看一眼都停，热键照常）
//   POST /api/game-buddy/chat-input → 8796 {"cmd":"chat_input"}，弹 game-buddy 对话窗（= Ctrl+Alt+G）
//   POST /api/game-buddy/activity  → body {level} → 8796 {"cmd":"activity","level":...}，活跃度挡位
//                                     （high/medium/low = 把节奏夹进挡位区间；摄像头第一次看到/没看到人
//                                      时 game-buddy 自动切到中挡，2026-11-03 全距 auto 挡已移除）
//   POST /api/game-buddy/start     → 8796 连不上时拉起 start-on-boot.ps1（--boot，主动节奏默认关）
//   POST /api/game-buddy/stop      → 8796 {"cmd":"quit"} 停主进程（任务栏「AI陪玩」只切 ai_buddy，不停进程）
//   POST /api/game-buddy/restart   → 先 quit 等 8796 真关掉，再走 start-on-boot.ps1 拉起（改完陪玩代码一键生效）
//   GET  /api/game-buddy/chat-history → 透传 game-buddy 8797 /api/chat-history?source=&limit=
//                                      （对话正本 chat_history.jsonl；GTA陪玩页带 source=gta5-story 只看
//                                       GTA 线，2026-11-04 前的旧行没标 source，过滤后不出现）
//   GET  /api/game-buddy/mobile/events?since= → SSE 透传 8797（陪玩手机 APK 实时字幕/历史）
//   GET  /api/game-buddy/mobile/poll?since=&wait= → 长轮询兜底
//   GET  /api/game-buddy/mobile/audio/<id> → WAV 透传（手机播津风语音）
//   GET  /context · /api/context-monitor[/<id>] → 陪玩上下文监控（8797 只绑 127，这里给局域网入口；
//                                    接口去掉 CORS 头，仍只让同源页面读）
//   GET  /game-buddy-context/ → 同一页面（相对路径版，可被手机/反代直接打开）
// 正本在 game-buddy/app/main.py（_idle_cam_status / _push_server）；这里只做转发，不存状态。
import net from "node:net";
import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const GB_PAGE_PORT = 8797; // autoshots 记录页 + /api/idle-cam
const GB_PUSH_PORT = 8796; // 推字幕/命令口（收完整段再解析：发完要关写端）
const GB_AIPED_PORT = 8809; // 游戏人物「身体」HTTP 口 /aiped/state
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

async function forwardAipedState(body, port = GB_AIPED_PORT) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 75_000);
  try {
    const upstream = await fetch(`http://127.0.0.1:${port}/aiped/state`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(body ?? {}),
      signal: ctrl.signal,
    });
    const text = await upstream.text();
    let data;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    if (!upstream.ok) {
      return {
        status: 502,
        body: { ok: false, online: true, message: `game-buddy aiped HTTP ${upstream.status}`, detail: text.slice(0, 500) },
      };
    }
    return { status: 200, body: { ok: true, online: true, ...(data && typeof data === "object" ? data : {}) } };
  } catch (error) {
    return {
      status: 503,
      body: { ok: false, online: false, message: error instanceof Error ? error.message : String(error) },
    };
  } finally {
    clearTimeout(timer);
  }
}

function pipeUpstreamGet(req, res, upstreamPath, contentTypeHint) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120_000);
  fetch(`http://127.0.0.1:${GB_PAGE_PORT}${upstreamPath}`, { signal: ctrl.signal })
    .then(async (r) => {
      clearTimeout(timer);
      if (!r.ok) {
        sendJson(res, r.status === 404 ? 404 : 502, { ok: false, message: `game-buddy HTTP ${r.status}` });
        return;
      }
      const ct = r.headers.get("content-type") || contentTypeHint || "application/octet-stream";
      res.writeHead(200, {
        "Content-Type": ct,
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      });
      if (!r.body) {
        res.end();
        return;
      }
      const reader = r.body.getReader();
      const pump = async () => {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(Buffer.from(value));
        }
        res.end();
      };
      pump().catch(() => {
        try {
          res.end();
        } catch {
          /* client gone */
        }
      });
    })
    .catch((error) => {
      clearTimeout(timer);
      sendJson(res, 503, {
        ok: false,
        online: false,
        message: error instanceof Error ? error.message : String(error),
      });
    });
}

/** 同源反代（不追加 Access-Control-Allow-Origin）：上下文监控接口只让同源页面读。 */
function pipeUpstreamGetSameOrigin(res, upstreamPath, contentTypeHint) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30_000);
  fetch(`http://127.0.0.1:${GB_PAGE_PORT}${upstreamPath}`, { signal: ctrl.signal })
    .then(async (r) => {
      clearTimeout(timer);
      if (!r.ok) {
        res.writeHead(r.status === 404 ? 404 : 502, {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(`game-buddy HTTP ${r.status}`);
        return;
      }
      const ct = r.headers.get("content-type") || contentTypeHint || "application/octet-stream";
      res.writeHead(200, { "Content-Type": ct, "Cache-Control": "no-store" });
      if (!r.body) {
        res.end();
        return;
      }
      const reader = r.body.getReader();
      const pump = async () => {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(Buffer.from(value));
        }
        res.end();
      };
      pump().catch(() => {
        try {
          res.end();
        } catch {
          /* client gone */
        }
      });
    })
    .catch((error) => {
      clearTimeout(timer);
      try {
        res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
        res.end(`game-buddy 离线：${error instanceof Error ? error.message : String(error)}`);
      } catch {
        /* client gone */
      }
    });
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

// ---------------------------------------------------------------------------
// 游戏进程看守（2026-11-14，用户拍板）：检测到受支持的游戏在跑就自动拉起
// game-buddy，游戏全部退出后看守自动把它关掉。任务栏 start/stop 只管闲时——
// 游戏里按 stop 立刻退出并且本局不再自动拉起（尊重手动指令）；手动启动的
// 实例（不是看守拉起的）游戏退出后照常留着。
// 进程名匹配列表即「game-buddy 认识的游戏」：Sifu / GTA5传承版 / FiveM /
// L4D2 / MHW。新增支持的游戏往这里加一行。

const GAME_PROCESS_PATTERNS = [
  /^sifu-win64-shipping\.exe$/i,
  /^gta5_enhanced(_be)?\.exe$/i,
  /^gta5\.exe$/i,
  /^fivem.*\.exe$/i,
  /^left4dead2\.exe$/i,
  /^monsterhunterworld\.exe$/i,
  /^re4\.exe$/i,
];

// Sifu 专属侧车：游戏内 dsound.dll 只读写 %TEMP%\GameBuddySifu 的文件，
// sifu_bridge.py 负责 state.json -> 8809 /aiped/state、commands.json <- 大脑。
// 没有它 AI 指令永远到不了游戏（"让它打打不了"），game-buddy 也收不到心跳
// 会误判没游戏、走闲时截屏——边打游戏边全屏截图就是"很卡"。所以它必须跟
// Sifu 进程同生共死，而不是跟 game-buddy。
const SIFU_PROCESS_NAME = "sifu-win64-shipping.exe";
const SIFU_BRIDGE_SCRIPT = fileURLToPath(
  new URL("../../game-dev/sifu/bridge/sifu_bridge.py", import.meta.url),
);
const SIFU_BRIDGE_CHECK_MS = 60000; // 游戏进行中每分钟确认桥还活着，避免进程拉起抖动

const WATCH_INTERVAL_MS = 8000;
// FeudalWorld 是浏览器游戏，没有可枚举进程；前端心跳经本代理转发时登记在这里。
// 一次 aiped LLM 请求最长可能约 75 秒，活跃窗口必须覆盖这个间隙。
const FEUDALWORLD_ACTIVE_MS = 90_000;

let feudalworldHeartbeatAt = 0;
let watchGameRunning = false;
let watchAutoStarted = false;
let watchSuppressed = false;
let watchTimer = null;
let sifuBridgeSeen = false;
let sifuBridgeCheckedAt = 0;

function noteFeudalWorldHeartbeat() {
  feudalworldHeartbeatAt = Date.now();
}

function feudalworldActive() {
  return Date.now() - feudalworldHeartbeatAt <= FEUDALWORLD_ACTIVE_MS;
}

/** 枚举当前进程名集合；失败返回 null（保持原状，绝不能当成"没游戏"误杀）。 */
function listRunningProcessNames() {
  return new Promise((resolve) => {
    execFile(
      "tasklist",
      ["/FO", "CSV", "/NH"],
      { timeout: 8000, windowsHide: true },
      (error, stdout) => {
        if (error) return resolve(null);
        const names = new Set();
        for (const line of String(stdout).split(/\r?\n/)) {
          const m = /^"([^"]+)"/.exec(line.trim());
          if (m) names.add(m[1].toLowerCase());
        }
        resolve(names);
      },
    );
  });
}

/** 和开机任务同一入口（start-on-boot.ps1，顺带起 gsv-lite 8791）。 */
function startGameBuddyProcess() {
  const script = join(GB_REPO, "start-on-boot.ps1");
  if (!existsSync(script)) return false;
  // windowsHide = CREATE_NO_WINDOW；不能加 detached:true（Windows 下 =
  // DETACHED_PROCESS，powershell 没控制台秒退、脚本根本不跑，实测踩过）。
  const child = spawn(
    "powershell",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script],
    { cwd: GB_REPO, stdio: "ignore", windowsHide: true },
  );
  child.unref();
  return true;
}

/** 按命令行找 sifu_bridge.py 进程 PID（不依赖本进程 spawn 句柄，重启后也能找回）。 */
function findSifuBridgePids() {
  return new Promise((resolve) => {
    execFile(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        "(Get-CimInstance Win32_Process -Filter \"Name like 'python%'\" | " +
          "Where-Object { $_.CommandLine -match 'sifu_bridge' } | " +
          "Select-Object -ExpandProperty ProcessId) -join ','",
      ],
      { timeout: 8000, windowsHide: true },
      (error, stdout) => {
        if (error) return resolve([]);
        resolve(
          String(stdout)
            .split(",")
            .map((s) => parseInt(s.trim(), 10))
            .filter((n) => Number.isInteger(n) && n > 0),
        );
      },
    );
  });
}

function startSifuBridge() {
  if (!existsSync(SIFU_BRIDGE_SCRIPT)) return false;
  // pythonw：纯后台轮询进程，stdio 全丢；不要 detached（同上的 CREATE_NO_WINDOW 坑）。
  const child = spawn("pythonw", [SIFU_BRIDGE_SCRIPT], {
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  return true;
}

async function stopSifuBridge() {
  const pids = await findSifuBridgePids();
  for (const pid of pids) {
    execFile("taskkill", ["/PID", String(pid), "/F"], { windowsHide: true }, () => {});
  }
  return pids.length;
}

async function gameBuddyWatchTick() {
  const names = await listRunningProcessNames();
  if (names === null) return;
  let game = false;
  for (const name of names) {
    for (const re of GAME_PROCESS_PATTERNS) {
      if (re.test(name)) {
        game = true;
        break;
      }
    }
    if (game) break;
  }
  if (feudalworldActive()) game = true;

  if (!game) {
    watchSuppressed = false;
    if (sifuBridgeSeen) {
      sifuBridgeSeen = false;
      const killed = await stopSifuBridge();
      if (killed > 0) console.log(`[game-buddy-watch] Sifu 已退出 -> 已停 sifu_bridge x${killed}`);
    }
    if (watchGameRunning && watchAutoStarted) {
      watchAutoStarted = false;
      try {
        await pushGameBuddyCommand({ cmd: "quit" });
        console.log("[game-buddy-watch] 游戏已退出 -> 已让 game-buddy 退出");
      } catch {
        /* 已死/已退，无需处理 */
      }
    }
    watchGameRunning = false;
    return;
  }

  if (names.has(SIFU_PROCESS_NAME)) {
    const now = Date.now();
    if (!sifuBridgeSeen || now - sifuBridgeCheckedAt > SIFU_BRIDGE_CHECK_MS) {
      sifuBridgeCheckedAt = now;
      const pids = await findSifuBridgePids();
      if (pids.length === 0 && startSifuBridge()) {
        console.log("[game-buddy-watch] Sifu 在跑 -> 已拉起 sifu_bridge");
      }
    }
    sifuBridgeSeen = true;
  } else if (sifuBridgeSeen) {
    sifuBridgeSeen = false;
    const killed = await stopSifuBridge();
    if (killed > 0) console.log(`[game-buddy-watch] Sifu 已退出 -> 已停 sifu_bridge x${killed}`);
  }

  watchGameRunning = true;
  if (watchSuppressed) return;
  if (await pushPortAlive()) return; // 已在跑（手动或看守拉起都算）
  if (startGameBuddyProcess()) {
    watchAutoStarted = true;
    console.log("[game-buddy-watch] 检测到游戏进程 -> 已拉起 game-buddy");
  }
}

// ---------------------------------------------------------------------------
// Ctrl+Alt+G 离线热键桩（game-buddy/app/hotkey_stub.py）：陪玩没跑时接管
// Ctrl+Alt+G——按下拉起 app/history_viewer.py 只读历史窗（不启动陪玩服务，
// 8802 单实例再按回前台）；陪玩在线时桩不抢键（本体 hotkey_loop 每 5 秒
// 重试抢回），过渡期桩还占着键时按下转发 8796 {"cmd":"chat_input"} 弹真对话窗。
const GB_HOTKEY_STUB = join(GB_REPO, "app", "hotkey_stub.py");
let stubChild = null;
let stubTimer = null;

function spawnHotkeyStub() {
  if (!existsSync(GB_HOTKEY_STUB)) return false;
  const child = spawn("pythonw", [GB_HOTKEY_STUB], {
    cwd: GB_REPO,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  stubChild = child;
  const forget = () => {
    if (stubChild === child) stubChild = null;
  };
  // 退出码 0 = 命名互斥被旧实例拿着（chat-proxy 重启重拉场景），不告警；
  // 崩溃退出也等下一轮 ensure 补拉，这里只管清引用
  child.on("exit", forget);
  child.on("error", forget);
  return true;
}

/** chat-proxy 启动时调用一次：常驻离线热键桩，每分钟确认还活着。 */
export function startGameBuddyHotkeyStub() {
  if (stubTimer) return;
  spawnHotkeyStub();
  stubTimer = setInterval(() => {
    if (!stubChild) spawnHotkeyStub();
  }, 60_000);
  stubTimer.unref();
}

// ---------------------------------------------------------------------------
// Devin/四足爬楼常驻看守（game-buddy/app/devinwatch.py）：陪玩本体按游戏生命周期
// 起停，训练看守却要 7x24；所以由 chat-proxy 常驻拉起轻量 pythonw 进程。
// 看守本体与 game-buddy 内嵌线程用命名互斥协调，只有一方轮询；事件能连上 8796
// 时推给陪玩字幕/语音，陪玩不在线也照常自动呼叫 Devin。
const GB_DEVINWATCH = join(GB_REPO, "app", "devinwatch.py");
let devinWatchChild = null;
let devinWatchTimer = null;

function gameBuddyDevinWatchEnabled() {
  try {
    const cfgPath = join(GB_REPO, "app", "config.json");
    if (!existsSync(cfgPath)) return true;
    const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
    return Boolean((cfg.devin_watch || {}).enabled ?? true);
  } catch {
    return true;
  }
}

function spawnDevinWatch() {
  if (!gameBuddyDevinWatchEnabled()) return false;
  if (!existsSync(GB_DEVINWATCH)) return false;
  const child = spawn("pythonw", [GB_DEVINWATCH], {
    cwd: join(GB_REPO, "app"),
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  devinWatchChild = child;
  const forget = () => {
    if (devinWatchChild === child) devinWatchChild = null;
  };
  child.on("exit", forget);
  child.on("error", forget);
  return true;
}

/** chat-proxy 启动时调用一次：常驻 Devin/爬楼训练看守，每分钟确认还活着。 */
export function startGameBuddyDevinWatch() {
  if (!gameBuddyDevinWatchEnabled()) return;
  if (devinWatchTimer) return;
  spawnDevinWatch();
  devinWatchTimer = setInterval(() => {
    if (!devinWatchChild) spawnDevinWatch();
  }, 60_000);
  devinWatchTimer.unref();
}

async function gameBuddyChatReady() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1200);
  try {
    const r = await fetch(`http://127.0.0.1:${GB_PAGE_PORT}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: "{}",
      signal: ctrl.signal,
    });
    return r.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function ensureGameBuddyForChat(timeoutMs = 15000) {
  if (await gameBuddyChatReady()) return { ok: true, online: true, started: false };
  if (!(await pushPortAlive())) {
    if (!startGameBuddyProcess()) {
      return { ok: false, online: false, message: `找不到 game-buddy 启动脚本（${GB_REPO}）` };
    }
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await waitMs(500);
    if (await gameBuddyChatReady()) return { ok: true, online: true, started: true };
  }
  return { ok: false, online: false, message: "game-buddy 已拉起但聊天接口还没准备好" };
}

/** 任务栏 stop 键点下时通知看守：游戏里手动关 = 本局不再自动拉起。 */
export function noteGameBuddyUserStop() {
  if (watchGameRunning) {
    watchSuppressed = true;
    watchAutoStarted = false;
  }
}

/** chat-proxy 启动时拉起陪玩主进程（8796）；不带 ai_buddy，与开机任务同一入口 --boot。 */
export async function ensureGameBuddyMainProcess() {
  if (await pushPortAlive()) return;
  if (startGameBuddyProcess()) {
    console.log("[game-buddy] 已拉起陪玩主进程（主动节奏默认关，任务栏「AI陪玩」可开）");
  }
}

/** chat-proxy 启动时调用一次；进程生命周期跟随 8787。 */
export function startGameBuddyWatcher() {
  if (watchTimer) return;
  void gameBuddyWatchTick();
  watchTimer = setInterval(() => void gameBuddyWatchTick(), WATCH_INTERVAL_MS);
  watchTimer.unref();
}

export async function handleGameBuddy(req, res, options = {}) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  // 陪玩上下文监控的局域网入口（手机/平板）：页面在 /game-buddy-context/，
  // 页面内用相对 fetch → /game-buddy-context/api/context-monitor[...]，
  // 反代到只绑 127.0.0.1 的 game-buddy 8797；手机直连不到 8797。
  if (req.method === "GET" && url.pathname === "/game-buddy-context") {
    res.writeHead(302, { Location: "/game-buddy-context/", "Cache-Control": "no-store" });
    res.end();
    return true;
  }
  if (req.method === "GET" && url.pathname === "/game-buddy-context/") {
    pipeUpstreamGetSameOrigin(res, "/context", "text/html; charset=utf-8");
    return true;
  }
  if (req.method === "GET" && url.pathname.startsWith("/game-buddy-context/api/context-monitor")) {
    pipeUpstreamGetSameOrigin(
      res,
      url.pathname.slice("/game-buddy-context".length) + url.search,
      "application/json; charset=utf-8",
    );
    return true;
  }
  // 短入口 http://<电脑IP>:8787/context ：页面仍按同源 /api/context-monitor 取数。
  // 上下文监控接口保持只让同源页面读：全局 /api/* 的 CORS 头在这里摘掉。
  if (req.method === "GET" && url.pathname === "/context") {
    pipeUpstreamGetSameOrigin(res, "/context", "text/html; charset=utf-8");
    return true;
  }
  if (
    req.method === "GET" &&
    (url.pathname === "/api/context-monitor" || url.pathname.startsWith("/api/context-monitor/"))
  ) {
    res.removeHeader("Access-Control-Allow-Origin");
    pipeUpstreamGetSameOrigin(res, url.pathname + url.search, "application/json; charset=utf-8");
    return true;
  }
  if (url.pathname === "/api/game-buddy/aiped-state" && req.method === "POST") {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      sendJson(res, 400, { ok: false, message: error instanceof Error ? error.message : String(error) });
      return true;
    }
    if (body?.context?.source === "feudalworld") noteFeudalWorldHeartbeat();
    const result = await forwardAipedState(body, options.aipedPort);
    if (body?.context?.source === "feudalworld") noteFeudalWorldHeartbeat();
    sendJson(res, result.status, result.body);
    return true;
  }
  if (url.pathname === "/api/game-buddy/start" && req.method === "POST") {
    // QQ/聊天桥等兜底拉起：和开机任务同一入口（start-on-boot.ps1 --boot，顺带起 gsv-lite 8791）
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
      startGameBuddyProcess();
      sendJson(res, 200, { ok: true, online: false, message: "已拉起 game-buddy（几秒后徽章亮起）" });
    } catch (error) {
      sendJson(res, 500, { ok: false, message: error instanceof Error ? error.message : String(error) });
    }
    return true;
  }
  if (url.pathname === "/api/game-buddy/restart" && req.method === "POST") {
    // 任务栏「重启陪玩」键：quit 等端口真关掉，再用开机同一入口拉起（改了陪玩代码后一键生效）。
    // 不调 noteGameBuddyUserStop：重启不算「用户让本局别再拉起」。
    const wasOnline = await pushPortAlive();
    if (wasOnline) {
      try {
        await pushGameBuddyCommand({ cmd: "quit" });
      } catch (error) {
        sendJson(res, 503, {
          ok: false,
          message: `让 game-buddy 退出失败（${error instanceof Error ? error.message : String(error)}）`,
        });
        return true;
      }
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        if (!(await pushPortAlive(400))) break;
      }
      if (await pushPortAlive(400)) {
        sendJson(res, 500, { ok: false, message: "旧进程 20 秒内没退出，没敢再拉一个（可能卡在存盘/退出）" });
        return true;
      }
    }
    try {
      if (!startGameBuddyProcess()) {
        sendJson(res, 500, { ok: false, message: "找不到 game-buddy/start-on-boot.ps1" });
        return true;
      }
      sendJson(res, 200, {
        ok: true,
        restarted: wasOnline,
        message: wasOnline ? "已重启陪玩（几秒后徽章亮起）" : "陪玩没在跑，已拉起",
      });
    } catch (error) {
      sendJson(res, 500, { ok: false, message: error instanceof Error ? error.message : String(error) });
    }
    return true;
  }
  if (url.pathname === "/api/game-buddy/stop" && req.method === "POST") {
    // 任务栏「陪玩程序」停止键：8796 {"cmd":"quit"} → 主线程 destroy 优雅退出
    noteGameBuddyUserStop();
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
  if (url.pathname === "/api/game-buddy/mobile/events" && req.method === "GET") {
    const qs = url.search || "";
    pipeUpstreamGet(req, res, `/api/mobile/events${qs}`, "text/event-stream; charset=utf-8");
    return true;
  }
  if (url.pathname === "/api/game-buddy/mobile/poll" && req.method === "GET") {
    const qs = url.search || "";
    pipeUpstreamGet(req, res, `/api/mobile/poll${qs}`, "application/json; charset=utf-8");
    return true;
  }
  if (url.pathname === "/api/game-buddy/mobile/tts" && req.method === "POST") {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      sendJson(res, 400, { ok: false, message: error instanceof Error ? error.message : String(error) });
      return true;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 120_000);
    try {
      const upstream = await fetch(`http://127.0.0.1:${GB_PAGE_PORT}/api/mobile/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify(body ?? {}),
        signal: ctrl.signal,
      });
      const text = await upstream.text();
      res.writeHead(upstream.status, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      });
      res.end(text);
    } catch (error) {
      sendJson(res, 503, { ok: false, message: error instanceof Error ? error.message : String(error) });
    } finally {
      clearTimeout(timer);
    }
    return true;
  }
  if (url.pathname.startsWith("/api/game-buddy/mobile/audio/") && req.method === "GET") {
    const id = url.pathname.slice("/api/game-buddy/mobile/audio/".length);
    if (!/^[0-9a-f]{8,32}$/i.test(id)) {
      sendJson(res, 400, { ok: false, message: "无效音频 id" });
      return true;
    }
    pipeUpstreamGet(req, res, `/api/mobile/audio/${id}`, "audio/wav");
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
  if (url.pathname === "/api/game-buddy/chat-input" && req.method === "POST") {
    // 任务栏「陪玩程序」键：弹 game-buddy 对话窗（陪玩开关/闲时看窗口选择都在窗上）
    try {
      await pushGameBuddyCommand({ cmd: "chat_input" });
      sendJson(res, 200, { ok: true, message: "已弹出陪玩对话窗" });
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
