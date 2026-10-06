/*
 * Feudal3D PWA service worker（最小实现，只为满足「安装为应用」条件）。
 * 不缓存任何东西：页面导航走网络，断网时给一张提示页；
 * 其余请求（/api、/@vite、HMR、模块、静态资源）一律不拦截，交给浏览器默认处理。
 */
const OFFLINE_HTML =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Feudal3D</title><body style="font:16px/1.6 sans-serif;max-width:520px;margin:48px auto;padding:0 16px">' +
  "<h2>连不上 Feudal3D</h2><p>本机服务或穿透暂时不可用，稍后下拉/重新打开再试。</p></body>";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.mode !== "navigate" || req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api")) return;
  event.respondWith(
    fetch(req).catch(
      () => new Response(OFFLINE_HTML, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }),
    ),
  );
});
