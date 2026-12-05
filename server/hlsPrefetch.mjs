// HLS 预取加速代理：采集站 CDN 单连接限速 30-100KB/s（串行播放必卡），
// 但并行能线性扩展。这里在 playlist 下发时就并行预取后续分片进内存，
// 电视 MediaPlayer 按序取分片时直接命中缓存，等效带宽 = 并行聚合带宽。
import { createHash } from "node:crypto";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36";
const PARALLEL = 8;          // 并行预取连接数
const AHEAD = 10;            // 预取窗口：已播到第 n 片时保证 n+AHEAD 片内在途/就绪
const MAX_BUF = 400 * 1024 * 1024; // 全局内存上限，超了就暂停预取
const TTL = 45 * 60 * 1000;  // 会话闲置回收

/** 每个播放列表一个会话：{segs: [{url,buf,pending,ts}], base, lastTouch, cursor} */
const sessions = new Map();
let totalBuf = 0;

function sid(url) {
  return createHash("md5").update(url).digest("hex").slice(0, 12);
}

function gc() {
  const now = Date.now();
  for (const [k, s] of sessions) {
    if (now - s.lastTouch > TTL) {
      for (const seg of s.segs) if (seg.buf) totalBuf -= seg.buf.length;
      sessions.delete(k);
    }
  }
}
setInterval(gc, 5 * 60 * 1000).unref();

async function fetchText(url) {
  const r = await fetch(url, { headers: { "user-agent": UA, accept: "*/*" }, redirect: "follow" });
  if (!r.ok) throw new Error("upstream " + r.status);
  return { text: await r.text(), finalUrl: r.url || url };
}

function isM3u8Path(u) {
  return /\.m3u8(\?|$)/i.test(u);
}

/** 预取循环：确保 cursor+AHEAD 内的分片都在下载/已就绪 */
function pump(id) {
  const s = sessions.get(id);
  if (!s) return;
  if (totalBuf > MAX_BUF) return; // 内存紧张，缓一缓（分片被取走后会再触发）
  let inflight = s.segs.filter((x) => x.pending).length;
  for (let i = s.cursor; i < Math.min(s.cursor + AHEAD, s.segs.length) && inflight < PARALLEL; i++) {
    const seg = s.segs[i];
    if (seg.buf || seg.pending) continue;
    seg.pending = true;
    inflight++;
    (async () => {
      try {
        const r = await fetch(seg.url, { headers: { "user-agent": UA, accept: "*/*" }, redirect: "follow" });
        if (!r.ok) throw new Error("seg " + r.status);
        const buf = Buffer.from(await r.arrayBuffer());
        seg.buf = buf;
        totalBuf += buf.length;
        // 唤醒等待这个分片的响应
        for (const fn of seg.waiters.splice(0)) fn(buf);
      } catch (e) {
        seg.err = String(e.message || e);
        for (const fn of seg.waiters.splice(0)) fn(null);
      } finally {
        seg.pending = false;
        pump(id); // 空出位置继续预取
      }
    })();
  }
}

/** 处理 GET /api/hls*，返回 true=已处理 */
export async function handleHlsPrefetch(req, res, pathname) {
  if (req.method !== "GET") return false;

  // 分片端点：/api/hls-seg/<id>/<n>.ts
  const m = pathname.match(/^\/api\/hls-seg\/([0-9a-f]{12})\/(\d+)\.ts$/);
  if (m) {
    const s = sessions.get(m[1]);
    if (!s) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "session gone" }));
      return true;
    }
    const n = parseInt(m[2], 10);
    s.lastTouch = Date.now();
    if (n > s.cursor) s.cursor = n; // 播放进度推进预取窗口
    pump(m[1]);
    const seg = s.segs[n];
    if (!seg) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "bad seq" }));
      return true;
    }
    const send = (buf) => {
      if (buf) {
        res.writeHead(200, { "Content-Type": "video/mp2t", "Content-Length": buf.length, "Access-Control-Allow-Origin": "*" });
        res.end(buf);
      } else {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: seg.err || "fetch failed" }));
      }
    };
    if (seg.buf) send(seg.buf);
    else {
      seg.waiters.push(send);
      // 极端情况：60s 还没好就断开让播放器重试
      setTimeout(() => {
        const i = seg.waiters.indexOf(send);
        if (i >= 0) {
          seg.waiters.splice(i, 1);
          try { send(null); } catch {}
        }
      }, 60000).unref();
    }
    // 已服务过的旧分片释放内存（保留当前-1 防重试）
    for (let i = 0; i < n - 1; i++) {
      const old = s.segs[i];
      if (old && old.buf) {
        totalBuf -= old.buf.length;
        old.buf = null;
      }
    }
    return true;
  }

  // 播放列表端点：/api/hls.m3u8?u=
  if (!pathname.startsWith("/api/hls.m3u8")) return false;
  const target = new URL(req.url || "", "http://127.0.0.1").searchParams.get("u") ?? "";
  if (!/^https?:\/\//i.test(target)) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "bad u" }));
    return true;
  }
  try {
    const { text, finalUrl } = await fetchText(target);
    if (!text.trimStart().startsWith("#EXTM3U")) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "not m3u8" }));
      return true;
    }
    const selfOrigin = "http://" + String(req.headers.host || "127.0.0.1:8787");
    const isVariant = text.includes("#EXT-X-STREAM-INF");
    if (isVariant) {
      // 多码率列表：只重写子列表地址，不预取（等播放器选定码率后自然会拉到分片列表）
      const rewritten = text.split(/\r?\n/).map((line) => {
        const t = line.trim();
        if (!t || t.startsWith("#")) {
          if (/^#EXT-X-(MEDIA|I-FRAME-STREAM-INF)/i.test(t)) {
            return line.replace(/URI="([^"]+)"/i, (_m, uri) => {
              const abs = new URL(uri, finalUrl).href;
              return `URI="${selfOrigin}/api/hls.m3u8?u=${encodeURIComponent(abs)}"`;
            });
          }
          return line;
        }
        const abs = new URL(t, finalUrl).href;
        return selfOrigin + "/api/hls.m3u8?u=" + encodeURIComponent(abs);
      }).join("\n");
      res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl", "Access-Control-Allow-Origin": "*" });
      res.end(rewritten);
      return true;
    }
    // 分片列表：建会话、重写成分片端点、启动预取
    const id = sid(finalUrl);
    const segs = [];
    const rewrittenLines = [];
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (!t) { rewrittenLines.push(line); continue; }
      if (t.startsWith("#")) {
        // key/map 等 URI 改走直连管道代理（量小不用预取）
        if (/^#EXT-X-(KEY|MAP)/i.test(t)) {
          rewrittenLines.push(line.replace(/URI="([^"]+)"/i, (_m, uri) => {
            const abs = new URL(uri, finalUrl).href;
            return `URI="${selfOrigin}/api/proxy?u=${encodeURIComponent(abs)}"`;
          }));
        } else {
          rewrittenLines.push(line);
        }
        continue;
      }
      const abs = new URL(t, finalUrl).href;
      const n = segs.length;
      segs.push({ url: abs, buf: null, pending: false, err: null, waiters: [] });
      rewrittenLines.push(selfOrigin + "/api/hls-seg/" + id + "/" + n + ".ts");
    }
    const existing = sessions.get(id);
    if (existing) {
      for (const seg of existing.segs) if (seg.buf) totalBuf -= seg.buf.length;
    }
    sessions.set(id, { segs, lastTouch: Date.now(), cursor: 0 });
    pump(id);
    console.log(`[hls] ${id} ${segs.length} segs from ${new URL(finalUrl).host}, prefetch x${PARALLEL}`);
    res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl", "Access-Control-Allow-Origin": "*" });
    res.end(rewrittenLines.join("\n"));
  } catch (err) {
    res.writeHead(502, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
  }
  return true;
}
