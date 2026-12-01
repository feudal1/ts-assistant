#!/usr/bin/env node
/**
 * 部署 feudal.ifree.page 静态菜单主页：
 * - infinityfree_feudal_index.php → htdocs/index.php
 * - 主页引用但远端缺失的 public/page-icons/* → htdocs/page-icons/*
 *
 * 凭据优先取 IFREE_FTP_USER / IFREE_FTP_PASS（可选 IFREE_FTP_HOST），
 * 未设置时读本机 .local/ifree-todo.json 的 ftpUser/ftpPass/ftpHost。
 * 用法：node scripts/deploy-ifree-index.mjs [--all-icons] [--no-icons] [--dry-run]
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const indexFile = join(root, "infinityfree_feudal_index.php");
const iconsDir = join(root, "public", "page-icons");
const dryRun = process.argv.includes("--dry-run");
const allIcons = process.argv.includes("--all-icons");
const noIcons = process.argv.includes("--no-icons");

function loadJson(path) {
  if (!existsSync(path)) return {};
  try {
    const data = JSON.parse(readFileSync(path, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

const localConf = loadJson(join(root, ".local", "ifree-todo.json"));
const host = (process.env.IFREE_FTP_HOST || localConf.ftpHost || "ftpupload.net").trim();
const user = (process.env.IFREE_FTP_USER || localConf.ftpUser || "").trim();
const pass = (process.env.IFREE_FTP_PASS || localConf.ftpPass || "").trim();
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

const ftpIp = resolveFtpIp(host);
function curlArgs(extra) {
  const args = [
    "-sS",
    "--ftp-pasv",
    "--connect-timeout",
    "30",
    "--max-time",
    "180",
    "-u",
    `${user}:${pass}`,
  ];
  if (ftpIp) args.push("--resolve", `${host}:21:${ftpIp}`);
  return [...args, ...extra];
}

function uploadFile(local, remotePath) {
  const remote = `ftp://${host}/feudal.ifree.page/htdocs/${remotePath}`;
  if (dryRun) {
    console.log(`[dry-run] upload ${remotePath}`);
    return;
  }
  execFileSync("curl", curlArgs(["--ftp-create-dirs", "-T", local, remote]), { stdio: "inherit" });
  console.log(`uploaded ${remotePath}`);
}

function listRemoteIcons() {
  const out = execFileSync(
    "curl",
    curlArgs([`ftp://${host}/feudal.ifree.page/htdocs/page-icons/`]),
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  return new Set(
    out
      .split(/\r?\n/)
      .map((line) => line.trim().split(/\s+/).pop() || "")
      .filter((name) => name && name !== "." && name !== ".."),
  );
}

const indexText = readFileSync(indexFile, "utf8");
const referencedIcons = [
  ...new Set([...indexText.matchAll(/\/page-icons\/([A-Za-z0-9._-]+)/g)].map((m) => m[1])),
];
const localIconSet = new Set(readdirSync(iconsDir).filter((f) => statSync(join(iconsDir, f)).isFile()));
const missingLocal = referencedIcons.filter((f) => !localIconSet.has(f));
if (missingLocal.length) {
  console.error(`主页引用了本地不存在的图标：${missingLocal.join(", ")}`);
  process.exit(1);
}

if (!noIcons) {
  let targets = referencedIcons;
  if (!allIcons) {
    const remoteIcons = listRemoteIcons();
    targets = referencedIcons.filter((f) => !remoteIcons.has(f));
  }
  for (const icon of targets) {
    uploadFile(join(iconsDir, icon), `page-icons/${icon}`);
  }
  if (!targets.length) console.log("page-icons 无缺失");
}

uploadFile(indexFile, "index.php");

if (!dryRun) {
  const remoteIndex = execFileSync(
    "curl",
    curlArgs([`ftp://${host}/feudal.ifree.page/htdocs/index.php`]),
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  if (!Buffer.from(remoteIndex).equals(readFileSync(indexFile))) {
    console.error("远端 index.php 回读校验不一致");
    process.exit(1);
  }
  console.log("远端 index.php 校验一致 → https://feudal.ifree.page/");
}
