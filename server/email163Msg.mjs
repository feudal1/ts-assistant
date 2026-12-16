// 163 邮箱新信监听（只听通知）→ AI 陪玩字幕+津风语音提醒。
//   IMAP 轮询跑在 chat-proxy：有新邮件 → 8796 {"cmd":"email_msg","text":"…"}
//   → game-buddy autochat；陪玩没跑就拉起（auto_start），拉不起则 pending，上线补播。
//
// 凭证优先级：环境变量 EMAIL_163_* > private-data/email-163.json > .local/email-163.json
//
// HTTP：
//   GET  /api/email-163/status  → 配置状态/积压/上次错误
//   GET  /api/email-163/setup   → 简易配置页
//   POST /api/email-163/config  → {user, authCode, enabled?, poll_sec?}
//   POST /api/email-163/test    → 走全链路发一条测试提醒
//   GET  /api/email-163/read?uid= → 读一封邮件正文（本地 127.0.0.1）
//   GET  /api/email-163/steam-code → 最近 Steam 邮件 + 解析登录码
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const DATA_PATH = fileURLToPath(new URL("../.local/email-163.json", import.meta.url));
/** 私人数据仓库正本（与 ts-assistant 同级 ../private-data） */
const PRIVATE_DATA_PATH = fileURLToPath(new URL("../../private-data/email-163.json", import.meta.url));
const POLL_SCRIPT = fileURLToPath(new URL("./email163_poll.py", import.meta.url));
const GB_REPO = fileURLToPath(new URL("../../game-buddy", import.meta.url));
const GB_PUSH_PORT = 8796;

const DEFAULT_SETTINGS = { enabled: true, poll_sec: 45, auto_start: true };
/** 交给陪玩 AI 的单封邮件正文上限（只截正文，保留发件人/主题） */
const BUDDY_BODY_CHARS = 6000;
const BUDDY_PENDING_CHARS = 16000;

let taskbarNotifyHook = null;

function pushTaskbarNotice(text) {
  if (!taskbarNotifyHook) return;
  Promise.resolve()
    .then(() => taskbarNotifyHook(text))
    .catch((e) => console.log(`[email-163] 任务栏提示入队失败: ${e?.message || e}`));
}

let store = null;

function loadStore() {
  if (store) return store;
  try {
    store = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
  } catch {
    store = {};
  }
  store.credential ??= null; // {user, auth_code, savedAt}
  store.settings = { ...DEFAULT_SETTINGS, ...(store.settings || {}) };
  store.state ??= {};
  const s = store.state;
  s.last_uid ??= 0;
  s.baseline ??= false;
  s.pending ??= [];
  mergePrivateDataCredential();
  mergeEnvCredential();
  return store;
}

function mergePrivateDataCredential() {
  try {
    if (!fs.existsSync(PRIVATE_DATA_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(PRIVATE_DATA_PATH, "utf8"));
    const user = String(raw?.user || "").trim();
    const auth = String(raw?.auth_code || raw?.authCode || "").trim();
    if (!user || !auth) return;
    store.credential = {
      user,
      auth_code: auth,
      savedAt: new Date().toISOString(),
      from_private_data: true,
    };
    if (typeof raw?.enabled === "boolean") store.settings.enabled = raw.enabled;
    if (raw?.poll_sec != null) store.settings.poll_sec = Math.max(30, Number(raw.poll_sec) || 45);
  } catch (e) {
    console.log(`[email-163] 读取 private-data 失败: ${e?.message || e}`);
  }
}

function mergeEnvCredential() {
  const user = String(process.env.EMAIL_163_USER || "").trim();
  const auth = String(process.env.EMAIL_163_AUTH_CODE || "").trim();
  if (user && auth) {
    store.credential = { user, auth_code: auth, savedAt: new Date().toISOString(), from_env: true };
  }
}

function saveStore() {
  try {
    fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
    fs.writeFileSync(DATA_PATH, `${JSON.stringify(store, null, 2)}\n`, "utf8");
  } catch (e) {
    console.log(`[email-163] 状态落盘失败: ${e?.message || e}`);
  }
}

function maskUser(user) {
  const u = String(user || "");
  const at = u.indexOf("@");
  if (at <= 1) return u ? `${u[0]}***` : "";
  return `${u.slice(0, 2)}***${u.slice(at)}`;
}

function eventToText(msg) {
  const from = msg.from || "未知发件人";
  const subj = msg.subject || "（无主题）";
  return `【163邮件】${from} 发来新邮件，主题：「${subj}」`;
}

/** 给陪玩 AI 的完整新邮件通知：发件人 + 真实主题 + 正文（任务栏仍用短版）。 */
export function eventToBuddyText(msg) {
  const from = msg.from || "未知发件人";
  const subj = msg.subject || "（无主题）";
  const body = String(msg.body_text || msg.body || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const clipped = body.length > BUDDY_BODY_CHARS ? `${body.slice(0, BUDDY_BODY_CHARS - 1)}…` : body;
  const lines = [`【163邮件】${from} 发来新邮件`, `主题：${subj}`];
  lines.push("正文：", clipped || "（没取到正文，只有主题信息）");
  return lines.join("\n");
}

/** execFile 失败时带上 Python 输出的真实原因（之前只有笼统的 Command failed）。 */
function imapErrorDetail(err) {
  const stdout = String(err?.stdout || "").trim();
  try {
    const data = JSON.parse(stdout || "{}");
    if (data?.error) return String(data.error);
  } catch {
    // 不是 JSON：看 stderr
  }
  const stderr = String(err?.stderr || "").trim();
  const tail = stderr.split(/\r?\n/).filter(Boolean).slice(-3).join(" ");
  return tail || String(err?.message || err || "IMAP 失败");
}

function isTransientImapError(detail) {
  const d = String(detail || "");
  // 轮询/读信都是只读幂等操作：除凭证类错误外都值得马上重试（163 会偶发
  // CAPABILITY EOF、FETCH 返回失败，隔 90s 再试就把新信提醒拖成几分钟）。
  if (/LOGIN failed|AUTHENTICATIONFAILED|Unsafe Login|invalid credentials|授权码|未配置/i.test(d)) return false;
  return true;
}

async function execImapPy(
  args,
  { timeoutMs = 45_000, maxBuffer = 8 * 1024 * 1024, retries = 2, retryDelays = [2000, 5000] } = {},
) {
  const cred = loadStore().credential;
  if (!cred?.user || !cred?.auth_code) {
    throw new Error("未配置邮箱或授权码");
  }
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const { stdout } = await execFileAsync("python", args, {
        timeout: timeoutMs,
        maxBuffer,
        windowsHide: true,
        encoding: "utf8",
        env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
      });
      const data = JSON.parse(String(stdout || "{}").trim() || "{}");
      if (!data.ok) throw new Error(data.error || "IMAP 失败");
      return data;
    } catch (e) {
      const detail = imapErrorDetail(e);
      lastErr = new Error(detail);
      lastErr.transient = isTransientImapError(detail);
      lastErr.attempts = attempt + 1;
      if (attempt >= retries || !lastErr.transient) throw lastErr;
      const delay = retryDelays[Math.min(attempt, retryDelays.length - 1)] ?? 3000;
      console.log(`[email-163] 临时失败（第${attempt + 1}次），${delay}ms 后重试: ${detail}`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

async function runImapPoll({ baseline = false } = {}) {
  const st = loadStore();
  const cred = st.credential;
  const args = [
    POLL_SCRIPT,
    cred.user,
    cred.auth_code,
    String(Number(st.state.last_uid) || 0),
    ...(baseline ? ["--baseline"] : []),
  ];
  return execImapPy(args, { timeoutMs: 30_000 });
}

async function readMailByUid(uid) {
  const cred = loadStore().credential;
  return execImapPy([
    POLL_SCRIPT,
    "read",
    cred.user,
    cred.auth_code,
    "--uid",
    String(uid),
  ]);
}

async function searchMails({ fromHint = "", limit = 3, withBody = false } = {}) {
  const cred = loadStore().credential;
  const args = [POLL_SCRIPT, "search", cred.user, cred.auth_code, "--limit", String(limit)];
  if (fromHint) args.push("--from", fromHint);
  if (withBody) args.push("--body");
  return execImapPy(args, { timeoutMs: 90_000 });
}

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

function pushGameBuddy(payload, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: "127.0.0.1", port: GB_PUSH_PORT });
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error("连接 game-buddy 8796 超时"));
    }, timeoutMs);
    sock.once("error", reject);
    sock.once("connect", () => {
      sock.end(JSON.stringify(payload), "utf8", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  });
}

function startGameBuddyProcess() {
  const script = path.join(GB_REPO, "start-on-boot.ps1");
  if (!fs.existsSync(script)) return false;
  const child = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], {
    cwd: GB_REPO,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  return true;
}

let buddyStartAt = 0;

async function waitBuddyPort(ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await pushPortAlive()) return true;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return pushPortAlive();
}

async function flushPending() {
  const st = loadStore().state;
  if (!st.pending.length) return;
  let alive = await pushPortAlive();
  if (!alive) {
    if (!loadStore().settings.auto_start) return;
    if (Date.now() - buddyStartAt < 180_000) {
      if (Date.now() - buddyStartAt > 90_000) buddyStartAt = 0;
      return;
    }
    if (!startGameBuddyProcess()) {
      console.log("[email-163] game-buddy 不在线且拉不起来，提醒先攒着");
      return;
    }
    buddyStartAt = Date.now();
    alive = await waitBuddyPort(60_000);
    if (!alive) return;
  }
  const list = st.pending.splice(0, st.pending.length);
  const text =
    list.length === 1
      ? list[0].text
      : `攒了${list.length}封新邮件一起说：\n${list.map((p) => p.text).join("\n\n")}`.slice(0, BUDDY_PENDING_CHARS);
  try {
    await pushGameBuddy({ cmd: "email_msg", text });
    saveStore();
    console.log(`[email-163] 已推给陪玩（${list.length}条）: ${text.slice(0, 100)}`);
  } catch (e) {
    st.pending = list.concat(st.pending).slice(-20);
    saveStore();
    console.log(`[email-163] 推送失败: ${e?.message || e}`);
  }
}

let pollTimer = null;
let lastPollAt = 0;
let lastError = "";
let polling = false;

async function pollTick() {
  if (polling) return;
  const st = loadStore();
  if (!st.settings.enabled || !st.credential?.user || !st.credential?.auth_code) return;
  polling = true;
  try {
    if (!st.state.baseline) {
      const base = await runImapPoll({ baseline: true });
      st.state.last_uid = Number(base.max_uid) || st.state.last_uid;
      st.state.baseline = true;
      saveStore();
      lastError = "";
      lastPollAt = Date.now();
      console.log(`[email-163] 基线已建立，last_uid=${st.state.last_uid}（历史邮件不播报）`);
      await flushPending();
      return;
    }
    const data = await runImapPoll({ baseline: false });
    lastPollAt = Date.now();
    lastError = "";
    const messages = Array.isArray(data.messages) ? data.messages : [];
    if (messages.length) {
      for (const m of messages) {
        const text = eventToBuddyText(m);
        st.state.pending.push({ id: Date.now(), ts: new Date().toISOString(), text, uid: m.uid });
        pushTaskbarNotice(eventToText(m));
      }
      st.state.pending = st.state.pending.slice(-20);
      const maxSeen = Math.max(...messages.map((m) => Number(m.uid) || 0), st.state.last_uid);
      st.state.last_uid = Math.max(st.state.last_uid, maxSeen);
      saveStore();
    } else if (Number(data.max_uid) > st.state.last_uid) {
      st.state.last_uid = Number(data.max_uid);
      saveStore();
    }
    await flushPending();
  } catch (e) {
    lastError = e?.message || String(e);
    console.log(`[email-163] 轮询失败: ${lastError}`);
  } finally {
    polling = false;
  }
}

export function startEmail163Watcher(opts = {}) {
  if (pollTimer) return;
  taskbarNotifyHook = typeof opts.onTaskbarNotice === "function" ? opts.onTaskbarNotice : null;
  loadStore();
  const sec = Math.max(30, Number(loadStore().settings.poll_sec) || 45);
  void pollTick();
  pollTimer = setInterval(() => void pollTick(), sec * 1000);
  pollTimer.unref();
  console.log(`[email-163] 监听已启动：每 ${sec}s 轮询（配置页 /api/email-163/setup）`);
}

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

const SETUP_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/><title>163 邮箱 → 陪玩提醒</title>
<style>body{font-family:system-ui;max-width:520px;margin:2rem auto;padding:0 1rem}input{width:100%;padding:.5rem;margin:.35rem 0 1rem}button{padding:.6rem 1.2rem}</style></head><body>
<h1>163 邮箱新信提醒（只听通知）</h1>
<p>在网易邮箱设置里开启 IMAP，生成<strong>客户端授权码</strong>（不是登录密码）。保存后 chat-proxy 会轮询新邮件并让陪玩口语提醒。</p>
<label>邮箱地址</label><input id="user" placeholder="you@163.com"/>
<label>授权码</label><input id="auth" type="password" placeholder="16 位授权码"/>
<label>轮询间隔（秒，≥30）</label><input id="poll" type="number" value="45"/>
<p><label><input type="checkbox" id="en" checked/> 启用监听</label></p>
<button onclick="save()">保存</button> <button type="button" onclick="test()">发测试提醒</button>
<pre id="out"></pre>
<script>
async function load(){const r=await fetch('/api/email-163/status').then(x=>x.json());document.getElementById('out').textContent=JSON.stringify(r,null,2);
if(r.user_hint)document.getElementById('user').placeholder=r.user_hint;}
async function save(){const body={user:document.getElementById('user').value.trim(),authCode:document.getElementById('auth').value.trim(),enabled:document.getElementById('en').checked,poll_sec:Number(document.getElementById('poll').value)||45};
const r=await fetch('/api/email-163/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(x=>x.json());
document.getElementById('out').textContent=JSON.stringify(r,null,2);if(r.ok)load();}
async function test(){const r=await fetch('/api/email-163/test',{method:'POST'}).then(x=>x.json());document.getElementById('out').textContent=JSON.stringify(r,null,2);}
load();
</script></body></html>`;

export async function handleEmail163(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname === "/api/email-163/status" && req.method === "GET") {
    const st = loadStore();
    sendJson(res, 200, {
      ok: true,
      enabled: st.settings.enabled,
      configured: Boolean(st.credential?.user && st.credential?.auth_code),
      user_hint: maskUser(st.credential?.user),
      last_uid: st.state.last_uid,
      baseline: st.state.baseline,
      pending: st.state.pending.length,
      buddy_online: await pushPortAlive(),
      last_poll_at: lastPollAt ? new Date(lastPollAt).toISOString() : null,
      last_error: lastError,
      setup_url: "/api/email-163/setup",
      poll_sec: st.settings.poll_sec,
    });
    return true;
  }
  if (url.pathname === "/api/email-163/setup" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(SETUP_HTML);
    return true;
  }
  if (url.pathname === "/api/email-163/config" && req.method === "POST") {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (e) {
      sendJson(res, 400, { ok: false, message: e?.message || String(e) });
      return true;
    }
    const user = String(body?.user || "").trim();
    const authCode = String(body?.authCode || body?.auth_code || "").trim();
    const st = loadStore();
    if (user) st.credential = { ...(st.credential || {}), user, savedAt: new Date().toISOString() };
    if (authCode) {
      if (!st.credential) st.credential = {};
      st.credential.auth_code = authCode;
      st.credential.savedAt = new Date().toISOString();
    }
    if (typeof body?.enabled === "boolean") st.settings.enabled = body.enabled;
    if (body?.poll_sec != null) st.settings.poll_sec = Math.max(30, Number(body.poll_sec) || 45);
    if (body?.reset_baseline) {
      st.state.baseline = false;
      st.state.last_uid = 0;
    }
    saveStore();
    void pollTick();
    sendJson(res, 200, {
      ok: true,
      configured: Boolean(st.credential?.user && st.credential?.auth_code),
      enabled: st.settings.enabled,
      message: "已保存；首次轮询会建立基线，不把历史邮件念一遍",
    });
    return true;
  }
  if (url.pathname === "/api/email-163/read" && req.method === "GET") {
    const uid = Number(url.searchParams.get("uid"));
    if (!Number.isFinite(uid) || uid <= 0) {
      sendJson(res, 400, { ok: false, message: "缺少有效 uid" });
      return true;
    }
    try {
      const data = await readMailByUid(uid);
      sendJson(res, 200, { ok: true, mail: data.message });
    } catch (e) {
      sendJson(res, 500, { ok: false, message: e?.message || String(e) });
    }
    return true;
  }
  if (url.pathname === "/api/email-163/steam-code" && req.method === "GET") {
    try {
      const data = await searchMails({ fromHint: "steampowered", limit: 5, withBody: true });
      const list = Array.isArray(data.messages) ? data.messages : [];
      const best = list[0];
      const codes = [];
      for (const m of list) {
        for (const c of m.steam_codes || []) {
          if (!codes.includes(c)) codes.push(c);
        }
      }
      sendJson(res, 200, {
        ok: true,
        steam_codes: codes,
        latest: best
          ? {
              uid: best.uid,
              from: best.from,
              subject: best.subject,
              date: best.date,
              steam_codes: best.steam_codes || [],
              body_excerpt: String(best.body_text || "").slice(0, 1500),
            }
          : null,
        count: list.length,
      });
    } catch (e) {
      sendJson(res, 500, { ok: false, message: e?.message || String(e) });
    }
    return true;
  }
  if (url.pathname === "/api/email-163/test" && req.method === "POST") {
    const st = loadStore().state;
    const testText = "【163邮件】测试发件人 发来新邮件，主题：「这是一条测试，听到说明管线通了」";
    st.pending.push({ id: Date.now(), ts: new Date().toISOString(), text: testText });
    st.pending = st.pending.slice(-20);
    saveStore();
    pushTaskbarNotice(testText);
    await flushPending();
    sendJson(res, 200, {
      ok: true,
      delivered: loadStore().state.pending.length === 0,
      buddy_online: await pushPortAlive(),
      message: loadStore().state.pending.length ? "陪玩不在线，已入积压队列" : "已推给陪玩，听字幕播报",
    });
    return true;
  }
  return false;
}