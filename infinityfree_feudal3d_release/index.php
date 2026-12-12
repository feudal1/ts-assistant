<?php
declare(strict_types=1);

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');

$defaults = [
    'name' => 'Feudal3D',
    'tagline' => '自研三维建模 · 零件草图 · 拉伸 · 钣金 · 装配',
    'versionName' => '—',
    'versionCode' => 0,
    'sizeLabel' => '—',
    'apkUrl' => 'https://gitee.com/feudal_1/code/releases/download/apks/feudal3d.apk',
    'giteeReleaseUrl' => 'https://gitee.com/feudal_1/code/releases/latest',
    'webUrl' => 'https://feudal.ifree.page/app/',
    'updatedAt' => '',
];

$metaFile = __DIR__ . '/meta.json';
$meta = $defaults;
if (is_file($metaFile)) {
    $raw = file_get_contents($metaFile);
    if ($raw !== false) {
        $parsed = json_decode($raw, true);
        if (is_array($parsed)) {
            $meta = array_merge($meta, $parsed);
        }
    }
}

function h(?string $s): string
{
    return htmlspecialchars((string) $s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function fmtUpdated(?string $iso): string
{
    if (!$iso) {
        return '—';
    }
    try {
        $dt = new DateTimeImmutable($iso);
        $dt = $dt->setTimezone(new DateTimeZone('Asia/Shanghai'));
        return $dt->format('Y-m-d H:i') . ' (北京时间)';
    } catch (Throwable $e) {
        return $iso;
    }
}

$verLabel = trim((string) ($meta['versionName'] ?? ''));
if ($verLabel === '' || $verLabel === '—') {
    $verLabel = '最新版';
} else {
    $verLabel = 'v' . ltrim($verLabel, 'vV');
}
$assetVer = '20261206-1';
?>
<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="Feudal3D 安卓安装包与网页入口 — 自研三维建模">
  <meta name="theme-color" content="#2563eb">
  <title><?= h($meta['name']) ?> — 下载</title>
  <link rel="icon" href="icon-192.png" type="image/png">
  <link rel="apple-touch-icon" href="icon-192.png">
  <link rel="stylesheet" href="style.css?v=<?= h($assetVer) ?>">
</head>
<body>
  <div class="wrap">
    <header class="topbar">
      <a class="home-link" href="https://feudal.ifree.page/">← 工作项目助手主页</a>
    </header>

    <section class="hero">
      <img class="logo" src="icon-192.png" width="96" height="96" alt="">
      <div>
        <h1><?= h($meta['name']) ?></h1>
        <p class="tagline"><?= h($meta['tagline']) ?></p>
        <div class="badges">
          <span class="badge"><strong><?= h($verLabel) ?></strong></span>
          <span class="badge">Android 7+</span>
          <span class="badge">离线建模 · 联网同步</span>
        </div>
      </div>
    </section>

    <section class="card">
      <h2>下载与打开</h2>
      <div class="actions">
        <a class="btn btn-primary" href="<?= h($meta['apkUrl']) ?>" rel="noopener" id="apkDownload">
          下载安卓 APK
        </a>
        <a class="btn btn-ghost" href="<?= h($meta['webUrl']) ?>" rel="noopener">
          浏览器打开（PWA）
        </a>
        <a class="btn btn-ghost" href="<?= h($meta['giteeReleaseUrl']) ?>" rel="noopener" target="_blank">
          Gitee 发行版
        </a>
      </div>
      <dl class="meta-grid">
        <div class="meta-item">
          <dt>版本</dt>
          <dd><?= h($verLabel) ?></dd>
        </div>
        <div class="meta-item">
          <dt>安装包大小</dt>
          <dd><?= h((string) ($meta['sizeLabel'] ?? '—')) ?></dd>
        </div>
        <div class="meta-item">
          <dt>versionCode</dt>
          <dd><?= h((string) ($meta['versionCode'] ?? 0)) ?></dd>
        </div>
        <div class="meta-item">
          <dt>页面信息更新</dt>
          <dd><?= h(fmtUpdated($meta['updatedAt'] ?? '')) ?></dd>
        </div>
      </dl>
      <p class="note">
        若浏览器把安装包存成 <code>.zip</code>，改扩展名为 <code>.apk</code> 后再安装（Gitee 附件 MIME 限制）。
        覆盖安装需保留原签名；卸载会清空手机本地项目库，请先同步到电脑。
      </p>
    </section>

    <section class="card">
      <h2>功能概览</h2>
      <ul class="features">
        <li>零件草图、拉伸、钣金、装配 — 建模引擎在客户端本地运行</li>
        <li>手机 / 平板 APK：断网可打开已有项目继续改；联网后与电脑 <code>feudal3d_projects</code> 同步</li>
        <li>同一局域网可在 App 内指定电脑接口地址（默认 <code>:8794</code>）</li>
        <li>桌面开发：本机 <code>start-dev.bat</code>；工作助手页签亦可嵌入同一套源码</li>
        <li>SolidWorks「生成到 SW」需本机插件 <code>127.0.0.1:8789</code>；无插件不影响建模与保存</li>
      </ul>
    </section>

    <section class="card">
      <h2>安卓安装步骤</h2>
      <ol class="steps">
        <li>用手机浏览器打开本页，点「下载安卓 APK」。</li>
        <li>在系统设置中允许「安装未知应用」（仅对浏览器或文件管理器授权一次即可）。</li>
        <li>下载完成后点通知栏安装；若扩展名不对，在文件管理器中改名为 <code>feudal3d.apk</code>。</li>
        <li>首次打开可在「接口电脑」填入与电脑同一 Wi‑Fi 下的地址，例如 <code>http://192.168.x.x:8794</code>。</li>
        <li>电脑端需运行 Feudal3D 项目接口（开发时 <code>npm run dev</code> 已包含）。</li>
      </ol>
    </section>

    <p class="footer">
      安装包由 Gitee 托管；本页仅作说明与入口。<br>
      源码与构建说明见主仓库 <code>feudal3d</code> 目录。
    </p>
  </div>
</body>
</html>