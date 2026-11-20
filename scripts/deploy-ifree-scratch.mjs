#!/usr/bin/env node
/**
 * 部署每日两题草稿纸页（infinityfree_pwa/scratch/，手写纯静态 index.html）。
 * B站互动视频配套：简介放 https://<域名>/?v=<日期>&q=<题号>，一视频一题一张纸，
 * 笔迹只存访客 localStorage，服务器不写数据、不需要访问 key。
 *
 * 用法：node scripts/deploy-ifree-scratch.mjs <域名> [--root]
 *   域名 = ifree 面板里的网站域名（如 feudalscratch.infy.click）。
 *   默认传 <域名>/htdocs/scratch/（借用别人站时不盖根 index）；
 *   专用域名带 --root 传 <域名>/htdocs/ 根目录。
 * Env: IFREE_FTP_USER / IFREE_FTP_PASS（缺省回落 .local/ifree-todo.json 凭据，
 *      IFREE_FTP_HOST 默认 ftpupload.net）。ifree FTP 对所有域名同一套凭据。
 */
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "infinityfree_pwa", "scratch");
const confPath = join(root, ".local", "ifree-scratch.json");

let host = process.env.IFREE_FTP_HOST || "ftpupload.net";
let user = process.env.IFREE_FTP_USER;
let pass = process.env.IFREE_FTP_PASS;
if (!user || !pass) {
  for (const p of [confPath, join(root, ".local", "ifree-todo.json")]) {
    if (!existsSync(p)) continue;
    try {
      const c = JSON.parse(readFileSync(p, "utf8"));
      user ||= c.ftpUser;
      pass ||= c.ftpPass;
      host = process.env.IFREE_FTP_HOST || c.ftpHost || host;
    } catch { /* 坏了就当没有 */ }
    if (user && pass) break;
  }
}
if (!user || !pass) {
  console.error("需要 FTP 凭据：设 IFREE_FTP_USER / IFREE_FTP_PASS，或先部署过 todo 页");
  process.exit(1);
}

const args = process.argv.slice(2);
const toRoot = args.includes("--root");
let domain = (args.find((a) => !a.startsWith("--")) || "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
if (!domain && existsSync(confPath)) {
  try { domain = JSON.parse(readFileSync(confPath, "utf8")).domain || ""; } catch { /* 忽略 */ }
}
if (!domain) {
  console.error("用法：node scripts/deploy-ifree-scratch.mjs <域名>（如 caogao.xxx.rf.gd）");
  process.exit(1);
}

const base = `ftp://${host}/${domain}/htdocs` + (toRoot ? "" : "/scratch");
for (const f of readdirSync(dir)) {
  const local = join(dir, f);
  if (!statSync(local).isFile()) continue;
  execFileSync(
    "curl",
    ["-sS", "--connect-timeout", "30", "--ftp-create-dirs", "-u", `${user}:${pass}`,
     "-T", local, `${base}/${f}`],
    { stdio: "inherit" },
  );
  console.log(`uploaded ${domain}${toRoot ? "" : "/scratch"}/${f}`);
}
mkdirSync(dirname(confPath), { recursive: true });
const path = toRoot ? "/" : "/scratch/";
writeFileSync(confPath, JSON.stringify({ domain, url: `https://${domain}${path}` }, null, 2) + "\n");
console.log(`→ https://${domain}${path}?v=<日期>&q=<题号>`);
