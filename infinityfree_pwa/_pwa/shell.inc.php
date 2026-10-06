<?php
/**
 * feudal.ifree.page 可安装 PWA 外壳（共享实现）。
 *
 * 每个页面目录（/app/、/eh/ …）的 index.php 只定义 $pwaPage 然后 require 本文件。
 * 外壳不跳转（跳出 scope 会出现地址栏），而是全屏 iframe 嵌入当前穿透地址上的目标页
 * （<tunnel><tabPath>）。穿透地址变了也不用重装：每次打开由 PHP 现查 Gist / latest.json，
 * 页面在前台时每分钟复查一次。
 *
 * <dir>/?format=json → {"base": 隧道根, "url": iframe 地址}
 * 页面配置：infinityfree_pwa/pages.json；生成：scripts/build-ifree-pwa.mjs；部署：scripts/deploy-ifree-pwa.mjs
 */
declare(strict_types=1);

if (!isset($pwaPage) || !is_array($pwaPage)) {
    http_response_code(500);
    exit('pwa page config missing');
}

$gistId = '41f85a28aeb7530aadba57963275948e';
$gistUser = 'feudal1';
$htdocs = dirname(__DIR__);
$localLatest = $htdocs . '/latest.json';
$cacheFile = $htdocs . '/feudal-url-cache.json';
$cacheMaxAgeSeconds = 300;

$pwaDir = (string) $pwaPage['dir'];
$pwaName = (string) $pwaPage['name'];
$tabPath = (string) $pwaPage['tabPath'];
$themeColor = (string) ($pwaPage['themeColor'] ?? '#2563eb');
$bgColor = (string) ($pwaPage['backgroundColor'] ?? '#f2f4f8');
$prefix = '/' . trim($pwaDir, '/') . '/';

header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');

function pwaValidUrl(?string $url): bool
{
    return is_string($url) && $url !== ''
        && (strpos($url, 'http://') === 0 || strpos($url, 'https://') === 0)
        && filter_var($url, FILTER_VALIDATE_URL) !== false;
}

function pwaReadFile(string $path, int $maxAge = 0): ?string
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

function pwaFetchGist(string $user, string $id): ?string
{
    $raw = 'https://gist.githubusercontent.com/' . rawurlencode($user) . '/' . rawurlencode($id) . '/raw/latest.json?t=' . time();
    $ctx = stream_context_create(['http' => ['timeout' => 6, 'user_agent' => 'feudal-ifree-pwa/1.1', 'ignore_errors' => true]]);
    $resp = @file_get_contents($raw, false, $ctx);
    if ($resp === false) {
        return null;
    }
    $inner = json_decode($resp, true);
    return is_array($inner) && isset($inner['url']) && is_string($inner['url']) ? $inner['url'] : null;
}

function pwaH(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
}

$base = pwaFetchGist($gistUser, $gistId);
if (!pwaValidUrl($base)) {
    $base = pwaReadFile($localLatest);
}
if (pwaValidUrl($base)) {
    @file_put_contents($cacheFile, json_encode(['url' => $base, 'updatedAt' => time()], JSON_UNESCAPED_SLASHES));
} else {
    $base = pwaReadFile($cacheFile, $cacheMaxAgeSeconds);
}
$base = pwaValidUrl($base) ? rtrim((string) $base, '/') : '';
$target = $base !== '' ? $base . $tabPath : '';

if (isset($_GET['format']) && $_GET['format'] === 'json') {
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['base' => $base, 'url' => $target], JSON_UNESCAPED_SLASHES);
    exit;
}

header('Content-Type: text/html; charset=utf-8');
?><!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title><?= pwaH($pwaName) ?></title>
  <link rel="manifest" href="<?= pwaH($prefix) ?>manifest.webmanifest" crossorigin="use-credentials">
  <meta name="theme-color" content="<?= pwaH($themeColor) ?>">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="<?= pwaH($pwaName) ?>">
  <link rel="icon" href="<?= pwaH($prefix) ?>icon-192.png" type="image/png">
  <link rel="apple-touch-icon" href="<?= pwaH($prefix) ?>apple-touch-icon.png">
  <style>
    html, body { margin: 0; height: 100%; background: <?= pwaH($bgColor) ?>; overflow: hidden; }
    #pwa-frame { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; display: block; background: <?= pwaH($bgColor) ?>; }
    #msg { font: 15px/1.6 -apple-system, "Segoe UI", sans-serif; color: #333; max-width: 520px; margin: 56px auto; padding: 0 18px; }
    #msg h2 { color: #c0392b; margin-bottom: 6px; }
    #msg button { font-size: 15px; padding: 8px 18px; border: 0; border-radius: 6px; background: <?= pwaH($themeColor) ?>; color: #fff; }
  </style>
</head>
<body>
<?php if ($target !== ''): ?>
  <iframe id="pwa-frame" src="<?= pwaH($target) ?>" data-base="<?= pwaH($base) ?>" title="<?= pwaH($pwaName) ?>"
    allow="fullscreen; clipboard-read; clipboard-write; autoplay; xr-spatial-tracking; screen-wake-lock"></iframe>
<?php else: ?>
  <div id="msg">
    <h2><?= pwaH($pwaName) ?> 暂时连不上</h2>
    <p>穿透地址还没同步（本机服务或隧道可能在重启）。稍等一两分钟再试。</p>
    <p><button onclick="location.reload()">重试</button></p>
  </div>
<?php endif; ?>
<script>
(function () {
  var prefix = <?= json_encode($prefix) ?>;
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register(prefix + "sw.js", { scope: prefix }).catch(function () {});
  }
  var frame = document.getElementById("pwa-frame");
  if (!frame) { setTimeout(function () { location.reload(); }, 30000); return; }
  var checking = false;
  function check() {
    if (checking || document.visibilityState !== "visible") return;
    checking = true;
    fetch(prefix + "?format=json&t=" + Date.now(), { credentials: "include", cache: "no-store" })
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
