#!/usr/bin/env node
/** 解开 InfinityFree __test 挑战后访问 pc-wake（外网手动测 / 仿 cron） */
import { createDecipheriv } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const confPath = join(root, ".local", "ifree-pc-wake.json");
if (!existsSync(confPath)) {
  console.error("缺少 .local/ifree-pc-wake.json，先 node scripts/deploy-ifree-pc-wake.mjs");
  process.exit(1);
}
const { url, key } = JSON.parse(readFileSync(confPath, "utf8"));
const target = `${url}?k=${encodeURIComponent(key)}`;

function solveCookie(html) {
  const nums = [...html.matchAll(/toNumbers\("([0-9a-f]+)"\)/gi)].map((m) => m[1]);
  if (nums.length < 3) return "";
  try {
    const decipher = createDecipheriv("aes-128-cbc", Buffer.from(nums[0], "hex"), Buffer.from(nums[1], "hex"));
    decipher.setAutoPadding(false);
    return Buffer.concat([decipher.update(Buffer.from(nums[2], "hex")), decipher.final()]).toString("hex");
  } catch {
    return "";
  }
}

let res = await fetch(target, { redirect: "manual" });
let body = await res.text();
if (/slowAES\.decrypt/i.test(body)) {
  const cookie = solveCookie(body);
  if (!cookie) {
    console.error("无法解开 InfinityFree 验证页");
    process.exit(1);
  }
  res = await fetch(target.includes("?") ? `${target}&i=1` : `${target}?i=1`, {
    headers: { Cookie: `__test=${cookie}` },
    redirect: "follow",
  });
  body = await res.text();
}
console.log(`HTTP ${res.status}`);
console.log(body.slice(0, 500));