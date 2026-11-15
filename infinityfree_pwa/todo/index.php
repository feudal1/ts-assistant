<?php
// 待办页（feudal.ifree.page/todo/）：公网记录待做任务，不走组网。
// 关机前把明天要做的事写进来，本机 chat-proxy 每天读一次投到任务栏提示。
// 鉴权：?k=<key>（key 在 key.php，不进仓库；部署脚本从 .local/ifree-todo.json 生成上传）
// 数据：同目录 todo-data.json（.htaccess 挡直读），格式 {"tasks":[...],"updated":<ts>}
// 机读：?k=<key>&format=json → {"ok":true,"tasks":[...],"updated":<ts>}

$KEY_FILE = __DIR__ . '/key.php';
if (!is_file($KEY_FILE)) {
    http_response_code(500);
    exit('missing key.php（跑 ts-assistant scripts/deploy-ifree-todo.mjs 部署）');
}
require $KEY_FILE; // 定义 $TODO_KEY

$k = isset($_GET['k']) ? (string)$_GET['k'] : (isset($_POST['k']) ? (string)$_POST['k'] : '');
if (!is_string($TODO_KEY) || $TODO_KEY === '' || !hash_equals($TODO_KEY, $k)) {
    http_response_code(403);
    exit('Forbidden');
}

$DATA = __DIR__ . '/todo-data.json';
$tasks = [];
$updated = 0;
if (is_file($DATA)) {
    $j = json_decode((string)file_get_contents($DATA), true);
    if (is_array($j)) {
        if (isset($j['tasks']) && is_array($j['tasks'])) {
            foreach ($j['tasks'] as $t) {
                $t = trim((string)$t);
                if ($t !== '') $tasks[] = mb_substr($t, 0, 300);
            }
        }
        if (isset($j['updated'])) $updated = (int)$j['updated'];
    }
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $text = isset($_POST['tasks']) ? (string)$_POST['tasks'] : '';
    $text = mb_substr($text, 0, 20000);
    $lines = preg_split('/\r\n|\r|\n/', $text);
    $tasks = [];
    foreach ($lines as $line) {
        $line = trim($line);
        if ($line !== '') $tasks[] = mb_substr($line, 0, 300);
    }
    $tasks = array_slice($tasks, 0, 200);
    file_put_contents($DATA, json_encode(
        ['tasks' => $tasks, 'updated' => time()],
        JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT
    ));
    header('Location: ?k=' . urlencode($k) . '&saved=1');
    exit;
}
$saved = isset($_GET['saved']);

if (isset($_GET['format']) && $_GET['format'] === 'json') {
    header('Content-Type: application/json; charset=utf-8');
    header('Access-Control-Allow-Origin: *');
    header('Cache-Control: no-store');
    echo json_encode(['ok' => true, 'tasks' => $tasks, 'updated' => $updated], JSON_UNESCAPED_UNICODE);
    exit;
}

function h($s) { return htmlspecialchars($s, ENT_QUOTES, 'UTF-8'); }
?>
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>待办</title>
<style>
  body { margin:0; font-family:system-ui,"Microsoft YaHei",sans-serif; background:#0f172a; color:#e2e8f0;
         display:flex; flex-direction:column; min-height:100vh; }
  header { padding:12px 16px; display:flex; align-items:baseline; gap:10px; }
  header h1 { font-size:17px; margin:0; font-weight:600; }
  header .meta { font-size:12px; color:#64748b; }
  form { flex:1; display:flex; flex-direction:column; padding:0 16px 16px; }
  textarea { flex:1; min-height:55vh; resize:none; background:#1e293b; color:#e2e8f0;
             border:1px solid #334155; border-radius:8px; padding:12px;
             font-size:15px; line-height:1.8; font-family:inherit; }
  .row { display:flex; align-items:center; gap:10px; margin-top:10px; }
  button { background:#2563eb; color:#fff; border:0; border-radius:8px;
           padding:10px 22px; font-size:15px; cursor:pointer; }
  button:active { background:#1d4ed8; }
  .hint { font-size:12px; color:#64748b; }
  .ok { font-size:13px; color:#4ade80; }
</style>
</head>
<body>
<header>
  <h1>待办</h1>
  <span class="meta"><?php echo $updated ? '更新于 ' . date('Y-m-d H:i', $updated) : '空'; ?></span>
</header>
<form method="post" action="?k=<?php echo h($k); ?>">
  <textarea name="tasks" placeholder="一行一条任务"><?php echo h(implode("\n", $tasks)); ?></textarea>
  <div class="row">
    <button type="submit">保存</button>
    <?php if ($saved): ?><span class="ok">已保存</span><?php endif; ?>
    <span class="hint">任务栏每天读一次，留着的内容会一直提醒，清掉就不报了</span>
  </div>
</form>
</body>
</html>
