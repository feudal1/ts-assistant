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

let httpMesh = url.startsWith("http://") ? url : "";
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
const bodyObj = {
  url: primary,
  backend: "tailscale",
  updatedAt: String(Math.floor(Date.now() / 1000)),
  note: "feudal.ifree.page",
  tailscaleUrl: primary,
  meshOk,
  checkedAt,
};
if (httpsUrl) bodyObj.httpsUrl = httpsUrl;
if (httpMesh) bodyObj.httpUrl = httpMesh;
if (httpMesh8080) {
  bodyObj.httpUrl80 = httpMesh;
  bodyObj.httpUrl8080 = httpMesh8080;
}

const body = JSON.stringify(bodyObj);
const tmp = "/tmp/feudal-latest.json";
const staged = "/workspace/feudal-watchdog/ifree-upload/latest.json";
writeFileSync(tmp, body);
try {
  writeFileSync(staged, body);
} catch {
  /* optional */
}
function resolveFtpIp(hostname) {
  try {
    const out = execFileSync(
      "curl",
      ["-sS", "--connect-timeout", "8", `https://dns.google/resolve?name=${encodeURIComponent(hostname)}&type=A`],
      { encoding: "utf8" },
    );
    const data = JSON.parse(out);
    const ans = (data.Answer || []).find((a) => a && a.type === 1 && a.data && !String(a.data).startsWith("198.18."));
    return ans ? String(ans.data).trim() : "";
  } catch {
    return "";
  }
}
const ftpIp = resolveFtpIp(host) || "185.27.134.11";
const curlArgs = ["-sS", "--connect-timeout", "30", "-u", `${user}:${pass}`, "-T", tmp];
if (ftpIp) {
  curlArgs.push("--resolve", `${host}:21:${ftpIp}`);
}
curlArgs.push(`ftp://${host}/feudal.ifree.page/htdocs/latest.json`);
execFileSync("curl", curlArgs, { stdio: "inherit" });
console.log("已同步 latest.json ->", httpMesh || url, httpsUrl ? `httpsUrl=${httpsUrl}` : "(no httpsUrl)", "meshOk=", meshOk);
