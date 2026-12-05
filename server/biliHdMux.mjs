// B站高清混流：登录 cookie + playurl dash 解析出 1080p 视频流与音频流，
// ffmpeg -c copy 实时混流成分片 mp4 管道输出，喂给老电视 MediaPlayer。
// cookie 存 .local/bili-cookie.txt（gitignored），没有 cookie 时 dash 封顶 480p，没意义。
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const COOKIE_PATH = path.join(HERE, "..", ".local", "bili-cookie.txt");
const FFMPEG = "E:\\tools\\ffmpeg\\ffmpeg.exe";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36";

function loadCookie() {
  try {
    if (existsSync(COOKIE_PATH)) return readFileSync(COOKIE_PATH, "utf8").trim();
  } catch {}
  return "";
}

async function fetchJson(url, cookie) {
  const r = await fetch(url, {
    headers: { "user-agent": UA, cookie, referer: "https://www.bilibili.com/" },
  });
  const t = await r.text();
  return JSON.parse(t);
}

/** 选视频流：只要 avc（老电视解不了 hevc），优先 1080p30(id=80)，再 1080p60(116)、720(64)，避免 4K。 */
function pickVideo(videos) {
  const avc = videos.filter((v) => /^avc/i.test(v.codecs || ""));
  if (!avc.length) return null;
  const pref = [80, 116, 64, 32, 16];
  for (const id of pref) {
    const hit = avc.find((v) => v.id === id);
    if (hit) return hit;
  }
  return avc.sort((a, b) => (b.id - a.id) || (b.bandwidth - a.bandwidth))[0];
}

function pickAudio(audios) {
  if (!audios || !audios.length) return null;
  return audios.slice().sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0))[0];
}

/** 处理 GET /api/bili-hd?bvid=&cid=（cid 可缺省/0，走 view 接口补）。返回 true=已处理。 */
export async function handleBiliHd(req, res, pathname) {
  if (req.method !== "GET" || !pathname.startsWith("/api/bili-hd")) return false;
  const q = new URL(req.url || "", "http://127.0.0.1").searchParams;
  const bvid = q.get("bvid") || "";
  let cid = q.get("cid") || "0";
  if (!/^BV/i.test(bvid)) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "bad bvid" }));
    return true;
  }
  const cookie = loadCookie();
  try {
    if (!cid || cid === "0") {
      const v = await fetchJson(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`, cookie);
      cid = String(v?.data?.cid || "0");
    }
    const play = await fetchJson(
      `https://api.bilibili.com/x/player/playurl?bvid=${bvid}&cid=${cid}&fnval=16&qn=116&fourk=1`,
      cookie
    );
    const data = play?.data;
    const dash = data?.dash;
    if (!dash || !Array.isArray(dash.video)) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "no dash", code: play?.code, quality: data?.quality ?? null }));
      return true;
    }
    const video = pickVideo(dash.video);
    const audio = pickAudio(dash.audio);
    if (!video) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "no avc stream" }));
      return true;
    }
    // 最佳也就 ≤720p 时没必要混流（ts 流没时长、不能 seek），302 回普通 mp4 直链，老电视直接播还保住进度条
    if (video.id <= 64) {
      const mp = await fetchJson(
        `https://api.bilibili.com/x/player/playurl?bvid=${bvid}&cid=${cid}&fnval=1&platform=html5&high_quality=1&qn=116`,
        cookie
      );
      const durl = mp?.data?.durl?.[0]?.url;
      if (durl) {
        console.log(`[bili-hd] ${bvid}/${cid} best<=720p, redirect mp4 q=${mp.data.quality}`);
        res.writeHead(302, { Location: durl, "Access-Control-Allow-Origin": "*" });
        res.end();
        return true;
      }
    }
    console.log(`[bili-hd] ${bvid}/${cid} q=${data.quality} pick id=${video.id} ${video.width}x${video.height}${audio ? "+aud" : ""}`);

    const hdrs = `Referer: https://www.bilibili.com\r\nUser-Agent: ${UA}\r\n`;
    const args = ["-hide_banner", "-loglevel", "error"];
    if (audio) {
      args.push(
        "-headers", hdrs, "-i", video.baseUrl || video.base_url,
        "-headers", hdrs, "-i", audio.baseUrl || audio.base_url,
        "-map", "0:v", "-map", "1:a",
      );
    } else {
      args.push("-headers", hdrs, "-i", video.baseUrl || video.base_url, "-map", "0:v");
    }
    args.push("-c", "copy", "-f", "mpegts", "pipe:1");

    const ff = spawn(FFMPEG, args, { stdio: ["ignore", "pipe", "pipe"] });
    let errBuf = "";
    ff.stderr.on("data", (d) => { errBuf += String(d); if (errBuf.length > 4000) errBuf = errBuf.slice(-4000); });
    let headerSent = false;
    ff.stdout.once("data", (first) => {
      headerSent = true;
      res.writeHead(200, {
        "Content-Type": "video/mp2t",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      });
      res.write(first);
      ff.stdout.pipe(res);
    });
    ff.on("error", (e) => {
      if (!headerSent) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "ffmpeg spawn: " + e.message }));
      }
    });
    ff.on("exit", (code) => {
      if (!headerSent) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: `ffmpeg exit ${code}: ${errBuf.slice(-500)}` }));
      } else {
        try { res.end(); } catch {}
      }
    });
    const kill = () => { try { ff.kill("SIGKILL"); } catch {} };
    res.on("close", kill);
    req.on("aborted", kill);
    // 60 秒还一个字节没出就当死掉（CDN 抽风），杀掉让 App 端走兜底
    setTimeout(() => { if (!headerSent) kill(); }, 60000).unref();
  } catch (err) {
    res.writeHead(502, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
  }
  return true;
}
