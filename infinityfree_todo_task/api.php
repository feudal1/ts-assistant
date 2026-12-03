<?php
// 待做任务同步口（feudal.ifree.page/todo-task/api.php）：
// 页面 localStorage 之外的服务端正本，手机/电脑打开同一份；
// chat-proxy 走 FTP 读同目录 todo-task-data.json，把新未完成任务投任务栏铃铛。
//   GET  → {"ok":true,"tasks":[...],"updated":<ts>}
//   POST → body JSON {"tasks":[...]}，覆盖写（imageDataUrl 图片不落服务端，只留各浏览器本地）
// 数据：同目录 todo-task-data.json（.htaccess 挡直读），格式 {"tasks":[...],"updated":<ts>}
header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Cache-Control: no-store');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type');
    exit;
}

$DATA = __DIR__ . '/todo-task-data.json';

function read_tasks($DATA) {
    if (!is_file($DATA)) return [[], 0];
    $j = json_decode((string)file_get_contents($DATA), true);
    if (!is_array($j)) return [[], 0];
    $tasks = isset($j['tasks']) && is_array($j['tasks']) ? $j['tasks'] : [];
    $updated = isset($j['updated']) ? (int)$j['updated'] : 0;
    return [$tasks, $updated];
}

/** 只保留同步需要的字段，顺便截断防超长；图片 dataURL 不进服务端。 */
function clean_task($t) {
    if (!is_array($t)) return null;
    $id = isset($t['id']) ? trim((string)$t['id']) : '';
    $title = isset($t['title']) ? trim((string)$t['title']) : '';
    if ($id === '' || $title === '') return null;
    return [
        'id' => mb_substr($id, 0, 80),
        'title' => mb_substr($title, 0, 300),
        'note' => mb_substr(isset($t['note']) ? (string)$t['note'] : '', 0, 2000),
        'completed' => !empty($t['completed']),
        'awaitingConfirm' => !empty($t['awaitingConfirm']),
        'createdAt' => isset($t['createdAt']) ? (int)$t['createdAt'] : time() * 1000,
        'completedAt' => isset($t['completedAt']) && $t['completedAt'] ? (int)$t['completedAt'] : null,
    ];
}

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    list($tasks, $updated) = read_tasks($DATA);
    echo json_encode(['ok' => true, 'tasks' => $tasks, 'updated' => $updated], JSON_UNESCAPED_UNICODE);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $raw = (string)file_get_contents('php://input');
    if (strlen($raw) > 2 * 1024 * 1024) {
        http_response_code(413);
        echo json_encode(['ok' => false, 'error' => '请求体过大']);
        exit;
    }
    $body = json_decode($raw, true);
    if (!is_array($body) || !isset($body['tasks']) || !is_array($body['tasks'])) {
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => '缺 tasks']);
        exit;
    }
    $tasks = [];
    foreach ($body['tasks'] as $t) {
        $c = clean_task($t);
        if ($c !== null) $tasks[] = $c;
        if (count($tasks) >= 200) break;
    }
    // completedAt 为 null 的字段不写，省体积
    foreach ($tasks as &$t) {
        if ($t['completedAt'] === null) unset($t['completedAt']);
    }
    unset($t);
    file_put_contents($DATA, json_encode(
        ['tasks' => $tasks, 'updated' => time()],
        JSON_UNESCAPED_UNICODE
    ), LOCK_EX);
    echo json_encode(['ok' => true, 'count' => count($tasks)], JSON_UNESCAPED_UNICODE);
    exit;
}

http_response_code(405);
echo json_encode(['ok' => false, 'error' => 'method']);
