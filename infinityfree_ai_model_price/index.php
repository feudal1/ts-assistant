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
  <title>AI 能力价格</title>
  <link rel="stylesheet" href="style.css?v=20261207-price1">
</head>
<body>
  <div class="price-page">
    <header class="price-bar">
      <h1>AI 能力价格</h1>
      <a class="price-home-link" href="https://feudal.ifree.page/?v=20261207-home1">返回主页</a>
    </header>
    <p class="muted" id="snapshotLine">加载中…</p>
    <p class="muted">纵轴：Artificial Analysis Intelligence Index；横轴：混合价 (3×输入+输出)/4，美元/1M tokens。</p>
    <div class="price-chart-wrap">
      <svg id="chart" viewBox="0 0 980 560" role="img" aria-label="AI 模型价格散点图"></svg>
    </div>
    <div class="price-legend" id="legend"></div>
    <table class="price-table" id="table">
      <thead>
        <tr>
          <th>模型</th>
          <th>厂商</th>
          <th class="num">智力指数</th>
          <th class="num">输入 $/1M</th>
          <th class="num">输出 $/1M</th>
          <th class="num">混合 $/1M</th>
        </tr>
      </thead>
      <tbody id="tableBody"></tbody>
    </table>
  </div>
  <script src="app.js?v=20261207-price1"></script>
</body>
</html>