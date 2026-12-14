/**
 * B站 UP 主投稿列表（空间分页），给电视 App「收藏」页用。
 *
 * 2026-12-14 实测：`x/space/wbi/arc/search` 匿名拉必被风控——缺什么都看得出来：
 *   ① 只带 wbi 签名（老 App 的做法）→ code -352 风控校验失败；
 *   ② 带 Referer → 直接回 HTML 412 拦截页；
 *   ③ 缺 dm_img_* 假参数 / 缺 platform=web&web_location=1550101 → 412 或 -352。
 * 全带齐 + 本机 B站登录态（.local/bili-cookie.txt 的 SESSDATA，biliHdMux 同款）之后
 * 832 条投稿 17 页一次拉完零失败；没登录态时约一半请求会 412/-352，靠换 buvid 重试兜。
 *
 * GET /api/bili-up-videos?mid=<mid>[&force=1][&limit=N] → {ok, mid, total, count, partial, items}
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const COOKIE_PATH = path.join(HERE, "..", ".local", "bili-cookie.txt");
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const MIXIN_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28,
  14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21,
  56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

/** 网页端风控要的「浏览器指纹」参数，值随便但要齐全 */
const DM_PARAMS = {
  dm_img_list: "[]",
  dm_img_str: "V2ViR0wgMS4wIChPcGVuR0wgRVMgMi4wIENocm9taXVtKQ",
  dm_cover_img_str:
    "QU5HTEUgKEludGVsLCBJbnRlbChSKSBVSEQgR3JhcGhpY3MgNjMwICgweDAwMDAzRTlCKSBEaXJlY3QzRDExIHZzXzVfMCBwc181XzApLCBvciBzaW1pbGFy",
  dm_img_inter: '{"ds":[],"wh":[0,0,0],"of":[0,0,0]}',
};

const PS = 50;
const MAX_PAGES = 40;
const CACHE_MS = 30 * 60 * 1000;
const PARTIAL_CACHE_MS = 5 * 60 * 1000;
const SESSION_MS = 30 * 60 * 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadSessdata() {
  try {
    if (!existsSync(COOKIE_PATH)) return "";
    const raw = readFileSync(COOKIE_PATH, "utf8").trim();
    return raw.replace(/^SESSDATA=/, "");
  } catch {
    return "";
  }
}

/** @type {{t:number, cookie:string, mixin:string}} */
let session = { t: 0, cookie: "", mixin: "" };

async function refreshSession() {
  const sessdata = loadSessdata();
  const spi = await (
    await fetch("https://api.bilibili.com/x/frontend/finger/spi", { headers: { "user-agent": UA } })
  ).json();
  const b3 = spi?.data?.b_3 || "";
  const b4 = spi?.data?.b_4 || "";
  const cookie = [
    sessdata ? `SESSDATA=${sessdata}` : "",
    b3 ? `buvid3=${b3}` : "",
    b4 ? `buvid4=${b4}` : "",
  ]
    .filter(Boolean)
    .join("; ");
  const navRes = await fetch("https://api.bilibili.com/x/web-interface/nav", {
    headers: { "user-agent": UA, cookie },
    signal: AbortSignal.timeout(15_000),
  });
  const nav = await navRes.json();
  const img = String(nav?.data?.wbi_img?.img_url || "");
  const sub = String(nav?.data?.wbi_img?.sub_url || "");
  const keyOf = (u) => (u ? u.slice(u.lastIndexOf("/") + 1).split(".")[0] : "");
  const orig = keyOf(img) + keyOf(sub);
  if (orig.length < 64) throw new Error("拿不到 bilibili wbi key");
  const mixin = MIXIN_TAB.map((i) => orig[i]).join("").slice(0, 32);
  session = { t: Date.now(), cookie, mixin };
  return session;
}

async function getSession(force = false) {
  if (!force && session.mixin && Date.now() - session.t < SESSION_MS) return session;
  return refreshSession();
}

function wbiSign(params, mixin) {
  const qs = Object.keys(params)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`)
    .join("&");
  const w_rid = createHash("md5").update(qs + mixin).digest("hex");
  return `${qs}&w_rid=${w_rid}`;
}

/** 单页；失败返回 {ok:false, why}
 * @returns {Promise<{ok:true,total:number,vlist:any[]}|{ok:false,why:string}>} */
async function fetchPage(mid, pn, ps = PS) {
  const s = await getSession();
  const params = {
    mid,
    ps,
    pn,
    order: "pubdate",
    platform: "web",
    web_location: 1550101,
    ...DM_PARAMS,
    wts: Math.floor(Date.now() / 1000),
  };
  const r = await fetch(`https://api.bilibili.com/x/space/wbi/arc/search?${wbiSign(params, s.mixin)}`, {
    headers: { "user-agent": UA, cookie: s.cookie },
    signal: AbortSignal.timeout(20_000),
  });
  const txt = await r.text();
  if (txt.trimStart().startsWith("<")) return { ok: false, why: `HTML ${r.status}` };
  const j = JSON.parse(txt);
  if (j.code !== 0) return { ok: false, why: `code ${j.code} ${j.message || ""}` };
  return {
    ok: true,
    total: Number(j?.data?.page?.count) || 0,
    vlist: j?.data?.list?.vlist || [],
  };
}

/** @type {Map<string, {t:number, total:number, items:any[], partial:boolean}>} */
const cache = new Map();
/** @type {Map<string, Promise<any>>} */
const inflight = new Map();

async function fetchAll(mid, ps, maxPages) {
  const items = [];
  const seen = new Set();
  let total = 0;
  let partial = false;
  for (let pn = 1; pn <= maxPages; pn++) {
    let r = await fetchPage(mid, pn, ps).catch((e) => ({ ok: false, why: String(e?.message || e) }));
    // 风控是间歇性的：换 buvid/wbi 再要一次（登录态下基本一次过）
    for (let attempt = 0; !r.ok && attempt < 3; attempt++) {
      console.log(`[bili-up] mid=${mid} pn=${pn} ${r.why} -> 重试 ${attempt + 1}`);
      await sleep(1200 + attempt * 1200);
      await refreshSession().catch(() => {});
      r = await fetchPage(mid, pn, ps).catch((e) => ({ ok: false, why: String(e?.message || e) }));
    }
    if (!r.ok) {
      console.log(`[bili-up] mid=${mid} pn=${pn} 放弃：${r.why}`);
      partial = items.length > 0;
      break;
    }
    if (r.total) total = r.total;
    for (const v of r.vlist) {
      const bvid = String(v?.bvid || "");
      if (!bvid || seen.has(bvid)) continue;
      seen.add(bvid);
      items.push({
        bvid,
        title: String(v?.title || bvid),
        pubdate: Number(v?.created || v?.pubdate) || 0, // 空间接口用 created（已含时区偏移），没有才退回 pubdate
        duration: String(v?.length || ""),
      });
    }
    if (r.vlist.length < ps) break; // 最后一页
    if (total && items.length >= total) break;
    await sleep(800);
  }
  // truncated = 投稿太多、MAX_PAGES 页还没翻完（不是失败，缓存仍按整份算）；partial = 半路被风控放弃
  const truncated = !partial && total > 0 && items.length < total;
  return { t: Date.now(), total: total || items.length, items, partial, truncated };
}

/**
 * @param {string} mid
 * @param {{force?:boolean, ps?:number, maxPages?:number}} [opts]
 */
export async function listBiliUpVideos(mid, opts = {}) {
  const ps = opts.ps || PS;
  const maxPages = opts.maxPages || MAX_PAGES;
  const hit = cache.get(mid);
  if (hit && !opts.force) {
    const ttl = hit.partial ? PARTIAL_CACHE_MS : CACHE_MS;
    if (Date.now() - hit.t < ttl) return { ...hit, cache: "hit" };
  }
  const running = inflight.get(mid);
  if (running) return { ...(await running), cache: "wait" };
  const p = fetchAll(mid, ps, maxPages).then((res) => {
    cache.set(mid, res);
    inflight.delete(mid);
    return res;
  });
  inflight.set(mid, p);
  try {
    return { ...(await p), cache: "miss" };
  } catch (e) {
    inflight.delete(mid);
    throw e;
  }
}

/**
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} pathname
 * @param {(res: import('http').ServerResponse, code: number, body: object) => void} json
 */
export async function handleBiliUpVideos(req, res, pathname, json) {
  if (req.method !== "GET" || pathname !== "/api/bili-up-videos") return false;
  const q = new URL(req.url || "", "http://127.0.0.1").searchParams;
  const mid = (q.get("mid") || "").trim();
  if (!/^\d+$/.test(mid)) {
    json(res, 400, { ok: false, message: "mid 要是数字" });
    return true;
  }
  const force = q.get("force") === "1";
  const limit = Math.max(0, parseInt(q.get("limit") || "0", 10) || 0);
  try {
    const data = await listBiliUpVideos(mid, { force });
    const items = limit > 0 ? data.items.slice(0, limit) : data.items;
    json(res, 200, {
      ok: true,
      mid,
      total: data.total,
      count: items.length,
      partial: !!data.partial,
      truncated: !!data.truncated,
      cache: data.cache,
      fetchedAt: data.t,
      items,
    });
  } catch (err) {
    json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
  }
  return true;
}
