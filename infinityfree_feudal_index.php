<?php
/**
 * feudal.ifree.page -> 本机 Vite/Feudal 穿透地址
 *
 * 优先 GitHub Gist latest.json，其次同目录 latest.json，最后本地缓存 / fallback。
 * 跳转前服务端探测隧道；失败或 ?reconnect=1 时展示「续连」页（不自动重开）。
 */
declare(strict_types=1);

$gistId = '23062ac03eb13fccda5fdf845ec27258';
$gistUser = 'feudal1';
$fallbackUrl = '';
$localLatest = __DIR__ . '/latest.json';
$cacheFile = __DIR__ . '/feudal-url-cache.json';
$webhookFile = __DIR__ . '/reconnect-webhook.json';
$cacheMaxAgeSeconds = 300;
$probeTimeoutSeconds = 7;

header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');

function isValidTunnelUrl(?string $url): bool
{
    if (!$url) {
        return false;
    }
    return (strpos($url, 'http://') === 0 || strpos($url, 'https://') === 0)
        && filter_var($url, FILTER_VALIDATE_URL) !== false;
}

function readUrlFromFile(string $path, int $maxAge = 0): ?string
{
    if (!file_exists($path)) {
        return null;
    }
    $data = json_decode((string) file_get_contents($path), true);
    if (!is_array($data) || empty($data['url'])) {
        return null;
    }
    if ($maxAge > 0 && !empty($data['updatedAt']) && (time() - (int)$data['updatedAt']) > $maxAge) {
        return null;
    }
    return is_string($data['url']) ? $data['url'] : null;
}

function writeUrlToCache(string $cacheFile, string $url): void
{
    @file_put_contents($cacheFile, json_encode([
        'url' => $url,
        'updatedAt' => time(),
    ], JSON_UNESCAPED_SLASHES));
}

function fetchUrlFromGistRaw(string $gistUser, string $gistId): ?string
{
    if ($gistUser === '' || $gistId === '') {
        return null;
    }
    $rawUrl = 'https://gist.githubusercontent.com/' . rawurlencode($gistUser) . '/' . rawurlencode($gistId) . '/raw/latest.json?t=' . time();
    $ctx = stream_context_create([
        'http' => [
            'timeout' => 8,
            'user_agent' => 'feudal-ifree-redirect/1.1',
            'ignore_errors' => true,
        ],
    ]);
    $resp = @file_get_contents($rawUrl, false, $ctx);
    if ($resp === false) {
        return null;
    }
    $inner = json_decode($resp, true);
    return is_array($inner) && !empty($inner['url']) && is_string($inner['url']) ? $inner['url'] : null;
}

function readWebhookUrl(string $webhookFile): string
{
    $fromGet = isset($_GET['webhook']) ? trim((string)$_GET['webhook']) : '';
    if ($fromGet !== '' && preg_match('#^https://#i', $fromGet)) {
        return $fromGet;
    }
    $fromEnv = getenv('FEUDAL_RECONNECT_WEBHOOK');
    if (is_string($fromEnv) && preg_match('#^https://#i', trim($fromEnv))) {
        return trim($fromEnv);
    }
    if (!file_exists($webhookFile)) {
        return '';
    }
    $data = json_decode((string) file_get_contents($webhookFile), true);
    if (!is_array($data) || empty($data['url']) || !is_string($data['url'])) {
        return '';
    }
    $url = trim($data['url']);
    return preg_match('#^https://#i', $url) ? $url : '';
}

/**
 * Probe tunnel URL. OK = HTTP 2xx/3xx, non-empty body, not an obvious hard failure page.
 * Sends skip_zrok_interstitial so zrok warning HTML is usually skipped; if interstitial
 * still appears, treat as soft-OK when status is 200 (browser can click through).
 */
function probeTunnel(string $url, int $timeoutSeconds): bool
{
    $probeUrl = rtrim($url, '/') . '/';
    $headers = [
        'User-Agent: feudal-ifree-probe/1.1',
        'Accept: text/html,application/json,*/*',
        'skip_zrok_interstitial: true',
    ];
    $body = false;
    $status = 0;

    if (function_exists('curl_init')) {
        $ch = curl_init($probeUrl);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_MAXREDIRS => 3,
            CURLOPT_CONNECTTIMEOUT => $timeoutSeconds,
            CURLOPT_TIMEOUT => $timeoutSeconds,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_USERAGENT => 'feudal-ifree-probe/1.1',
        ]);
        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        if ($body === false) {
            return false;
        }
    } else {
        $ctx = stream_context_create([
            'http' => [
                'method' => 'GET',
                'timeout' => $timeoutSeconds,
                'header' => implode("\r\n", $headers) . "\r\n",
                'ignore_errors' => true,
                'follow_location' => 1,
            ],
            'ssl' => [
                'verify_peer' => true,
                'verify_peer_name' => true,
            ],
        ]);
        $body = @file_get_contents($probeUrl, false, $ctx);
        if (isset($http_response_header) && is_array($http_response_header)) {
            foreach ($http_response_header as $line) {
                if (preg_match('#^HTTP/\S+\s+(\d+)#', $line, $m)) {
                    $status = (int) $m[1];
                }
            }
        }
        if ($body === false) {
            return false;
        }
    }

    if ($status > 0 && ($status < 200 || $status >= 400)) {
        return false;
    }
    $trim = trim((string) $body);
    if ($trim === '') {
        return false;
    }
    // Hard failure pages
    if (preg_match('/ERR_NGROK_|tunnel.*not found|502 Bad Gateway|503 Service|connection refused/i', $trim)) {
        return false;
    }
    // Pure zrok interstitial with no real app shell — still allow 200 so user can click Visit Share;
    // only reject if body is tiny and clearly only the warning chrome.
    $looksInterstitialOnly = (stripos($trim, 'zrok') !== false)
        && (stripos($trim, 'Visit Share') !== false || stripos($trim, 'interstitial') !== false)
        && (stripos($trim, 'root-main') === false)
        && (stripos($trim, 'id="root"') === false)
        && strlen($trim) < 8000;
    if ($looksInterstitialOnly && $status >= 200 && $status < 400) {
        // Treat as reachable endpoint (tunnel up; interstitial is expected once).
        return true;
    }
    return $status === 0 || ($status >= 200 && $status < 400);
}

function showError(string $msg, int $code): void
{
    http_response_code($code);
    echo '<!doctype html><meta charset="utf-8"><title>feudal.ifree.page</title>';
    echo '<style>body{font:14px/1.6 sans-serif;color:#333;max-width:560px;margin:60px auto;padding:0 20px;}h2{color:#c0392b;}</style>';
    echo '<h2>暂时跳不过去</h2><p>' . htmlspecialchars($msg, ENT_QUOTES, 'UTF-8') . '</p>';
}

function showReconnectPage(string $webhookUrl, string $currentUrl, string $pathQuery, string $gistUser, string $gistId): void
{
    http_response_code(200);
    $hasWebhook = $webhookUrl !== '';
    $webhookJs = $hasWebhook ? json_encode($webhookUrl, JSON_UNESCAPED_SLASHES) : '""';
    $currentJs = json_encode($currentUrl, JSON_UNESCAPED_SLASHES);
    $pathJs = json_encode($pathQuery, JSON_UNESCAPED_SLASHES);
    $gistRaw = 'https://gist.githubusercontent.com/' . rawurlencode($gistUser) . '/' . rawurlencode($gistId) . '/raw/latest.json';
    $gistJs = json_encode($gistRaw, JSON_UNESCAPED_SLASHES);
    $refreshHref = './';
    if ($pathQuery !== '') {
        $refreshHref .= '?path=' . rawurlencode($pathQuery);
    }
    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">';
    echo '<meta name="viewport" content="width=device-width,initial-scale=1">';
    echo '<title>隧道连不上 · feudal.ifree.page</title>';
    echo '<style>
body{font:16px/1.55 system-ui,sans-serif;background:#0f1419;color:#e7ecf1;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}
.card{max-width:440px;width:100%;background:#1a222c;border:1px solid #2c3846;border-radius:16px;padding:28px 24px;box-shadow:0 12px 40px rgba(0,0,0,.35)}
h1{font-size:1.35rem;margin:0 0 8px;font-weight:650}
.sub{color:#9aa7b5;margin:0 0 22px;font-size:.95rem}
.btn{display:block;width:100%;box-sizing:border-box;border:0;border-radius:12px;padding:16px 18px;font-size:1.1rem;font-weight:650;cursor:pointer;background:#3d8bfd;color:#fff}
.btn:disabled{opacity:.45;cursor:not-allowed;background:#4a5563}
.btn:not(:disabled):active{transform:scale(.98)}
.status{margin-top:16px;min-height:1.4em;color:#b8c4d0;font-size:.95rem}
.warn{color:#f0b429;margin:0 0 16px;font-size:.9rem}
.links{margin-top:20px;display:flex;gap:14px;flex-wrap:wrap}
.links a{color:#7eb6ff;text-decoration:none;font-size:.9rem}
.links a:hover{text-decoration:underline}
code{font-size:.8rem;word-break:break-all;color:#8b9aab}
</style></head><body><div class="card">';
    echo '<h1>隧道连不上</h1>';
    echo '<p class="sub">公网穿透暂时不可用。点下面按钮手动续连（不会自动重开）。</p>';
    if (!$hasWebhook) {
        echo '<p class="warn">请先在 Grok Bot 里配置续连 webhook（或聊天说「续连」）</p>';
    }
    echo '<button type="button" class="btn" id="btn" ' . ($hasWebhook ? '' : 'disabled') . '>';
    echo $hasWebhook ? '点击续连' : '请先配置续连 webhook';
    echo '</button>';
    echo '<p class="status" id="status"></p>';
    if ($currentUrl !== '') {
        echo '<p class="sub">上次地址：<code>' . htmlspecialchars($currentUrl, ENT_QUOTES, 'UTF-8') . '</code></p>';
    }
    echo '<div class="links">';
    echo '<a href="' . htmlspecialchars($refreshHref, ENT_QUOTES, 'UTF-8') . '">刷新探测</a>';
    echo '<a href="?reconnect=1' . ($pathQuery !== '' ? '&path=' . rawurlencode($pathQuery) : '') . '">强制续连页</a>';
    echo '</div></div>';
    echo '<script>
(function(){
  var webhook = ' . $webhookJs . ';
  var currentUrl = ' . $currentJs . ';
  var pathQ = ' . $pathJs . ';
  var gistRaw = ' . $gistJs . ';
  var btn = document.getElementById("btn");
  var statusEl = document.getElementById("status");
  var polling = false;

  function setStatus(t){ statusEl.textContent = t || ""; }

  function buildTarget(base){
    var u = (base || "").replace(/\\/$/, "");
    if (!u) return "";
    if (pathQ && pathQ.charAt(0) === "/") return u + pathQ;
    return u + "/";
  }

  function probeClient(url){
    return fetch(url, {
      method: "GET",
      mode: "cors",
      cache: "no-store",
      headers: { "skip_zrok_interstitial": "true" }
    }).then(function(r){ return r.ok; }).catch(function(){ return false; });
  }

  function pollUntilUp(prevUrl){
    if (polling) return;
    polling = true;
    var tries = 0;
    function tick(){
      tries++;
      setStatus("正在续连… 等待新地址（" + tries + "）");
      fetch(gistRaw + "?t=" + Date.now(), { cache: "no-store" })
        .then(function(r){ return r.json(); })
        .then(function(data){
          var next = (data && data.url) ? String(data.url) : "";
          if (next && next !== prevUrl) {
            setStatus("已拿到新地址，正在跳转…");
            location.href = buildTarget(next);
            return;
          }
          if (next) {
            return probeClient(buildTarget(next)).then(function(ok){
              if (ok) {
                setStatus("隧道已恢复，正在跳转…");
                location.href = buildTarget(next);
                return;
              }
              if (tries < 60) setTimeout(tick, 3500);
              else setStatus("仍未恢复。可点「刷新探测」，或在聊天里说「续连」。");
            });
          }
          if (tries < 60) setTimeout(tick, 3500);
          else setStatus("仍未恢复。可点「刷新探测」，或在聊天里说「续连」。");
        })
        .catch(function(){
          if (tries < 60) setTimeout(tick, 3500);
          else setStatus("读取状态失败。请稍后刷新，或在聊天里说「续连」。");
        });
    }
    tick();
  }

  btn.addEventListener("click", function(){
    if (!webhook) {
      setStatus("请先在 Grok Bot 里配置续连 webhook（或聊天说「续连」）");
      return;
    }
    btn.disabled = true;
    setStatus("正在续连…");
    // fire-and-forget webhook (CORS may block reading body; that is OK)
    var done = false;
    function afterFire(){
      if (done) return;
      done = true;
      pollUntilUp(currentUrl);
    }
    try {
      fetch(webhook, { method: "POST", mode: "no-cors", cache: "no-store" })
        .then(afterFire).catch(afterFire);
    } catch (e) {
      // image beacon fallback
      var img = new Image();
      img.onload = img.onerror = afterFire;
      img.src = webhook + (webhook.indexOf("?") >= 0 ? "&" : "?") + "t=" + Date.now();
      setTimeout(afterFire, 800);
    }
  });
})();
</script></body></html>';
}

$skipCache = isset($_GET['refresh']) && $_GET['refresh'] === '1';
$forceReconnect = isset($_GET['reconnect']) && $_GET['reconnect'] === '1';
$path = isset($_GET['path']) ? (string)$_GET['path'] : '';

$baseUrl = fetchUrlFromGistRaw($gistUser, $gistId);
if (!$baseUrl) {
    $baseUrl = readUrlFromFile($localLatest, 0);
}
if ($baseUrl && isValidTunnelUrl($baseUrl)) {
    writeUrlToCache($cacheFile, $baseUrl);
} elseif (!$skipCache) {
    $baseUrl = readUrlFromFile($cacheFile, $cacheMaxAgeSeconds);
}
if (!$baseUrl && $fallbackUrl && preg_match('#^https?://#', $fallbackUrl)) {
    $baseUrl = $fallbackUrl;
}

$wantJson = (isset($_GET['format']) && $_GET['format'] === 'json')
    || (isset($_SERVER['HTTP_ACCEPT']) && stripos((string)$_SERVER['HTTP_ACCEPT'], 'application/json') !== false);

if (!$baseUrl || !isValidTunnelUrl($baseUrl)) {
    if ($wantJson) {
        header('Content-Type: application/json; charset=utf-8');
        http_response_code(503);
        echo json_encode(['ok' => false, 'error' => 'no_tunnel_url', 'reconnect' => true], JSON_UNESCAPED_SLASHES);
        exit;
    }
    // No URL at all — still show reconnect page so user can trigger webhook
    showReconnectPage(readWebhookUrl($webhookFile), '', $path, $gistUser, $gistId);
    exit;
}

$target = rtrim($baseUrl, '/') . '/';
if ($path !== '' && $path[0] === '/') {
    $target = rtrim($baseUrl, '/') . $path;
}

$tunnelOk = false;
if (!$forceReconnect) {
    $tunnelOk = probeTunnel($baseUrl, $probeTimeoutSeconds);
}

if ($wantJson) {
    header('Content-Type: application/json; charset=utf-8');
    if ($tunnelOk) {
        echo json_encode(['ok' => true, 'url' => $target], JSON_UNESCAPED_SLASHES);
    } else {
        http_response_code(503);
        echo json_encode([
            'ok' => false,
            'url' => $target,
            'error' => 'tunnel_unreachable',
            'reconnect' => true,
            'reconnectPage' => '/?reconnect=1',
        ], JSON_UNESCAPED_SLASHES);
    }
    exit;
}

if ($tunnelOk) {
    header('Location: ' . $target, true, 302);
    exit;
}

showReconnectPage(readWebhookUrl($webhookFile), rtrim($baseUrl, '/'), $path, $gistUser, $gistId);
exit;
