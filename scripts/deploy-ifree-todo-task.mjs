#!/usr/bin/env node
/**
 * Upload only the direct-connect 待做任务 page to feudal.ifree.page/todo-task/.
 * Does not touch /todo/, /ehentai/, /cosplay/, /nhentai/, /asmhentai/,
 * /safebooru/, /mangaraw/, the site-root hub, or other sites
 * (never the account default /htdocs/ such as rjbbom.ifree.page).
 * Env: IFREE_FTP_USER, IFREE_FTP_PASS (or INFINITYFREE_FTP_PASSWORD).
 * Optional IFREE_FTP_HOST, default ftpupload.net. DNS fallback 185.27.134.11.
 */
import { readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const localDir = join(root, "infinityfree_todo_task");
const remoteDir = "feudal.ifree.page/htdocs/todo-task";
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
const files = readdirSync(localDir).filter((f) => statSync(join(localDir, f)).isFile());
for (const f of files) {
  const local = join(localDir, f);
  const curlArgs = [
    "-sS",
    "--ftp-pasv",
    "--connect-timeout", "30",
    "--max-time", "180",
    "--ftp-create-dirs",
    "-u",
    `${user}:${pass}`,
    "-T",
    local,
  ];
  if (ftpIp) curlArgs.push("--resolve", `${host}:21:${ftpIp}`);
  curlArgs.push(`ftp://${host}/${remoteDir}/${f}`);
  execFileSync("curl", curlArgs, { stdio: "inherit" });
  console.log(`uploaded todo-task/${f}`);
}
console.log("→ https://feudal.ifree.page/todo-task/");
