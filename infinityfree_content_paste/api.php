<?php
// 内容粘贴同步（feudal.ifree.page/content-paste/api.php）
// GET  → {"ok":true,"items":[...],"updated":<ts>}
// POST → body JSON {"items":[...]}，覆盖写（含图片 dataURL，多机共享）
// 数据：同目录 content-paste-data.json（.htaccess 挡直读）
header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Cache-Control: no-store');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type');
    exit;
}

$DATA = __DIR__ . '/content-paste-data.json';
$MAX_BODY = 6 * 1024 * 1024;
$MAX_ITEMS = 120;
$MAX_TEXT = 80000;
$MAX_IMAGE_SRC = 2 * 1024 * 1024;

function read_items($DATA) {
    if (!is_file($DATA)) return [[], 0];
    $j = json_decode((string)file_get_contents($DATA), true);
    if (!is_array($j)) return [[], 0];
    $items = isset($j['items']) && is_array($j['items']) ? $j['items'] : [];
    $updated = isset($j['updated']) ? (int)$j['updated'] : 0;
    return [$items, $updated];
}

function clean_item($it) {
    if (!is_array($it)) return null;
    $id = isset($it['id']) ? trim((string)$it['id']) : '';
    if ($id === '') return null;
    $kind = isset($it['kind']) ? trim((string)$it['kind']) : '';
    $createdAt = isset($it['createdAt']) ? (int)$it['createdAt'] : (time() * 1000);
    $base = [
        'id' => mb_substr($id, 0, 80),
        'kind' => $kind,
        'createdAt' => $createdAt > 0 ? $createdAt : time() * 1000,
    ];
    if ($kind === 'text') {
        $text = isset($it['text']) ? (string)$it['text'] : '';
        if (trim($text) === '') return null;
        $base['text'] = mb_substr($text, 0, 80000);
        return $base;
    }
    if ($kind === 'image') {
        $src = isset($it['src']) ? (string)$it['src'] : '';
        if (!preg_match('#^data:image/[a-zA-Z0-9+.-]+;base64,#', $src)) return null;
        if (strlen($src) > 2 * 1024 * 1024) return null;
        $base['src'] = $src;
        $base['name'] = mb_substr(isset($it['name']) ? (string)$it['name'] : '粘贴图片', 0, 200);
        return $base;
    }
    return null;
}

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    list($items, $updated) = read_items($DATA);
    echo json_encode(['ok' => true, 'items' => $items, 'updated' => $updated], JSON_UNESCAPED_UNICODE);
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
    if (!is_array($body) || !isset($body['items']) || !is_array($body['items'])) {
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => '缺 items']);
        exit;
    }
    $items = [];
    foreach ($body['items'] as $it) {
        $c = clean_item($it);
        if ($c !== null) $items[] = $c;
        if (count($items) >= $MAX_ITEMS) break;
    }
    usort($items, function ($a, $b) {
        return ($b['createdAt'] ?? 0) <=> ($a['createdAt'] ?? 0);
    });
    file_put_contents($DATA, json_encode(
        ['items' => $items, 'updated' => time()],
        JSON_UNESCAPED_UNICODE
    ), LOCK_EX);
    echo json_encode(['ok' => true, 'count' => count($items)], JSON_UNESCAPED_UNICODE);
    exit;
}

http_response_code(405);
echo json_encode(['ok' => false, 'error' => 'method']);