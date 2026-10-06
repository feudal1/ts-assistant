/*
 * feudal.ifree.page/app/ 外壳的最小 service worker（满足 PWA 安装条件）。
 * 不缓存：外壳页导航走网络，断网时给提示页；其它请求不拦截。
 * 真正的 Feudal3D 页面在 iframe 里（穿透域名），不受本 SW 控制。
 */
const OFFLINE_HTML =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Feudal3D</title><body style="font:16px/1.6 sans-serif;max-width:520px;margin:48px auto;padding:0 16px">' +
  "<h2>手机没网 / 入口暂不可达</h2><p>联网后重新打开 Feudal3D 即可。</p></body>";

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
