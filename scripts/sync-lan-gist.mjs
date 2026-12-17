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
import net from "node:net";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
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
  // --max-time 防止 FTP 抽风把整轮同步（含状态心跳）卡死；--ftp-pasv 显式被动模式。
  // 国际路由偶发 0 字节超时，单次卡 120s 会让下一轮心跳延后；心跳文件优先、单次最多 60s。
  return [
    "-sS",
    "--ftp-pasv",
    "--connect-timeout",
    "25",
    "--max-time",
    "60",
    "-u",
    `${ifree.user}:${ifree.pass}`,
    ...extra,
  ];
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

/** 生成 source hash（菜单状态对比用）。 */
function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * 从 src/rootTabs.ts 重新生成 InfinityFree 主页菜单（tsx 子进程，约 0.5s）。
 * 每分钟都重算，但只有内容变化才上传；本地改「我的常用/置顶/直连…」后一分钟内自动同步。
 */
function buildMenuFromSource() {
  const tsxCli = join(root, "node_modules", "tsx", "dist", "cli.mjs");
  const res = spawnSync(process.execPath, [tsxCli, join(root, "scripts", "ifree-menu.mts")], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    timeout: 60_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (res.status !== 0) {
    throw new Error(`menu build failed: ${(res.stderr || res.stdout || "").trim().slice(0, 300)}`);
  }
  const menu = JSON.parse(res.stdout || "{}");
  if (!menu || !Array.isArray(menu.sections)) throw new Error("menu build returned invalid JSON");
  return menu;
}

function uploadIfreeFile(ifree, fileName, data) {
  if (!ifree.user || !ifree.pass) throw new Error("missing IFREE_FTP_USER / IFREE_FTP_PASS");
  const dir = join(root, ".local");
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `ifree-upload-${fileName}`);
  writeFileSync(tmp, JSON.stringify(data), "utf8");
  execFileSync(
    "curl",
    ftpArgs(ifree, ["-T", tmp, `ftp://${ifree.host}/feudal.ifree.page/htdocs/${fileName}`]),
    { stdio: ["ignore", "ignore", "pipe"] },
  );
}

/** 后台任务没有可见控制台：把失败写到 .local/lan-gist-watch.log，方便事后查心跳为什么断。 */
function watchLog(message) {
  try {
    const dir = join(root, ".local");
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, "lan-gist-watch.log"), `[${new Date().toISOString()}] ${message}\n`, "utf8");
  } catch {
    /* 日志写不进去不影响同步 */
  }
}

function probePort(port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port: Number(port) });
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

/** 本机服务在线状态：hub = 工作助手(5173)+chat-proxy(8787) 都在；ports = 菜单里各本机端口。 */
async function buildMenuStatus(ports) {
  const result = {};
  for (const port of ports) result[String(port)] = await probePort(port);
  const hub = (await probePort(5173)) && (await probePort(8787));
  return { updatedAt: Math.floor(Date.now() / 1000), hub, ports: result };
}

function listRemoteIcons(ifree) {
  try {
    const out = execFileSync(
      "curl",
      ftpArgs(ifree, [`ftp://${ifree.host}/feudal.ifree.page/htdocs/page-icons/`]),
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    return new Set(
      out
        .split(/\r?\n/)
        .map((line) => line.trim().split(/\s+/).pop() || "")
        .filter((name) => name && name !== "." && name !== ".."),
    );
  } catch {
    return new Set();
  }
}

/** 菜单引用了但远端还没有的图标，从 public/page-icons 补传。 */
function syncIfreeIcons(ifree, menu) {
  const names = new Set();
  for (const sec of menu.sections || []) {
    for (const item of sec.items || []) {
      const m = /^\/page-icons\/([A-Za-z0-9._-]+)$/.exec(String(item.icon || ""));
      if (m) names.add(m[1]);
    }
  }
  if (!names.size) return 0;
  const remote = listRemoteIcons(ifree);
  const localDir = join(root, "public", "page-icons");
  let uploaded = 0;
  for (const name of names) {
    if (remote.has(name)) continue;
    const local = join(localDir, name);
    if (!existsSync(local)) {
      console.warn(`[sync-lan-gist] menu icon missing locally: ${name}`);
      continue;
    }
    execFileSync(
      "curl",
      ftpArgs(ifree, [
        "--ftp-create-dirs",
        "-T",
        local,
        `ftp://${ifree.host}/feudal.ifree.page/htdocs/page-icons/${name}`,
      ]),
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    uploaded++;
  }
  return uploaded;
}

/**
 * 菜单结构（本地改了才传）+ 状态心跳（每分钟传：更新时间戳，PHP 超过 10 分钟没收到就当本机离线，
 * 自动把依赖本机的按钮藏起来）。
 */
async function syncIfreeMenu(ifree) {
  if (!ifree.user || !ifree.pass) return [];
  const writes = [];
  const menu = buildMenuFromSource();
  // 先传状态心跳：后面的最新地址/日程/菜单上传都可能卡在 FTP 上，心跳必须抢在最前面。
  const status = await buildMenuStatus(menu.ports || []);
  uploadIfreeFile(ifree, "ifree-menu-status.json", status);
  const statePath = join(root, ".local", "ifree-menu-state.json");
  const prev = loadJsonFile(statePath);
  const menuHash = sha256(JSON.stringify({ sections: menu.sections, ports: menu.ports }));
  if (prev.menuHash !== menuHash) {
    uploadIfreeFile(ifree, "ifree-menu.json", {
      version: 1,
      generatedAt: Math.floor(Date.now() / 1000),
      source: "src/rootTabs.ts",
      sections: menu.sections,
      ports: menu.ports,
    });
    writes.push("menu");
    try {
      const uploaded = syncIfreeIcons(ifree, menu);
      if (uploaded) writes.push(`icons:${uploaded}`);
    } catch (err) {
      console.error(`[sync-lan-gist] menu icons: ${err?.message || err}`);
    }
    writeFileSync(statePath, JSON.stringify({ menuHash, uploadedAt: Math.floor(Date.now() / 1000) }), "utf8");
  }
  return writes;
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

  const ifree = resolveIfree();
  const writes = [];
  // 菜单/状态心跳先走：这是页面按钮显隐的依据，不能排在一长串可能卡住的 FTP 操作后面。
  try {
    writes.push(...(await syncIfreeMenu(ifree)));
  } catch (err) {
    console.error(`[sync-lan-gist] menu: ${err?.message || err}`);
    watchLog(`[sync-lan-gist] menu: ${err?.message || err}`);
  }

  let existing = token ? await readAuthedGistLatest(token, gistId) : await readPublicGistLatest(gistId);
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
    watchLog(`[sync-lan-gist] schedule: ${err?.message || err}`);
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
      watchLog(`[sync-lan-gist] ${err?.message || err}`);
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
