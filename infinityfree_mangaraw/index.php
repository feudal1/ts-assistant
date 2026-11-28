<?php
header("Content-Type: text/html; charset=utf-8");
header("Cache-Control: no-store");
header("X-Robots-Tag: noindex, nofollow");
?><!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>MangaRaw 直连漫画</title>
  <link rel="stylesheet" href="style.css?v=20261128-mr1">
</head>
<body>
  <div class="shell">
    <header class="toolbar">
      <div class="row">
        <h1>MangaRaw 直连</h1>
        <span class="muted" id="intro">用本地网络打开，不经过组网。浏览漫画、章节并按页阅读。已过滤疑似未成年标签。图片来自 MangaRaw。</span>
      </div>
      <form class="row" id="searchForm">
        <input type="search" id="q" placeholder="搜索作品（至少两个字）" aria-label="搜索" minlength="2">
        <button type="submit">搜索</button>
        <button type="button" id="homeBtn">首页</button>
        <button type="button" id="reloadBtn">刷新</button>
        <button type="button" id="randomBtn" title="随机看一批作品">随机</button>
        <button type="button" id="historyBtn">历史</button>
        <span class="muted" id="status"></span>
      </form>
      <div class="row mode-row" id="modeRow" role="group" aria-label="目录筛选">
        <button type="button" class="is-active" data-mode="updated">最新更新</button>
        <button type="button" data-mode="top">热门</button>
        <button type="button" data-mode="new">新作</button>
        <button type="button" data-mode="completed">完结</button>
        <label class="genre-label muted" for="genreSel">分类</label>
        <select id="genreSel" aria-label="分类">
          <option value="">全部分类</option>
        </select>
      </div>
      <p class="error" id="error"></p>
    </header>
    <nav class="page-tabs" id="pageTabs" role="tablist" aria-label="页面">
      <button type="button" class="page-tab is-active" id="homeTab" role="tab" aria-selected="true" aria-controls="listView">首页</button>
      <button type="button" class="page-tab" id="favTab" role="tab" aria-selected="false" aria-controls="savedView">收藏</button>
    </nav>
    <section class="saved" id="savedView" hidden>
      <div class="saved-head">
        <button type="button" id="backListBtn">返回列表</button>
        <strong id="savedTitle">收藏</strong>
        <span class="muted" id="savedMeta"></span>
      </div>
      <div class="grid" id="savedGrid"></div>
    </section>
    <div id="listView">
      <div class="grid" id="grid"></div>
      <div class="sentinel" id="sentinel" aria-hidden="true"></div>
      <p class="more" id="more"></p>
    </div>
    <section class="detail" id="detailView" hidden>
      <div class="detail-bar">
        <button type="button" id="backFromDetail">返回列表</button>
        <strong class="detail-heading" id="detailTitle"></strong>
        <span class="muted" id="detailMeta"></span>
        <a id="detailOrigin" href="#" target="_blank" rel="noreferrer">原站</a>
      </div>
      <div class="detail-body">
        <div class="detail-hero">
          <div class="detail-cover" id="detailCover"></div>
          <div class="detail-info">
            <div class="reader-tags-head">
              <p class="reader-tags-heading">标签</p>
              <button type="button" class="fav-btn reader-fav-btn" id="detailFavBtn">☆ 收藏</button>
            </div>
            <div class="detail-tags" id="detailTags"></div>
            <p class="detail-desc" id="detailDesc"></p>
          </div>
        </div>
        <div class="chapter-head">
          <strong>章节</strong>
          <span class="muted" id="chapterMeta"></span>
          <button type="button" id="chapterOrderBtn" aria-pressed="false">最新在上</button>
        </div>
        <div class="chapter-list" id="chapterList"></div>
      </div>
    </section>
  </div>
  <div class="reader" id="reader" hidden>
    <div class="reader-bar">
      <button type="button" id="closeReader">关闭</button>
      <button type="button" id="prevChapter" hidden>上一话</button>
      <div class="reader-heading">
        <strong class="reader-title" id="readerTitle"></strong>
      </div>
      <span class="muted" id="readerMeta"></span>
      <button type="button" class="fav-btn reader-fav-btn" id="readerFavBtn">☆ 收藏</button>
      <button type="button" id="nextChapter" hidden>下一话</button>
      <a id="readerOrigin" href="#" target="_blank" rel="noreferrer">原站</a>
    </div>
    <div class="reader-scroll" id="readerScroll">
      <div id="readerPages"></div>
    </div>
  </div>
  <script src="app.js?v=20261128-mr1"></script>
</body>
</html>
