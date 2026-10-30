// 监督代理：页面按钮启动（默认不启动），启动后每 10 分钟对整块虚拟屏幕截图，
// 交给视觉模型分析「用户此刻在干什么」，分析记录落盘并回显到页面。
// 分析结论默认推桌面字幕条（desktop_subtitle.py）并语音朗读（game_buddy.say），
// 开关见 /api/supervisor/announce，持久化在 DATA_DIR/settings.json。
// 与 paAgentControl 同一套挂接方式：chat-proxy 最前面调用 handleSupervisorAgent，
// 经 Vite 的 /api 代理暴露为 /api/supervisor/*。定时器挂在 chat-proxy 进程内，
// chat-proxy 重启即回到「未启动」，符合默认不启动的约定。
// 模型候选从 ZCode 的 ~/.zcode/v2/provider_config.json 运行时读取（Key 不进 git）。
// 2026-09-30 用户拍板：强制 grok-4.7（rab 网关）。之前试过 grok-4.6 优先的多候选链，
// 但 rab 上没有 4.6 渠道、4.6 网关（freegrok/wawazz 等）时好时坏，不如固定 rab+4.7。
// env SUPERVISOR_BASE_URL/KEY/MODEL 可整体覆盖。
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { readDailySchedule } from "./dailyScheduleStore.mjs";
import { resolveFfmpegPath } from "./ffmpegPath.mjs";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MY_DATA_ROOT = (process.env.SW_DATA_DIR ?? "E:\\my_data").trim() || "E:\\my_data";
const DATA_DIR = path.join(MY_DATA_ROOT, "supervisor_agent");
const SHOT_DIR = path.join(DATA_DIR, "screenshots");
const HISTORY_FILE = path.join(DATA_DIR, "history.jsonl");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");

const DEFAULT_MODEL_LABEL = process.env.SUPERVISOR_MODEL?.trim() || "grok-4.7";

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

// —— 分析结论播报：桌面字幕 + 语音朗读，字幕读完自动隐藏 ——
// 字幕：复用仓库根目录 desktop_subtitle.py（与 Kira 回复共用同一条字幕条）：
//   推结构化 show{id,text}（没有实例就 pythonw 拉起再推），念完/读完推 hide{id}
//   只收回自己那条，不会误伤期间 Kira 推的其他字幕。
// 语音：复用 python -m game_buddy.say（gsv 优先、edge 兜底，与 Kira 语音同链路），
//   detached 拉起念完即退，chat-proxy 不等它；念完的时机用于字幕收回。
// 开关存 DATA_DIR/settings.json，chat-proxy 重启后保留；页面「字幕/语音」勾选可切。

const announceSettings = loadAnnounceSettings();

function loadAnnounceSettings() {
  try {
    const s = JSON.parse(readFileSync(SETTINGS_FILE, "utf8"));
    return { subtitle: s?.subtitle !== false, voice: s?.voice !== false };
  } catch {
    return { subtitle: true, voice: true };
  }
}

function saveAnnounceSettings() {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    let old = {};
    try {
      old = JSON.parse(readFileSync(SETTINGS_FILE, "utf8")) || {};
    } catch {}
    writeFileSync(SETTINGS_FILE, JSON.stringify({ ...old, ...announceSettings }, null, 2), "utf8");
  } catch (err) {
    logEvent("error", `写播报设置失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

const SUBTITLE_PORT = Number(process.env.KIRA_SUBTITLE_PORT || 8795);

function desktopSubtitleScriptPath() {
  const candidates = [path.resolve(__dirname, "..", "..", "desktop_subtitle.py"), "C:\\code\\desktop_subtitle.py"];
  return candidates.find((p) => existsSync(p)) ?? candidates[0];
}

function pushSubtitlePayload(payload) {
  const buf = Buffer.from(typeof payload === "string" ? payload : JSON.stringify(payload), "utf8");
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port: SUBTITLE_PORT });
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      sock.removeAllListeners();
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(1000);
    sock.once("connect", () => sock.end(buf, () => done(true)));
    sock.once("timeout", () => done(false));
    sock.once("error", () => done(false));
  });
}

async function launchSubtitleProcess(preview) {
  const script = desktopSubtitleScriptPath();
  if (!existsSync(script)) return `找不到字幕脚本：${script}`;
  const exes = process.platform === "win32" ? ["pythonw", "pyw", "python"] : ["python3", "python"];
  for (const exe of exes) {
    const ok = await new Promise((resolve) => {
      const child = spawn(exe, [script, preview], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        env: { ...process.env, KIRA_SUBTITLE_PORT: String(SUBTITLE_PORT) },
      });
      child.once("error", () => resolve(false));
      child.once("spawn", () => {
        child.unref();
        resolve(true);
      });
    });
    if (ok) return "";
  }
  return "拉不起桌面字幕：本机没有 pythonw / pyw / python";
}

/** 推一条带 id 的 show；返回 {pushed, id}，供「读完隐藏」按 id 收回 */
async function announceSubtitle(text) {
  const body = text.replace(/\*{1,3}/g, "").replace(/\s+/g, " ").trim();
  if (!body) return { pushed: false, id: "" };
  const id = `sup-${Date.now()}`;
  const show = { cmd: "show", id, text: body };
  if (await pushSubtitlePayload(show)) return { pushed: true, id };
  const preview = body.length > 1500 ? `${body.slice(0, 1500)}…` : body;
  const launchError = await launchSubtitleProcess(preview);
  if (launchError) {
    logEvent("error", `桌面字幕失败：${launchError}`);
    return { pushed: false, id };
  }
  for (let i = 0; i < 25; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (await pushSubtitlePayload(show)) return { pushed: true, id };
  }
  logEvent("error", "桌面字幕已拉起但推文本失败");
  return { pushed: false, id };
}

let voiceProc = null;

/** gsv 常驻服务（gsv-tts-lite，默认 8790）是否在跑 */
function probePort(port, timeoutMs = 500) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    const done = (ok) => {
      sock.removeAllListeners();
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => done(true));
    sock.once("timeout", () => done(false));
    sock.once("error", () => done(false));
  });
}

/** 朗读前清洗：去掉 markdown 痕迹（**加粗**、# 标题、序号），念出来/显示都顺眼 */
function cleanTextForSpeech(text) {
  return text
    .replace(/`+/g, "")
    .replace(/\*{1,3}/g, "")
    .replace(/^\s*#{1,6}\s*/gm, "")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/^\s*\d+[).、．]\s*/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** CPU 推理慢，播报只念前两句（≤80 字），全文在字幕和页面历史里看 */
function shortenForVoice(text, maxChars = 80) {
  const sentences = text.split(/(?<=[。！？!?])/).filter((s) => s.trim());
  let out = "";
  for (const s of sentences) {
    if (out && out.length + s.length > maxChars) break;
    out += s;
    if (out.length >= maxChars) break;
  }
  return (out || text.slice(0, maxChars)).trim();
}

/** 拉起 say 朗读；resolve(true)=进程自然退出（≈念完），false=没念（跳过/失败/卡住超时） */
function announceVoice(text) {
  const body = shortenForVoice(cleanTextForSpeech(text));
  if (!body) return Promise.resolve(false);
  if (voiceProc && voiceProc.exitCode === null) {
    logEvent("info", "上一条语音还没念完，跳过本次朗读（字幕不受影响）");
    return Promise.resolve(false);
  }
  const myPythonDir = path.resolve(__dirname, "..", "..", "my_python");
  const venvPython = path.join(myPythonDir, ".venv", "Scripts", "python.exe");
  const exes = existsSync(venvPython) ? [venvPython, "python"] : ["python"];
  // config.yaml 配的天津风（amatsukaze）预设要 181-*.mp3 参考音频（没进 git，只在那台电脑有）；
  // 本机没有就换同样二次元的蔚蓝档案预设 laffey_anan（bu/laffey/AnAn 参考音频在库里）
  const amatsukazeAudio = path.join(myPythonDir, "ptools", "tts", "181-Intro.mp3");
  const charOverride = existsSync(amatsukazeAudio) ? null : "laffey_anan";
  const tryExe = (exe, env) =>
    new Promise((resolve) => {
      const child = spawn(exe, ["-m", "game_buddy.say", body], {
        cwd: myPythonDir,
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        env,
      });
      child.once("error", () => resolve(null));
      child.once("spawn", () => resolve(child));
    });
  return (async () => {
    // gsv 没在跑的机器上传短等待，say.py 快速回落 edge-tts，不然要干等 180s 模型加载
    // 端口按 config.yaml 的 gsv_lite_url（8791）优先，gsv.py 内置默认 8790 兜底
    const gsvUp = (await probePort(8791)) || (await probePort(8790));
    const env = {
      ...process.env,
      ...(charOverride ? { GSV_CHARACTER: charOverride } : {}),
      ...(gsvUp ? {} : { GSV_LITE_WAIT_S: "2" }),
    };
    for (const exe of exes) {
      const child = await tryExe(exe, env);
      if (child) {
        voiceProc = child;
        child.unref();
        logEvent(
          "info",
          `语音朗读已发起（${path.basename(exe)}，gsv ${gsvUp ? "在线" : "离线走 edge"}${
            charOverride ? `，音色 ${charOverride}` : ""
          }）`,
        );
        return await Promise.race([
          new Promise((resolve) => child.once("close", () => resolve(true))),
          sleep(VOICE_WAIT_CAP_MS).then(() => false),
        ]);
      }
    }
    logEvent("error", "语音朗读失败：本机没有可用的 python（game_buddy.say）");
    return false;
  })();
}

const SUBTITLE_MIN_SHOW_MS = 8_000; // 没有语音时字幕至少亮多久
const SUBTITLE_MAX_SHOW_MS = 180_000;
const SUBTITLE_HIDE_GRACE_MS = 600; // 语音念完后再留零点几秒收尾
const VOICE_WAIT_CAP_MS = 300_000; // say 进程卡住时最多陪它等 5 分钟

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 无语音时的展示时长：按 ≈3.5 字/秒估阅读时间，8s ~ 3min */
function estimateSubtitleShowMs(text) {
  const chars = text.replace(/\s+/g, "").length;
  return Math.min(SUBTITLE_MAX_SHOW_MS, Math.max(SUBTITLE_MIN_SHOW_MS, chars * 285));
}

/** 一轮分析成功后播报：字幕 + 语音；字幕读完（语音念完，或无语音按估时）自动按 id
 * 收回——期间 Kira 或新一轮推了别的内容时，hide 因 id 不匹配不会误伤。 */
function announceAnalysis(analysis) {
  const body = String(analysis || "").trim();
  if (!body) return;
  const text = `监督代理：${body}`;
  const voiceDoneP = announceSettings.voice ? announceVoice(text) : null;
  if (!announceSettings.subtitle) return;
  void (async () => {
    const shown = await announceSubtitle(text);
    if (!shown.pushed) return;
    const shownAt = Date.now();
    const voiceFinished = voiceDoneP ? await voiceDoneP : false;
    const elapsed = Date.now() - shownAt;
    const waitMs =
      Math.max(0, estimateSubtitleShowMs(text) - elapsed) +
      (voiceFinished ? SUBTITLE_HIDE_GRACE_MS : 0);
    await sleep(waitMs);
    await pushSubtitlePayload({ cmd: "hide", id: shown.id });
  })().catch(() => {});
}

/** 模型候选：强制 grok-4.7 @ rab（2026-09-30 用户拍板）。apiKey/baseUrl 运行时从
 * ZCode provider_config.json 的 rab 条目读，Key 不进 git；env SUPERVISOR_BASE_URL/
 * SUPERVISOR_API_KEY（可选 SUPERVISOR_MODEL）可整体覆盖。 */
function loadModelCandidates() {
  if (process.env.SUPERVISOR_BASE_URL && process.env.SUPERVISOR_API_KEY) {
    return [
      {
        baseUrl: process.env.SUPERVISOR_BASE_URL.replace(/\/+$/, ""),
        apiKey: process.env.SUPERVISOR_API_KEY,
        model: DEFAULT_MODEL_LABEL,
        source: "env",
      },
    ];
  }
  try {
    const cfgPath = path.join(os.homedir(), ".zcode", "v2", "provider_config.json");
    const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
    const rules = cfg?.config?.providerConfigRules?.providerRules ?? [];
    const rab =
      rules.find((r) => r?.providerName === "rab") ??
      rules.find((r) => String(r?.config?.api?.baseUrl || "").includes("rabbitapi"));
    if (rab?.config?.api?.baseUrl && rab?.config?.access?.apiKey) {
      return [
        {
          baseUrl: String(rab.config.api.baseUrl).replace(/\/+$/, ""),
          apiKey: String(rab.config.access.apiKey),
          model: DEFAULT_MODEL_LABEL,
          source: "zcode:rab",
        },
      ];
    }
  } catch {
    // 配置读不到则候选为空，状态页会提示
  }
  return [];
}

/** ffmpeg gdigrab 全屏（整块虚拟屏，含多显示器）截图 → 缩放 → 存 JPEG；返回文件路径。
 * 不用 PowerShell：CopyFromScreen 脚本会被 Defender AMSI 拦（ScriptContainedMaliciousContent）。
 * ffmpeg 路径走 ffmpegPath.mjs 解析（本机 PATH 里没有，2026-10-30 落了静态版到 E:\my_data\bin）。 */
async function captureScreenshot(outPath) {
  try {
    await execFileAsync(
      resolveFfmpegPath(),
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

/** 当前日期时间上下文：2026-09-30（周三）20:45 这种一行 */
function nowContext() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const week = "日一二三四五六"[d.getDay()];
  return { date, hm, line: `现在是 ${date}（周${week}）${hm}` };
}

/** 今天的日程表（<my_data>/daily_schedule/日期.json）→ 给模型的文本；读不到返回空串 */
async function scheduleContext(date) {
  try {
    const r = await readDailySchedule(date);
    if (!r.ok || !r.exists || !Array.isArray(r.schedule?.items) || r.schedule.items.length === 0) return "";
    const { hm } = nowContext();
    const lines = r.schedule.items.map((it) => {
      const time = it.end ? `${it.start}-${it.end}` : it.start || "不限时";
      return `- ${time} ${it.title}${it.note ? `：${it.note}` : ""}${it.done ? "（已完成）" : ""}`;
    });
    const cur = r.schedule.items.find((it) => it.start && it.end && it.start <= hm && hm < it.end);
    const next = r.schedule.items
      .filter((it) => it.start && it.start > hm)
      .sort((a, b) => a.start.localeCompare(b.start))[0];
    const curLine = cur
      ? `按日程此刻应在进行：${cur.start}-${cur.end} ${cur.title}`
      : next
        ? `日程此刻没有进行中的项目，下一项是 ${next.start} ${next.title}`
        : "今天日程上的项目都已过点";
    return [r.schedule.summary ? `今日安排主题：${r.schedule.summary}` : "", lines.join("\n"), curLine]
      .filter(Boolean)
      .join("\n");
  } catch {
    return "";
  }
}

/** 调 OpenAI chat/completions 兼容接口让视觉模型看图分析（单个候选渠道）；
 * baseUrl 含 /api/anthropic（GLM Coding Plan 套餐端点）时走 Anthropic messages 协议。 */
async function analyzeWithOneCandidate(cand, imagePath, ctx) {
  const b64 = readFileSync(imagePath).toString("base64");
  const systemText =
    "你是用户电脑上的桌面监督代理。用户会定时发来自己电脑的全屏截图，" +
    "你要客观说明用户此刻在干什么。只描述与判断有关的信息，不要泄露截图里的敏感内容原文（如密码、聊天隐私）。";
  const userText =
    `${ctx.timeLine}。\n` +
    (ctx.scheduleText ? `用户今天的日程安排：\n${ctx.scheduleText}\n\n` : "") +
    "这是用户电脑当前的全屏截图。请用中文 2~4 句分析：1) 正在用什么应用/网页/文档，大致在做什么事；" +
    "2) 这属于 工作/学习、创作、娱乐摸鱼还是离开状态；3) 一句话建议（有日程就对照：此刻日程上有正事却在娱乐摸鱼，" +
    "就点名该做的那项提醒回去；没有日程或已过点就给正常建议）。" +
    "如果截图全黑或锁屏，直接说明「屏幕未解锁/无内容」。";

  if (/\/api\/anthropic/.test(cand.baseUrl)) {
    const url = cand.baseUrl.replace(/\/+$/, "") + "/v1/messages";
    const doFetch = (withNoThinking) =>
      fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": cand.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: cand.model,
          max_tokens: 800,
          system: systemText,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: userText },
                { type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64 } },
              ],
            },
          ],
          ...(withNoThinking ? { thinking: { type: "disabled" } } : {}),
        }),
        signal: AbortSignal.timeout(ANALYSIS_TIMEOUT_MS),
      });
    let res = await doFetch(true);
    if (!res.ok && res.status === 400) {
      const retry = await doFetch(false);
      if (retry.ok) res = retry;
    }
    const raw = await res.text();
    if (!res.ok) throw new Error(`API ${res.status}：${raw.slice(0, 300)}`);
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error(`API 返回非 JSON：${raw.slice(0, 300)}`);
    }
    const text = (data?.content ?? [])
      .map((b) => (b?.type === "text" || typeof b?.text === "string" ? b?.text ?? "" : ""))
      .join("")
      .trim();
    if (!text) throw new Error(`API 未返回分析内容：${raw.slice(0, 300)}`);
    return text;
  }

  const body = {
    model: cand.model,
    max_tokens: 800,
    messages: [
      { role: "system", content: systemText },
      {
        role: "user",
        content: [
          { type: "text", text: userText },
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
async function analyzeWithFallback(imagePath, ctx) {
  const candidates = loadModelCandidates();
  if (candidates.length === 0) {
    throw new Error("未找到模型候选：读不到 ZCode provider_config.json 且未设 SUPERVISOR_* 环境变量");
  }
  let lastErr = null;
  for (const cand of candidates) {
    try {
      const text = await analyzeWithOneCandidate(cand, imagePath, ctx);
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
    const now = nowContext();
    const scheduleText = await scheduleContext(now.date);
    logEvent("info", scheduleText ? "已附加时间+今日日程表进提示词" : "已附加时间进提示词（今天没有日程数据）");
    const { text: analysis, model } = await analyzeWithFallback(shotPath, {
      timeLine: now.line,
      scheduleText,
    });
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
    announceAnalysis(analysis);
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
        announce: { ...announceSettings },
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

    // 播报开关：{subtitle?:boolean, voice?:boolean}，存 settings.json 重启保留
    if (req.method === "POST" && pathname === "/api/supervisor/announce") {
      const body = await readJsonBody(req);
      if (typeof body?.subtitle === "boolean") announceSettings.subtitle = body.subtitle;
      if (typeof body?.voice === "boolean") announceSettings.voice = body.voice;
      saveAnnounceSettings();
      logEvent("info", `播报设置：字幕 ${announceSettings.subtitle ? "开" : "关"}，语音 ${announceSettings.voice ? "开" : "关"}`);
      json(res, 200, { success: true, announce: { ...announceSettings } });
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
