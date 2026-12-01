import { biliSearchVideo } from "./musicRoom.mjs";

const BASE_KEYWORD = "机械原理";
const CACHE_TTL_MS = 5 * 60_000;
const cache = new Map();

function sendJson(res, status, obj) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(JSON.stringify(obj));
}

function cleanKeywordPart(raw) {
  return String(raw || "").replace(/\s+/g, " ").trim().slice(0, 48);
}

function buildKeyword(extra) {
  const q = cleanKeywordPart(extra);
  if (!q) return BASE_KEYWORD;
  return q.includes(BASE_KEYWORD) ? q : `${BASE_KEYWORD} ${q}`;
}

function clampPages(raw) {
  return Math.max(1, Math.min(3, Math.round(Number(raw) || 2)));
}

function dedupeSortVideos(lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const video of list) {
      if (!video?.bvid || seen.has(video.bvid)) continue;
      seen.add(video.bvid);
      out.push(video);
    }
  }
  out.sort((a, b) => (Number(b.pubdate) || 0) - (Number(a.pubdate) || 0));
  return out;
}

async function fetchLatest(keyword, pages) {
  const lists = [];
  for (let page = 1; page <= pages; page++) {
    lists.push(await biliSearchVideo(keyword, { order: "pubdate", page, noShorten: true }));
  }
  return dedupeSortVideos(lists);
}

export async function handleMechVideoWatch(req, res) {
  const url = new URL(req.url || "", "http://127.0.0.1");
  const pathname = url.pathname;
  if (!pathname.startsWith("/api/mech-video-watch/")) return false;

  try {
    if (req.method !== "GET" || pathname !== "/api/mech-video-watch/latest") {
      sendJson(res, 404, { ok: false, message: `mech-video-watch 没有这个接口：${req.method} ${pathname}` });
      return true;
    }

    const keyword = buildKeyword(url.searchParams.get("q"));
    const pages = clampPages(url.searchParams.get("pages"));
    const refresh = url.searchParams.get("refresh") === "1";
    const cacheKey = `${keyword}\n${pages}`;
    const cached = cache.get(cacheKey);
    if (!refresh && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      sendJson(res, 200, { ok: true, ...cached.payload, cached: true, cacheAgeSec: Math.floor((Date.now() - cached.ts) / 1000) });
      return true;
    }

    try {
      const videos = await fetchLatest(keyword, pages);
      if (!videos.length) throw new Error("B 站返回了空列表");
      const payload = {
        keyword,
        baseKeyword: BASE_KEYWORD,
        pages,
        videos,
        fetchedAt: new Date().toISOString(),
      };
      cache.set(cacheKey, { ts: Date.now(), payload });
      sendJson(res, 200, { ok: true, ...payload, cached: false, cacheAgeSec: 0 });
    } catch (err) {
      if (cached) {
        sendJson(res, 200, {
          ok: true,
          ...cached.payload,
          cached: true,
          stale: true,
          cacheAgeSec: Math.floor((Date.now() - cached.ts) / 1000),
          warning: err instanceof Error ? err.message : String(err),
        });
      } else {
        throw err;
      }
    }
    return true;
  } catch (err) {
    sendJson(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    return true;
  }
}
