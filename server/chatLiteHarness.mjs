/**
 * 「AI 聊天」后端：每条消息附一张本机主屏幕截图，直接转给 game-buddy 陪玩 AI。
 * 截图由本模块在服务端用 PowerShell 抓主屏幕完成（页面无需任何屏幕共享授权）。
 */
import { execFile } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { ensureGameBuddyForChat } from "./gameBuddy.mjs";

const execFileAsync = promisify(execFile);

const DEFAULT_SCREENSHOT_DIR = "E:\\my_data\\webchat_screenshots";
const OUTPUT_CHAR_LIMIT = 7000;
const SHOT_MAX_WIDTH = 1600;

const CAPTURE_SCREEN_PS = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public class DpiH { [DllImport("shcore.dll")] public static extern int SetProcessDpiAwareness(int v); }'
try { [DpiH]::SetProcessDpiAwareness(2) | Out-Null } catch {}
Add-Type -AssemblyName System.Windows.Forms
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.X, $b.Y, 0, 0, $b.Size)
if ($bmp.Width -gt ${SHOT_MAX_WIDTH}) {
  $h = [int]($bmp.Height * ${SHOT_MAX_WIDTH} / $bmp.Width)
  $small = New-Object System.Drawing.Bitmap($bmp, ${SHOT_MAX_WIDTH}, $h)
  $bmp.Dispose()
  $bmp = $small
}
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Jpeg)
[Convert]::ToBase64String($ms.ToArray())
`.trim();

function env(name, fallback = "") {
  const raw = String(process.env[name] ?? "").trim();
  return raw || fallback;
}

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function cleanOutput(value, limit = OUTPUT_CHAR_LIMIT) {
  const text = String(value ?? "")
    // 去掉 CLI 偶发的 ANSI 颜色码
    .replace(/\x1B\[[0-9;]*[A-Za-z]/g, "")
    .trim();
  return text.length > limit ? `${text.slice(0, limit)}…（回复已截短）` : text;
}

/** 服务端抓主屏幕：PowerShell CopyFromScreen → JPEG base64 */
async function capturePrimaryScreenJpeg() {
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", CAPTURE_SCREEN_PS],
    { timeout: 20_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
  );
  const base64 = String(stdout || "").trim();
  if (!/^[A-Za-z0-9+/=\s]+$/.test(base64) || base64.length < 1000) {
    throw new Error("截屏输出无效");
  }
  return base64.replace(/\s+/g, "");
}

async function saveScreenshot(base64) {
  const dir = env("CHAT_LITE_SCREENSHOT_DIR", DEFAULT_SCREENSHOT_DIR);
  await fs.mkdir(dir, { recursive: true });
  const stamp = new Date()
    .toISOString()
    .replace(/[-:T]/g, "")
    .slice(0, 15);
  const filePath = path.join(dir, `lite_${stamp}_${Math.random().toString(36).slice(2, 8)}.jpg`);
  await fs.writeFile(filePath, Buffer.from(base64, "base64"));
  return filePath;
}

async function runBuddy({ text, screenshotPath }) {
  const ready = await ensureGameBuddyForChat();
  if (!ready.ok) return { ok: false, text: ready.message || "game-buddy 不在线" };
  const images = [];
  if (screenshotPath) {
    try {
      images.push((await fs.readFile(screenshotPath)).toString("base64"));
    } catch (err) {
      return { ok: false, text: `读取截图失败：${err instanceof Error ? err.message : String(err)}` };
    }
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 150_000);
  try {
    const upstream = await fetch("http://127.0.0.1:8797/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ text, images }),
      signal: ctrl.signal,
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      return { ok: false, text: data?.error || `game-buddy HTTP ${upstream.status}` };
    }
    if (!data?.ok) {
      return { ok: false, text: data?.error || "陪玩 AI 回复失败" };
    }
    return { ok: true, text: cleanOutput(data.reply || data.raw || "（空回复）") };
  } catch (err) {
    const detail = err?.name === "AbortError" ? "陪玩 AI 回复超时（>150s）" : err instanceof Error ? err.message : String(err);
    return { ok: false, text: detail };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * POST /api/chat-lite/capture：只截屏不对话。返回 { ok, screenshotPath, screenshotDataUrl, error }，
 * 供页面先把截图显示在对话流里，再用 /api/chat-lite 的 screenshotPath 复用这张图。
 */
export async function handleChatLiteCapture(req, res) {
  let shotError = "";
  let screenshotPath = "";
  let screenshotDataUrl = "";
  try {
    const base64 = await capturePrimaryScreenJpeg();
    screenshotPath = await saveScreenshot(base64);
    screenshotDataUrl = `data:image/jpeg;base64,${base64}`;
  } catch (err) {
    shotError = err instanceof Error ? err.message : String(err);
  }
  sendJson(res, shotError ? 500 : 200, {
    ok: !shotError,
    screenshotPath,
    screenshotDataUrl,
    error: shotError,
  });
}

/**
 * POST /api/chat-lite：{ text, screenshotPath?, shot? }（固定走 game-buddy 陪玩）
 * 优先复用 screenshotPath（/api/chat-lite/capture 的产物）；传 shot=true 时就地截一张。
 * text 与截图至少要有一样。
 */
export async function handleChatLite(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, { ok: false, error: "请求体不是合法 JSON" });
    return;
  }
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const createdAt = typeof body?.createdAt === "number" && Number.isFinite(body.createdAt) ? body.createdAt : Date.now();
  const userMessageId =
    typeof body?.userMessageId === "string" && body.userMessageId.trim()
      ? body.userMessageId.trim().slice(0, 80)
      : `${createdAt}-u`;
  const assistantMessageId =
    typeof body?.assistantMessageId === "string" && body.assistantMessageId.trim()
      ? body.assistantMessageId.trim().slice(0, 80)
      : `${createdAt}-a`;

  if (text) {
    await appendChatLiteHistoryMessages([
      { id: userMessageId, role: "user", text, createdAt },
    ]);
  }

  let screenshotPath = typeof body?.screenshotPath === "string" ? body.screenshotPath.trim() : "";
  if (screenshotPath && !existsSync(screenshotPath)) {
    screenshotPath = "";
  }
  let shotError = "";
  if (!screenshotPath && body?.shot === true) {
    try {
      const base64 = await capturePrimaryScreenJpeg();
      screenshotPath = await saveScreenshot(base64);
    } catch (err) {
      shotError = err instanceof Error ? err.message : String(err);
    }
  }
  if (!text && !screenshotPath) {
    sendJson(res, 400, {
      ok: false,
      error: shotError
        ? `没有输入文字，且服务端截屏失败：${shotError}`
        : "文字和截图至少要有一样（勾选「自动截图」可附带主屏幕截图）",
    });
    return;
  }

  await appendChatLiteHistoryMessages([
    {
      id: userMessageId,
      role: "user",
      text,
      createdAt,
      ...(screenshotPath ? { shotPath: screenshotPath } : {}),
    },
  ]);

  const backend = "buddy";
  const startedAt = Date.now();
  let result;
  try {
    result = await runBuddy({ text, screenshotPath });
  } catch (err) {
    result = { ok: false, text: err instanceof Error ? err.message : String(err) };
  }
  const durationMs = Date.now() - startedAt;
  const replyText = (result.ok ? result.text : result.text || "").trim() || (result.ok ? "（空回复）" : "请求失败");
  await appendChatLiteHistoryMessages([
    {
      id: assistantMessageId,
      role: "assistant",
      text: replyText,
      backend,
      durationMs,
      failed: !result.ok,
      createdAt: createdAt + 1,
    },
  ]);

  sendJson(res, 200, {
    ok: result.ok,
    backend,
    reply: result.ok ? result.text : "",
    error: result.ok ? "" : result.text,
    screenshotPath,
    shotError,
    durationMs,
  });
}

/** 任务栏与「AI 聊天」页共用的历史。两边不共用 localStorage，所以落在本机文件。 */
const CHAT_LITE_HISTORY_PATH = path.join("E:\\my_data", "chat_lite_history.json");
const CHAT_LITE_HISTORY_LIMIT = 200;

function sanitizeHistoryMessage(raw) {
  if (!raw || typeof raw !== "object") return null;
  const role = raw.role === "assistant" ? "assistant" : raw.role === "user" ? "user" : "";
  if (!role) return null;
  const id = typeof raw.id === "string" ? raw.id.trim().slice(0, 80) : "";
  if (!id) return null;
  const text = typeof raw.text === "string" ? raw.text.slice(0, 20000) : "";
  const createdAt = typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now();
  const msg = { id, role, text, createdAt };
  if (typeof raw.shotPath === "string" && raw.shotPath.trim()) msg.shotPath = raw.shotPath.trim().slice(0, 500);
  if (typeof raw.backend === "string" && raw.backend.trim()) msg.backend = raw.backend.trim().slice(0, 40);
  if (typeof raw.durationMs === "number" && Number.isFinite(raw.durationMs)) msg.durationMs = raw.durationMs;
  if (raw.failed === true) msg.failed = true;
  return msg;
}

async function readChatLiteHistory() {
  try {
    const raw = await fs.readFile(CHAT_LITE_HISTORY_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.messages)) return [];
    return parsed.messages.map(sanitizeHistoryMessage).filter(Boolean);
  } catch {
    return [];
  }
}

async function writeChatLiteHistory(messages) {
  await fs.mkdir(path.dirname(CHAT_LITE_HISTORY_PATH), { recursive: true });
  await fs.writeFile(
    CHAT_LITE_HISTORY_PATH,
    JSON.stringify({ version: 1, updatedAt: Date.now(), messages: messages.slice(-CHAT_LITE_HISTORY_LIMIT) }),
    "utf8",
  );
}

async function appendChatLiteHistoryMessages(incoming) {
  const clean = incoming.map(sanitizeHistoryMessage).filter(Boolean);
  if (!clean.length) return;
  await enqueueChatLiteHistory(async () => {
    const byId = new Map((await readChatLiteHistory()).map((item) => [item.id, item]));
    for (const item of clean) {
      const prev = byId.get(item.id);
      byId.set(item.id, prev ? { ...prev, ...item } : item);
    }
    const merged = [...byId.values()].sort((a, b) => a.createdAt - b.createdAt).slice(-CHAT_LITE_HISTORY_LIMIT);
    await writeChatLiteHistory(merged);
  });
}

let chatLiteHistoryQueue = Promise.resolve();

function enqueueChatLiteHistory(task) {
  const run = chatLiteHistoryQueue.then(task, task);
  chatLiteHistoryQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** GET 读取；POST { messages } 按 id 合并追加；DELETE 清空。 */
export async function handleChatLiteHistory(req, res) {
  if (req.method === "GET") {
    const messages = await enqueueChatLiteHistory(() => readChatLiteHistory());
    sendJson(res, 200, { ok: true, messages });
    return;
  }
  if (req.method === "DELETE") {
    await enqueueChatLiteHistory(() => writeChatLiteHistory([]));
    sendJson(res, 200, { ok: true, messages: [] });
    return;
  }
  if (req.method !== "POST") {
    sendJson(res, 405, { ok: false, error: "只支持 GET / POST / DELETE" });
    return;
  }
  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, { ok: false, error: "请求体不是合法 JSON" });
    return;
  }
  const incoming = Array.isArray(body?.messages) ? body.messages.map(sanitizeHistoryMessage).filter(Boolean) : [];
  const messages = await enqueueChatLiteHistory(async () => {
    const byId = new Map((await readChatLiteHistory()).map((item) => [item.id, item]));
    for (const item of incoming) byId.set(item.id, item);
    const merged = [...byId.values()].sort((a, b) => a.createdAt - b.createdAt).slice(-CHAT_LITE_HISTORY_LIMIT);
    await writeChatLiteHistory(merged);
    return merged;
  });
  sendJson(res, 200, { ok: true, messages });
}
