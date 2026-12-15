/**
 * 央视直播源（给电视 App 的 片库 页用）：GET /api/cctv.m3u
 *
 * 2026-12-15 实测：shangyan-livod-cdn.cmsrict.com 的 gitv_live/G_CCTV-<n>-HQ/<n>.m3u8
 * 是同一套 H.264 Main 1080p25 + AAC 48k 直播流，CCTV1~15、17 全通（各分段 4~5MB/10s，
 * 直连 0.4~0.8s 一片）；CCTV16、CCTV5+ 在这个 CDN 上是空播放列表（没画面），不放。
 * 这是跨运营商公共 CDN 地址，可能哪天换域名/失效——失效时改 CHANNELS 里的 URL 即可。
 * 请求时会并行探活（缓存 10 分钟），只把真的能拉到播放列表+分片的频道写进 m3u；
 * 全部探活失败（本机网络抖动）就退回完整列表，别让电视端空页。
 *
 * App 那边 parseM3U 会把 m3u8 地址自动改走 /api/hls.m3u8?u=（预取加速代理），
 * 所以这里输出原始 CDN 地址即可。
 */
import { createHash } from "node:crypto";

const CDN = "http://shangyan-livod-cdn.cmsrict.com/gitv_live";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36";

/** @type {{n:string, name:string, id:string}[]} */
export const CCTV_CHANNELS = [
  { n: "1", name: "CCTV-1 综合", id: "cctv1" },
  { n: "2", name: "CCTV-2 财经", id: "cctv2" },
  { n: "3", name: "CCTV-3 综艺", id: "cctv3" },
  { n: "4", name: "CCTV-4 中文国际", id: "cctv4" },
  { n: "5", name: "CCTV-5 体育", id: "cctv5" },
  { n: "6", name: "CCTV-6 电影", id: "cctv6" },
  { n: "7", name: "CCTV-7 国防军事", id: "cctv7" },
  { n: "8", name: "CCTV-8 电视剧", id: "cctv8" },
  { n: "9", name: "CCTV-9 纪录", id: "cctv9" },
  { n: "10", name: "CCTV-10 科教", id: "cctv10" },
  { n: "11", name: "CCTV-11 戏曲", id: "cctv11" },
  { n: "12", name: "CCTV-12 社会与法", id: "cctv12" },
  { n: "13", name: "CCTV-13 新闻", id: "cctv13" },
  { n: "14", name: "CCTV-14 少儿", id: "cctv14" },
  { n: "15", name: "CCTV-15 音乐", id: "cctv15" },
  { n: "17", name: "CCTV-17 农业农村", id: "cctv17" },
];

export function cctvUrl(ch) {
  return `${CDN}/G_CCTV-${ch.n}-HQ/G_CCTV-${ch.n}-HQ.m3u8`;
}

const cache = { t: 0, channels: [] };
const PROBE_TTL = 10 * 60 * 1000;

function tagOf(s) {
  return createHash("md5").update(s).digest("hex").slice(0, 8);
}

/** 探活一个频道：拉 master/列表 + 第一个分片，10s 内能下到 >= 1KB 才算活 */
async function probeChannel(ch) {
  const url = cctvUrl(ch);
  try {
    let r = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) return false;
    let text = await r.text();
    if (!text.trimStart().startsWith("#EXTM3U")) return false;
    let base = url;
    let segs = text.split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith("#"));
    if (text.includes("#EXT-X-STREAM-INF")) {
      if (!segs.length) return false;
      const abs = new URL(segs[segs.length - 1], base).href;
      r = await fetch(abs, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(6000) });
      if (!r.ok) return false;
      text = await r.text();
      base = abs;
      segs = text.split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith("#"));
    }
    if (!segs.length) return false;
    const segUrl = new URL(segs[0], base).href;
    const sr = await fetch(segUrl, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(8000) });
    if (!sr.ok) return false;
    const buf = Buffer.from(await sr.arrayBuffer());
    return buf.length >= 1024;
  } catch {
    return false;
  }
}

async function probeAll() {
  const results = await Promise.all(
    CCTV_CHANNELS.map(async (ch) => ({ ch, ok: await probeChannel(ch).catch(() => false) }))
  );
  return results.filter((x) => x.ok).map((x) => x.ch);
}

export async function listLiveChannels(force = false) {
  if (!force && cache.t && Date.now() - cache.t < PROBE_TTL && cache.channels.length) return cache.channels;
  const alive = await probeAll();
  if (alive.length === 0) return cache.channels.length ? cache.channels : CCTV_CHANNELS; // 网络抖动退回全量
  cache.t = Date.now();
  cache.channels = alive;
  return alive;
}

export function buildM3u(channels) {
  const lines = ["#EXTM3U", "#EXT-X-VERSION:3", "#PLAYLIST: 央视直播（CCTV）"];
  for (const ch of channels) {
    lines.push(`#EXTINF:-1 tvg-id="${ch.id}" group-title="央视",${ch.name}`);
    lines.push(cctvUrl(ch));
  }
  return lines.join("\n") + "\n";
}

/**
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} pathname
 */
export async function handleCctvLive(req, res, pathname) {
  if (req.method !== "GET") return false;
  if (pathname !== "/api/cctv.m3u") return false;
  try {
    const q = new URL(req.url || "", "http://127.0.0.1").searchParams;
    const channels = await listLiveChannels(q.get("force") === "1");
    const body = buildM3u(channels);
    res.writeHead(200, {
      "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
      "Cache-Control": "no-cache",
      "Access-Control-Allow-Origin": "*",
    });
    res.end(body);
  } catch (err) {
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, message: err instanceof Error ? err.message : String(err) }));
  }
  return true;
}
