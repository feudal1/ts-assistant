#!/usr/bin/env node
/**
 * 部署 feudal.ifree.page/pc-wake/wake.php（InfiniteFree 定时访问 → 远程开机）。
 * Env: IFREE_FTP_USER, IFREE_FTP_PASS（可选 IFREE_FTP_HOST，默认 ftpupload.net）
 * 访问 key 存 .local/ifree-pc-wake.json（gitignore）；生成 infinityfree_pwa/pc-wake/key.php 一并上传。
 * 操作记录依赖同站的 infinityfree_pc_monitor（先 npm run deploy:ifree-pc-monitor）。
 */
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync, mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "infinityfree_pwa", "pc-wake");
const confPath = join(root, ".local", "ifree-pc-wake.json");
const host = process.env.IFREE_FTP_HOST || "ftpupload.net";
let user = process.env.IFREE_FTP_USER;
let pass = process.env.IFREE_FTP_PASS;

const todoConf = join(root, ".local", "ifree-todo.json");
if ((!user || !pass) && existsSync(todoConf)) {
  try {
    const t = JSON.parse(readFileSync(todoConf, "utf8"));
    user = user || t.ftpUser;
    pass = pass || t.ftpPass;
  } catch {
    /* ignore */
  }
}

if (!user || !pass) {
  console.error("需要环境变量 IFREE_FTP_USER / IFREE_FTP_PASS，或 .local/ifree-todo.json 中的 ftp 凭据");
  process.exit(1);
}

let conf = {};
if (existsSync(confPath)) {
  try {
    conf = JSON.parse(readFileSync(confPath, "utf8"));
  } catch {
    conf = {};
  }
}
const isNewKey = typeof conf.key !== "string" || conf.key.length < 16;
if (isNewKey) conf.key = randomBytes(18).toString("base64url");
conf.url = "https://feudal.ifree.page/pc-wake/wake.php";
conf.ftpUser = user;
conf.ftpPass = pass;
conf.ftpHost = host;
mkdirSync(dirname(confPath), { recursive: true });
writeFileSync(confPath, `${JSON.stringify(conf, null, 2)}\n`);
if (isNewKey) console.log(`生成新访问 key → ${confPath}`);

writeFileSync(join(dir, "key.php"), `<?php\n$PC_WAKE_KEY = '${conf.key}';\n`);

for (const f of readdirSync(dir)) {
  const local = join(dir, f);
  if (!statSync(local).isFile()) continue;
  execFileSync(
    "curl",
    [
      "-sS",
      "--connect-timeout",
      "30",
      "--ftp-create-dirs",
      "-u",
      `${user}:${pass}`,
      "-T",
      local,
      `ftp://${host}/feudal.ifree.page/htdocs/pc-wake/${f}`,
    ],
    { stdio: "inherit" },
  );
  console.log(`uploaded pc-wake/${f}`);
}

const cronUrl = `${conf.url}?k=${encodeURIComponent(conf.key)}`;
console.log("");
console.log("Cron 访问 URL（InfiniteFree 控制面板 → Cron Jobs → 添加）：");
console.log(cronUrl);
console.log("");
console.log("北京时间每天 7:00 开机：面板若用 UTC，填 23:00（前一日 UTC = 当日 7:00 北京时间）。");
console.log("手动测：浏览器或 curl 打开上面 URL，应返回 {\"ok\":true,...}");
console.log("每次定时/手动唤醒会写入 ../pc-monitor/ 操作记录（电脑监控页可见）。");