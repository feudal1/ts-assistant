#!/usr/bin/env node
/**
 * 部署考研公式大全静态页到 feudal.ifree.page/kaoyan-formula/
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tsxCli = join(root, "node_modules", "tsx", "dist", "cli.mjs");
if (existsSync(tsxCli)) {
  execFileSync(process.execPath, [tsxCli, "scripts/export-ifree-static-data.mts"], { cwd: root, stdio: "inherit" });
} else {
  console.warn("跳过 export（无 tsx）；使用现有 infinityfree_kaoyan_formula/formulas.json");
}

const localDir = join(root, "infinityfree_kaoyan_formula");
const remoteDir = "feudal.ifree.page/htdocs/kaoyan-formula";
const localConf = (() => {
  const p = join(root, ".local", "ifree-todo.json");
  if (!existsSync(p)) return {};
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return {};
  }
})();
const host = (process.env.IFREE_FTP_HOST || localConf.ftpHost || "ftpupload.net").trim();
const user = (process.env.IFREE_FTP_USER || localConf.ftpUser || "").trim();
const pass = (process.env.IFREE_FTP_PASS || process.env.INFINITYFREE_FTP_PASSWORD || localConf.ftpPass || "").trim();
if (!user || !pass) {
  console.error("需要 IFREE_FTP_USER / IFREE_FTP_PASS，或 .local/ifree-todo.json 里的 ftpUser/ftpPass");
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
    "--connect-timeout",
    "30",
    "--max-time",
    "180",
    "--ftp-create-dirs",
    "-u",
    `${user}:${pass}`,
    "-T",
    local,
  ];
  if (ftpIp) curlArgs.push("--resolve", `${host}:21:${ftpIp}`);
  curlArgs.push(`ftp://${host}/${remoteDir}/${f}`);
  execFileSync("curl", curlArgs, { stdio: "inherit" });
  console.log(`uploaded kaoyan-formula/${f}`);
}
console.log("→ https://feudal.ifree.page/kaoyan-formula/");