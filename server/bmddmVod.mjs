/**
 * bmddm.com（黑猫动漫）片单刮削 + Playwright 解析播放地址（站点无标准 MacCMS provide 接口）。
 */
import { chromium } from "playwright";

const BMDDM = "https://www.bmddm.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/** @type {import('playwright').Browser | null} */
let browser = null;
/** @type {Promise<import('playwright').Browser> | null} */
let browserInit = null;

const playCache = new Map();
const PLAY_CACHE_MS = 45 * 60 * 1000;

async function getBrowser() {
  if (browser) return browser;
  if (!browserInit) {
    browserInit = chromium.launch({ headless: true, args: ["--no-sandbox"] });
  }
  browser = await browserInit;
  return browser;
}

async function fetchText(url) {
  const r = await fetch(url, {
    headers: { "User-Agent": UA, Referer: `${BMDDM}/` },
    redirect: "follow",
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return await r.text();
}

/**
 * @param {number} pg
 */
export async function listBmddmShows(pg = 1) {
  const url =
    pg <= 1
      ? `${BMDDM}/recommend/`
      : `${BMDDM}/list/?order=${encodeURIComponent("更新时间")}&pg=${pg}`;
  const html = await fetchText(url);
  const seen = new Set();
  const items = [];
  const re = /href="\/show\/(\d+)\.html"[^>]*title="([^"]+)"/g;
  let m;
  while ((m = re.exec(html))) {
    const id = m[1];
    const title = m[2].trim();
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);
    items.push({ id, title });
  }
  return { items, page: pg };
}

/**
 * @param {string} showId
 */
export async function listBmddmEpisodes(showId) {
  const html = await fetchText(`${BMDDM}/show/${showId}.html`);
  const titleM = html.match(/<title>([^<]+)</);
  const showTitle = titleM ? titleM[1].replace(/—.*$/, "").trim() : showId;
  const eps = [];
  const seen = new Set();
  const re = /href="\/play\/(\d+)-(\d+)-(\d+)\.html"[^>]*title="([^"]+)"/g;
  let m;
  while ((m = re.exec(html))) {
    const key = `${m[2]}-${m[3]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    eps.push({
      show: m[1],
      line: Number(m[2]),
      ep: Number(m[3]),
      title: m[4].trim(),
    });
  }
  return { show: showId, showTitle, episodes: eps };
}

/**
 * @param {string} showId
 * @param {number} line
 * @param {number} ep
 */
export async function resolveBmddmPlayUrl(showId, line, ep) {
  const ck = `${showId}-${line}-${ep}`;
  const hit = playCache.get(ck);
  if (hit && Date.now() - hit.t < PLAY_CACHE_MS) return hit.url;

  const playPage = `${BMDDM}/play/${showId}-${line}-${ep}.html`;
  const b = await getBrowser();
  const context = await b.newContext({ userAgent: UA });
  const page = await context.newPage();
  let mediaUrl = "";

  try {
    page.on("response", async (resp) => {
      try {
        const u = resp.url();
        if (/\.m3u8(\?|$)/i.test(u) && !mediaUrl) mediaUrl = u;
        const ct = (resp.headers()["content-type"] || "").toLowerCase();
        if ((/mpegurl|json/.test(ct) || u.includes("m3u8")) && resp.request().method() === "GET") {
          const body = await resp.text().catch(() => "");
          const m = body.match(/https?:\/\/[^"'\\\s]+\.m3u8[^"'\\\s]*/i);
          if (m && !mediaUrl) mediaUrl = m[0];
        }
      } catch {
        /* ignore */
      }
    });

    await page.goto(playPage, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(3500);

    const iframeSrc = await page
      .evaluate(() => {
        const f =
          document.querySelector("#hm_playfram") ||
          document.querySelector("#m_hm_playfram") ||
          document.querySelector("iframe[id*='play']");
        return f && "src" in f ? String(f.src || "") : "";
      })
      .catch(() => "");

    if (iframeSrc && /^https?:\/\//i.test(iframeSrc) && !mediaUrl) {
      if (/\.m3u8(\?|$)/i.test(iframeSrc)) mediaUrl = iframeSrc;
      else {
        const fr = await context.newPage();
        try {
          fr.on("response", (resp) => {
            const u = resp.url();
            if (/\.m3u8(\?|$)/i.test(u) && !mediaUrl) mediaUrl = u;
          });
          await fr.goto(iframeSrc, { waitUntil: "domcontentloaded", timeout: 35000 });
          await fr.waitForTimeout(2500);
        } finally {
          await fr.close().catch(() => {});
        }
      }
    }

    if (!mediaUrl) {
      const html = await page.content();
      const m = html.match(/https?:\/\/[^"'\\\s]+\.m3u8[^"'\\\s]*/i);
      if (m) mediaUrl = m[0];
    }
  } finally {
    await context.close().catch(() => {});
  }

  if (!mediaUrl) throw new Error("未解析到 m3u8，站点播放器可能改版");
  try {
    const u = new URL(mediaUrl);
    const q = u.searchParams.get("url");
    if (q && /\.m3u8(\?|$)/i.test(q)) mediaUrl = q;
  } catch {
    /* keep */
  }
  const qm = mediaUrl.match(/[?&]url=([^&]+)/i);
  if (qm) {
    try {
      const inner = decodeURIComponent(qm[1]);
      if (/\.m3u8(\?|$)/i.test(inner)) mediaUrl = inner;
    } catch {
      /* keep */
    }
  }
  playCache.set(ck, { url: mediaUrl, t: Date.now() });
  return mediaUrl;
}

/**
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} pathname
 * @param {(res: import('http').ServerResponse, code: number, body: object) => void} json
 */
export async function handleBmddmVod(req, res, pathname, json) {
  if (req.method !== "GET") return false;
  const u = new URL(req.url || "", "http://127.0.0.1");

  if (pathname === "/api/bmddm-videos") {
    try {
      const pg = Math.max(1, parseInt(u.searchParams.get("pg") || "1", 10) || 1);
      const data = await listBmddmShows(pg);
      json(res, 200, { ok: true, ...data });
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  if (pathname === "/api/bmddm-episodes") {
    try {
      const show = (u.searchParams.get("show") || "").trim();
      if (!/^\d+$/.test(show)) {
        json(res, 400, { ok: false, message: "missing show" });
        return true;
      }
      const data = await listBmddmEpisodes(show);
      json(res, 200, { ok: true, ...data });
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  if (pathname === "/api/bmddm-play") {
    try {
      const show = (u.searchParams.get("show") || "").trim();
      const line = parseInt(u.searchParams.get("line") || "0", 10);
      const ep = parseInt(u.searchParams.get("ep") || "0", 10);
      if (!/^\d+$/.test(show)) {
        json(res, 400, { ok: false, message: "missing show" });
        return true;
      }
      const url = await resolveBmddmPlayUrl(show, line, ep);
      json(res, 200, { ok: true, url });
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  return false;
}