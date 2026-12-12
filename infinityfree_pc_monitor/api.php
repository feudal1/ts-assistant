<?php
// 电脑监控操作记录（feudal.ifree.page/pc-monitor/api.php）
// 与 chat-proxy /api/pc-monitor/logs 字段一致，供公网静态页/Electron 共享读写。
//   GET    → {"ok":true,"logs":[...]}
//   POST   → body JSON {ok, msg, computer?}，追加一条，返回 {"ok":true,"logs":[...]}
//   DELETE → 清空，返回 {"ok":true,"logs":[]}
// 数据：同目录 pc-monitor-logs.json（.htaccess 挡直读）
header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Cache-Control: no-store');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    header('Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type');
    exit;
}

require __DIR__ . '/pc_monitor_logs.inc.php';

$MAX_BODY = 64 * 1024;

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    echo json_encode(['ok' => true, 'logs' => pc_monitor_read_logs()], JSON_UNESCAPED_UNICODE);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] === 'DELETE') {
    pc_monitor_write_logs([]);
    echo json_encode(['ok' => true, 'logs' => []], JSON_UNESCAPED_UNICODE);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $raw = (string)file_get_contents('php://input');
    if (strlen($raw) > $MAX_BODY) {
        http_response_code(413);
        echo json_encode(['ok' => false, 'error' => '请求体过大']);
        exit;
    }
    $body = json_decode($raw, true);
    if (!is_array($body)) {
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => 'invalid json']);
        exit;
    }
    $msg = pc_monitor_clamp_str($body['msg'] ?? '', 300);
    if ($msg === '') {
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => '需要 msg']);
        exit;
    }
    $ok = !isset($body['ok']) || $body['ok'] !== false;
    $computer = pc_monitor_clamp_str($body['computer'] ?? '', 80) ?: '未知电脑';
    $next = pc_monitor_append_log($ok, $msg, $computer);
    echo json_encode(['ok' => true, 'logs' => $next], JSON_UNESCAPED_UNICODE);
    exit;
}

http_response_code(405);
echo json_encode(['ok' => false, 'error' => 'method']);