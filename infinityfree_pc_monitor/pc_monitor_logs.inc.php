<?php
// 电脑监控操作记录共享读写（api.php / ../pc-wake/wake.php）

function pc_monitor_logs_data_path() {
    return __DIR__ . '/pc-monitor-logs.json';
}

function pc_monitor_clamp_str($v, $max) {
    $s = trim((string)$v);
    if ($s === '') return '';
    if (function_exists('mb_substr')) {
        return mb_substr($s, 0, $max);
    }
    return substr($s, 0, $max);
}

function pc_monitor_read_logs() {
    $DATA = pc_monitor_logs_data_path();
    if (!is_file($DATA)) return [];
    $j = json_decode((string)file_get_contents($DATA), true);
    if (!is_array($j)) return [];
    return isset($j['logs']) && is_array($j['logs']) ? $j['logs'] : [];
}

function pc_monitor_write_logs($logs) {
    $DATA = pc_monitor_logs_data_path();
    file_put_contents($DATA, json_encode(['logs' => array_values($logs)], JSON_UNESCAPED_UNICODE), LOCK_EX);
}

/** 追加一条记录，返回最新列表（最多 200 条，新在前） */
function pc_monitor_append_log($ok, $msg, $computer = '定时任务') {
    $msg = pc_monitor_clamp_str($msg, 300);
    if ($msg === '') return pc_monitor_read_logs();
    $entry = [
        't' => (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s\Z'),
        'ok' => (bool)$ok,
        'msg' => $msg,
        'computer' => pc_monitor_clamp_str($computer, 80) ?: '定时任务',
    ];
    $prev = pc_monitor_read_logs();
    $next = array_slice(array_merge([$entry], $prev), 0, 200);
    pc_monitor_write_logs($next);
    return $next;
}