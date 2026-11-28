<?php
header("Content-Type: text/html; charset=utf-8");
header("Cache-Control: no-store");
header("X-Robots-Tag: noindex, nofollow");
?><!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>E-Hentai 直连图库</title>
  <link rel="stylesheet" href="style.css?v=20261128-favtab">
</head>
<body>
  <div class="shell">
    <header class="toolbar">
      <div class="row">
        <h1>E-Hentai 直连</h1>
        <span class="muted" id="intro">用本地网络打开，不经过组网。仅 Doujinshi，已排除 Gay（yaoi）。已过滤疑似未成年标签。图片来自原站。</span>
      </div>
      <form class="row" id="searchForm">
        <input type="search" id="q" placeholder="搜索关键词（可选）" aria-label="搜索">
        <button type="submit">搜索</button>
        <button type="button" id="homeBtn">首页</button>
        <button type="button" id="reloadBtn">刷新</button>
        <button type="button" id="randomBtn" title="从目录随机位置加载一批，保留当前图源和筛选">随机</button>
        <button type="button" id="chineseBtn" aria-pressed="false" title="只显示中文翻译">中文</button>
        <button type="button" id="exSourceBtn" aria-pressed="false" title="切换到 ExHentai 图源">EX</button>
        <button type="button" id="historyBtn">历史</button>
        <span class="muted" id="status"></span>
      </form>
      <div class="row cats" id="cats" role="group" aria-label="分区">
        <span class="muted">分区</span>
        <button type="button" data-cat="doujinshi" class="is-active" title="Doujinshi">同人</button>
        <button type="button" data-cat="manga" title="Manga">漫画</button>
        <button type="button" data-cat="artistcg" title="Artist CG">画师CG</button>
        <button type="button" data-cat="gamecg" title="Game CG">游戏CG</button>
        <button type="button" data-cat="western" title="Western">西方</button>
        <button type="button" data-cat="non-h" title="Non-H">非H</button>
        <button type="button" data-cat="imageset" title="Image Set">图集</button>
        <button type="button" data-cat="cosplay" title="Cosplay">Cosplay</button>
        <button type="button" data-cat="asianporn" title="Asian Porn">亚洲</button>
        <button type="button" data-cat="misc" title="Misc">Misc</button>
      </div>
      <div class="row" id="stars" role="group" aria-label="星级筛选">
        <span class="muted">星级筛选</span>
        <button type="button" data-rating="" >不限星级</button>
        <button type="button" data-rating="2">≥ 2★</button>
        <button type="button" data-rating="3">≥ 3★</button>
        <button type="button" data-rating="4">≥ 4★</button>
        <button type="button" data-rating="5" class="is-active">≥ 5★</button>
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
  </div>
  <div class="reader" id="reader" hidden>
    <div class="reader-bar">
      <button type="button" id="closeReader">关闭</button>
      <div class="reader-heading">
        <strong class="reader-title" id="readerTitle"></strong>
        <div class="eh-author-row" id="readerAuthors"></div>
      </div>
      <span class="muted" id="readerMeta"></span>
      <a id="readerOrigin" href="#" target="_blank" rel="noreferrer">原站</a>
    </div>
    <div class="reader-scroll" id="readerScroll">
      <div class="reader-tags" id="readerTags" hidden></div>
      <div id="readerPages"></div>
    </div>
  </div>
  <script src="app.js?v=20261128-favtab"></script>
</body>
</html>
