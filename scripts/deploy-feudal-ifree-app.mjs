#!/usr/bin/env node
/**
 * 部署 Feudal3D PWA 外壳到 InfinityFree：feudal.ifree.page/app/
 * （源文件在 my_typescript/infinityfree_feudal_app/，图标与 public/pwa/ 同款）
 * Env: IFREE_FTP_USER, IFREE_FTP_PASS（可选 IFREE_FTP_HOST，默认 ftpupload.net）
 * 用法：node scripts/deploy-feudal-ifree-app.mjs
 */
import { readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "infinityfree_feudal_app");
const host = process.env.IFREE_FTP_HOST || "ftpupload.net";
const user = process.env.IFREE_FTP_USER;
const pass = process.env.IFREE_FTP_PASS;
if (!user || !pass) {
  console.error("需要环境变量 IFREE_FTP_USER / IFREE_FTP_PASS");
  process.exit(1);
}
for (const f of readdirSync(srcDir)) {
  execFileSync(
    "curl",
    ["-sS", "--connect-timeout", "30", "--ftp-create-dirs", "-u", `${user}:${pass}`, "-T", join(srcDir, f), `ftp://${host}/feudal.ifree.page/htdocs/app/${f}`],
    { stdio: "inherit" },
  );
  console.log("uploaded app/" + f);
}
console.log("完成：https://feudal.ifree.page/app/");
