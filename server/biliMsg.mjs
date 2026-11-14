// B站消息监听（私信 + 回复我的 + 艾特我的）→ AI陪玩字幕+津风语音提醒。
//   轮询跑在 chat-proxy（开机常驻）：私信走 api.vc.bilibili.com session_svr
//   （msgfeed/unread 不含私信），互动走 api.bilibili.com/x/msgfeed/*。
//   有新消息 → 8796 {"cmd":"bili_msg","text":"..."} → game-buddy autochat
//   → GLM 人设口吻提醒 + 字幕 + 朗读；陪玩没跑就拉起（settings.auto_start），
//   拉不起/没拉起成功的消息进 pending，陪玩上线时补播（合并成一条）。
//   同一条文本同时投进任务栏铃铛队列（chat-proxy 注入 onTaskbarNotice）。
//
// 登录凭证：.local/bili-msg.json（gitignored），扫码登录页
//   http://localhost:8787/api/bili-msg/login 。SESSDATA 会过期 →
//   官方 cookie 刷新流程已内置（cookie/info → correspond → cookie/refresh →
//   confirm/refresh，bilibili-API-collect docs/login/cookie_refresh.md）。
//
// HTTP：
//   GET  /api/bili-msg/status   → 登录状态/最近未读数/积压条数/上次错误
//   GET  /api/bili-msg/login    → 扫码登录页（手机B站扫码 → 自动落凭证）
//   POST /api/bili-msg/logout   → 删凭证停监听
//   POST /api/bili-msg/enable   → body {enabled:boolean} 开/关监听（保留凭证）
//   POST /api/bili-msg/test     → 走全链路发一条测试提醒（验证 8796 管线）
import crypto from "node:crypto";
import net from "node:net";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DATA_PATH = fileURLToPath(new URL("../.local/bili-msg.json", import.meta.url));
const GB_REPO = fileURLToPath(new URL("../../game-buddy", import.meta.url));
const GB_PUSH_PORT = 8796;

/** 任务栏铃铛队列挂钩：chat-proxy 启动时经 startBiliMsgWatcher 注入，
 *  新 B 站消息在推给陪玩的同时投一条进 /api/taskbar-notify。 */
let taskbarNotifyHook = null;

function pushTaskbarNotice(text) {
  if (!taskbarNotifyHook) return;
  Promise.resolve()
    .then(() => taskbarNotifyHook(text))
    .catch((e) => console.log(`[bili-msg] 任务栏提示入队失败: ${e?.message || e}`));
}

const BILI_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const BILI_HEADERS_BASE = {
  "User-Agent": BILI_UA,
  Referer: "https://www.bilibili.com/",
  "Accept-Language": "zh-CN,zh;q=0.9",
};

// 私信 last_msg.msg_source 白名单：0未知 1iOS 2Android 3H5 4PC 7Web = 真人发的；
// 其余（官方推送/自动回复/系统提示/AI）不提醒——不然「UP主小助手」推广会吵死人
const HUMAN_MSG_SOURCES = new Set([0, 1, 2, 3, 4, 7]);

const DEFAULT_SETTINGS = { enabled: true, poll_sec: 30, auto_start: true };

/* ---------------- 持久化（.local/bili-msg.json，单文件：凭证+设置+状态） ---------------- */

let store = null;

function loadStore() {
  if (store) return store;
  try {
    store = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
  } catch {
    store = {};
  }
  store.credential ??= null; // {sessdata, bili_jct, dedeuserid, refresh_token, uname, savedAt}
  store.settings = { ...DEFAULT_SETTINGS, ...(store.settings || {}) };
  store.state ??= {};
  const s = store.state;
  s.seen ??= {}; // talker_id -> 已处理 session_ts（微秒）
  s.lastReplyTime ??= 0; // 已处理「回复我的」最大 reply_time（秒）
  s.lastAtTime ??= 0; // 已处理「艾特我的」最大时间（秒）
  s.nameCache ??= {}; // mid -> 昵称
  s.pending ??= []; // game-buddy 没播出去的提醒 [{id,text,ts}]
  s.baseline ??= false; // 首次轮询只记基线不提醒（避免开机把历史未读全念一遍）
  s.lastCounts ??= null; // 上轮未读数 {dm,reply,at}，持久化后 chat-proxy 重启也能接着比
  return store;
}

function saveStore() {
  try {
    fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
    fs.writeFileSync(DATA_PATH, `${JSON.stringify(store, null, 2)}\n`, "utf8");
  } catch (e) {
    console.log(`[bili-msg] 状态落盘失败: ${e?.message || e}`);
  }
}

function cookieHeader() {
  const c = loadStore().credential;
  if (!c?.sessdata) return "";
  const parts = [`SESSDATA=${c.sessdata}`];
  if (c.bili_jct) parts.push(`bili_jct=${c.bili_jct}`);
  if (c.dedeuserid) parts.push(`DedeUserID=${c.dedeuserid}`);
  return parts.join("; ");
}

/* ---------------- B 站请求（UA/Referer 和 musicRoom 同款，防 412） ---------------- */

async function biliGetJson(url, extraHeaders = {}) {
  const res = await fetch(url, {
    headers: { ...BILI_HEADERS_BASE, Cookie: cookieHeader(), ...extraHeaders },
    signal: AbortSignal.timeout(12_000),
  });
  return res.json();
}

/* wbi 签名（get_sessions / acc/info 需要）；逻辑同 musicRoom.mjs，缓存 key */
const WBI_MIX_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29,
  28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25,
  54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];
let wbiCache = null;

async function getWbiKey() {
  if (wbiCache && Date.now() - wbiCache.ts < 12 * 3600_000) return wbiCache.key;
  const data = await biliGetJson("https://api.bilibili.com/x/web-interface/nav");
  const img = String(data?.data?.wbi_img?.img_url || "");
  const sub = String(data?.data?.wbi_img?.sub_url || "");
  const raw =
    img.slice(img.lastIndexOf("/") + 1).split(".")[0] +
    sub.slice(sub.lastIndexOf("/") + 1).split(".")[0];
  const key = WBI_MIX_TAB.map((i) => raw[i]).join("").slice(0, 32);
  if (key.length < 32) throw new Error("拿不到 bilibili wbi key");
  wbiCache = { ts: Date.now(), key };
  return key;
}

function wbiSign(params, key) {
  const entries = Object.entries({ ...params, wts: Math.floor(Date.now() / 1000) })
    .map(([k, v]) => [k, String(v).replace(/[!'()*]/g, "")])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const query = entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  const wRid = crypto.createHash("md5").update(query + key).digest("hex");
  return `${query}&w_rid=${wRid}`;
}

/* ---------------- 登录：扫码 + cookie 刷新 ---------------- */

const REFRESH_PUBKEY = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDLgd2OAkcGVtoE3ThUREbio0Eg
Uc/prcajMKXvkCKFCWhJYJcLkcM2DKKcSeFpD/j6Boy538YXnR6VhcuUJOhH2x71
nzPjfdTcqMz7djHum0qSZA0AyCBDABUqCrfNgCiJ00Ra7GmRj+YCK1NJEuewlb40
JNrRuoEUXpabUzGB8QIDAQAB
-----END PUBLIC KEY-----`;

function correspondPath(ts) {
  const encrypted = crypto.publicEncrypt(
    {
      key: REFRESH_PUBKEY,
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: "sha256",
    },
    Buffer.from(`refresh_${ts}`),
  );
  return encrypted.toString("hex");
}

/** 官方 cookie 刷新：需要时换新 SESSDATA 组 + 新 refresh_token。返回是否成功。 */
async function refreshCookieIfNeeded(force = false) {
  const st = loadStore();
  const c = st.credential;
  if (!c?.sessdata) return false;
  const info = await biliGetJson(
    `https://passport.bilibili.com/x/passport-login/web/cookie/info?csrf=${encodeURIComponent(c.bili_jct || "")}`,
  );
  if (info?.code !== 0) throw new Error(`cookie/info ${info?.code}：${info?.message || ""}`);
  if (!info.data?.refresh && !force) return true;
  const ts = Number(info.data?.timestamp) || Date.now();

  const cp = correspondPath(ts);
  const html = await (
    await fetch(`https://www.bilibili.com/correspond/1/${cp}`, {
      headers: { ...BILI_HEADERS_BASE, Cookie: cookieHeader() },
      signal: AbortSignal.timeout(12_000),
    })
  ).text();
  const m = /id="1-name"[^>]*>([^<]+)</.exec(html);
  const refreshCsrf = m?.[1]?.trim();
  if (!refreshCsrf) throw new Error("correspond 页没拿到 refresh_csrf");
  if (!c.refresh_token) throw new Error("本地没有 refresh_token，只能重新扫码");

  const form = new URLSearchParams({
    csrf: c.bili_jct || "",
    refresh_csrf: refreshCsrf,
    source: "main_web",
    refresh_token: c.refresh_token,
  });
  const res = await fetch("https://passport.bilibili.com/x/passport-login/web/cookie/refresh", {
    method: "POST",
    headers: { ...BILI_HEADERS_BASE, "Content-Type": "application/x-www-form-urlencoded", Cookie: cookieHeader() },
    body: form.toString(),
    signal: AbortSignal.timeout(12_000),
  });
  const body = await res.json();
  if (body?.code !== 0) throw new Error(`cookie/refresh ${body?.code}：${body?.message || ""}`);
  // set-cookie 里的新 SESSDATA 组
  const got = {};
  for (const line of res.headers.getSetCookie?.() || []) {
    const kv = String(line).split(";")[0];
    const eq = kv.indexOf("=");
    if (eq > 0) got[kv.slice(0, eq).trim()] = kv.slice(eq + 1).trim();
  }
  const oldRt = c.refresh_token;
  c.sessdata = got.SESSDATA || c.sessdata;
  c.bili_jct = got.bili_jct || c.bili_jct;
  c.dedeuserid = got.DedeUserID || c.dedeuserid;
  c.refresh_token = String(body.data?.refresh_token || "") || c.refresh_token;
  c.savedAt = new Date().toISOString();
  saveStore();
  // 确认更新：废掉旧 refresh_token 对应的旧 cookie（要用新 cookie + 新 csrf）
  const form2 = new URLSearchParams({ csrf: c.bili_jct || "", refresh_token: oldRt });
  await fetch("https://passport.bilibili.com/x/passport-login/web/confirm/refresh", {
    method: "POST",
    headers: { ...BILI_HEADERS_BASE, "Content-Type": "application/x-www-form-urlencoded", Cookie: cookieHeader() },
    body: form2.toString(),
    signal: AbortSignal.timeout(12_000),
  }).catch(() => {});
  return true;
}

/* ---------------- 消息拉取 ---------------- */

/** 发件人 mid → 昵称（带持久缓存，acc/info 要 wbi 签名） */
async function resolveName(mid) {
  const s = loadStore().state;
  mid = String(mid);
  if (s.nameCache[mid]) return s.nameCache[mid];
  try {
    const q = wbiSign({ mid, token: "", platform: "web", web_location: 1550101 }, await getWbiKey());
    const data = await biliGetJson(`https://api.bilibili.com/x/space/acc/info?${q}`);
    const name = String(data?.data?.name || "").trim();
    if (name) {
      s.nameCache[mid] = name;
      saveStore();
      return name;
    }
  } catch {
    /* 名字拿不拿得到不挡提醒 */
  }
  return `UID${mid}`;
}

/** 私信 last_msg.content（JSON 字符串）→ 人类可读摘要 */
function describeDmContent(lastMsg) {
  let c = {};
  try {
    c = JSON.parse(String(lastMsg?.content || "{}"));
  } catch {
    /* 非法 JSON 当文本 */
  }
  const t = String(c.content || c.text || c.title || "").replace(/\s+/g, " ").trim();
  if (t) return t.slice(0, 120);
  const byType = {
    2: "[图片]",
    5: "[撤回了一条消息]",
    7: "[分享视频]",
    10: "[通知卡片]",
    11: "[稿件推送]",
    13: "[表情]",
    14: "[图片]",
    24: "[分享视频]",
  };
  return byType[Number(lastMsg?.msg_type)] || `[类型${lastMsg?.msg_type}的消息]`;
}

/** 私信会话里有新消息的 → [{who, text, unread}]
 *  注意 query session_type：1=用户+系统会话，2=未关注人（陌生人）消息，
 *  single_unread 的 unfollow_unread 对应后者——不查它会漏掉陌生人私信。 */
async function fetchNewDmSessions() {
  const key = await getWbiKey();
  const params = (sessionType) =>
    wbiSign(
      { session_type: sessionType, group_fold: 1, unfollow_fold: 0, sort_rule: 2, build: 0, mobi_app: "web", size: 20 },
      key,
    );
  const [d1, d2] = await Promise.all([
    biliGetJson(`https://api.vc.bilibili.com/session_svr/v1/session_svr/get_sessions?${params(1)}`),
    biliGetJson(`https://api.vc.bilibili.com/session_svr/v1/session_svr/get_sessions?${params(2)}`),
  ]);
  const data = d1?.code === 0 ? d1 : d2?.code === 0 ? d2 : null;
  const lists = [d1, d2].filter((d) => d?.code === 0).flatMap((d) => d?.data?.session_list || []);
  if (!data) throw new Error(`get_sessions ${d1?.code}/${d2?.code}：${d1?.message || d2?.message || ""}`);
  const st = loadStore().state;
  const me = String(loadStore().credential?.dedeuserid || "");
  const events = [];
  for (const sess of lists) {
    const talker = String(sess.talker_id);
    const prevTs = Number(st.seen[talker] || 0);
    const curTs = Number(sess.session_ts || 0);
    const lm = sess.last_msg;
    const isNew =
      Number(sess.unread_count) > 0 &&
      curTs > prevTs &&
      sess.session_type === 1 &&
      !sess.system_msg_type && // 系统会话（UP主小助手等）不算「有人发消息」
      lm &&
      String(lm.sender_uid) !== me && // 我在别的设备上自己发的
      (lm.msg_source == null || HUMAN_MSG_SOURCES.has(Number(lm.msg_source))); // 官方推送/自动回复不算
    if (isNew) {
      const who = await resolveName(talker);
      events.push({
        kind: "私信",
        who,
        unread: Number(sess.unread_count),
        text: describeDmContent(lm),
      });
    }
    if (curTs > prevTs) st.seen[talker] = curTs;
  }
  return events;
}

/** 「回复我的」比 lastReplyTime 新的 → events */
async function fetchNewReplies() {
  const data = await biliGetJson(
    "https://api.bilibili.com/x/msgfeed/reply?platform=web&build=0&mobi_app=web",
  );
  if (data?.code !== 0) throw new Error(`msgfeed/reply ${data?.code}：${data?.message || ""}`);
  const st = loadStore().state;
  const events = [];
  for (const it of data?.data?.items || []) {
    const t = Number(it?.reply_time || 0);
    if (t <= st.lastReplyTime) continue;
    st.lastReplyTime = t;
    const item = it?.item || {};
    // title=被回复的主题（视频/动态标题或我的评论），source_content/target_reply_content=对端内容
    const mine = String(item.source_content || item.title || "").replace(/\s+/g, " ").slice(0, 60);
    const theirs = String(item.target_reply_content || "").replace(/\s+/g, " ").slice(0, 120);
    // 内容全是表情包/收藏集占位符（[Hiiro收藏集_点赞] 之类）的跳过——本质是点赞不是回复
    if (theirs && !theirs.replace(/\[[^\[\]]{1,30}\]/g, "").trim()) continue;
    events.push({
      kind: "回复",
      who: String(it?.user?.nickname || "有人"),
      text: theirs
        ? `在「${mine}」下回复我：「${theirs}」`
        : `回复了我的${item.business || "评论"}「${mine}」`,
    });
  }
  return events;
}

/** 「艾特我的」比 lastAtTime 新的 → events */
async function fetchNewAts() {
  const data = await biliGetJson(
    "https://api.bilibili.com/x/msgfeed/at?platform=web&build=0&mobi_app=web",
  );
  if (data?.code !== 0) throw new Error(`msgfeed/at ${data?.code}：${data?.message || ""}`);
  const st = loadStore().state;
  const events = [];
  for (const it of data?.data?.items || []) {
    const t = Number(it?.at_time || it?.item?.at_time || it?.item?.time || 0);
    if (t <= st.lastAtTime) continue;
    st.lastAtTime = t || st.lastAtTime;
    const item = it?.item || {};
    const what = String(item.source_content || item.title || "")
      .replace(/\s+/g, " ")
      .slice(0, 120);
    events.push({
      kind: "艾特",
      who: String(it?.user?.nickname || "有人"),
      text: `在${item.business || "B站"}里艾特我${what ? `：「${what}」` : ""}`,
    });
  }
  return events;
}

/* ---------------- 投递到 game-buddy ---------------- */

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
    windowsHide: true, // 不能 detached:true（DETACHED_PROCESS 无控制台秒退）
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

/** pending 里攒着的提醒发给陪玩；多条合并成一条（积压太久就别一条条念了） */
async function flushPending() {
  const st = loadStore().state;
  if (!st.pending.length) return;
  let alive = await pushPortAlive();
  if (!alive) {
    if (!loadStore().settings.auto_start) return;
    if (Date.now() - buddyStartAt < 180_000) {
      // 拉起冷却中（上次拉起还没起来，等下一轮轮询）
      if (Date.now() - buddyStartAt > 90_000) buddyStartAt = 0;
      return;
    }
    if (!startGameBuddyProcess()) {
      console.log("[bili-msg] game-buddy 不在线且拉不起来，提醒先攒着");
      return;
    }
    buddyStartAt = Date.now();
    console.log("[bili-msg] game-buddy 不在线 -> 已拉起（等它上线再播）");
    alive = await waitBuddyPort(60_000);
    if (!alive) {
      console.log("[bili-msg] game-buddy 拉起 60 秒还没上线，提醒继续攒着");
      return;
    }
  }
  const list = st.pending.splice(0, st.pending.length);
  const text =
    list.length === 1
      ? list[0].text
      : `攒了${list.length}条B站消息一起说：${list.map((p) => p.text).join("；")}`.slice(0, 900);
  try {
    await pushGameBuddy({ cmd: "bili_msg", text });
    saveStore();
    console.log(`[bili-msg] 已推给陪玩（${list.length}条）: ${text.slice(0, 120)}`);
  } catch (e) {
    st.pending = list.concat(st.pending).slice(-20);
    saveStore();
    console.log(`[bili-msg] 推送失败，继续攒着: ${e?.message || e}`);
  }
}

/* ---------------- 轮询主循环 ---------------- */

let pollTimer = null;
let lastPollAt = 0;
let lastCounts = null;
let lastError = "";
let lastRefreshCheck = 0;
let backoffUntil = 0;
let polling = false;

function eventsToText(events) {
  if (events.length === 1) {
    const e = events[0];
    return e.kind === "私信"
      ? `【B站私信】${e.who}发来${e.unread > 1 ? `${e.unread}条` : ""}新私信，最新一条：「${e.text}」`
      : `【B站${e.kind}】${e.who}${e.text}`;
  }
  const lines = events.map((e) =>
    e.kind === "私信" ? `私信·${e.who}：「${e.text}」` : `${e.kind}·${e.who}${e.text}`,
  );
  return `刚收到${events.length}条B站消息：${lines.join("；")}`.slice(0, 900);
}

async function pollTick() {
  if (polling) return;
  polling = true;
  try {
    const st = loadStore();
    if (!st.settings.enabled || !st.credential?.sessdata) return;
    if (Date.now() < backoffUntil) return;
    lastPollAt = Date.now();

    // 官方 cookie 刷新检查（约6小时一次；失败只记日志不挡本轮）
    if (Date.now() - lastRefreshCheck > 6 * 3600_000) {
      lastRefreshCheck = Date.now();
      try {
        await refreshCookieIfNeeded();
      } catch (e) {
        console.log(`[bili-msg] cookie 刷新失败: ${e?.message || e}`);
      }
    }

    // 1) 轻量未读计数：私信 single_unread + 互动 msgfeed/unread
    const [su, uf] = await Promise.all([
      biliGetJson("https://api.vc.bilibili.com/session_svr/v1/session_svr/single_unread"),
      biliGetJson("https://api.bilibili.com/x/msgfeed/unread?build=0&mobi_app=web"),
    ]);
    if (su?.code === -101 || uf?.code === -101) {
      // 先试着刷新 cookie 救一把；还 -101 就标记要重登
      try {
        await refreshCookieIfNeeded(true);
        lastError = "cookie 刚刷新过，下轮再探";
        saveStore();
        return;
      } catch {
        lastError = "登录凭证失效，打开 /api/bili-msg/login 重新扫码";
        loadStore().credential = null;
        saveStore();
        console.log("[bili-msg] 凭证已失效，需重新扫码登录");
        return;
      }
    }
    if (su?.code !== 0 && uf?.code !== 0) {
      throw new Error(`unread 查询失败 su=${su?.code} uf=${uf?.code}（可能限流）`);
    }
    const dm = Number(su?.data?.follow_unread || 0) + Number(su?.data?.unfollow_unread || 0);
    const reply = Number(uf?.data?.reply || 0);
    const at = Number(uf?.data?.at || 0);
    const counts = { dm, reply, at };
    const prev = st.state.lastCounts;
    st.state.lastCounts = counts;
    lastCounts = counts;
    lastError = "";

    // 2) 首次轮询只记基线：历史未读不当新消息播报。
    //    chat-proxy 重启时 prev 从持久化状态取（可能隔了很久），
    //    增量比对照走，靠 seen/lastTime 逐条去重防重播。
    if (!st.state.baseline || prev === null) {
      st.state.baseline = true;
      if (dm > 0) await fetchNewDmSessions(); // 顺手把 seen 刷成最新
      if (reply > 0) await fetchNewReplies();
      if (at > 0) await fetchNewAts();
      saveStore();
      return;
    }

    // 3) 计数变多才去拉详情（详情接口偏重；只增不提醒减少，用户在别处读过就降）
    const events = [];
    if (dm > prev.dm) events.push(...(await fetchNewDmSessions()));
    if (reply > prev.reply) events.push(...(await fetchNewReplies()));
    if (at > prev.at) events.push(...(await fetchNewAts()));
    saveStore();

    if (events.length) {
      const text = eventsToText(events);
      st.state.pending.push({ id: Date.now(), ts: new Date().toISOString(), text });
      st.state.pending = st.state.pending.slice(-20);
      saveStore();
      pushTaskbarNotice(text);
    }
    await flushPending();
  } catch (e) {
    lastError = e?.message || String(e);
    // 限流/网络抖动：退避一档（30s→最长5分钟）
    backoffUntil = Date.now() + 60_000;
    console.log(`[bili-msg] 轮询失败: ${lastError}`);
  } finally {
    polling = false;
  }
}

export function startBiliMsgWatcher(opts = {}) {
  if (pollTimer) return;
  taskbarNotifyHook = typeof opts.onTaskbarNotice === "function" ? opts.onTaskbarNotice : null;
  const sec = Math.max(15, Number(loadStore().settings.poll_sec) || 30);
  void pollTick();
  pollTimer = setInterval(() => void pollTick(), sec * 1000);
  pollTimer.unref();
  console.log(`[bili-msg] 监听已启动：每 ${sec}s 轮询（登录页 /api/bili-msg/login）`);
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

/* 扫码登录会话（内存即可，key 本来就一次性） */
const qrLogins = new Map(); // key -> {ts, status, uname}

async function qrLoginCreate() {
  const res = await fetch("https://passport.bilibili.com/x/passport-login/web/qrcode/generate", {
    headers: BILI_HEADERS_BASE,
    signal: AbortSignal.timeout(12_000),
  });
  const data = await res.json();
  const url = String(data?.data?.url || "");
  const key = String(data?.data?.qrcode_key || "");
  if (!url || !key) throw new Error(`生成二维码失败 ${data?.code}：${data?.message || ""}`);
  let qrPng = "";
  try {
    const QRCode = (await import("qrcode")).default;
    qrPng = await QRCode.toDataURL(url, { width: 280, margin: 1 });
  } catch {
    /* 没装 qrcode 时页面退化显示扫码链接（其实没法扫，提示装依赖） */
  }
  qrLogins.set(key, { ts: Date.now(), status: "waiting" });
  return { key, url, qrPng };
}

async function qrLoginPoll(key) {
  // 要拿 set-cookie（refresh_token 在里面），不用 biliGetJson
  const res = await fetch(
    `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(key)}`,
    { headers: BILI_HEADERS_BASE, signal: AbortSignal.timeout(12_000) },
  );
  const data = await res.json();
  // 注意：外层 data.code 恒为 0，业务码在 data.data.code（0=成功 86101=未扫码 86090=已扫未确认 86038=过期）
  if (Number(data?.data?.code) === 0) {
    // 新 cookie 在 data.url 的 query 里 + data.refresh_token + set-cookie
    const u = new URL(String(data?.data?.url || "https://x/"));
    const qp = u.searchParams;
    const cookies = {};
    for (const line of res.headers.getSetCookie?.() || []) {
      const kv = String(line).split(";")[0];
      const eq = kv.indexOf("=");
      if (eq > 0) cookies[kv.slice(0, eq).trim()] = kv.slice(eq + 1).trim();
    }
    const cred = {
      sessdata: qp.get("SESSDATA") || cookies.SESSDATA || "",
      bili_jct: qp.get("bili_jct") || cookies.bili_jct || "",
      dedeuserid: qp.get("DedeUserID") || cookies.DedeUserID || "",
      refresh_token: String(data?.data?.refresh_token || cookies.refresh_token || ""),
      uname: "",
      savedAt: new Date().toISOString(),
    };
    const st = loadStore();
    st.credential = { ...(st.credential || {}), ...cred };
    // 拿昵称确认登录
    try {
      const nav = await biliGetJson("https://api.bilibili.com/x/web-interface/nav");
      st.credential.uname = String(nav?.data?.uname || "");
    } catch {
      /* 名字没有也能用 */
    }
    // 凭证换了 → 重置轮询基线（重新记历史未读，避免旧状态误报）
    st.state.seen = {};
    st.state.lastReplyTime = 0;
    st.state.lastAtTime = 0;
    st.state.baseline = false;
    lastCounts = null;
    saveStore();
    return { status: "done", uname: st.credential.uname };
  }
  const code = Number(data?.data?.code);
  if (code === 86090) return { status: "scanned" };
  if (code === 86038) return { status: "expired" };
  return { status: "waiting" };
}

const LOGIN_PAGE_HTML = `<!doctype html><meta charset="utf-8"><title>B站扫码登录 · AI陪玩消息提醒</title>
<style>body{font-family:system-ui;background:#101418;color:#eee;display:flex;flex-direction:column;align-items:center;gap:14px;padding:40px}
img{background:#fff;padding:10px;border-radius:10px}#st{color:#8fd}#url{word-break:break-all;max-width:480px;color:#88a;font-size:12px}</style>
<h2>B站扫码登录（给 AI 陪玩消息提醒用）</h2>
<img id="qr" alt="二维码加载中" width="300">
<div id="st">正在生成二维码…</div><div id="url"></div>
<script>
let key="";
async function boot(){
  const r=await fetch("/api/bili-msg/qr",{method:"POST"}).then(r=>r.json());
  if(!r.ok){document.getElementById("st").textContent="生成失败："+(r.message||"");return}
  key=r.key;
  if(r.qrPng){document.getElementById("qr").src=r.qrPng}else{document.getElementById("st").textContent="qrcode 依赖没装，没法显示二维码"}
  setInterval(poll,2000);poll();
}
async function poll(){
  if(!key)return;
  const r=await fetch("/api/bili-msg/qr-status?key="+encodeURIComponent(key)).then(r=>r.json()).catch(()=>null);
  if(!r)return;
  const el=document.getElementById("st");
  if(r.status==="waiting")el.textContent="用手机 B站 App 扫码";
  else if(r.status==="scanned")el.textContent="已扫码，请在手机上点确认登录";
  else if(r.status==="expired")el.textContent="二维码过期，刷新页面重来";
  else if(r.status==="done"){el.textContent="登录成功"+(r.uname?"："+r.uname:"")+"，消息监听已开跑，本页可关";document.getElementById("qr").style.display="none"}
}
boot();
</script>`;

export async function handleBiliMsg(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname === "/api/bili-msg/status" && req.method === "GET") {
    const st = loadStore();
    sendJson(res, 200, {
      ok: true,
      enabled: st.settings.enabled,
      logged_in: Boolean(st.credential?.sessdata),
      uname: st.credential?.uname || "",
      counts: lastCounts,
      pending: st.state.pending.length,
      buddy_online: await pushPortAlive(),
      last_poll_at: lastPollAt ? new Date(lastPollAt).toISOString() : null,
      last_error: lastError,
      login_url: "/api/bili-msg/login",
    });
    return true;
  }
  if (url.pathname === "/api/bili-msg/login" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(LOGIN_PAGE_HTML);
    return true;
  }
  if (url.pathname === "/api/bili-msg/qr" && req.method === "POST") {
    try {
      sendJson(res, 200, { ok: true, ...(await qrLoginCreate()) });
    } catch (e) {
      sendJson(res, 500, { ok: false, message: e?.message || String(e) });
    }
    return true;
  }
  if (url.pathname === "/api/bili-msg/qr-status" && req.method === "GET") {
    const key = String(url.searchParams.get("key") || "");
    if (!key || !qrLogins.has(key)) {
      sendJson(res, 200, { status: "expired" });
      return true;
    }
    try {
      sendJson(res, 200, await qrLoginPoll(key));
    } catch (e) {
      sendJson(res, 200, { status: "waiting", error: e?.message || String(e) });
    }
    return true;
  }
  if (url.pathname === "/api/bili-msg/logout" && req.method === "POST") {
    const st = loadStore();
    st.credential = null;
    st.state.baseline = false;
    lastCounts = null;
    saveStore();
    sendJson(res, 200, { ok: true, message: "已退出登录，监听暂停" });
    return true;
  }
  if (url.pathname === "/api/bili-msg/enable" && req.method === "POST") {
    let on;
    try {
      const body = await readJsonBody(req);
      if (typeof body?.enabled !== "boolean") throw new Error("缺少 enabled（true/false）");
      on = body.enabled;
    } catch (e) {
      sendJson(res, 400, { ok: false, message: e?.message || String(e) });
      return true;
    }
    loadStore().settings.enabled = on;
    saveStore();
    sendJson(res, 200, { ok: true, enabled: on });
    return true;
  }
  if (url.pathname === "/api/bili-msg/test" && req.method === "POST") {
    // 全链路自测：编一条假消息走完投递管线（pending→8796→autochat 字幕+朗读）
    const st = loadStore().state;
    const testText = "【B站私信】测试君发来1条新私信，最新一条：「这是一条测试消息，听到说明管线通了」";
    st.pending.push({
      id: Date.now(),
      ts: new Date().toISOString(),
      text: testText,
    });
    st.pending = st.pending.slice(-20);
    saveStore();
    pushTaskbarNotice(testText);
    await flushPending();
    sendJson(res, 200, {
      ok: true,
      delivered: st.pending.length === 0,
      buddy_online: await pushPortAlive(),
      message: st.pending.length ? "陪玩不在线，已入积压队列" : "已推给陪玩，听字幕播报",
    });
    return true;
  }
  return false;
}
