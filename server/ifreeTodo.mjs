// feudal.ifree.page/todo/ 待办页：任务写公网，不走组网。
//   关机前把明天要做的事写到页上，chat-proxy 每天读一次，
//   有内容逐条投进 /api/taskbar-notify，第二天任务栏铃铛里能看到。
//   本机→web 前端（185.27.134.133）经移动宽带出去路由常断，FTP（.11）正常，
//   所以读写统一走 FTP（curl ftpupload.net）；HTTPS 页只作手机/外网浏览器编辑口，
//   两边读写的是同一个 todo-data.json。
//
// 配置 .local/ifree-todo.json（gitignore，deploy-ifree-todo.mjs 生成）：
//   {url, key, ftpUser, ftpPass, ftpHost?}
// 状态 .local/ifree-todo-state.json {lastDate}：一天只投一次；
//   拉取失败不记日期，下轮（30 分钟）自动重试。
//
// HTTP：
//   GET  /api/ifree-todo   → {ok, url, tasks, updated}（url 带 key，浏览器可直接开）
//   POST /api/ifree-todo   → body {tasks:"..."|数组}，FTP 覆盖写 todo-data.json
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CONF_PATH = fileURLToPath(new URL("../.local/ifree-todo.json", import.meta.url));
const STATE_PATH = fileURLToPath(new URL("../.local/ifree-todo-state.json", import.meta.url));
const DATA_REMOTE = "feudal.ifree.page/htdocs/todo/todo-data.json";
const POLL_MS = 30 * 60 * 1000;
const PUSH_MAX = 12; // 一天最多投几条，超出折叠成一条「还有 N 条」

let taskbarNotifyHook = null;
let taskbarListHook = null;

function loadConf() {
  try {
    const c = JSON.parse(fs.readFileSync(CONF_PATH, "utf8"));
    if (typeof c.url !== "string" || !c.url) return null;
    return c;
  } catch {
    return null;
  }
}

/** 页地址（带 key）：菜单「待办页」打开用；没配 key 返回裸地址。 */
export function ifreeTodoPageUrl() {
  const c = loadConf();
  if (!c) return "";
  return c.key ? `${c.url}?k=${encodeURIComponent(c.key)}` : c.url;
}

function curl(args) {
  return new Promise((resolve, reject) => {
    execFile(
      "curl",
      args,
      { timeout: 45_000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(String(stderr || err.message || err).trim()));
        else resolve(String(stdout));
      },
    );
  });
}

function normalizeTasks(list) {
  return (Array.isArray(list) ? list : [])
    .map((t) => String(t ?? "").trim().slice(0, 300))
    .filter(Boolean)
    .slice(0, 200);
}

/** FTP 拉 todo-data.json → {tasks, updated}；文件不存在 = 空。 */
async function readRemote() {
  const c = loadConf();
  if (!c?.ftpUser || !c?.ftpPass) throw new Error("未配置 ftpUser/ftpPass");
  const host = c.ftpHost || "ftpupload.net";
  let out;
  try {
    out = await curl([
      "-sS",
      "--connect-timeout",
      "20",
      "-u",
      `${c.ftpUser}:${c.ftpPass}`,
      `ftp://${host}/${DATA_REMOTE}`,
    ]);
  } catch (e) {
    // 远端还没写过数据（550/78）就当空清单，不算故障
    if (/550|No such file|not found|denied/i.test(String(e?.message || e))) {
      return { tasks: [], updated: 0 };
    }
    throw e;
  }
  const clean = out.charCodeAt(0) === 0xfeff ? out.slice(1) : out; // 去 BOM
  const j = JSON.parse(clean || "{}");
  return { tasks: normalizeTasks(j.tasks), updated: Number(j.updated) || 0 };
}

/** FTP 覆盖写 todo-data.json。 */
async function writeRemote(tasks) {
  const c = loadConf();
  if (!c?.ftpUser || !c?.ftpPass) throw new Error("未配置 ftpUser/ftpPass");
  const host = c.ftpHost || "ftpupload.net";
  const tmp = path.join(os.tmpdir(), `ifree-todo-${Date.now()}.json`);
  fs.writeFileSync(
    tmp,
    JSON.stringify({ tasks: normalizeTasks(tasks), updated: Math.floor(Date.now() / 1000) }, null, 2),
  );
  try {
    await curl([
      "-sS",
      "--connect-timeout",
      "20",
      "--ftp-create-dirs",
      "-u",
      `${c.ftpUser}:${c.ftpPass}`,
      "-T",
      tmp,
      `ftp://${host}/${DATA_REMOTE}`,
    ]);
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* 临时文件 */ }
  }
  return tasks.length;
}

/* ---------------- 每日投递 ---------------- */

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, "utf8")) || {};
  } catch {
    return {};
  }
}

function saveState(s) {
  try {
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    fs.writeFileSync(STATE_PATH, JSON.stringify(s) + "\n");
  } catch { /* 状态丢了下轮重投，不致命 */ }
}

function todayStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function dailyTick() {
  if (!loadConf()?.ftpUser) return; // 没配置就当没这功能
  const today = todayStr();
  const st = loadState();
  if (st.lastDate === today) return;
  let remote;
  try {
    remote = await readRemote();
  } catch (e) {
    console.log(`[ifree-todo] 拉取失败（下轮重试）: ${e?.message || e}`);
    return;
  }
  st.lastDate = today;
  saveState(st);
  const tasks = remote.tasks;
  if (!tasks.length || !taskbarNotifyHook) return;
  // 去重：铃铛队列里还没消掉的同款待办不再重复投。
  // 用户不点消的话，没这层会每天复制一份，队列越堆越长（2026-11-27 反馈）。
  let existingTexts = new Set();
  if (typeof taskbarListHook === "function") {
    try {
      const items = await taskbarListHook();
      existingTexts = new Set(
        (Array.isArray(items) ? items : []).map((i) => String(i?.text || "")),
      );
    } catch { /* 拿不到就当没有，照常投 */ }
  }
  const fresh = tasks.filter((line) => !existingTexts.has(`待办：${line}`));
  const skipped = tasks.length - fresh.length;
  for (const line of fresh.slice(0, PUSH_MAX)) {
    try {
      await taskbarNotifyHook(`待办：${line}`);
    } catch (e) {
      console.log(`[ifree-todo] 投递失败: ${e?.message || e}`);
    }
  }
  if (fresh.length > PUSH_MAX) {
    try {
      await taskbarNotifyHook(`待办：……还有 ${fresh.length - PUSH_MAX} 条，见待办页`);
    } catch { /* 上面记过了 */ }
  }
  console.log(
    `[ifree-todo] 已投 ${fresh.length} 条待办进任务栏提示` +
      (skipped ? `（跳过 ${skipped} 条队列里已有的）` : ""),
  );
}

export function startIfreeTodoWatcher(opts = {}) {
  taskbarNotifyHook = typeof opts.onTaskbarNotice === "function" ? opts.onTaskbarNotice : null;
  taskbarListHook = typeof opts.listTaskbarNotices === "function" ? opts.listTaskbarNotices : null;
  void dailyTick();
  const t = setInterval(() => void dailyTick(), POLL_MS);
  t.unref();
  console.log(`[ifree-todo] 每日待办投递已启动（页 ${ifreeTodoPageUrl() || "未配置"}）`);
}

/* ---------------- HTTP ---------------- */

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
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

export async function handleIfreeTodo(req, res) {
  const u = new URL(req.url || "/", "http://localhost");
  if (u.pathname !== "/api/ifree-todo") return false;
  try {
    if (req.method === "GET") {
      if (!loadConf()) {
        sendJson(res, 200, { ok: false, error: "未配置 .local/ifree-todo.json" });
        return true;
      }
      const remote = await readRemote();
      sendJson(res, 200, { ok: true, url: ifreeTodoPageUrl(), ...remote });
      return true;
    }
    if (req.method === "POST") {
      const body = await readJsonBody(req);
      const list = Array.isArray(body.tasks)
        ? body.tasks
        : String(body.tasks ?? "").split(/\r\n|\r|\n/);
      const count = await writeRemote(normalizeTasks(list));
      sendJson(res, 200, { ok: true, count });
      return true;
    }
    sendJson(res, 405, { ok: false, error: "method" });
    return true;
  } catch (e) {
    sendJson(res, 500, { ok: false, error: e?.message || String(e) });
    return true;
  }
}
