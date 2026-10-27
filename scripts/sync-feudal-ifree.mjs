#!/usr/bin/env node
/**
 * Upload current tunnel URL to InfinityFree htdocs/latest.json for feudal.ifree.page.
 * Env: IFREE_FTP_USER, IFREE_FTP_PASS (optional IFREE_FTP_HOST default ftpupload.net)
 *      MESH_HTTPS_URL (optional https MagicDNS)
 * Reads .tunnel-url / .tunnel-https-url or argv[2] URL and optional --https-url=.
 */
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const host = process.env.IFREE_FTP_HOST || "ftpupload.net";
const user = process.env.IFREE_FTP_USER;
const pass = process.env.IFREE_FTP_PASS;
if (!user || !pass) {
  console.error("需要环境变量 IFREE_FTP_USER / IFREE_FTP_PASS");
  process.exit(1);
}

function argValue(name) {
  const prefix = `${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : "";
}

function readUrlFile(name) {
  const f = join(root, name);
  if (!existsSync(f)) return "";
  const first = readFileSync(f, "utf8").trim().split(/\s+/)[0];
  return /^https?:\/\//.test(first) ? first.replace(/\/$/, "") : "";
}

let url = process.argv[2]?.trim();
if (url && url.startsWith("--")) url = "";
if (!url) url = readUrlFile(".tunnel-url");
if (!/^https?:\/\//.test(url || "")) {
  console.error("无 URL：传参或先写 .tunnel-url");
  process.exit(1);
}
url = url.replace(/\/$/, "");

let httpsUrl = argValue("--https-url") || (process.env.MESH_HTTPS_URL || "").trim() || readUrlFile(".tunnel-https-url");
if (httpsUrl && !/^https:\/\//.test(httpsUrl)) httpsUrl = "";
httpsUrl = httpsUrl ? httpsUrl.replace(/\/$/, "") : "";

const httpMesh = url.startsWith("http://") ? url : "";
const primary = httpsUrl || url;
const bodyObj = {
  url: primary,
  backend: "tailscale",
  updatedAt: String(Math.floor(Date.now() / 1000)),
  note: "feudal.ifree.page",
  tailscaleUrl: primary,
};
if (httpsUrl) bodyObj.httpsUrl = httpsUrl;
if (httpMesh) bodyObj.httpUrl = httpMesh;

const body = JSON.stringify(bodyObj);
const tmp = "/tmp/feudal-latest.json";
const staged = "/workspace/feudal-watchdog/ifree-upload/latest.json";
writeFileSync(tmp, body);
try {
  writeFileSync(staged, body);
} catch {
  /* optional */
}
execFileSync(
  "curl",
  ["-sS", "--connect-timeout", "30", "-u", `${user}:${pass}`, "-T", tmp, `ftp://${host}/feudal.ifree.page/htdocs/latest.json`],
  { stdio: "inherit" },
);
console.log("已同步 latest.json ->", httpUrl || url, httpsUrl ? `httpsUrl=${httpsUrl}` : "(no httpsUrl)");
