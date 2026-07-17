<?php
/**
 * rjbbom.ifree.page -> 本机装配体 BOM 独立页 跳转入口
 *
 * 部署步骤:
 *   1. 把下面 $gistId 改成你的 gist id(32 位 hex)
 *   2. 文件改名为 index.php
 *   3. FTP 上传到 InfinityFree 主机 /htdocs/ 根目录
 *   4. 访问 https://rjbbom.ifree.page/  验证能否 302 跳到 BOM 页面
 */

declare(strict_types=1);

// === 配置区(上传前请改这一行)============================================
$gistId = '41f85a28aeb7530aadba57963275948e';
// =========================================================================

// 装配体 BOM 路径(配合前端 AssemblyBomStandaloneApp 路由)
$targetPath = '/assembly-bom';

// 可选: Gist 同步失败时的备用 URL,留空则尝试本地缓存
$fallbackUrl = '';

// 本地缓存文件(用于 GitHub API 偶尔抽风时兜底)
$cacheFile = __DIR__ . '/bom-url-cache.json';
$cacheMaxAgeSeconds = 1800; // 缓存最多用 30 分钟

header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');

if ($gistId === '' || $gistId === '你的 gist id 粘贴到这里') {
    showError('PHP 配置未完成:请把 $gistId 改成你的 gist id 后重新上传 index.php。', 500);
    exit;
}

function readUrlFromCache(string $cacheFile, int $maxAge): ?string
{
    if (!file_exists($cacheFile)) {
        return null;
    }
    $data = json_decode((string) file_get_contents($cacheFile), true);
    if (!is_array($data) || empty($data['url']) || empty($data['updatedAt'])) {
        return null;
    }
    if ((time() - (int)$data['updatedAt']) > $maxAge) {
        return null;
    }
    return $data['url'];
}

function writeUrlToCache(string $cacheFile, string $url): void
{
    @file_put_contents($cacheFile, json_encode([
        'url'       => $url,
        'updatedAt' => time(),
    ], JSON_UNESCAPED_SLASHES));
}

function fetchUrlFromGist(string $gistId): ?string
{
    $apiUrl = "https://api.github.com/gists/$gistId";
    $ctx = stream_context_create([
        'http' => [
            'timeout'       => 8,
            'user_agent'    => 'rjbbom-ifree-redirect/1.0',
            'header'        => "Accept: application/vnd.github+json\r\n",
            'ignore_errors' => true,
        ],
    ]);
    $apiResp = @file_get_contents($apiUrl, false, $ctx);
    if ($apiResp === false) {
        return null;
    }
    $gist = json_decode($apiResp, true);
    if (!is_array($gist) || !isset($gist['files']['latest.json']['content'])) {
        return null;
    }
    $inner = json_decode($gist['files']['latest.json']['content'], true);
    return is_array($inner) ? ($inner['url'] ?? null) : null;
}

function isValidTunnelUrl(?string $url): bool
{
    if (!$url) {
        return false;
    }
    // 支持 cloudflared / localhost.run / cpolar / ngrok 等常见隧道域名
    $pattern = '#^https://[\w-]+(\.[\w-]+)*\.(trycloudflare\.com|lhr\.life|cpolar\.[a-z]+|ngrok(-free)?\.app|ngrok\.io|ngrok\.dev)/?$#';
    return (bool) preg_match($pattern, $url);
}

$baseUrl = fetchUrlFromGist($gistId);
$fromCache = false;

if ($baseUrl && isValidTunnelUrl($baseUrl)) {
    writeUrlToCache($cacheFile, $baseUrl);
} else {
    $baseUrl = readUrlFromCache($cacheFile, $cacheMaxAgeSeconds);
    $fromCache = (bool) $baseUrl;
}

if (!$baseUrl && $fallbackUrl && preg_match('#^https?://#', $fallbackUrl)) {
    $baseUrl = $fallbackUrl;
}

if (!$baseUrl || !isValidTunnelUrl($baseUrl)) {
    showError(
        'BOM 隧道尚未启动,或最近一次同步失败。<br>'
        . '请确认:①本机 t.ps1 已运行 ②隧道正常 ③bom-tunnel.config.json 配了 Gist + Token。<br>'
        . '如果 GitHub API 暂时不可达,可稍后再试;若长期不通,建议换用 Cloudflare Workers/Vercel 做跳转。',
        503
    );
    exit;
}

$target = rtrim($baseUrl, '/') . $targetPath;
header('Location: ' . $target, true, 302);
exit;

function showError(string $msg, int $code): void
{
    http_response_code($code);
    echo '<!doctype html><meta charset="utf-8"><title>rjbbom.ifree.page</title>';
    echo '<style>'
        . 'body{font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;'
        . 'color:#333;max-width:560px;margin:60px auto;padding:0 20px;}'
        . 'h2{color:#c0392b;margin-bottom:8px;}'
        . 'code{background:#f4f4f4;padding:2px 6px;border-radius:3px;}'
        . '</style>';
    echo '<h2>😶 暂时跳不过去</h2>';
    echo '<p>' . $msg . '</p>';
}
