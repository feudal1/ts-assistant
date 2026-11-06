/*
 * Feudal3D PWA 外壳（feudal.ifree.page/app/）的最小 service worker，满足安装条件。
 * 由 scripts/build-ifree-pwa.mjs 生成。不缓存：外壳导航走网络，断网给提示页；其它请求不拦截。
 * 真正的页面在 iframe 里（Tailscale 组网域名），不受本 SW 控制。
 */
const OFFLINE_HTML =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Feudal3D</title><body style="font:15px/1.65 -apple-system,Segoe UI,sans-serif;max-width:520px;margin:40px auto;padding:0 16px;color:#1d2129">' +
  "<h2 style='color:#c0392b;margin:0 0 8px'>连不上 Feudal3D</h2>" +
  "<p>入口页暂时打不开（多半是手机没网）。若已打开外壳但里面是白屏，请打开<strong>手机/电脑 Tailscale</strong>（同一账号）并开开关；HTTPS 需 <strong>MagicDNS</strong>。</p>" +
  "<p>HTTPS：<code style='word-break:break-all'>https://feudal.ifree.page/?reconnect=1</code><br>" +
  "HTTP 备用：<code style='word-break:break-all'>https://feudal.ifree.page/?reconnect=1</code></p>" +
  "<p>也可去 <a href='https://feudal.ifree.page/?reconnect=1'>续连页</a> 点「点击续连」后再打开。</p>" +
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
