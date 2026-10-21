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
    #pwa-inst-chip { position: fixed; left: 10px; bottom: calc(12px + env(safe-area-inset-bottom)); z-index: 60; font: 13px/1 -apple-system, "Segoe UI", sans-serif; padding: 9px 13px; border: 0; border-radius: 999px; background: rgba(29,33,41,.78); color: #fff; opacity: .85; box-shadow: 0 2px 8px rgba(0,0,0,.25); }
    #pwa-inst-card { position: fixed; left: 12px; right: 12px; bottom: calc(16px + env(safe-area-inset-bottom)); z-index: 70; max-width: 360px; margin: 0 auto; background: #fff; border-radius: 12px; box-shadow: 0 8px 32px rgba(0,0,0,.28); padding: 14px 16px; font: 14px/1.7 -apple-system, "Segoe UI", sans-serif; color: #1d2129; }
    #pwa-inst-card .t { font-weight: 600; margin-bottom: 6px; }
    #pwa-inst-card ol { margin: 4px 0 10px; padding-left: 18px; }
    #pwa-inst-card li { margin: 4px 0; }
    #pwa-inst-go { display: block; width: 100%; margin: 2px 0 10px; padding: 10px; border: 0; border-radius: 8px; background: <?= pwaH($themeColor) ?>; color: #fff; font-size: 15px; }
    #pwa-inst-close { padding: 8px 16px; border: 0; border-radius: 8px; background: #eef0f3; color: #1d2129; font-size: 14px; }
    #pwa-inst-card .row { text-align: right; }
    #pwa-inst-toast { position: fixed; left: 50%; transform: translateX(-50%); bottom: calc(76px + env(safe-area-inset-bottom)); z-index: 80; background: rgba(29,33,41,.9); color: #fff; font: 13px/1.5 sans-serif; padding: 8px 14px; border-radius: 8px; max-width: 80vw; }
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
<button id="pwa-inst-chip" hidden>⤓ 安装</button>
<div id="pwa-inst-card" hidden>
  <div class="t">安装「<?= pwaH($pwaName) ?>」到手机桌面</div>
  <button id="pwa-inst-go" hidden>一键安装</button>
  <ol>
    <li><b>Chrome</b>：菜单 ⋮ →「添加到主屏幕」→ 选「安装」。</li>
    <li><b>Edge</b>：菜单 ⋯ →「添加到主屏幕」，弹窗里选「<b>添加到主屏幕</b>」（快捷方式）。若点「安装」提示“无法安装此应用”，是安装服务不可用（国内无 Google 服务时常见），快捷方式一样从桌面图标打开。</li>
    <li>快捷方式打开会带一点浏览器边框，功能不受影响。</li>
  </ol>
  <div class="row"><button id="pwa-inst-close">知道了</button></div>
</div>
<div id="pwa-inst-toast" hidden></div>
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
<script>
/* 页面内安装入口：浏览器支持时给「一键安装」（beforeinstallprompt），
   不支持（如部分 Edge 版本装不了 WebAPK）时给分浏览器手动步骤卡片。 */
(function () {
  var chip = document.getElementById("pwa-inst-chip");
  var card = document.getElementById("pwa-inst-card");
  var go = document.getElementById("pwa-inst-go");
  var close = document.getElementById("pwa-inst-close");
  var toast = document.getElementById("pwa-inst-toast");
  if (!chip || !card || !close) return;
  var deferred = null;

  function isStandalone() {
    return !!(window.matchMedia && (window.matchMedia("(display-mode: standalone)").matches
      || window.matchMedia("(display-mode: fullscreen)").matches));
  }
  function showToast(text) {
    if (!toast) return;
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () { toast.hidden = true; }, 5000);
  }
  function recentlyDismissed() {
    try {
      var at = Number(localStorage.getItem("pwa-inst-dismissed") || 0);
      return at && Date.now() - at < 7 * 86400000;
    } catch (e) { return false; }
  }

  if (!isStandalone() && !recentlyDismissed()) chip.hidden = false;
  chip.addEventListener("click", function () { card.hidden = false; });
  close.addEventListener("click", function () {
    card.hidden = true;
    chip.hidden = true;
    try { localStorage.setItem("pwa-inst-dismissed", String(Date.now())); } catch (e) {}
  });

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferred = e;
    if (go) go.hidden = false;
  });
  window.addEventListener("appinstalled", function () {
    card.hidden = true;
    chip.hidden = true;
    showToast("已安装，桌面图标打开即用");
  });

  if (go) go.addEventListener("click", function () {
    if (!deferred) { showToast("此浏览器不支持一键安装，请按下面步骤手动添加"); return; }
    var p = deferred;
    deferred = null;
    p.prompt();
    p.userChoice.then(function (choice) {
      if (choice && choice.outcome === "accepted") showToast("正在安装，按手机提示确认即可");
      else showToast("未完成安装，可稍后用菜单「添加到主屏幕」再试");
    }).catch(function () {});
  });
})();
</script>
</body>
</html>
