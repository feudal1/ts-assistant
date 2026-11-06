#!/usr/bin/env node
/**
 * Sync tunnel URL to GitHub Gist latest.json (feudal.ifree.page fallback).
 * Usage:
 *   node scripts/sync-feudal-gist.mjs [url] [--https-url=https://host.ts.net] [--tailscale-url=http://100.x:8080] [--mesh-ok=true|false] [--force]
 * Env: GITHUB_GIST_TOKEN (or bom-tunnel.config.json githubToken)
 *      GIST_ID (default 23062ac03eb13fccda5fdf845ec27258)
 *      MESH_HTTPS_URL (optional https MagicDNS entry)
 * Reads .tunnel-url when url omitted; .tunnel-https-url for httpsUrl.
 * Always records writer public IP in latest.json + append-only log.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_GIST = "23062ac03eb13fccda5fdf845ec27258";
const stateFile = join(root, ".tunnel-gist-synced");
const changeLog = "/workspace/feudal-watchdog/gist-url-changes.log";

function loadConfig() {
  const p = join(root, "bom-tunnel.config.json");
  if (!existsSync(p)) return {};
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return {};
  }
}

function resolveToken(cfg) {
  return (
    process.env.GITHUB_GIST_TOKEN ||
    process.env.GH_TOKEN ||
    (typeof cfg.githubToken === "string" ? cfg.githubToken : "") ||
    ""
  ).trim();
}

function argValue(name) {
  const prefix = `${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : "";
}

function resolveUrl() {
  const arg = process.argv[2]?.trim();
  if (arg && /^https?:\/\//.test(arg)) return arg.replace(/\/$/, "");
  const f = join(root, ".tunnel-url");
  if (!existsSync(f)) return "";
  const first = readFileSync(f, "utf8").trim().split(/\s+/)[0];
  return /^https?:\/\//.test(first) ? first.replace(/\/$/, "") : "";
}

function resolveHttpsUrl() {
  const fromFlag = argValue("--https-url");
  if (fromFlag && /^https:\/\//.test(fromFlag)) return fromFlag.replace(/\/$/, "");
  const env = (process.env.MESH_HTTPS_URL || "").trim();
  if (env && /^https:\/\//.test(env)) return env.replace(/\/$/, "");
  const f = join(root, ".tunnel-https-url");
  if (!existsSync(f)) return "";
  const first = readFileSync(f, "utf8").trim().split(/\s+/)[0];
  return /^https:\/\//.test(first) ? first.replace(/\/$/, "") : "";
}

function resolveTailscaleUrl() {
  const fromFlag = argValue("--tailscale-url");
  if (fromFlag && /^https?:\/\//.test(fromFlag)) return fromFlag.replace(/\/$/, "");
  return "";
}

function lastSynced() {
  if (!existsSync(stateFile)) return "";
  return readFileSync(stateFile, "utf8").trim();
}

async function resolvePublicIp() {
  const endpoints = ["https://api.ipify.org", "https://api64.ipify.org"];
  for (const ep of endpoints) {
    try {
      const res = await fetch(ep, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) continue;
      const text = (await res.text()).trim();
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(text) || text.includes(":")) return text;
    } catch {
      /* try next */
    }
  }
  return "unknown";
}

function appendChangeLog(ip, url, gistId) {
  try {
    mkdirSync(dirname(changeLog), { recursive: true });
    appendFileSync(
      changeLog,
      `${new Date().toISOString()} ip=${ip} url=${url} gist=${gistId}\n`,
      "utf8",
    );
  } catch (err) {
    console.error("[sync-feudal-gist] log append failed:", err?.message || err);
  }
}

async function main() {
  const cfg = loadConfig();
  const token = resolveToken(cfg);
  const gistId = (process.env.GIST_ID || cfg.gistId || DEFAULT_GIST).trim();
  const url = resolveUrl();
  const httpsUrl = resolveHttpsUrl();
  const tailscaleUrl = resolveTailscaleUrl() || url;
  const force = process.argv.includes("--force");
  if (!token) {
    console.error("[sync-feudal-gist] 缺少 GITHUB_GIST_TOKEN / bom-tunnel.config.json.githubToken");
    process.exit(1);
  }
  if (!url) {
    console.error("[sync-feudal-gist] 无 URL：传参或先写 .tunnel-url");
    process.exit(1);
  }
  const syncKey = `${url}|${httpsUrl || ""}`;
  if (!force && lastSynced() === syncKey) {
    console.log("[sync-feudal-gist] Gist 已是当前地址，跳过");
    return;
  }
  const updatedAt = Math.floor(Date.now() / 1000);
  const meshOkFlag = argValue("--mesh-ok");
  const meshOk =
    meshOkFlag === "0" || meshOkFlag.toLowerCase() === "false"
      ? false
      : meshOkFlag === "1" || meshOkFlag.toLowerCase() === "true"
        ? true
        : process.env.MESH_OK === "0"
          ? false
          : true;
  const checkedAt = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" }).replace(" ", "T") + "+08:00";
  const updatedByIp = await resolvePublicIp();
  let backendOut = (typeof cfg.tunnelBackend === "string" && cfg.tunnelBackend.trim()) || "tailscale";
  try {
    if (/\.shares\.zrok\.io$/i.test(new URL(url).hostname)) backendOut = "zrok";
    else if (
      /\.ts\.net$/i.test(new URL(httpsUrl || url).hostname) ||
      /^100\./.test(new URL(url).hostname)
    ) {
      backendOut = "tailscale";
    }
  } catch {
    /* keep cfg backend */
  }
  // When Serve HTTPS is up, put it in url/tailscaleUrl so feudal.ifree.page
  // (even the older PHP that ignores httpsUrl) opens HTTPS as the primary button.
  // Keep the CGNAT HTTP mesh in httpUrl for backup / new PHP.
  let httpMesh =
    /^http:\/\//.test(tailscaleUrl) ? tailscaleUrl.replace(/\/$/, "") :
    (/^http:\/\//.test(url) ? url.replace(/\/$/, "") : "");
  // Safari often opens bare http://100.x/ (port 80). Prefer that as httpUrl; keep :8080 explicit.
  let httpMesh8080 = "";
  try {
    if (httpMesh) {
      const u = new URL(httpMesh);
      if (/^100\./.test(u.hostname) && (!u.port || u.port === "8080" || u.port === "80")) {
        httpMesh8080 = `http://${u.hostname}:8080`;
        httpMesh = `http://${u.hostname}`;
      }
    }
  } catch { /* keep */ }
  const primary = httpsUrl || url;
  const blob = {
    url: primary,
    backend: backendOut,
    updatedAt: String(updatedAt),
    updatedByIp,
    note: "feudal.ifree.page",
    tailscaleUrl: primary,
    meshOk,
    checkedAt,
  };
  if (httpsUrl) blob.httpsUrl = httpsUrl;
  if (httpMesh) blob.httpUrl = httpMesh;
  if (httpMesh8080) {
    blob.httpUrl80 = httpMesh;
    blob.httpUrl8080 = httpMesh8080;
  }
  const latest = JSON.stringify(blob);
  const payload = {
    files: {
      "latest.json": { content: latest },
      // Keep default gist blob in sync so the gist page isn't stuck on empty url
      "gistfile1.txt": { content: latest },
    },
  };
  const res = await fetch(`https://api.github.com/gists/${gistId}`, {
    method: "PATCH",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text();
    console.error(`[sync-feudal-gist] PATCH ${res.status}: ${text.slice(0, 300)}`);
    process.exit(1);
  }
  writeFileSync(stateFile, `${syncKey}\n`, "utf8");
  appendChangeLog(updatedByIp, `${url}${httpsUrl ? ` https=${httpsUrl}` : ""}`, gistId);
  console.log(
    "[sync-feudal-gist] OK ->",
    url,
    httpsUrl ? `httpsUrl=${httpsUrl}` : "(no httpsUrl)",
    "meshOk=",
    meshOk,
    "checkedAt=",
    checkedAt,
    "ip=",
    updatedByIp,
  );
}

main().catch((err) => {
  console.error("[sync-feudal-gist]", err?.message || err);
  process.exit(1);
});
