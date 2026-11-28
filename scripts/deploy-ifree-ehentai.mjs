#!/usr/bin/env node
/**
 * Upload only the direct-connect E-Hentai page to feudal.ifree.page/ehentai/.
 * Does not touch /eh/, /app/, /kagura/, /kaoyan/, latest.json, or _pwa/.
 * Env: IFREE_FTP_USER, IFREE_FTP_PASS (optional IFREE_FTP_HOST, default ftpupload.net)
 *
 * Optional: --cookies  reads IFREE_EH_COOKIES_JSON or /workspace/eh-proxy/eh-cookies.json,
 * writes a guarded PHP include under /tmp, and uploads it to
 * ftp://…/feudal.ifree.page/ex-eh-cookies.php (outside htdocs).
 * Never writes cookie values into this repo.
 */
import { readdirSync, statSync, writeFileSync, unlinkSync, mkdtempSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const localDir = join(root, "infinityfree_ehentai");
const host = process.env.IFREE_FTP_HOST || "ftpupload.net";
const user = process.env.IFREE_FTP_USER;
const pass = process.env.IFREE_FTP_PASS || process.env.INFINITYFREE_FTP_PASSWORD;
if (!user || !pass) {
  console.error("需要环境变量 IFREE_FTP_USER / IFREE_FTP_PASS");
  process.exit(1);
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

function ftpUpload(localPath, remotePath) {
  const curlArgs = [
    "-sS",
    "--ftp-pasv",
    "--connect-timeout", "30",
    "--max-time", "180",
    "--ftp-create-dirs",
    "-u",
    `${user}:${pass}`,
    "-T",
    localPath,
  ];
  if (ftpIp) curlArgs.push("--resolve", `${host}:21:${ftpIp}`);
  curlArgs.push(`ftp://${host}/${remotePath}`);
  execFileSync("curl", curlArgs, { stdio: "inherit" });
}

const files = readdirSync(localDir).filter((f) => statSync(join(localDir, f)).isFile());
for (const f of files) {
  ftpUpload(join(localDir, f), `feudal.ifree.page/htdocs/ehentai/${f}`);
  console.log(`uploaded ehentai/${f}`);
}

function phpSingle(s) {
  return String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function uploadExCookieInclude() {
  const cookieSrc = process.env.IFREE_EH_COOKIES_JSON || "/workspace/eh-proxy/eh-cookies.json";
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(cookieSrc, { encoding: "utf8" }));
  } catch {
    console.error("cookie include: source file missing or unreadable");
    process.exit(1);
  }
  const src = parsed && typeof parsed.cookies === "object" && parsed.cookies ? parsed.cookies : {};
  const allow = ["igneous", "ipb_member_id", "ipb_pass_hash", "sk"];
  const picked = {};
  for (const name of allow) {
    const v = src[name];
    if (typeof v === "string" && v.trim()) picked[name] = v.trim();
  }
  if (!picked.ipb_member_id || !picked.ipb_pass_hash || !picked.igneous) {
    console.error("cookie include: required cookie names missing");
    process.exit(1);
  }
  const lines = [
    "<?php",
    "if (!defined(\"EH_DIRECT_API\") || EH_DIRECT_API !== true) {",
    "  http_response_code(404);",
    "  exit;",
    "}",
    "return array(",
  ];
  for (const name of allow) {
    if (!picked[name]) continue;
    lines.push(`  '${name}' => '${phpSingle(picked[name])}',`);
  }
  lines.push(");", "");
  const tmpDir = mkdtempSync(join(tmpdir(), "ex-eh-cookies-"));
  const tmpFile = join(tmpDir, "ex-eh-cookies.php");
  try {
    writeFileSync(tmpFile, lines.join("\n"), { mode: 0o600 });
    const remotes = process.env.IFREE_EH_COOKIES_REMOTE
      ? [process.env.IFREE_EH_COOKIES_REMOTE]
      : [
          "feudal.ifree.page/ex-eh-cookies.php",
          "feudal.ifree.page/htdocs/ehentai/ex-eh-cookies.php",
        ];
    for (const remote of remotes) {
      ftpUpload(tmpFile, remote);
      console.log(`uploaded cookie include -> ${remote}`);
    }
  } finally {
    try { unlinkSync(tmpFile); } catch { /* ignore */ }
    try { unlinkSync(tmpDir); } catch {
      try {
        execFileSync("rmdir", [tmpDir], { stdio: "ignore" });
      } catch { /* ignore */ }
    }
  }
}

if (process.argv.includes("--cookies")) {
  uploadExCookieInclude();
}

console.log("→ https://feudal.ifree.page/ehentai/");
