<?php
/**
 * feudal.ifree.page/pc-wake/wake.php
 * 供 InfiniteFree 定时任务（或你手动）访问，下发远程开机（与 PcMonitorPage / pcMonitorApi 同链路）。
 * 鉴权：?k=<key>（key.php 由 deploy-ifree-pc-wake.mjs 生成，不进仓库）
 * 成功/失败均返回 JSON，并写入 ../pc-monitor/pc-monitor-logs.json（与电脑监控页操作记录共用）。
 */
declare(strict_types=1);

header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Content-Type: application/json; charset=utf-8');

require __DIR__ . '/../pc-monitor/pc_monitor_logs.inc.php';

$KEY_FILE = __DIR__ . '/key.php';
if (!is_file($KEY_FILE)) {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'missing key.php'], JSON_UNESCAPED_UNICODE);
    exit;
}
require $KEY_FILE; // $PC_WAKE_KEY

$k = isset($_GET['k']) ? (string) $_GET['k'] : '';
if (!is_string($PC_WAKE_KEY) || $PC_WAKE_KEY === '' || !hash_equals($PC_WAKE_KEY, $k)) {
    http_response_code(403);
    echo json_encode(['ok' => false, 'error' => 'forbidden'], JSON_UNESCAPED_UNICODE);
    exit;
}

function wake_finish(bool $logOk, string $logMsg, int $httpCode, array $payload): void {
    try {
        pc_monitor_append_log($logOk, $logMsg);
    } catch (Throwable $e) {
        // 记录失败不挡 cron 响应
    }
    http_response_code($httpCode);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
}

// 与 src/pcMonitorApi.ts 保持一致
$serialNumber = '0q5p9dIu24127BwjHwlB';
$mac = '345A602F0BD9';

$ch = curl_init('https://h5.saygift.cc/api/dvsn/excuteMac');
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_POSTFIELDS => http_build_query([
        'serialNumber' => $serialNumber,
        'mac' => $mac,
    ]),
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_CONNECTTIMEOUT => 15,
    CURLOPT_TIMEOUT => 70,
    CURLOPT_HTTPHEADER => ['Content-Type: application/x-www-form-urlencoded'],
]);
$body = curl_exec($ch);
$errno = curl_errno($ch);
$http = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

$t = gmdate('c');

if ($errno !== 0 || $body === false) {
    wake_finish(false, '远程开机（定时）：upstream curl failed', 502, [
        'ok' => false,
        'error' => 'upstream curl failed',
        'curl_errno' => $errno,
        't' => $t,
    ]);
}

if ($http === 504) {
    wake_finish(false, '远程开机（定时）：云端网关超时（开机盒子可能离线）', 504, [
        'ok' => false,
        'error' => '云端网关超时（开机盒子可能离线）',
        'http' => $http,
        't' => $t,
    ]);
}

$json = json_decode($body, true);
if (!is_array($json)) {
    wake_finish(false, '远程开机（定时）：upstream bad json', 502, [
        'ok' => false,
        'error' => 'upstream bad json',
        'http' => $http,
        't' => $t,
    ]);
}

$flag = $json['flag'] ?? null;
$data = is_array($json['data'] ?? null) ? $json['data'] : [];
$errInData = isset($data['errMessage']) ? (string) $data['errMessage'] : '';
$ok = ($flag !== false) && ($errInData !== 'error');

if (!$ok) {
    $err = $errInData !== '' ? $errInData : ($json['errMessage'] ?? '指令被拒绝');
    wake_finish(false, '远程开机（定时）：' . $err, 502, [
        'ok' => false,
        'error' => $err,
        't' => $t,
    ]);
}

wake_finish(true, '远程开机（定时）', 200, [
    'ok' => true,
    'msg' => '远程开机已下发',
    'via' => 'cron',
    't' => $t,
]);