<?php
/**
 * feudal.ifree.page -> 本机 Vite/Feudal3D 穿透地址
 *
 * 优先 GitHub Gist latest.json，其次同目录 latest.json，最后本地缓存 / fallback。
 * 跳转到隧道根路径（不追加 /assembly-bom）。
 */
declare(strict_types=1);

$gistId = '41f85a28aeb7530aadba57963275948e';
$gistUser = 'feudal1';
$fallbackUrl = '';
$localLatest = __DIR__ . '/latest.json';
$cacheFile = __DIR__ . '/feudal-url-cache.json';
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
            'user_agent' => 'feudal-ifree-redirect/1.0',
            'ignore_errors' => true,
        ],
    ]);
    $resp = @file_get_contents($rawUrl, false, $ctx);
    if ($resp === false) {
        return null;
    }
    $inner = json_decode($resp, true);
    return is_array($inner) ? ($inner['url'] ?? null) : null;
}

function showError(string $msg, int $code): void
{
    http_response_code($code);
    echo '<!doctype html><meta charset="utf-8"><title>feudal.ifree.page</title>';
    echo '<style>body{font:14px/1.6 sans-serif;color:#333;max-width:560px;margin:60px auto;padding:0 20px;}h2{color:#c0392b;}</style>';
    echo '<h2>暂时跳不过去</h2><p>' . $msg . '</p>';
}

$skipCache = isset($_GET['refresh']) && $_GET['refresh'] === '1';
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

if (!$baseUrl || !isValidTunnelUrl($baseUrl)) {
    showError('隧道地址尚未同步。请确认 Gist/穿透已更新，或检查 htdocs/latest.json。', 503);
    exit;
}

$target = rtrim($baseUrl, '/') . '/';
$path = isset($_GET['path']) ? (string)$_GET['path'] : '';
if ($path !== '' && $path[0] === '/') {
    $target = rtrim($baseUrl, '/') . $path;
}

$wantJson = (isset($_GET['format']) && $_GET['format'] === 'json')
    || (isset($_SERVER['HTTP_ACCEPT']) && stripos((string)$_SERVER['HTTP_ACCEPT'], 'application/json') !== false);
if ($wantJson) {
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['url' => $target], JSON_UNESCAPED_SLASHES);
    exit;
}

header('Location: ' . $target, true, 302);
exit;
