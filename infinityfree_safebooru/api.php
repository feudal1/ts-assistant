<?php
/**
 * Direct-connect Safebooru API for feudal.ifree.page/safebooru/.
 * Uses official Gelbooru-style DAPI on safebooru.org. Does not touch
 * /ehentai/, /cosplay/, /nhentai/, or /asmhentai/.
 */
@ini_set("display_errors", "0");
@set_time_limit(55);

$UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
$SB = "https://safebooru.org";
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

function parse_bool_query($name, $default = false) {
  if (!array_key_exists($name, $_GET)) return $default;
  $v = strtolower(trim((string)$_GET[$name]));
  if ($v === "0" || $v === "false" || $v === "off" || $v === "no") return false;
  if ($v === "1" || $v === "true" || $v === "on" || $v === "yes") return true;
  return $default;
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

function booru_minor_tag($tag) {
  $t = strtolower(trim(str_replace("-", "_", (string)$tag)));
  static $exact = [
    "loli" => true, "lolicon" => true, "lolita" => true, "oppai_loli" => true,
    "low_loli" => true, "low_lolicon" => true,
    "shota" => true, "shotacon" => true,
    "toddler" => true, "toddlercon" => true,
    "child" => true, "children" => true, "child_on_child" => true,
    "underage" => true, "under_age" => true,
    "preteen" => true, "pre_teen" => true,
    "kid" => true, "kids" => true,
    "little_girl" => true, "little_boy" => true, "little_child" => true,
    "young_child" => true, "infant" => true, "baby" => true,
  ];
  return isset($exact[$t]);
}

function post_is_blocked($p) {
  $tags = is_array($p["tags"] ?? null) ? $p["tags"] : preg_split('/\s+/', trim((string)($p["tags"] ?? "")));
  $names = [];
  foreach ($tags as $t) {
    if (is_array($t)) $t = (string)($t["name"] ?? $t["tag"] ?? "");
    $t = trim((string)$t);
    if ($t === "") continue;
    if (booru_minor_tag($t)) return true;
    $names[] = $t;
  }
  $blob = implode(" ", $names);
  return looks_like_minor("", $blob);
}

function is_challenge($html) {
  return (bool)preg_match('/just a moment|cf-browser-verification|attention required|checking your browser|cf-challenge|toNumbers\(/i', (string)$html);
}

function sb_get($url, $timeout = 20) {
  global $UA;
  if (!function_exists("curl_init")) return [false, 500, "", "curl missing", "", ""];
  $ch = curl_init($url);
  curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => true,
    CURLOPT_MAXREDIRS => 5,
    CURLOPT_TIMEOUT => $timeout,
    CURLOPT_CONNECTTIMEOUT => 10,
    CURLOPT_USERAGENT => $UA,
    CURLOPT_COOKIEFILE => "",
    CURLOPT_REFERER => "https://safebooru.org/",
    CURLOPT_HTTPHEADER => [
      "Accept: application/json,text/xml;q=0.9,*/*;q=0.8",
      "Accept-Language: en-US,en,zh-CN;q=0.8",
    ],
    CURLOPT_SSL_VERIFYPEER => true,
  ]);
  $body = curl_exec($ch);
  $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
  $ctype = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
  $err = curl_error($ch);
  curl_close($ch);
  if ($body === false) return [false, $status ?: 0, "", $err ?: "fetch failed", $ctype];
  if (is_challenge($body)) return [false, 503, $body, "Safebooru 暂时被拦截（Cloudflare），请稍后再试", $ctype];
  if ($status === 429) return [false, 429, $body, "Safebooru 请求过于频繁，请稍后再试", $ctype];
  if ($status < 200 || $status >= 300) {
    return [false, $status, $body, "Safebooru HTTP " . $status, $ctype];
  }
  return [true, $status, $body, "", $ctype];
}

function normalize_img_url($url) {
  $url = trim(html_entity_decode((string)$url, ENT_QUOTES | ENT_HTML5, "UTF-8"));
  if ($url === "") return "";
  if (strpos($url, "//") === 0) $url = "https:" . $url;
  if (strpos($url, "http://") === 0) $url = "https://" . substr($url, 7);
  return $url;
}

function img_path_from_url($url) {
  $url = normalize_img_url($url);
  $p = parse_url($url);
  if (!$p || empty($p["path"])) return "";
  return ltrim($p["path"], "/");
}

function allowed_img_host($host) {
  $h = strtolower((string)$host);
  return $h === "safebooru.org" || $h === "www.safebooru.org";
}

function allowed_img_path($path) {
  $path = ltrim((string)$path, "/");
  return (bool)preg_match('#^(?:thumbnails|samples|images)/\d+/(?:thumbnail_|sample_)?[A-Za-z0-9._-]+\.(?:jpe?g|png|gif|webp)$#i', $path);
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
  return allowed_img_path(ltrim($p["path"] ?? "", "/"));
}

function split_tags($raw) {
  if (is_array($raw)) {
    $out = [];
    foreach ($raw as $t) {
      if (is_string($t)) $out[] = $t;
      elseif (is_array($t) && isset($t["name"])) $out[] = (string)$t["name"];
    }
    return array_values(array_filter(array_map("trim", $out)));
  }
  return preg_split('/\s+/', trim((string)$raw), -1, PREG_SPLIT_NO_EMPTY) ?: [];
}

function public_list_item($p) {
  $id = (int)($p["id"] ?? 0);
  $preview = normalize_img_url($p["preview_url"] ?? "");
  $sample = normalize_img_url($p["sample_url"] ?? "");
  $file = normalize_img_url($p["file_url"] ?? "");
  $thumbPath = $preview !== "" ? img_path_from_url($preview) : "";
  if ($thumbPath !== "" && !allowed_img_path($thumbPath)) $thumbPath = "";
  $samplePath = $sample !== "" ? img_path_from_url($sample) : "";
  if ($samplePath !== "" && !allowed_img_path($samplePath)) $samplePath = "";
  $filePath = $file !== "" ? img_path_from_url($file) : "";
  if ($filePath !== "" && !allowed_img_path($filePath)) $filePath = "";
  return [
    "id" => $id,
    "width" => isset($p["width"]) ? (int)$p["width"] : null,
    "height" => isset($p["height"]) ? (int)$p["height"] : null,
    "sampleWidth" => isset($p["sample_width"]) ? (int)$p["sample_width"] : null,
    "sampleHeight" => isset($p["sample_height"]) ? (int)$p["sample_height"] : null,
    "rating" => (string)($p["rating"] ?? ""),
    "thumb" => $thumbPath !== "" ? ("https://safebooru.org/" . $thumbPath) : "",
    "thumbPath" => $thumbPath,
    "samplePath" => $samplePath,
    "filePath" => $filePath,
    "url" => $id ? ("https://safebooru.org/index.php?page=post&s=view&id=" . $id) : "",
  ];
}

function normalize_search($raw) {
  $raw = trim(preg_replace('/\s+/', " ", (string)$raw));
  return $raw;
}

function handle_list() {
  global $SB, $PER_PAGE;
  $searchRaw = normalize_search($_GET["search"] ?? $_GET["tags"] ?? $_GET["q"] ?? "");
  $wantRandom = parse_bool_query("random", false);
  $page = isset($_GET["page"]) && preg_match('/^\d+$/', (string)$_GET["page"]) ? max(1, (int)$_GET["page"]) : 1;
  $pid = $page - 1;
  $tags = $searchRaw;
  if ($wantRandom) {
    $tags = trim($searchRaw . " sort:random");
    $pid = 0;
    $page = 1;
  }
  $url = $SB . "/index.php?page=dapi&s=post&q=index&json=1&limit=" . (int)$PER_PAGE . "&pid=" . (int)$pid;
  if ($tags !== "") $url .= "&tags=" . rawurlencode($tags);
  [$okf, $status, $body, $err] = array_pad(sb_get($url, 20), 5, "");
  if (!$okf) fail($status >= 400 ? $status : 502, $err);

  $posts = json_decode($body, true);
  if (!is_array($posts)) fail(502, "Safebooru 返回了无法解析的数据");
  // Some error payloads are objects.
  if (isset($posts["success"]) && $posts["success"] === false) {
    fail(502, "Safebooru 搜索暂时不可用");
  }
  $raw = [];
  foreach ($posts as $p) {
    if (!is_array($p) || !isset($p["id"])) continue;
    $st = strtolower((string)($p["status"] ?? "active"));
    if ($st !== "" && $st !== "active") continue;
    $p["tags"] = split_tags($p["tags"] ?? "");
    $raw[] = $p;
  }

  $visible = [];
  $blocked = 0;
  foreach ($raw as $p) {
    if (post_is_blocked($p)) { $blocked++; continue; }
    $item = public_list_item($p);
    if ($item["id"]) $visible[] = $item;
  }

  $count = null;
  if (!$wantRandom) {
    $cUrl = $SB . "/index.php?page=dapi&s=post&q=index&limit=0";
    if ($searchRaw !== "") $cUrl .= "&tags=" . rawurlencode($searchRaw);
    [$cok, $cst, $cbody] = array_pad(sb_get($cUrl, 12), 5, "");
    if ($cok && preg_match('/<posts[^>]*\bcount="(\d+)"/i', (string)$cbody, $m)) {
      $count = (int)$m[1];
    }
  }

  $hasMore = $wantRandom ? (count($raw) >= $PER_PAGE) : ($count !== null ? ($pid + 1) * $PER_PAGE < $count : count($raw) >= $PER_PAGE);
  $numPages = 1;
  if ($count !== null) $numPages = max(1, (int)ceil($count / $PER_PAGE));
  elseif ($hasMore) $numPages = $page + 1;

  $mode = $wantRandom ? "random" : ($searchRaw !== "" ? "search" : "newest");
  ok([
    "posts" => $visible,
    "galleries" => $visible, // alias for shared frontend habits
    "page" => $page,
    "numPages" => $numPages,
    "perPage" => $PER_PAGE,
    "hasMore" => $hasMore,
    "rawCount" => count($raw),
    "blockedCount" => $blocked,
    "resultCount" => $count,
    "search" => $searchRaw,
    "searchApplied" => $tags,
    "random" => $wantRandom,
    "jump" => $wantRandom ? $page : 0,
    "sort" => $wantRandom ? "random" : "newest",
    "mode" => $mode,
    "filters" => ["excludeMinor" => true],
  ]);
}

function tag_type_label($type) {
  $map = [
    "artist" => "画师",
    "character" => "角色",
    "copyright" => "作品",
    "circle" => "社团",
    "general" => "一般",
    "metadata" => "元数据",
    "meta" => "元数据",
  ];
  $type = strtolower((string)$type);
  return $map[$type] ?? $type;
}

function parse_sidebar_tags($html) {
  $tags = [];
  $seen = [];
  if (!preg_match('/<ul[^>]*id="tag-sidebar"[^>]*>([\s\S]*?)<\/ul>/i', (string)$html, $um)) {
    return $tags;
  }
  if (!preg_match_all('/<li[^>]*class="([^"]*tag-type-([a-z0-9_-]+)[^"]*)"[^>]*>([\s\S]*?)<\/li>/i', $um[1], $ms, PREG_SET_ORDER)) {
    return $tags;
  }
  foreach ($ms as $m) {
    $type = strtolower($m[2]);
    $inner = $m[3];
    $name = "";
    if (preg_match('/(?:[?&]|&amp;)tags=([^"\'&]+)/i', $inner, $tm)) {
      $name = urldecode(html_entity_decode($tm[1], ENT_QUOTES | ENT_HTML5, "UTF-8"));
    }
    $name = trim($name);
    if ($name === "" || isset($seen[$name])) continue;
    $seen[$name] = true;
    $tags[] = [
      "type" => $type,
      "label" => tag_type_label($type),
      "name" => $name,
      "query" => $name,
    ];
  }
  return $tags;
}

function tags_from_names($names) {
  $tags = [];
  $seen = [];
  foreach ($names as $name) {
    $name = trim((string)$name);
    if ($name === "" || isset($seen[$name])) continue;
    $seen[$name] = true;
    $tags[] = [
      "type" => "general",
      "label" => tag_type_label("general"),
      "name" => $name,
      "query" => $name,
    ];
  }
  return $tags;
}

function handle_detail() {
  global $SB;
  $id = trim((string)($_GET["id"] ?? ""));
  if (!preg_match('/^\d+$/', $id)) fail(400, "id required");
  $url = $SB . "/index.php?page=dapi&s=post&q=index&json=1&id=" . rawurlencode($id);
  [$okf, $status, $body, $err] = array_pad(sb_get($url, 20), 5, "");
  if (!$okf) fail($status >= 400 ? $status : 502, $err);
  $posts = json_decode($body, true);
  if (!is_array($posts) || !$posts) fail(404, "未找到该投稿");
  $p = $posts[0];
  if (!is_array($p)) fail(404, "未找到该投稿");
  $p["tags"] = split_tags($p["tags"] ?? "");
  if (post_is_blocked($p)) {
    fail(404, "该作品不可用", ["blocked" => true, "filters" => ["excludeMinor" => true]]);
  }
  $item = public_list_item($p);
  $tags = tags_from_names($p["tags"]);
  [$hok, $hst, $html] = array_pad(sb_get($SB . "/index.php?page=post&s=view&id=" . rawurlencode($id), 15), 5, "");
  if ($hok) {
    $parsed = parse_sidebar_tags($html);
    if ($parsed) $tags = $parsed;
  }
  if (post_is_blocked(["tags" => $tags])) {
    fail(404, "该作品不可用", ["blocked" => true, "filters" => ["excludeMinor" => true]]);
  }
  ok([
    "id" => $item["id"],
    "width" => $item["width"],
    "height" => $item["height"],
    "sampleWidth" => $item["sampleWidth"],
    "sampleHeight" => $item["sampleHeight"],
    "rating" => $item["rating"],
    "thumb" => $item["thumb"],
    "thumbPath" => $item["thumbPath"],
    "samplePath" => $item["samplePath"],
    "filePath" => $item["filePath"],
    "url" => $item["url"],
    "tags" => $tags,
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
  if ($u !== "") {
    $u = normalize_img_url($u);
    return $u;
  }
  $path = ltrim((string)($_GET["path"] ?? ""), "/");
  if ($path === "" || !allowed_img_path($path)) return "";
  return "https://safebooru.org/" . $path;
}

function fetch_image_url($url) {
  global $UA;
  $ch = curl_init($url);
  curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_TIMEOUT => 30,
    CURLOPT_CONNECTTIMEOUT => 10,
    CURLOPT_USERAGENT => $UA,
    CURLOPT_REFERER => "https://safebooru.org/",
    CURLOPT_HTTPHEADER => [
      "Accept: image/avif,image/webp,image/*,*/*;q=0.8",
      "Referer: https://safebooru.org/",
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
