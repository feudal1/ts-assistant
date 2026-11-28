<?php
/**
 * Direct-connect MangaRaw reader for feudal.ifree.page/mangaraw/.
 * Upstream: https://mangaraw.co.uk/ (API https://api.mangarw.com).
 * Does not touch /ehentai/, /cosplay/, /nhentai/, /asmhentai/, or /safebooru/.
 */
@ini_set("display_errors", "0");
@set_time_limit(55);

$UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
$API = "https://api.mangarw.com";
$SITE = "https://mangaraw.co.uk";
$PER_PAGE = 24;

$action = isset($_GET["action"]) ? (string)$_GET["action"] : "";
if ($action === "img" || $action === "thumb" || $action === "imgfile") {
  handle_image_action($action);
  exit;
}

header("Content-Type: application/json; charset=utf-8");
header("Cache-Control: no-store");
header("Access-Control-Allow-Origin: *");
header("X-Robots-Tag: noindex, nofollow");

if ($action === "list") {
  handle_list();
} elseif ($action === "detail") {
  handle_detail();
} elseif ($action === "chapter") {
  handle_chapter();
} elseif ($action === "genres") {
  handle_genres();
} else {
  fail(400, "unknown action");
}

function fail($status, $msg, $extra = []) {
  http_response_code($status);
  echo json_encode(array_merge(["ok" => false, "error" => $msg], $extra), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
  exit;
}

function ok($data) {
  echo json_encode(array_merge(["ok" => true], $data), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
  exit;
}

function looks_like_minor($title, $extra = "") {
  $text = $title . " " . $extra;
  $text = str_replace("_", " ", $text);
  $pats = [
    '/\bloli(?:ta|con|cons)?\b/i',
    '/\bshota(?:con|cons)?\b/i',
    '/\bunder[\s-]?age\b/i',
    '/\bpre[-\s]?teens?\b/i',
    '/\b(?:child|children)\b/i',
    '/\bkids?\b/i',
    '/\boppai[\s-]?loli\b/i',
    '/\blow[\s-]?loli(?:con)?\b/i',
    '/\blittle[\s-]+(?:girl|boy|child|children)\b/i',
    '/\byoung[\s-]+child(?:ren)?\b/i',
    '/\btoddler(?:con|cons)?\b/i',
    '/\b(?:infant|infants|baby|babies)\b/i',
    '/幼女|幼男|萝莉|蘿莉|罗莉|羅莉|正太/u',
    '/ロリ(?:コン)?|ショタ(?:コン)?/u',
  ];
  foreach ($pats as $re) {
    if (preg_match($re, $text)) return true;
  }
  return false;
}

function names_from($arr) {
  $out = [];
  if (!is_array($arr)) return $out;
  foreach ($arr as $item) {
    if (is_string($item)) $out[] = $item;
    elseif (is_array($item)) $out[] = (string)($item["name"] ?? $item["title"] ?? $item["label"] ?? "");
  }
  return array_values(array_filter(array_map("trim", $out)));
}

function item_is_blocked($item) {
  if (!is_array($item)) return true;
  $title = (string)($item["title"] ?? "");
  $bits = [
    (string)($item["alternative"] ?? ""),
    (string)($item["description"] ?? ""),
  ];
  foreach (["genres", "tags"] as $k) {
    foreach (names_from($item[$k] ?? []) as $n) $bits[] = $n;
  }
  if (!empty($item["latestChapter"]) && is_array($item["latestChapter"])) {
    $bits[] = (string)($item["latestChapter"]["title"] ?? "");
  }
  return looks_like_minor($title, implode(" ", $bits));
}

function is_challenge($html) {
  return (bool)preg_match('/just a moment|cf-browser-verification|attention required|checking your browser|cf-challenge|toNumbers\(/i', (string)$html);
}

function mr_get($path, $query = [], $timeout = 20) {
  global $UA, $API, $SITE;
  if (!function_exists("curl_init")) return [false, 500, "", "curl missing", ""];
  $url = $API . $path;
  if ($query) {
    $qs = http_build_query($query);
    $url .= (strpos($url, "?") === false ? "?" : "&") . $qs;
  }
  $ch = curl_init($url);
  curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => true,
    CURLOPT_MAXREDIRS => 3,
    CURLOPT_TIMEOUT => $timeout,
    CURLOPT_CONNECTTIMEOUT => 10,
    CURLOPT_USERAGENT => $UA,
    CURLOPT_COOKIEFILE => "",
    CURLOPT_REFERER => $SITE . "/",
    CURLOPT_HTTPHEADER => [
      "Accept: application/json",
      "Origin: " . $SITE,
      "Referer: " . $SITE . "/",
      "Accept-Language: ja,en-US;q=0.8,zh-CN;q=0.7",
    ],
    CURLOPT_SSL_VERIFYPEER => true,
  ]);
  $body = curl_exec($ch);
  $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
  $ctype = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
  $err = curl_error($ch);
  curl_close($ch);
  if ($body === false) return [false, $status ?: 0, "", $err ?: "fetch failed", $ctype];
  if (is_challenge($body)) return [false, 503, $body, "MangaRaw 暂时被拦截（Cloudflare），请稍后再试", $ctype];
  if ($status === 429) return [false, 429, $body, "MangaRaw 请求过于频繁，请稍后再试", $ctype];
  if ($status < 200 || $status >= 300) {
    $msg = "MangaRaw HTTP " . $status;
    $decoded = json_decode((string)$body, true);
    if (is_array($decoded) && isset($decoded["error"]["message"])) {
      $msg = (string)$decoded["error"]["message"];
    }
    return [false, $status, $body, $msg, $ctype];
  }
  return [true, $status, $body, "", $ctype];
}

function mr_json($path, $query = [], $timeout = 20) {
  [$okf, $status, $body, $err] = array_pad(mr_get($path, $query, $timeout), 5, "");
  if (!$okf) return [false, $status >= 400 ? $status : 502, null, $err];
  $data = json_decode($body, true);
  if (!is_array($data)) return [false, 502, null, "MangaRaw 返回了无法解析的数据"];
  if (isset($data["error"])) {
    $msg = is_array($data["error"]) ? (string)($data["error"]["message"] ?? "请求失败") : (string)$data["error"];
    return [false, $status >= 400 ? $status : 502, $data, $msg ?: "请求失败"];
  }
  return [true, $status, $data, ""];
}

function normalize_img_url($url) {
  $url = trim(html_entity_decode((string)$url, ENT_QUOTES | ENT_HTML5, "UTF-8"));
  if ($url === "") return "";
  if (strpos($url, "//") === 0) $url = "https:" . $url;
  if (strpos($url, "http://") === 0) $url = "https://" . substr($url, 7);
  return $url;
}

function allowed_img_host($host) {
  $h = strtolower((string)$host);
  return $h === "cdn.mangaraw123.com" || $h === "storage.mangabuzz.org";
}

function allowed_img_path($host, $path) {
  $path = ltrim((string)$path, "/");
  $h = strtolower((string)$host);
  if ($h === "cdn.mangaraw123.com") {
    return (bool)preg_match('#^covers/[A-Za-z0-9._-]+\.(?:jpe?g|png|gif|webp)$#i', $path)
      || (bool)preg_match('#^[A-Za-z0-9._/-]+\.(?:jpe?g|png|gif|webp)$#i', $path);
  }
  if ($h === "storage.mangabuzz.org") {
    return (bool)preg_match('#^[A-Za-z0-9._-]+/\d+\.(?:jpe?g|png|gif|webp)$#i', $path);
  }
  return false;
}

function allowed_img_url($url) {
  $url = normalize_img_url($url);
  $p = parse_url($url);
  if (!$p || empty($p["scheme"]) || empty($p["host"])) return false;
  if (strtolower($p["scheme"]) !== "https") return false;
  if (!empty($p["user"]) || !empty($p["pass"])) return false;
  $port = isset($p["port"]) ? (string)$p["port"] : "";
  if ($port !== "" && $port !== "443") return false;
  if (!allowed_img_host($p["host"])) return false;
  return allowed_img_path($p["host"], $p["path"] ?? "");
}

function img_path_from_url($url) {
  $url = normalize_img_url($url);
  $p = parse_url($url);
  if (!$p || empty($p["path"])) return "";
  return ltrim($p["path"], "/");
}

function img_host_from_url($url) {
  $url = normalize_img_url($url);
  $p = parse_url($url);
  return $p && !empty($p["host"]) ? strtolower((string)$p["host"]) : "";
}

function public_list_item($item) {
  global $SITE;
  $id = (int)($item["id"] ?? 0);
  $image = normalize_img_url($item["image"] ?? "");
  if ($image !== "" && !allowed_img_url($image)) $image = "";
  $latest = is_array($item["latestChapter"] ?? null) ? $item["latestChapter"] : null;
  return [
    "id" => $id,
    "title" => (string)($item["title"] ?? ""),
    "image" => $image,
    "thumbPath" => $image !== "" ? img_path_from_url($image) : "",
    "thumbHost" => $image !== "" ? img_host_from_url($image) : "",
    "status" => (string)($item["status"] ?? ""),
    "updatedAt" => (string)($item["updatedAt"] ?? ""),
    "chapterCount" => isset($item["chapterCount"]) ? (int)$item["chapterCount"] : null,
    "latestChapter" => $latest ? [
      "id" => (int)($latest["id"] ?? 0),
      "title" => (string)($latest["title"] ?? ""),
    ] : null,
    "url" => $id ? ($SITE . "/manga/" . $id) : "",
  ];
}

function public_tags($item) {
  $out = [];
  $seen = [];
  foreach (["genres" => "分类", "tags" => "标签"] as $key => $label) {
    foreach (names_from($item[$key] ?? []) as $name) {
      if ($name === "" || isset($seen[$name])) continue;
      $seen[$name] = true;
      $out[] = ["type" => $key === "genres" ? "genre" : "tag", "label" => $label, "name" => $name, "query" => $name];
    }
  }
  return $out;
}

function filter_items($raw) {
  $visible = [];
  $blocked = 0;
  foreach ($raw as $item) {
    if (!is_array($item) || empty($item["id"])) continue;
    if (item_is_blocked($item)) { $blocked++; continue; }
    $row = public_list_item($item);
    if ($row["id"]) $visible[] = $row;
  }
  return [$visible, $blocked, count($raw)];
}

function unwrap_list($payload) {
  if (!is_array($payload)) return [[], ["page" => 1, "hasMore" => false]];
  $data = $payload["data"] ?? $payload;
  $items = [];
  if (isset($data[0]) || $data === []) {
    $items = is_array($data) ? $data : [];
  } elseif (is_array($data) && isset($data["data"]) && is_array($data["data"])) {
    $items = $data["data"];
  }
  $pag = $payload["pagination"] ?? (is_array($data) ? ($data["pagination"] ?? null) : null);
  if (!is_array($pag)) $pag = ["page" => 1, "hasMore" => false];
  return [$items, $pag];
}

function handle_genres() {
  [$okf, $status, $payload, $err] = mr_json("/api/v1/genres/", ["sort" => "popular"]);
  if (!$okf) fail($status, $err);
  [$items] = unwrap_list($payload);
  $genres = [];
  foreach ($items as $g) {
    if (!is_array($g) || empty($g["id"])) continue;
    $name = (string)($g["name"] ?? "");
    if (looks_like_minor($name, "")) continue;
    $genres[] = [
      "id" => (int)$g["id"],
      "name" => $name,
      "mangaCount" => isset($g["mangaCount"]) ? (int)$g["mangaCount"] : null,
    ];
  }
  ok(["genres" => $genres, "filters" => ["excludeMinor" => true]]);
}

function handle_list() {
  global $PER_PAGE;
  $mode = strtolower(trim((string)($_GET["mode"] ?? "updated")));
  $search = trim((string)($_GET["q"] ?? $_GET["search"] ?? $_GET["keyword"] ?? ""));
  $genre = trim((string)($_GET["genre"] ?? ""));
  $period = strtolower(trim((string)($_GET["period"] ?? "day")));
  if (!in_array($period, ["day", "week", "month"], true)) $period = "day";
  $page = isset($_GET["page"]) && preg_match('/^\d+$/', (string)$_GET["page"]) ? max(1, (int)$_GET["page"]) : 1;
  $wantRandom = ($mode === "random") || (isset($_GET["random"]) && $_GET["random"] !== "" && $_GET["random"] !== "0");
  if ($search !== "") $mode = "search";
  if ($wantRandom) $mode = "random";

  $visible = [];
  $blocked = 0;
  $rawCount = 0;
  $hasMore = false;
  $usedPage = $page;
  $cursor = $page;
  $fetches = 0;
  $maxFetches = ($mode === "search" || $mode === "random" || $mode === "top" || $mode === "trending") ? 1 : 4;

  while ($fetches < $maxFetches) {
    $fetches++;
    if ($mode === "search") {
      if (strlen($search) < 2) fail(400, "请输入至少两个字搜索");
      [$okf, $status, $payload, $err] = mr_json("/api/v1/search/", ["keyword" => $search]);
    } elseif ($mode === "random") {
      [$okf, $status, $payload, $err] = mr_json("/api/v1/home/random");
    } elseif ($mode === "top" && $genre === "") {
      [$okf, $status, $payload, $err] = mr_json("/api/v1/home/top", ["period" => $period]);
    } elseif ($mode === "trending") {
      [$okf, $status, $payload, $err] = mr_json("/api/v1/home/trending");
    } elseif ($mode === "new" && $genre === "") {
      [$okf, $status, $payload, $err] = mr_json("/api/v1/home/new", ["page" => $cursor, "limit" => $PER_PAGE]);
    } elseif ($mode === "completed" && $genre === "") {
      [$okf, $status, $payload, $err] = mr_json("/api/v1/home/completed", ["page" => $cursor, "limit" => $PER_PAGE]);
    } elseif ($genre !== "" && preg_match('/^\d+$/', $genre) && $mode !== "completed") {
      $query = ["page" => $cursor, "limit" => $PER_PAGE, "sort" => "latest", "genres" => $genre];
      [$okf, $status, $payload, $err] = mr_json("/api/v1/browse/", $query);
      $mode = "browse";
    } elseif ($genre !== "" && preg_match('/^\d+$/', $genre) && $mode === "completed") {
      $query = ["page" => $cursor, "limit" => $PER_PAGE, "sort" => "latest", "genres" => $genre, "status" => "completed"];
      [$okf, $status, $payload, $err] = mr_json("/api/v1/browse/", $query);
      $mode = "browse";
    } else {
      $mode = "updated";
      [$okf, $status, $payload, $err] = mr_json("/api/v1/home/updated", ["page" => (string)$cursor, "limit" => (string)$PER_PAGE]);
    }
    if (!$okf) fail($status, $err);
    [$items, $pag] = unwrap_list($payload);
    [$pageVisible, $pageBlocked, $pageRaw] = filter_items($items);
    $rawCount += $pageRaw;
    $blocked += $pageBlocked;
    foreach ($pageVisible as $row) $visible[] = $row;
    $usedPage = $cursor;
    $hasMore = !empty($pag["hasMore"]);
    if ($mode === "search" || $mode === "random" || $mode === "top" || $mode === "trending") {
      $hasMore = false;
      break;
    }
    if (count($visible) >= $PER_PAGE) {
      if (count($visible) > $PER_PAGE) $hasMore = true;
      $visible = array_slice($visible, 0, $PER_PAGE);
      break;
    }
    if (!$hasMore) break;
    $cursor++;
  }

  ok([
    "items" => $visible,
    "galleries" => $visible,
    "page" => $page,
    "usedPage" => $usedPage,
    "perPage" => $PER_PAGE,
    "hasMore" => $hasMore,
    "rawCount" => $rawCount,
    "blockedCount" => $blocked,
    "search" => $search,
    "mode" => $mode,
    "genre" => $genre,
    "period" => $period,
    "filters" => ["excludeMinor" => true],
  ]);
}

function handle_detail() {
  global $SITE;
  $id = trim((string)($_GET["id"] ?? ""));
  if (!preg_match('/^\d+$/', $id)) fail(400, "id required");
  [$okf, $status, $payload, $err] = mr_json("/api/v1/manga/" . rawurlencode($id));
  if (!$okf) fail($status === 404 ? 404 : $status, $status === 404 ? "未找到该作品" : $err);
  $manga = $payload["data"] ?? $payload;
  if (!is_array($manga) || empty($manga["id"])) fail(404, "未找到该作品");
  if (item_is_blocked($manga)) {
    fail(404, "该作品不可用", ["blocked" => true, "filters" => ["excludeMinor" => true]]);
  }
  $order = strtolower(trim((string)($_GET["order"] ?? "desc")));
  if ($order !== "asc") $order = "desc";
  [$cok, $cstatus, $cpayload, $cerr] = mr_json("/api/v1/manga/" . rawurlencode($id) . "/chapters", ["order" => $order]);
  $chapters = [];
  if ($cok) {
    [$clist] = unwrap_list($cpayload);
    foreach ($clist as $ch) {
      if (!is_array($ch) || empty($ch["id"])) continue;
      $chapters[] = [
        "id" => (int)$ch["id"],
        "title" => (string)($ch["title"] ?? ""),
        "index" => isset($ch["index"]) ? $ch["index"] : null,
        "createdAt" => (string)($ch["createdAt"] ?? ""),
      ];
    }
  }
  $row = public_list_item($manga);
  ok([
    "id" => $row["id"],
    "title" => $row["title"],
    "alternative" => (string)($manga["alternative"] ?? ""),
    "description" => (string)($manga["description"] ?? ""),
    "image" => $row["image"],
    "thumbPath" => $row["thumbPath"],
    "thumbHost" => $row["thumbHost"],
    "status" => $row["status"],
    "updatedAt" => $row["updatedAt"],
    "chapterCount" => isset($manga["chapterCount"]) ? (int)$manga["chapterCount"] : count($chapters),
    "tags" => public_tags($manga),
    "chapters" => $chapters,
    "url" => $SITE . "/manga/" . $row["id"],
    "chapterError" => $cok ? null : $cerr,
    "filters" => ["excludeMinor" => true],
  ]);
}

function expand_chapter_pages($content, $storageUrl) {
  $pages = [];
  $index = 1;
  if (!is_array($content)) return $pages;
  $base = rtrim(normalize_img_url($storageUrl), "/");
  foreach ($content as $block) {
    if (!is_array($block)) continue;
    $type = (string)($block["type"] ?? "");
    $data = $block["data"] ?? null;
    $urls = [];
    if ($type === "selfhosted" && is_array($data)) {
      $template = (string)($data["url"] ?? "");
      $from = isset($data["from"]) ? (int)$data["from"] : 0;
      $to = isset($data["to"]) ? (int)$data["to"] : $from;
      if ($template !== "" && $to >= $from) {
        for ($n = $from; $n <= $to; $n++) {
          $path = str_replace("{page}", (string)$n, $template);
          $urls[] = $base . (strpos($path, "/") === 0 ? $path : ("/" . $path));
        }
      }
    } elseif ($type === "hotlink" && is_array($data)) {
      foreach ($data as $u) {
        if (is_string($u) && $u !== "") $urls[] = $u;
      }
    } elseif ($type === "external" && is_array($data)) {
      foreach ($data as $path) {
        if (!is_string($path) || $path === "") continue;
        $urls[] = $base . (strpos($path, "/") === 0 ? $path : ("/" . $path));
      }
    }
    foreach ($urls as $u) {
      $u = normalize_img_url($u);
      if (!allowed_img_url($u)) continue;
      $pages[] = [
        "index" => $index++,
        "url" => $u,
        "path" => img_path_from_url($u),
        "host" => img_host_from_url($u),
      ];
    }
  }
  return $pages;
}

function handle_chapter() {
  global $SITE;
  $id = trim((string)($_GET["id"] ?? ""));
  if (!preg_match('/^\d+$/', $id)) fail(400, "id required");
  [$okf, $status, $payload, $err] = mr_json("/api/v1/chapter/" . rawurlencode($id));
  if (!$okf) fail($status === 404 ? 404 : $status, $status === 404 ? "未找到该章节" : $err);
  $ch = $payload["data"] ?? $payload;
  if (!is_array($ch) || empty($ch["id"])) fail(404, "未找到该章节");
  $manga = is_array($ch["manga"] ?? null) ? $ch["manga"] : [];
  $manga["id"] = $manga["id"] ?? ($ch["mangaId"] ?? 0);
  if ($manga && item_is_blocked($manga)) {
    fail(404, "该作品不可用", ["blocked" => true, "filters" => ["excludeMinor" => true]]);
  }
  if ($manga && looks_like_minor((string)($ch["title"] ?? ""), (string)($manga["title"] ?? ""))) {
    fail(404, "该作品不可用", ["blocked" => true, "filters" => ["excludeMinor" => true]]);
  }
  $pages = expand_chapter_pages($ch["content"] ?? [], $ch["storageUrl"] ?? "");
  $mangaId = (int)($ch["mangaId"] ?? $manga["id"] ?? 0);
  ok([
    "id" => (int)$ch["id"],
    "title" => (string)($ch["title"] ?? ""),
    "mangaId" => $mangaId,
    "mangaTitle" => (string)($manga["title"] ?? ""),
    "mangaImage" => public_list_item($manga ?: ["id" => $mangaId])["image"],
    "pages" => $pages,
    "pageCount" => count($pages),
    "url" => $SITE . "/chapter/" . (int)$ch["id"],
    "mangaUrl" => $mangaId ? ($SITE . "/manga/" . $mangaId) : "",
    "filters" => ["excludeMinor" => true],
  ]);
}

function resize_list_thumb($body, $ctype) {
  if (!is_string($body) || $body === "" || !function_exists("imagecreatefromstring")) {
    return [$body, $ctype];
  }
  $src = @imagecreatefromstring($body);
  if ($src === false) return [$body, $ctype];
  $w = imagesx($src);
  $h = imagesy($src);
  if ($w < 1 || $h < 1) { imagedestroy($src); return [$body, $ctype]; }
  $maxW = 180;
  $scale = $w > $maxW ? ($maxW / $w) : 1.0;
  $nw = max(1, (int)round($w * $scale));
  $nh = max(1, (int)round($h * $scale));
  $dst = imagecreatetruecolor($nw, $nh);
  if ($dst === false) { imagedestroy($src); return [$body, $ctype]; }
  imagealphablending($dst, false);
  imagesavealpha($dst, true);
  $transparent = imagecolorallocatealpha($dst, 0, 0, 0, 127);
  imagefilledrectangle($dst, 0, 0, $nw, $nh, $transparent);
  imagecopyresampled($dst, $src, 0, 0, 0, 0, $nw, $nh, $w, $h);
  ob_start();
  $ok = false;
  $outCtype = $ctype;
  if (function_exists("imagewebp")) {
    $ok = imagewebp($dst, null, 70);
    $outCtype = "image/webp";
  }
  if (!$ok) {
    if (ob_get_length() !== false) ob_clean();
    $bg = imagecreatetruecolor($nw, $nh);
    $white = imagecolorallocate($bg, 255, 255, 255);
    imagefilledrectangle($bg, 0, 0, $nw, $nh, $white);
    imagealphablending($bg, true);
    imagecopy($bg, $dst, 0, 0, 0, 0, $nw, $nh);
    $ok = imagejpeg($bg, null, 70);
    $outCtype = "image/jpeg";
    imagedestroy($bg);
  }
  $out = ob_get_clean();
  imagedestroy($src);
  imagedestroy($dst);
  if (!$ok || !is_string($out) || $out === "") return [$body, $ctype];
  if (strlen($out) >= strlen($body) && $scale >= 0.99) return [$body, $ctype];
  return [$out, $outCtype];
}

function resolve_proxy_url($action) {
  $u = trim((string)($_GET["u"] ?? $_GET["url"] ?? ""));
  if ($u !== "") return normalize_img_url($u);
  $path = ltrim((string)($_GET["path"] ?? ""), "/");
  $host = strtolower(trim((string)($_GET["host"] ?? "")));
  if ($host === "" || $path === "") return "";
  if (!allowed_img_host($host) || !allowed_img_path($host, $path)) return "";
  return "https://" . $host . "/" . $path;
}

function fetch_image_url($url) {
  global $UA, $SITE;
  $ch = curl_init($url);
  curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_TIMEOUT => 30,
    CURLOPT_CONNECTTIMEOUT => 10,
    CURLOPT_USERAGENT => $UA,
    CURLOPT_REFERER => $SITE . "/",
    CURLOPT_HTTPHEADER => [
      "Accept: image/avif,image/webp,image/*,*/*;q=0.8",
      "Referer: " . $SITE . "/",
    ],
    CURLOPT_SSL_VERIFYPEER => true,
  ]);
  $body = curl_exec($ch);
  $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
  $ctype = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
  $err = curl_error($ch);
  curl_close($ch);
  return [$body, $status, $ctype, $err];
}

function handle_image_action($action) {
  if (!function_exists("curl_init")) {
    header("Content-Type: application/json; charset=utf-8");
    http_response_code(500);
    echo json_encode(["ok" => false, "error" => "curl missing"], JSON_UNESCAPED_UNICODE);
    return;
  }
  $url = resolve_proxy_url($action);
  if (!allowed_img_url($url)) {
    header("Content-Type: application/json; charset=utf-8");
    http_response_code(400);
    echo json_encode(["ok" => false, "error" => "disallowed image host"], JSON_UNESCAPED_UNICODE);
    return;
  }
  [$body, $status, $ctype, $err] = fetch_image_url($url);
  if ($body === false || $status < 200 || $status >= 300) {
    header("Content-Type: application/json; charset=utf-8");
    http_response_code($status >= 400 ? $status : 502);
    echo json_encode(["ok" => false, "error" => $err ?: ("upstream HTTP " . $status)], JSON_UNESCAPED_UNICODE);
    return;
  }
  $isImg = $ctype === "" || preg_match('#^(image/|application/octet-stream)#i', $ctype);
  if (!$isImg) {
    header("Content-Type: application/json; charset=utf-8");
    http_response_code(502);
    echo json_encode(["ok" => false, "error" => "upstream did not return an image"], JSON_UNESCAPED_UNICODE);
    return;
  }
  if ($action === "thumb") {
    [$body, $ctype] = resize_list_thumb($body, $ctype);
  }
  header("Content-Type: " . ($ctype ?: "image/jpeg"));
  header("Cache-Control: public, max-age=604800");
  header("X-Robots-Tag: noindex, nofollow");
  echo $body;
}
