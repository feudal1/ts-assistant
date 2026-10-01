#!/usr/bin/env node
/**
 * Upload current tunnel URL to InfinityFree htdocs/latest.json for feudal.ifree.page.
 * Env: IFREE_FTP_USER, IFREE_FTP_PASS (optional IFREE_FTP_HOST default ftpupload.net)
 * Reads my_typescript/.tunnel-url or argv[2] URL.
 */
import { readFileSync, existsSync } from "node:fs";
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
let url = process.argv[2]?.trim();
if (!url) {
  const f = join(root, ".tunnel-url");
  if (!existsSync(f)) {
    console.error("无 URL：传参或先写 .tunnel-url");
    process.exit(1);
  }
  url = readFileSync(f, "utf8").trim().split(/\s+/)[0];
}
if (!/^https?:\/\//.test(url)) {
  console.error("无效 URL:", url);
  process.exit(1);
}
const body = JSON.stringify({ url, updatedAt: Math.floor(Date.now() / 1000), note: "feudal.ifree.page" });
const tmp = "/tmp/feudal-latest.json";
import("node:fs").then(({ writeFileSync }) => {
  writeFileSync(tmp, body);
  execFileSync("curl", ["-sS", "--connect-timeout", "30", "-u", `${user}:${pass}`, "-T", tmp, `ftp://${host}/feudal.ifree.page/htdocs/latest.json`], { stdio: "inherit" });
  console.log("已同步 latest.json ->", url);
});
