#!/usr/bin/env node
/**
 * 部署 Feudal3D 软件发布页。
 *
 * 用法：
 *   node scripts/deploy-ifree-feudal3d-release.mjs <域名> [--root] [--dry-run]
 *
 * 专用域名（推荐，不用 ifree.page）：
 *   node scripts/deploy-ifree-feudal3d-release.mjs feudal3d.infy.click --root
 * 域名须先在 InfinityFree 面板手动添加（与 feudalscratch.infy.click 一样），再 FTP 上传到 <域名>/htdocs/。
 *
 * 上传前根据本地 APK output-metadata.json（或 Gitee apks.json）刷新 meta.json。
 * 凭据：IFREE_FTP_USER / IFREE_FTP_PASS 或 .local/ifree-todo.json
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const codeRoot = join(root, "..");
const localDir = join(root, "infinityfree_feudal3d_release");
const confPath = join(root, ".local", "ifree-feudal3d-release.json");

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const toRoot = args.includes("--root");
let domain = (args.find((a) => !a.startsWith("--")) || "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");

if (!domain && existsSync(confPath)) {
  try {
    domain = JSON.parse(readFileSync(confPath, "utf8")).domain || "";
  } catch {
    /* ignore */
  }
}
if (!domain) {
  domain = "feudal3d.infy.click";
}

const remoteSubdir = toRoot ? "" : "feudal3d-release";

const APK_META = join(
  codeRoot,
  "feudal3d",
  "android",
  "app",
  "build",
  "outputs",
  "apk",
  "release",
  "output-metadata.json",
);
const APK_FILE = join(
  codeRoot,
  "feudal3d",
  "android",
  "app",
  "build",
  "outputs",
  "apk",
  "release",
  "app-release.apk",
);
const ICON_SRC = join(codeRoot, "feudal3d", "public", "icons", "icon-192.png");
const META_PATH = join(localDir, "meta.json");
const APKS_JSON = `https://gitee.com/feudal_1/code/releases/download/apks/apks.json`;

function loadJson(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function loadLocalConf() {
  for (const p of [join(root, ".local", "ifree-todo.json"), confPath]) {
    if (!existsSync(p)) continue;
    try {
      const data = JSON.parse(readFileSync(p, "utf8"));
      if (data && typeof data === "object" && !Array.isArray(data)) return data;
    } catch {
      /* next */
    }
  }
  return {};
}

function formatSize(bytes) {
  if (!bytes || bytes <= 0) return "—";
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

async function fetchFeudal3dRemote() {
  try {
    const res = await fetch(APKS_JSON, { signal: AbortSignal.timeout(12000), redirect: "follow" });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.feudal3d ?? null;
  } catch {
    return null;
  }
}

function readLocalApkInfo() {
  const meta = loadJson(APK_META);
  const el = meta?.elements?.[0];
  let sizeBytes = 0;
  if (existsSync(APK_FILE)) {
    sizeBytes = statSync(APK_FILE).size;
  }
  if (!el && !sizeBytes) return null;
  return {
    versionName: String(el?.versionName || ""),
    versionCode: Number(el?.versionCode) || 0,
    sizeBytes,
    sizeLabel: formatSize(sizeBytes),
    apkUrl: "https://gitee.com/feudal_1/code/releases/download/apks/feudal3d.apk",
  };
}

async function refreshMeta(publicUrl) {
  const base = loadJson(META_PATH) || {};
  const local = readLocalApkInfo();
  const remote = await fetchFeudal3dRemote();
  const pick =
    local && local.versionCode
      ? local
      : remote && remote.versionCode
        ? {
            versionName: remote.versionName || "",
            versionCode: remote.versionCode || 0,
            sizeBytes: remote.sizeBytes || 0,
            sizeLabel: formatSize(remote.sizeBytes),
            apkUrl: remote.url || base.apkUrl,
          }
        : local || null;

  const next = {
    app: "feudal3d",
    name: "Feudal3D",
    tagline: base.tagline || "自研三维建模 · 零件草图 · 拉伸 · 钣金 · 装配",
    versionName: pick?.versionName || base.versionName || "",
    versionCode: pick?.versionCode ?? base.versionCode ?? 0,
    sizeBytes: pick?.sizeBytes ?? base.sizeBytes ?? 0,
    sizeLabel: pick?.sizeLabel || base.sizeLabel || formatSize(pick?.sizeBytes ?? base.sizeBytes),
    apkUrl: pick?.apkUrl || base.apkUrl || "https://gitee.com/feudal_1/code/releases/download/apks/feudal3d.apk",
    giteeReleaseUrl: base.giteeReleaseUrl || "https://gitee.com/feudal_1/code/releases/latest",
    webUrl: base.webUrl || "https://feudal.ifree.page/app/",
    siteUrl: publicUrl,
    updatedAt: new Date().toISOString(),
  };
  if (!dryRun) {
    writeFileSync(META_PATH, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  }
  console.log(`meta.json → ${next.versionName ? `v${next.versionName}` : "(无版本名)"} / ${next.sizeLabel}`);
  return next;
}

function ensureIcon() {
  if (!existsSync(ICON_SRC)) {
    console.warn(`跳过图标：找不到 ${ICON_SRC}`);
    return;
  }
  const dest = join(localDir, "icon-192.png");
  if (!dryRun) copyFileSync(ICON_SRC, dest);
  console.log("icon-192.png ← feudal3d/public/icons");
}

const localConf = loadLocalConf();
const host = (process.env.IFREE_FTP_HOST || localConf.ftpHost || "ftpupload.net").trim();
const user = (process.env.IFREE_FTP_USER || localConf.ftpUser || "").trim();
const pass = (process.env.IFREE_FTP_PASS || localConf.ftpPass || "").trim();

const publicPath = toRoot ? "/" : `/${remoteSubdir}/`;
const publicUrl = `https://${domain}${publicPath}`;

await refreshMeta(publicUrl);
ensureIcon();

if (!user || !pass) {
  console.error("需要 IFREE_FTP_USER / IFREE_FTP_PASS，或 .local/ifree-todo.json 里的 ftpUser/ftpPass");
  process.exit(1);
}

function resolveFtpIp(hostname) {
  try {
    const out = execFileSync(
      "curl",
      ["-sS", "--connect-timeout", "8", `https://dns.google/resolve?name=${encodeURIComponent(hostname)}&type=A`],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    const data = JSON.parse(out);
    const ans = (data.Answer || []).find((a) => a && a.type === 1 && a.data && !String(a.data).startsWith("198.18."));
    return ans ? String(ans.data).trim() : "";
  } catch {
    return "";
  }
}

const ftpIp = resolveFtpIp(host) || "185.27.134.11";

function curlArgs(extra) {
  const args = ["-sS", "--ftp-pasv", "--connect-timeout", "30", "--max-time", "180", "-u", `${user}:${pass}`];
  if (ftpIp) args.push("--resolve", `${host}:21:${ftpIp}`);
  return [...args, ...extra];
}

function ftpRemote(pathAfterHtdocs) {
  return `ftp://${host}/${domain}/htdocs${pathAfterHtdocs ? `/${pathAfterHtdocs}` : ""}`;
}

function uploadFile(local, remoteName) {
  const remote = `${ftpRemote(remoteSubdir)}/${remoteName}`;
  if (dryRun) {
    console.log(`[dry-run] upload ${domain}/${remoteSubdir || "(root)"}/${remoteName}`);
    return;
  }
  execFileSync("curl", curlArgs(["--ftp-create-dirs", "-T", local, remote]), { stdio: "inherit" });
  const label = remoteSubdir ? `${domain}/${remoteSubdir}` : domain;
  console.log(`uploaded ${label}/${remoteName}`);
}

const files = readdirSync(localDir).filter((f) => statSync(join(localDir, f)).isFile());
for (const f of files) {
  uploadFile(join(localDir, f), f);
}

if (!dryRun) {
  mkdirSync(dirname(confPath), { recursive: true });
  writeFileSync(
    confPath,
    `${JSON.stringify({ domain, root: toRoot, remoteSubdir: remoteSubdir || null, url: publicUrl }, null, 2)}\n`,
    "utf8",
  );
}

console.log(`→ ${publicUrl}`);