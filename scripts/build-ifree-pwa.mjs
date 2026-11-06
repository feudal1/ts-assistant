#!/usr/bin/env node
/**
 * 按 infinityfree_pwa/pages.json 生成每个页面目录的 index.php / manifest.webmanifest / sw.js / .htaccess。
 * 图标（icon-192/512、icon-maskable-192/512、apple-touch-icon）需事先放进 <dir>/，
 * 可用 python3 scripts/gen-pwa-icons.py 生成。之后 node scripts/deploy-ifree-pwa.mjs 上传。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pwaRoot = join(root, "infinityfree_pwa");
const { pages } = JSON.parse(readFileSync(join(pwaRoot, "pages.json"), "utf8"));
const ICONS = ["icon-192.png", "icon-512.png", "icon-maskable-192.png", "icon-maskable-512.png", "apple-touch-icon.png"];

const dirs = new Set();
for (const p of pages) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(p.dir) || p.dir === "_pwa") throw new Error(`bad dir: ${p.dir}`);
  if (dirs.has(p.dir)) throw new Error(`duplicate dir: ${p.dir}`);
  dirs.add(p.dir);
  if (!p.tabPath?.startsWith("/")) throw new Error(`tabPath must start with /: ${p.dir}`);
}

const php = (v) => `'${String(v).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

for (const p of pages) {
  const dir = join(pwaRoot, p.dir);
  mkdirSync(dir, { recursive: true });
  const prefix = `/${p.dir}/`;
  const manifest = {
    id: prefix,
    name: p.name,
    short_name: p.shortName || p.name,
    description: p.description || p.name,
    lang: "zh-CN",
    start_url: prefix,
    scope: prefix,
    display: "standalone",
    display_override: ["fullscreen", "standalone"],
    orientation: "any",
    background_color: p.backgroundColor || "#f2f4f8",
    theme_color: p.themeColor || "#2563eb",
    icons: [
      { src: `${prefix}icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `${prefix}icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
      { src: `${prefix}icon-maskable-192.png`, sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: `${prefix}icon-maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
  writeFileSync(join(dir, "manifest.webmanifest"), JSON.stringify(manifest, null, 2) + "\n");

  writeFileSync(
    join(dir, "index.php"),
    `<?php
// 由 scripts/build-ifree-pwa.mjs 按 infinityfree_pwa/pages.json 生成，勿手改。
declare(strict_types=1);

$pwaPage = [
    'dir' => ${php(p.dir)},
    'name' => ${php(p.name)},
    'tabPath' => ${php(p.tabPath)},
    'themeColor' => ${php(manifest.theme_color)},
    'backgroundColor' => ${php(manifest.background_color)},
];
require dirname(__DIR__) . '/_pwa/shell.inc.php';
`,
  );

  writeFileSync(
    join(dir, "sw.js"),
    `/*
 * ${p.name} PWA 外壳（feudal.ifree.page${prefix}）的最小 service worker，满足安装条件。
 * 由 scripts/build-ifree-pwa.mjs 生成。不缓存：外壳导航走网络，断网给提示页；其它请求不拦截。
 * 真正的页面在 iframe 里（Tailscale 组网域名），不受本 SW 控制。
 */
const OFFLINE_HTML =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>${p.name}</title><body style="font:15px/1.65 -apple-system,Segoe UI,sans-serif;max-width:520px;margin:40px auto;padding:0 16px;color:#1d2129">' +
  "<h2 style='color:#c0392b;margin:0 0 8px'>连不上 ${p.name}</h2>" +
  "<p>入口页暂时打不开（多半是手机没网）。若外壳已开但里面白屏，请打开<strong>手机/电脑 Tailscale</strong>（同一账号）并开开关；HTTPS 需 <strong>MagicDNS</strong>。</p>" +
  "<p>请打开 <a href='https://feudal.ifree.page/?reconnect=1'>续连页</a> 查看当前组网地址并点「点击续连」。</p>" +
  "<p><a href='javascript:location.reload()'>重试</a></p></body>";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.mode !== "navigate" || req.method !== "GET") return;
  event.respondWith(
    fetch(req).catch(
      () => new Response(OFFLINE_HTML, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }),
    ),
  );
});
`,
  );

  writeFileSync(
    join(dir, ".htaccess"),
    `AddType application/manifest+json .webmanifest
AddType text/javascript .js
<IfModule mod_headers.c>
  <FilesMatch "\\.(webmanifest|js)$">
    Header set Cache-Control "no-cache"
  </FilesMatch>
</IfModule>
`,
  );

  const missing = ICONS.filter((f) => !existsSync(join(dir, f)));
  console.log(`${prefix} -> ${p.tabPath}${missing.length ? `  ⚠ 缺图标: ${missing.join(", ")}` : ""}`);
}
