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
  <title>寰呭仛浠诲姟</title>
  <link rel="stylesheet" href="style.css?v=20261203-sync1">
</head>
<body>
  <div class="todo-page">
    <header class="todo-page-bar">
      <h1>寰呭仛浠诲姟</h1>
      <a class="todo-home-link" href="https://feudal.ifree.page/?v=20261130-home16">杩斿洖涓婚〉</a>
    </header>

    <section class="todo-list-panel">
      <div class="todo-list-head">
        <div class="todo-list-head-info">
          <h3>浠诲姟鍒楄〃</h3>
          <p class="toolbar-muted" id="todoCounts">鍏?0 椤癸紝宸插畬鎴?0 椤?/p>
          <p class="toolbar-muted" id="storageStatus">鍔犺浇涓€?/p>
        </div>
        <button type="button" class="primary todo-add-button" id="addTaskBtn">锛?娣诲姞浠诲姟</button>
      </div>
      <p class="toolbar-muted" id="emptyHint">杩樻病鏈変换鍔★紝鐐瑰嚮鍙充笂瑙掋€屾坊鍔犱换鍔°€嶆柊寤恒€?/p>
      <ul class="todo-list" id="todoList" hidden></ul>
    </section>
  </div>

  <div class="todo-modal-overlay" id="createModal" hidden>
    <section class="todo-modal" role="dialog" aria-modal="true" aria-label="娣诲姞浠诲姟">
      <div class="todo-modal-head">
        <h2>娣诲姞浠诲姟</h2>
        <button type="button" class="todo-modal-close" id="modalCloseBtn" title="鍏抽棴">鉁?/button>
      </div>
      <form class="todo-form" id="createForm">
        <input type="text" id="titleInput" placeholder="浠诲姟鏍囬锛堝繀濉級" autocomplete="off">
        <textarea id="noteInput" placeholder="浠诲姟璇存槑锛堝彲閫夛級" rows="4"></textarea>
        <div class="todo-image-row">
          <label for="imagePaste">浠诲姟鍥剧墖锛堝湪涓嬫柟鏂囨湰妗嗙矘璐达級锛?/label>
          <textarea id="imagePaste" class="todo-paste-box" placeholder="鐐瑰嚮杩欓噷鍚庯紝鎸?Ctrl+V 绮樿创鍥剧墖"></textarea>
          <span class="toolbar-muted" id="imageStatus">鏈矘璐村浘鐗?/span>
          <button type="button" id="clearImageBtn" disabled>娓呯┖鍥剧墖</button>
        </div>
        <img class="todo-image-preview" id="imagePreview" alt="浠诲姟鍥剧墖棰勮" hidden>
        <div class="todo-modal-actions">
          <button type="button" id="modalCancelBtn">鍙栨秷</button>
          <button class="primary" type="submit" id="createSubmitBtn">鏂板缓浠诲姟</button>
        </div>
      </form>
    </section>
  </div>

  <script src="app.js?v=20261203-sync1"></script>
</body>
</html>
