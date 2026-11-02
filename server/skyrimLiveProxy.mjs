// 老滚5「实时对话」镜像代理：占住 127.0.0.1:4999（游戏 Papyrus 侧写死的 Mantella 端口），
// 原样转发到 Mantella.exe（config.ini `port`，镜像部署时改 4998），转发的同时旁路截取对话：
//   - 请求 mantella_request_type=mantella_player_input 且文本非空 → 玩家发言
//   - 响应 mantella_reply_type=mantella_npc_talk → NPC 台词（mantella_actor_line_to_speak）
// 事件追加写 {DATA}/live_conversation.jsonl，ts-assistant「老滚5随从」页「实时」面板轮询读取。
// 独立进程运行：chat-proxy 启动/巡检发现 4999 无人监听就 detached 拉起；它挂了只丢实时面板，
// 游戏对话本身走的就是它的转发，所以它崩 = 游戏断线，chat-proxy 巡检会自动重新拉起。
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROXY_PORT = Number(process.env.SKYRIM_MANTELLA_PROXY_PORT || 4999);
const UPSTREAM_HOST = "127.0.0.1";
const UPSTREAM_PORT = Number(process.env.SKYRIM_MANTELLA_HTTP_PORT || 4998);
const DATA_DIR = process.env.SKYRIM_AI_DATA_DIR || "E:\\my_data\\skyrim_ai";
const LIVE_FILE = path.join(DATA_DIR, "live_conversation.jsonl");
const LIVE_PREV = path.join(DATA_DIR, "live_conversation.prev.jsonl");
const LIVE_MAX_BYTES = 8 * 1024 * 1024;
const REQ_CAP = 5 * 1024 * 1024;
const RES_CAP = 10 * 1024 * 1024;

const recent = [];

function safeJson(buf) {
  try {
    return JSON.parse(buf.toString("utf8"));
  } catch {
    return null;
  }
}

function emit(event) {
  const line = JSON.stringify({ ts: Date.now(), ...event });
  recent.push(event);
  if (recent.length > 500) recent.shift();
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    try {
      if (fs.existsSync(LIVE_FILE) && fs.statSync(LIVE_FILE).size > LIVE_MAX_BYTES) {
        fs.rmSync(LIVE_PREV, { force: true });
        fs.renameSync(LIVE_FILE, LIVE_PREV);
      }
    } catch {
      /* 轮转失败不阻断 */
    }
    fs.appendFileSync(LIVE_FILE, line + "\n", "utf8");
  } catch (e) {
    console.log(`[skyrim-live] 写事件失败: ${e?.message || e}`);
  }
  console.log(`[skyrim-live] ${event.type}${event.speaker ? `(${event.speaker})` : ""}: ${event.text}`);
}

function sniffPair(reqBuf, resBuf, url = "/mantella") {
  const reqJ = safeJson(reqBuf);
  if (url === "/mantella_inject") {
    const text = String(reqJ?.text || "").trim();
    if (text) emit({ type: "player", text });
    return;
  }
  if (reqJ?.mantella_request_type === "mantella_player_input") {
    const text = String(reqJ.mantella_player_input || "").trim();
    if (text) emit({ type: "player", text });
  }
  const resJ = safeJson(resBuf);
  const talk = resJ?.mantella_npc_talk;
  if (resJ?.mantella_reply_type === "mantella_npc_talk" && talk) {
    const text = String(talk.mantella_actor_line_to_speak || "").trim();
    if (text) {
      emit({
        type: "npc",
        speaker: String(talk.mantella_actor_speaker || "NPC"),
        text,
        narration: !!talk.mantella_is_narration,
      });
    }
  }
}

function forward(req, res, reqBody) {
  const headers = { ...req.headers, host: `${UPSTREAM_HOST}:${UPSTREAM_PORT}` };
  const up = http.request(
    { host: UPSTREAM_HOST, port: UPSTREAM_PORT, path: req.url, method: req.method, headers },
    (upRes) => {
      if (reqBody === null) {
        // 非 /mantella 流量（网页设置 UI 等）：不缓存直接管道透传，兼容 SSE / 大文件
        res.writeHead(upRes.statusCode || 502, upRes.headers);
        upRes.pipe(res);
        upRes.on("error", () => res.destroy());
        return;
      }
      const chunks = [];
      let total = 0;
      upRes.on("data", (c) => {
        total += c.length;
        if (total <= RES_CAP) chunks.push(c);
      });
      upRes.on("end", () => {
        const buf = Buffer.concat(chunks);
        try {
          sniffPair(reqBody, buf, url);
        } catch (e) {
          console.log(`[skyrim-live] 解析失败: ${e?.message || e}`);
        }
        const h = { ...upRes.headers };
        if (h["content-length"]) h["content-length"] = String(buf.length);
        res.writeHead(upRes.statusCode || 200, h);
        res.end(buf);
      });
      upRes.on("error", () => res.destroy());
    },
  );
  up.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          mantella_reply_type: "mantella_error",
          mantella_error: `live proxy: upstream ${UPSTREAM_HOST}:${UPSTREAM_PORT} 无响应（Mantella.exe 没在跑或端口不是 ${UPSTREAM_PORT}？）`,
        }),
      );
    } else {
      res.destroy();
    }
  });
  if (reqBody !== null) up.end(reqBody);
  else req.pipe(up);
}

function main() {
  const server = http.createServer((req, res) => {
    const url = (req.url || "").split("?")[0];
    const sniff = req.method === "POST" && (url === "/mantella" || url === "/mantella_inject");
    if (!sniff) {
      forward(req, res, null);
      return;
    }
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size <= REQ_CAP) chunks.push(c);
    });
    req.on("end", () => forward(req, res, Buffer.concat(chunks)));
    req.on("error", () => {
      try {
        res.destroy();
      } catch {
        /* ignore */
      }
    });
  });
  server.on("error", (e) => {
    console.log(`[skyrim-live] 监听 ${PROXY_PORT} 失败: ${e?.message || e}（已在运行？）`);
    process.exit(1);
  });
  server.listen(PROXY_PORT, "127.0.0.1", () => {
    console.log(
      `[skyrim-live] 镜像代理就绪 127.0.0.1:${PROXY_PORT} → ${UPSTREAM_HOST}:${UPSTREAM_PORT}  事件文件: ${LIVE_FILE}`,
    );
  });
}

/** chat-proxy 巡检：4999 无人监听就隐藏拉起本文件（已监听 = 在跑，跳过） */
export function ensureSkyrimLiveProxy() {
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port: PROXY_PORT });
    const done = (running) => {
      sock.removeAllListeners();
      sock.destroy();
      if (!running) {
        const self = fileURLToPath(import.meta.url);
        const child = spawn(process.execPath, [self], {
          // 不加 detached：console 程序 detached 会拿新控制台（windowsHide 压不住，
          // Win11 交给 Windows Terminal → 冒终端窗）。去掉后子进程继承父进程已有
          // 控制台（开机时本来就是隐藏的），父进程退出子进程照活。
          stdio: "ignore",
          windowsHide: true,
        });
        child.on("error", () => {});
        child.unref();
        console.log(`[skyrim-live] 已拉起镜像代理进程 (pid ${child.pid})`);
      }
      resolve(running);
    };
    sock.setTimeout(1200);
    sock.once("connect", () => done(true));
    sock.once("timeout", () => done(false));
    sock.once("error", () => done(false));
  });
}

/** GET /api/skyrim/live：读 JSONL 尾部（最多 ~128KB）返回最近事件，内存环兜底 */
export function handleSkyrimLive(req, res) {
  const pathname = String(req.url || "").split(/[?#]/)[0];
  if (pathname !== "/api/skyrim/live") return false;
  const send = (events) => {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ success: true, events }));
  };
  try {
    if (!fs.existsSync(LIVE_FILE)) {
      send(recent.slice(-200));
      return true;
    }
    const size = fs.statSync(LIVE_FILE).size;
    const start = Math.max(0, size - 128 * 1024);
    const fd = fs.openSync(LIVE_FILE, "r");
    try {
      const buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      const lines = buf.toString("utf8").split("\n").filter(Boolean);
      if (start > 0 && lines.length > 0) lines.shift(); // 掐头（首行可能被截断）
      const events = [];
      for (const line of lines) {
        try {
          events.push(JSON.parse(line));
        } catch {
          /* 跳过坏行 */
        }
      }
      send(events.slice(-200));
    } finally {
      fs.closeSync(fd);
    }
  } catch (e) {
    send(recent.slice(-200));
    console.log(`[skyrim-live] 读事件文件失败: ${e?.message || e}`);
  }
  return true;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
