// 监督代理：页面按钮启动（默认不启动），启动后每 10 分钟对整块虚拟屏幕截图，
// 交给视觉模型分析「用户此刻在干什么」，分析记录落盘并回显到页面。
// 与 paAgentControl 同一套挂接方式：chat-proxy 最前面调用 handleSupervisorAgent，
// 经 Vite 的 /api 代理暴露为 /api/supervisor/*。定时器挂在 chat-proxy 进程内，
// chat-proxy 重启即回到「未启动」，符合默认不启动的约定。
// 模型候选从 ZCode 的 ~/.zcode/v2/provider_config.json 运行时读取（Key 不进 git）：
// grok-4.6 渠道优先（注意 rab 网关没有 grok-4.6 渠道，grok-4.6 在 freegrok/wawazz 等），
// 末尾 rab 的 grok-4.7 兜底；env SUPERVISOR_BASE_URL/KEY/MODEL 可整体覆盖。
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const MY_DATA_ROOT = (process.env.SW_DATA_DIR ?? "E:\\my_data").trim() || "E:\\my_data";
const DATA_DIR = path.join(MY_DATA_ROOT, "supervisor_agent");
const SHOT_DIR = path.join(DATA_DIR, "screenshots");
const HISTORY_FILE = path.join(DATA_DIR, "history.jsonl");

const DEFAULT_MODEL_LABEL = process.env.SUPERVISOR_MODEL?.trim() || "grok-4.6";

const INTERVAL_MS = 10 * 60 * 1000; // 每 10 分钟一轮
const SHOT_MAX_WIDTH = 1600; // 截图缩放宽度，控制 base64 体积
const ANALYSIS_TIMEOUT_MS = 5 * 60 * 1000; // grok 思考可能数分钟（网关不流式推思考内容）
const HISTORY_KEEP = 360; // 历史记录保留条数（10 分钟一条 ≈ 60 小时）
const SHOT_KEEP = 72; // 截图文件保留张数（≈12 小时）
const EVENT_LOG_MAX = 200;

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
  running: false, // 默认不启动
  busy: false, // 当前这一轮（截图或分析）是否在跑
  timer: null,
  startedAt: 0,
  nextCaptureAt: 0,
  captureCount: 0,
  lastError: "",
  lastEntry: null,
  events: [],
  activeKey: "", // 上次成功的候选（baseUrl|model），粘性置顶
  activeModel: "", // 上次成功用的模型
  activeSource: "", // 上次成功候选的来源
};

function logEvent(level, msg) {
  state.events.push({ ts: Date.now(), level, msg });
  if (state.events.length > EVENT_LOG_MAX) state.events.splice(0, state.events.length - EVENT_LOG_MAX);
  if (level === "error") state.lastError = `${new Date().toLocaleString("zh-CN", { hour12: false })} ${msg}`;
  console.log(`[supervisor] ${msg}`);
}

/** 模型候选：按用户要求优先 grok-4.6——但实测 rab 网关没有 grok-4.6 渠道（503
 * model_not_found），grok-4.6 挂在 ZCode 配置的其他网关（freegrok/wawazz 等）上，
 * 所以把 ZCode provider_config.json 里所有 grok-4.6 渠道按顺序列为候选，末尾追加
 * rab 的 grok-4.7 兜底（实测可用）。哪轮成功就固定用哪个（粘性置顶）。
 * Key 只从本机 ZCode 配置读，不进 git；env SUPERVISOR_BASE_URL/KEY/MODEL 可整体覆盖。 */
function loadModelCandidates() {
  if (process.env.SUPERVISOR_BASE_URL && process.env.SUPERVISOR_API_KEY) {
    return [
      {
        baseUrl: process.env.SUPERVISOR_BASE_URL.replace(/\/+$/, ""),
        apiKey: process.env.SUPERVISOR_API_KEY,
        model: process.env.SUPERVISOR_MODEL?.trim() || "grok-4.6",
        source: "env",
      },
    ];
  }
  let candidates = [];
  try {
    const cfgPath = path.join(os.homedir(), ".zcode", "v2", "provider_config.json");
    const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
    const rules = cfg?.config?.providerConfigRules?.providerRules ?? [];
    const clean = (u) => String(u).replace(/\/+$/, "");
    for (const rule of rules) {
      const baseUrl = rule?.config?.api?.baseUrl;
      const apiKey = rule?.config?.access?.apiKey;
      if (!baseUrl || !apiKey) continue;
      for (const m of rule?.config?.personalModelIds ?? []) {
        if (/grok-4\.6/i.test(String(m))) {
          candidates.push({
            baseUrl: clean(baseUrl),
            apiKey: String(apiKey),
            model: String(m),
            source: `zcode:${rule.providerName}`,
          });
        }
      }
    }
    const rab =
      rules.find((r) => r?.providerName === "rab") ??
      rules.find((r) => String(r?.config?.api?.baseUrl || "").includes("rabbitapi"));
    if (rab?.config?.api?.baseUrl && rab?.config?.access?.apiKey) {
      candidates.push({
        baseUrl: clean(rab.config.api.baseUrl),
        apiKey: String(rab.config.access.apiKey),
        model: "grok-4.7",
        source: "zcode:rab（grok-4.7 兜底）",
      });
    }
  } catch {
    // 配置读不到则候选为空，状态页会提示
  }
  // 粘性：上次成功的候选排最前，避免每轮先撞一遍失败渠道
  const sticky = state.activeKey;
  candidates.sort((a, b) =>
    `${a.baseUrl}|${a.model}` === sticky ? -1 : `${b.baseUrl}|${b.model}` === sticky ? 1 : 0,
  );
  return candidates;
}

/** ffmpeg gdigrab 全屏（整块虚拟屏，含多显示器）截图 → 缩放 → 存 JPEG；返回文件路径。
 * 不用 PowerShell：CopyFromScreen 脚本会被 Defender AMSI 拦（ScriptContainedMaliciousContent）。 */
async function captureScreenshot(outPath) {
  try {
    await execFileAsync(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "gdigrab",
        "-i",
        "desktop",
        "-frames:v",
        "1",
        "-vf",
        `scale=${SHOT_MAX_WIDTH}:-2`,
        "-q:v",
        "3",
        outPath,
      ],
      { timeout: 30_000, windowsHide: true },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("ENOENT")) {
      throw new Error("未找到 ffmpeg，无法截图（监督代理截图依赖 ffmpeg，请先安装）");
    }
    throw new Error(`ffmpeg 截图失败：${msg.slice(0, 200)}`);
  }
  if (!existsSync(outPath) || statSync(outPath).size < 1024) {
    throw new Error("截图文件未生成或过小（屏幕可能锁定）");
  }
}

/** 调 OpenAI chat/completions 兼容接口让视觉模型看图分析（单个候选渠道） */
async function analyzeWithOneCandidate(cand, imagePath) {
  const b64 = readFileSync(imagePath).toString("base64");
  const body = {
    model: cand.model,
    max_tokens: 800,
    messages: [
      {
        role: "system",
        content:
          "你是用户电脑上的桌面监督代理。用户会定时发来自己电脑的全屏截图，" +
          "你要客观说明用户此刻在干什么。只描述与判断有关的信息，不要泄露截图里的敏感内容原文（如密码、聊天隐私）。",
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text:
              "这是用户电脑当前的全屏截图。请用中文 2~4 句分析：1) 正在用什么应用/网页/文档，大致在做什么事；" +
              "2) 这属于 工作/学习、创作、娱乐摸鱼还是离开状态；3) 一句话建议（如果在摸鱼就提醒回到正事）。" +
              "如果截图全黑或锁屏，直接说明「屏幕未解锁/无内容」。",
          },
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${b64}` } },
        ],
      },
    ],
  };
  const res = await fetch(`${cand.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${cand.apiKey}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ANALYSIS_TIMEOUT_MS),
  });
  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`API ${res.status}：${raw.slice(0, 300)}`);
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(`API 返回非 JSON：${raw.slice(0, 300)}`);
  }
  const content = data?.choices?.[0]?.message?.content;
  const text = typeof content === "string" ? content.trim() : Array.isArray(content)
    ? content.map((p) => (typeof p === "string" ? p : p?.text ?? "")).join("").trim()
    : "";
  if (!text) throw new Error(`API 未返回分析内容：${raw.slice(0, 300)}`);
  return text;
}

/** 逐个候选渠道尝试分析，成功的记为粘性首选；全部失败抛最后一个错误 */
async function analyzeWithFallback(imagePath) {
  const candidates = loadModelCandidates();
  if (candidates.length === 0) {
    throw new Error("未找到模型候选：读不到 ZCode provider_config.json 且未设 SUPERVISOR_* 环境变量");
  }
  let lastErr = null;
  for (const cand of candidates) {
    try {
      const text = await analyzeWithOneCandidate(cand, imagePath);
      state.activeKey = `${cand.baseUrl}|${cand.model}`;
      state.activeModel = cand.model;
      state.activeSource = cand.source;
      return { text, model: cand.model, source: cand.source };
    } catch (err) {
      lastErr = err;
      const host = String(cand.baseUrl).replace(/^https?:\/\//, "");
      logEvent("info", `候选 ${cand.model} @ ${host} 失败，换下一个`);
    }
  }
  throw lastErr ?? new Error("所有模型候选都失败");
}

function readHistory() {
  try {
    const text = readFileSync(HISTORY_FILE, "utf8");
    const out = [];
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      try {
        const e = JSON.parse(t);
        if (e && typeof e.ts === "number") out.push(e);
      } catch {}
    }
    return out;
  } catch {
    return [];
  }
}

function appendHistory(entry) {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    const all = [...readHistory(), entry];
    const trimmed = all.slice(-HISTORY_KEEP);
    // 追加时顺手按保留条数重写，避免文件无限增长
    writeFileSync(HISTORY_FILE, trimmed.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
  } catch (err) {
    logEvent("error", `写历史记录失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

function cleanupOldShots() {
  try {
    if (!existsSync(SHOT_DIR)) return;
    const files = readdirSync(SHOT_DIR)
      .filter((f) => f.startsWith("shot-") && f.endsWith(".jpg"))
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

/** 一轮 = 截图 → 分析 → 落历史。manual=true 表示页面「立即截图」手动触发 */
async function runCycle(manual) {
  if (state.busy) {
    logEvent("info", "上一轮还没跑完，跳过本轮");
    return { ok: false, message: "上一轮仍在进行中，稍后再试" };
  }
  state.busy = true;
  const ts = Date.now();
  const shotPath = path.join(SHOT_DIR, `shot-${ts}.jpg`);
  const started = Date.now();
  try {
    mkdirSync(SHOT_DIR, { recursive: true });
    logEvent("info", manual ? "手动触发截图…" : "定时截图…");
    await captureScreenshot(shotPath);
    logEvent("info", `截图完成（${(statSync(shotPath).size / 1024).toFixed(0)} KB），调用模型分析…`);
    const { text: analysis, model } = await analyzeWithFallback(shotPath);
    const entry = {
      ts,
      durationMs: Date.now() - started,
      manual: Boolean(manual),
      model,
      imageFile: path.basename(shotPath),
      analysis,
    };
    appendHistory(entry);
    state.lastEntry = entry;
    state.captureCount += 1;
    logEvent("info", `分析完成（${(entry.durationMs / 1000).toFixed(0)}s）：${analysis.slice(0, 60)}…`);
    cleanupOldShots();
    return { ok: true, entry };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logEvent("error", `本轮失败：${msg}`);
    const entry = {
      ts,
      durationMs: Date.now() - started,
      manual: Boolean(manual),
      model: state.activeModel || DEFAULT_MODEL_LABEL,
      imageFile: existsSync(shotPath) ? path.basename(shotPath) : "",
      analysis: "",
      error: msg,
    };
    appendHistory(entry);
    state.lastEntry = entry;
    return { ok: false, message: msg };
  } finally {
    state.busy = false;
  }
}

function scheduleNext(delayMs) {
  if (state.timer) clearTimeout(state.timer);
  state.nextCaptureAt = Date.now() + delayMs;
  state.timer = setTimeout(async () => {
    state.timer = null;
    if (!state.running) return;
    await runCycle(false);
    if (state.running) scheduleNext(INTERVAL_MS);
  }, delayMs);
}

export async function handleSupervisorAgent(req, res) {
  const pathname = String(req.url || "").split(/[?#]/)[0];
  if (!pathname.startsWith("/api/supervisor")) return false;

  try {
    if (req.method === "GET" && pathname === "/api/supervisor/status") {
      const candidates = loadModelCandidates();
      const history = readHistory().slice(-50).reverse(); // 新→旧，页面直接渲染
      json(res, 200, {
        running: state.running,
        busy: state.busy,
        startedAt: state.startedAt,
        nextCaptureAt: state.nextCaptureAt,
        captureCount: state.captureCount,
        intervalMs: INTERVAL_MS,
        defaultModel: DEFAULT_MODEL_LABEL,
        activeModel: state.activeModel,
        activeSource: state.activeSource,
        candidates: candidates.map((c) => ({ model: c.model, source: c.source, baseUrl: c.baseUrl })),
        lastError: state.lastError,
        lastEntry: state.lastEntry,
        events: state.events.slice(-100),
        history,
        dataDir: DATA_DIR,
        historyFile: HISTORY_FILE,
        platform: process.platform,
      });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/supervisor/start") {
      if (process.platform !== "win32") {
        json(res, 200, { success: false, message: "监督代理目前仅 Windows 上可用（截图依赖 PowerShell）。" });
        return true;
      }
      if (state.running) {
        json(res, 200, { success: true, message: "监督代理已在运行，无需再次启动。" });
        return true;
      }
      state.running = true;
      state.startedAt = Date.now();
      state.lastError = "";
      logEvent("info", `监督代理已启动：每 ${INTERVAL_MS / 60000} 分钟截图一次，模型候选 ${loadModelCandidates().length} 个`);
      scheduleNext(2_000); // 启动后 2 秒先截第一张
      json(res, 200, {
        success: true,
        message: `监督代理已启动：马上截第一张，之后每 ${INTERVAL_MS / 60000} 分钟一轮（模型 ${DEFAULT_MODEL_LABEL}，不可用自动回退 grok-4.7）。`,
      });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/supervisor/stop") {
      if (!state.running) {
        json(res, 200, { success: true, message: "监督代理未在运行。" });
        return true;
      }
      state.running = false;
      if (state.timer) {
        clearTimeout(state.timer);
        state.timer = null;
      }
      state.nextCaptureAt = 0;
      logEvent("info", "监督代理已停止");
      json(res, 200, { success: true, message: "监督代理已停止（不再截图分析）。" });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/supervisor/capture-now") {
      await readJsonBody(req);
      const result = await runCycle(true);
      json(res, 200, result.ok
        ? { success: true, message: "已完成一轮截图分析。", entry: result.entry }
        : { success: false, message: `本轮失败：${result.message}` });
      return true;
    }

    // 截图回看：/api/supervisor/snapshot?ts=<毫秒时间戳>
    if (req.method === "GET" && pathname === "/api/supervisor/snapshot") {
      const url = new URL(req.url || "", "http://127.0.0.1");
      const ts = Number(url.searchParams.get("ts") || 0);
      const entry = readHistory().find((e) => e.ts === ts);
      const file = entry?.imageFile ? path.join(SHOT_DIR, entry.imageFile) : "";
      if (!file || !existsSync(file)) {
        json(res, 404, { error: "截图不存在（可能已按保留张数清理）" });
        return true;
      }
      const buf = readFileSync(file);
      res.writeHead(200, {
        "Content-Type": "image/jpeg",
        "Cache-Control": "no-store",
        "Content-Length": buf.length,
      });
      res.end(buf);
      return true;
    }

    json(res, 404, { success: false, message: `未知的监督代理接口：${req.method} ${pathname}` });
  } catch (err) {
    json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err) });
  }
  return true;
}
