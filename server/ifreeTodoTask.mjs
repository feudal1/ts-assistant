// feudal.ifree.page/todo-task/ 待做任务页：页面 api.php 把任务存服务端
//   todo-task-data.json，本模块走 FTP 轮询同一份文件（本机→web 前端路由常断，
//   FTP 可靠，与 ifreeTodo.mjs 同理），把**新的未完成任务**投任务栏铃铛。
//
// 推送策略（吸取 /todo/ 每天重复轰炸的教训）：
//   - 按任务 id 记已投，一条任务只投一次，不刷屏；
//   - 投之前已完成的不投（手机上先勾掉了就不打扰）；
//   - 铃铛队列里还没消掉的同款标题跳过（万一 id 变了也不重复堆）。
// 状态 .local/ifree-todo-task-state.json {pushedIds:[...]}；
//   拉取失败不动状态，下轮（30 分钟）自动重试。
//
// 配置共用 .local/ifree-todo.json 的 ftpUser/ftpPass（部署脚本同一份凭据）。
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CONF_PATH = fileURLToPath(new URL("../.local/ifree-todo.json", import.meta.url));
const STATE_PATH = fileURLToPath(new URL("../.local/ifree-todo-task-state.json", import.meta.url));
const DATA_REMOTE = "feudal.ifree.page/htdocs/todo-task/todo-task-data.json";
const POLL_MS = 30 * 60 * 1000;
const PUSH_MAX_PER_TICK = 10; // 一轮最多投几条，防积压爆刷

let taskbarNotifyHook = null;
let taskbarListHook = null;

function loadConf() {
  try {
    const c = JSON.parse(fs.readFileSync(CONF_PATH, "utf8"));
    if (typeof c.ftpUser !== "string" || !c.ftpUser) return null;
    return c;
  } catch {
    return null;
  }
}

function curl(args) {
  return new Promise((resolve, reject) => {
    execFile(
      "curl",
      args,
      { timeout: 45_000, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(String(stderr || err.message || err).trim()));
        else resolve(String(stdout));
      },
    );
  });
}

/** FTP 拉 todo-task-data.json → [{id,title,completed,...}]；文件不存在 = 空。 */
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
    if (/550|No such file|not found|denied/i.test(String(e?.message || e))) {
      return [];
    }
    throw e;
  }
  const clean = out.charCodeAt(0) === 0xfeff ? out.slice(1) : out;
  const j = JSON.parse(clean || "{}");
  return (Array.isArray(j.tasks) ? j.tasks : [])
    .filter((t) => t && typeof t.id === "string" && typeof t.title === "string")
    .slice(0, 500);
}

function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_PATH, "utf8")) || {};
    if (!Array.isArray(s.pushedIds)) s.pushedIds = [];
    return s;
  } catch {
    return { pushedIds: [] };
  }
}

function saveState(s) {
  try {
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    fs.writeFileSync(STATE_PATH, JSON.stringify(s) + "\n");
  } catch { /* 状态丢了会重投一轮，不致命 */ }
}

async function tick() {
  if (!loadConf()?.ftpUser) return;
  let tasks;
  try {
    tasks = await readRemote();
  } catch (e) {
    console.log(`[ifree-todo-task] 拉取失败（下轮重试）: ${e?.message || e}`);
    return;
  }
  const st = loadState();
  const pushed = new Set(st.pushedIds);
  // 铃铛队列里还没消掉的同款标题跳过
  let existingTexts = new Set();
  if (typeof taskbarListHook === "function") {
    try {
      const items = await taskbarListHook();
      existingTexts = new Set(
        (Array.isArray(items) ? items : []).map((i) => String(i?.text || "")),
      );
    } catch { /* 拿不到就当没有 */ }
  }
  const fresh = tasks.filter(
    (t) => !t.completed && !pushed.has(t.id) && !existingTexts.has(`待做：${t.title}`),
  );
  let count = 0;
  const pushedNow = [];
  for (const t of fresh.slice(0, PUSH_MAX_PER_TICK)) {
    if (!taskbarNotifyHook) break;
    try {
      await taskbarNotifyHook(`待做：${String(t.title).slice(0, 160)}`);
      count++;
      pushedNow.push(t.id);
    } catch (e) {
      console.log(`[ifree-todo-task] 投递失败: ${e?.message || e}`);
      break;
    }
  }
  // 已投记 id；列表里已消失的 id 清掉，防状态无限涨
  const remoteIds = new Set(tasks.map((t) => t.id));
  st.pushedIds = [
    ...new Set([
      ...st.pushedIds.filter((id) => remoteIds.has(id)),
      ...pushedNow,
    ]),
  ].slice(-500);
  saveState(st);
  if (count) console.log(`[ifree-todo-task] 已投 ${count} 条新待做进任务栏提示`);
}

export function startIfreeTodoTaskWatcher(opts = {}) {
  taskbarNotifyHook = typeof opts.onTaskbarNotice === "function" ? opts.onTaskbarNotice : null;
  taskbarListHook = typeof opts.listTaskbarNotices === "function" ? opts.listTaskbarNotices : null;
  // 启动晚 20 秒再首跑：开机时网络/FTP 可能还没就绪
  setTimeout(() => void tick(), 20_000).unref();
  const t = setInterval(() => void tick(), POLL_MS);
  t.unref();
  console.log("[ifree-todo-task] 待做任务轮询已启动（30 分钟一轮）");
}
