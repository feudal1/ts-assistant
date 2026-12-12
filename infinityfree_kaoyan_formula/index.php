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
  <title>考研公式大全</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css">
  <link rel="stylesheet" href="style.css?v=20261207-formula1">
</head>
<body>
  <div class="formula-page" id="app">
    <header class="formula-bar">
      <h1>考研公式大全</h1>
      <a class="formula-home-link" href="https://feudal.ifree.page/?v=20261207-home1">返回主页</a>
    </header>
    <p class="muted">本地内置 · 可搜索/复制/导出 · 数据与桌面版同步打包</p>
    <div class="formula-toolbar" id="toolbar"></div>
    <div class="formula-search-wrap">
      <input type="search" id="searchInput" placeholder="搜索：泰勒、格林、齿轮、轴承……" autocomplete="off">
      <p class="muted" id="searchMeta"></p>
    </div>
    <nav class="formula-jump" id="jumpNav"></nav>
    <div id="sections"></div>
    <footer class="formula-footer muted">
      考研常用公式本地整理版；符号/系数以报考院校指定教材为准。
    </footer>
  </div>
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js"></script>
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js"></script>
  <script src="app.js?v=20261207-formula1"></script>
</body>
</html>