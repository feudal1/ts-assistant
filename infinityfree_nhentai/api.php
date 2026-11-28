<?php
/**
 * Direct-connect nHentai API for feudal.ifree.page/nhentai/.
 * Uses official nhentai.net /api/v2/. Does not touch /ehentai/ or /cosplay/.
 */
@ini_set("display_errors", "0");
@set_time_limit(55);

$UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
$NH = "https://nhentai.net";
$PER_PAGE = 25;
// Official tag ids for suspected-minor tags (looked up via /api/v2/tags/tag/{slug}).
$MINOR_TAG_IDS = [
  19440 => true,  // lolicon
  32341 => true,  // shotacon
  25663 => true,  // oppai loli
  14362 => true,  // low lolicon
  159421 => true, // toddlercon
];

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

function parse_bool_query($name, $default = true) {
  if (!array_key_exists($name, $_GET)) return $default;
  $raw = $_GET[$name];
  if ($raw === null || trim((string)$raw) === "") return $default;
  $v = strtolower(trim((string)$raw));
  if ($v === "0" || $v === "false" || $v === "off" || $v === "no") return false;
  if ($v === "1" || $v === "true" || $v === "on" || $v === "yes") return true;
  return $default;
}

function looks_like_minor($title, $extra = "") {
  $text = $title . " " . $extra;
  $pats = [
    '/\bloli(?:ta|con|cons)?\b/i',
    '/\bshota(?:con|cons)?\b/i',
    '/\bunder[\s-]?age\b/i',
    '/\bpre[-\s]?teens?\b/i',
    '/\b(?:child|children)\b/i',
    '/\bkids?\b/i',
    '/\boppai[\s-]?loli\b/i',
    '/\blittle[\s-]+(?:girl|boy|child|children)\b/i',
    '/\btoddlercons?\b/i',
    '/幼女|幼男|萝莉|蘿莉|罗莉|羅莉|正太/u',
    '/ロリ(?:コン)?|ショタ(?:コン)?/u',
  ];
  foreach ($pats as $re) {
    if (preg_match($re, $text)) return true;
  }
  return false;
}

function gallery_title_text($g) {
  $parts = [];
  foreach (["english_title", "japanese_title", "pretty_title", "title"] as $k) {
    if (!isset($g[$k])) continue;
    $v = $g[$k];
    if (is_array($v)) {
      foreach (["english", "japanese", "pretty"] as $tk) {
        if (!empty($v[$tk])) $parts[] = (string)$v[$tk];
      }
    } elseif (is_string($v) && $v !== "") {
      $parts[] = $v;
    }
  }
  return implode(" ", $parts);
}

function gallery_tag_text($tags) {
  $parts = [];
  foreach ((array)$tags as $t) {
    if (is_string($t)) {
      $parts[] = $t;
      continue;
    }
    if (!is_array($t)) continue;
    $type = trim((string)($t["type"] ?? ""));
    $name = trim((string)($t["name"] ?? ""));
    $slug = trim((string)($t["slug"] ?? ""));
    if ($type !== "" && $name !== "") $parts[] = $type . ":" . $name;
    if ($name !== "") $parts[] = $name;
    if ($slug !== "") $parts[] = str_replace("-", " ", $slug);
  }
  return implode(" ", $parts);
}

function collect_tag_ids($g) {
  $ids = [];
  foreach ((array)($g["tag_ids"] ?? []) as $id) {
    $n = (int)$id;
    if ($n > 0) $ids[$n] = true;
  }
  foreach ((array)($g["tags"] ?? []) as $t) {
    if (is_array($t) && isset($t["id"])) {
      $n = (int)$t["id"];
      if ($n > 0) $ids[$n] = true;
    }
  }
  return array_keys($ids);
}

function gallery_is_blocked($g) {
  global $MINOR_TAG_IDS;
  if (looks_like_minor(gallery_title_text($g), gallery_tag_text($g["tags"] ?? []))) return true;
  foreach (collect_tag_ids($g) as $id) {
    if (isset($MINOR_TAG_IDS[$id])) return true;
  }
  return false;
}

function is_challenge($html) {
  return (bool)preg_match('/just a moment|cf-browser-verification|attention required|checking your browser|cf-challenge/i', (string)$html);
}

function nh_get($url, $timeout = 20) {
  global $UA;
  if (!function_exists("curl_init")) return [false, 500, "", "curl missing"];
  $ch = curl_init($url);
  curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => true,
    CURLOPT_MAXREDIRS => 5,
    CURLOPT_TIMEOUT => $timeout,
    CURLOPT_CONNECTTIMEOUT => 10,
    CURLOPT_USERAGENT => $UA,
    CURLOPT_HTTPHEADER => [
      "Accept: application/json,image/avif,image/webp,image/*,*/*;q=0.8",
      "Accept-Language: en-US,en;q=0.9",
      "Referer: https://nhentai.net/",
    ],
    CURLOPT_REFERER => "https://nhentai.net/",
    CURLOPT_SSL_VERIFYPEER => true,
  ]);
  $body = curl_exec($ch);
  $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
  $ctype = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
  $err = curl_error($ch);
  curl_close($ch);
  if ($body === false) return [false, $status ?: 0, "", $err ?: "fetch failed", $ctype];
  if (is_challenge($body)) return [false, 503, $body, "nHentai 暂时被拦截（Cloudflare），请稍后再试", $ctype];
  if ($status === 429) return [false, 429, $body, "nHentai 请求过于频繁，请稍后再试", $ctype];
  if ($status < 200 || $status >= 300) {
    return [false, $status, $body, "nHentai HTTP " . $status, $ctype];
  }
  return [true, $status, $body, "", $ctype];
}

function nh_json($url, $timeout = 20) {
  [$ok, $status, $body, $err] = array_pad(nh_get($url, $timeout), 5, "");
  if (!$ok) return [false, $status, null, $err];
  $data = json_decode($body, true);
  if (!is_array($data)) return [false, 502, null, "nHentai 返回了无法解析的数据"];
  return [true, $status, $data, ""];
}

function cdn_servers() {
  static $cached = null;
  static $cachedAt = 0;
  if (is_array($cached) && (time() - $cachedAt) < 600) return $cached;
  $fallback = [
    "image" => ["https://i1.nhentai.net", "https://i2.nhentai.net", "https://i3.nhentai.net", "https://i4.nhentai.net"],
    "thumb" => ["https://t1.nhentai.net", "https://t2.nhentai.net", "https://t3.nhentai.net", "https://t4.nhentai.net"],
  ];
  [$ok, $status, $data] = array_pad(nh_json("https://nhentai.net/api/v2/cdn", 10), 4, "");
  if ($ok && !empty($data["image_servers"]) && !empty($data["thumb_servers"])) {
    $cached = [
      "image" => array_values($data["image_servers"]),
      "thumb" => array_values($data["thumb_servers"]),
    ];
    $cachedAt = time();
    return $cached;
  }
  return $fallback;
}

function pick_server($list, $key) {
  $n = count($list);
  if ($n < 1) return "";
  $i = abs(crc32((string)$key)) % $n;
  return rtrim((string)$list[$i], "/");
}

function normalize_nh_path($path) {
  $path = trim((string)$path);
  $path = preg_replace('#^https?://[^/]+/#i', "", $path);
  $path = ltrim($path, "/");
  $path = preg_replace('/\.(webp|jpe?g|png|gif)\.\1$/i', '.$1', $path);
  return $path;
}

function allowed_nh_path($path) {
  return (bool)preg_match('#^galleries/[0-9]+/[a-z0-9._-]+\.(webp|jpe?g|png|gif)$#i', $path);
}

function allowed_img_host($host) {
  $h = strtolower((string)$host);
  return (bool)preg_match('/^(?:i|t)[1-4]?\.nhentai\.net$/', $h);
}

function allowed_img_url($url) {
  $p = parse_url($url);
  if (!$p || empty($p["scheme"]) || empty($p["host"])) return false;
  if (strtolower($p["scheme"]) !== "https") return false;
  if (!empty($p["user"]) || !empty($p["pass"])) return false;
  $port = isset($p["port"]) ? (string)$p["port"] : "";
  if ($port !== "" && $port !== "443") return false;
  if (!allowed_img_host($p["host"])) return false;
  $path = normalize_nh_path($p["path"] ?? "");
  return allowed_nh_path($path);
}

function thumb_url_for($path, $mediaId = "") {
  $path = normalize_nh_path($path);
  if (!allowed_nh_path($path)) return "";
  $cdn = cdn_servers();
  $base = pick_server($cdn["thumb"], $mediaId !== "" ? $mediaId : $path);
  return $base . "/" . $path;
}

function image_url_for($path, $mediaId = "") {
  $path = normalize_nh_path($path);
  if (!allowed_nh_path($path)) return "";
  $cdn = cdn_servers();
  $base = pick_server($cdn["image"], $mediaId !== "" ? $mediaId : $path);
  return $base . "/" . $path;
}

function public_list_item($g) {
  $id = (int)($g["id"] ?? 0);
  $media = (string)($g["media_id"] ?? "");
  $thumbPath = normalize_nh_path($g["thumbnail"] ?? "");
  $title = (string)($g["english_title"] ?? "");
  $jp = (string)($g["japanese_title"] ?? "");
  return [
    "id" => $id,
    "mediaId" => $media,
    "title" => $title,
    "titleJa" => $jp,
    "pages" => isset($g["num_pages"]) ? (int)$g["num_pages"] : null,
    "favorites" => isset($g["num_favorites"]) ? (int)$g["num_favorites"] : null,
    "thumb" => $thumbPath !== "" ? thumb_url_for($thumbPath, $media) : "",
    "thumbPath" => $thumbPath,
    "url" => $id ? "https://nhentai.net/g/{$id}/" : "",
  ];
}

function public_tag($t) {
  if (!is_array($t)) return null;
  $type = strtolower(trim((string)($t["type"] ?? "tag")));
  $name = trim((string)($t["name"] ?? ""));
  $slug = trim((string)($t["slug"] ?? ""));
  if ($name === "" && $slug === "") return null;
  if ($name === "") $name = str_replace("-", " ", $slug);
  if ($slug === "") $slug = strtolower(preg_replace('/\s+/', "-", $name));
  $query = preg_match('/[\s"]/', $name) ? ($type . ':"' . str_replace('"', "", $name) . '"') : ($type . ":" . $slug);
  return [
    "id" => isset($t["id"]) ? (int)$t["id"] : null,
    "type" => $type,
    "name" => $name,
    "slug" => $slug,
    "query" => $query,
  ];
}

function merge_search($user, $chineseOnly) {
  $q = trim((string)$user);
  if ($chineseOnly && !preg_match('/language\s*:\s*chinese/i', $q)) {
    $q = trim($q . " language:chinese");
  }
  return $q;
}

function handle_list() {
  $searchRaw = trim((string)($_GET["search"] ?? $_GET["q"] ?? ""));
  $chineseOnly = parse_bool_query("chinese", false);
  $wantRandom = parse_bool_query("random", false);
  $page = isset($_GET["page"]) && preg_match('/^\d+$/', (string)$_GET["page"]) ? max(1, (int)$_GET["page"]) : 1;
  $query = merge_search($searchRaw, $chineseOnly);
  $useSearch = $query !== "";
  $jump = 0;

  $fetchPage = function ($p) use ($useSearch, $query) {
    global $NH, $PER_PAGE;
    if ($useSearch) {
      $url = $NH . "/api/v2/search?query=" . rawurlencode($query) . "&sort=date&page=" . (int)$p;
    } else {
      $url = $NH . "/api/v2/galleries?page=" . (int)$p . "&per_page=" . (int)$PER_PAGE;
    }
    return nh_json($url, 20);
  };

  if ($wantRandom && !isset($_GET["page"])) {
    [$ok, $status, $probe, $err] = $fetchPage(1);
    if (!$ok) fail($status >= 400 ? $status : 502, $err);
    $numPages = max(1, (int)($probe["num_pages"] ?? 1));
    $page = $numPages > 1 ? random_int(1, $numPages) : 1;
    $jump = $page;
    if ($page === 1) {
      $data = $probe;
    } else {
      [$ok, $status, $data, $err] = $fetchPage($page);
      if (!$ok) fail($status >= 400 ? $status : 502, $err);
    }
  } else {
    [$ok, $status, $data, $err] = $fetchPage($page);
    if (!$ok) fail($status >= 400 ? $status : 502, $err);
  }

  $raw = is_array($data["result"] ?? null) ? $data["result"] : [];
  $visible = [];
  $blocked = 0;
  foreach ($raw as $g) {
    if (!is_array($g)) continue;
    if (gallery_is_blocked($g)) { $blocked++; continue; }
    $item = public_list_item($g);
    if ($item["id"]) $visible[] = $item;
  }
  $numPages = (int)($data["num_pages"] ?? 1);
  $total = $data["total"] ?? null;
  $hasMore = $page < max(1, $numPages);
  ok([
    "galleries" => $visible,
    "page" => $page,
    "numPages" => $numPages,
    "perPage" => (int)($data["per_page"] ?? $GLOBALS["PER_PAGE"]),
    "total" => $total,
    "hasMore" => $hasMore,
    "rawCount" => count($raw),
    "blockedCount" => $blocked,
    "search" => $searchRaw,
    "searchApplied" => $query,
    "chineseOnly" => $chineseOnly,
    "random" => $wantRandom,
    "jump" => $jump,
    "sort" => $useSearch ? "date" : "newest",
    "filters" => ["excludeMinor" => true, "chineseOnly" => $chineseOnly],
  ]);
}

function handle_detail() {
  $id = trim((string)($_GET["id"] ?? $_GET["gid"] ?? ""));
  if (!preg_match('/^\d+$/', $id)) fail(400, "id required");
  [$ok, $status, $g, $err] = nh_json("https://nhentai.net/api/v2/galleries/" . $id, 25);
  if (!$ok) fail($status >= 400 ? $status : 502, $err);
  if (empty($g["id"])) fail(404, "未找到该作品");
  if (gallery_is_blocked($g)) {
    fail(404, "该作品不可用", ["blocked" => true, "filters" => ["excludeMinor" => true]]);
  }
  $media = (string)($g["media_id"] ?? "");
  $titleObj = is_array($g["title"] ?? null) ? $g["title"] : [];
  $title = (string)($titleObj["pretty"] ?? $titleObj["english"] ?? $titleObj["japanese"] ?? "");
  $tags = [];
  foreach ((array)($g["tags"] ?? []) as $t) {
    $pub = public_tag($t);
    if ($pub) $tags[] = $pub;
  }
  $pages = [];
  foreach ((array)($g["pages"] ?? []) as $p) {
    if (!is_array($p)) continue;
    $path = normalize_nh_path($p["path"] ?? "");
    $tpath = normalize_nh_path($p["thumbnail"] ?? "");
    $index = (int)($p["number"] ?? 0);
    if ($index < 1 || $path === "" || !allowed_nh_path($path)) continue;
    $pages[] = [
      "index" => $index,
      "path" => $path,
      "thumbPath" => $tpath,
    ];
  }
  usort($pages, function ($a, $b) { return $a["index"] <=> $b["index"]; });
  $thumbPath = normalize_nh_path($g["thumbnail"]["path"] ?? "");
  ok([
    "id" => (int)$g["id"],
    "mediaId" => $media,
    "title" => $title,
    "titleJa" => (string)($titleObj["japanese"] ?? ""),
    "url" => "https://nhentai.net/g/" . (int)$g["id"] . "/",
    "pages" => $g["num_pages"] ?? count($pages),
    "favorites" => $g["num_favorites"] ?? null,
    "thumb" => $thumbPath !== "" ? thumb_url_for($thumbPath, $media) : "",
    "tags" => $tags,
    "images" => $pages,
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
  $maxW = 160;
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
    $u = html_entity_decode($u, ENT_QUOTES, "UTF-8");
    return $u;
  }
  $path = normalize_nh_path($_GET["path"] ?? "");
  $kind = strtolower(trim((string)($_GET["kind"] ?? ($action === "thumb" ? "thumb" : "image"))));
  $media = trim((string)($_GET["media"] ?? $_GET["mediaId"] ?? ""));
  if ($path === "" || !allowed_nh_path($path)) return "";
  return $kind === "thumb" ? thumb_url_for($path, $media) : image_url_for($path, $media);
}

function handle_image_action($action) {
  global $UA;
  $url = resolve_proxy_url($action);
  if (!allowed_img_url($url)) {
    header("Content-Type: application/json; charset=utf-8");
    http_response_code(400);
    echo json_encode(["ok" => false, "error" => "disallowed image host"], JSON_UNESCAPED_UNICODE);
    return;
  }
  if (!function_exists("curl_init")) {
    header("Content-Type: application/json; charset=utf-8");
    http_response_code(500);
    echo json_encode(["ok" => false, "error" => "curl missing"], JSON_UNESCAPED_UNICODE);
    return;
  }
  $hops = 0;
  $body = null;
  $ctype = "application/octet-stream";
  $status = 0;
  $err = "";
  $current = $url;
  while ($hops < 5) {
    $locHeader = "";
    $ch = curl_init($current);
    curl_setopt_array($ch, [
      CURLOPT_RETURNTRANSFER => true,
      CURLOPT_FOLLOWLOCATION => false,
      CURLOPT_TIMEOUT => 30,
      CURLOPT_CONNECTTIMEOUT => 10,
      CURLOPT_USERAGENT => $UA,
      CURLOPT_REFERER => "https://nhentai.net/",
      CURLOPT_HTTPHEADER => [
        "Accept: image/avif,image/webp,image/*,*/*;q=0.8",
        "Referer: https://nhentai.net/",
      ],
      CURLOPT_SSL_VERIFYPEER => true,
      CURLOPT_HEADERFUNCTION => function ($ch, $line) use (&$locHeader) {
        if (stripos($line, "Location:") === 0) {
          $locHeader = trim(substr($line, 9));
        }
        return strlen($line);
      },
    ]);
    $body = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $ctype = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
    $err = curl_error($ch);
    curl_close($ch);
    if ($status >= 300 && $status < 400) {
      $loc = $locHeader;
      if ($loc === "") break;
      if (strpos($loc, "http") !== 0) {
        $base = $current;
        $loc = rtrim(preg_replace('#/[^/]*$#', '/', $base), "/") . "/" . ltrim($loc, "/");
      }
      if (!allowed_img_url($loc)) break;
      $current = $loc;
      $hops++;
      continue;
    }
    break;
  }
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
