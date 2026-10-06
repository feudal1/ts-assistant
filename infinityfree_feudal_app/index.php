<?php
/**
 * feudal.ifree.page/app/ —— Feudal3D 可安装 PWA 外壳（稳定域名）。
 *
 * 手机 Edge/Chrome 打开 https://feudal.ifree.page/app/ →「添加到手机 / 安装应用」。
 * 外壳本身不跳转（跳出 scope 会出现地址栏），而是全屏 iframe 嵌入当前穿透地址的
 * Feudal3D 页（<tunnel>/?initialTab=feudal3d）。穿透地址变了也不用重装：
 * 每次打开由 PHP 现查 Gist / ../latest.json，页面在前台时每分钟复查一次。
 *
 * ?format=json → {"base": 隧道根, "url": iframe 地址}
 * 部署：node scripts/deploy-feudal-ifree-app.mjs（FTP 上传到 htdocs/app/）
 */
declare(strict_types=1);

$gistId = '41f85a28aeb7530aadba57963275948e';
$gistUser = 'feudal1';
$localLatest = dirname(__DIR__) . '/latest.json';
$cacheFile = dirname(__DIR__) . '/feudal-url-cache.json';
$cacheMaxAgeSeconds = 300;
$feudalPath = '/?initialTab=feudal3d';

header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');

function f3dValidUrl(?string $url): bool
{
    return is_string($url) && $url !== ''
        && (strpos($url, 'http://') === 0 || strpos($url, 'https://') === 0)
        && filter_var($url, FILTER_VALIDATE_URL) !== false;
}

function f3dReadFile(string $path, int $maxAge = 0): ?string
{
    if (!file_exists($path)) {
        return null;
    }
    $data = json_decode((string) file_get_contents($path), true);
    if (!is_array($data) || empty($data['url']) || !is_string($data['url'])) {
        return null;
    }
    if ($maxAge > 0 && !empty($data['updatedAt']) && (time() - (int) $data['updatedAt']) > $maxAge) {
        return null;
    }
    return $data['url'];
}

function f3dFetchGist(string $user, string $id): ?string
{
    $raw = 'https://gist.githubusercontent.com/' . rawurlencode($user) . '/' . rawurlencode($id) . '/raw/latest.json?t=' . time();
    $ctx = stream_context_create(['http' => ['timeout' => 6, 'user_agent' => 'feudal-ifree-app/1.0', 'ignore_errors' => true]]);
    $resp = @file_get_contents($raw, false, $ctx);
    if ($resp === false) {
        return null;
    }
    $inner = json_decode($resp, true);
    return is_array($inner) && isset($inner['url']) && is_string($inner['url']) ? $inner['url'] : null;
}

$base = f3dFetchGist($gistUser, $gistId);
if (!f3dValidUrl($base)) {
    $base = f3dReadFile($localLatest);
}
if (f3dValidUrl($base)) {
    @file_put_contents($cacheFile, json_encode(['url' => $base, 'updatedAt' => time()], JSON_UNESCAPED_SLASHES));
} else {
    $base = f3dReadFile($cacheFile, $cacheMaxAgeSeconds);
}
$base = f3dValidUrl($base) ? rtrim((string) $base, '/') : '';
$target = $base !== '' ? $base . $feudalPath : '';

if (isset($_GET['format']) && $_GET['format'] === 'json') {
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['base' => $base, 'url' => $target], JSON_UNESCAPED_SLASHES);
    exit;
}

function f3dH(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
}
header('Content-Type: text/html; charset=utf-8');
?><!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Feudal3D</title>
  <link rel="manifest" href="/app/manifest.webmanifest" crossorigin="use-credentials">
  <meta name="theme-color" content="#2563eb">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="Feudal3D">
  <link rel="icon" href="/app/icon-192.png" type="image/png">
  <link rel="apple-touch-icon" href="/app/apple-touch-icon.png">
  <style>
    html, body { margin: 0; height: 100%; background: #f2f4f8; overflow: hidden; }
    #f3d { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; display: block; background: #f2f4f8; }
    #msg { font: 15px/1.6 -apple-system, "Segoe UI", sans-serif; color: #333; max-width: 520px; margin: 56px auto; padding: 0 18px; }
    #msg h2 { color: #c0392b; margin-bottom: 6px; }
    #msg button { font-size: 15px; padding: 8px 18px; border: 0; border-radius: 6px; background: #2563eb; color: #fff; }
  </style>
</head>
<body>
<?php if ($target !== ''): ?>
  <iframe id="f3d" src="<?= f3dH($target) ?>" data-base="<?= f3dH($base) ?>" title="Feudal3D"
    allow="fullscreen; clipboard-read; clipboard-write; autoplay; xr-spatial-tracking; screen-wake-lock"
    allowfullscreen></iframe>
<?php else: ?>
  <div id="msg">
    <h2>Feudal3D 暂时连不上</h2>
    <p>穿透地址还没同步（本机服务或隧道可能在重启）。稍等一两分钟再试。</p>
    <p><button onclick="location.reload()">重试</button></p>
  </div>
<?php endif; ?>
<script>
(function () {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/app/sw.js", { scope: "/app/" }).catch(function () {});
  }
  var frame = document.getElementById("f3d");
  if (!frame) { setTimeout(function () { location.reload(); }, 30000); return; }
  var checking = false;
  function check() {
    if (checking || document.visibilityState !== "visible") return;
    checking = true;
    fetch("/app/?format=json&t=" + Date.now(), { credentials: "include", cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.base && j.url && j.base !== frame.getAttribute("data-base")) {
          frame.setAttribute("data-base", j.base);
          frame.src = j.url;
        }
      })
      .catch(function () {})
      .then(function () { checking = false; });
  }
  setInterval(check, 60000);
  document.addEventListener("visibilitychange", check);
})();
</script>
</body>
</html>
