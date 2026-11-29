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
  <title>待做任务</title>
  <link rel="stylesheet" href="style.css?v=20261130-todo1">
</head>
<body>
  <div class="todo-page">
    <header class="todo-page-bar">
      <h1>待做任务</h1>
      <a class="todo-home-link" href="https://feudal.ifree.page/?v=20261130-home16">返回主页</a>
    </header>

    <section class="todo-list-panel">
      <div class="todo-list-head">
        <div class="todo-list-head-info">
          <h3>任务列表</h3>
          <p class="toolbar-muted" id="todoCounts">共 0 项，已完成 0 项</p>
          <p class="toolbar-muted" id="storageStatus">加载中…</p>
        </div>
        <button type="button" class="primary todo-add-button" id="addTaskBtn">＋ 添加任务</button>
      </div>
      <p class="toolbar-muted" id="emptyHint">还没有任务，点击右上角「添加任务」新建。</p>
      <ul class="todo-list" id="todoList" hidden></ul>
    </section>
  </div>

  <div class="todo-modal-overlay" id="createModal" hidden>
    <section class="todo-modal" role="dialog" aria-modal="true" aria-label="添加任务">
      <div class="todo-modal-head">
        <h2>添加任务</h2>
        <button type="button" class="todo-modal-close" id="modalCloseBtn" title="关闭">✕</button>
      </div>
      <form class="todo-form" id="createForm">
        <input type="text" id="titleInput" placeholder="任务标题（必填）" autocomplete="off">
        <textarea id="noteInput" placeholder="任务说明（可选）" rows="4"></textarea>
        <div class="todo-image-row">
          <label for="imagePaste">任务图片（在下方文本框粘贴）：</label>
          <textarea id="imagePaste" class="todo-paste-box" placeholder="点击这里后，按 Ctrl+V 粘贴图片"></textarea>
          <span class="toolbar-muted" id="imageStatus">未粘贴图片</span>
          <button type="button" id="clearImageBtn" disabled>清空图片</button>
        </div>
        <img class="todo-image-preview" id="imagePreview" alt="任务图片预览" hidden>
        <div class="todo-modal-actions">
          <button type="button" id="modalCancelBtn">取消</button>
          <button class="primary" type="submit" id="createSubmitBtn">新建任务</button>
        </div>
      </form>
    </section>
  </div>

  <script src="app.js?v=20261130-todo1"></script>
</body>
</html>
