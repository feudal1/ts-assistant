<?php
/**
 * Direct-connect AsmHentai API for feudal.ifree.page/asmhentai/.
 * Parses asmhentai.com HTML and proxies images.asmhentai.com.
 * Does not touch /ehentai/, /cosplay/, or /nhentai/.
 */
@ini_set("display_errors", "0");
@set_time_limit(55);

$UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
$ASM = "https://asmhentai.com";
$PER_PAGE = 20;
// Official tag ids from /tag/{slug}/ data-tags intersection (2026-11-26).
$MINOR_TAG_IDS = [
  9 => true,  // lolicon
  12 => true, // shotacon
  31 => true, // oppai-loli
  51 => true, // low-lolicon
];
$MINOR_SLUGS = [
  "lolicon" => true,
  "shotacon" => true,
  "oppai-loli" => true,
  "low-lolicon" => true,
  "toddlercon" => true,
  "loli" => true,
  "shota" => true,
];
$TAX_TYPES = ["tag", "artist", "character", "parody", "group", "language", "category"];
$CHINESE_LANG_ID = 3;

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

function decode_ent($s) {
  return html_entity_decode(trim((string)$s), ENT_QUOTES | ENT_HTML5, "UTF-8");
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

function gallery_tag_text($tags) {
  $parts = [];
  foreach ((array)$tags as $t) {
    if (is_string($t)) { $parts[] = $t; continue; }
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

function gallery_is_blocked($g) {
  global $MINOR_TAG_IDS, $MINOR_SLUGS;
  $title = (string)($g["title"] ?? "");
  if (looks_like_minor($title, gallery_tag_text($g["tags"] ?? []))) return true;
  foreach (collect_tag_ids($g) as $id) {
    if (isset($MINOR_TAG_IDS[$id])) return true;
  }
  foreach ((array)($g["tags"] ?? []) as $t) {
    $slug = is_array($t) ? strtolower(trim((string)($t["slug"] ?? ""))) : "";
    if ($slug !== "" && isset($MINOR_SLUGS[$slug])) return true;
  }
  return false;
}

function is_challenge($html) {
  return (bool)preg_match('/just a moment|cf-browser-verification|attention required|checking your browser|cf-challenge/i', (string)$html);
}

function asm_get($url, $timeout = 20) {
  global $UA;
  if (!function_exists("curl_init")) return [false, 500, "", "curl missing", ""];
  $ch = curl_init($url);
  curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => true,
    CURLOPT_MAXREDIRS => 5,
    CURLOPT_TIMEOUT => $timeout,
    CURLOPT_CONNECTTIMEOUT => 10,
    CURLOPT_USERAGENT => $UA,
    CURLOPT_COOKIEFILE => "",
    CURLOPT_REFERER => "https://asmhentai.com/",
    CURLOPT_HTTPHEADER => [
      "Accept: text/html,application/json;q=0.9,*/*;q=0.8",
      "Accept-Language: en-US,en,zh-CN;q=0.8",
    ],
    CURLOPT_SSL_VERIFYPEER => true,
  ]);
  $body = curl_exec($ch);
  $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
  $ctype = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
  $err = curl_error($ch);
  $final = (string)curl_getinfo($ch, CURLINFO_EFFECTIVE_URL);
  curl_close($ch);
  if ($body === false) return [false, $status ?: 0, "", $err ?: "fetch failed", $ctype, $final];
  if (is_challenge($body)) return [false, 503, $body, "AsmHentai 暂时被拦截（Cloudflare），请稍后再试", $ctype, $final];
  if ($status === 429) return [false, 429, $body, "AsmHentai 请求过于频繁，请稍后再试", $ctype, $final];
  if ($status < 200 || $status >= 300) {
    return [false, $status, $body, "AsmHentai HTTP " . $status, $ctype, $final];
  }
  return [true, $status, $body, "", $ctype, $final];
}

function parse_int_list($raw) {
  $ids = [];
  foreach (preg_split('/\s+/', trim((string)$raw)) as $p) {
    if (preg_match('/^\d+$/', $p)) $ids[] = (int)$p;
  }
  return $ids;
}

function parse_last_page($html, $current = 1) {
  $max = (int)$current;
  if (preg_match_all('/[?&]page=(\d+)/i', (string)$html, $ms)) {
    foreach ($ms[1] as $n) $max = max($max, (int)$n);
  }
  if (preg_match('/class="[^"]*page-item[^"]*active[^"]*"[\s\S]{0,200}?page=(\d+)/i', (string)$html, $m)) {
    $max = max($max, (int)$m[1]);
  }
  return max(1, $max);
}

function parse_preview_items($html) {
  $items = [];
  if (!preg_match_all('/<div class="preview_item"([^>]*)>([\s\S]*?)(?=<div class="preview_item"|$)/i', (string)$html, $ms, PREG_SET_ORDER)) {
    return $items;
  }
  $seen = [];
  foreach ($ms as $m) {
    $attrs = $m[1];
    $inner = $m[2];
    $id = 0;
    if (preg_match('#href="(?:https?:)?(?://(?:www\.)?asmhentai\.com)?/g/(\d+)/?"#i', $inner, $im)) {
      $id = (int)$im[1];
    }
    if ($id < 1 || isset($seen[$id])) continue;
    $seen[$id] = true;
    $title = "";
    if (preg_match('/class="caption"[^>]*>\s*([^<]+)/i', $inner, $tm)) $title = decode_ent($tm[1]);
    if ($title === "" && preg_match('/<img[^>]+alt="([^"]+)"/i', $inner, $tm)) $title = decode_ent($tm[1]);
    $thumb = "";
    if (preg_match('/(?:data-src|src)="((?:https?:)?\/\/images\.asmhentai\.com\/[^"]+)"/i', $inner, $sm)) {
      $thumb = $sm[1];
      if (strpos($thumb, "//") === 0) $thumb = "https:" . $thumb;
    }
    $items[] = [
      "id" => $id,
      "title" => $title,
      "thumb" => $thumb,
      "tag_ids" => parse_int_list(preg_match('/data-tags="([^"]*)"/i', $attrs, $dm) ? $dm[1] : ""),
      "language_ids" => parse_int_list(preg_match('/data-languages="([^"]*)"/i', $attrs, $lm) ? $lm[1] : ""),
      "has_chinese" => (bool)preg_match('#/language/chinese/#i', $inner),
    ];
  }
  return $items;
}

function parse_tax_query($raw) {
  global $TAX_TYPES;
  $q = trim((string)$raw);
  if ($q === "") return [null, null, ""];
  if (preg_match('/^(' . implode("|", $TAX_TYPES) . ')\s*:\s*([a-z0-9][a-z0-9_-]*)$/i', $q, $m)) {
    return [strtolower($m[1]), strtolower($m[2]), $q];
  }
  return [null, null, $q];
}

function normalize_img_path($path) {
  $path = trim((string)$path);
  $path = preg_replace('#^https?:#i', "", $path);
  $path = preg_replace('#^//images\.asmhentai\.com#i', "", $path);
  $path = ltrim($path, "/");
  return $path;
}

function allowed_img_host($host) {
  $h = strtolower((string)$host);
  return $h === "images.asmhentai.com";
}

function allowed_img_path($path) {
  return (bool)preg_match('#^\d{2,6}/\d+/(?:thumb|cover|\d+t?)\.(?:jpe?g|png|webp|gif)$#i', $path);
}

function allowed_img_url($url) {
  $p = parse_url($url);
  if (!$p || empty($p["scheme"]) || empty($p["host"])) return false;
  if (strtolower($p["scheme"]) !== "https") return false;
  if (!empty($p["user"]) || !empty($p["pass"])) return false;
  $port = isset($p["port"]) ? (string)$p["port"] : "";
  if ($port !== "" && $port !== "443") return false;
  if (!allowed_img_host($p["host"])) return false;
  return allowed_img_path(ltrim($p["path"] ?? "", "/"));
}

function image_url_from_parts($dir, $id, $file) {
  $dir = preg_replace('/\D+/', "", (string)$dir);
  $id = preg_replace('/\D+/', "", (string)$id);
  $file = strtolower((string)$file);
  if ($dir === "" || $id === "" || !preg_match('/^(?:thumb|cover|\d+t?)\.(?:jpe?g|png|webp|gif)$/', $file)) return "";
  return "https://images.asmhentai.com/{$dir}/{$id}/{$file}";
}

function public_list_item($g) {
  $id = (int)($g["id"] ?? 0);
  $thumb = (string)($g["thumb"] ?? "");
  $path = $thumb !== "" ? normalize_img_path($thumb) : "";
  if ($path !== "" && !allowed_img_path($path)) $path = "";
  return [
    "id" => $id,
    "title" => (string)($g["title"] ?? ""),
    "pages" => isset($g["pages"]) ? (int)$g["pages"] : null,
    "thumb" => ($path !== "") ? ("https://images.asmhentai.com/" . $path) : "",
    "thumbPath" => $path,
    "url" => $id ? "https://asmhentai.com/g/{$id}/" : "",
  ];
}


function item_is_chinese($g) {
  global $CHINESE_LANG_ID;
  if (!empty($g["has_chinese"])) return true;
  return in_array($CHINESE_LANG_ID, $g["language_ids"] ?? [], true);
}

function listing_is_dead($html, $status) {
  if ((int)$status === 404) return true;
  $html = (string)$html;
  if (preg_match('/<title>[^<]*404 Not Found/i', $html)) return true;
  if (preg_match('/No results found/i', $html)) return true;
  return false;
}

function parse_resume($raw) {
  $raw = trim((string)$raw);
  if ($raw === "" || !preg_match('/^(\d+):(\d+)$/', $raw, $m)) return [1, 0];
  return [max(1, (int)$m[1]), max(0, (int)$m[2])];
}

function handle_list() {
  global $ASM, $CHINESE_LANG_ID;
  $searchRaw = trim((string)($_GET["search"] ?? $_GET["q"] ?? ""));
  $chineseOnly = parse_bool_query("chinese", false);
  $wantRandom = parse_bool_query("random", false);
  $page = isset($_GET["page"]) && preg_match('/^\d+$/', (string)$_GET["page"]) ? max(1, (int)$_GET["page"]) : 1;
  [$tax, $slug, $display] = parse_tax_query($searchRaw);
  $jump = 0;

  $buildUrl = function ($p) use ($ASM, $searchRaw, $chineseOnly, $tax, $slug) {
    if ($tax && $slug) {
      return $ASM . "/" . rawurlencode($tax) . "/" . rawurlencode($slug) . "/?page=" . (int)$p;
    }
    if ($chineseOnly && $searchRaw === "") {
      return $ASM . "/language/chinese/?page=" . (int)$p;
    }
    if ($searchRaw !== "") {
      return $ASM . "/search/?q=" . rawurlencode($searchRaw) . "&page=" . (int)$p;
    }
    return $ASM . "/?page=" . (int)$p;
  };

  $fetchPage = function ($p) use ($buildUrl) {
    $url = $buildUrl($p);
    [$ok, $status, $html, $err] = array_pad(asm_get($url, 20), 6, "");
    return [$ok, $status, $html, $err, $url];
  };

  $packChinese = $chineseOnly && ($searchRaw !== "" || ($tax && $slug && !($tax === "language" && strtolower($slug) === "chinese")));
  $perPage = 20;
  $mode = "newest";
  if ($tax && $slug) $mode = $tax;
  elseif ($chineseOnly && $searchRaw === "") $mode = "language:chinese";
  elseif ($searchRaw !== "") $mode = "search";
  if ($packChinese) $mode = ($tax && $slug ? $tax : "search") . "+chinese";

  if ($packChinese) {
    handle_packed_chinese_list([
      "fetchPage" => $fetchPage,
      "page" => $page,
      "wantRandom" => $wantRandom && !isset($_GET["page"]),
      "perPage" => $perPage,
      "searchRaw" => $searchRaw,
      "display" => $display,
      "chineseOnly" => $chineseOnly,
      "mode" => $mode,
      "resumeRaw" => (string)($_GET["resume"] ?? ""),
    ]);
    return;
  }

  if ($wantRandom && !isset($_GET["page"])) {
    [$ok, $status, $probe, $err] = $fetchPage(1);
    if (!$ok) fail($status >= 400 ? $status : 502, $err);
    $numPages = parse_last_page($probe, 1);
    $page = $numPages > 1 ? random_int(1, $numPages) : 1;
    $jump = $page;
    if ($page === 1) {
      $html = $probe;
    } else {
      [$ok, $status, $html, $err] = $fetchPage($page);
      if (!$ok) fail($status >= 400 ? $status : 502, $err);
    }
  } else {
    [$ok, $status, $html, $err] = $fetchPage($page);
    if (!$ok) fail($status >= 400 ? $status : 502, $err);
  }

  $raw = listing_is_dead($html, $status) ? [] : parse_preview_items($html);
  $numPages = parse_last_page($html, $page);
  $visible = [];
  $blocked = 0;
  foreach ($raw as $g) {
    if (gallery_is_blocked($g)) { $blocked++; continue; }
    $item = public_list_item($g);
    if ($item["id"]) $visible[] = $item;
  }
  $hasMore = $page < $numPages;
  ok([
    "galleries" => $visible,
    "page" => $page,
    "numPages" => $numPages,
    "perPage" => $perPage,
    "hasMore" => $hasMore,
    "rawCount" => count($raw),
    "blockedCount" => $blocked,
    "search" => $searchRaw,
    "searchApplied" => $display,
    "chineseOnly" => $chineseOnly,
    "random" => $wantRandom,
    "jump" => $jump,
    "sort" => "newest",
    "mode" => $mode,
    "packed" => false,
    "filters" => ["excludeMinor" => true, "chineseOnly" => $chineseOnly],
  ]);
}

function handle_packed_chinese_list($opts) {
  $fetchPage = $opts["fetchPage"];
  $page = max(1, (int)$opts["page"]);
  $wantRandom = !empty($opts["wantRandom"]);
  $perPage = (int)$opts["perPage"];
  $resumeRaw = (string)$opts["resumeRaw"];
  $maxFetch = 12;

  $startUp = 1;
  $skipOnStart = 0;
  $usingResume = false;
  if ($resumeRaw !== "" && !$wantRandom) {
    [$startUp, $skipOnStart] = parse_resume($resumeRaw);
    $usingResume = true;
  }

  $emit = function ($visible, $page, $numPages, $hasMore, $rawTotal, $blocked, $jump, $resume, $fetched, $wantRandom) use ($opts, $perPage) {
    ok([
      "galleries" => $visible,
      "page" => $page,
      "numPages" => $numPages,
      "perPage" => $perPage,
      "hasMore" => $hasMore,
      "rawCount" => $rawTotal,
      "blockedCount" => $blocked,
      "search" => $opts["searchRaw"],
      "searchApplied" => $opts["display"],
      "chineseOnly" => true,
      "random" => $wantRandom,
      "jump" => $jump,
      "sort" => "newest",
      "mode" => $opts["mode"],
      "packed" => true,
      "resume" => $resume,
      "upstreamFetched" => $fetched,
      "filters" => ["excludeMinor" => true, "chineseOnly" => true],
    ]);
  };

  $cache = [];
  $get = function ($p) use ($fetchPage, &$cache) {
    if (!isset($cache[$p])) $cache[$p] = $fetchPage($p);
    return $cache[$p];
  };

  $jump = 0;
  if ($wantRandom) {
    [$ok, $status, $probe, $err] = $get(1);
    if (listing_is_dead($probe, $status)) {
      $emit([], 1, 1, false, 0, 0, 0, "", 1, true);
      return;
    }
    if (!$ok) fail($status >= 400 ? $status : 502, $err);
    $probeLast = parse_last_page($probe, 1);
    if ($probeLast > $maxFetch) {
      $startUp = random_int(1, $probeLast);
      $jump = $startUp;
      $skipOnStart = 0;
      $usingResume = false;
    } else {
      $startUp = 1;
      $skipOnStart = 0;
    }
  }

  $need = $usingResume ? ($perPage + 1) : ((($page - 1) * $perPage) + $perPage + 1);
  $collected = [];
  $pageAdded = [];
  $blocked = 0;
  $rawTotal = 0;
  $fetched = 0;
  $upPage = $startUp;
  $upLast = $startUp;
  $exhausted = false;
  $skippedOnStart = 0;

  while ($fetched < $maxFetch) {
    [$ok, $status, $html, $err] = $get($upPage);
    $fetched++;
    if (listing_is_dead($html, $status)) {
      $exhausted = true;
      break;
    }
    if (!$ok) {
      if ($collected) break;
      fail($status >= 400 ? $status : 502, $err);
    }
    $upLast = max($upLast, parse_last_page($html, $upPage));
    $raw = parse_preview_items($html);
    $rawTotal += count($raw);
    $added = 0;
    foreach ($raw as $g) {
      if (!item_is_chinese($g)) continue;
      if (gallery_is_blocked($g)) { $blocked++; continue; }
      $item = public_list_item($g);
      if (!$item["id"]) continue;
      if ($upPage === $startUp && $skippedOnStart < $skipOnStart) {
        $skippedOnStart++;
        continue;
      }
      $collected[] = $item;
      $added++;
    }
    $pageAdded[$upPage] = $added;
    if ($upPage >= $upLast) {
      $exhausted = true;
      break;
    }
    if (count($collected) >= $need) break;
    $upPage++;
  }

  $wantSkip = $usingResume ? 0 : (($page - 1) * $perPage);
  $visible = array_slice($collected, $wantSkip, $perPage);
  $hasMore = (count($collected) > ($wantSkip + $perPage)) || (!$exhausted);

  $resume = "";
  if ($hasMore) {
    $target = $wantSkip + count($visible);
    $tmp = 0;
    $resumeUp = $startUp;
    $resumeSkip = $skipOnStart;
    foreach ($pageAdded as $p => $n) {
      if ($tmp + $n <= $target) {
        $tmp += $n;
        $resumeUp = (int)$p + 1;
        $resumeSkip = 0;
        continue;
      }
      $resumeUp = (int)$p;
      $resumeSkip = (($p === $startUp) ? $skipOnStart : 0) + ($target - $tmp);
      break;
    }
    $resume = $resumeUp . ":" . $resumeSkip;
  }

  if ($exhausted && $startUp === 1 && $skipOnStart === 0 && !$usingResume) {
    $total = count($collected);
    $numPages = max(1, (int)ceil(max($total, 1) / $perPage));
    if ($wantRandom && $numPages > 1) {
      $page = random_int(1, $numPages);
      $jump = $page;
      $visible = array_slice($collected, ($page - 1) * $perPage, $perPage);
      $hasMore = (($page * $perPage) < $total);
      $resume = "";
    } else {
      $hasMore = (($page * $perPage) < $total);
      if (!$hasMore) $resume = "";
    }
  } else {
    $numPages = max($page, $page + ($hasMore ? 1 : 0));
    if ($wantRandom && $jump === 0) $jump = $page;
  }

  $emit($visible, $page, $numPages, $hasMore, $rawTotal, $blocked, $jump, $resume, $fetched, $wantRandom);
}

function parse_detail_scope($html) {
  $html = (string)$html;
  if (preg_match('/<div class="book_page"[^>]*>([\s\S]*?)(?:<div id="after_thumbs"|<div class="related"|$)/i', $html, $m)) {
    return $m[1];
  }
  if (preg_match('/<div class="info"[^>]*>([\s\S]*?)<div class="pages last"/i', $html, $m)) {
    return $m[1];
  }
  return $html;
}

function parse_detail_tags($html) {
  global $TAX_TYPES;
  $tags = [];
  $seen = [];
  $html = parse_detail_scope($html);
  $types = implode("|", $TAX_TYPES);
  if (!preg_match_all('#<a[^>]*href="(?:https?:)?(?://(?:www\.)?asmhentai\.com)?/(' . $types . ')/([a-z0-9][a-z0-9_-]*)/"[^>]*>([\s\S]*?)</a>#i', (string)$html, $ms, PREG_SET_ORDER)) {
    return $tags;
  }
  foreach ($ms as $m) {
    $type = strtolower($m[1]);
    $slug = strtolower($m[2]);
    $name = decode_ent(trim(preg_replace('/<[^>]+>/', "", $m[3])));
    $name = trim(preg_replace('/\s*\([\d,]+\)\s*$/', "", $name));
    if ($name === "") $name = str_replace("-", " ", $slug);
    $key = $type . ":" . $slug;
    if (isset($seen[$key])) continue;
    $seen[$key] = true;
    $tags[] = [
      "type" => $type,
      "name" => $name,
      "slug" => $slug,
      "query" => $type . ":" . $slug,
    ];
  }
  return $tags;
}

function parse_image_dir($html, $id) {
  if (preg_match('/id="image_dir"[^>]*value="([^"]+)"/i', $html, $m)) {
    return preg_replace('/\D+/', "", $m[1]);
  }
  if (preg_match('#(?:https?:)?//images\.asmhentai\.com/(\d+)/' . preg_quote((string)$id, '#') . '/#i', $html, $m)) {
    return $m[1];
  }
  return "";
}

function parse_page_count($html) {
  if (preg_match('/id="pages"[^>]*value="(\d+)"/i', $html, $m)) return (int)$m[1];
  if (preg_match('/Pages:\s*(\d+)/i', $html, $m)) return (int)$m[1];
  return 0;
}

function parse_detail_title($html) {
  if (preg_match('/<div class="info"[\s\S]*?<h1[^>]*>([\s\S]*?)<\/h1>/i', $html, $m)) {
    return decode_ent(trim(preg_replace('/<[^>]+>/', "", $m[1])));
  }
  if (preg_match('/property="og:title"\s+content="([^"]+)"/i', $html, $m)) {
    return decode_ent($m[1]);
  }
  return "";
}

function handle_detail() {
  global $ASM;
  $id = trim((string)($_GET["id"] ?? $_GET["gid"] ?? ""));
  if (!preg_match('/^\d+$/', $id)) fail(400, "id required");
  [$ok, $status, $html, $err] = array_pad(asm_get($ASM . "/g/{$id}/", 25), 6, "");
  if (!$ok) fail($status >= 400 ? $status : 502, $err);
  $title = parse_detail_title($html);
  $tags = parse_detail_tags($html);
  $pages = parse_page_count($html);
  $dir = parse_image_dir($html, $id);
  $g = ["id" => (int)$id, "title" => $title, "tags" => $tags, "tag_ids" => []];
  if (gallery_is_blocked($g)) {
    fail(404, "该作品不可用", ["blocked" => true, "filters" => ["excludeMinor" => true]]);
  }
  if ($dir === "" || $pages < 1) {
    [$ok2, $st2, $rhtml] = array_pad(asm_get($ASM . "/gallery/{$id}/1/", 20), 6, "");
    if ($ok2) {
      if ($pages < 1) $pages = parse_page_count($rhtml);
      if ($dir === "") $dir = parse_image_dir($rhtml, $id);
    }
  }
  if ($pages < 1) $pages = 1;
  $images = [];
  if ($dir !== "") {
    for ($n = 1; $n <= $pages; $n++) {
      $path = "{$dir}/{$id}/{$n}.jpg";
      if (!allowed_img_path($path)) continue;
      $images[] = ["index" => $n, "path" => $path];
    }
  }
  $thumbPath = $dir !== "" ? "{$dir}/{$id}/thumb.jpg" : "";
  ok([
    "id" => (int)$id,
    "title" => $title,
    "url" => $ASM . "/g/{$id}/",
    "pages" => $pages,
    "thumb" => $thumbPath !== "" && allowed_img_path($thumbPath) ? ("https://images.asmhentai.com/" . $thumbPath) : "",
    "thumbPath" => allowed_img_path($thumbPath) ? $thumbPath : "",
    "imageDir" => $dir,
    "tags" => $tags,
    "images" => $images,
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
    if (strpos($u, "//") === 0) $u = "https:" . $u;
    return $u;
  }
  $path = normalize_img_path($_GET["path"] ?? "");
  if ($path === "" || !allowed_img_path($path)) return "";
  return "https://images.asmhentai.com/" . $path;
}

function fetch_image_url($url) {
  global $UA;
  $hops = 0;
  $body = null;
  $ctype = "application/octet-stream";
  $status = 0;
  $err = "";
  $current = $url;
  while ($hops < 4) {
    $locHeader = "";
    $ch = curl_init($current);
    curl_setopt_array($ch, [
      CURLOPT_RETURNTRANSFER => true,
      CURLOPT_FOLLOWLOCATION => false,
      CURLOPT_TIMEOUT => 30,
      CURLOPT_CONNECTTIMEOUT => 10,
      CURLOPT_USERAGENT => $UA,
      CURLOPT_REFERER => "https://asmhentai.com/",
      CURLOPT_HTTPHEADER => [
        "Accept: image/avif,image/webp,image/*,*/*;q=0.8",
        "Referer: https://asmhentai.com/",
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
  return [$body, $status, $ctype, $err, $current];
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
  [$body, $status, $ctype, $err, $final] = fetch_image_url($url);
  $alts = ["jpg", "jpeg", "png", "webp", "gif"];
  if (($body === false || $status === 404) && $action === "imgfile" && preg_match('/\.(jpe?g|png|webp|gif)$/i', $url, $em)) {
    $curExt = strtolower($em[1]);
    foreach ($alts as $ext) {
      if ($ext === $curExt || ($curExt === "jpeg" && $ext === "jpg") || ($curExt === "jpg" && $ext === "jpeg")) continue;
      $try = preg_replace('/\.(jpe?g|png|webp|gif)$/i', "." . $ext, $url);
      if (!allowed_img_url($try)) continue;
      [$body2, $st2, $ct2, $err2] = fetch_image_url($try);
      if ($body2 !== false && $st2 >= 200 && $st2 < 300) {
        $body = $body2; $status = $st2; $ctype = $ct2; $err = $err2;
        break;
      }
    }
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
