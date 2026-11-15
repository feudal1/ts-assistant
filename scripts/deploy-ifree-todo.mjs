#!/usr/bin/env node
/**
 * 部署 feudal.ifree.page/todo/ 待办页（infinityfree_pwa/todo/，手写非生成）。
 * Env: IFREE_FTP_USER, IFREE_FTP_PASS（可选 IFREE_FTP_HOST，默认 ftpupload.net）
 * 访问 key 存 .local/ifree-todo.json（{url,key}，gitignore）；没有就先随机生成写入，
 * 再产出 infinityfree_pwa/todo/key.php（gitignore）一并上传。
 * 不上传 todo-data.json——数据只活在服务器上。
 */
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync, mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "infinityfree_pwa", "todo");
const confPath = join(root, ".local", "ifree-todo.json");
const host = process.env.IFREE_FTP_HOST || "ftpupload.net";
const user = process.env.IFREE_FTP_USER;
const pass = process.env.IFREE_FTP_PASS;
if (!user || !pass) {
  console.error("需要环境变量 IFREE_FTP_USER / IFREE_FTP_PASS");
  process.exit(1);
}

let conf = {};
if (existsSync(confPath)) {
  try { conf = JSON.parse(readFileSync(confPath, "utf8")); } catch { conf = {}; }
}
const isNewKey = typeof conf.key !== "string" || conf.key.length < 16;
if (isNewKey) conf.key = randomBytes(18).toString("base64url");
// FTP 凭据也落进本地配置：chat-proxy 每日轮询走 FTP 读（本机到 web 前端路由常断）
conf.url = "https://feudal.ifree.page/todo/";
conf.ftpUser = user;
conf.ftpPass = pass;
conf.ftpHost = host;
mkdirSync(dirname(confPath), { recursive: true });
writeFileSync(confPath, JSON.stringify(conf, null, 2) + "\n");
if (isNewKey) console.log(`生成新访问 key → ${confPath}`);

// key.php 由部署脚本产出，内容是 `<?php $TODO_KEY='...';`（gitignore，不进仓库）
writeFileSync(
  join(dir, "key.php"),
  `<?php\n$TODO_KEY = '${conf.key}';\n`,
);

for (const f of readdirSync(dir)) {
  if (f === "todo-data.json") continue; // 服务器数据，不上传不覆盖
  const local = join(dir, f);
  if (!statSync(local).isFile()) continue;
  execFileSync(
    "curl",
    ["-sS", "--connect-timeout", "30", "--ftp-create-dirs", "-u", `${user}:${pass}`, "-T", local, `ftp://${host}/feudal.ifree.page/htdocs/todo/${f}`],
    { stdio: "inherit" },
  );
  console.log(`uploaded todo/${f}`);
}
console.log(`→ ${conf.url}?k=${conf.key}`);
