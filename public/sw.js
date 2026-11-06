/*
 * Feudal3D PWA service worker（最小实现，只为满足「安装为应用」条件）。
 * 不缓存任何东西：页面导航走网络，断网时给一张提示页；
 * 其余请求（/api、/@vite、HMR、模块、静态资源）一律不拦截，交给浏览器默认处理。
 */
const OFFLINE_HTML =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Feudal3D</title><body style="font:15px/1.65 -apple-system,Segoe UI,sans-serif;max-width:520px;margin:40px auto;padding:0 16px;color:#1d2129">' +
  "<h2 style='color:#c0392b;margin:0 0 8px'>连不上 Feudal3D</h2>" +
  "<p>盒子服务一般还在。请先打开<strong>手机/电脑 Tailscale</strong>（同一账号）并打开开关；用 HTTPS 时请开 <strong>MagicDNS</strong>。</p>" +
  "<ol style='padding-left:1.2em'><li>打开 Tailscale → 登录同一账号 → 开关打开</li>" +
  "<li>Android/iOS：设置里打开 MagicDNS（HTTPS 需要）</li>" +
  "<li>仍不行：打开续连页点「点击续连」后再进</li></ol>" +
  "<p><a href='https://feudal.ifree.page/?reconnect=1'>打开续连页</a> · <a href='javascript:location.reload()'>重试</a></p></body>";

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
