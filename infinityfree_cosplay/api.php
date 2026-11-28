<?php
/**
 * Lightweight list/detail JSON fetch for feudal.ifree.page/cosplay/.
 * Images are NOT proxied — the browser loads them from the original sites/CDNs.
 */
header("Content-Type: application/json; charset=utf-8");
header("Cache-Control: no-store");
header("Access-Control-Allow-Origin: *");

$UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

function fail($status, $msg) {
  http_response_code($status);
  echo json_encode(["ok" => false, "error" => $msg], JSON_UNESCAPED_UNICODE);
  exit;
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
    '/幼女|幼男|萝莉|蘿莉|罗莉|羅莉|正太/u',
    '/ロリ(?:コン)?|ショタ(?:コン)?/u',
  ];
  foreach ($pats as $re) {
    if (preg_match($re, $text)) return true;
  }
  return false;
}

function http_get($url, $timeout = 20) {
  global $UA;
  if (function_exists("curl_init")) {
    $ch = curl_init($url);
    curl_setopt_array($ch, [
      CURLOPT_RETURNTRANSFER => true,
      CURLOPT_FOLLOWLOCATION => true,
      CURLOPT_TIMEOUT => $timeout,
      CURLOPT_CONNECTTIMEOUT => 10,
      CURLOPT_USERAGENT => $UA,
      CURLOPT_HTTPHEADER => ["Accept: text/html,application/json;q=0.9,*/*;q=0.8"],
      CURLOPT_SSL_VERIFYPEER => true,
    ]);
    $body = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    $final = curl_getinfo($ch, CURLINFO_EFFECTIVE_URL);
    $headers = [];
    curl_setopt($ch, CURLOPT_HEADER, true);
    curl_close($ch);
    if ($body === false) return [false, 0, "", [], $err, $url];
    return [true, $status, $body, $headers, "", $final ?: $url];
  }
  $ctx = stream_context_create([
    "http" => [
      "method" => "GET",
      "header" => "User-Agent: $UA\r\nAccept: text/html,application/json;q=0.9,*/*;q=0.8\r\n",
      "timeout" => $timeout,
      "follow_location" => 1,
      "ignore_errors" => true,
    ],
  ]);
  $body = @file_get_contents($url, false, $ctx);
  $status = 0;
  if (isset($http_response_header[0]) && preg_match('/\s(\d{3})\s/', $http_response_header[0], $m)) $status = (int)$m[1];
  if ($body === false) return [false, $status, "", [], "fetch failed", $url];
  return [true, $status, $body, [], "", $url];
}

function http_get_headers_body($url, $timeout = 20) {
  global $UA;
  if (!function_exists("curl_init")) return http_get($url, $timeout) + ["x_wp_totalpages" => null];
  $headers = [];
  $ch = curl_init($url);
  curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => true,
    CURLOPT_TIMEOUT => $timeout,
    CURLOPT_CONNECTTIMEOUT => 10,
    CURLOPT_USERAGENT => $UA,
    CURLOPT_HTTPHEADER => ["Accept: application/json,text/html;q=0.9,*/*;q=0.8"],
    CURLOPT_HEADERFUNCTION => function ($ch, $line) use (&$headers) {
      $parts = explode(":", $line, 2);
      if (count($parts) === 2) $headers[strtolower(trim($parts[0]))] = trim($parts[1]);
      return strlen($line);
    },
  ]);
  $body = curl_exec($ch);
  $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
  $err = curl_error($ch);
  $final = curl_getinfo($ch, CURLINFO_EFFECTIVE_URL);
  curl_close($ch);
  if ($body === false) return [false, 0, "", $headers, $err, $url];
  return [true, $status, $body, $headers, "", $final ?: $url];
}

function decode_ent($s) {
  return html_entity_decode(strip_tags($s), ENT_QUOTES | ENT_HTML5, "UTF-8");
}

function allowed_img_host($host) {
  $h = strtolower($host);
  $exact = [
    "static.nekocosplay.net","nekocosplay.net","www.nekocosplay.net",
    "cosplaytele.com","www.cosplaytele.com",
    "nicegirl4u.cyou","www.nicegirl4u.cyou",
    "nudebird.biz","www.nudebird.biz",
    "hentai-cosplay-xxx.com","www.hentai-cosplay-xxx.com","static.hentai-cosplay-xxx.com",
  ];
  if (in_array($h, $exact, true)) return true;
  if (preg_match('/^static\d+\.hentai-cosplay-xxx\.com$/', $h)) return true;
  if (preg_match('/^(?:[\w-]+\.)?wordpress\.com$/', $h)) return true;
  if (preg_match('/^i\d*\.wp\.com$/', $h)) return true;
  return false;
}

function extract_images($html) {
  $out = [];
  $seen = [];
  $push = function ($raw) use (&$out, &$seen) {
    $raw = html_entity_decode(trim($raw), ENT_QUOTES | ENT_HTML5, "UTF-8");
    if ($raw === "" || strpos($raw, "data:") === 0) return;
    if (strpos($raw, "//") === 0) $raw = "https:" . $raw;
    $parts = parse_url($raw);
    if (!$parts || empty($parts["host"]) || empty($parts["scheme"])) return;
    if (!allowed_img_host($parts["host"])) return;
    $path = $parts["path"] ?? "";
    if (preg_match('/\.svg(?:$|\?)/i', $path)) return;
    if (preg_match('/\/(?:avatar|emoji|smiley|icon|logo|banner|ads?|pixel)\b/i', $path)) return;
    $key = ($parts["scheme"] ?? "https") . "://" . $parts["host"] . $path;
    if (isset($seen[$key])) return;
    $seen[$key] = true;
    $out[] = $raw;
  };
  if (preg_match_all('/<img\b[^>]*>/i', $html, $tags)) {
    foreach ($tags[0] as $tag) {
      if (preg_match('/\s(?:data-src|data-lazy-src|data-full-url|src)=["\']([^"\']+)/i', $tag, $m)) $push($m[1]);
    }
  }
  if (preg_match_all('/href=["\']([^"\']+\.(?:jpe?g|png|webp|gif)[^"\']*)["\']/i', $html, $ms)) {
    foreach ($ms[1] as $u) $push($u);
  }
  return $out;
}

function featured_thumb($post) {
  $media = $post["_embedded"]["wp:featuredmedia"][0] ?? null;
  if (!$media) return "";
  $sizes = $media["media_details"]["sizes"] ?? [];
  foreach (["medium_large","medium","large","thumbnail"] as $k) {
    if (!empty($sizes[$k]["source_url"])) return $sizes[$k]["source_url"];
  }
  return $media["source_url"] ?? "";
}

function card_item($source, $id, $title, $thumb, $pages, $url, $posted = "") {
  if (looks_like_minor($title) || preg_match('/ai[\s_\-]*generated/i', $title)) return null;
  return [
    "id" => (string)$id,
    "source" => $source,
    "title" => $title,
    "thumb" => $thumb,
    "pages" => $pages,
    "url" => $url,
    "posted" => $posted,
    "category" => "Cosplay",
  ];
}

/* ---- Neko ---- */
function list_neko($page, $search) {
  $q = trim($search);
  $rawCount = 0;
  $url = $q !== ""
    ? "https://nekocosplay.net/search?q=" . rawurlencode($q) . "&page=" . ($page + 1)
    : "https://nekocosplay.net/?page=" . ($page + 1);
  [$ok, $status, $body] = http_get($url);
  if (!$ok || $status >= 400) fail(502, "nekocosplay HTTP $status");
  $galleries = [];
  $seen = [];
  if (preg_match_all('/<a\b[^>]*href="(\/post\/([^"]+))"[^>]*>([\s\S]*?)<\/a>/i', $body, $ms, PREG_SET_ORDER)) {
    foreach ($ms as $m) {
      $slug = rawurldecode($m[2]);
      $block = $m[3];
      if (isset($seen[$slug]) || !preg_match('/<img\b/i', $block)) continue;
      $seen[$slug] = true;
      $title = $slug;
      if (preg_match('/alt="([^"]*)"/i', $block, $am)) $title = decode_ent($am[1]);
      $thumb = "";
      if (preg_match('/srcSet="([^"]+)"/i', $block, $sm) || preg_match('/srcset="([^"]+)"/i', $block, $sm)) {
        $parts = array_map("trim", explode(",", html_entity_decode($sm[1], ENT_QUOTES, "UTF-8")));
        $best = "";
        foreach ($parts as $p) {
          $bits = preg_split('/\s+/', $p);
          if (!empty($bits[0])) $best = $bits[0];
          if (!empty($bits[1]) && intval($bits[1]) >= 256) { $best = $bits[0]; break; }
        }
        $thumb = $best;
      } elseif (preg_match('/\ssrc="([^"]+)"/i', $block, $im)) {
        $thumb = html_entity_decode($im[1], ENT_QUOTES, "UTF-8");
      }
      if ($thumb === "") $thumb = "https://static.nekocosplay.net/thumbnails/{$slug}.webp?width=256&quality=75";
      $pages = null;
      if (preg_match('/(\d+)\s*photos?/i', $title, $pm)) $pages = (int)$pm[1];
      $rawCount++;
      $rec = card_item("nekocosplay", $slug, $title, $thumb, $pages, "https://nekocosplay.net/post/{$slug}");
      if ($rec) $galleries[] = $rec;
    }
  }
  $last = 0;
  if (preg_match_all('/[?&]page=(\d+)/', $body, $pm)) $last = max(array_map("intval", $pm[1]));
  if ($last) $pageCount = $last;
  elseif ($rawCount > 0) $pageCount = $page + 2;
  else $pageCount = $page + 1;
  return [$galleries, $pageCount, $rawCount];
}

function detail_neko($id) {
  if (!preg_match('/^[a-z0-9-]+$/i', $id)) fail(400, "bad id");
  [$ok, $status, $body] = http_get("https://nekocosplay.net/post/{$id}");
  if (!$ok || $status >= 400) fail(502, "nekocosplay HTTP $status");
  $title = $id;
  if (preg_match('/<title>(.*?)<\/title>/is', $body, $tm)) {
    $title = trim(preg_replace('/\s*\|\s*NekoCosplay.*$/i', "", decode_ent($tm[1])));
  }
  if (looks_like_minor($title)) fail(404, "filtered");
  $urls = [];
  if (preg_match_all('/https:\/\/static\.nekocosplay\.net\/images\/' . preg_quote($id, '/') . '\/(\d+)\.(?:webp|jpg|jpeg|png)/i', $body, $ms, PREG_SET_ORDER)) {
    foreach ($ms as $m) $urls[(int)$m[1]] = "https://static.nekocosplay.net/images/{$id}/{$m[1]}.webp";
  }
  ksort($urls, SORT_NUMERIC);
  $images = [];
  foreach ($urls as $i => $src) $images[] = ["index" => $i, "src" => $src, "thumb" => $src . "?width=256&quality=75"];
  return ["ok" => true, "source" => "nekocosplay", "id" => $id, "title" => $title, "url" => "https://nekocosplay.net/post/{$id}", "pages" => count($images), "images" => $images];
}

/* ---- WP ---- */
$WP = [
  "cosplaytele" => "https://cosplaytele.com",
  "nicegirl4u" => "https://nicegirl4u.cyou",
  "nudebird" => "https://nudebird.biz",
];

function list_wp($source, $origin, $page, $search) {
  $params = [
    "page" => $page + 1,
    "per_page" => 24,
    "_embed" => "1",
    "_fields" => "id,date,slug,link,title,featured_media,content,_links,_embedded",
  ];
  if ($search !== "") $params["search"] = $search;
  $url = $origin . "/wp-json/wp/v2/posts?" . http_build_query($params);
  [$ok, $status, $body, $headers] = http_get_headers_body($url);
  if ($status === 400 && $page > 0) return [[], $page, 0];
  if (!$ok || $status >= 400) fail(502, "$source HTTP $status");
  $posts = json_decode($body, true);
  if (!is_array($posts)) fail(502, "$source returned non-JSON");
  $totalPages = isset($headers["x-wp-totalpages"]) ? (int)$headers["x-wp-totalpages"] : 0;
  $galleries = [];
  $rawCount = is_array($posts) ? count($posts) : 0;
  foreach ($posts as $p) {
    $title = decode_ent($p["title"]["rendered"] ?? ($p["slug"] ?? (string)$p["id"]));
    $imgs = extract_images($p["content"]["rendered"] ?? "");
    $thumb = featured_thumb($p) ?: ($imgs[0] ?? "");
    $rec = card_item($source, (string)$p["id"], $title, $thumb, $imgs ? count($imgs) : null, $p["link"] ?? ($origin . "/?p=" . $p["id"]), $p["date"] ?? "");
    if ($rec) $galleries[] = $rec;
  }
  if ($totalPages) $pageCount = $totalPages;
  elseif ($rawCount > 0) $pageCount = $page + 2;
  else $pageCount = $page + 1;
  return [$galleries, $pageCount, $rawCount];
}

function detail_wp($source, $origin, $id) {
  if (!preg_match('/^\d+$/', $id)) fail(400, "bad id");
  [$ok, $status, $body] = http_get($origin . "/wp-json/wp/v2/posts/{$id}?_embed=1");
  if ($status === 404) fail(404, "not found");
  if (!$ok || $status >= 400) fail(502, "$source HTTP $status");
  $p = json_decode($body, true);
  if (!is_array($p)) fail(502, "$source returned non-JSON");
  $title = decode_ent($p["title"]["rendered"] ?? $id);
  if (looks_like_minor($title)) fail(404, "filtered");
  $imgs = extract_images($p["content"]["rendered"] ?? "");
  $thumb = featured_thumb($p);
  if ($thumb && !$imgs) $imgs[] = $thumb;
  $images = [];
  foreach ($imgs as $i => $src) $images[] = ["index" => $i + 1, "src" => $src, "thumb" => $src];
  return ["ok" => true, "source" => $source, "id" => (string)$p["id"], "title" => $title, "url" => $p["link"] ?? "", "pages" => count($images), "images" => $images];
}

/* ---- XXX ---- */
function list_xxx($page, $search) {
  $q = trim($search);
  $rawCount = 0;
  if ($q !== "") {
    $slug = rawurlencode($q);
    $url = $page > 0
      ? "https://hentai-cosplay-xxx.com/search/keyword/{$slug}/page/" . ($page + 1) . "/"
      : "https://hentai-cosplay-xxx.com/search/keyword/{$slug}/";
  } else {
    $url = $page > 0
      ? "https://hentai-cosplay-xxx.com/search/page/" . ($page + 1) . "/"
      : "https://hentai-cosplay-xxx.com/search/";
  }
  [$ok, $status, $body] = http_get($url);
  if (!$ok || $status >= 400) fail(502, "hentaicosplay HTTP $status");
  $galleries = [];
  if (preg_match_all('/<a href="(\/image\/([^"\/]+))\/?"[^>]*>\s*<img[^>]+src="([^"]+)"[^>]*alt="([^"]*)"/i', $body, $ms, PREG_SET_ORDER)) {
    $seen = [];
    foreach ($ms as $m) {
      $slug = rawurldecode($m[2]);
      if (isset($seen[$slug])) continue;
      $seen[$slug] = true;
      $thumb = strpos($m[3], "//") === 0 ? "https:" . $m[3] : $m[3];
      $title = decode_ent($m[4]);
      $pages = preg_match('/(\d+)\s*photos?/i', $title, $pm) ? (int)$pm[1] : null;
      $rawCount++;
      $rec = card_item("hentaicosplay", $slug, $title, $thumb, $pages, "https://hentai-cosplay-xxx.com/image/{$slug}/");
      if ($rec) $galleries[] = $rec;
    }
  }
  $last = 0;
  if (preg_match_all('/\/page\/(\d+)\//', $body, $pm)) $last = max(array_map("intval", $pm[1]));
  if ($last) $pageCount = $last;
  elseif ($rawCount > 0) $pageCount = $page + 2;
  else $pageCount = $page + 1;
  return [$galleries, $pageCount, $rawCount];
}

function detail_xxx($id) {
  if (!preg_match('/^[a-z0-9][a-z0-9-]*$/i', $id) || strlen($id) > 300) fail(400, "bad id");
  [$ok, $status, $body] = http_get("https://hentai-cosplay-xxx.com/image/{$id}/");
  if (!$ok || $status >= 400) fail(502, "hentaicosplay HTTP $status");
  $title = $id;
  if (preg_match('/<title>(.*?)<\/title>/is', $body, $tm)) {
    $title = trim(preg_replace('/\s*[-–|]\s*Hentai Cosplay.*$/u', "", decode_ent($tm[1])));
  }
  if (looks_like_minor($title, $id)) fail(404, "filtered");
  $images = [];
  $seen = [];
  if (preg_match_all('/<img\b[^>]*\ssrc=["\']([^"\']+)["\']/i', $body, $ms)) {
    foreach ($ms[1] as $raw) {
      $raw = html_entity_decode($raw, ENT_QUOTES, "UTF-8");
      if (strpos($raw, "//") === 0) $raw = "https:" . $raw;
      $parts = parse_url($raw);
      if (!$parts || empty($parts["host"]) || !allowed_img_host($parts["host"])) continue;
      if (!preg_match('/\/upload\//i', $parts["path"] ?? "")) continue;
      $key = preg_replace('/\/p=\d+(?:x\d+)?\//i', "/", $parts["path"]);
      if (isset($seen[$key])) continue;
      $seen[$key] = true;
      $images[] = ["index" => count($images) + 1, "src" => $raw, "thumb" => $raw];
    }
  }
  return ["ok" => true, "source" => "hentaicosplay", "id" => $id, "title" => $title, "url" => "https://hentai-cosplay-xxx.com/image/{$id}/", "pages" => count($images), "images" => $images];
}

$action = $_GET["action"] ?? "list";
$source = strtolower(trim($_GET["source"] ?? ""));
$page = max(0, (int)($_GET["page"] ?? 0));
$search = trim($_GET["search"] ?? "");
$id = trim($_GET["id"] ?? "");

$allowed = ["nekocosplay","cosplaytele","hentaicosplay","nicegirl4u","nudebird"];
if (!in_array($source, $allowed, true)) fail(400, "unknown source");

if ($action === "list") {
  if ($source === "nekocosplay") [$galleries, $pageCount, $rawCount] = list_neko($page, $search);
  elseif ($source === "hentaicosplay") [$galleries, $pageCount, $rawCount] = list_xxx($page, $search);
  else [$galleries, $pageCount, $rawCount] = list_wp($source, $WP[$source], $page, $search);
  $rawCount = (int)$rawCount;
  $pageCount = (int)$pageCount;
  echo json_encode([
    "ok" => true,
    "source" => $source,
    "page" => $page,
    "search" => $search,
    "pageCount" => $pageCount,
    "lastPage" => max(0, $pageCount - 1),
    "count" => count($galleries),
    "rawCount" => $rawCount,
    "hasMore" => ($page + 1) < $pageCount,
    "galleries" => $galleries,
  ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
  exit;
}

if ($action === "detail") {
  if ($id === "") fail(400, "id required");
  if ($source === "nekocosplay") $out = detail_neko($id);
  elseif ($source === "hentaicosplay") $out = detail_xxx($id);
  else $out = detail_wp($source, $WP[$source], $id);
  echo json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
  exit;
}

fail(400, "unknown action");
