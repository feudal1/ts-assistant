<?php
/**
 * feudal.ifree.page 可安装 PWA 外壳（共享实现）。
 *
 * 每个页面目录（/app/、/eh/ …）的 index.php 只定义 $pwaPage 然后 require 本文件。
 * 外壳不跳转（跳出 scope 会出现地址栏），而是全屏 iframe 嵌入当前组网地址上的目标页
 * （优先 httpsUrl / MagicDNS，失败可切 httpUrl）。组网地址变了也不用重装：每次打开由 PHP 现查 Gist / latest.json，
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

$gistId = '23062ac03eb13fccda5fdf845ec27258';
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

/** @return array<string,mixed>|null */
function pwaDecodeLatest(?string $json): ?array
{
    if ($json === null || $json === '') {
        return null;
    }
    $data = json_decode($json, true);
    return is_array($data) ? $data : null;
}

/** @return array<string,mixed>|null */
function pwaReadLatestFile(string $path, int $maxAge = 0): ?array
{
    if (!file_exists($path)) {
        return null;
    }
    $data = pwaDecodeLatest((string) file_get_contents($path));
    if ($data === null) {
        return null;
    }
    if ($maxAge > 0 && !empty($data['updatedAt']) && (time() - (int) $data['updatedAt']) > $maxAge) {
        return null;
    }
    return $data;
}

/** @return array<string,mixed>|null */
function pwaFetchGistLatest(string $user, string $id): ?array
{
    $raw = 'https://gist.githubusercontent.com/' . rawurlencode($user) . '/' . rawurlencode($id) . '/raw/latest.json?t=' . time();
    $ctx = stream_context_create(['http' => ['timeout' => 6, 'user_agent' => 'feudal-ifree-pwa/1.2', 'ignore_errors' => true]]);
    $resp = @file_get_contents($raw, false, $ctx);
    if ($resp === false) {
        return null;
    }
    return pwaDecodeLatest($resp);
}

function pwaLooksLikeMeshHttp(string $url): bool
{
    if (stripos($url, 'http://') !== 0) {
        return false;
    }
    $host = strtolower((string) (parse_url($url, PHP_URL_HOST) ?: ''));
    return (bool) preg_match('/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./', $host);
}

function pwaPickHttps(?array $data): string
{
    if (!$data) {
        return '';
    }
    foreach (['httpsUrl', 'url', 'tailscaleUrl'] as $key) {
        if (empty($data[$key]) || !is_string($data[$key])) {
            continue;
        }
        $u = rtrim($data[$key], '/');
        if (!pwaValidUrl($u) || stripos($u, 'https://') !== 0) {
            continue;
        }
        $host = strtolower((string) (parse_url($u, PHP_URL_HOST) ?: ''));
        if (str_ends_with($host, '.ts.net')) {
            return $u;
        }
    }
    return '';
}

function pwaPickHttp(?array $data): string
{
    if (!$data) {
        return '';
    }
    foreach (['httpUrl', 'tailscaleUrl', 'url'] as $key) {
        if (empty($data[$key]) || !is_string($data[$key])) {
            continue;
        }
        $u = rtrim($data[$key], '/');
        if (!pwaValidUrl($u) || !pwaLooksLikeMeshHttp($u)) {
            continue;
        }
        return $u;
    }
    return '';
}

function pwaLooksLikeLanUrl(string $url): bool
{
    $host = strtolower((string) (parse_url($url, PHP_URL_HOST) ?: ''));
    if (!filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
        return false;
    }
    if (strpos($host, '192.168.') === 0 || strpos($host, '10.') === 0) {
        return true;
    }
    if (preg_match('/^172\.(\d{1,3})\./', $host, $m)) {
        $second = (int) $m[1];
        return $second >= 16 && $second <= 31;
    }
    return false;
}

/** Same-LAN direct URL written by scripts/sync-lan-gist.mjs. */
function pwaPickLan(?array $data): string
{
    if (!$data) {
        return '';
    }
    foreach (['lanUrl', 'localUrl'] as $key) {
        if (empty($data[$key]) || !is_string($data[$key])) {
            continue;
        }
        $u = rtrim($data[$key], '/');
        if (!pwaValidUrl($u) || !pwaLooksLikeLanUrl($u)) {
            continue;
        }
        return $u;
    }
    return '';
}

function pwaH(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
}

$localLatestData = pwaReadLatestFile($localLatest);
$latest = pwaFetchGistLatest($gistUser, $gistId);
if ($latest === null) {
    $latest = $localLatestData;
}
$httpsBase = pwaPickHttps($latest);
$httpBase = pwaPickHttp($latest);
// LAN direct data is written to InfinityFree latest.json by sync-lan-gist.mjs.
// Prefer it over Gist because this machine may not have a GitHub gist token.
$lanBase = pwaPickLan($localLatestData);
if ($lanBase === '') {
    $lanBase = pwaPickLan($latest);
}
// Prefer HTTPS MagicDNS; fall back to HTTP mesh IP when HTTPS missing.
$base = $httpsBase !== '' ? $httpsBase : $httpBase;
if ($base !== '' || $lanBase !== '') {
    @file_put_contents($cacheFile, json_encode([
        'url' => $base,
        'httpsUrl' => $httpsBase !== '' ? $httpsBase : null,
        'httpUrl' => $httpBase !== '' ? $httpBase : null,
        'lanUrl' => $lanBase !== '' ? $lanBase : null,
        'updatedAt' => time(),
    ], JSON_UNESCAPED_SLASHES));
} else {
    $cached = pwaReadLatestFile($cacheFile, $cacheMaxAgeSeconds);
    $httpsBase = pwaPickHttps($cached);
    $httpBase = pwaPickHttp($cached);
    $lanBase = pwaPickLan($cached);
    $base = $httpsBase !== '' ? $httpsBase : $httpBase;
    if ($base === '' && is_array($cached) && !empty($cached['url']) && is_string($cached['url']) && pwaValidUrl($cached['url'])) {
        $base = rtrim($cached['url'], '/');
    }
}
$base = $base !== '' ? rtrim($base, '/') : '';
$httpsBase = $httpsBase !== '' ? rtrim($httpsBase, '/') : '';
$httpBase = $httpBase !== '' ? rtrim($httpBase, '/') : '';
$lanBase = $lanBase !== '' ? rtrim($lanBase, '/') : '';
$target = $base !== '' ? $base . $tabPath : '';
$httpsTarget = $httpsBase !== '' ? $httpsBase . $tabPath : '';
$httpTarget = $httpBase !== '' ? $httpBase . $tabPath : '';
$lanTarget = $lanBase !== '' ? $lanBase . $tabPath : '';
$reconnectUrl = 'https://feudal.ifree.page/?reconnect=1';

if (isset($_GET['format']) && $_GET['format'] === 'json') {
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode([
        'base' => $base,
        'url' => $target,
        'httpsUrl' => $httpsBase,
        'httpUrl' => $httpBase,
        'httpsTarget' => $httpsTarget,
        'httpTarget' => $httpTarget,
        'lanUrl' => $lanBase,
        'lanTarget' => $lanTarget,
    ], JSON_UNESCAPED_SLASHES);
    exit;
}

// LAN direct mode: private HTTP URLs cannot be iframed from this HTTPS shell
// (mixed content), but a top-level redirect is allowed and carries no tunnel traffic.
// Use ?mesh=1 to force the original Tailscale/mesh iframe shell.
if (in_array($pwaDir, ['kaoyan', 'app'], true) && $lanTarget !== '' && !isset($_GET['mesh'])) {
    header('Location: ' . $lanTarget, true, 302);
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
    #kagura-capture-btn {
      position: fixed; top: 10px; right: 10px; z-index: 20;
      font: 13px/1.2 -apple-system, "Segoe UI", sans-serif;
      padding: 8px 14px; border: 0; border-radius: 8px;
      background: <?= pwaH($themeColor) ?>; color: #fff;
      box-shadow: 0 2px 10px rgba(0,0,0,.25); cursor: pointer;
    }
    #kagura-capture-btn:disabled { opacity: .65; cursor: wait; }
    #kagura-capture-preview {
      position: fixed; inset: 0; z-index: 30; background: rgba(15,23,42,.72);
      display: none; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 16px;
    }
    #kagura-capture-preview.show { display: flex; }
    #kagura-capture-preview img {
      max-width: min(960px, 96vw); max-height: min(70vh, 720px); object-fit: contain;
      background: #000; border-radius: 8px;
    }
    #kagura-capture-preview .row { display: flex; gap: 10px; }
    #kagura-capture-preview button {
      font-size: 14px; padding: 8px 16px; border: 0; border-radius: 6px; cursor: pointer;
      background: <?= pwaH($themeColor) ?>; color: #fff;
    }
    #kagura-capture-preview button.secondary { background: #fff; color: #1d2129; }
    #mesh-help { position: fixed; inset: 0; z-index: 40; background: <?= pwaH($bgColor) ?>; overflow: auto;
      font: 15px/1.65 -apple-system, "Segoe UI", sans-serif; color: #1d2129; padding: 40px 18px 28px; }
    #mesh-help .box { max-width: 520px; margin: 0 auto; }
    #mesh-help h2 { color: #c0392b; margin: 0 0 8px; font-size: 18px; }
    #mesh-help code { word-break: break-all; font-size: 13px; background: #eef0f3; padding: 2px 6px; border-radius: 4px; }
    #mesh-help a.btn, #mesh-help button.btn { display: inline-block; margin: 6px 8px 6px 0; font-size: 15px; padding: 9px 16px;
      border: 0; border-radius: 8px; background: <?= pwaH($themeColor) ?>; color: #fff; text-decoration: none; cursor: pointer; }
    #mesh-help button.secondary { background: #eef0f3; color: #1d2129; }
    #mesh-help ol { padding-left: 1.2em; margin: 8px 0 12px; }
    #mesh-help li { margin: 4px 0; }
    #mesh-help-chip { position: fixed; right: 10px; bottom: calc(12px + env(safe-area-inset-bottom)); z-index: 50;
      font: 13px/1 -apple-system, "Segoe UI", sans-serif; padding: 9px 13px; border: 0; border-radius: 999px;
      background: rgba(192,57,43,.92); color: #fff; box-shadow: 0 2px 8px rgba(0,0,0,.25); }
  </style>
</head>
<body>
<?php if ($target !== ''): ?>
  <iframe id="pwa-frame" src="<?= pwaH($target) ?>" data-base="<?= pwaH($base) ?>"
    data-https="<?= pwaH($httpsTarget) ?>" data-http="<?= pwaH($httpTarget) ?>"
    title="<?= pwaH($pwaName) ?>"
    allow="fullscreen; clipboard-read; clipboard-write; autoplay; xr-spatial-tracking; screen-wake-lock; display-capture"></iframe>
<?php if ($pwaDir === 'kagura'): ?>
  <button type="button" id="kagura-capture-btn" title="抓取内嵌游戏画面">抓取</button>
<?php endif; ?>
  <div id="mesh-help" hidden>
    <div class="box">
      <h2><?= pwaH($pwaName) ?> 需要 Tailscale 组网</h2>
      <p>盒子服务在线。请先打开<strong>手机/电脑 Tailscale</strong>（同一账号）并打开开关；用 HTTPS 时请开 <strong>MagicDNS</strong>。</p>
      <ol>
        <li>打开 Tailscale App → 登录同一账号 → 开关打开</li>
        <li>Android/iOS：设置里打开 MagicDNS（若用 HTTPS）</li>
        <li>仍不行：去续连页点「点击续连」后再打开</li>
      </ol>
      <?php if ($httpsTarget !== ''): ?>
      <p>HTTPS：<code><?= pwaH($httpsTarget) ?></code></p>
      <p><a class="btn" id="mesh-open-https" href="<?= pwaH($httpsTarget) ?>" target="_blank" rel="noopener">打开 HTTPS</a></p>
      <?php endif; ?>
      <?php if ($httpTarget !== ''): ?>
      <p>HTTP 备用：<code><?= pwaH($httpTarget) ?></code></p>
      <p><button type="button" class="btn secondary" id="mesh-use-http">改用 HTTP 备用嵌入</button>
         <a class="btn secondary" href="<?= pwaH($httpTarget) ?>" target="_blank" rel="noopener">外开 HTTP</a></p>
      <?php endif; ?>
      <p><a class="btn" href="<?= pwaH($reconnectUrl) ?>">打开续连页</a>
         <button type="button" class="btn secondary" onclick="location.reload()">重试</button></p>
    </div>
  </div>
  <button type="button" id="mesh-help-chip" hidden>组网打不开？</button>
<?php else: ?>
  <div id="msg">
    <h2><?= pwaH($pwaName) ?> 暂时连不上</h2>
    <p>还没拿到组网地址。请打开手机/电脑 <strong>Tailscale</strong>（同一账号），再到
      <a href="<?= pwaH($reconnectUrl) ?>">续连页</a> 点「点击续连」。</p>
    <p>当前组网地址请打开 <a href="https://feudal.ifree.page/?reconnect=1">续连页</a> 查看（需已登录同一 Tailscale 账号；HTTPS 需 MagicDNS）。</p>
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
<?php if ($pwaDir === 'kagura'): ?>
<div id="kagura-capture-preview" aria-label="抓取预览">
  <img alt="抓取预览" />
  <div class="row">
    <button type="button" id="kagura-capture-save">下载 PNG</button>
    <button type="button" class="secondary" id="kagura-capture-close">关闭</button>
  </div>
</div>
<?php endif; ?>
<script>
(function () {
  var prefix = <?= json_encode($prefix) ?>;
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register(prefix + "sw.js", { scope: prefix }).catch(function () {});
  }
  var frame = document.getElementById("pwa-frame");
  var meshHelp = document.getElementById("mesh-help");
  var meshChip = document.getElementById("mesh-help-chip");
  if (!frame) { setTimeout(function () { location.reload(); }, 30000); return; }
  var checking = false;
  var usingHttp = false;
  var probeTimer = null;

  function showMeshHelp(show) {
    if (meshHelp) meshHelp.hidden = !show;
    if (frame) frame.style.visibility = show ? "hidden" : "visible";
    if (meshChip) meshChip.hidden = !!show;
  }

  function currentProbeOrigin() {
    try {
      var src = frame.getAttribute("src") || "";
      return new URL(src).origin;
    } catch (e) {
      return frame.getAttribute("data-base") || "";
    }
  }

  function probeMesh(done) {
    var origin = currentProbeOrigin();
    if (!origin) { if (done) done(false); return; }
    var img = new Image();
    var settled = false;
    function finish(ok) {
      if (settled) return;
      settled = true;
      if (done) done(ok);
    }
    img.onload = function () { finish(true); };
    img.onerror = function () { finish(false); };
    img.src = origin + "/favicon.ico?t=" + Date.now();
    setTimeout(function () { finish(false); }, 5000);
  }

  function scheduleProbe() {
    clearTimeout(probeTimer);
    probeTimer = setTimeout(function () {
      probeMesh(function (ok) {
        if (!ok) {
          if (meshChip) meshChip.hidden = false;
        } else {
          showMeshHelp(false);
          if (meshChip) meshChip.hidden = true;
        }
      });
    }, 2500);
  }

  frame.addEventListener("load", scheduleProbe);
  frame.addEventListener("error", function () {
    if (meshChip) meshChip.hidden = false;
  });
  scheduleProbe();

  if (meshChip) {
    meshChip.addEventListener("click", function () { showMeshHelp(true); });
  }
  if (meshHelp) {
    meshHelp.addEventListener("click", function (e) {
      if (e.target === meshHelp) showMeshHelp(false);
    });
  }

  var useHttpBtn = document.getElementById("mesh-use-http");
  if (useHttpBtn) {
    useHttpBtn.addEventListener("click", function () {
      var http = frame.getAttribute("data-http") || "";
      if (!http) return;
      usingHttp = true;
      try {
        var u = new URL(http);
        frame.setAttribute("data-base", u.origin);
      } catch (e) {
        frame.setAttribute("data-base", http);
      }
      frame.src = http;
      showMeshHelp(false);
      scheduleProbe();
    });
  }

  function check() {
    if (checking || document.visibilityState !== "visible") return;
    checking = true;
    fetch(prefix + "?format=json&t=" + Date.now(), { credentials: "include", cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j) return;
        if (j.httpsTarget) frame.setAttribute("data-https", j.httpsTarget);
        if (j.httpTarget) frame.setAttribute("data-http", j.httpTarget);
        var next = usingHttp ? (j.httpTarget || j.url) : (j.httpsTarget || j.url);
        var nextBase = usingHttp ? (j.httpUrl || j.base) : (j.httpsUrl || j.base);
        if (next && nextBase && nextBase !== frame.getAttribute("data-base")) {
          frame.setAttribute("data-base", nextBase);
          frame.src = next;
          scheduleProbe();
        }
      })
      .catch(function () {})
      .then(function () { checking = false; });
  }
  setInterval(check, 60000);
  document.addEventListener("visibilitychange", check);

  // 神楽大戦：HTTPS 外壳代抓（组网 HTTP 内页无法 getDisplayMedia）
  var captureBtn = document.getElementById("kagura-capture-btn");
  var preview = document.getElementById("kagura-capture-preview");
  var previewImg = preview ? preview.querySelector("img") : null;
  var lastDataUrl = "";

  function stopStream(stream) {
    if (!stream) return;
    stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
  }

  function waitFrame(video) {
    return new Promise(function (resolve) {
      if (video.requestVideoFrameCallback) {
        video.requestVideoFrameCallback(function () { resolve(); });
        return;
      }
      if (video.readyState >= 2) { resolve(); return; }
      video.onloadeddata = function () { resolve(); };
    });
  }

  async function captureTab(cropCss) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      throw new Error("当前浏览器不支持屏幕捕获");
    }
    var stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: false,
      preferCurrentTab: true,
      selfBrowserSurface: "include",
      surfaceSwitching: "exclude",
      systemAudio: "exclude"
    });
    try {
      var track = stream.getVideoTracks()[0];
      if (!track) throw new Error("未获得视频轨");
      if (window.CropTarget && typeof track.cropTo === "function" && frame) {
        try {
          var target = await window.CropTarget.fromElement(frame);
          await track.cropTo(target);
        } catch (e) {}
      }
      var video = document.createElement("video");
      video.playsInline = true;
      video.muted = true;
      video.srcObject = stream;
      await video.play();
      await waitFrame(video);
      await new Promise(function (r) { requestAnimationFrame(function () { requestAnimationFrame(r); }); });
      var vw = Math.max(1, video.videoWidth);
      var vh = Math.max(1, video.videoHeight);
      var canvas = document.createElement("canvas");
      var ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("无法创建画布");
      if (cropCss && cropCss.width > 1 && cropCss.height > 1) {
        // 内页坐标相对 pwa-frame 内容；frame 铺满视口时与外壳视口一致
        var scaleX = vw / Math.max(1, window.innerWidth);
        var scaleY = vh / Math.max(1, window.innerHeight);
        var sx = Math.max(0, Math.round(cropCss.left * scaleX));
        var sy = Math.max(0, Math.round(cropCss.top * scaleY));
        var sw = Math.max(1, Math.round(cropCss.width * scaleX));
        var sh = Math.max(1, Math.round(cropCss.height * scaleY));
        canvas.width = sw;
        canvas.height = sh;
        ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
      } else {
        canvas.width = vw;
        canvas.height = vh;
        ctx.drawImage(video, 0, 0);
      }
      return canvas.toDataURL("image/png");
    } finally {
      stopStream(stream);
    }
  }

  function showPreview(dataUrl) {
    lastDataUrl = dataUrl || "";
    if (!preview || !previewImg) return;
    previewImg.src = lastDataUrl;
    preview.classList.add("show");
  }

  async function runCapture(cropCss) {
    if (captureBtn) captureBtn.disabled = true;
    try {
      var dataUrl = await captureTab(cropCss);
      showPreview(dataUrl);
      return dataUrl;
    } finally {
      if (captureBtn) captureBtn.disabled = false;
    }
  }

  if (captureBtn) {
    captureBtn.addEventListener("click", function () {
      runCapture(null).catch(function (err) {
        alert(err && err.message ? err.message : "抓取失败");
      });
    });
  }
  if (preview) {
    var saveBtn = document.getElementById("kagura-capture-save");
    var closeBtn = document.getElementById("kagura-capture-close");
    if (saveBtn) saveBtn.addEventListener("click", function () {
      if (!lastDataUrl) return;
      var a = document.createElement("a");
      a.href = lastDataUrl;
      a.download = "kagurataisen-" + Date.now() + ".png";
      a.click();
    });
    if (closeBtn) closeBtn.addEventListener("click", function () {
      preview.classList.remove("show");
    });
    preview.addEventListener("click", function (e) {
      if (e.target === preview) preview.classList.remove("show");
    });
  }

  window.addEventListener("message", function (ev) {
    var data = ev.data;
    if (!data || data.source !== "feudal-kagura-capture" || data.type !== "request") return;
    var requestId = data.requestId;
    var rect = data.rect;
    runCapture(rect).then(function (dataUrl) {
      if (frame && frame.contentWindow) {
        frame.contentWindow.postMessage({
          source: "feudal-kagura-capture",
          type: "result",
          requestId: requestId,
          ok: true,
          dataUrl: dataUrl
        }, "*");
      }
    }).catch(function (err) {
      if (frame && frame.contentWindow) {
        frame.contentWindow.postMessage({
          source: "feudal-kagura-capture",
          type: "result",
          requestId: requestId,
          ok: false,
          error: (err && err.message) ? err.message : String(err)
        }, "*");
      }
    });
  });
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
