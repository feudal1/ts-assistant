/**
 * 「AI 聊天」后端：每条消息附一张本机主屏幕截图，转发给无头 CLI（GLM=ZCode / Cursor Agent）。
 * 调用方式与 my_python/qqbot_bridge/harnesses.py 的 QQ 机器人桥保持一致：
 *   GLM    ：node zcode.cjs --prompt <p> --attach <jpg> --cwd <dir> --mode plan --no-color
 *   Cursor ：versions/<最新版>/node.exe versions/<最新版>/index.js --print --output-format text
 *            --mode plan --workspace <dir> --trust <p>（截图路径写在提示词里，由 Agent 自行读图）
 * 截图由本模块在服务端用 PowerShell 抓主屏幕完成（页面无需任何屏幕共享授权）。
 */
import { execFile } from "node:child_process";
import { existsSync, promises as fs, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { ensureGameBuddyForChat } from "./gameBuddy.mjs";

const execFileAsync = promisify(execFile);

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_SCREENSHOT_DIR = "E:\\my_data\\webchat_screenshots";
const DEFAULT_GLM_CLI = "D:\\zcode\\resources\\glm\\zcode.cjs";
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

function envFloat(name, fallback) {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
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

/** 近期对话条数限制，避免提示词无限膨胀 */
function sanitizeRecent(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw.slice(-8)) {
    const role = item?.role === "assistant" ? "assistant" : "user";
    const text = String(item?.text ?? "").trim().slice(0, 800);
    if (text) out.push({ role, text });
  }
  return out;
}

function buildPrompt(userText, recent, screenshotPath) {
  const lines = [
    screenshotPath
      ? "你是网页上的「AI 聊天」助手。用户在本机网页/Electron 应用里发消息，消息通常附带发送那一刻的主屏幕截图。"
      : "你是网页上的「AI 聊天」助手。用户在本机网页/Electron 应用里发消息（本条未附截图）。",
    "请结合上下文理解用户在做什么，再回答：先给结论，再给必要解释。用中文，简洁但完整。",
    "默认只分析和说明，不要修改文件、删除数据或启动外部服务；用户明确要求操作时，给出具体步骤即可，不要自行执行。",
  ];
  if (recent.length) {
    lines.push("", "【近期对话（供参考，时间倒序由远到近）】");
    for (const item of recent) {
      lines.push(`${item.role === "user" ? "用户" : "助手"}：${item.text}`);
    }
  }
  lines.push(
    "",
    "【用户消息】",
    userText ||
      "（本条没有文字，只发了截图。请根据截图说明你看到了什么，并主动提出现在能帮上什么。）",
  );
  if (screenshotPath) {
    lines.push("", "【截图文件】", screenshotPath);
  }
  return lines.join("\n");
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

async function runProcess(file, args, { cwd, timeout }) {
  try {
    const { stdout, stderr } = await execFileAsync(file, args, {
      cwd,
      timeout: Math.round(timeout * 1000),
      killSignal: "SIGKILL",
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    const text = cleanOutput(stdout) || cleanOutput(stderr);
    return { ok: true, text: text || "（没有文本输出）" };
  } catch (err) {
    if (err?.killed || err?.signal === "SIGKILL") {
      return { ok: false, text: `超时（>${Math.round(timeout)}s）` };
    }
    const detail = cleanOutput(err?.stderr) || cleanOutput(err?.stdout) || err?.message || String(err);
    return { ok: false, text: detail };
  }
}

function resolveCursorLauncher() {
  const home = env(
    "CHAT_LITE_CURSOR_HOME",
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "cursor-agent"),
  );
  const directIndex = path.join(home, "index.js");
  if (existsSync(path.join(home, "node.exe")) && existsSync(directIndex)) {
    return { file: path.join(home, "node.exe"), prefix: [directIndex] };
  }
  const versionsDir = path.join(home, "versions");
  if (!existsSync(versionsDir)) return null;
  const versionRe = /^\d{4}\.\d{1,2}\.\d{1,2}(?:-\d{2}-\d{2}-\d{2})?-[a-f0-9]+$/;
  const versionKey = (name) =>
    (name.match(/\d+/g) ?? []).map((n) => n.padStart(3, "0")).join("-");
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
  if (!best) return null;
  const versionDir = path.join(versionsDir, best);
  const nodeExe = path.join(versionDir, "node.exe");
  const indexJs = path.join(versionDir, "index.js");
  if (!existsSync(nodeExe) || !existsSync(indexJs)) return null;
  return { file: nodeExe, prefix: [indexJs] };
}

async function runGlm({ prompt, screenshotPath }) {
  const cli = env("CHAT_LITE_GLM_CLI", DEFAULT_GLM_CLI);
  if (!existsSync(cli)) {
    return { ok: false, text: `找不到 ZCode/GLM CLI：${cli}（可用 CHAT_LITE_GLM_CLI 指定）` };
  }
  const cwd = env("CHAT_LITE_GLM_CWD", REPO_ROOT);
  const args = [
    cli,
    "--prompt",
    prompt,
    "--attach",
    screenshotPath,
    "--cwd",
    cwd,
    "--mode",
    env("CHAT_LITE_GLM_MODE", "plan"),
    "--no-color",
  ];
  return runProcess(process.execPath, args, {
    cwd,
    timeout: envFloat("CHAT_LITE_GLM_TIMEOUT", 240),
  });
}

async function runCursor({ prompt }) {
  const launcher = resolveCursorLauncher();
  if (!launcher) {
    return { ok: false, text: "未找到 Cursor Agent CLI（%LOCALAPPDATA%\\cursor-agent），可用 CHAT_LITE_CURSOR_HOME 指定" };
  }
  const cwd = env("CHAT_LITE_CURSOR_CWD", REPO_ROOT);
  const args = [
    ...launcher.prefix,
    "--print",
    "--output-format",
    "text",
    "--mode",
    env("CHAT_LITE_CURSOR_MODE", "plan"),
    "--workspace",
    cwd,
    "--trust",
    prompt,
  ];
  return runProcess(launcher.file, args, {
    cwd,
    timeout: envFloat("CHAT_LITE_CURSOR_TIMEOUT", 240),
  });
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
 * POST /api/chat-lite：{ text, backend: "glm"|"cursor"|"buddy", screenshotPath?, shot?, recent?: [{role,text}] }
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
  const backend = body?.backend === "cursor" ? "cursor" : body?.backend === "buddy" ? "buddy" : "glm";
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const recent = sanitizeRecent(body?.recent);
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

  const prompt = backend === "buddy" ? text : buildPrompt(text, recent, screenshotPath);
  const startedAt = Date.now();
  let result;
  try {
    result = backend === "buddy"
      ? await runBuddy({ text, screenshotPath })
      : backend === "cursor"
        ? await runCursor({ prompt, screenshotPath })
        : await runGlm({ prompt, screenshotPath });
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
