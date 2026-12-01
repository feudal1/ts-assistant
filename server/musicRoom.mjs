import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { chatWithFallback, extractJson } from "./kaoyanQuiz.mjs";

/**
 * B 站听歌房 + AI 监控室（/api/music-room/*）：
 * - GLM 选歌：单曲直选或多首候选给用户挑，B 站外链播放器播放，听完自动接下一首
 * - 留言板：用户给 AI 留言，AI 结合在听歌曲 / 做题情况回复
 * - 考研批改完成（kaoyan/check 之后前端上报）触发「AI 监督官」点评
 * - 全量事件落 <my_data>/music_room/history.jsonl（留 600 条），当前播放态在 state.json
 * GLM 调用复用 kaoyanQuiz 的降级链（KAOYAN_* 环境变量 / ~/.zcode rab 配置，模型 glm 优先）。
 */

const DIR_CANDIDATES = ["C:\\my_data\\music_room", "E:\\my_data\\music_room"];
const HISTORY_KEEP = 600;
const SUBJECT_LABEL = { math: "考研数学一", english: "考研英语一", mechanical: "考研机械设计基础" };

/* ---------- 存储 ---------- */

async function resolveDir() {
  for (const dir of DIR_CANDIDATES) {
    try {
      if ((await fs.promises.stat(dir)).isDirectory()) return dir;
    } catch {
      // 试下一个候选
    }
  }
  return DIR_CANDIDATES[0];
}

function eventId() {
  return `mr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

async function appendEvent(event) {
  const dir = await resolveDir();
  const file = path.join(dir, "history.jsonl");
  const row = { id: eventId(), ts: new Date().toISOString(), ...event };
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.appendFile(file, `${JSON.stringify(row)}\n`, "utf8");
  try {
    const text = await fs.promises.readFile(file, "utf8");
    const lines = text.split("\n").filter(Boolean);
    if (lines.length > HISTORY_KEEP) {
      await fs.promises.writeFile(file, `${lines.slice(-HISTORY_KEEP).join("\n")}\n`, "utf8");
    }
  } catch {
    // 裁剪失败不影响主流程
  }
  return row;
}

async function readRecentEvents(limit = 80) {
  const dir = await resolveDir();
  try {
    const text = await fs.promises.readFile(path.join(dir, "history.jsonl"), "utf8");
    const rows = [];
    for (const line of text.split("\n").filter(Boolean).slice(-limit)) {
      try {
        rows.push(JSON.parse(line));
      } catch {
        // 跳过坏行
      }
    }
    return rows;
  } catch {
    return [];
  }
}

async function readState() {
  const dir = await resolveDir();
  try {
    return JSON.parse(await fs.promises.readFile(path.join(dir, "state.json"), "utf8"));
  } catch {
    return {};
  }
}

async function writeState(state) {
  const dir = await resolveDir();
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(
    path.join(dir, "state.json"),
    `${JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2)}\n`,
    "utf8",
  );
}

/* ---------- B 站搜索（服务端 wbi 签名 + buvid，防风控） ---------- */

const BILI_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const WBI_MIX_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29,
  28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25,
  54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

let buvidCache = null;
let wbiCache = null;

async function getBuvidCookie() {
  if (buvidCache && Date.now() - buvidCache.ts < 3600_000) return buvidCache.cookie;
  const res = await fetch("https://api.bilibili.com/x/frontend/finger/spi", {
    headers: { "User-Agent": BILI_UA, Referer: "https://www.bilibili.com/" },
    signal: AbortSignal.timeout(12_000),
  });
  const data = await res.json();
  const b3 = data?.data?.b_3;
  const b4 = data?.data?.b_4;
  if (!b3) throw new Error("拿不到 bilibili buvid（finger/spi 无 b_3）");
  buvidCache = { ts: Date.now(), cookie: `buvid3=${b3}; buvid4=${b4 || ""}` };
  return buvidCache.cookie;
}

async function getWbiKey(cookie) {
  if (wbiCache && Date.now() - wbiCache.ts < 24 * 3600_000) return wbiCache.key;
  const res = await fetch("https://api.bilibili.com/x/web-interface/nav", {
    headers: { "User-Agent": BILI_UA, Referer: "https://www.bilibili.com/", Cookie: cookie },
    signal: AbortSignal.timeout(12_000),
  });
  const data = await res.json();
  const img = String(data?.data?.wbi_img?.img_url || "");
  const sub = String(data?.data?.wbi_img?.sub_url || "");
  const imgKey = img.slice(img.lastIndexOf("/") + 1).split(".")[0];
  const subKey = sub.slice(sub.lastIndexOf("/") + 1).split(".")[0];
  const raw = imgKey + subKey;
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

function parseBiliDuration(s) {
  const parts = String(s || "").split(":").map((n) => Number(n) || 0);
  if (!parts.length) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function cleanBiliTitle(s) {
  return String(s || "")
    .replace(/<em[^>]*>|<\/em>/g, "")
    .trim();
}

/** 关键词搜 B 站视频，返回洗净后的列表 */
async function searchOnce(keyword, options = {}) {
  const kw = String(keyword || "").trim();
  if (!kw) throw new Error("搜索词是空的");
  const page = Math.max(1, Math.min(50, Math.round(Number(options.page) || 1)));
  const order = ["click", "pubdate", "stow", "dm", "scores"].includes(String(options.order || ""))
    ? String(options.order)
    : "";
  const cookie = await getBuvidCookie();
  const key = await getWbiKey(cookie);
  const params = { search_type: "video", keyword: kw, page };
  if (order) params.order = order;
  const query = wbiSign(params, key);
  const res = await fetch(`https://api.bilibili.com/x/web-interface/wbi/search/type?${query}`, {
    headers: { "User-Agent": BILI_UA, Referer: "https://www.bilibili.com/", Cookie: cookie },
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json();
  if (data?.code !== 0) throw new Error(`bilibili 搜索失败 ${data?.code}：${data?.message || ""}`);
  return (data?.data?.result || [])
    .map((v) => ({
      bvid: v.bvid,
      title: cleanBiliTitle(v.title),
      author: String(v.author || ""),
      durationSec: parseBiliDuration(v.duration),
      cover: String(v.pic || "").startsWith("//") ? `https:${v.pic}` : String(v.pic || ""),
      pubdate: Number(v.pubdate) || 0,
      play: Number(v.play) || 0,
      videoReview: Number(v.video_review) || 0,
      favorites: Number(v.favorites) || 0,
      review: Number(v.review) || 0,
      tag: cleanBiliTitle(v.tag || ""),
      typename: String(v.typename || ""),
      mid: Number(v.mid) || 0,
    }))
    .filter((v) => v.bvid && v.title);
}

/* B 站搜索软风控：同一 buvid 连续快搜会返回空列表（几秒~几十秒自愈）。
 * 对策：全局串行 + 最小间隔 5s；空结果等 2.5s 重试一次；再不行降级用短搜索词。 */
const BILI_MIN_INTERVAL_MS = 5000;
let biliQueueTail = Promise.resolve();
let lastBiliCallAt = 0;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function biliThrottle(task) {
  const run = async () => {
    const wait = lastBiliCallAt + BILI_MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastBiliCallAt = Date.now();
    return task();
  };
  const next = biliQueueTail.then(run, run);
  biliQueueTail = next.catch(() => {});
  return next;
}

function shortenQuery(q) {
  const words = String(q).trim().split(/\s+/);
  if (words.length > 2) return words.slice(0, 2).join(" ");
  if (q.length > 8) return q.slice(0, 8);
  return "";
}

export async function biliSearchVideo(keyword, options = {}) {
  const kw = String(keyword || "").trim();
  if (!kw) throw new Error("搜索词是空的");
  const plans = [kw];
  const short = options.noShorten ? "" : shortenQuery(kw);
  if (short && short !== kw) plans.push(short);
  for (const plan of plans) {
    for (let round = 0; round < 2; round++) {
      const list = await biliThrottle(() => searchOnce(plan, options));
      if (list.length) return list;
      if (round === 0) await sleep(2500);
    }
  }
  throw new Error(`B 站搜不到「${kw}」（可能被限流，稍等一会儿再试）`);
}

/** 从搜索结果里挑适合「听」的一条：时长 45s~25min，避开直播录播；
 *  歌曲区间 1~10 分钟优先——不然点歌会挑到歌词解读/合集长视频 */
function chooseMusicVideo(list) {
  if (!list?.length) return null;
  const okLen = list.filter((v) => v.durationSec >= 45 && v.durationSec <= 1500);
  const nice = okLen.filter((v) => !/直播|录播|回放/.test(v.title));
  const songlike = nice.filter((v) => v.durationSec >= 60 && v.durationSec <= 600);
  return songlike[0] || nice[0] || okLen[0] || list[0];
}

/* ---------- B 站直链解析（前端 <video> 播放用，替代跨域 iframe） ---------- */

/** 播放直链内存缓存：bvid → { url, durationSec, ts }。B 站直链带签名有有效期，缓存 25 分钟够一首歌换着用 */
const streamCache = new Map();
const STREAM_CACHE_TTL_MS = 25 * 60_000;

/**
 * 解析可直接放进 <video> 播的 MP4 直链：
 * pagelist 拿 cid（view 接口对 node 的 TLS 指纹会 412，pagelist 不会）→
 * playurl(platform=html5) 拿 durl 直链（720P，免登录）。
 * CDN 不校验 Referer、支持 Range，跨域页面直接播没问题（2026-11-05 实测）。
 */
async function resolveBiliStream(bvid) {
  const cached = streamCache.get(bvid);
  if (cached && Date.now() - cached.ts < STREAM_CACHE_TTL_MS) return cached;

  const cookie = await getBuvidCookie();
  const headers = {
    "User-Agent": BILI_UA,
    Referer: "https://www.bilibili.com/",
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "zh-CN,zh;q=0.9",
    Cookie: cookie,
  };
  const page = await fetch(`https://api.bilibili.com/x/player/pagelist?bvid=${encodeURIComponent(bvid)}`, {
    headers,
    signal: AbortSignal.timeout(12_000),
  }).then((r) => r.json());
  if (page?.code !== 0) throw new Error(`bilibili 拿不到视频信息 ${page?.code}：${page?.message || ""}`);
  const cid = Number(page?.data?.[0]?.cid);
  if (!cid) throw new Error("bilibili 没返回 cid");
  const durationSec = Math.round(Number(page?.data?.[0]?.duration) || 0);

  const play = await fetch(
    `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&qn=64&platform=html5&high_quality=1`,
    { headers, signal: AbortSignal.timeout(12_000) },
  ).then((r) => r.json());
  if (play?.code !== 0) throw new Error(`bilibili 解析直链失败 ${play?.code}：${play?.message || ""}`);
  const durl = play?.data?.durl?.[0];
  const url = String(durl?.url || "");
  if (!url.startsWith("http")) throw new Error("bilibili 直链是空的");
  // 分段视频（durl 多段）只取第一段，时长按第一段算，避免进度条对不上
  const stream = {
    ts: Date.now(),
    url,
    durationSec: durl?.length ? Math.round(Number(durl.length) / 1000) : durationSec,
    quality: String(play?.data?.quality || ""),
  };
  streamCache.set(bvid, stream);
  // 顺手清掉过期缓存，防止 Map 无限涨
  for (const [k, v] of streamCache) {
    if (Date.now() - v.ts > STREAM_CACHE_TTL_MS) streamCache.delete(k);
  }
  return stream;
}

/* ---------- 本地曲库（W:\music，U 盘 30 首缓存歌） ----------
 * 本地歌也塞进 MusicRoomSong 结构：bvid 用 BVL+sha1 的伪 BV 号（兼容现有
 * 播放列表/历史/评分/无头播放器），source="local"、category 标识种类。
 * /stream 遇到伪 BV 号时回本地音频接口的相对地址；浏览器直接播，
 * music_player.py 会把 / 开头地址补成 http://127.0.0.1:8787 再喂 ffmpeg。 */
const LOCAL_MUSIC_ROOT = process.env.MUSIC_ROOM_LOCAL_ROOT || "W:\\music";
const LOCAL_CATEGORY_ORDER = ["英语", "国风", "日语"];
let localMusicRoot = LOCAL_MUSIC_ROOT;
let localLibraryCache = { ts: 0, categories: [], message: "" };
const localDurationCache = new Map();

/** U 盘盘符可能被 Windows 重排：优先 W:\music；不在时在 D:~Z: 找带 manifest/种类目录的 music 文件夹。 */
async function resolveLocalMusicRoot() {
  if (process.env.MUSIC_ROOM_LOCAL_ROOT) return LOCAL_MUSIC_ROOT;
  const looksLikeLibrary = async (root) => {
    try {
      const entries = await fs.promises.readdir(root, { withFileTypes: true });
      if (entries.some((d) => d.isFile() && d.name === "manifest.json")) return true;
      return entries.some((d) => d.isDirectory() && LOCAL_CATEGORY_ORDER.includes(d.name));
    } catch {
      return false;
    }
  };
  if (await looksLikeLibrary(LOCAL_MUSIC_ROOT)) return LOCAL_MUSIC_ROOT;
  for (const letter of "DEFGHIJKLMNOPQRSTUVWXYZ") {
    const root = `${letter}:\\music`;
    if (root === LOCAL_MUSIC_ROOT) continue;
    if (await looksLikeLibrary(root)) return root;
  }
  return LOCAL_MUSIC_ROOT;
}

function localSongId(relPath) {
  const hash = crypto.createHash("sha1").update(String(relPath).replace(/\\/g, "/")).digest("hex").toUpperCase();
  return `BVL${hash.slice(0, 10)}`;
}

function safeLocalPath(relPath) {
  const rel = String(relPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!rel || rel.includes("..")) throw new Error("本地歌路径不合法");
  const root = path.resolve(localMusicRoot);
  const full = path.resolve(root, rel);
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error("本地歌路径越界");
  return full;
}

function parseLocalFilename(fileName) {
  const base = String(fileName || "").replace(/\.[^.]+$/, "").trim();
  const parts = base.split(/\s+-\s+/).map((x) => x.trim()).filter(Boolean);
  if (parts.length >= 2) return { author: parts[0].replace(/^\d+\.\s*/, ""), songName: parts.slice(1).join(" - ") };
  return { author: "本地音乐", songName: base || "未命名" };
}

/** m4a/mp4 真实时长：扫 moov/mvhd。失败返回 null，不让曲库扫描被单文件拖死。 */
async function mp4DurationSec(file) {
  try {
    const buf = await fs.promises.readFile(file);
    const scanBoxes = (start, end, depth) => {
      let pos = start;
      while (pos + 8 <= end) {
        let size = buf.readUInt32BE(pos);
        const type = buf.toString("ascii", pos + 4, pos + 8);
        let header = 8;
        if (size === 1 && pos + 16 <= end) {
          size = Number(buf.readBigUInt64BE(pos + 8));
          header = 16;
        } else if (size === 0) {
          size = end - pos;
        }
        if (!Number.isFinite(size) || size < header || pos + size > end) break;
        const content = pos + header;
        if (type === "mvhd" && content + 28 <= pos + size) {
          const version = buf.readUInt8(content);
          if (version === 1) {
            const timescale = buf.readUInt32BE(content + 20);
            const duration = Number(buf.readBigUInt64BE(content + 24));
            return timescale ? duration / timescale : null;
          }
          const timescale = buf.readUInt32BE(content + 12);
          const duration = buf.readUInt32BE(content + 16);
          return timescale ? duration / timescale : null;
        }
        if ((type === "moov" || type === "trak" || type === "mdia") && depth < 6) {
          const found = scanBoxes(content, pos + size, depth + 1);
          if (found) return found;
        }
        pos += size;
      }
      return null;
    };
    const sec = scanBoxes(0, buf.length, 0);
    return sec && sec > 0.5 && sec < 7200 ? Math.round(sec) : null;
  } catch {
    return null;
  }
}

async function scanLocalMusicDir(force = false) {
  if (!force && localLibraryCache.ts && Date.now() - localLibraryCache.ts < 10_000) return localLibraryCache;
  const categories = [];
  let message = "";
  try {
    localMusicRoot = await resolveLocalMusicRoot();
    const rootStat = await fs.promises.stat(localMusicRoot);
    if (!rootStat.isDirectory()) throw new Error("不是目录");
    const dirents = await fs.promises.readdir(localMusicRoot, { withFileTypes: true });
    const dirs = dirents.filter((d) => d.isDirectory()).map((d) => d.name);
    const ordered = [
      ...LOCAL_CATEGORY_ORDER.filter((name) => dirs.includes(name)),
      ...dirs.filter((name) => !LOCAL_CATEGORY_ORDER.includes(name)).sort((a, b) => a.localeCompare(b, "zh-CN")),
    ];
    for (const category of ordered) {
      const dir = path.join(localMusicRoot, category);
      const files = (await fs.promises.readdir(dir, { withFileTypes: true }))
        .filter((d) => d.isFile() && /\.(m4a|mp3|aac|flac|wav|ogg|mp4)$/i.test(d.name))
        .map((d) => d.name)
        .sort((a, b) => a.localeCompare(b, "zh-CN"));
      const songs = [];
      for (const fileName of files) {
        const rel = `${category}/${fileName}`;
        const full = safeLocalPath(rel);
        const st = await fs.promises.stat(full);
        const parsed = parseLocalFilename(fileName);
        const id = localSongId(rel);
        const durationKey = `${full}:${st.size}:${Math.round(st.mtimeMs)}`;
        let durationSec = localDurationCache.get(durationKey);
        if (!durationSec) {
          durationSec = await mp4DurationSec(full);
          if (durationSec) localDurationCache.set(durationKey, durationSec);
        }
        songs.push({
          bvid: id,
          title: parsed.author && parsed.author !== "本地音乐" ? `${parsed.author} - ${parsed.songName}` : parsed.songName,
          songName: parsed.songName,
          author: parsed.author,
          durationSec: durationSec || 240,
          cover: `/api/music-room/local-cover?id=${encodeURIComponent(id)}`,
          source: "local",
          category,
          fileName,
          localSize: st.size,
        });
      }
      if (songs.length) categories.push({ name: category, count: songs.length, songs });
    }
    if (!categories.length) message = `${localMusicRoot} 里没有按种类分文件夹的音频`;
  } catch {
    message = `本地曲库 ${LOCAL_MUSIC_ROOT} 现在读不到（U 盘可能没插上；插上后点刷新，盘符变了也会自动找）`;
  }
  localLibraryCache = { ts: Date.now(), categories, message };
  return localLibraryCache;
}

async function findLocalSong(id) {
  const want = String(id || "").trim();
  if (!/^BVL[0-9A-F]{10}$/.test(want)) return null;
  const lib = await scanLocalMusicDir();
  for (const cat of lib.categories) {
    for (const song of cat.songs) {
      if (song.bvid === want && song.fileName) {
        return { song, file: safeLocalPath(`${cat.name}/${song.fileName}`) };
      }
    }
  }
  return null;
}

async function sendLocalAudio(req, res, id) {
  const hit = await findLocalSong(id);
  if (!hit) {
    sendJson(res, 404, { ok: false, message: "本地曲库里没有这首歌（U 盘可能没插上或文件被移动）" });
    return;
  }
  const st = await fs.promises.stat(hit.file);
  const ext = path.extname(hit.file).toLowerCase();
  const mime = ext === ".mp3" ? "audio/mpeg" : ext === ".flac" ? "audio/flac" : ext === ".wav" ? "audio/wav" : ext === ".ogg" ? "audio/ogg" : "audio/mp4";
  const range = String(req.headers.range || "");
  const common = {
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache",
    "Access-Control-Allow-Origin": "*",
  };
  const rangeMatch = range.match(/^bytes=(\d*)-(\d*)$/);
  if (rangeMatch) {
    let start;
    let end;
    if (rangeMatch[1] === "") {
      const suffix = Number.parseInt(rangeMatch[2], 10) || 0;
      start = Math.max(0, st.size - suffix);
      end = st.size - 1;
    } else {
      start = Math.max(0, Number.parseInt(rangeMatch[1], 10) || 0);
      end = Math.min(st.size - 1, rangeMatch[2] === "" ? st.size - 1 : Number.parseInt(rangeMatch[2], 10));
    }
    if (start >= st.size || end < start) {
      res.writeHead(416, { ...common, "Content-Range": `bytes */${st.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      ...common,
      "Content-Range": `bytes ${start}-${end}/${st.size}`,
      "Content-Length": end - start + 1,
    });
    fs.createReadStream(hit.file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...common, "Content-Length": st.size });
  fs.createReadStream(hit.file).pipe(res);
}

function localCoverSvg(id) {
  const palette = { 英语: ["#2563eb", "#60a5fa"], 国风: ["#b91c1c", "#f59e0b"], 日语: ["#db2777", "#a78bfa"] };
  const hit = localLibraryCache.categories.find((c) => c.songs.some((s) => s.bvid === id));
  const cat = hit?.name || "本地";
  const [c1, c2] = palette[cat] || ["#475569", "#94a3b8"];
  const label = String(cat.slice(0, 1) || "本").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/><circle cx="320" cy="160" r="86" fill="rgba(255,255,255,.18)"/><circle cx="320" cy="160" r="54" fill="rgba(0,0,0,.22)"/><circle cx="320" cy="160" r="13" fill="rgba(255,255,255,.85)"/><text x="320" y="308" text-anchor="middle" font-family="Microsoft YaHei, sans-serif" font-size="42" font-weight="700" fill="white">${label}·本地</text></svg>`;
}

/* ---------- 外部播放控制（game-buddy AI / skill 等页面外发起的命令） ----------
 * 播放实体是浏览器听歌房页的 <video>：命令先进内存单槽，MusicRoomPage 约每 1.5s
 * 轮询 GET /api/music-room/cmd 取走执行（取走即清，避免重复执行）。
 * 只留最新一条、60 秒有效：听歌房页从没打开过时旧命令不积压。
 */
let pendingCmd = null;
const CMD_TTL_MS = 60_000;
const CMD_ACTIONS = new Set(["skip", "pause", "resume", "toggle", "stop", "pick", "play"]);

/* 命令消费者仲裁：浏览器 MusicRoomPage（who=page/缺省）和无头播放器
 * server/music_player.py（who=player）都可能轮询 /cmd。谁最近 10s 内轮询过
 * 谁就是 consumer，命令只发给 consumer。页面只有本地真在播/接歌流程中才带 active=1；
 * 单纯打开浏览器不抢 consumer，避免无头播放器被误暂停。 */
const lastCmdPoll = { page: 0, player: 0 };
const CMD_POLL_WINDOW_MS = 10_000;
function musicConsumer() {
  const now = Date.now();
  if (now - lastCmdPoll.page < CMD_POLL_WINDOW_MS) return "page";
  if (now - lastCmdPoll.player < CMD_POLL_WINDOW_MS) return "player";
  return "player"; // 都没人轮询：默认播放器（它是常驻守护）
}

/* ---------- GLM：DJ 选歌 / 监督官 / 留言回复 ---------- */

const DJ_TASTE =
  "用户最新口味要求：英文歌、日语歌、国风歌都可以，韩语歌也行；最好选新歌/近期热门歌，经典老歌只偶尔穿插。" +
  "用户也喜欢：国风/古风/戏腔/中国风流行，日漫歌曲（OP/ED/角色歌/翻唱）、galgame 与约会大作战相关音乐、J-POP、轻音乐纯音乐、好听的网络翻唱；学习做题时也听歌。" +
  "上下文里【用户评价】是重要参考：4~5 星的多来同类，1~2 星的避开。" +
  "【今天听歌】是用户当天真实收听记录（听了几遍、累计听多久）：反复听、听得久的更对口味，优先来同类；只听了一遍就结束的可以换换花样。";

const DJ_SINGLE_SYSTEM =
  `你是 B 站听歌房的 DJ，给一位正在备考考研的用户挑歌。${DJ_TASTE}` +
  "根据上下文选歌：别重复最近听过的；用户留言里点了歌或提了心情要顺着来；刚做错题可以来点安抚或提神的。" +
  "语种上优先英文/日语/国风轮换，韩语也可以；普通中文流行除非特别合适少选，但国风/古风/戏腔是用户明确要的口味；优先近半年到两年的新歌或当下热门歌。" +
  "不要编造不确定存在的歌；搜索词要能在 B 站搜到（歌名+歌手，翻唱可加「翻唱」）。" +
  '只返回一个 JSON 对象，格式：{"query":"B站搜索词","title":"歌名（显示用）","reason":"一句话为什么选这首，口语化像 DJ 说话"}';

const DJ_CANDIDATES_SYSTEM =
  `你是 B 站听歌房的 DJ，给一位正在备考考研的用户准备候选歌单。${DJ_TASTE}` +
  "一次挑 3~4 首风格和语种有区分度的歌：至少一首英文、至少一首日语、至少一首国风/古风，第四首可以是韩语新歌或其他风格；别重复最近听过的，用户留言里点了口味要照顾。" +
  "优先近半年到两年的新歌或当下热门歌，别全挑老歌；不要编造不确定存在的歌。" +
  '只返回一个 JSON 对象，格式：{"candidates":[{"query":"B站搜索词","title":"歌名","reason":"一句话推荐语"}, …]}';

const SUPERVISOR_SYSTEM =
  "你是用户的 AI 监督官，盯着这位考研用户的学习状态。你会收到：做题批改结果、当前在听的歌、最近留言与历史动态。" +
  "说一段监督点评：2~4 句，直接、具体、可以调侃；错题多或状态差要提醒，做得好要肯定；可以顺势点评正在听的歌合不合适。" +
  '只返回一个 JSON 对象，格式：{"text":"点评内容"}';

const MESSAGE_SYSTEM =
  "你是 B 站听歌房留言板的 AI，用户给你留言。像朋友 + 监督官的混合体简短回复（1~3 句），" +
  "可以结合上下文（正在听的歌、最近做题情况、历史动态）。" +
  '只返回一个 JSON 对象，格式：{"text":"回复内容"}';

function stripSnippet(s, n) {
  return String(s ?? "")
    .replace(/\\begin\{[^}]*\}|\\end\{[^}]*\}/g, " ")
    .replace(/\\[a-zA-Z]+\*?/g, " ")
    .replace(/[{}\\$^_]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);
}

function shortTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function dayKey(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * 按本地日期汇总听歌记录：song-start 与 song-end 配对，得到每天每首听了几遍、累计听多久。
 * 返回 [{ date: "YYYY-MM-DD", totalSec, songs: [{ bvid, title, songName, plays, totalSec }] }]，新的日期在前。
 * playedSec 没记上（中途停止）的遍次计次数不计时长。
 */
async function aggregateDailyListening(days = 14) {
  const events = await readRecentEvents(HISTORY_KEEP);
  const byDay = new Map();
  let pending = null;
  for (const e of events) {
    if (e.type === "song-start") {
      pending = { date: dayKey(e.ts), bvid: e.bvid, title: e.title, songName: e.songName };
    } else if (e.type === "song-end" && pending) {
      const date = pending.date || dayKey(e.ts);
      if (date) {
        const dayMap = byDay.get(date) ?? new Map();
        const key = pending.bvid || pending.title;
        const item =
          dayMap.get(key) ?? { bvid: pending.bvid, title: pending.title, songName: pending.songName, plays: 0, totalSec: 0 };
        item.plays += 1;
        const played = Number(e.playedSec);
        if (Number.isFinite(played) && played > 0) item.totalSec += Math.round(played);
        dayMap.set(key, item);
        byDay.set(date, dayMap);
      }
      pending = null;
    }
  }
  return [...byDay.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .slice(0, Math.max(1, days))
    .map(([date, dayMap]) => {
      const songs = [...dayMap.values()].sort((a, b) => b.totalSec - a.totalSec);
      return { date, totalSec: songs.reduce((acc, s) => acc + s.totalSec, 0), songs };
    });
}

/** 分钟的口语说法（给 GLM 上下文和页面摘要用） */
function fmtMinutes(sec) {
  const m = Math.round(sec / 60);
  if (m < 1) return `${Math.round(sec)}秒`;
  if (m < 60) return `${m}分钟`;
  return `${Math.floor(m / 60)}小时${m % 60 ? `${m % 60}分` : ""}`;
}

/** 给 GLM 的上下文：在听什么、最近听歌、最近做题、最近留言 */
async function buildLlmContext(extraQuiz = null) {
  const [events, st] = await Promise.all([readRecentEvents(120), readState()]);
  const lines = [];
  const np = st?.nowPlaying;
  lines.push(
    np
      ? `【当前在听】${np.songName || np.title}（开始于 ${shortTime(np.startedAt)}）`
      : "【当前在听】没在听歌",
  );
  const songs = events.filter((e) => e.type === "song-start").slice(-10).reverse();
  if (songs.length) {
    lines.push(`【最近听过（选歌别重复）】${songs.map((e) => stripSnippet(e.title, 40)).join("；")}`);
  }
  // 今天真实听歌记录（遍数 + 累计时长）：比「最近听过」更能反映口味
  const daily = await aggregateDailyListening(2);
  const today = daily.find((d) => d.date === dayKey(new Date().toISOString()));
  if (today?.songs.length) {
    const detail = today.songs
      .slice(0, 8)
      .map((s) => `《${stripSnippet(s.songName || s.title, 30)}》${s.plays}遍 ${fmtMinutes(s.totalSec)}`)
      .join("；");
    lines.push(`【今天听歌】已听 ${today.songs.length} 首共 ${fmtMinutes(today.totalSec)}：${detail}`);
  } else {
    lines.push("【今天听歌】今天还没听过歌");
  }
  const quizzes = events.filter((e) => e.type === "quiz-check").slice(-5).reverse();
  if (extraQuiz) quizzes.unshift(extraQuiz);
  if (quizzes.length) {
    lines.push(
      `【最近做题】${quizzes
        .map(
          (e) =>
            `${SUBJECT_LABEL[e.subject] || e.subject}（${shortTime(e.ts)}${
              e.score != null ? ` 得分 ${e.score}/10` : ""
            }）`,
        )
        .join("；")}`,
    );
  }
  const msgs = events.filter((e) => e.type === "message-user" || e.type === "message-ai").slice(-8);
  if (msgs.length) {
    lines.push(
      `【最近留言】${msgs
        .map((e) => `${e.type === "message-user" ? "用户" : "AI"}：${stripSnippet(e.text, 60)}`)
        .join("；")}`,
    );
  }
  // 用户对歌的评价（同曲多次评以最新为准）：选歌口味参考
  const ratedSeen = new Set();
  const ratings = [];
  for (const e of events.filter((x) => x.type === "rating").slice(-15).reverse()) {
    const key = e.bvid || e.title;
    if (ratedSeen.has(key)) continue;
    ratedSeen.add(key);
    ratings.push(e);
    if (ratings.length >= 8) break;
  }
  if (ratings.length) {
    const fmtRating = (r) =>
      Number.isInteger(r.rating) ? `${r.rating}星` : r.rating === "up" ? "赞" : "踩";
    lines.push(
      `【用户评价（5星=大爱多来同类，1星=不喜欢避开）】${ratings
        .map((r) => `《${stripSnippet(r.songName || r.title, 30)}》${fmtRating(r)}`)
        .join("；")}`,
    );
  }
  const now = new Date();
  lines.push(
    `【现在时间】${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")} ${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}（“新歌”按这个日期理解）`,
  );
  return lines.join("\n");
}

/** GLM 选一首：返回 { song, reason, model }；song 内含 query/reason 供前端回传 /play */
async function pickSingleSong(occasion) {
  const context = await buildLlmContext();
  const hint =
    occasion === "song-end"
      ? "用户刚听完一首歌，请接着选下一首。"
      : occasion === "quiz-bad"
        ? "用户刚做错题，选一首能安抚或重新点燃斗志的。"
        : occasion === "quiz-good"
          ? "用户刚做对题，选一首庆祝感的。"
          : "用户来点歌了。";
  const { content, model } = await chatWithFallback({
    system: DJ_SINGLE_SYSTEM,
    user: `${context}\n\n${hint}\n只返回 JSON。`,
  });
  const j = extractJson(content);
  const query = String(j.query || j.title || "").trim();
  if (!query) throw new Error("GLM 没给搜索词");
  const hit = chooseMusicVideo(await biliSearchVideo(query));
  if (!hit) throw new Error(`B 站搜不到「${query}」`);
  const song = {
    ...hit,
    songName: String(j.title || query).trim(),
    query,
    reason: String(j.reason || "").trim(),
  };
  return { song, model };
}

/** GLM 挑多首候选：逐个搜索，返回候选数组 */
async function pickCandidateSongs() {
  const context = await buildLlmContext();
  const { content, model } = await chatWithFallback({
    system: DJ_CANDIDATES_SYSTEM,
    user: `${context}\n\n请准备候选歌单。只返回 JSON。`,
  });
  const j = extractJson(content);
  const items = (Array.isArray(j.candidates) ? j.candidates : [])
    .slice(0, 4)
    .map((c) => ({
      query: String(c?.query || c?.title || "").trim(),
      title: String(c?.title || "").trim(),
      reason: String(c?.reason || "").trim(),
    }))
    .filter((c) => c.query);
  if (!items.length) throw new Error("GLM 没给候选歌");
  const settled = await Promise.allSettled(
    items.map(async (c) => {
      const hit = chooseMusicVideo(await biliSearchVideo(c.query));
      if (!hit) throw new Error(`搜不到 ${c.query}`);
      return { ...c, song: { ...hit, songName: c.title || c.query, query: c.query, reason: c.reason } };
    }),
  );
  const candidates = settled.filter((s) => s.status === "fulfilled").map((s) => s.value);
  if (!candidates.length) {
    throw new Error(`候选歌都在 B 站搜不到：${settled.map((s) => s.reason?.message).join("；")}`);
  }
  return { candidates, model };
}

async function supervisorComment(occasion, quizInfo = null) {
  const context = await buildLlmContext(quizInfo);
  const lead =
    occasion === "quiz-check" && quizInfo
      ? `用户刚做完一道${SUBJECT_LABEL[quizInfo.subject] || "题"}并让 AI 批改了，批改结果：\n${quizInfo.reviewSnippet}\n`
      : "";
  const { content, model } = await chatWithFallback({
    system: SUPERVISOR_SYSTEM,
    user: `${lead}${context}\n\n请点评。只返回 JSON。`,
  });
  const j = extractJson(content);
  const text = String(j.text || "").trim();
  if (!text) throw new Error("监督官没说话");
  return { text, model };
}

async function replyMessage(userText) {
  const context = await buildLlmContext();
  const { content, model } = await chatWithFallback({
    system: MESSAGE_SYSTEM,
    user: `【用户留言】${userText}\n\n${context}\n\n请回复。只返回 JSON。`,
  });
  const j = extractJson(content);
  const text = String(j.text || "").trim();
  if (!text) throw new Error("AI 没回留言");
  return { text, model };
}

/** 从批改文本里抠分数（满分 10），抠不到返回 null */
function extractScore(review) {
  const m = String(review || "").match(/(?:总分|得分|评分)\s*[:：]?\s*([0-9]{1,2}(?:\.[0-9])?)\s*分?/);
  if (m) {
    const n = Number(m[1]);
    if (n >= 0 && n <= 10) return n;
  }
  const m2 = String(review || "").match(/([0-9](?:\.[0-9])?)\s*\/\s*10/);
  if (m2) return Number(m2[1]);
  return null;
}

/* ---------- HTTP ---------- */

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(body);
}

function readBodyJson(req, limit = 2_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("请求体太大"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        reject(new Error("请求体不是合法 JSON"));
      }
    });
    req.on("error", reject);
  });
}

function normalizeIncomingSong(raw) {
  const bvid = String(raw?.bvid || "").trim();
  if (!/^BV[0-9A-Za-z]{8,12}$/.test(bvid)) throw new Error("歌的 bvid 不合法");
  const coverRaw = String(raw?.cover || "");
  return {
    bvid,
    title: stripSnippet(raw?.title, 120) || bvid,
    songName: stripSnippet(raw?.songName, 80) || undefined,
    author: stripSnippet(raw?.author, 60) || undefined,
    durationSec: Math.min(7200, Math.max(30, Math.round(Number(raw?.durationSec) || 300))),
    cover: /^https?:\/\//.test(coverRaw) || coverRaw.startsWith("/api/music-room/local-cover") ? coverRaw : undefined,
    query: stripSnippet(raw?.query, 80) || undefined,
    reason: stripSnippet(raw?.reason, 200) || undefined,
    source: raw?.source === "local" ? "local" : undefined,
    category: stripSnippet(raw?.category, 30) || undefined,
    fileName: raw?.source === "local" ? stripSnippet(raw?.fileName, 160) || undefined : undefined,
  };
}

function normalizeIncomingSongList(raw) {
  const items = Array.isArray(raw) ? raw : [];
  if (!items.length) throw new Error("播放列表是空的");
  return items.slice(0, 100).map((s) => normalizeIncomingSong(s));
}

export async function handleMusicRoom(req, res) {
  const url = new URL(req.url || "", "http://127.0.0.1");
  const pathname = url.pathname;
  if (!pathname.startsWith("/api/music-room/")) return false;

  try {
    if (req.method === "GET" && pathname === "/api/music-room/state") {
      const [state, events] = await Promise.all([readState(), readRecentEvents(120)]);
      const recentSongs = events
        .filter((e) => e.type === "song-start")
        .slice(-15)
        .reverse();
      sendJson(res, 200, { ok: true, state, events: events.slice(-80).reverse(), recentSongs, consumer: musicConsumer() });
      return true;
    }

    if (req.method === "GET" && pathname === "/api/music-room/daily") {
      const days = Math.min(60, Math.max(1, Math.round(Number(url.searchParams.get("days")) || 14)));
      sendJson(res, 200, { ok: true, days: await aggregateDailyListening(days) });
      return true;
    }

    if (req.method === "GET" && pathname === "/api/music-room/local-library") {
      const lib = await scanLocalMusicDir(url.searchParams.get("refresh") === "1");
      sendJson(res, 200, {
        ok: true,
        root: localMusicRoot,
        categories: lib.categories,
        count: lib.categories.reduce((sum, c) => sum + c.songs.length, 0),
        message: lib.message || undefined,
      });
      return true;
    }

    if (req.method === "GET" && pathname === "/api/music-room/local-audio") {
      await sendLocalAudio(req, res, url.searchParams.get("id"));
      return true;
    }

    if (req.method === "GET" && pathname === "/api/music-room/local-cover") {
      const id = String(url.searchParams.get("id") || "").trim();
      await scanLocalMusicDir();
      const svg = localCoverSvg(id);
      res.writeHead(200, {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=300",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(svg);
      return true;
    }

    if (req.method === "GET" && pathname === "/api/music-room/bili-search") {
      const q = String(url.searchParams.get("q") || "").trim().slice(0, 80);
      if (!q) {
        sendJson(res, 400, { ok: false, message: "缺少 q 参数" });
        return true;
      }
      const list = (await biliSearchVideo(q)).slice(0, 10);
      sendJson(res, 200, { ok: true, list });
      return true;
    }

    if (req.method === "GET" && pathname === "/api/music-room/stream") {
      const bvid = String(url.searchParams.get("bvid") || "").trim();
      if (!/^BV[0-9A-Za-z]{8,12}$/.test(bvid)) {
        sendJson(res, 400, { ok: false, message: "bvid 不合法" });
        return true;
      }
      const local = await findLocalSong(bvid);
      if (local) {
        sendJson(res, 200, {
          ok: true,
          url: `/api/music-room/local-audio?id=${encodeURIComponent(bvid)}`,
          durationSec: local.song.durationSec,
          quality: "local",
        });
        return true;
      }
      if (/^BVL[0-9A-F]{10}$/.test(bvid)) {
        sendJson(res, 404, { ok: false, message: "本地曲库现在读不到这首歌（U 盘可能没插上）" });
        return true;
      }
      const stream = await resolveBiliStream(bvid);
      sendJson(res, 200, {
        ok: true,
        url: stream.url,
        durationSec: stream.durationSec,
        quality: stream.quality,
      });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/music-room/playlist") {
      const body = await readBodyJson(req);
      const action = String(body?.action || "").trim().toLowerCase();
      const st = await readState();
      const current = Array.isArray(st?.playlist) ? st.playlist : [];

      if (action === "clear") {
        await writeState({ ...st, playlist: [], playlistName: undefined });
        await appendEvent({ type: "playlist-clear" });
        sendJson(res, 200, { ok: true, playlist: [] });
        return true;
      }

      if (!["set", "add"].includes(action)) {
        sendJson(res, 400, { ok: false, message: "播放列表 action 只能是 set/add/clear" });
        return true;
      }

      let songs;
      try {
        songs = normalizeIncomingSongList(body?.songs ?? (body?.song ? [body.song] : []));
      } catch (e) {
        sendJson(res, 400, { ok: false, message: e instanceof Error ? e.message : String(e) });
        return true;
      }

      let playlist = action === "set" ? songs : [...current, ...songs].slice(0, 100);
      const playlistName = stripSnippet(body?.name, 60) || (action === "set" ? undefined : st?.playlistName);
      let first = null;
      if (action === "set" && body?.play && playlist.length) {
        first = playlist.shift();
        pendingCmd = { action: "play", ts: Date.now(), by: stripSnippet(body?.by, 40) || "playlist", song: first };
      }
      await writeState({ ...st, playlist, playlistName });
      await appendEvent({
        type: action === "set" ? "playlist-set" : "playlist-add",
        name: playlistName,
        count: songs.length,
        titles: songs.slice(0, 12).map((s) => s.songName || s.title),
        playFirst: Boolean(first),
      });
      sendJson(res, 200, { ok: true, playlist, playlistName, playing: first });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/music-room/cmd") {
      const body = await readBodyJson(req);
      const action = String(body?.action || "").trim().toLowerCase();
      if (!CMD_ACTIONS.has(action)) {
        sendJson(res, 400, {
          ok: false,
          message: `不认识的音乐命令：${action || "（空）"}（可用：${[...CMD_ACTIONS].join("/")}）`,
        });
        return true;
      }
      const cmd = { action, ts: Date.now(), by: stripSnippet(body?.by, 40) || undefined };
      if (action === "play") {
        try {
          cmd.song = normalizeIncomingSong(body?.song);
        } catch (e) {
          sendJson(res, 400, { ok: false, message: e instanceof Error ? e.message : String(e) });
          return true;
        }
      }
      pendingCmd = cmd;
      sendJson(res, 200, { ok: true, action });
      return true;
    }

    if (req.method === "GET" && pathname === "/api/music-room/cmd") {
      const who = url.searchParams.get("who") === "player" ? "player" : "page";
      // 页面只有在本地真正播放/接歌流程中才报 active=1；单纯打开浏览器不算接管，
      // 否则无头播放器会被「页面在线」误伤暂停（2026-11-27 用户实测）。
      // 老版页面不带 active 参数时保持旧行为；active=0 只是不刷新 page 的最近轮询时间。
      const activeParam = url.searchParams.get("active");
      if (who === "player" || activeParam !== "0") lastCmdPoll[who] = Date.now();
      const consumer = musicConsumer();
      let cmd = null;
      if (consumer === who) {
        if (pendingCmd && Date.now() - pendingCmd.ts <= CMD_TTL_MS) cmd = pendingCmd;
        pendingCmd = null; // 只有 consumer 取走才清槽，非 consumer 的轮询不吞命令
      }
      sendJson(res, 200, { ok: true, cmd, consumer });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/music-room/pick") {
      const body = await readBodyJson(req);
      const mode = body?.mode === "candidates" ? "candidates" : "single";
      if (mode === "single") {
        const occasion = ["song-end", "quiz-bad", "quiz-good"].includes(body?.occasion)
          ? body.occasion
          : "manual";
        const { song, model } = await pickSingleSong(occasion);
        await appendEvent({
          type: "pick",
          mode: "single",
          occasion,
          query: song.query,
          title: song.songName || song.title,
          reason: song.reason,
          model,
        });
        sendJson(res, 200, { ok: true, mode, song, model });
      } else {
        const { candidates, model } = await pickCandidateSongs();
        const st = await readState();
        await writeState({ ...st, candidates });
        await appendEvent({
          type: "pick",
          mode: "candidates",
          candidates: candidates.map((c) => ({ title: c.title, query: c.query })),
          model,
        });
        sendJson(res, 200, { ok: true, mode, candidates, model });
      }
      return true;
    }

    if (req.method === "POST" && pathname === "/api/music-room/play") {
      const body = await readBodyJson(req);
      const song = normalizeIncomingSong(body?.song);
      const chosenBy = ["ai", "user", "manual"].includes(body?.chosenBy) ? body.chosenBy : "manual";
      const client = body?.client === "player" ? "player" : "page";
      const st = await readState();
      await writeState({ ...st, nowPlaying: { ...song, chosenBy, client, startedAt: new Date().toISOString() } });
      await appendEvent({ type: "song-start", chosenBy, client, ...song });
      sendJson(res, 200, { ok: true });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/music-room/ended") {
      const body = await readBodyJson(req);
      const st = await readState();
      const np = st?.nowPlaying;
      const title = np?.title || "";
      const bvid = np?.bvid || String(body?.bvid || "");
      const playedSec = Math.max(0, Math.round(Number(body?.playedSec) || 0));
      await appendEvent({ type: "song-end", bvid, title, playedSec });
      let next = null;
      const latest = await readState();
      const playlist = Array.isArray(latest?.playlist) ? [...latest.playlist] : [];
      if (playlist.length) {
        // 明确排进列表的歌优先于 GLM 自动选歌；就算 autoNext 没开，列表本身也表示要连播
        next = playlist.shift() || null;
        if (next) {
          await appendEvent({
            type: "pick",
            mode: "playlist",
            occasion: "song-end",
            query: next.query,
            title: next.songName || next.title,
            reason: next.reason,
            auto: true,
            remaining: playlist.length,
          });
        }
      } else if (body?.autoNext) {
        try {
          const picked = await pickSingleSong("song-end");
          next = picked.song;
          await appendEvent({
            type: "pick",
            mode: "single",
            occasion: "song-end",
            query: next.query,
            title: next.songName || next.title,
            reason: next.reason,
            auto: true,
          });
        } catch (pickErr) {
          // 自动接歌失败：歌已记完，错误带回前端提示
          await writeState({ ...(await readState()), nowPlaying: null });
          sendJson(res, 200, {
            ok: false,
            message: `自动接歌失败：${pickErr instanceof Error ? pickErr.message : String(pickErr)}`,
            next: null,
          });
          return true;
        }
      }
      await writeState({ ...(await readState()), nowPlaying: null, playlist });
      sendJson(res, 200, { ok: true, next });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/music-room/stop") {
      const st = await readState();
      if (st?.nowPlaying) {
        await appendEvent({ type: "song-end", bvid: st.nowPlaying.bvid, title: st.nowPlaying.title, playedSec: null });
      }
      await writeState({ ...st, nowPlaying: null });
      sendJson(res, 200, { ok: true });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/music-room/claim") {
      const body = await readBodyJson(req);
      const client = body?.client === "player" ? "player" : "page";
      const bvid = String(body?.bvid || "").trim();
      const st = await readState();
      if (!st?.nowPlaying || st.nowPlaying.bvid !== bvid) {
        sendJson(res, 409, { ok: false, message: "当前播放不是这首歌，不能认领" });
        return true;
      }
      await writeState({ ...st, nowPlaying: { ...st.nowPlaying, client } });
      sendJson(res, 200, { ok: true, client });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/music-room/auto-next") {
      const body = await readBodyJson(req);
      const st = await readState();
      await writeState({ ...st, autoNext: Boolean(body?.enabled) });
      sendJson(res, 200, { ok: true, autoNext: Boolean(body?.enabled) });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/music-room/rate") {
      const body = await readBodyJson(req);
      const rating = Number(body?.rating);
      const bvid = String(body?.bvid || "").trim();
      if (!Number.isInteger(rating) || rating < 1 || rating > 5 || !/^BV[0-9A-Za-z]{8,12}$/.test(bvid)) {
        sendJson(res, 400, { ok: false, message: "评分参数不合法（bvid + rating=1~5 星）" });
        return true;
      }
      const row = await appendEvent({
        type: "rating",
        bvid,
        title: stripSnippet(body?.title, 120) || bvid,
        songName: stripSnippet(body?.songName, 80) || undefined,
        rating,
      });
      sendJson(res, 200, { ok: true, rating: row.rating });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/music-room/message") {
      const body = await readBodyJson(req);
      const text = String(body?.text || "").trim().slice(0, 500);
      if (!text) {
        sendJson(res, 400, { ok: false, message: "留言是空的" });
        return true;
      }
      await appendEvent({ type: "message-user", text });
      const { text: reply, model } = await replyMessage(text);
      await appendEvent({ type: "message-ai", text: reply, model });
      sendJson(res, 200, { ok: true, reply, model });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/music-room/quiz-event") {
      const body = await readBodyJson(req);
      const subject = SUBJECT_LABEL[body?.subject] ? body.subject : "math";
      const review = String(body?.review || "").trim();
      if (!review) {
        sendJson(res, 400, { ok: false, message: "缺少批改结果" });
        return true;
      }
      const score = extractScore(review);
      const quizInfo = {
        subject,
        stemSnippet: stripSnippet(body?.stem, 80),
        reviewSnippet: review.slice(0, 600),
        score,
      };
      await appendEvent({ type: "quiz-check", ...quizInfo });
      let comment = null;
      let model = "";
      try {
        const out = await supervisorComment("quiz-check", quizInfo);
        comment = out.text;
        model = out.model;
        await appendEvent({ type: "supervisor", text: comment, occasion: "quiz-check", model });
      } catch (supErr) {
        // 监督官哑火也要把做题事件记下来
        sendJson(res, 200, {
          ok: false,
          message: `监督官点评失败：${supErr instanceof Error ? supErr.message : String(supErr)}`,
        });
        return true;
      }
      sendJson(res, 200, { ok: true, comment, model });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/music-room/supervisor-say") {
      const { text, model } = await supervisorComment("manual");
      await appendEvent({ type: "supervisor", text, occasion: "manual", model });
      sendJson(res, 200, { ok: true, comment: text, model });
      return true;
    }

    sendJson(res, 404, { ok: false, message: `music-room 没有这个接口：${req.method} ${pathname}` });
    return true;
  } catch (err) {
    sendJson(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    return true;
  }
}
