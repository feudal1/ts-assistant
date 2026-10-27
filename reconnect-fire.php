<?php
/**
 * Same-origin proxy: POST Cursor automation webhook with Authorization Bearer key.
 * Config: reconnect-webhook.json → {"url":"https://...","key":"<sender key from routine panel>"}
 */
declare(strict_types=1);

header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Content-Type: application/json; charset=utf-8');

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') {
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'method_not_allowed', 'message' => 'POST only'], JSON_UNESCAPED_UNICODE);
    exit;
}

$webhookFile = __DIR__ . '/reconnect-webhook.json';
$url = '';
$key = '';
if (file_exists($webhookFile)) {
    $data = json_decode((string) file_get_contents($webhookFile), true);
    if (is_array($data)) {
        if (!empty($data['url']) && is_string($data['url'])) {
            $url = trim($data['url']);
        }
        foreach (['key', 'token', 'bearer', 'secret'] as $k) {
            if (!empty($data[$k]) && is_string($data[$k])) {
                $key = trim($data[$k]);
                break;
            }
        }
    }
}

if ($url === '' || !preg_match('#^https://#i', $url)) {
    http_response_code(503);
    echo json_encode([
        'ok' => false,
        'error' => 'webhook_url_missing',
        'message' => '未配置 webhook URL（reconnect-webhook.json）。',
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

if ($key === '') {
    http_response_code(503);
    echo json_encode([
        'ok' => false,
        'error' => 'webhook_key_missing',
        'message' => '未配置 webhook 密钥。请打开例程「feudal 手动续连」面板，复制 sender key，写入 reconnect-webhook.json 的 key 字段后重试。',
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

$payload = json_encode([
    'source' => 'feudal.ifree.page',
    'action' => 'manual-reconnect',
    'ts' => gmdate('c'),
], JSON_UNESCAPED_SLASHES);

$status = 0;
$body = false;
$transportError = '';

if (function_exists('curl_init')) {
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_HTTPHEADER => [
            'Content-Type: application/json',
            'Authorization: Bearer ' . $key,
            'Accept: application/json',
        ],
        CURLOPT_POSTFIELDS => $payload,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 25,
        CURLOPT_CONNECTTIMEOUT => 10,
    ]);
    $body = curl_exec($ch);
    if ($body === false) {
        $transportError = curl_error($ch);
    }
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
} else {
    $ctx = stream_context_create([
        'http' => [
            'method' => 'POST',
            'header' =>
                "Content-Type: application/json\r\n" .
                'Authorization: Bearer ' . $key . "\r\n" .
                "Accept: application/json\r\n",
            'content' => $payload,
            'timeout' => 25,
            'ignore_errors' => true,
            'user_agent' => 'feudal-ifree-reconnect-fire/1.0',
        ],
    ]);
    $body = @file_get_contents($url, false, $ctx);
    if (isset($http_response_header) && is_array($http_response_header)) {
        foreach ($http_response_header as $h) {
            if (preg_match('#^HTTP/\S+\s+(\d+)#', $h, $m)) {
                $status = (int) $m[1];
                break;
            }
        }
    }
    if ($body === false) {
        $transportError = 'file_get_contents failed';
    }
}

if ($transportError !== '') {
    http_response_code(502);
    echo json_encode([
        'ok' => false,
        'error' => 'upstream_transport',
        'message' => '请求 Cursor webhook 失败：' . $transportError,
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

$ok = $status >= 200 && $status < 300;
http_response_code($ok ? 200 : 502);
$upstream = null;
if (is_string($body) && $body !== '') {
    $decoded = json_decode($body, true);
    $upstream = is_array($decoded) ? $decoded : ['raw' => substr($body, 0, 300)];
}

$msg = $ok
    ? '已触发续连 webhook。'
    : ('Cursor webhook 拒绝：HTTP ' . $status . (
        is_array($upstream) && !empty($upstream['message'])
            ? (' — ' . (string) $upstream['message'])
            : ''
    ));

echo json_encode([
    'ok' => $ok,
    'status' => $status,
    'message' => $msg,
    'upstream' => $upstream,
], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
