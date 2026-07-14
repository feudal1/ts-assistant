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

// 可选: Gist 同步失败时的备用 URL,留空则显示错误页
$fallbackUrl = '';

header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');

if ($gistId === '' || $gistId === '你的 gist id 粘贴到这里') {
    showError('PHP 配置未完成:请把 $gistId 改成你的 gist id 后重新上传 index.php。', 500);
    exit;
}

$apiUrl = "https://api.github.com/gists/$gistId";
$ctx = stream_context_create([
    'http' => [
        'timeout'       => 5,
        'user_agent'    => 'rjbbom-ifree-redirect/1.0',
        'header'        => "Accept: application/vnd.github+json\r\n",
        'ignore_errors' => true,
    ],
]);
$apiResp = @file_get_contents($apiUrl, false, $ctx);

if ($apiResp === false) {
    showError('BOM 同步服务暂时不可达(可能是 InfinityFree 到 GitHub API 的网络抖动)。稍后再试。', 502);
    exit;
}

$gist = json_decode($apiResp, true);
if (!is_array($gist) || !isset($gist['files']['latest.json']['content'])) {
    showError('Gist 响应格式异常,请确认 Gist 是 Public,且含 latest.json 文件。', 502);
    exit;
}

$inner = json_decode($gist['files']['latest.json']['content'], true);
$baseUrl = is_array($inner) ? ($inner['url'] ?? null) : null;

// 接受 cloudflared trycloudflare.com 域名 或 localhost.run lhr.life 域名
$urlPattern = '#^https://[\w-]+\.(trycloudflare\.com|lhr\.life)/?$#';

if (!$baseUrl || !preg_match($urlPattern, (string) $baseUrl)) {
    if ($fallbackUrl && preg_match('#^https?://#', $fallbackUrl)) {
        $baseUrl = $fallbackUrl;
    } else {
        showError(
            'BOM 隧道尚未启动,或最近一次同步失败。<br>'
            . '请确认:①本机 t.ps1 已运行 ②localhost.run 隧道正常 ③bom-tunnel.config.json 配了 Gist + Token。',
            503
        );
        exit;
    }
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
