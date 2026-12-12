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
  <title>内容粘贴</title>
  <link rel="stylesheet" href="style.css?v=20261207-paste2">
</head>
<body>
  <div class="paste-page">
    <header class="paste-page-bar">
      <h1>内容粘贴</h1>
      <a class="paste-home-link" href="https://feudal.ifree.page/?v=20261207-home1">返回主页</a>
    </header>

    <p class="toolbar-muted">多机共享：文字和图片都进同一份列表，保存在服务器；新粘的在最上面，多列展示。</p>
    <p class="toolbar-muted" id="statusLine">加载中…</p>

    <div class="paste-toolbar">
      <button type="button" class="primary" id="pasteClipBtn">从剪贴板粘贴</button>
      <button type="button" id="clearAllBtn" disabled>清空全部</button>
    </div>

    <section class="paste-section">
      <label class="paste-label" for="pasteBox">粘贴区（Ctrl+V：文字或图片）</label>
      <textarea
        id="pasteBox"
        class="paste-image-box"
        readonly
        tabindex="0"
        placeholder="点击这里后按 Ctrl+V；每次粘贴会新增一张卡片到列表最上方"
      ></textarea>
    </section>

    <section class="paste-section">
      <h2 class="paste-subhead" id="boardTitle">内容</h2>
      <p class="toolbar-muted paste-empty" id="emptyHint" hidden>还没有内容，在上方粘贴区 Ctrl+V 即可。</p>
      <ul class="paste-board" id="board"></ul>
    </section>
  </div>

  <script src="app.js?v=20261207-paste2"></script>
</body>
</html>