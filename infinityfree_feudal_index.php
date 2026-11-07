<?php
/**
 * feudal.ifree.page -> Tailscale 组网地址（仅 Tailscale 组网）
 *
 * 优先 GitHub Gist latest.json，其次同目录 latest.json，最后本地缓存。
 * httpsUrl（MagicDNS HTTPS）优先主按钮；httpUrl 为 HTTP 组网备用；Gist 的 url/tailscaleUrl 在有 HTTPS 时也写 HTTPS（兼容旧 PHP）。
 * ?reconnect=1 展示组网续连页；?go=mesh 一键组网。
 * latest.json 含 meshOk/checkedAt，页面醒目显示连通状态并每 20s 刷新。
 */
declare(strict_types=1);

$gistId = '23062ac03eb13fccda5fdf845ec27258';
$gistUser = 'feudal1';
$fallbackUrl = '';
$localLatest = __DIR__ . '/latest.json';
$cacheFile = __DIR__ . '/feudal-url-cache.json';
$webhookFile = __DIR__ . '/reconnect-webhook.json';
$cacheMaxAgeSeconds = 300;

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

function looksLikeMeshUrl(string $url): bool
{
    $host = strtolower((string) (parse_url($url, PHP_URL_HOST) ?: ''));
    if ($host === '') {
        return false;
    }
    if (str_ends_with($host, '.ts.net')) {
        return true;
    }
    // Tailscale CGNAT 100.64.0.0/10
    if (preg_match('/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./', $host)) {
        return true;
    }
    return false;
}

/** Prefer HTTPS MagicDNS (.ts.net) from latest.json. */
function pickHttpsUrl(?array $data): ?string
{
    if (!$data) {
        return null;
    }
    foreach (['httpsUrl', 'url', 'tailscaleUrl'] as $key) {
        if (empty($data[$key]) || !is_string($data[$key])) {
            continue;
        }
        $u = rtrim($data[$key], '/');
        if (!isValidTunnelUrl($u) || stripos($u, 'https://') !== 0) {
            continue;
        }
        $host = strtolower((string) (parse_url($u, PHP_URL_HOST) ?: ''));
        if (str_ends_with($host, '.ts.net')) {
            return $u;
        }
    }
    return null;
}

/** Prefer HTTP CGNAT mesh IP from latest.json (backup when no MagicDNS). */
function pickHttpMeshUrl(?array $data): ?string
{
    if (!$data) {
        return null;
    }
    foreach (['httpUrl', 'tailscaleUrl', 'url'] as $key) {
        if (empty($data[$key]) || !is_string($data[$key])) {
            continue;
        }
        $u = rtrim($data[$key], '/');
        if (!isValidTunnelUrl($u) || stripos($u, 'http://') !== 0) {
            continue;
        }
        if (looksLikeMeshUrl($u)) {
            return $u;
        }
    }
    return null;
}

/** Prefer primary open target: HTTPS MagicDNS, else HTTP mesh. */
function pickMeshUrl(?array $data): ?string
{
    $https = pickHttpsUrl($data);
    if ($https) {
        return $https;
    }
    $http = pickHttpMeshUrl($data);
    if ($http) {
        return $http;
    }
    if (!$data) {
        return null;
    }
    foreach (['httpsUrl', 'tailscaleUrl', 'url'] as $key) {
        if (empty($data[$key]) || !is_string($data[$key])) {
            continue;
        }
        $u = rtrim($data[$key], '/');
        if (isValidTunnelUrl($u)) {
            return $u;
        }
    }
    return null;
}

/** @return array{url:?string,httpsUrl:?string,httpUrl:?string,updatedAt:?int,meshOk:?bool,checkedAt:?string}|null */
function readLatestFromFile(string $path, int $maxAge = 0): ?array
{
    if (!file_exists($path)) {
        return null;
    }
    $data = json_decode((string) file_get_contents($path), true);
    if (!is_array($data)) {
        return null;
    }
    if ($maxAge > 0 && !empty($data['updatedAt']) && (time() - (int)$data['updatedAt']) > $maxAge) {
        return null;
    }
    $https = pickHttpsUrl($data);
    $http = pickHttpMeshUrl($data);
    $mesh = pickMeshUrl($data);
    if (!$mesh) {
        return null;
    }
    $meshOk = null;
    if (array_key_exists('meshOk', $data)) {
        $meshOk = (bool) $data['meshOk'];
    }
    $checkedAt = null;
    if (!empty($data['checkedAt']) && is_string($data['checkedAt'])) {
        $checkedAt = $data['checkedAt'];
    }
    return [
        'url' => $mesh,
        'httpsUrl' => $https,
        'httpUrl' => $http,
        'updatedAt' => isset($data['updatedAt']) ? (int)$data['updatedAt'] : null,
        'meshOk' => $meshOk,
        'checkedAt' => $checkedAt,
    ];
}

function writeUrlToCache(string $cacheFile, string $primaryUrl, ?string $httpsUrl = null, ?string $httpUrl = null): void
{
    $http = $httpUrl ?: ((stripos($primaryUrl, 'http://') === 0) ? $primaryUrl : null);
    $https = $httpsUrl ?: ((stripos($primaryUrl, 'https://') === 0) ? $primaryUrl : null);
    $payload = [
        'url' => $http ?: $primaryUrl,
        'tailscaleUrl' => $http ?: $primaryUrl,
        'updatedAt' => time(),
    ];
    if ($https) {
        $payload['httpsUrl'] = $https;
    }
    @file_put_contents($cacheFile, json_encode($payload, JSON_UNESCAPED_SLASHES));
}

/** @return array{url:?string,httpsUrl:?string,httpUrl:?string,meshOk:?bool,checkedAt:?string}|null */
function fetchLatestFromGistRaw(string $gistUser, string $gistId): ?array
{
    if ($gistUser === '' || $gistId === '') {
        return null;
    }
    $rawUrl = 'https://gist.githubusercontent.com/' . rawurlencode($gistUser) . '/' . rawurlencode($gistId) . '/raw/latest.json?t=' . time();
    $ctx = stream_context_create([
        'http' => [
            'timeout' => 8,
            'user_agent' => 'feudal-ifree-redirect/2.2-mesh-status',
            'ignore_errors' => true,
        ],
    ]);
    $resp = @file_get_contents($rawUrl, false, $ctx);
    if ($resp === false) {
        return null;
    }
    $inner = json_decode($resp, true);
    if (!is_array($inner)) {
        return null;
    }
    $https = pickHttpsUrl($inner);
    $http = pickHttpMeshUrl($inner);
    $mesh = pickMeshUrl($inner);
    if (!$mesh) {
        return null;
    }
    $meshOk = null;
    if (array_key_exists('meshOk', $inner)) {
        $meshOk = (bool) $inner['meshOk'];
    }
    $checkedAt = null;
    if (!empty($inner['checkedAt']) && is_string($inner['checkedAt'])) {
        $checkedAt = $inner['checkedAt'];
    }
    return [
        'url' => $mesh,
        'httpsUrl' => $https,
        'httpUrl' => $http,
        'meshOk' => $meshOk,
        'checkedAt' => $checkedAt,
    ];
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

function buildPathTarget(string $baseUrl, string $pathQuery): string
{
    $base = rtrim($baseUrl, '/');
    if ($pathQuery !== '' && $pathQuery[0] === '/') {
        return $base . $pathQuery;
    }
    return $base . '/';
}

/** Tiny HTML that JS-navigates (for http:// Tailscale targets from HTTPS host). */
function showJsNavigate(string $url, string $label): void
{
    http_response_code(200);
    header('Content-Type: text/html; charset=utf-8');
    $js = json_encode($url, JSON_UNESCAPED_SLASHES);
    $safe = htmlspecialchars($url, ENT_QUOTES, 'UTF-8');
    $lab = htmlspecialchars($label, ENT_QUOTES, 'UTF-8');
    echo '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">';
    echo '<meta name="viewport" content="width=device-width,initial-scale=1">';
    echo '<title>' . $lab . '</title></head><body style="font:16px system-ui;padding:24px;background:#0f1419;color:#e7ecf1">';
    echo '<p>' . $lab . '…</p><p><a style="color:#7eb6ff" href="' . $safe . '">' . $safe . '</a></p>';
    echo '<script>location.href=' . $js . ';</script></body></html>';
}

function showMeshPage(string $webhookUrl, string $meshUrl, string $pathQuery, string $gistUser, string $gistId, bool $forceReconnect, string $httpsUrl = '', string $httpUrl = '', ?bool $meshOk = null, string $checkedAt = ''): void
{
    http_response_code(200);
    $hasWebhook = $webhookUrl !== '';
    $hasHttps = $httpsUrl !== '' && isValidTunnelUrl($httpsUrl);
    $hasHttp = $httpUrl !== '' && isValidTunnelUrl($httpUrl);
    if ($hasHttps) {
        $meshUrl = $httpsUrl;
    } elseif ($hasHttp) {
        $meshUrl = $httpUrl;
    }
    $hasMesh = $meshUrl !== '' && isValidTunnelUrl($meshUrl);
    $webhookJs = $hasWebhook ? json_encode($webhookUrl, JSON_UNESCAPED_SLASHES) : '""';
    $meshJs = json_encode($hasMesh ? $meshUrl : '', JSON_UNESCAPED_SLASHES);
    $httpsJs = json_encode($hasHttps ? $httpsUrl : '', JSON_UNESCAPED_SLASHES);
    $httpJs = json_encode($hasHttp ? $httpUrl : '', JSON_UNESCAPED_SLASHES);
    $pathJs = json_encode($pathQuery, JSON_UNESCAPED_SLASHES);
    $gistRaw = 'https://gist.githubusercontent.com/' . rawurlencode($gistUser) . '/' . rawurlencode($gistId) . '/raw/latest.json';
    $gistJs = json_encode($gistRaw, JSON_UNESCAPED_SLASHES);
    $localLatestJs = json_encode('./latest.json', JSON_UNESCAPED_SLASHES);
    $meshOkJs = $meshOk === null ? 'null' : ($meshOk ? 'true' : 'false');
    $checkedJs = json_encode($checkedAt, JSON_UNESCAPED_SLASHES);
    $refreshHref = './';
    if ($pathQuery !== '') {
        $refreshHref .= '?path=' . rawurlencode($pathQuery);
    }
    $pageTitle = $forceReconnect ? '组网续连 · feudal.ifree.page' : '打开组网 · feudal.ifree.page';
    // Only auto-open when we know mesh is up (or unknown legacy without meshOk). Never when meshOk=false.
    $autoOpen = (!$forceReconnect && $hasMesh && $meshOk !== false) ? 'true' : 'false';
    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">';
    echo '<meta name="viewport" content="width=device-width,initial-scale=1">';
    echo '<title>' . htmlspecialchars($pageTitle, ENT_QUOTES, 'UTF-8') . '</title>';
    echo '<style>
body{font:16px/1.55 system-ui,sans-serif;background:#0f1419;color:#e7ecf1;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}
.card{max-width:440px;width:100%;background:#1a222c;border:1px solid #2c3846;border-radius:16px;padding:28px 24px;box-shadow:0 12px 40px rgba(0,0,0,.35)}
h1{font-size:1.35rem;margin:0 0 8px;font-weight:650}
.sub{color:#9aa7b5;margin:0 0 16px;font-size:.95rem}
.hint{color:#9aa7b5;margin:0 0 18px;font-size:.88rem}
.btn{display:block;width:100%;box-sizing:border-box;border:0;border-radius:12px;padding:16px 18px;font-size:1.05rem;font-weight:650;cursor:pointer;background:#12b886;color:#fff;margin:0 0 10px}
.btn.secondary{background:#2c3846;color:#e7ecf1;border:1px solid #3d4f63}
.btn:disabled{opacity:.45;cursor:not-allowed;background:#4a5563}
.btn:not(:disabled):active{transform:scale(.98)}
.mesh-state{margin:0 0 16px;padding:14px 16px;border-radius:12px;border:1px solid #3d4f63;background:#141b22;font-size:1.02rem;font-weight:650;line-height:1.45}
.mesh-state .detail{display:block;margin-top:4px;font-size:.82rem;font-weight:500;opacity:.9}
.mesh-state.checking{color:#c5d0db;border-color:#3d4f63}
.mesh-state.up{color:#0b3d2e;background:#b8f0d4;border-color:#5ddea8}
.mesh-state.down{color:#5c1a1a;background:#f5c2c2;border-color:#e07a7a}
.mesh-state.stale{color:#4a3b12;background:#f5e6b8;border-color:#e0c35c}
.status{margin-top:12px;min-height:1.4em;color:#e7ecf1;font-size:1.02rem;font-weight:650;padding:10px 12px;border-radius:10px;background:#141b22;border:1px solid #3d4f63}
.ok{color:#5ddea8}
.links{margin-top:18px;display:flex;gap:14px;flex-wrap:wrap}
.links a{color:#7eb6ff;text-decoration:none;font-size:.9rem}
.links a:hover{text-decoration:underline}
code{font-size:.8rem;word-break:break-all;color:#8b9aab}
</style></head><body><div class="card">';
    echo '<h1>' . ($forceReconnect ? '组网续连' : '打开组网地址') . '</h1>';
    echo '<p class="sub">仅 Tailscale 组网。请先在手机打开 Tailscale 并登录同一账号。</p>';
    echo '<div class="mesh-state checking" id="meshState" role="status" aria-live="polite">检测组网状态中…<span class="detail" id="meshStateDetail"></span></div>';
    if ($hasMesh) {
        echo '<button type="button" class="btn" id="btnTailscale">打开组网地址</button>';
        if ($hasHttps) {
            echo '<p class="hint">主入口为 HTTPS（需手机 Tailscale 打开 <strong>MagicDNS</strong>）。无 MagicDNS 时用下面 HTTP 备用。</p>';
            echo '<p class="sub">HTTPS：<code>' . htmlspecialchars($httpsUrl, ENT_QUOTES, 'UTF-8') . '</code></p>';
            if ($hasHttp) {
                echo '<button type="button" class="btn secondary" id="btnHttpBackup">HTTP 备用</button>';
                echo '<p class="sub">HTTP 备用：<code>' . htmlspecialchars($httpUrl, ENT_QUOTES, 'UTF-8') . '</code></p>';
            }
        } else {
            echo '<p class="hint">需手机 Tailscale 已登录同一账号并打开开关。</p>';
            echo '<p class="sub">组网地址：<code>' . htmlspecialchars($meshUrl, ENT_QUOTES, 'UTF-8') . '</code></p>';
        }
    } else {
        echo '<p class="hint">暂无组网地址。请在聊天说「续连」，或点下面刷新。</p>';
    }
    if ($hasWebhook) {
        echo '<button type="button" class="btn secondary" id="btnReconnect">点击续连</button>';
        echo '<form id="reconnectForm" method="post" action="./reconnect-fire.php" target="_blank" style="margin:0 0 10px">';
        echo '<button type="submit" class="btn secondary" id="btnReconnectForm">续连（表单备用·新标签）</button>';
        echo '</form>';
        echo '<p class="hint" id="reconnectHint">点「点击续连」后应弹出提示。若没弹窗，再用「表单备用」；仍不行就在聊天说「续连」。</p>';
    }
    echo '<p class="status" id="status"></p>';
    // APK 下载：优先 apk/ 下带版本号的最新包（kaoyan-v1.11.apk / feudal3d-v1.4.apk），没有则回退固定名
    $apkLatest = [];
    foreach (glob(__DIR__ . '/apk/*.apk') ?: [] as $apkFile) {
        $bn = basename($apkFile);
        if (preg_match('/^(kaoyan|feudal3d)-v(\d+(?:\.\d+){1,2})\.apk$/', $bn, $m)) {
            $key = $m[1];
            if (!isset($apkLatest[$key]) || version_compare($m[2], $apkLatest[$key][1], '>')) {
                $apkLatest[$key] = ['/apk/' . $bn, $m[2]];
            }
        }
    }
    $feudal3dApk = $apkLatest['feudal3d'] ?? ['/apk/feudal3d.apk', ''];
    $kaoyanApk = $apkLatest['kaoyan'] ?? ['/apk/kaoyan.apk', ''];
    echo '<div class="links">';
    echo '<a href="' . htmlspecialchars($refreshHref, ENT_QUOTES, 'UTF-8') . '" id="linkRefresh">刷新</a>';
    echo '<a href="?reconnect=1' . ($pathQuery !== '' ? '&path=' . rawurlencode($pathQuery) : '') . '">强制续连页</a>';
    echo '<a href="' . htmlspecialchars($feudal3dApk[0], ENT_QUOTES, 'UTF-8') . '">Feudal3D 安卓 APK' . ($feudal3dApk[1] !== '' ? ' v' . $feudal3dApk[1] : '') . ' 下载</a>';
    echo '<a href="' . htmlspecialchars($kaoyanApk[0], ENT_QUOTES, 'UTF-8') . '">考研数学 安卓 APK' . ($kaoyanApk[1] !== '' ? ' v' . $kaoyanApk[1] : '') . ' 下载</a>';
    echo '</div></div>';
    echo '<script>
(function(){
  var webhook = ' . $webhookJs . ';
  var meshUrl = ' . $meshJs . ';
  var httpsUrl = ' . $httpsJs . ';
  var httpUrl = ' . $httpJs . ';
  var pathQ = ' . $pathJs . ';
  var gistRaw = ' . $gistJs . ';
  var localLatest = ' . $localLatestJs . ';
  var initialMeshOk = ' . $meshOkJs . ';
  var initialCheckedAt = ' . $checkedJs . ';
  var autoOpen = ' . $autoOpen . ';
  var btnTailscale = document.getElementById("btnTailscale");
  var btnHttpBackup = document.getElementById("btnHttpBackup");
  var btnReconnect = document.getElementById("btnReconnect");
  var statusEl = document.getElementById("status");
  var meshStateEl = document.getElementById("meshState");
  var meshDetailEl = document.getElementById("meshStateDetail");
  var polling = false;
  var STALE_MS = 20 * 60 * 1000;
  var lastMeshOk = initialMeshOk;
  var lastCheckedAt = initialCheckedAt || "";

  function setStatus(t, ok){
    statusEl.textContent = t || "";
    statusEl.className = "status" + (ok ? " ok" : "");
  }

  function formatChecked(s){
    if (!s) return "";
    // Prefer Asia/Shanghai readable: 2026-10-27T13:43:13+08:00 -> 2026-10-27 13:43:13
    var m = String(s).match(/^(\\d{4}-\\d{2}-\\d{2})[T ](\\d{2}:\\d{2}:\\d{2})/);
    if (m) return m[1] + " " + m[2] + "（上海时区）";
    try {
      var d = new Date(s);
      if (!isNaN(d.getTime())) {
        return d.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) + "（上海时区）";
      }
    } catch (e) {}
    return String(s);
  }

  function checkedAgeMs(s){
    if (!s) return null;
    var t = Date.parse(s);
    if (isNaN(t)) return null;
    return Date.now() - t;
  }

  function renderMeshState(meshOk, checkedAt, source){
    lastMeshOk = (typeof meshOk === "boolean") ? meshOk : null;
    lastCheckedAt = checkedAt || lastCheckedAt || "";
    var age = checkedAgeMs(lastCheckedAt);
    var stale = age !== null && age > STALE_MS;
    var label, cls, tip;
    if (meshOk === true && !stale) {
      cls = "up";
      label = "组网已连通";
      tip = "可直接点「打开组网地址」。检测时间：" + (formatChecked(lastCheckedAt) || "刚刚");
    } else if (meshOk === false) {
      cls = "down";
      label = "组网未连通";
      tip = "请点「点击续连」，或聊天说「续连」。" + (lastCheckedAt ? "检测时间：" + formatChecked(lastCheckedAt) : "");
    } else if (stale) {
      cls = "stale";
      label = "组网状态超时";
      tip = "上次检测过久，建议点「点击续连」再开。" + (lastCheckedAt ? "检测时间：" + formatChecked(lastCheckedAt) : "");
    } else if (meshOk === true && stale) {
      cls = "stale";
      label = "组网状态超时";
      tip = "上次显示已连通，但检测过久。建议点「点击续连」。检测时间：" + formatChecked(lastCheckedAt);
    } else {
      cls = "checking";
      label = "检测组网状态中…";
      tip = source ? ("来源：" + source) : "正在读取 Gist / latest.json";
    }
    meshStateEl.className = "mesh-state " + cls;
    while (meshStateEl.firstChild) meshStateEl.removeChild(meshStateEl.firstChild);
    meshStateEl.appendChild(document.createTextNode(label));
    var detail = document.createElement("span");
    detail.className = "detail";
    detail.id = "meshStateDetail";
    detail.textContent = tip;
    meshStateEl.appendChild(detail);
    meshDetailEl = detail;
  }

  function applyLatest(data, source){
    if (!data || typeof data !== "object") return false;
    var nextHttps = "";
    var nextHttp = "";
    if (data.httpsUrl) nextHttps = String(data.httpsUrl).replace(/\\/$/, "");
    if (data.httpUrl) nextHttp = String(data.httpUrl).replace(/\\/$/, "");
    else if (data.tailscaleUrl && String(data.tailscaleUrl).indexOf("http://") === 0) nextHttp = String(data.tailscaleUrl).replace(/\\/$/, "");
    else if (data.url && String(data.url).indexOf("http://") === 0) nextHttp = String(data.url).replace(/\\/$/, "");
    if (nextHttps) { httpsUrl = nextHttps; meshUrl = nextHttps; }
    if (nextHttp) { httpUrl = nextHttp; if (!httpsUrl) meshUrl = nextHttp; }
    if (!meshUrl && data.url) meshUrl = String(data.url).replace(/\\/$/, "");
    if (btnTailscale && meshUrl) btnTailscale.style.display = "";
    var ok = (typeof data.meshOk === "boolean") ? data.meshOk : null;
    var checked = data.checkedAt ? String(data.checkedAt) : "";
    renderMeshState(ok, checked, source);
    return true;
  }

  function fetchStatus(){
    // Prefer本站 latest.json: Gist raw CDN often sticks on an old checkedAt for hours.
    var urls = [localLatest + "?t=" + Date.now(), gistRaw + "?t=" + Date.now()];
    var i = 0;
    function tryNext(){
      if (i >= urls.length) {
        if (lastMeshOk === null) renderMeshState(null, lastCheckedAt, "读取失败");
        return;
      }
      var u = urls[i++];
      fetch(u, { cache: "no-store" })
        .then(function(r){ if (!r.ok) throw new Error("http "+r.status); return r.json(); })
        .then(function(data){ if (!applyLatest(data, u.indexOf("gist") >= 0 ? "Gist" : "本站 latest.json")) tryNext(); })
        .catch(function(){ tryNext(); });
    }
    tryNext();
  }

  function buildTarget(base){
    var u = (base || "").replace(/\\/$/, "");
    if (!u) return "";
    if (pathQ && pathQ.charAt(0) === "/") return u + pathQ;
    return u + "/";
  }

  function openMesh(preferHttp){
    var base = preferHttp ? (httpUrl || meshUrl) : (httpsUrl || meshUrl || httpUrl);
    if (!base) {
      setStatus("没有组网地址。请确认手机 Tailscale 已开，或聊天说「续连」。");
      return;
    }
    var target = buildTarget(base);
    // Keep mesh-state banner; only put progress in #status
    if (preferHttp) {
      setStatus("正在打开 HTTP 备用（无需 MagicDNS）…");
    } else if (httpsUrl && base === httpsUrl) {
      setStatus("正在打开 HTTPS 组网（需 Tailscale + MagicDNS）…");
    } else {
      setStatus("正在打开组网地址（需 Tailscale 已登录同一账号）…");
    }
    location.href = target;
  }

  function pollUntilUp(prevUrl){
    if (polling) return;
    polling = true;
    var tries = 0;
    function tick(){
      tries++;
      setStatus("正在续连… 等待组网地址（" + tries + "）");
      fetch(gistRaw + "?t=" + Date.now(), { cache: "no-store" })
        .then(function(r){ return r.json(); })
        .then(function(data){
          applyLatest(data, "Gist");
          var nextHttps = httpsUrl;
          var nextHttp = httpUrl;
          var next = nextHttps || nextHttp || (data && data.url ? String(data.url).replace(/\\/$/, "") : "");
          var okNow = (typeof data.meshOk === "boolean") ? data.meshOk : true;
          if (next && okNow) {
            if (next !== prevUrl || tries >= 2) {
              setStatus("组网已恢复，可点「打开组网地址」。", true);
              polling = false;
              return;
            }
          }
          if (tries < 60) setTimeout(tick, 3500);
          else { setStatus("仍未恢复。可点「打开组网地址」，或聊天说「续连」。"); polling = false; }
        })
        .catch(function(){
          if (tries < 60) setTimeout(tick, 3500);
          else { setStatus("读取状态失败。请稍后刷新，或聊天说「续连」。"); polling = false; }
        });
    }
    tick();
  }

  if (btnTailscale) {
    btnTailscale.addEventListener("click", function(){ openMesh(false); });
  }
  if (btnHttpBackup) {
    btnHttpBackup.addEventListener("click", function(){ openMesh(true); });
  }

  if (btnReconnect) {
    btnReconnect.addEventListener("click", function(){
      if (btnReconnect.dataset.busy === "1") return;
      btnReconnect.dataset.busy = "1";
      btnReconnect.disabled = true;
      var oldLabel = btnReconnect.textContent;
      btnReconnect.textContent = "续连中…";
      setStatus("正在触发续连…（约数秒，请稍候）");
      renderMeshState(null, lastCheckedAt, "续连中");
      var fireUrl = "./reconnect-fire.php";
      var ctrl = (typeof AbortController !== "undefined") ? new AbortController() : null;
      var to = setTimeout(function(){ try { if (ctrl) ctrl.abort(); } catch (e) {} }, 15000);
      var opts = {
        method: "POST",
        cache: "no-store",
        headers: { "Accept": "application/json", "Content-Type": "application/json" },
        body: "{}"
      };
      if (ctrl) opts.signal = ctrl.signal;
      fetch(fireUrl, opts)
        .then(function(r){
          return r.text().then(function(txt){
            var data = null;
            try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
            if (!data) {
              data = { ok: false, message: "续连接口返回非 JSON（HTTP " + r.status + "）。可直接在聊天说「续连」。" };
            }
            return { http: r.status, data: data };
          });
        })
        .then(function(res){
          clearTimeout(to);
          var data = res.data || {};
          if (data.ok) {
            btnReconnect.textContent = "已触发";
            setStatus((data.message || "已触发续连") + " 正在等待组网恢复…", true);
            try { alert("已触发续连。请保持手机 Tailscale 打开；组网恢复后点「打开组网地址」。"); } catch (e) {}
            pollUntilUp(meshUrl);
            setTimeout(function(){
              btnReconnect.dataset.busy = "0";
              btnReconnect.disabled = false;
              btnReconnect.textContent = oldLabel;
            }, 8000);
            return;
          }
          var msg = data.message || ("续连失败（HTTP " + res.http + "）");
          if (data.error === "webhook_key_missing") {
            msg = "缺 webhook 密钥。请直接在聊天说「续连」。";
          } else if (data.error === "upstream_transport" || res.http === 502 || res.http === 0) {
            msg = msg + " 若按钮一直无反馈，请直接在聊天说「续连」。";
          }
          setStatus(msg);
          try { alert(msg); } catch (e) {}
          btnReconnect.dataset.busy = "0";
          btnReconnect.disabled = false;
          btnReconnect.textContent = oldLabel;
          fetchStatus();
        })
        .catch(function(err){
          clearTimeout(to);
          var aborted = err && (err.name === "AbortError" || /abort/i.test(String(err && err.message || err)));
          var msg = aborted
            ? "续连超时（站点可能拦了出站请求）。请直接在聊天说「续连」。"
            : ("续连请求失败：" + (err && err.message ? err.message : String(err)) + "。请直接在聊天说「续连」。");
          setStatus(msg);
          try { alert(msg); } catch (e) {}
          btnReconnect.dataset.busy = "0";
          btnReconnect.disabled = false;
          btnReconnect.textContent = oldLabel;
          fetchStatus();
        });
    });
  }

  // Initial paint from server-side Gist fields, then refresh from network.
  renderMeshState(initialMeshOk, initialCheckedAt, "页面加载");
  fetchStatus();
  setInterval(fetchStatus, 20000);

  if (autoOpen && meshUrl) {
    setStatus(httpsUrl ? "组网已连通，正在打开 HTTPS…" : "组网已连通，正在打开…", true);
    setTimeout(function(){ openMesh(false); }, 600);
  } else if (meshUrl) {
    if (initialMeshOk === false) {
      setStatus("组网未连通：请先点「点击续连」，成功后再打开。");
    } else {
      setStatus(httpsUrl ? "点绿色按钮打开 HTTPS（需 MagicDNS）；或点 HTTP 备用。" : "点绿色按钮打开组网（需已开 Tailscale）。", true);
    }
    if (btnTailscale) btnTailscale.focus();
  }
})();
</script></body></html>';
}

$skipCache = isset($_GET['refresh']) && $_GET['refresh'] === '1';
$forceReconnect = isset($_GET['reconnect']) && $_GET['reconnect'] === '1';
$path = isset($_GET['path']) ? (string)$_GET['path'] : '';
$go = isset($_GET['go']) ? strtolower(trim((string)$_GET['go'])) : '';

// Prefer local latest.json (FTP-updated); Gist raw CDN can lag hours behind API.
$latest = readLatestFromFile($localLatest, 0);
if (!$latest) {
    $latest = fetchLatestFromGistRaw($gistUser, $gistId);
}
$httpsUrl = is_array($latest) ? ($latest['httpsUrl'] ?? null) : null;
$httpUrl = is_array($latest) ? ($latest['httpUrl'] ?? null) : null;
$meshUrl = is_array($latest) ? ($latest['url'] ?? null) : null;
$meshOk = is_array($latest) && array_key_exists('meshOk', $latest) ? $latest['meshOk'] : null;
$checkedAt = is_array($latest) && !empty($latest['checkedAt']) && is_string($latest['checkedAt']) ? $latest['checkedAt'] : '';
if ($meshUrl && isValidTunnelUrl($meshUrl)) {
    writeUrlToCache($cacheFile, $meshUrl, $httpsUrl, $httpUrl);
} elseif (!$skipCache) {
    $cached = readLatestFromFile($cacheFile, $cacheMaxAgeSeconds);
    if ($cached) {
        $meshUrl = $cached['url'];
        if (!$httpsUrl) {
            $httpsUrl = $cached['httpsUrl'] ?? null;
        }
        if (!$httpUrl) {
            $httpUrl = $cached['httpUrl'] ?? null;
        }
        if ($meshOk === null && array_key_exists('meshOk', $cached)) {
            $meshOk = $cached['meshOk'];
        }
        if ($checkedAt === '' && !empty($cached['checkedAt'])) {
            $checkedAt = (string) $cached['checkedAt'];
        }
    }
}
if (!$meshUrl && $fallbackUrl && preg_match('#^https?://#', $fallbackUrl)) {
    $meshUrl = $fallbackUrl;
}
if (!$meshUrl) {
    $meshUrl = '';
}
if (!$httpsUrl) {
    $httpsUrl = '';
}
if (!$httpUrl) {
    $httpUrl = '';
}
if (!$checkedAt) {
    $checkedAt = '';
}
if ($httpsUrl !== '' && isValidTunnelUrl($httpsUrl)) {
    $meshUrl = $httpsUrl;
} elseif ($httpUrl !== '' && isValidTunnelUrl($httpUrl)) {
    $meshUrl = $httpUrl;
}

$wantJson = (isset($_GET['format']) && $_GET['format'] === 'json')
    || (isset($_SERVER['HTTP_ACCEPT']) && stripos((string)$_SERVER['HTTP_ACCEPT'], 'application/json') !== false);

if ($wantJson) {
    header('Content-Type: application/json; charset=utf-8');
    if ($meshUrl !== '' && isValidTunnelUrl($meshUrl)) {
        $out = [
            'ok' => true,
            'url' => buildPathTarget($meshUrl, $path),
            'tailscaleUrl' => ($httpUrl !== '' ? $httpUrl : $meshUrl),
            'backend' => 'tailscale',
            'meshOk' => $meshOk,
            'checkedAt' => ($checkedAt !== '' ? $checkedAt : null),
        ];
        if ($httpsUrl !== '') {
            $out['httpsUrl'] = $httpsUrl;
        }
        if ($httpUrl !== '') {
            $out['httpUrl'] = $httpUrl;
        }
        echo json_encode($out, JSON_UNESCAPED_SLASHES);
    } else {
        http_response_code(503);
        echo json_encode([
            'ok' => false,
            'error' => 'no_mesh_url',
            'reconnect' => true,
            'tailscaleUrl' => null,
            'httpsUrl' => null,
            'meshOk' => false,
            'checkedAt' => ($checkedAt !== '' ? $checkedAt : null),
        ], JSON_UNESCAPED_SLASHES);
    }
    exit;
}

$meshTarget = ($meshUrl !== '' && isValidTunnelUrl($meshUrl))
    ? buildPathTarget($meshUrl, $path)
    : '';

if (!$forceReconnect && $go === 'mesh' && $meshTarget !== '') {
    showJsNavigate($meshTarget, '正在打开组网地址');
    exit;
}

// Default: mesh landing (auto-open unless ?reconnect=1)
showMeshPage(readWebhookUrl($webhookFile), $meshUrl, $path, $gistUser, $gistId, $forceReconnect, $httpsUrl, $httpUrl, is_bool($meshOk) ? $meshOk : null, $checkedAt);
exit;
