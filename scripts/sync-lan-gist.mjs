#!/usr/bin/env node
/**
 * Sync the current LAN IPv4 address of this machine to the fixed InfinityFree
 * entry backend (latest.json), and also patch GitHub Gist when a gist token is
 * available. Phones on the same Wi-Fi can then be top-level redirected to the
 * fast local server without Cloudflare/Tailscale tunnel traffic.
 *
 * Usage:
 *   node scripts/sync-lan-gist.mjs          # sync once
 *   node scripts/sync-lan-gist.mjs --watch  # keep watching every minute
 *
 * Env: GITHUB_GIST_TOKEN / GH_TOKEN, optional GIST_ID, LAN_GIST_PORT,
 *      IFREE_FTP_USER / IFREE_FTP_PASS / IFREE_FTP_HOST.
 * Tokens may also come from bom-tunnel.config.json and .local/ifree-todo.json.
 */
import os from "node:os";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readDailySchedule } from "../server/dailyScheduleStore.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_GIST = "23062ac03eb13fccda5fdf845ec27258";
const WATCH_MS = 60_000;

function loadJsonFile(path) {
  if (!existsSync(path)) return {};
  try {
    const data = JSON.parse(readFileSync(path, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function loadConfig() {
  return loadJsonFile(join(root, "bom-tunnel.config.json"));
}

function resolveToken(cfg) {
  return (
    process.env.GITHUB_GIST_TOKEN ||
    process.env.GH_TOKEN ||
    (typeof cfg.githubToken === "string" ? cfg.githubToken : "") ||
    ""
  ).trim();
}

function resolveIfree() {
  const local = loadJsonFile(join(root, ".local", "ifree-todo.json"));
  return {
    host: (process.env.IFREE_FTP_HOST || local.ftpHost || "ftpupload.net").trim(),
    user: (process.env.IFREE_FTP_USER || local.ftpUser || "").trim(),
    pass: (process.env.IFREE_FTP_PASS || local.ftpPass || "").trim(),
  };
}

function isPrivateLanIPv4(ip) {
  if (/^192\.168\./.test(ip)) return true;
  if (/^10\./.test(ip)) return true;
  const m = ip.match(/^172\.(\d{1,3})\./);
  return !!m && Number(m[1]) >= 16 && Number(m[1]) <= 31;
}

function interfaceScore(name, ip) {
  const n = String(name || "").toLowerCase();
  if (/tailscale|loopback|vethernet|vmware|virtualbox|hyper-v|wsl|docker|bluetooth/.test(n)) return -1000;
  let score = 0;
  if (/^(wlan|wi-fi|wifi|ethernet|以太网)/.test(n)) score += 100;
  if (/^192\.168\./.test(ip)) score += 30;
  else if (/^10\./.test(ip)) score += 20;
  else score += 10;
  return score;
}

function pickLanIPv4() {
  let best = null;
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const addr of addrs || []) {
      const family = typeof addr.family === "string" ? addr.family : String(addr.family);
      if (family !== "IPv4" && family !== "4") continue;
      const ip = String(addr.address || "");
      if (!ip || addr.internal || !isPrivateLanIPv4(ip)) continue;
      const score = interfaceScore(name, ip);
      if (!best || score > best.score) best = { ip, name, score };
    }
  }
  return best;
}

function parseLatestText(text) {
  try {
    const data = JSON.parse(text);
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

async function readPublicGistLatest(gistId) {
  try {
    const res = await fetch(
      `https://gist.githubusercontent.com/feudal1/${gistId}/raw/latest.json?t=${Date.now()}`,
      { signal: AbortSignal.timeout(8000) },
    );
    if (!res.ok) return {};
    return parseLatestText(await res.text());
  } catch {
    return {};
  }
}

async function readAuthedGistLatest(token, gistId) {
  const res = await fetch(`https://api.github.com/gists/${gistId}`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!res.ok) throw new Error(`GET gist ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const gist = await res.json();
  return parseLatestText(
    gist?.files?.["latest.json"]?.content || gist?.files?.["gistfile1.txt"]?.content || "{}",
  );
}

async function writeGistLatest(token, gistId, data) {
  const latest = JSON.stringify(data);
  const res = await fetch(`https://api.github.com/gists/${gistId}`, {
    method: "PATCH",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      files: {
        "latest.json": { content: latest },
        "gistfile1.txt": { content: latest },
      },
    }),
  });
  if (!res.ok) throw new Error(`PATCH gist ${res.status}: ${(await res.text()).slice(0, 160)}`);
}

function ftpArgs(ifree, extra) {
  return ["-sS", "--connect-timeout", "25", "-u", `${ifree.user}:${ifree.pass}`, ...extra];
}

function downloadIfreeLatest(ifree) {
  if (!ifree.user || !ifree.pass) return {};
  try {
    const out = execFileSync(
      "curl",
      ftpArgs(ifree, [`ftp://${ifree.host}/feudal.ifree.page/htdocs/latest.json`]),
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    return parseLatestText(out);
  } catch {
    return {};
  }
}

function uploadIfreeLatest(ifree, data) {
  if (!ifree.user || !ifree.pass) throw new Error("missing IFREE_FTP_USER / IFREE_FTP_PASS");
  const dir = join(root, ".local");
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, "lan-latest-upload.json");
  writeFileSync(tmp, JSON.stringify(data), "utf8");
  execFileSync(
    "curl",
    ftpArgs(ifree, ["-T", tmp, `ftp://${ifree.host}/feudal.ifree.page/htdocs/latest.json`]),
    { stdio: ["ignore", "ignore", "pipe"] },
  );
}

function hubTodayDateStr() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function uploadIfreeTodaySchedule(ifree, data) {
  if (!ifree.user || !ifree.pass) throw new Error("missing IFREE_FTP_USER / IFREE_FTP_PASS");
  const dir = join(root, ".local");
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, "today-schedule-upload.json");
  writeFileSync(tmp, JSON.stringify(data), "utf8");
  execFileSync(
    "curl",
    ftpArgs(ifree, ["-T", tmp, `ftp://${ifree.host}/feudal.ifree.page/htdocs/today-schedule.json`]),
    { stdio: ["ignore", "ignore", "pipe"] },
  );
}

async function syncTodaySchedule(ifree) {
  if (!ifree.user || !ifree.pass) return false;
  const date = hubTodayDateStr();
  const result = await readDailySchedule(date);
  const payload = {
    date,
    uploadedAt: Math.floor(Date.now() / 1000),
    exists: Boolean(result.ok && result.exists),
    schedule: result.ok && result.exists ? result.schedule : null,
  };
  const hash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  const statePath = join(root, ".local", "ifree-today-schedule-state.json");
  const prev = loadJsonFile(statePath);
  if (prev.hash === hash && prev.date === date) return false;
  uploadIfreeTodaySchedule(ifree, payload);
  writeFileSync(statePath, JSON.stringify({ hash, date, uploadedAt: payload.uploadedAt }), "utf8");
  return true;
}

function sameLanEntry(data, lanUrl, device) {
  return data.lanUrl === lanUrl && data.lanDevice === device;
}

async function syncOnce() {
  const cfg = loadConfig();
  const token = resolveToken(cfg);
  const gistId = (process.env.GIST_ID || cfg.gistId || DEFAULT_GIST).trim();
  const port = Number.parseInt(process.env.LAN_GIST_PORT || "5173", 10);
  if (!Number.isFinite(port) || port < 1 || port > 65535) throw new Error(`bad LAN_GIST_PORT: ${port}`);

  const picked = pickLanIPv4();
  if (!picked) throw new Error("no private LAN IPv4 address found");
  const lanUrl = `http://${picked.ip}:${port}`;
  const device = os.hostname().toLowerCase();

  let existing = token ? await readAuthedGistLatest(token, gistId) : await readPublicGistLatest(gistId);
  const ifree = resolveIfree();
  const remote = downloadIfreeLatest(ifree);
  if (!Object.keys(existing).length) existing = remote;

  const merged = {
    ...existing,
    lanUrl,
    lanIp: picked.ip,
    lanPort: String(port),
    lanDevice: device,
    lanUpdatedAt: String(Math.floor(Date.now() / 1000)),
    lanNote: "same-LAN direct entry; no tunnel traffic",
  };

  const writes = [];
  if (token && !sameLanEntry(existing, lanUrl, device)) {
    await writeGistLatest(token, gistId, merged);
    writes.push("gist");
  }
  if (!sameLanEntry(remote, lanUrl, device) || (merged.updatedAt && remote.updatedAt !== merged.updatedAt)) {
    uploadIfreeLatest(ifree, merged);
    writes.push("ifree");
  }

  try {
    if (await syncTodaySchedule(ifree)) writes.push("schedule");
  } catch (err) {
    console.error(`[sync-lan-gist] schedule: ${err?.message || err}`);
  }

  if (!writes.length) {
    console.log(`[sync-lan-gist] unchanged ${lanUrl} (${picked.name})`);
    return false;
  }
  console.log(`[sync-lan-gist] OK ${lanUrl} (${picked.name}) -> ${writes.join("+")}`);
  return true;
}

async function main() {
  const watch = process.argv.includes("--watch");
  if (!watch) {
    await syncOnce();
    return;
  }
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await syncOnce();
    } catch (err) {
      console.error(`[sync-lan-gist] ${err?.message || err}`);
    } finally {
      running = false;
    }
  };
  await tick();
  setInterval(tick, WATCH_MS);
  console.log(`[sync-lan-gist] watching LAN IP every ${WATCH_MS / 1000}s`);
}

main().catch((err) => {
  console.error(`[sync-lan-gist] ${err?.message || err}`);
  process.exit(1);
});
