<?php
header("Content-Type: text/html; charset=utf-8");
header("Cache-Control: no-store, no-cache, must-revalidate, max-age=0");
header("Pragma: no-cache");
header("X-Robots-Tag: noindex, nofollow");
?><!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>电脑监控</title>
  <link rel="stylesheet" href="style.css?v=20261208-pcm1">
</head>
<body>
  <div class="pc-monitor-page" id="app">
    <header class="pcm-bar">
      <h1>电脑监控</h1>
      <a class="pcm-home-link" href="https://feudal.ifree.page/?v=20261207-home1">返回主页</a>
    </header>
    <p class="toolbar-muted" id="subtitle">远程开机与状态监控（直连静态页，不经过组网）</p>
    <p class="toolbar-muted pcm-error" id="deviceError" hidden></p>

    <section class="pcm-card">
      <div class="pcm-card-head">
        <h3>电源状态</h3>
        <button type="button" class="pcm-mini-btn" id="refreshBtn">刷新</button>
      </div>
      <span class="pcm-status-pill pcm-status-pill--unknown">
        <span class="pcm-status-dot"></span>
        未知
      </span>
      <p class="pcm-note">状态检测将接入 SSH 探测：连通即显示「在线」，连不上即「离线」，敬请期待。</p>
      <table class="pcm-info-table">
        <tbody>
          <tr><th>设备类型</th><td id="devType">—</td></tr>
          <tr><th>绑定 MAC</th><td id="devMac">—</td></tr>
          <tr><th>购买时间</th><td id="devBuy">—</td></tr>
          <tr><th>绑定时间</th><td id="devCreated">—</td></tr>
        </tbody>
      </table>
    </section>

    <section class="pcm-card">
      <div class="pcm-card-head"><h3>远程开机</h3></div>
      <div class="pcm-power-zone">
        <button type="button" class="pcm-power-btn" id="powerBtn" aria-label="远程开机">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M12 2v9"></path>
            <path d="M18.4 5.6a9 9 0 1 1-12.8 0"></path>
          </svg>
          <span class="pcm-power-label" id="powerLabel">开机</span>
        </button>
        <p class="pcm-hint" id="hint">点击按钮后 5 秒内再点一次确认，防止误触</p>
      </div>
    </section>

    <section class="pcm-card">
      <div class="pcm-card-head">
        <h3>操作记录 <span class="pcm-badge pcm-badge--public" id="logsBadge">公网共享</span></h3>
        <div class="pcm-head-actions">
          <input class="pcm-name-input" id="computerName" placeholder="本机名称" title="记录到公网操作记录里" aria-label="本机名称">
          <button type="button" class="pcm-mini-btn" id="clearLogsBtn">清空</button>
        </div>
      </div>
      <p class="pcm-note" id="logsEmpty" hidden>暂无记录：任何电脑点开机都会记到这里</p>
      <ul class="pcm-log" id="logList"></ul>
    </section>

    <section class="pcm-card">
      <div class="pcm-card-head">
        <h3>SSH 控制 <span class="pcm-badge">即将上线</span></h3>
      </div>
      <p class="pcm-note">接入后将支持 SSH 连通探测与常用命令快捷执行。</p>
    </section>
  </div>
  <script src="app.js?v=20261208-pcm1"></script>
</body>
</html>