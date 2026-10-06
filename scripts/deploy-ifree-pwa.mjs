#!/usr/bin/env node
/**
 * 部署 feudal.ifree.page 上的 PWA 外壳（infinityfree_pwa/_pwa + pages.json 里的各页面目录）。
 * Env: IFREE_FTP_USER, IFREE_FTP_PASS（可选 IFREE_FTP_HOST，默认 ftpupload.net）
 * 用法：node scripts/deploy-ifree-pwa.mjs            # 共享外壳 + 全部页面
 *       node scripts/deploy-ifree-pwa.mjs eh         # 共享外壳 + 指定页面
 * 先跑 node scripts/build-ifree-pwa.mjs 生成。共享外壳先传，避免页面 index.php 引用旧版。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pwaRoot = join(root, "infinityfree_pwa");
const host = process.env.IFREE_FTP_HOST || "ftpupload.net";
const user = process.env.IFREE_FTP_USER;
const pass = process.env.IFREE_FTP_PASS;
if (!user || !pass) {
  console.error("需要环境变量 IFREE_FTP_USER / IFREE_FTP_PASS");
  process.exit(1);
}
const { pages } = JSON.parse(readFileSync(join(pwaRoot, "pages.json"), "utf8"));
const only = process.argv.slice(2);
const dirs = ["_pwa", ...pages.map((p) => p.dir).filter((d) => !only.length || only.includes(d))];
for (const d of dirs) {
  for (const f of readdirSync(join(pwaRoot, d))) {
    const local = join(pwaRoot, d, f);
    if (!statSync(local).isFile()) continue;
    execFileSync(
      "curl",
      ["-sS", "--connect-timeout", "30", "--ftp-create-dirs", "-u", `${user}:${pass}`, "-T", local, `ftp://${host}/feudal.ifree.page/htdocs/${d}/${f}`],
      { stdio: "inherit" },
    );
    console.log(`uploaded ${d}/${f}`);
  }
}
for (const p of pages) if (!only.length || only.includes(p.dir)) console.log(`→ https://feudal.ifree.page/${p.dir}/`);
