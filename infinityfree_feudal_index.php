<?php
/**
 * feudal.ifree.page 静态主页：直连入口（不经过组网）。
 * 默认页面只展示直连按钮，不再作为组网续连页。
 * ?format=json 仍返回当前组网地址（机读，供其它入口使用）。
 */
declare(strict_types=1);

$gistId = '23062ac03eb13fccda5fdf845ec27258';
$gistUser = 'feudal1';
$fallbackUrl = '';
$localLatest = __DIR__ . '/latest.json';
$cacheFile = __DIR__ . '/feudal-url-cache.json';
$webhookFile = __DIR__ . '/reconnect-webhook.json';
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

function looksLikeMeshUrl(string $url): bool
{
    $host = strtolower((string) (parse_url($url, PHP_URL_HOST) ?: ''));
    if ($host === '') {
        return false;
    }
    if (str_ends_with($host, '.ts.net')) {
        return true;
    }
    // Tailscale CGNAT 100.64.0.0/10
    if (preg_match('/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./', $host)) {
        return true;
    }
    return false;
}

/** Prefer HTTPS MagicDNS (.ts.net) from latest.json. */
function pickHttpsUrl(?array $data): ?string
{
    if (!$data) {
        return null;
    }
    foreach (['httpsUrl', 'url', 'tailscaleUrl'] as $key) {
        if (empty($data[$key]) || !is_string($data[$key])) {
            continue;
        }
        $u = rtrim($data[$key], '/');
        if (!isValidTunnelUrl($u) || stripos($u, 'https://') !== 0) {
            continue;
        }
        $host = strtolower((string) (parse_url($u, PHP_URL_HOST) ?: ''));
        if (str_ends_with($host, '.ts.net')) {
            return $u;
        }
    }
    return null;
}

/** Prefer HTTP CGNAT mesh IP from latest.json (backup when no MagicDNS). */
function pickHttpMeshUrl(?array $data): ?string
{
    if (!$data) {
        return null;
    }
    foreach (['httpUrl', 'tailscaleUrl', 'url'] as $key) {
        if (empty($data[$key]) || !is_string($data[$key])) {
            continue;
        }
        $u = rtrim($data[$key], '/');
        if (!isValidTunnelUrl($u) || stripos($u, 'http://') !== 0) {
            continue;
        }
        if (looksLikeMeshUrl($u)) {
            return $u;
        }
    }
    return null;
}

/** Prefer primary open target: HTTPS MagicDNS, else HTTP mesh. */
function pickMeshUrl(?array $data): ?string
{
    $https = pickHttpsUrl($data);
    if ($https) {
        return $https;
    }
    $http = pickHttpMeshUrl($data);
    if ($http) {
        return $http;
    }
    if (!$data) {
        return null;
    }
    foreach (['httpsUrl', 'tailscaleUrl', 'url'] as $key) {
        if (empty($data[$key]) || !is_string($data[$key])) {
            continue;
        }
        $u = rtrim($data[$key], '/');
        if (isValidTunnelUrl($u)) {
            return $u;
        }
    }
    return null;
}

function looksLikeLanUrl(string $url): bool
{
    if (stripos($url, 'http://') !== 0) {
        return false;
    }
    $host = strtolower((string) (parse_url($url, PHP_URL_HOST) ?: ''));
    if (!filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
        return false;
    }
    if (str_starts_with($host, '192.168.') || str_starts_with($host, '10.')) {
        return true;
    }
    return preg_match('/^172\.(1[6-9]|2\d|3[01])\./', $host) === 1;
}

/** Prefer the same-LAN direct base reported by sync-lan-gist.mjs. */
function pickLanUrl(?array $data): ?string
{
    if (!$data) {
        return null;
    }
    foreach (['lanUrl', 'localUrl'] as $key) {
        if (empty($data[$key]) || !is_string($data[$key])) {
            continue;
        }
        $u = rtrim($data[$key], '/');
        if (isValidTunnelUrl($u) && looksLikeLanUrl($u)) {
            return $u;
        }
    }
    return null;
}

function readRawLatestFile(string $path): ?array
{
    if (!file_exists($path)) {
        return null;
    }
    $data = json_decode((string) file_get_contents($path), true);
    return is_array($data) ? $data : null;
}

function lanBaseUrl(): string
{
    global $localLatest;
    $latest = is_string($localLatest ?? null) ? readRawLatestFile($localLatest) : null;
    return pickLanUrl(is_array($latest) ? $latest : null) ?: '';
}

/** @return array{url:?string,httpsUrl:?string,httpUrl:?string,updatedAt:?int,meshOk:?bool,checkedAt:?string}|null */
function readLatestFromFile(string $path, int $maxAge = 0): ?array
{
    if (!file_exists($path)) {
        return null;
    }
    $data = json_decode((string) file_get_contents($path), true);
    if (!is_array($data)) {
        return null;
    }
    if ($maxAge > 0 && !empty($data['updatedAt']) && (time() - (int)$data['updatedAt']) > $maxAge) {
        return null;
    }
    $https = pickHttpsUrl($data);
    $http = pickHttpMeshUrl($data);
    $mesh = pickMeshUrl($data);
    if (!$mesh) {
        return null;
    }
    $meshOk = null;
    if (array_key_exists('meshOk', $data)) {
        $meshOk = (bool) $data['meshOk'];
    }
    $checkedAt = null;
    if (!empty($data['checkedAt']) && is_string($data['checkedAt'])) {
        $checkedAt = $data['checkedAt'];
    }
    return [
        'url' => $mesh,
        'httpsUrl' => $https,
        'httpUrl' => $http,
        'updatedAt' => isset($data['updatedAt']) ? (int)$data['updatedAt'] : null,
        'meshOk' => $meshOk,
        'checkedAt' => $checkedAt,
    ];
}

function writeUrlToCache(string $cacheFile, string $primaryUrl, ?string $httpsUrl = null, ?string $httpUrl = null): void
{
    $http = $httpUrl ?: ((stripos($primaryUrl, 'http://') === 0) ? $primaryUrl : null);
    $https = $httpsUrl ?: ((stripos($primaryUrl, 'https://') === 0) ? $primaryUrl : null);
    $payload = [
        'url' => $http ?: $primaryUrl,
        'tailscaleUrl' => $http ?: $primaryUrl,
        'updatedAt' => time(),
    ];
    if ($https) {
        $payload['httpsUrl'] = $https;
    }
    @file_put_contents($cacheFile, json_encode($payload, JSON_UNESCAPED_SLASHES));
}

/** @return array{url:?string,httpsUrl:?string,httpUrl:?string,meshOk:?bool,checkedAt:?string}|null */
function fetchLatestFromGistRaw(string $gistUser, string $gistId): ?array
{
    if ($gistUser === '' || $gistId === '') {
        return null;
    }
    $rawUrl = 'https://gist.githubusercontent.com/' . rawurlencode($gistUser) . '/' . rawurlencode($gistId) . '/raw/latest.json?t=' . time();
    $ctx = stream_context_create([
        'http' => [
            'timeout' => 8,
            'user_agent' => 'feudal-ifree-redirect/2.2-mesh-status',
            'ignore_errors' => true,
        ],
    ]);
    $resp = @file_get_contents($rawUrl, false, $ctx);
    if ($resp === false) {
        return null;
    }
    $inner = json_decode($resp, true);
    if (!is_array($inner)) {
        return null;
    }
    $https = pickHttpsUrl($inner);
    $http = pickHttpMeshUrl($inner);
    $mesh = pickMeshUrl($inner);
    if (!$mesh) {
        return null;
    }
    $meshOk = null;
    if (array_key_exists('meshOk', $inner)) {
        $meshOk = (bool) $inner['meshOk'];
    }
    $checkedAt = null;
    if (!empty($inner['checkedAt']) && is_string($inner['checkedAt'])) {
        $checkedAt = $inner['checkedAt'];
    }
    return [
        'url' => $mesh,
        'httpsUrl' => $https,
        'httpUrl' => $http,
        'meshOk' => $meshOk,
        'checkedAt' => $checkedAt,
    ];
}

function buildPathTarget(string $baseUrl, string $pathQuery): string
{
    $base = rtrim($baseUrl, '/');
    if ($pathQuery !== '' && $pathQuery[0] === '/') {
        return $base . $pathQuery;
    }
    return $base . '/';
}

function meshBaseUrl(): string
{
    global $localLatest;
    $latest = is_string($localLatest ?? null) ? readLatestFromFile($localLatest, 0) : null;
    if (is_array($latest)) {
        foreach (['httpsUrl', 'url'] as $key) {
            $u = $latest[$key] ?? null;
            if (is_string($u) && isValidTunnelUrl($u) && stripos($u, 'https://') === 0) {
                return rtrim($u, '/');
            }
        }
        $http = $latest['httpUrl'] ?? null;
        if (is_string($http) && isValidTunnelUrl($http)) {
            return rtrim($http, '/');
        }
    }
    return 'https://grok-bot-vm-340248001-3.tailc7a119.ts.net';
}

function meshServiceHost(): string
{
    global $localLatest;
    $latest = is_string($localLatest ?? null) ? readLatestFromFile($localLatest, 0) : null;
    if (is_array($latest)) {
        $http = $latest['httpUrl'] ?? ($latest['tailscaleUrl'] ?? null);
        if (is_string($http) && isValidTunnelUrl($http)) {
            $host = parse_url($http, PHP_URL_HOST);
            if (is_string($host) && $host !== '') {
                return $host;
            }
        }
    }
    return '100.98.16.77';
}

function hubTabBaseUrl(): string
{
    $lan = lanBaseUrl();
    return $lan !== '' ? $lan : meshBaseUrl();
}

function hubServiceHost(): string
{
    $lan = lanBaseUrl();
    if ($lan !== '') {
        $host = parse_url($lan, PHP_URL_HOST);
        if (is_string($host) && $host !== '') {
            return $host;
        }
    }
    return meshServiceHost();
}

function meshServiceUrl(int $port, string $path): string
{
    $path = $path === '' ? '/' : $path;
    if ($path[0] !== '/') {
        $path = '/' . $path;
    }
    return 'http://' . hubServiceHost() . ':' . $port . $path;
}

function resolveHubHref(string $spec, string $kind): string
{
    if ($kind === 'public') {
        return $spec;
    }
    if ($kind === 'mesh-tab') {
        return hubTabBaseUrl() . $spec;
    }
    if ($kind === 'mesh-svc' && str_starts_with($spec, 'svc:')) {
        $rest = substr($spec, 4);
        $colon = strpos($rest, ':');
        if ($colon === false) {
            return hubTabBaseUrl() . '/';
        }
        $port = (int) substr($rest, 0, $colon);
        $path = substr($rest, $colon + 1);
        return meshServiceUrl($port, $path);
    }
    return $spec;
}

function hubTodayDateStr(): string
{
    return (new DateTime('now', new DateTimeZone('Asia/Shanghai')))->format('Y-m-d');
}

/** @return array{date:string,exists:bool,schedule:?array}|null */
function readTodayScheduleUpload(): ?array
{
    $path = __DIR__ . '/today-schedule.json';
    if (!is_file($path)) {
        return null;
    }
    $data = json_decode((string) file_get_contents($path), true);
    if (!is_array($data)) {
        return null;
    }
    $date = isset($data['date']) && is_string($data['date']) ? $data['date'] : '';
    if ($date === '') {
        return null;
    }
    $exists = !empty($data['exists']);
    $schedule = ($exists && isset($data['schedule']) && is_array($data['schedule'])) ? $data['schedule'] : null;
    return ['date' => $date, 'exists' => $exists, 'schedule' => $schedule];
}

function scheduleCategoryColor(string $cat): string
{
    $map = [
        'study' => '#2563eb',
        'exercise' => '#16a34a',
        'life' => '#78716c',
        'fun' => '#db2777',
        'other' => '#64748b',
    ];
    return $map[$cat] ?? $map['other'];
}

function scheduleWeekdayLabel(string $date): string
{
    $parts = explode('-', $date);
    if (count($parts) !== 3) {
        return '';
    }
    $dt = DateTime::createFromFormat('Y-m-d', $date, new DateTimeZone('Asia/Shanghai'));
    if (!$dt) {
        return '';
    }
    $labels = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return $labels[(int) $dt->format('w')] ?? '';
}

/** @param array{date:string,exists:bool,schedule:?array}|null $blob */
function renderTodayScheduleItems(?array $blob, string $today, string $fullHref): string
{
    $esc = static fn(string $s): string => htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
    if (!$blob || $blob['date'] !== $today || !$blob['exists'] || !$blob['schedule']) {
        $hint = '本机 sync-lan-gist 会把今天的日程同步到此页；也可以在局域网打开完整日程表编辑。';
        return '<p class="menu-home-schedule-empty">' . $esc($hint) . '</p>'
            . '<p class="menu-home-schedule-actions"><a class="menu-home-item" href="' . $esc($fullHref) . '" target="_blank" rel="noreferrer" data-tab="1">打开完整日程表</a></p>';
    }
    $schedule = $blob['schedule'];
    $items = isset($schedule['items']) && is_array($schedule['items']) ? $schedule['items'] : [];
    $sorted = [];
    foreach ($items as $i => $it) {
        if (!is_array($it)) {
            continue;
        }
        $title = isset($it['title']) && is_string($it['title']) ? trim($it['title']) : '';
        if ($title === '') {
            continue;
        }
        $start = isset($it['start']) && is_string($it['start']) ? $it['start'] : '';
        $sorted[] = ['it' => $it, 'title' => $title, 'start' => $start, 'i' => (int) $i];
    }
    usort($sorted, static function (array $a, array $b): int {
        $sa = $a['start'] !== '' ? $a['start'] : '99:99';
        $sb = $b['start'] !== '' ? $b['start'] : '99:99';
        if ($sa === $sb) {
            return $a['i'] <=> $b['i'];
        }
        return $sa < $sb ? -1 : 1;
    });
    if ($sorted === []) {
        return '<p class="menu-home-schedule-empty">今天还没有日程条目。在 ZCode 里说「生成今天日程表」，或打开完整页套用模板。</p>'
            . '<p class="menu-home-schedule-actions"><a class="menu-home-item" href="' . $esc($fullHref) . '" target="_blank" rel="noreferrer" data-tab="1">打开完整日程表</a></p>';
    }
    $done = 0;
    foreach ($sorted as $row) {
        if (!empty($row['it']['done'])) {
            $done++;
        }
    }
    $total = count($sorted);
    $summary = isset($schedule['summary']) && is_string($schedule['summary']) ? trim($schedule['summary']) : '';
    $out = '<p class="menu-home-schedule-meta">今日完成 ' . $done . '/' . $total . '</p>';
    if ($summary !== '') {
        $out .= '<p class="menu-home-schedule-summary">' . $esc($summary) . '</p>';
    }
    $out .= '<ul class="menu-home-schedule-list">';
    foreach ($sorted as $row) {
        $it = $row['it'];
        $title = $row['title'];
        $start = $row['start'];
        $end = isset($it['end']) && is_string($it['end']) ? $it['end'] : '';
        $cat = isset($it['category']) && is_string($it['category']) ? $it['category'] : 'other';
        $isDone = !empty($it['done']);
        $time = $start !== '' ? ($end !== '' ? $start . '–' . $end : $start) : '不限时';
        $out .= '<li class="menu-home-schedule-row' . ($isDone ? ' is-done' : '') . '">';
        $out .= '<span class="menu-home-schedule-dot" style="background:' . $esc(scheduleCategoryColor($cat)) . '"></span>';
        $out .= '<span class="menu-home-schedule-time">' . $esc($time) . '</span>';
        $out .= '<span class="menu-home-schedule-title">' . $esc($title) . '</span>';
        $out .= '</li>';
    }
    $out .= '</ul>';
    $out .= '<p class="menu-home-schedule-actions"><a class="menu-home-item" href="' . $esc($fullHref) . '" target="_blank" rel="noreferrer" data-tab="1">打开完整日程表</a></p>';
    return $out;
}

function showDirectHome(): void
{
    http_response_code(200);
    header('Content-Type: text/html; charset=utf-8');
    $lanBaseForJs = lanBaseUrl();
    $pageTitle = '工作项目助手';
    $today = hubTodayDateStr();
    $scheduleBlob = readTodayScheduleUpload();
    $scheduleFullHref = resolveHubHref('/daily-schedule', 'mesh-tab');
    $scheduleWeekday = scheduleWeekdayLabel($today);
    $sections = [
        [
            'label' => '直连',
            'items' => [
                ['E-Hentai 直连图库', 'https://feudal.ifree.page/ehentai/', '/page-icons/ehentai-direct.svg', '用本地网络打开，不经过组网（feudal.ifree.page/ehentai）', 'public'],
                ['Cosplay 直连图库', 'https://feudal.ifree.page/cosplay/', '/page-icons/cosplay.svg', '用本地网络打开，不经过组网（feudal.ifree.page/cosplay）', 'public'],
                ['nHentai 直连图库', 'https://feudal.ifree.page/nhentai/', '/page-icons/nhentai-direct.svg', '用本地网络打开，不经过组网（feudal.ifree.page/nhentai）', 'public'],
                ['AsmHentai 直连图库', 'https://feudal.ifree.page/asmhentai/', '/page-icons/asmhentai-direct.svg', '用本地网络打开，不经过组网（feudal.ifree.page/asmhentai）', 'public'],
                ['Safebooru 直连图站', 'https://feudal.ifree.page/safebooru/', '/page-icons/safebooru-direct.svg', '用本地网络打开，不经过组网（feudal.ifree.page/safebooru）', 'public'],
                ['MangaRaw 直连漫画', 'https://feudal.ifree.page/mangaraw/', '/page-icons/mangaraw-direct.svg', '用本地网络打开，不经过组网（feudal.ifree.page/mangaraw）', 'public'],
                ['草稿纸', 'https://feudalscratch.infy.click/?v=2026-11-23&q=1', '/page-icons/scratch-paper.svg', '每日两题草稿纸（B站互动视频配套，feudalscratch.infy.click）', 'public'],
                ['B站', 'https://www.bilibili.com/', '/page-icons/bilibili.ico', '哔哩哔哩', 'public'],
                ['稍后再看', 'https://www.bilibili.com/watchlater/list?spm_id_from=333.1007.0.0', '/page-icons/bilibili.ico', '哔哩哔哩稍后再看', 'public'],
                ['DeepSeek', 'https://chat.deepseek.com/', '/page-icons/deepseek.ico', 'DeepSeek 官网对话（chat.deepseek.com）', 'public'],
                ['懒石模型', 'https://www.lazystones.com/project?category_type=mechanical_equipment', '/page-icons/lazystones.ico', '机械设备_模型下载 – 懒石网', 'public'],
                ['计算选型系统', 'https://www.jlcfa.com/calc', '/page-icons/jlc-calc.svg', '嘉立创FA计算选型系统（手机电脑都可以使用）', 'public'],
                ['机械设计手册', 'https://www.jlc-jdgf.com/mcbook', '/page-icons/jlc-mcbook.svg', '嘉立创机械设计手册（手机电脑都可以使用）', 'public'],
                ['机电工坊图纸', 'https://www.jlc-jdgf.com/machine', '/page-icons/jlc-mcbook.svg', '嘉立创机电工坊开源机械图纸（设备/钣金/CNC 等，手机电脑都可以使用）', 'public'],
                ['模之屋 PlayBox', 'https://www.aplaybox.com/', '/page-icons/aplaybox.svg', '专业模型创作分享社区_模之屋_PlayBox（aplaybox.com）', 'public'],
                ['Mod 下载站', 'https://feudalmodmake.ifree.page/', '/page-icons/mod-site.svg', '游戏 mod 自留地（feudalmodmake.ifree.page）', 'public'],
                ['音频模型站', 'https://feudalmodmake.ifree.page/voice/', '/page-icons/voice-site.svg', 'GPT-SoVITS 角色语音模型下载（feudalmodmake.ifree.page/voice）', 'public'],
                ['舰娘百科', 'https://zh.kcwiki.cn/wiki/首页', '/page-icons/kcwiki.ico', '舰娘百科（舰队Collection 中文 wiki，zh.kcwiki.cn）', 'public'],
                ['kanlog 掉落统计', 'https://kanlog.info/', '/page-icons/kanlog.ico', 'kanlog.info 舰C掉落统计', 'public'],
                ['待做任务', 'https://feudal.ifree.page/todo-task/?v=20261130-todo1', '/page-icons/chr_1030.png', '待做任务（feudal.ifree.page/todo-task，不经过组网）', 'public'],
                ['内容粘贴', 'https://feudal.ifree.page/content-paste/?v=20261207-paste2', '/page-icons/file-browser.svg', '内容粘贴（文字/图片统一列表，服务器同步多机共享）', 'public'],
                ['电脑监控', 'https://feudal.ifree.page/pc-monitor/?v=20261208-pcm1', '/page-icons/chr_1035.png', '远程开机与操作记录（feudal.ifree.page/pc-monitor，不经过组网）', 'public'],
                ['考研公式大全', 'https://feudal.ifree.page/kaoyan-formula/?v=20261207-formula1', '/page-icons/chr_1065.png', '考研数学/机械公式本地大全（feudal.ifree.page/kaoyan-formula，不经过组网）', 'public'],
                ['AI 能力价格', 'https://feudal.ifree.page/ai-model-price/?v=20261207-price1', '/page-icons/chr_1070.png', '模型智力指数与 API 价格快照（feudal.ifree.page/ai-model-price，不经过组网）', 'public'],
                ['考研数学一', '/kaoyan/', '/page-icons/chr_1065.png', '考研数学一（固定入口自动跳当前局域网地址）', 'public'],
                ['Feudal3D', '/app/', '/page-icons/chr_1008.png', 'Feudal3D（固定入口自动跳当前局域网地址）', 'public'],
                ['Feudal3D 下载', 'https://feudal3d.infy.click/', '/page-icons/chr_1008.png', 'Feudal3D 安卓安装包与发布说明（feudal3d.infy.click，不经过组网）', 'public'],
            ],
        ],
        [
            'label' => '置顶',
            'items' => [
                ['FeudalWorld', '/feudalworld-tab', '/page-icons/chr_1011.png', 'FeudalWorld', 'mesh-tab'],
                ['懒石3D', 'svc:8897:/', '/page-icons/lazystones.ico', '本地懒石3D阅读器（列表+3D视图右键拖拽缩放）：打开 http://127.0.0.1:8897；服务未启动时先启动再打开', 'mesh-svc'],
                ['机电工坊3D', 'svc:8898:/', '/page-icons/jlc-mcbook.svg', '嘉立创机电工坊开源图纸 3D 阅读器（列表+Forface 3D 预览）：打开 http://127.0.0.1:8898；服务未启动时先启动再打开', 'mesh-svc'],
                ['换声网课', 'svc:8899:/', '/page-icons/bilibili.ico', '多课源 AI 换声网课播放器（线代、概率论等）：打开 http://127.0.0.1:8899；服务未启动时先启动再打开', 'mesh-svc'],
            ],
        ],
        [
            'label' => '学习',
            'items' => [
                ['每日两题', '/daily-quiz', '/page-icons/chr_1030.png', '每日两题', 'mesh-tab'],
                ['考研公式大全', 'https://feudal.ifree.page/kaoyan-formula/?v=20261207-formula1', '/page-icons/chr_1065.png', '考研数学一/机械设计基础公式本地速查（直连静态页）', 'public'],
                ['AI 机械需求', '/mech-challenge', '/page-icons/chr_1067.png', 'AI 出机械建模轨迹需求题', 'mesh-tab'],
                ['B站听歌', '/music-room', '/page-icons/chr_1068.png', 'B站听歌', 'mesh-tab'],
                ['AI 选课', '/course-picker', '/page-icons/chr_1067.png', 'AI 选课', 'mesh-tab'],
                ['机械原理新片', '/mech-video-watch', '/page-icons/chr_1067.png', 'B站机械原理最新发布视频', 'mesh-tab'],
                ['AI 监控室', '/ai-monitor', '/page-icons/chr_1069.png', 'AI 监控室', 'mesh-tab'],
                ['教学视频', '/math-videos', '/page-icons/chr_1030.png', '教学视频', 'mesh-tab'],
            ],
        ],
        [
            'label' => '常用',
            'items' => [
                ['AI 聊天', '/chat-lite', '/page-icons/chr_1002.png', 'AI 聊天', 'mesh-tab'],
                ['Devin', '/devin-dashboard', '/page-icons/chr_1070.png', 'Devin 会话总览', 'mesh-tab'],
                ['Cursor', '/cursor-dashboard', '/page-icons/chr_1002.png', 'Cursor Agent 会话总览', 'mesh-tab'],
                ['OpenCode', '/opencode-dashboard', '/page-icons/opencode.svg', 'OpenCode 会话总览', 'mesh-tab'],
                ['手绘', '/sketch', '/page-icons/chr_1064.png', '手绘', 'mesh-tab'],
                ['日程表', '/daily-schedule', '/page-icons/chr_1031.png', '日程表', 'mesh-tab'],
                ['订阅套餐', '/plan-cards', '/page-icons/chr_1032.png', '订阅套餐', 'mesh-tab'],
                ['用量查询', '/plan-quota', '/page-icons/chr_1033.png', '用量查询', 'mesh-tab'],
                ['AI 能力价格', 'https://feudal.ifree.page/ai-model-price/?v=20261207-price1', '/page-icons/chr_1070.png', 'AI 能力价格（直连静态页）', 'public'],
                ['舰C配队', '/kancolle-fleet', '/page-icons/kancolle-anchor.svg', '舰C配队 · 制空记录', 'mesh-tab'],
                ['零件出图状态', '/part-drawing', '/page-icons/chr_1015.png', '零件出图状态', 'mesh-tab'],
                ['自选下料（导出BOM）', '/custom-blanking-bom', '/page-icons/chr_1016.png', '自选下料（导出BOM）', 'mesh-tab'],
                ['出图尺寸记录', '/part-drawing-dimensions', '/page-icons/chr_1017.png', '出图尺寸记录', 'mesh-tab'],
                ['公差记录', '/drawing-tolerance', '/page-icons/chr_1018.png', '公差记录', 'mesh-tab'],
                ['可视化', '/benddim-visuals', '/page-icons/chr_1019.png', '可视化', 'mesh-tab'],
                ['文件浏览器', '/file-browser', '/page-icons/file-browser.svg', '文件浏览器', 'mesh-tab'],
                ['DeepSeek Harness', 'svc:3080:/', '/page-icons/deepseek.ico', '打开 http://127.0.0.1:3080；服务未启动时先启动再打开', 'mesh-svc'],
                ['股票模拟', 'svc:5174:/', '/page-icons/stock-web.svg', '打开 http://localhost:5174（stock-sim-qqbot/web）；服务未启动时先启动再打开', 'mesh-svc'],
                ['舰c魔改筛选页面', 'svc:8934:/', '/page-icons/kancolle-anchor.svg', '舰C魔改立绘筛选（与本机筛选页同步）', 'mesh-svc'],
                ['SD图库', 'svc:8123:/gallery/', '/page-icons/sd-gallery.svg', 'Stable Diffusion 出图图库（E:\\\\tmp 静态服务 :8123；webui 未跑时先用 python -m http.server 8123 于 E:\\\\tmp 启动）', 'mesh-svc'],
            ],
        ],
        [
            'label' => '工作流',
            'items' => [
                ['流程大厅', '/workflow-hall', '/page-icons/chr_1003.png', '流程大厅', 'mesh-tab'],
                ['AI 工作流程', '/ai-workflow', '/page-icons/chr_1004.png', 'AI 工作流程', 'mesh-tab'],
                ['建模工作流', '/modeling-workflow', '/page-icons/chr_1005.png', '建模工作流', 'mesh-tab'],
                ['Chili3D', '/chili3d', '/page-icons/chr_1006.png', 'Chili3D', 'mesh-tab'],
                ['机械组合建模', '/mech-assembly', '/page-icons/chr_1008.png', '机械组合建模', 'mesh-tab'],
                ['简易机器人', '/simple-robot', '/page-icons/chr_1009.png', '简易机器人', 'mesh-tab'],
                ['雷达避让', '/radar-teach', '/page-icons/chr_1010.png', '雷达避让', 'mesh-tab'],
                ['六足机器人', '/hexabot', '/page-icons/chr_1007.png', '六足机器人', 'mesh-tab'],
                ['FeudalWorld', '/feudalworld-tab', '/page-icons/chr_1011.png', 'FeudalWorld', 'mesh-tab'],
                ['老滚5随从', '/skyrim-ai', '/page-icons/chr_1012.png', '老滚5随从', 'mesh-tab'],
                ['GTA陪玩', '/gta-buddy', '/page-icons/chr_1013.png', 'GTA陪玩', 'mesh-tab'],
            ],
        ],
        [
            'label' => '零件',
            'items' => [
                ['多做零件清单', '/extra-part-list', '/page-icons/chr_1034.png', '多做零件清单', 'mesh-tab'],
                ['装配体 BOM', '/assembly-bom', '/page-icons/chr_1014.png', '装配体 BOM', 'mesh-tab'],
                ['配合模板', '/mate-annotation', '/page-icons/chr_1020.png', '配合模板', 'mesh-tab'],
                ['配合面核对', '/mate-face-visual', '/page-icons/chr_1021.png', '配合面核对', 'mesh-tab'],
                ['零件版本树', '/part-version-tree', '/page-icons/chr_1026.png', '零件版本树', 'mesh-tab'],
                ['零件库存', '/part-inventory', '/page-icons/chr_1050.png', '零件库存', 'mesh-tab'],
                ['手动备料', '/manual-material-prep', '/page-icons/chr_1051.png', '手动备料', 'mesh-tab'],
                ['备料计算', '/material-prep-calc', '/page-icons/chr_1052.png', '备料计算', 'mesh-tab'],
                ['插入整机', '/insert-machine', '/page-icons/chr_1053.png', '插入整机', 'mesh-tab'],
                ['订单管理', '/orders', '/page-icons/chr_1049.png', '订单管理', 'mesh-tab'],
            ],
        ],
        [
            'label' => '监控',
            'items' => [
                ['电脑监控', 'https://feudal.ifree.page/pc-monitor/?v=20261208-pcm1', '/page-icons/chr_1035.png', '远程开机与操作记录（直连静态页）', 'public'],
                ['服务监控', '/service-monitor', '/page-icons/chr_1036.png', '开机服务与常驻守护监控', 'mesh-tab'],
                ['电脑状态', '/fleet-machines', '/page-icons/chr_1036.png', '电脑状态', 'mesh-tab'],
                ['启动日志', '/t-startup-log', '/page-icons/chr_1037.png', '启动日志', 'mesh-tab'],
                ['Git 记录', '/git-log', '/page-icons/chr_1038.png', 'Git 记录', 'mesh-tab'],
                ['监督代理', '/supervisor-agent', '/page-icons/chr_1063.png', '监督代理', 'mesh-tab'],
                ['Mod 监控', '/mod-monitor', '/page-icons/chr_1069.png', 'Mod 监控', 'mesh-tab'],
                ['爬楼训练', '/quad-train', '/page-icons/chr_1063.png', '爬楼训练', 'mesh-tab'],
            ],
        ],
        [
            'label' => '语音',
            'items' => [
                ['语音试听', '/tts-audio', '/page-icons/chr_1041.png', '语音试听', 'mesh-tab'],
            ],
        ],
        [
            'label' => '笔记',
            'items' => [
                ['设计笔记', '/knowledge-graph', '/page-icons/chr_1027.png', '设计笔记', 'mesh-tab'],
                ['一般笔记', '/daily-notes', '/page-icons/chr_1040.png', '一般笔记', 'mesh-tab'],
            ],
        ],
        [
            'label' => '知识库',
            'items' => [
                ['日记', '/diary', '/page-icons/chr_1039.png', '日记', 'mesh-tab'],
                ['昨日复盘', '/yesterday-review', '/page-icons/chr_1042.png', '昨日复盘', 'mesh-tab'],
                ['arXiv 阅读', '/arxiv-reader', '/page-icons/chr_1043.png', 'arXiv 阅读', 'mesh-tab'],
                ['E-Hentai', '/ehentai', '/page-icons/chr_1044.png', 'E-Hentai', 'mesh-tab'],
                ['中文漫画', '/eh-manga', '/page-icons/eh-manga.svg', '中文漫画', 'mesh-tab'],
                ['Cosplay', '/cosplay', '/page-icons/cosplay.svg', 'Cosplay', 'mesh-tab'],
                ['日奈剧情演绎', '/hina-story-tab', '/page-icons/chr_1045.png', '日奈剧情演绎', 'mesh-tab'],
                ['自定义剧情', '/custom-story', '/page-icons/custom-story.svg', '自定义剧情', 'mesh-tab'],
                ['神楽大戦', '/kagurataisen', '/page-icons/chr_1046.png', '神楽大戦', 'mesh-tab'],
                ['GitHub', '/github', '/page-icons/chr_1047.png', 'GitHub', 'mesh-tab'],
                ['拓扑零件库', '/topology-registry', '/page-icons/chr_1022.png', '拓扑零件库', 'mesh-tab'],
                ['零件面标注', '/part-face-annotation', '/page-icons/chr_1023.png', '零件面标注', 'mesh-tab'],
                ['向量标注库', '/vector-labels', '/page-icons/chr_1024.png', '向量标注库', 'mesh-tab'],
                ['尺寸变更规则', '/dimension-change', '/page-icons/chr_1025.png', '尺寸变更规则', 'mesh-tab'],
                ['AI 记忆库', '/ai-memory', '/page-icons/chr_1028.png', 'AI 记忆库', 'mesh-tab'],
                ['代码记忆库', '/code-chat-memory', '/page-icons/chr_1029.png', '代码记忆库', 'mesh-tab'],
                ['图片向量库', '/image-vector', '/page-icons/chr_1048.png', '图片向量库', 'mesh-tab'],
                ['考研英语一', '/kaoyan-english', '/page-icons/chr_1066.png', '考研英语一', 'mesh-tab'],
                ['考研机械设计基础', '/kaoyan-mechanical', '/page-icons/chr_1067.png', '考研机械设计基础', 'mesh-tab'],
                ['考研公式大全', 'https://feudal.ifree.page/kaoyan-formula/?v=20261207-formula1', '/page-icons/chr_1065.png', '考研数学一/机械设计基础公式本地速查（直连静态页）', 'public'],
            ],
        ],
        [
            'label' => '命令',
            'items' => [
                ['Python 命令', '/python-commands', '/page-icons/chr_1054.png', 'Python 命令', 'mesh-tab'],
                ['Shell 命令', '/shell-commands', '/page-icons/chr_1055.png', 'Shell 命令', 'mesh-tab'],
                ['CAD 命令', '/cad-commands', '/page-icons/chr_1056.png', 'CAD 命令', 'mesh-tab'],
                ['CAD 几何标注', '/cad-annotation', '/page-icons/chr_1057.png', 'CAD 几何标注', 'mesh-tab'],
                ['计算命令', '/calculation-commands', '/page-icons/chr_1058.png', '计算命令', 'mesh-tab'],
            ],
        ],
        [
            'label' => '设置',
            'items' => [
                ['通用设置', '/general-settings', '/page-icons/chr_1062.png', '通用设置', 'mesh-tab'],
                ['模型设置', '/model-settings', '/page-icons/chr_1061.png', '模型设置', 'mesh-tab'],
                ['关于', '/about', '/page-icons/chr_1059.png', '关于', 'mesh-tab'],
            ],
        ],
    ];

    // ---------- 本地菜单同步（ifree-menu.json + ifree-menu-status.json） ----------
    // 由本机 scripts/sync-lan-gist.mjs 每分钟生成/上传：菜单来自 src/rootTabs.ts，状态来自端口探测。
    // 本机离线或某个服务没开时，依赖它的按钮自动隐藏；没有同步文件时退回上面的静态清单。
    $hiddenLocalButtons = 0;
    // 心跳文件每分钟上传一次，FTP 偶发超时时会晚一两分钟：给 10 分钟宽限，避免电脑开着却把按钮全藏了。
    $menuStatusMaxAgeSeconds = 600;
    $statusFresh = false;
    $statusData = null;
    $hubOnline = false;
    $portsOnline = [];
    $statusSignature = 'offline';
    $menuFile = __DIR__ . '/ifree-menu.json';
    $statusFile = __DIR__ . '/ifree-menu-status.json';
    if (is_file($menuFile)) {
        $menuData = json_decode((string) file_get_contents($menuFile), true);
        $statusData = is_file($statusFile) ? json_decode((string) file_get_contents($statusFile), true) : null;
        $statusFresh = is_array($statusData)
            && isset($statusData['updatedAt'])
            && (int) $statusData['updatedAt'] > 0
            && (time() - (int) $statusData['updatedAt']) <= $menuStatusMaxAgeSeconds;
        $hubOnline = $statusFresh && !empty($statusData['hub']);
        $portsOnline = $statusFresh && isset($statusData['ports']) && is_array($statusData['ports'])
            ? $statusData['ports']
            : [];
        if (is_array($menuData) && isset($menuData['sections']) && is_array($menuData['sections'])) {
            $syncedSections = [];
            foreach ($menuData['sections'] as $menuSec) {
                if (!is_array($menuSec) || !isset($menuSec['items']) || !is_array($menuSec['items'])) {
                    continue;
                }
                $syncedItems = [];
                foreach ($menuSec['items'] as $menuItem) {
                    if (!is_array($menuItem)) {
                        continue;
                    }
                    $mKind = isset($menuItem['kind']) && is_string($menuItem['kind']) ? $menuItem['kind'] : 'public';
                    $mSpec = isset($menuItem['spec']) && is_string($menuItem['spec']) ? $menuItem['spec'] : '';
                    $mPort = isset($menuItem['port']) ? (string) $menuItem['port'] : '';
                    if ($mKind === 'mesh-tab' && !$hubOnline) {
                        $hiddenLocalButtons++;
                        continue;
                    }
                    if ($mKind === 'mesh-svc') {
                        if ($mPort === '' && str_starts_with($mSpec, 'svc:')) {
                            $svcParts = explode(':', substr($mSpec, 4), 2);
                            $mPort = isset($svcParts[0]) ? $svcParts[0] : '';
                        }
                        if (!($statusFresh && !empty($portsOnline[$mPort]))) {
                            $hiddenLocalButtons++;
                            continue;
                        }
                    }
                    $syncedItems[] = [
                        isset($menuItem['label']) && is_string($menuItem['label']) ? $menuItem['label'] : '',
                        $mSpec,
                        isset($menuItem['icon']) && is_string($menuItem['icon']) ? $menuItem['icon'] : '',
                        isset($menuItem['title']) && is_string($menuItem['title']) ? $menuItem['title'] : '',
                        $mKind,
                    ];
                }
                if (count($syncedItems) > 0) {
                    $syncedSections[] = [
                        'label' => isset($menuSec['label']) && is_string($menuSec['label']) ? $menuSec['label'] : '',
                        'items' => $syncedItems,
                    ];
                }
            }
            if (count($syncedSections) > 0) {
                $sections = $syncedSections;
            }
        }
    }

    // 前端轮询 ifree-menu-status.json 用：状态签名与当前渲染时一致（离线 / hub + 各端口在线位）。
    // 页面打开时可能正好在电脑离线或同步卡顿期间，之后电脑开机/服务起来时自动刷新，不用手动刷。
    if ($statusFresh) {
        $sigPorts = [];
        foreach ($portsOnline as $sigPort => $sigUp) {
            $sigPorts[(string) $sigPort] = !empty($sigUp);
        }
        ksort($sigPorts, SORT_STRING);
        $sigParts = [];
        foreach ($sigPorts as $sigPort => $sigUp) {
            $sigParts[] = $sigPort . '=' . ($sigUp ? '1' : '0');
        }
        $statusSignature = 'online|hub=' . ($hubOnline ? '1' : '0') . '|' . implode('&', $sigParts);
    }

    echo '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">';
    echo '<meta name="viewport" content="width=device-width,initial-scale=1">';
    echo '<title>' . htmlspecialchars($pageTitle, ENT_QUOTES, 'UTF-8') . '</title>';
    echo '<style>
:root{font-family:"Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif;font-size:13px;line-height:1.45;color:#1a1a1a;background:#f0f2f5}
*{box-sizing:border-box}
html,body{margin:0;min-height:100dvh;background:#f0f2f5}
.menu-home{max-width:1080px;margin:0 auto;padding:20px 24px 40px}
.menu-home-websearch{margin:0 0 8px}
.menu-home-engines{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 8px}
.menu-home-engine{padding:6px 12px;border-radius:8px;border:1px solid #e5e6eb;background:#fff;font:inherit;font-size:13px;color:#1d2129;cursor:pointer}
.menu-home-engine:hover{background:#e8f3ff;border-color:#94bfff}
.menu-home-engine.is-active{background:#e8f3ff;border-color:#4080ff;color:#165dff;font-weight:600}
.menu-home-search-row{display:flex;gap:8px;align-items:stretch}
.menu-home-search{width:100%;box-sizing:border-box;padding:10px 14px;border:1px solid #e5e6eb;border-radius:8px;font:inherit;font-size:15px;background:#fff;color:#1d2129;flex:1;min-width:0}
.menu-home-search:focus{outline:none;border-color:#4080ff}
.menu-home-search-btn{flex:0 0 auto;padding:10px 16px;border-radius:8px;border:1px solid #4080ff;background:#165dff;color:#fff;font:inherit;font-size:14px;font-weight:600;cursor:pointer;white-space:nowrap}
.menu-home-search-btn:active{transform:scale(.98)}
.menu-home-hint{margin:8px 2px 0;color:#86909c;font-size:12px}
.menu-home-svcbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:18px 0 0}
.menu-home-svc-btn{padding:6px 12px;border-radius:8px;border:1px solid #e5e6eb;background:#fff;font:inherit;font-size:13px;color:#1d2129;cursor:pointer}
.menu-home-svc-btn:hover{background:#e8f3ff;border-color:#94bfff}
.menu-home-svc-btn[aria-expanded="true"]{background:#e8f3ff;border-color:#4080ff;color:#165dff;font-weight:600}
.menu-home-svc-now{margin:0;color:#165dff;font-size:12px}
.menu-home-svc-panel{margin-top:8px;background:#fff;border:1px solid #e5e6eb;border-radius:10px;padding:14px 16px 16px}
.menu-home-svc-panel label{display:block;margin:0 0 8px;font-size:13px;font-weight:600;color:#4e5969}
.menu-home-svc-actions{margin-top:8px}
.menu-home-svc-addrs{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0 0;width:100%}
.menu-home-svc-addrs[hidden]{display:none!important}
.menu-home-svc-addr-label{margin:0 2px 0 0;color:#86909c;font-size:12px}
.menu-home-svc-addr-list{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 8px;min-height:28px}
.menu-home-svc-addr-chip{display:inline-flex;align-items:center;gap:2px;max-width:100%}
.menu-home-svc-addrs .menu-home-engine,.menu-home-svc-addr-chip .menu-home-engine{word-break:break-all;white-space:normal;text-align:left;line-height:1.3}
.menu-home-svc-addr-del{padding:0 8px;min-height:28px;border-radius:8px;border:1px solid #e5e6eb;background:#fff;font:inherit;color:#86909c;cursor:pointer}
.menu-home-svc-addr-del:hover{background:#ffece8;border-color:#f53f3f;color:#f53f3f}
.menu-home-svc-panel .menu-home-search-row{margin-top:0}
.menu-home-sections{margin-top:18px;display:flex;flex-direction:column;gap:18px}
.menu-home-section{background:#fff;border:1px solid #e5e6eb;border-radius:10px;padding:14px 16px 16px}
.menu-home-head{margin:0 0 10px;font-size:13px;font-weight:600;color:#4e5969}
.menu-home-items{display:flex;flex-wrap:wrap;gap:8px}
.menu-home-item{padding:8px 14px;border-radius:8px;border:1px solid #e5e6eb;background:#f7f8fa;font:inherit;color:#1d2129;text-decoration:none;display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.menu-home-item:hover{background:#e8f3ff;border-color:#94bfff}
.menu-home-item-icon{width:20px;height:22px;object-fit:cover;border-radius:5px;flex:0 0 auto}
.menu-home-section--schedule .menu-home-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px}
.menu-home-schedule-date{margin:0;font-weight:500;color:#86909c;font-size:12px}
.menu-home-schedule-meta{margin:0 0 6px;color:#165dff;font-size:12px;font-weight:600}
.menu-home-schedule-summary{margin:0 0 10px;color:#4e5969;font-size:13px}
.menu-home-schedule-empty{margin:0;color:#86909c;font-size:13px;line-height:1.5}
.menu-home-schedule-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.menu-home-schedule-row{display:flex;align-items:flex-start;gap:8px;padding:6px 8px;border-radius:8px;background:#f7f8fa;border:1px solid #eef0f3}
.menu-home-schedule-row.is-done{opacity:.62}
.menu-home-schedule-row.is-done .menu-home-schedule-title{text-decoration:line-through}
.menu-home-schedule-dot{width:8px;height:8px;border-radius:50%;flex:0 0 auto;margin-top:5px}
.menu-home-schedule-time{flex:0 0 auto;min-width:5.5em;font-variant-numeric:tabular-nums;color:#86909c;font-size:12px}
.menu-home-schedule-title{flex:1;min-width:0;color:#1d2129}
.menu-home-schedule-actions{margin:12px 0 0}
@media (pointer:coarse){
  .menu-home-item{padding:10px 14px;min-height:40px}
  .menu-home-engine{min-height:36px}
  .menu-home-search-btn{min-height:40px}
  .menu-home-svc-btn{min-height:36px}
  .menu-home-svc-addr-del{min-height:36px}
}
@media (max-width:767px){
  .menu-home{padding:16px 12px 32px}
}
</style></head><body><div class="menu-home">';
    echo '<form id="webSearchForm" class="menu-home-websearch" action="https://www.bing.com/search" method="get" target="_blank">';
    echo '<div class="menu-home-engines" role="group" aria-label="搜索引擎">';
    echo '<button type="button" class="menu-home-engine is-active" data-engine="bing" aria-pressed="true">Bing</button>';
    echo '<button type="button" class="menu-home-engine" data-engine="google" aria-pressed="false">Google</button>';
    echo '<button type="button" class="menu-home-engine" data-engine="duckduckgo" aria-pressed="false">DuckDuckGo</button>';
    echo '<button type="button" class="menu-home-engine" data-engine="yandex" aria-pressed="false">Yandex</button>';
    echo '</div>';
    echo '<div class="menu-home-search-row">';
    echo '<input type="search" class="menu-home-search" id="webSearchQ" name="q" placeholder="必应搜索…（回车新标签页打开）" enterkeyhint="search" autocomplete="off">';
    echo '<button type="submit" class="menu-home-search-btn">搜索</button>';
    echo '</div></form>';
    echo '<p class="menu-home-hint">用本地网络打开。本机页面和端口服务默认使用服务器同步的当前局域网 IP；同步失败时才回退组网地址。本机服务状态变化后本页会自动刷新。</p>';
    if ($hiddenLocalButtons > 0) {
        echo '<p class="menu-home-hint">本机有 ' . (int) $hiddenLocalButtons . ' 个入口当前不可用（服务未启动或电脑离线），已暂时隐藏。</p>';
    }
    echo '<div class="menu-home-sections">';
    echo '<section class="menu-home-section menu-home-section--schedule" id="menuHomeTodaySchedule">';
    echo '<h2 class="menu-home-head"><span>今日日程</span>';
    echo '<span class="menu-home-schedule-date">' . htmlspecialchars($today, ENT_QUOTES, 'UTF-8');
    if ($scheduleWeekday !== '') {
        echo ' · ' . htmlspecialchars($scheduleWeekday, ENT_QUOTES, 'UTF-8');
    }
    echo '</span></h2>';
    echo '<div id="menuHomeTodayScheduleBody">';
    echo renderTodayScheduleItems($scheduleBlob, $today, $scheduleFullHref);
    echo '</div></section>';
    foreach ($sections as $sec) {
        echo '<section class="menu-home-section">';
        echo '<h2 class="menu-home-head">' . htmlspecialchars($sec['label'], ENT_QUOTES, 'UTF-8') . '</h2>';
        echo '<div class="menu-home-items">';
        foreach ($sec['items'] as $item) {
            [$label, $spec, $icon, $title, $kind] = $item;
            $href = htmlspecialchars(resolveHubHref($spec, $kind), ENT_QUOTES, 'UTF-8');
            $lab = htmlspecialchars($label, ENT_QUOTES, 'UTF-8');
            $tit = htmlspecialchars($title, ENT_QUOTES, 'UTF-8');
            $src = htmlspecialchars($icon, ENT_QUOTES, 'UTF-8');
            $kindAttr = '';
            if ($kind === 'mesh-svc') {
                $kindAttr = ' data-svc="1"';
            } elseif ($kind === 'mesh-tab') {
                $kindAttr = ' data-tab="1"';
            }
            echo '<a class="menu-home-item" href="' . $href . '" title="' . $tit . '" target="_blank" rel="noreferrer"' . $kindAttr . '>';
            echo '<img class="menu-home-item-icon" src="' . $src . '" alt="">';
            echo $lab;
            echo '</a>';
        }
        echo '</div></section>';
    }
    echo '</div>';
    echo '<div class="menu-home-svcbar">';
    echo '<button type="button" class="menu-home-svc-btn" id="svcHostBtn" aria-expanded="false" aria-controls="svcHostPanel">设置端口地址</button>';
    echo '<span class="menu-home-svc-now" id="svcHostNow" hidden></span>';
    echo '<div class="menu-home-svc-addrs" id="svcAddrBar" hidden></div>';
    echo '</div>';
    echo '<div class="menu-home-svc-panel" id="svcHostPanel" hidden>';
    echo '<label for="svcHostInput">本机服务地址</label>';
    echo '<div class="menu-home-svc-addr-list" id="svcAddrList"></div>';
    echo '<div class="menu-home-search-row">';
    echo '<input type="url" class="menu-home-search" id="svcHostInput" placeholder="http://win-omd7fborb2f" value="http://win-omd7fborb2f" inputmode="url" autocomplete="off" spellcheck="false">';
    echo '<button type="button" class="menu-home-search-btn" id="svcHostAddBtn">添加</button>';
    echo '</div>';
    echo '<div class="menu-home-svc-actions">';
    echo '<button type="button" class="menu-home-engine" id="svcHostReset">恢复默认</button>';
    echo '</div>';
    echo '<p class="menu-home-hint">一般不用设置：主页已经自动使用 latest.json 里的当前局域网 IP。只有需要临时强制走某个组网/备用地址时，才在这里添加并点选；端口条目只借用该地址的主机，仍保留自己的端口。</p>';
    echo '<p class="menu-home-hint" id="svcHostMsg" hidden></p>';
    echo '</div>';
    echo '</div>';
    echo '<script>';
    echo '(function(){';
    echo 'var KEY="ifree-hub-search-engine";';
    echo 'var engines={';
    echo 'bing:{action:"https://www.bing.com/search",param:"q",ph:"必应搜索…（回车新标签页打开）"},';
    echo 'google:{action:"https://www.google.com/search",param:"q",ph:"Google 搜索…（回车新标签页打开）"},';
    echo 'duckduckgo:{action:"https://duckduckgo.com/",param:"q",ph:"DuckDuckGo 搜索…（回车新标签页打开）"},';
    echo 'yandex:{action:"https://yandex.com/search/",param:"text",ph:"Yandex 搜索…（回车新标签页打开）"}';
    echo '};';
    echo 'var form=document.getElementById("webSearchForm");';
    echo 'var input=document.getElementById("webSearchQ");';
    echo 'if(!form||!input)return;';
    echo 'var btns=form.querySelectorAll(".menu-home-engine");';
    echo 'function apply(id){var e=engines[id]||engines.bing;form.action=e.action;input.name=e.param;input.placeholder=e.ph;';
    echo 'btns.forEach(function(b){var on=b.getAttribute("data-engine")===id;b.classList.toggle("is-active",on);b.setAttribute("aria-pressed",on?"true":"false");});';
    echo 'try{localStorage.setItem(KEY,id);}catch(err){}}';
    echo 'var saved=null;try{saved=localStorage.getItem(KEY);}catch(err){}';
    echo 'apply(saved&&engines[saved]?saved:"bing");';
    echo 'btns.forEach(function(b){b.addEventListener("click",function(){apply(b.getAttribute("data-engine"));input.focus();});});';
    echo 'form.addEventListener("submit",function(ev){var q=input.value.trim();if(!q){ev.preventDefault();return;}';
    echo 'var id="bing";btns.forEach(function(b){if(b.classList.contains("is-active"))id=b.getAttribute("data-engine");});';
    echo 'var e=engines[id]||engines.bing;ev.preventDefault();';
    echo 'var sep=e.action.indexOf("?")>=0?"&":"?";';
    echo 'window.open(e.action+sep+e.param+"="+encodeURIComponent(q),"_blank","noopener");});';
    echo '})();';


    echo '(function(){';
    echo 'var HOST_KEY="ifree-hub-svc-host-v2";';
    echo 'var CFG_KEY="ifree-hub-svc-config-v2";';
    echo 'var SERVER_LAN=' . json_encode($lanBaseForJs, JSON_UNESCAPED_SLASHES) . ';';
    echo 'var SUGGEST="http://win-omd7fborb2f";';
    echo 'var btn=document.getElementById("svcHostBtn");';
    echo 'var panel=document.getElementById("svcHostPanel");';
    echo 'var input=document.getElementById("svcHostInput");';
    echo 'var addBtn=document.getElementById("svcHostAddBtn");';
    echo 'var reset=document.getElementById("svcHostReset");';
    echo 'var now=document.getElementById("svcHostNow");';
    echo 'var msg=document.getElementById("svcHostMsg");';
    echo 'var addrBar=document.getElementById("svcAddrBar");';
    echo 'var addrList=document.getElementById("svcAddrList");';
    echo 'if(!btn||!panel||!input||!addBtn||!reset||!addrBar||!addrList)return;';
    echo 'function showMsg(text,isErr){if(!msg)return;msg.textContent=text||"";msg.hidden=!text;msg.style.color=isErr?"#f53f3f":"#86909c";}';
    echo 'function lsGet(k){try{return localStorage.getItem(k);}catch(err){return null;}}';
    echo 'function lsSet(k,v){try{localStorage.setItem(k,v);return true;}catch(err){return false;}}';
    echo 'function lsDel(k){try{localStorage.removeItem(k);}catch(err){}}';
    echo 'function parseAddress(raw){var s=String(raw||"").trim();if(!s)return null;if(!/^https?:\\/\\//i.test(s))s="http://"+s;try{var u=new URL(s);if(!u.hostname)return null;return u.protocol+"//"+u.hostname+(u.port?":"+u.port:"");}catch(err){return null;}}';
    echo 'function hostOnly(addr){try{var u=new URL(addr);return u.protocol+"//"+u.hostname;}catch(err){return "";}}';
    echo 'function isPrivateLanHost(h){var s=String(h||"").toLowerCase();if(!/^\\d+\\.\\d+\\.\\d+\\.\\d+$/.test(s))return false;if(/^192\\.168\\./.test(s)||/^10\\./.test(s))return true;var p=s.split(".");if(p[0]==="172"){var n=parseInt(p[1],10);return n>=16&&n<=31;}return false;}';
    echo 'function replaceLanHost(addr,newHost){try{var u=new URL(addr);if(!isPrivateLanHost(u.hostname))return addr;u.hostname=newHost;return u.protocol+"//"+u.hostname+(u.port?":"+u.port:"");}catch(err){return addr;}}';
    echo 'function reconcileLanCfg(cfg){var srv=parseAddress(SERVER_LAN);if(!srv||!cfg||!cfg.selected)return cfg;var srvHost=srv.hostname;try{var selHost=new URL(cfg.selected).hostname;}catch(err){return cfg;}if(!isPrivateLanHost(selHost)||!isPrivateLanHost(srvHost)||selHost===srvHost)return cfg;var oldHost=selHost;cfg.addresses=cfg.addresses.map(function(a){return replaceLanHost(a,srvHost);});cfg.selected=replaceLanHost(cfg.selected,srvHost);var seen={};cfg.addresses=cfg.addresses.filter(function(a){if(!a||seen[a])return false;seen[a]=1;return true;});if(cfg.selected&&cfg.addresses.indexOf(cfg.selected)<0)cfg.addresses.unshift(cfg.selected);saveCfg(cfg);showMsg("局域网 IP 已从 "+oldHost+" 同步为 "+srvHost,false);return cfg;}';
    echo 'function emptyCfg(){return {addresses:[],selected:""};}';
    echo 'function normalizeCfg(c){var cfg=emptyCfg();if(!c||typeof c!=="object")return cfg;var seen={};(Array.isArray(c.addresses)?c.addresses:[]).forEach(function(a){var n=parseAddress(a);if(!n||seen[n])return;seen[n]=1;cfg.addresses.push(n);});var sel=parseAddress(c.selected||"");cfg.selected=(sel&&cfg.addresses.indexOf(sel)>=0)?sel:(cfg.addresses[0]||"");return cfg;}';
    echo 'function migrateToAddresses(c){if(c&&Array.isArray(c.addresses))return normalizeCfg(c);if(c&&c.host){var base=parseAddress(c.host);if(!base)return emptyCfg();var u=new URL(base);var bare=u.protocol+"//"+u.hostname;var addresses=[];function add(a){if(a&&addresses.indexOf(a)<0)addresses.push(a);}add(bare);if(u.port)add(base);(Array.isArray(c.ports)?c.ports:[]).forEach(function(p){var n=parseInt(String(p),10);if(!isFinite(n)||n<1||n>65535)return;if(n===80&&u.protocol==="http:")add(bare);else if(n===443&&u.protocol==="https:")add(bare);else add(bare+":"+n);});var selected="";if(c.selected===""||c.selected==null)selected=bare;else if(typeof c.selected==="string"&&!/^\\d+$/.test(String(c.selected).trim())&&parseAddress(c.selected))selected=parseAddress(c.selected);else{var n=parseInt(String(c.selected),10);if(n===80&&u.protocol==="http:")selected=bare;else if(n===443&&u.protocol==="https:")selected=bare;else if(isFinite(n)&&n>=1&&n<=65535)selected=bare+":"+n;else selected=bare;}if(addresses.indexOf(selected)<0)selected=addresses[0]||"";return normalizeCfg({addresses:addresses,selected:selected});}return emptyCfg();}';
    echo 'function saveCfg(cfg){cfg=normalizeCfg(cfg);if(!lsSet(CFG_KEY,JSON.stringify(cfg)))return null;if(cfg.selected)lsSet(HOST_KEY,cfg.selected);else lsDel(HOST_KEY);return cfg;}';
    echo 'function readCfg(){var raw=lsGet(CFG_KEY);if(raw){try{var parsed=JSON.parse(raw);var cfg=migrateToAddresses(parsed);if(!Array.isArray(parsed.addresses))saveCfg(cfg);return cfg;}catch(err){}}var old=lsGet(HOST_KEY);if(old){var addr=parseAddress(old);if(addr){var cfg={addresses:[addr],selected:addr};return saveCfg(cfg)||cfg;}}return emptyCfg();}';
    echo 'function origHref(a){var orig=a.getAttribute("data-href-default");if(!orig){orig=a.getAttribute("href")||"";a.setAttribute("data-href-default",orig);}return orig;}';
    echo 'function pathOf(u){return u.pathname+(u.search||"")+(u.hash||"");}';
    echo 'function apply(){var cfg=reconcileLanCfg(readCfg());';
    echo 'document.querySelectorAll(\'a[data-svc="1"]\').forEach(function(a){var orig=origHref(a);if(!cfg.selected){a.href=orig;return;}try{var u=new URL(orig,location.href);var host=hostOnly(cfg.selected);a.href=host+(u.port?":"+u.port:"")+pathOf(u);}catch(err){}});';
    echo 'document.querySelectorAll(\'a[data-tab="1"]\').forEach(function(a){var orig=origHref(a);if(!cfg.selected){a.href=orig;return;}try{var u=new URL(orig,location.href);a.href=cfg.selected+pathOf(u);}catch(err){}});';
    echo 'if(now){if(cfg.selected){now.textContent="当前："+cfg.selected;now.hidden=false;}else{now.textContent="";now.hidden=true;}}';
    echo 'renderAddrs(cfg);}';
    echo 'function mkPill(addr,selected){var b=document.createElement("button");b.type="button";b.className="menu-home-engine"+(addr===selected?" is-active":"");b.setAttribute("data-addr",addr);b.setAttribute("aria-pressed",addr===selected?"true":"false");b.textContent=addr;b.title=addr;b.addEventListener("click",function(){var cfg=readCfg();cfg.selected=addr;if(!saveCfg(cfg)){showMsg("无法保存到本机",true);return;}apply();});return b;}';
    echo 'function renderAddrs(cfg){var has=!!(cfg&&cfg.addresses&&cfg.addresses.length);addrBar.hidden=!has;addrBar.innerHTML="";if(has){var lab=document.createElement("span");lab.className="menu-home-svc-addr-label";lab.textContent="端口地址";addrBar.appendChild(lab);cfg.addresses.forEach(function(a){addrBar.appendChild(mkPill(a,cfg.selected));});}';
    echo 'addrList.innerHTML="";if(!cfg.addresses.length){var empty=document.createElement("span");empty.className="menu-home-hint";empty.style.margin="0";empty.textContent="还没有添加地址，可添加 http://win-omd7fborb2f 等。";addrList.appendChild(empty);}cfg.addresses.forEach(function(a){var wrap=document.createElement("span");wrap.className="menu-home-svc-addr-chip";wrap.appendChild(mkPill(a,cfg.selected));var x=document.createElement("button");x.type="button";x.className="menu-home-svc-addr-del";x.setAttribute("aria-label","删除地址 "+a);x.textContent="×";x.addEventListener("click",function(ev){ev.preventDefault();ev.stopPropagation();var cfg2=readCfg();cfg2.addresses=cfg2.addresses.filter(function(v){return v!==a;});if(cfg2.selected===a)cfg2.selected=cfg2.addresses[0]||"";if(!saveCfg(cfg2)){showMsg("无法保存到本机",true);return;}apply();});wrap.appendChild(x);addrList.appendChild(wrap);});}';
    echo 'function addAddress(){var addr=parseAddress(input.value);if(!addr){showMsg("请输入有效地址，例如 http://win-omd7fborb2f 或 http://win-omd7fborb2f:8080",true);return;}var cfg=readCfg();if(cfg.addresses.indexOf(addr)>=0){cfg.selected=addr;showMsg("该地址已在列表中，已选中。",false);}else{cfg.addresses.push(addr);cfg.selected=addr;showMsg("已添加并选中 "+addr,false);}if(!saveCfg(cfg)){showMsg("无法保存到本机",true);return;}input.value=SUGGEST;apply();}';
    echo 'btn.addEventListener("click",function(){var open=panel.hidden;panel.hidden=!open;btn.setAttribute("aria-expanded",open?"true":"false");if(!panel.hidden){if(!input.value)input.value=SUGGEST;input.focus();input.select();showMsg("",false);}});';
    echo 'addBtn.addEventListener("click",addAddress);';
    echo 'input.addEventListener("keydown",function(ev){if(ev.key==="Enter"){ev.preventDefault();addAddress();}});';
    echo 'reset.addEventListener("click",function(){lsDel(CFG_KEY);lsDel(HOST_KEY);input.value=SUGGEST;apply();showMsg("已恢复默认地址。",false);});';
    echo 'apply();window.__ifreeHubApplySvcHosts=apply;';
    echo '})();';
    echo '(function(){';
    echo 'var TODAY=' . json_encode($today, JSON_UNESCAPED_SLASHES) . ';';
    echo 'var FULL_HREF=' . json_encode($scheduleFullHref, JSON_UNESCAPED_SLASHES) . ';';
    echo 'var body=document.getElementById("menuHomeTodayScheduleBody");';
    echo 'if(!body)return;';
    echo 'var CAT={study:"#2563eb",exercise:"#16a34a",life:"#78716c",fun:"#db2777",other:"#64748b"};';
    echo 'function esc(s){return String(s||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/"/g,"&quot;");}';
    echo 'function render(blob){';
    echo 'if(!blob||blob.date!==TODAY||!blob.exists||!blob.schedule){body.innerHTML=\'<p class="menu-home-schedule-empty">本机 sync-lan-gist 会把今天的日程同步到此页；也可以在局域网打开完整日程表编辑。</p><p class="menu-home-schedule-actions"><a class="menu-home-item" href="\'+esc(FULL_HREF)+\'" target="_blank" rel="noreferrer" data-tab="1">打开完整日程表</a></p>\';return;}';
    echo 'var items=Array.isArray(blob.schedule.items)?blob.schedule.items:[];';
    echo 'var rows=[];items.forEach(function(it,i){if(!it||typeof it.title!=="string"||!it.title.trim())return;rows.push({it:it,title:it.title.trim(),start:typeof it.start==="string"?it.start:"",i:i});});';
    echo 'rows.sort(function(a,b){var sa=a.start||"99:99",sb=b.start||"99:99";return sa===sb?a.i-b.i:(sa<sb?-1:1);});';
    echo 'if(!rows.length){body.innerHTML=\'<p class="menu-home-schedule-empty">今天还没有日程条目。在 ZCode 里说「生成今天日程表」，或打开完整页套用模板。</p><p class="menu-home-schedule-actions"><a class="menu-home-item" href="\'+esc(FULL_HREF)+\'" target="_blank" rel="noreferrer" data-tab="1">打开完整日程表</a></p>\';return;}';
    echo 'var done=0;rows.forEach(function(r){if(r.it.done)done++;});';
    echo 'var html=\'<p class="menu-home-schedule-meta">今日完成 \'+done+"/"+rows.length+\'</p>\';';
    echo 'if(blob.schedule.summary)html+=\'<p class="menu-home-schedule-summary">\'+esc(blob.schedule.summary)+\'</p>\';';
    echo 'html+=\'<ul class="menu-home-schedule-list">\';';
    echo 'rows.forEach(function(r){var it=r.it,start=r.start,end=typeof it.end==="string"?it.end:"",cat=CAT[it.category]||CAT.other,time=start?(end?start+"–"+end:start):"不限时";';
    echo 'html+=\'<li class="menu-home-schedule-row\'+(it.done?" is-done":"")+\'"><span class="menu-home-schedule-dot" style="background:\'+cat+\'"></span><span class="menu-home-schedule-time">\'+esc(time)+\'</span><span class="menu-home-schedule-title">\'+esc(r.title)+\'</span></li>\';});';
    echo 'html+=\'</ul><p class="menu-home-schedule-actions"><a class="menu-home-item" href="\'+esc(FULL_HREF)+\'" target="_blank" rel="noreferrer" data-tab="1">打开完整日程表</a></p>\';';
    echo 'body.innerHTML=html;if(window.__ifreeHubApplySvcHosts)window.__ifreeHubApplySvcHosts();}';
    echo 'function refresh(){fetch("/today-schedule.json?t="+Date.now(),{cache:"no-store"}).then(function(r){return r.ok?r.json():null;}).then(function(d){if(d)render(d);}).catch(function(){});}';
    echo 'setInterval(refresh,60000);';
    echo '})();';
    // 本机状态心跳变化时自动重载：电脑开机/服务升起后，早先打开的标签页也能自动找回按钮。
    echo 'var MENU_STATUS_SIG=' . json_encode($statusSignature, JSON_UNESCAPED_SLASHES) . ';';
    echo 'var MENU_STATUS_SERVER_NOW=' . time() . ';';
    echo 'var MENU_STATUS_CLIENT_NOW=Date.now();';
    echo '(function(){';
    echo 'if(!window.fetch)return;';
    echo 'function sig(d){';
    echo 'var serverNow=MENU_STATUS_SERVER_NOW+(Date.now()-MENU_STATUS_CLIENT_NOW)/1000;';
    echo 'if(!d||typeof d.updatedAt!=="number"||(serverNow-d.updatedAt)>' . $menuStatusMaxAgeSeconds . ')return "offline";';
    echo 'var ports={};if(d.ports&&typeof d.ports==="object"){Object.keys(d.ports).sort().forEach(function(k){ports[k]=d.ports[k]?1:0;});}';
    echo 'var parts=Object.keys(ports).map(function(k){return k+"="+ports[k];}).join("&");';
    echo 'return "online|hub="+(d.hub?1:0)+"|"+parts;';
    echo '}';
    echo 'function check(){fetch("/ifree-menu-status.json?t="+Date.now(),{cache:"no-store"}).then(function(r){return r.ok?r.json():null;}).then(function(d){';
    echo 'var tag=((document.activeElement||{}).tagName||"").toUpperCase();';
    echo 'if(sig(d)!==MENU_STATUS_SIG&&tag!=="INPUT"&&tag!=="TEXTAREA"&&tag!=="SELECT"){location.reload();}';
    echo '}).catch(function(){});}';
    echo 'setInterval(check,60000);';
    echo '})();';
    echo '</script></body></html>';

}

// HTML 主页不再走组网续连 UI（含 ?reconnect=1 / ?go=mesh）。机读 JSON 仍走后面的逻辑。
$wantJsonEarly = (isset($_GET['format']) && $_GET['format'] === 'json')
    || (isset($_SERVER['HTTP_ACCEPT']) && stripos((string) $_SERVER['HTTP_ACCEPT'], 'application/json') !== false);
if (!$wantJsonEarly) {
    showDirectHome();
    exit;
}

$skipCache = isset($_GET['refresh']) && $_GET['refresh'] === '1';
$forceReconnect = isset($_GET['reconnect']) && $_GET['reconnect'] === '1';
$path = isset($_GET['path']) ? (string)$_GET['path'] : '';
$go = isset($_GET['go']) ? strtolower(trim((string)$_GET['go'])) : '';

// Prefer local latest.json (FTP-updated); Gist raw CDN can lag hours behind API.
$latest = readLatestFromFile($localLatest, 0);
if (!$latest) {
    $latest = fetchLatestFromGistRaw($gistUser, $gistId);
}
$httpsUrl = is_array($latest) ? ($latest['httpsUrl'] ?? null) : null;
$httpUrl = is_array($latest) ? ($latest['httpUrl'] ?? null) : null;
$meshUrl = is_array($latest) ? ($latest['url'] ?? null) : null;
$meshOk = is_array($latest) && array_key_exists('meshOk', $latest) ? $latest['meshOk'] : null;
$checkedAt = is_array($latest) && !empty($latest['checkedAt']) && is_string($latest['checkedAt']) ? $latest['checkedAt'] : '';
if ($meshUrl && isValidTunnelUrl($meshUrl)) {
    writeUrlToCache($cacheFile, $meshUrl, $httpsUrl, $httpUrl);
} elseif (!$skipCache) {
    $cached = readLatestFromFile($cacheFile, $cacheMaxAgeSeconds);
    if ($cached) {
        $meshUrl = $cached['url'];
        if (!$httpsUrl) {
            $httpsUrl = $cached['httpsUrl'] ?? null;
        }
        if (!$httpUrl) {
            $httpUrl = $cached['httpUrl'] ?? null;
        }
        if ($meshOk === null && array_key_exists('meshOk', $cached)) {
            $meshOk = $cached['meshOk'];
        }
        if ($checkedAt === '' && !empty($cached['checkedAt'])) {
            $checkedAt = (string) $cached['checkedAt'];
        }
    }
}
if (!$meshUrl && $fallbackUrl && preg_match('#^https?://#', $fallbackUrl)) {
    $meshUrl = $fallbackUrl;
}
if (!$meshUrl) {
    $meshUrl = '';
}
if (!$httpsUrl) {
    $httpsUrl = '';
}
if (!$httpUrl) {
    $httpUrl = '';
}
if (!$checkedAt) {
    $checkedAt = '';
}
if ($httpsUrl !== '' && isValidTunnelUrl($httpsUrl)) {
    $meshUrl = $httpsUrl;
} elseif ($httpUrl !== '' && isValidTunnelUrl($httpUrl)) {
    $meshUrl = $httpUrl;
}

$wantJson = (isset($_GET['format']) && $_GET['format'] === 'json')
    || (isset($_SERVER['HTTP_ACCEPT']) && stripos((string)$_SERVER['HTTP_ACCEPT'], 'application/json') !== false);

if ($wantJson) {
    header('Content-Type: application/json; charset=utf-8');
    if ($meshUrl !== '' && isValidTunnelUrl($meshUrl)) {
        $out = [
            'ok' => true,
            'url' => buildPathTarget($meshUrl, $path),
            'tailscaleUrl' => ($httpUrl !== '' ? $httpUrl : $meshUrl),
            'backend' => 'tailscale',
            'meshOk' => $meshOk,
            'checkedAt' => ($checkedAt !== '' ? $checkedAt : null),
        ];
        if ($httpsUrl !== '') {
            $out['httpsUrl'] = $httpsUrl;
        }
        if ($httpUrl !== '') {
            $out['httpUrl'] = $httpUrl;
        }
        echo json_encode($out, JSON_UNESCAPED_SLASHES);
    } else {
        http_response_code(503);
        echo json_encode([
            'ok' => false,
            'error' => 'no_mesh_url',
            'reconnect' => true,
            'tailscaleUrl' => null,
            'httpsUrl' => null,
            'meshOk' => false,
            'checkedAt' => ($checkedAt !== '' ? $checkedAt : null),
        ], JSON_UNESCAPED_SLASHES);
    }
    exit;
}

// Default: static 直连 homepage (no SPA, no 续连 UI).
showDirectHome();
exit;
