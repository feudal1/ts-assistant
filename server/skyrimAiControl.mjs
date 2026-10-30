// 老滚5随从页（skyrimAi）后端：游戏截图 + Mantella AI 对话记录 + 链路状态。
// 截图：ffmpeg 抓屏。独占全屏的游戏 GDI 抓窗口只会得到黑帧，所以默认链路是
//   窗口 gdigrab（窗口化/无边框可用）→ ddagrab 桌面复制（DXGI，独占全屏也能抓到
//   显示器实际输出，2026-10-30 实测游戏全屏时完美出图）→ gdigrab desktop 兜底。
// 对话记录：Mantella 每个角色一份 JSON（`{对话根}/{存档名}/{角色名}/{角色名}.json`，
//   数组套数组 = 多段对话，每段是 OpenAI 格式 {role, content}；旁白带 *星号*，
//   多 NPC 时行首带「名字:」），只读不写。
// 与监督代理同一套挂接方式：chat-proxy 里调 handleSkyrimAi，自动截图定时器挂在
// chat-proxy 进程内，重启后回到关闭状态（符合默认不启动的约定）。
import { execFile } from "node:child_process";
import net from "node:net";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { myDataRoot, resolveFfmpegPath } from "./ffmpegPath.mjs";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const DATA_DIR = path.join(myDataRoot(), "skyrim_ai");
const SHOT_DIR = path.join(DATA_DIR, "screenshots");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
const SHOT_MAX_WIDTH = 1600;
const SHOT_KEEP = 300; // 截图保留张数
const SHOT_BLACK_BYTES = 30_000; // 低于此体积视为黑帧（独占全屏被 GDI 抓黑）
const EVENT_LOG_MAX = 120;
const BRIDGE_PORT = Number(process.env.SKYRIM_TTS_BRIDGE_PORT || 8792);
const MANTELLA_HTTP_PORT = Number(process.env.SKYRIM_MANTELLA_HTTP_PORT || 4999);

function json(res, statusCode, body) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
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

const state = {
  autoCapture: { enabled: false, intervalSec: 120 },
  busy: false,
  timer: null,
  nextCaptureAt: 0,
  captureCount: 0,
  lastCaptureAt: 0,
  lastCapture: null, // {name, ts, size, mode, note}
  lastError: "",
  events: [],
};

function logEvent(level, msg) {
  state.events.push({ ts: Date.now(), level, msg });
  if (state.events.length > EVENT_LOG_MAX) state.events.splice(0, state.events.length - EVENT_LOG_MAX);
  if (level === "error") state.lastError = `${new Date().toLocaleString("zh-CN", { hour12: false })} ${msg}`;
  console.log(`[skyrim] ${msg}`);
}

// —— 设置（持久化在 <数据盘>\skyrim_ai\settings.json）——

function loadSettings() {
  try {
    const s = JSON.parse(readFileSync(SETTINGS_FILE, "utf8")) || {};
    if (typeof s.conversationsDir === "string") settingsOverride.conversationsDir = s.conversationsDir;
    if (s.autoCapture && typeof s.autoCapture === "object") {
      state.autoCapture.enabled = s.autoCapture.enabled === true;
      const sec = Number(s.autoCapture.intervalSec);
      if (Number.isFinite(sec) && sec >= 10 && sec <= 3600) state.autoCapture.intervalSec = sec;
    }
  } catch {
    // 没有设置文件用默认值
  }
}

const settingsOverride = { conversationsDir: "" };

function saveSettings() {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(
      SETTINGS_FILE,
      JSON.stringify(
        { conversationsDir: settingsOverride.conversationsDir, autoCapture: state.autoCapture },
        null,
        2,
      ),
      "utf8",
    );
  } catch (err) {
    logEvent("error", `写设置失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

// —— 对话记录根目录：设置覆盖 → env → Documents（Mantella 默认）→ MO2 MantellaSoftware ——

function conversationsRootCandidates() {
  const out = [];
  if (settingsOverride.conversationsDir.trim()) out.push(["settings", settingsOverride.conversationsDir.trim()]);
  if (process.env.SKYRIM_CONVERSATIONS_DIR?.trim()) out.push(["env", process.env.SKYRIM_CONVERSATIONS_DIR.trim()]);
  out.push([
    "documents",
    path.join(os.homedir(), "Documents", "My Games", "Mantella", "data", "Skyrim", "conversations"),
  ]);
  // MO2 便携实例在 %LOCALAPPDATA%\ModOrganizer\<实例名>\mods\Mantella\...（本机实例即装在这里）
  const mo2Root = path.join(process.env.LOCALAPPDATA || "", "ModOrganizer");
  try {
    for (const inst of readdirSync(mo2Root)) {
      out.push([
        "mantellaSoftware",
        path.join(
          mo2Root,
          inst,
          "mods",
          "Mantella",
          "SKSE",
          "Plugins",
          "MantellaSoftware",
          "data",
          "Skyrim",
          "conversations",
        ),
      ]);
    }
  } catch {
    // 没有 MO2 目录就算了
  }
  return out;
}

function resolveConversationsRoot() {
  for (const [source, dir] of conversationsRootCandidates()) {
    if (existsSync(dir)) return { source, dir };
  }
  // 都不存在时返回 Documents 默认路径（第一次对话后 Mantella 会建出来）
  const fallback = conversationsRootCandidates().find(([source]) => source === "documents");
  return { source: "documents", dir: fallback[1], missing: true };
}

// —— 进程与链路探测 ——

async function isProcessRunning(imageName) {
  try {
    const { stdout } = await execFileAsync(
      "tasklist",
      ["/FI", `IMAGENAME eq ${imageName}`, "/FO", "CSV", "/NH"],
      { timeout: 8000, windowsHide: true },
    );
    return stdout.toLowerCase().includes(imageName.toLowerCase());
  } catch {
    return false;
  }
}

async function gameWindowTitle() {
  try {
    // 不能写 Get-Process SkyrimSE,Skyrim,SkyrimVR：进程不存在时会报错，powershell
    // 退出码变 1，execFile 视为失败（就算 -ErrorAction SilentlyContinue 也一样）。
    const { stdout } = await execFileAsync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        "Get-Process -ErrorAction SilentlyContinue | " +
          "Where-Object { $_.ProcessName -match '^Skyrim' -and $_.MainWindowTitle } | " +
          "Select-Object -First 1 -ExpandProperty MainWindowTitle",
      ],
      { timeout: 10000, windowsHide: true },
    );
    return stdout.trim();
  } catch {
    return "";
  }
}

function probeBridge() {
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port: BRIDGE_PORT });
    let settled = false;
    const done = (up) => {
      if (settled) return;
      settled = true;
      sock.removeAllListeners();
      sock.destroy();
      resolve(up);
    };
    sock.setTimeout(1500);
    sock.once("connect", () => done(true));
    sock.once("timeout", () => done(false));
    sock.once("error", () => done(false));
  });
}

// Mantella.exe 的 HTTP 服务（网页设置 UI + 游戏对话接口同端口）。
// 已知病：对话等输入期间它会把事件循环堵死——新连接全部超时，游戏里按 H/网页都无响应。
// 这里用短超时探活，卡死时前端直接提示重启 Mantella。
async function probeMantellaHttp() {
  const t0 = Date.now();
  try {
    const res = await fetch(`http://127.0.0.1:${MANTELLA_HTTP_PORT}/ui/`, {
      signal: AbortSignal.timeout(2500),
      cache: "no-store",
    });
    return { port: MANTELLA_HTTP_PORT, up: res.ok, status: res.status, ms: Date.now() - t0 };
  } catch (e) {
    return {
      port: MANTELLA_HTTP_PORT,
      up: false,
      status: 0,
      ms: Date.now() - t0,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

// —— 截图 ——

function runFfmpeg(args, timeoutMs = 30_000) {
  return execFileAsync(resolveFfmpegPath(), ["-hide_banner", "-loglevel", "error", "-y", ...args], {
    timeout: timeoutMs,
    windowsHide: true,
  });
}

/** 生成一条截图命令参数；返回 {kind, args} */
function captureArgs(kind, outPath, windowTitle) {
  const scale = ["-vf", `scale=${SHOT_MAX_WIDTH}:-2`, "-q:v", "3"];
  if (kind === "window") {
    return { kind: "window", args: ["-f", "gdigrab", "-i", `title=${windowTitle}`, "-frames:v", "1", ...scale, outPath] };
  }
  if (kind === "screen") {
    // ddagrab = Windows 桌面复制 API（DXGI），独占全屏的游戏也能抓到显示器实际输出
    return {
      kind: "screen",
      args: [
        "-filter_complex",
        `ddagrab=output_idx=0,hwdownload,format=bgra,scale=${SHOT_MAX_WIDTH}:-2`,
        "-frames:v",
        "1",
        "-q:v",
        "3",
        outPath,
      ],
    };
  }
  return { kind: "desktop", args: ["-f", "gdigrab", "-i", "desktop", "-frames:v", "1", ...scale, outPath] };
}

/** 按模式抓一张图；auto = 窗口 → 屏幕(ddagrab) → 全桌面。返回 {mode, note} */
async function captureShot(outPath, mode) {
  const ffmpeg = resolveFfmpegPath();
  if (!existsSync(ffmpeg) && ffmpeg !== "ffmpeg") throw new Error(`ffmpeg 不存在：${ffmpeg}`);
  const wantWindow = mode === "auto" || mode === "window";
  const wantScreen = mode === "auto" || mode === "screen";
  const wantDesktop = mode === "auto" || mode === "desktop";

  let title = "";
  if (wantWindow) {
    title = await gameWindowTitle();
    if (!title && mode === "window") throw new Error("没找到 Skyrim 窗口（游戏没开，或窗口被最小化）");
  }

  const attempts = [];
  if (wantWindow && title) attempts.push("window");
  if (wantScreen) attempts.push("screen");
  if (wantDesktop) attempts.push("desktop");
  if (attempts.length === 0) attempts.push("desktop");

  const notes = [];
  for (const kind of attempts) {
    const { args } = captureArgs(kind, outPath, title);
    try {
      await runFfmpeg(args);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("ENOENT")) throw new Error(`未找到 ffmpeg（${resolveFfmpegPath()}），无法截图`);
      notes.push(`${kind} 失败：${msg.slice(0, 120)}`);
      logEvent("info", `截图方式 ${kind} 失败，尝试下一个`);
      continue;
    }
    if (existsSync(outPath) && statSync(outPath).size >= 1024) {
      if (kind === "window" && statSync(outPath).size < SHOT_BLACK_BYTES && attempts.length > 1) {
        notes.push("窗口截图疑似黑帧（游戏可能是独占全屏），改用桌面复制");
        logEvent("info", notes[notes.length - 1]);
        continue;
      }
      return { mode: kind, note: notes.join("；") };
    }
    notes.push(`${kind} 没有生成有效截图`);
  }
  throw new Error(`截图失败：${notes.join("；") || "所有方式都不可用"}`);
}

function cleanupOldShots() {
  try {
    if (!existsSync(SHOT_DIR)) return;
    const files = readdirSync(SHOT_DIR)
      .filter((f) => /^shot-\d+\.jpg$/.test(f))
      .map((f) => {
        const full = path.join(SHOT_DIR, f);
        return { full, mtime: statSync(full).mtimeMs };
      })
      .sort((a, b) => a.mtime - b.mtime);
    const excess = files.length - SHOT_KEEP;
    for (let i = 0; i < excess; i++) {
      try {
        rmSync(files[i].full, { force: true });
      } catch {}
    }
  } catch {}
}

function listShots(limit = 200) {
  try {
    if (!existsSync(SHOT_DIR)) return [];
    return readdirSync(SHOT_DIR)
      .filter((f) => /^shot-\d+\.jpg$/.test(f))
      .map((f) => {
        const full = path.join(SHOT_DIR, f);
        const st = statSync(full);
        return { name: f, ts: st.mtimeMs, size: st.size };
      })
      .sort((a, b) => b.ts - a.ts)
      .slice(0, Math.max(1, Math.min(limit, 500)));
  } catch {
    return [];
  }
}

function doCapture(manual) {
  const run = async () => {
    if (state.busy) return { ok: false, message: "上一次截图还没完成，稍后再试" };
    state.busy = true;
    const ts = Date.now();
    const shotPath = path.join(SHOT_DIR, `shot-${ts}.jpg`);
    try {
      mkdirSync(SHOT_DIR, { recursive: true });
      const { mode: usedMode, note } = await captureShot(shotPath, "auto");
      const size = statSync(shotPath).size;
      const entry = { name: path.basename(shotPath), ts, size, mode: usedMode, note };
      state.lastCapture = entry;
      state.lastCaptureAt = ts;
      state.captureCount += 1;
      state.lastError = "";
      logEvent("info", `截图完成（${(size / 1024).toFixed(0)} KB，${usedMode}）`);
      cleanupOldShots();
      return { ok: true, shot: entry };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logEvent("error", `截图失败：${msg}`);
      return { ok: false, message: msg };
    } finally {
      state.busy = false;
    }
  };
  return run();
}

function scheduleNext(delayMs) {
  if (state.timer) clearTimeout(state.timer);
  state.nextCaptureAt = Date.now() + delayMs;
  state.timer = setTimeout(async () => {
    state.timer = null;
    if (!state.autoCapture.enabled) return;
    await doCapture(false);
    if (state.autoCapture.enabled) scheduleNext(state.autoCapture.intervalSec * 1000);
  }, delayMs);
}

function stopTimer() {
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  state.nextCaptureAt = 0;
}

// —— 对话记录扫描与读取 ——

/** 递归找 conversations 根下所有 *.json（Mantella：{存档名}/{角色名}/{角色名}.json） */
function walkConversationFiles(root, depth = 0, out = []) {
  if (depth > 4) return out;
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(root, e.name);
    if (e.isDirectory()) {
      walkConversationFiles(full, depth + 1, out);
    } else if (e.isFile() && e.name.toLowerCase().endsWith(".json")) {
      out.push(full);
    }
  }
  return out;
}

function listCharacters() {
  const { dir } = resolveConversationsRoot();
  if (!existsSync(dir)) return { root: dir, exists: false, characters: [] };
  const characters = [];
  for (const file of walkConversationFiles(dir)) {
    const rel = path.relative(dir, file).split(path.sep).join("/");
    const parts = rel.split("/");
    if (parts.length < 3) continue; // 期望 存档名/角色名/角色名.json（同目录杂项文件跳过）
    const [worldId, name] = parts;
    let msgCount = 0;
    let segments = 0;
    try {
      const data = JSON.parse(readFileSync(file, "utf8"));
      if (!Array.isArray(data)) continue;
      segments = data.length;
      for (const seg of data) if (Array.isArray(seg)) msgCount += seg.length;
    } catch {
      continue; // 半截文件（游戏正在写）跳过，下轮扫描再收
    }
    const st = statSync(file);
    characters.push({ key: rel, name, worldId, file: rel, segments, msgCount, lastTs: st.mtimeMs });
  }
  characters.sort((a, b) => b.lastTs - a.lastTs);
  return { root: dir, exists: true, characters };
}

function readCharacter(key) {
  const root = resolveConversationsRoot().dir;
  const normalized = String(key || "").replace(/\\/g, "/");
  const full = path.resolve(root, ...normalized.split("/"));
  const rootResolved = path.resolve(root);
  if (!full.toLowerCase().startsWith(rootResolved.toLowerCase() + path.sep)) {
    throw new Error("非法的对话路径");
  }
  if (!existsSync(full)) throw new Error("对话文件不存在（可能已被游戏清理）");
  const data = JSON.parse(readFileSync(full, "utf8"));
  if (!Array.isArray(data)) throw new Error("对话文件格式不对（不是数组）");
  const parts = path.relative(rootResolved, full).split(path.sep);
  const segments = [];
  let total = 0;
  for (const seg of data) {
    if (!Array.isArray(seg)) continue;
    const messages = seg
      .filter((m) => m && typeof m.content === "string" && (m.role === "user" || m.role === "assistant"))
      .map((m) => ({ role: m.role, content: m.content }));
    if (messages.length === 0) continue;
    total += messages.length;
    segments.push(messages);
  }
  return {
    key: normalized,
    worldId: parts[0] || "",
    name: parts.length >= 2 ? parts[parts.length - 2] : path.basename(full, ".json"),
    segments,
    total,
    lastTs: statSync(full).mtimeMs,
  };
}

loadSettings();

// —— HTTP 路由 ——

export async function handleSkyrimAi(req, res) {
  const pathname = String(req.url || "").split(/[?#]/)[0];
  if (!pathname.startsWith("/api/skyrim")) return false;

  try {
    if (req.method === "GET" && pathname === "/api/skyrim/status") {
      const [skyrim, skyrimSE, mantella, bridgeUp, mantellaHttp] = await Promise.all([
        isProcessRunning("Skyrim.exe"),
        isProcessRunning("SkyrimSE.exe"),
        isProcessRunning("Mantella.exe"),
        probeBridge(),
        probeMantellaHttp(),
      ]);
      const conv = listCharacters();
      const ffmpegPath = resolveFfmpegPath();
      json(res, 200, {
        platform: process.platform,
        ffmpeg: { path: ffmpegPath, found: ffmpegPath !== "ffmpeg" || existsSync("ffmpeg") },
        processes: { skyrim: skyrim || skyrimSE, skyrimSE, mantella },
        bridge: { port: BRIDGE_PORT, up: bridgeUp },
        mantellaHttp,
        shots: { dir: SHOT_DIR, count: listShots(500).length },
        conversations: { root: conv.root, exists: conv.exists, characterCount: conv.characters.length },
        autoCapture: { ...state.autoCapture, nextCaptureAt: state.autoCapture.enabled ? state.nextCaptureAt : 0 },
        busy: state.busy,
        captureCount: state.captureCount,
        lastCapture: state.lastCapture,
        lastCaptureAt: state.lastCaptureAt,
        lastError: state.lastError,
        dataDir: DATA_DIR,
      });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/skyrim/capture") {
      await readJsonBody(req);
      const result = await doCapture(true);
      if (result.ok) json(res, 200, { success: true, message: "截图完成", shot: result.shot });
      else json(res, 200, { success: false, message: result.message || "截图失败" });
      return true;
    }

    // 结束当前对话（等价于游戏里说 goodbye，用于切 NPC 前干净收尾）
    if (req.method === "POST" && pathname === "/api/skyrim/end") {
      try {
        const r = await fetch("http://127.0.0.1:4998/mantella", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mantella_request_type: "mantella_end_conversation" }),
          signal: AbortSignal.timeout(10_000),
        });
        await r.json();
        logEvent("info", "已结束当前对话");
        json(res, 200, { success: true, message: "对话已结束，可以对下一个 NPC 施法了" });
      } catch (e) {
        json(res, 200, { success: false, message: `Mantella(4998) 没响应：${e?.message || e}` });
      }
      return true;
    }

    // 把玩家输入框的文字直接发给 AI（Mantella 魔改版注入接口，4998）：
    // 文字会被当作玩家发言进入对话，游戏内 NPC 直接回应，无需 H 键/粘贴
    if (req.method === "POST" && pathname === "/api/skyrim/send") {
      const body = await readJsonBody(req);
      const text = String(body?.text || "").trim();
      if (!text) {
        json(res, 400, { success: false, message: "text 不能为空" });
        return true;
      }
      if (text.length > 300) {
        json(res, 400, { success: false, message: "一次最多 300 字" });
        return true;
      }
      try {
        const r = await fetch("http://127.0.0.1:4998/mantella_inject", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
          signal: AbortSignal.timeout(10_000),
        });
        const data = await r.json();
        const ok = String(data?.mantella_reply_type || "").includes("inject_completed");
        if (ok) logEvent("info", `已注入游戏对话：${text.slice(0, 50)}`);
        json(res, 200, {
          success: ok,
          message: ok ? "已发送" : data?.mantella_error || "Mantella 拒绝了注入（对话没在进行？）",
        });
      } catch (e) {
        json(res, 200, {
          success: false,
          message: `Mantella(4998) 没响应：${e?.message || e}——重启 Mantella`,
        });
      }
      return true;
    }

    // Mantella 运行日志尾部（Documents logging.log，源码版/exe 同一份）
    if (req.method === "GET" && pathname === "/api/skyrim/mantella-log") {
      const logPath = path.join(os.homedir(), "Documents", "My Games", "Mantella", "logging.log");
      let lines = [];
      try {
        const size = statSync(logPath).size;
        const start = Math.max(0, size - 256 * 1024);
        const fd = openSync(logPath, "r");
        try {
          const buf = Buffer.alloc(size - start);
          readSync(fd, buf, 0, buf.length, start);
          lines = buf.toString("utf8").split("\n");
          if (start > 0 && lines.length > 0) lines.shift(); // 首行可能被截断
        } finally {
          closeSync(fd);
        }
      } catch (e) {
        json(res, 200, { success: false, lines: [], message: `读日志失败：${e?.message || e}` });
        return true;
      }
      json(res, 200, { success: true, lines: lines.slice(-300) });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/skyrim/auto") {
      const body = await readJsonBody(req);
      if (typeof body?.enabled === "boolean") state.autoCapture.enabled = body.enabled;
      if (body?.intervalSec !== undefined) {
        const sec = Number(body.intervalSec);
        if (!Number.isFinite(sec) || sec < 10 || sec > 3600) {
          json(res, 400, { success: false, message: "intervalSec 需在 10~3600 秒之间" });
          return true;
        }
        state.autoCapture.intervalSec = sec;
      }
      saveSettings();
      if (state.autoCapture.enabled) {
        logEvent("info", `自动截图已开启：每 ${state.autoCapture.intervalSec} 秒一张`);
        scheduleNext(1_000);
      } else {
        logEvent("info", "自动截图已关闭");
        stopTimer();
      }
      json(res, 200, { success: true, autoCapture: { ...state.autoCapture, nextCaptureAt: state.nextCaptureAt } });
      return true;
    }

    if (req.method === "GET" && pathname === "/api/skyrim/shots") {
      const url = new URL(req.url || "", "http://127.0.0.1");
      const limit = Number(url.searchParams.get("limit") || 200);
      json(res, 200, { dir: SHOT_DIR, shots: listShots(limit) });
      return true;
    }

    if (req.method === "GET" && pathname === "/api/skyrim/shot") {
      const url = new URL(req.url || "", "http://127.0.0.1");
      const name = path.basename(String(url.searchParams.get("name") || ""));
      if (!/^shot-\d+\.jpg$/.test(name)) {
        json(res, 400, { error: "文件名不合法" });
        return true;
      }
      const full = path.join(SHOT_DIR, name);
      if (!existsSync(full)) {
        json(res, 404, { error: "截图不存在（可能已按保留张数清理）" });
        return true;
      }
      const buf = readFileSync(full);
      res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "no-store", "Content-Length": buf.length });
      res.end(buf);
      return true;
    }

    if (req.method === "POST" && pathname === "/api/skyrim/shot-delete") {
      const body = await readJsonBody(req);
      const name = path.basename(String(body?.name || ""));
      if (!/^shot-\d+\.jpg$/.test(name)) {
        json(res, 400, { success: false, message: "文件名不合法" });
        return true;
      }
      rmSync(path.join(SHOT_DIR, name), { force: true });
      json(res, 200, { success: true });
      return true;
    }

    if (req.method === "GET" && pathname === "/api/skyrim/conversations") {
      json(res, 200, listCharacters());
      return true;
    }

    if (req.method === "GET" && pathname === "/api/skyrim/conversations/read") {
      const url = new URL(req.url || "", "http://127.0.0.1");
      const key = url.searchParams.get("key") || "";
      try {
        json(res, 200, readCharacter(key));
      } catch (err) {
        json(res, 404, { error: err instanceof Error ? err.message : String(err) });
      }
      return true;
    }

    json(res, 404, { success: false, message: `未知的老滚5接口：${req.method} ${pathname}` });
  } catch (err) {
    json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err) });
  }
  return true;
}
