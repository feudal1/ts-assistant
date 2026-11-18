<?php
/**
 * Direct-connect E-Hentai API for feudal.ifree.page/ehentai/.
 * Doujinshi-only. Does not touch /eh/ (mesh PWA) or /cosplay/.
 * e-hentai.org often replies HTTP 451 but still returns the gallery HTML.
 */
@ini_set("display_errors", "0");
@set_time_limit(55);

$UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
$EH = "https://e-hentai.org";
$F_CATS = "1021";
$AI_SEARCH_EXCLUDES = [
  '-other:"ai generated"$',
];
$GAY_SEARCH_EXCLUDES = [
  "-male:yaoi$",
  "-male:bara$",
];
$MAX_GALLERY_THUMB_PAGES = 40;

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
} elseif ($action === "meta") {
  handle_meta();
} elseif ($action === "image") {
  handle_image_json();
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
  $pats = [
    '/\bloli(?:ta|con|cons)?\b/i',
    '/\bshota(?:con|cons)?\b/i',
    '/\bunder[\s-]?age\b/i',
    '/\bpre[\s-]?teens?\b/i',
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


function parse_bool_query($name, $default = true) {
  if (!array_key_exists($name, $_GET)) return $default;
  $raw = $_GET[$name];
  if ($raw === null || trim((string)$raw) === "") return $default;
  $v = strtolower(trim((string)$raw));
  if ($v === "0" || $v === "false" || $v === "off" || $v === "no") return false;
  if ($v === "1" || $v === "true" || $v === "on" || $v === "yes") return true;
  return $default;
}

function request_param_all($name) {
  $out = [];
  $qs = isset($_SERVER["QUERY_STRING"]) ? (string)$_SERVER["QUERY_STRING"] : "";
  if ($qs === "") return $out;
  foreach (explode("&", $qs) as $pair) {
    if ($pair === "") continue;
    $eq = strpos($pair, "=");
    $k = rawurldecode(str_replace("+", " ", $eq === false ? $pair : substr($pair, 0, $eq)));
    $v = rawurldecode(str_replace("+", " ", $eq === false ? "" : substr($pair, $eq + 1)));
    if ($k === $name || $k === $name . "[]") $out[] = $v;
  }
  return $out;
}

function sanitize_exclude_term($raw) {
  $s = preg_replace('/[\x00-\x1F\x7F]/u', "", (string)$raw);
  $s = trim(preg_replace('/\s+/u', " ", (string)$s));
  if ($s === "") return "";
  if (preg_match_all('/./us', $s) > 80) {
    if (preg_match('/^.{0,80}/us', $s, $m)) $s = trim($m[0]);
  }
  if ($s === "" || preg_match('/^[-:."\']+$/', $s)) return "";
  return $s;
}

function parse_custom_excludes() {
  $raw = array_merge(request_param_all("exclude"), request_param_all("excludes"));
  $tokens = [];
  foreach ($raw as $item) {
    $s = trim((string)$item);
    if ($s === "") continue;
    if (strpos($s, ",") !== false && !preg_match('/^["\'].*["\']$/', $s) && strpos($s, "-") !== 0) {
      foreach (explode(",", $s) as $part) {
        $t = sanitize_exclude_term($part);
        if ($t !== "") $tokens[] = $t;
      }
    } else {
      $t = sanitize_exclude_term($s);
      if ($t !== "") $tokens[] = $t;
    }
  }
  $out = [];
  $seen = [];
  foreach ($tokens as $t) {
    if (count($out) >= 30) break;
    $key = strtolower($t);
    if (isset($seen[$key])) continue;
    $seen[$key] = true;
    $out[] = $t;
  }
  return $out;
}

function to_eh_negative_term($raw) {
  $s = sanitize_exclude_term($raw);
  if ($s === "") return "";
  if (strpos($s, "-") === 0) return $s;
  if (preg_match('/^([a-z0-9][a-z0-9_-]*):(.+)$/i', $s, $m)) {
    $ns = strtolower($m[1]);
    $name = trim($m[2]);
    $name = preg_replace('/^["\']+|["\']+$/', "", $name);
    $name = preg_replace('/\$$/', "", $name);
    $name = trim($name);
    if ($name === "") return "";
    if (preg_match('/[\s$"]/', $name)) return '-' . $ns . ':"' . str_replace('"', "", $name) . '"$';
    return '-' . $ns . ':' . $name . '$';
  }
  $kw = trim(preg_replace('/^["\']+|["\']+$/', "", $s));
  if ($kw === "") return "";
  if (preg_match('/[\s"]/', $kw)) return '-"' . str_replace('"', "", $kw) . '"';
  return '-' . $kw;
}

function gallery_hits_exclude_term($g, $term) {
  $s = sanitize_exclude_term($term);
  if ($s === "") return false;
  if (strpos($s, "-") === 0) $s = trim(substr($s, 1));
  if ($s === "") return false;
  $s = trim(preg_replace('/\$$/', "", $s));
  $title = strtolower((string)($g["title"] ?? ""));
  $tags = [];
  foreach (($g["tags"] ?? []) as $t) $tags[] = strtolower((string)$t);
  if (preg_match('/^([a-z0-9][a-z0-9_-]*):(.+)$/i', $s, $m)) {
    $ns = strtolower($m[1]);
    $name = trim($m[2]);
    $name = preg_replace('/^["\']+|["\']+$/', "", $name);
    $name = strtolower(trim(preg_replace('/\$$/', "", $name)));
    if ($name === "") return strpos($title, strtolower($s)) !== false;
    $exact = $ns . ":" . $name;
    foreach ($tags as $t) {
      if ($t === $exact || $t === $name || (strpos($t, $ns . ":") === 0 && strpos($t, $name) !== false)) return true;
    }
    return strpos($title, $name) !== false;
  }
  $keyword = strtolower(trim(preg_replace('/^["\']+|["\']+$/', "", $s)));
  if ($keyword === "") return false;
  if (strpos($title, $keyword) !== false) return true;
  foreach ($tags as $t) {
    $leaf = strpos($t, ":") !== false ? substr($t, strrpos($t, ":") + 1) : $t;
    if ($t === $keyword || strpos($t, $keyword) !== false || strpos($leaf, $keyword) !== false) return true;
  }
  return false;
}

function is_challenge($html) {
  return (bool)preg_match('/just a moment|cf-browser-verification|attention required|checking your browser/i', (string)$html);
}

function http_status_ok($status) {
  return ($status >= 200 && $status < 400) || $status === 451;
}

function http_get($url, $timeout = 20) {
  global $UA;
  if (function_exists("curl_init")) {
    $ch = curl_init($url);
    curl_setopt_array($ch, [
      CURLOPT_RETURNTRANSFER => true,
      CURLOPT_FOLLOWLOCATION => true,
      CURLOPT_MAXREDIRS => 5,
      CURLOPT_TIMEOUT => $timeout,
      CURLOPT_CONNECTTIMEOUT => 10,
      CURLOPT_USERAGENT => $UA,
      CURLOPT_COOKIE => "nw=1",
      CURLOPT_HTTPHEADER => [
        "Accept: text/html,application/json;q=0.9,*/*;q=0.8",
        "Accept-Language: en-US,en;q=0.9",
      ],
      CURLOPT_SSL_VERIFYPEER => true,
    ]);
    $body = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    $final = curl_getinfo($ch, CURLINFO_EFFECTIVE_URL);
    curl_close($ch);
    if ($body === false) return [false, 0, "", $err, $url];
    return [true, $status, $body, "", $final ?: $url];
  }
  $ctx = stream_context_create([
    "http" => [
      "method" => "GET",
      "header" => "User-Agent: $UA\r\nAccept: text/html,application/json;q=0.9,*/*;q=0.8\r\nCookie: nw=1\r\n",
      "timeout" => $timeout,
      "follow_location" => 1,
      "ignore_errors" => true,
    ],
  ]);
  $body = @file_get_contents($url, false, $ctx);
  $status = 0;
  if (isset($http_response_header[0]) && preg_match('/\s(\d{3})\s/', $http_response_header[0], $m)) $status = (int)$m[1];
  if ($body === false) return [false, $status, "", "fetch failed", $url];
  return [true, $status, $body, "", $url];
}

function is_content_warning($html) {
  return (bool)preg_match('/Content Warning|Offensive For Everyone/i', (string)$html)
    && (bool)preg_match('/[?&]nw=(?:session|always)/i', (string)$html);
}

function eh_fetch($url, $timeout = 20) {
  [$ok, $status, $body, $err] = http_get($url, $timeout);
  if (!$ok) return [false, $status, "", $err ?: "fetch failed", true];
  // Flagged galleries first serve a warning interstitial; Cookie nw=1 should skip it.
  // If it still appears, retry with ?nw=always (302 + Set-Cookie) then the same cookie.
  if (is_content_warning($body)) {
    $retry = $url;
    $retry .= (strpos($url, "?") !== false ? "&" : "?") . "nw=always";
    [$ok, $status, $body, $err] = http_get($retry, $timeout);
    if (!$ok) return [false, $status, "", $err ?: "fetch failed", true];
    if (is_content_warning($body)) {
      return [false, 403, $body, "gallery is behind a content warning and could not be opened", true];
    }
  }
  if (is_challenge($body)) return [false, 503, $body, "e-hentai returned a challenge page (datacenter IP may be blocked)", true];
  if (!http_status_ok($status)) {
    return [false, $status, $body, "upstream HTTP $status", $status >= 400];
  }
  return [true, $status, $body, "", false];
}

function decode_ent($s) {
  return html_entity_decode(strip_tags((string)$s), ENT_QUOTES | ENT_HTML5, "UTF-8");
}

function parse_rating($style) {
  if (!preg_match('/(-?\d+)px\s+(-?\d+)px/', (string)$style, $m)) return 0.0;
  $x = abs((int)$m[1]);
  $y = abs((int)$m[2]);
  $rating = (80 - $x) / 16.0;
  if ($y >= 20) $rating -= 0.5;
  if (!is_finite($rating)) return 0.0;
  return max(0, min(5, round($rating * 2) / 2));
}

function merge_search($user, $opts = []) {
  global $AI_SEARCH_EXCLUDES, $GAY_SEARCH_EXCLUDES;
  $base = trim((string)$user);
  $lower = strtolower($base);
  $parts = [];
  if ($base !== "") $parts[] = $base;
  $excludeAi = !array_key_exists("excludeAi", $opts) || $opts["excludeAi"] !== false;
  $excludeGay = !array_key_exists("excludeGay", $opts) || $opts["excludeGay"] !== false;
  $chineseOnly = !empty($opts["chineseOnly"]);
  $extras = [];
  if ($chineseOnly && strpos($lower, "language:chinese") === false) {
    $extras[] = "language:chinese$";
  }
  if ($excludeAi) $extras = array_merge($extras, $AI_SEARCH_EXCLUDES);
  if ($excludeGay) $extras = array_merge($extras, $GAY_SEARCH_EXCLUDES);
  foreach (($opts["customExcludes"] ?? []) as $term) {
    $neg = to_eh_negative_term($term);
    if ($neg !== "") $extras[] = $neg;
  }
  foreach ($extras as $ex) {
    $exLower = strtolower($ex);
    if (strpos($lower, $exLower) !== false) continue;
    $dup = false;
    foreach ($parts as $p) {
      if (strtolower($p) === $exLower) { $dup = true; break; }
    }
    if (!$dup) $parts[] = $ex;
  }
  return implode(" ", $parts);
}

function parse_galleries($html) {
  $items = [];
  if (!preg_match_all('/<tr[^>]*>\s*<td class="gl1c[\s\S]*?<\/tr>/i', (string)$html, $rows)) {
    return $items;
  }
  foreach ($rows[0] as $row) {
    $cat = "";
    if (preg_match('/class="cn ct[\da-z]+"[^>]*>([^<]+)</i', $row, $m)) $cat = decode_ent($m[1]);
    if (!preg_match('#<a href="(?:https?://(?:e-|ex)hentai\.org)?(/g/(\d+)/([a-f0-9]+)/)"#i', $row, $link)
      && !preg_match('#<a href="(https?://(?:e-|ex)hentai\.org/g/(\d+)/([a-f0-9]+)/)"#i', $row, $link)) {
      continue;
    }
    $gid = $link[2];
    $token = $link[3];
    $title = "";
    if (preg_match('/class="glink">([\s\S]*?)<\/div>/i', $row, $m)) $title = decode_ent($m[1]);
    $thumb = "";
    if (preg_match('/<(?:img)[^>]+(?:data-src|src)="(https?:\/\/ehgt\.org\/[^"]+)"/i', $row, $m)) {
      $thumb = $m[1];
    } elseif (preg_match('/<(?:img)[^>]+(?:data-src|src)="(https?:\/\/(?:ehgt\.org|s\.exhentai\.org)\/[^"]+)"/i', $row, $m)) {
      $thumb = $m[1];
    }
    if ($thumb && (strpos($thumb, "data:") === 0 || strpos($thumb, "opensearch") !== false)) $thumb = "";
    $rating = 0.0;
    if (preg_match('/class="ir"[^>]*style="([^"]*)"/i', $row, $m)) $rating = parse_rating($m[1]);
    $pages = null;
    if (preg_match('/(\d+)\s*pages?/i', $row, $m)) $pages = (int)$m[1];
    $posted = "";
    if (preg_match('/id="posted_\d+"[^>]*>([^<]+)</i', $row, $m)) $posted = decode_ent($m[1]);
    $tags = [];
    if (preg_match_all('/class="gt"[^>]*title="([^"]+)"/i', $row, $tm)) {
      foreach ($tm[1] as $t) $tags[] = decode_ent($t);
    }
    $items[] = [
      "gid" => (int)$gid,
      "token" => $token,
      "id" => $gid,
      "source" => "eh",
      "title" => trim($title),
      "category" => trim($cat),
      "rating" => $rating,
      "pages" => $pages,
      "posted" => $posted,
      "tags" => $tags,
      "path" => "/g/{$gid}/{$token}/",
      "url" => "https://e-hentai.org/g/{$gid}/{$token}/",
      "thumb" => $thumb,
    ];
  }
  return $items;
}

function gallery_passes($g, $opts = []) {
  $cat = trim((string)($g["category"] ?? ""));
  if ($cat !== "" && !preg_match('/doujinshi/i', $cat)) return false;
  $excludeAi = !array_key_exists("excludeAi", $opts) || $opts["excludeAi"] !== false;
  $excludeGay = !array_key_exists("excludeGay", $opts) || $opts["excludeGay"] !== false;
  if ($excludeGay && preg_match('/^gay$/i', $cat)) return false;
  $title = (string)($g["title"] ?? "");
  if ($excludeAi && preg_match('/ai[\s_-]*generated/i', $title)) return false;
  $tags = $g["tags"] ?? [];
  $tagText = [];
  foreach ($tags as $t) {
    $low = strtolower((string)$t);
    $tagText[] = $low;
    if ($excludeAi && ($low === "other:ai generated" || strpos($low, "ai generated") !== false)) return false;
    if ($excludeGay) {
      if ($low === "male:yaoi" || $low === "male:bara") return false;
      if (strpos($low, "male:") === 0 && (strpos($low, "yaoi") !== false || strpos($low, "bara") !== false)) return false;
      if (preg_match('/(^|:)gay$/', $low) || strpos($low, ":gay") !== false || preg_match('/\bgay\b/', $low)) return false;
    }
  }
  if (looks_like_minor($title, implode(" ", $tagText))) return false;
  foreach (($opts["customExcludes"] ?? []) as $term) {
    if (gallery_hits_exclude_term($g, $term)) return false;
  }
  if (!empty($opts["chineseOnly"]) && !gallery_is_chinese($g)) return false;
  return true;
}

/** Same leftover heuristic as ehContentFilters.tsx hasChineseLanguage. */
function gallery_is_chinese($g) {
  $langTags = [];
  foreach (($g["tags"] ?? []) as $t) {
    $low = strtolower(trim((string)$t));
    if (strpos($low, "language:") === 0) $langTags[] = $low;
  }
  if ($langTags) return in_array("language:chinese", $langTags, true);
  $title = (string)($g["title"] ?? "");
  if (preg_match('/[\[【(（]\s*(?:chinese(?:\s*translated)?|中文|漢化|汉化|中国翻訳|中国翻译)\s*[\]】)）]/iu', $title)) {
    return true;
  }
  // No language:* tags: keep (official f_search already applied language:chinese$).
  return true;
}

function extract_next_gid($html, $items) {
  if (preg_match('/id="(?:u|d)?next"[^>]*href="([^"]+)"/i', $html, $m)) {
    $href = html_entity_decode($m[1], ENT_QUOTES, "UTF-8");
    if (preg_match('/[?&]next=(\d+)/', $href, $n)) return $n[1];
  }
  if ($items) {
    $last = $items[count($items) - 1];
    if (!empty($last["gid"])) return (string)$last["gid"];
  }
  return "";
}

function handle_list() {
  global $EH, $F_CATS;
  $searchRaw = trim((string)($_GET["search"] ?? $_GET["f_search"] ?? ""));
  $minRaw = $_GET["minRating"] ?? $_GET["f_srdd"] ?? "";
  $minRating = is_numeric($minRaw) ? (int)$minRaw : null;
  $next = preg_match('/^\d+$/', (string)($_GET["next"] ?? "")) ? (string)$_GET["next"] : "";
  $excludeAi = parse_bool_query("excludeAi", true);
  $excludeGay = parse_bool_query("excludeGay", true);
  $chineseOnly = parse_bool_query("chinese", false);
  $customExcludes = parse_custom_excludes();
  $filterOpts = [
    "excludeAi" => $excludeAi,
    "excludeGay" => $excludeGay,
    "customExcludes" => $customExcludes,
    "chineseOnly" => $chineseOnly,
  ];
  $search = merge_search($searchRaw, $filterOpts);

  $url = $EH . "/?f_cats=" . rawurlencode($F_CATS);
  if ($minRating !== null && $minRating >= 2 && $minRating <= 5) {
    $url .= "&f_srdd=" . $minRating;
  }
  if ($search !== "") $url .= "&f_search=" . rawurlencode($search);
  if ($next !== "") $url .= "&next=" . rawurlencode($next);

  [$ok, $status, $html, $err] = eh_fetch($url, 25);
  if (!$ok) fail($status >= 400 ? $status : 502, $err, ["blocked" => $status === 503, "upstream" => $status]);

  $galleries = array_values(array_filter(parse_galleries($html), function ($g) use ($filterOpts) {
    return gallery_passes($g, $filterOpts);
  }));
  if ($minRating !== null && $minRating >= 1) {
    $galleries = array_values(array_filter($galleries, function ($g) use ($minRating) {
      return ($g["rating"] ?? 0) + 1e-6 >= $minRating;
    }));
  }
  $nextGid = extract_next_gid($html, $galleries);
  $hasMore = $nextGid !== "" && (count(parse_galleries($html)) > 0);
  // If the next cursor equals the last item and the next link is missing, still allow a retry once via last gid.
  if (preg_match('/id="(?:u|d)?next"[^>]*href=/i', $html)) $hasMore = $nextGid !== "";
  elseif ($nextGid === "") $hasMore = false;
  else $hasMore = count(parse_galleries($html)) >= 10;

  $resultCount = null;
  if (preg_match('/Found(?:\s+about)?\s+([\d,]+)\s+results/i', $html, $m)) {
    $resultCount = (int)str_replace(",", "", $m[1]);
  }

  ok([
    "galleries" => $galleries,
    "next" => $hasMore ? $nextGid : "",
    "hasMore" => $hasMore,
    "minRating" => $minRating,
    "search" => $searchRaw,
    "searchApplied" => $search,
    "f_cats" => $F_CATS,
    "filters" => [
      "category" => "Doujinshi",
      "excludeAi" => $excludeAi,
      "excludeGay" => $excludeGay,
      "custom" => $customExcludes,
      "excludeMinor" => true,
      "chineseOnly" => $chineseOnly,
    ],
    "resultCount" => $resultCount,
  ]);
}


function parse_gallery_tags($html) {
  $found = [];
  $seen = [];
  $block = "";
  if (preg_match('/id="taglist"[\s\S]*?<\/table>/i', (string)$html, $m)) $block = $m[0];
  if ($block === "") return $found;
  $add = function ($raw) use (&$found, &$seen) {
    $t = decode_ent($raw);
    $t = str_replace("+", " ", $t);
    $t = preg_replace("/\\s+/", " ", trim($t));
    if (!preg_match("/^[a-z][a-z0-9]*:.+/i", $t)) return;
    $key = strtolower($t);
    if (isset($seen[$key])) return;
    $seen[$key] = true;
    $found[] = $t;
  };
  if (preg_match_all('/\\bid="(?:ta_|td_)([^"]+)"/i', $block, $ms)) {
    foreach ($ms[1] as $raw) $add($raw);
  }
  if (!$found) {
    if (preg_match_all('/\\btitle="([^"]+)"/i', $block, $ms)) {
      foreach ($ms[1] as $raw) $add($raw);
    }
    if (preg_match_all('#/tag/([^"?#\\s]+)#i', $block, $ms)) {
      foreach ($ms[1] as $raw) $add(rawurldecode(str_replace("+", " ", $raw)));
    }
  }
  return $found;
}

function parse_gallery_html($html, $gid) {
  $title = "";
  if (preg_match('/<h1 id="gn">([\s\S]*?)<\/h1>/i', $html, $m)) {
    $title = trim(decode_ent($m[1]));
  }
  $fileCount = null;
  if (preg_match('/Showing\s+[\d,]+\s*-\s*[\d,]+\s+of\s+([\d,]+)\s+images/i', $html, $m)) {
    $fileCount = (int)str_replace(",", "", $m[1]);
  } elseif (preg_match('/Length:<\/td>\s*<td class="gdt2">\s*([\d,]+)\s*pages/i', $html, $m)) {
    $fileCount = (int)str_replace(",", "", $m[1]);
  }
  $pages = [];
  $seen = [];
  if (preg_match_all('#<a href="(?:https?://(?:www\.)?(?:e-|ex)hentai\.org)?(/s/([a-z0-9]+)/(\d+)-(\d+))"[^>]*>([\s\S]*?)</a>#i', $html, $ms, PREG_SET_ORDER)) {
    foreach ($ms as $m) {
      if ($m[3] !== (string)$gid) continue;
      $index = (int)$m[4];
      if ($index < 1 || isset($seen[$index])) continue;
      $seen[$index] = true;
      $inner = $m[5];
      $thumb = "";
      if (preg_match('/url\(\s*(?:&quot;|[\'"])?(https?:\/\/[^)\'"]+)/i', $inner, $tm)) $thumb = html_entity_decode($tm[1], ENT_QUOTES, "UTF-8");
      elseif (preg_match('/<(?:img)[^>]+(?:data-src|src)="([^"]+)"/i', $inner, $tm)) $thumb = html_entity_decode($tm[1], ENT_QUOTES, "UTF-8");
      $pages[] = [
        "index" => $index,
        "viewPath" => "/s/{$m[2]}/{$gid}-{$index}",
        "thumb" => $thumb,
      ];
    }
  }
  usort($pages, function ($a, $b) { return $a["index"] <=> $b["index"]; });
  $thumbPageLast = 0;
  if (preg_match('/<table[^>]*class="ptt"[\s\S]*?<\/table>/i', $html, $ptt)) {
    if (preg_match_all('/[?&]p=(\d+)/', $ptt[0], $pm) && $pm[1]) {
      $thumbPageLast = max(array_map("intval", $pm[1]));
    } elseif (preg_match_all('/>\s*(\d+)\s*</', $ptt[0], $lm) && $lm[1]) {
      $thumbPageLast = max(0, max(array_map("intval", $lm[1])) - 1);
    }
  }
  return ["title" => $title, "fileCount" => $fileCount, "pages" => $pages, "thumbPageLast" => $thumbPageLast, "tags" => parse_gallery_tags($html)];
}


function handle_meta() {
  global $EH;
  $gid = trim((string)($_GET["gid"] ?? $_GET["id"] ?? ""));
  $token = trim((string)($_GET["token"] ?? ""));
  if (!preg_match('/^\d+$/', $gid) || !preg_match('/^[a-f0-9]+$/i', $token)) {
    fail(400, "gid and token required");
  }
  $firstUrl = "{$EH}/g/{$gid}/{$token}/";
  [$ok, $status, $html, $err] = eh_fetch($firstUrl, 25);
  if (!$ok) fail($status >= 400 ? $status : 502, $err, ["blocked" => $status === 503]);
  $head = parse_gallery_html($html, $gid);
  ok([
    "gid" => (int)$gid,
    "token" => $token,
    "title" => $head["title"],
    "fileCount" => $head["fileCount"],
    "tags" => $head["tags"],
  ]);
}

function handle_detail() {
  global $EH, $MAX_GALLERY_THUMB_PAGES;
  $gid = trim((string)($_GET["gid"] ?? $_GET["id"] ?? ""));
  $token = trim((string)($_GET["token"] ?? ""));
  if (!preg_match('/^\d+$/', $gid) || !preg_match('/^[a-f0-9]+$/i', $token)) {
    fail(400, "gid and token required");
  }
  $firstUrl = "{$EH}/g/{$gid}/{$token}/";
  [$ok, $status, $html, $err] = eh_fetch($firstUrl, 25);
  if (!$ok) fail($status >= 400 ? $status : 502, $err, ["blocked" => $status === 503]);
  $head = parse_gallery_html($html, $gid);
  $per = count($head["pages"]) ?: 20;
  $fileCount = $head["fileCount"] ?: count($head["pages"]);
  $fromCount = $per > 0 ? max(1, (int)ceil(($fileCount ?: $per) / $per)) : 1;
  $thumbPages = min($MAX_GALLERY_THUMB_PAGES, max($fromCount, ($head["thumbPageLast"] ?: 0) + 1));
  $byIndex = [];
  foreach ($head["pages"] as $p) $byIndex[$p["index"]] = $p;
  $truncated = false;
  $deadline = time() + 20;
  for ($p = 1; $p < $thumbPages; $p++) {
    if (time() >= $deadline) { $truncated = true; break; }
    [$ok2, $st2, $html2] = eh_fetch("{$EH}/g/{$gid}/{$token}/?p={$p}", 15);
    if (!$ok2) continue;
    $part = parse_gallery_html($html2, $gid);
    foreach ($part["pages"] as $page) {
      if (!isset($byIndex[$page["index"]])) $byIndex[$page["index"]] = $page;
    }
  }
  ksort($byIndex, SORT_NUMERIC);
  $pages = array_values($byIndex);
  if ($thumbPages >= $MAX_GALLERY_THUMB_PAGES && count($pages) < ($fileCount ?: 0)) $truncated = true;
  $title = $head["title"];
  ok([
    "gid" => (int)$gid,
    "token" => $token,
    "title" => $title,
    "url" => $firstUrl,
    "fileCount" => $fileCount ?: count($pages),
    "truncated" => $truncated,
    "tags" => $head["tags"] ?? [],
    "images" => array_map(function ($p) {
      return [
        "index" => $p["index"],
        "viewPath" => $p["viewPath"],
        "thumb" => $p["thumb"],
      ];
    }, $pages),
  ]);
}

function parse_view_path($view) {
  $view = trim((string)$view);
  if (!preg_match('#^/s/([a-z0-9]+)/(\d+)-(\d+)/?$#i', $view, $m)) return null;
  return ["key" => $m[1], "gid" => $m[2], "index" => (int)$m[3], "path" => "/s/{$m[1]}/{$m[2]}-{$m[3]}"];
}

function url_port($url) {
  $p = parse_url($url);
  if (!$p) return "";
  if (!empty($p["port"])) return (string)$p["port"];
  return "";
}

function resolve_view_image($viewPath) {
  global $EH;
  $parsed = parse_view_path($viewPath);
  if (!$parsed) return [false, "view must be /s/{key}/{gid}-{page}", ""];
  $pageUrl = $EH . $parsed["path"];
  $src = "";
  $lastPort = "";
  for ($attempt = 0; $attempt < 6; $attempt++) {
    [$ok, $status, $html, $err] = eh_fetch($pageUrl, 20);
    if (!$ok && !$src) return [false, $err ?: "view fetch failed", ""];
    if (preg_match('/<img[^>]*\bid="img"[^>]*\bsrc="([^"]+)"/i', $html, $m)
      || preg_match('/\bsrc="([^"]+)"[^>]*\bid="img"/i', $html, $m)) {
      $cand = html_entity_decode($m[1], ENT_QUOTES, "UTF-8");
      if (allowed_img_url($cand)) {
        $src = $cand;
        $lastPort = url_port($cand);
        if ($lastPort === "" || $lastPort === "80" || $lastPort === "443") break;
      }
    }
    if (!preg_match('/\bnl\(\s*[\'"]([^\'"]+)[\'"]\s*\)/', $html, $nl)) break;
    $base = preg_replace('/([?&])nl=[^&]*/', '$1', $pageUrl);
    $base = rtrim($base, "?&");
    $pageUrl = $base . (strpos($base, "?") !== false ? "&" : "?") . "nl=" . rawurlencode($nl[1]);
  }
  if ($src === "") return [false, "image src not found", ""];
  if ($lastPort !== "" && $lastPort !== "80" && $lastPort !== "443") {
    return [false, "no reachable H@H node on port 80/443", ""];
  }
  return [true, $src, $parsed["index"]];
}

function handle_image_json() {
  $view = (string)($_GET["view"] ?? "");
  [$ok, $srcOrErr, $index] = resolve_view_image($view);
  if (!$ok) fail(502, $srcOrErr);
  ok([
    "index" => $index,
    "view" => $view,
    "src" => $srcOrErr,
    "proxy" => "api.php?action=img&u=" . rawurlencode($srcOrErr),
  ]);
}

function allowed_img_host($host) {
  $h = strtolower((string)$host);
  if ($h === "ehgt.org" || $h === "e-hentai.org" || $h === "www.e-hentai.org") return true;
  if (preg_match('/^[a-z0-9-]+\.hath\.network$/', $h)) return true;
  return false;
}

function allowed_img_url($url) {
  $p = parse_url($url);
  if (!$p || empty($p["scheme"]) || empty($p["host"])) return false;
  $scheme = strtolower($p["scheme"]);
  if ($scheme !== "http" && $scheme !== "https") return false;
  if (!empty($p["user"]) || !empty($p["pass"])) return false;
  $port = isset($p["port"]) ? (string)$p["port"] : "";
  if ($port !== "" && $port !== "80" && $port !== "443") return false;
  return allowed_img_host($p["host"]);
}

function proxy_url_from_request() {
  $u = (string)($_GET["u"] ?? $_GET["url"] ?? "");
  if ($u === "") return "";
  $u = html_entity_decode($u, ENT_QUOTES, "UTF-8");
  return $u;
}

function handle_image_action($action) {
  global $UA;
  if ($action === "imgfile") {
    $view = (string)($_GET["view"] ?? "");
    [$ok, $srcOrErr] = resolve_view_image($view);
    if (!$ok) {
      header("Content-Type: application/json; charset=utf-8");
      http_response_code(502);
      echo json_encode(["ok" => false, "error" => $srcOrErr], JSON_UNESCAPED_UNICODE);
      return;
    }
    $url = $srcOrErr;
  } else {
    $url = proxy_url_from_request();
  }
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
      CURLOPT_HTTPHEADER => ["Accept: image/avif,image/webp,image/*,*/*;q=0.8"],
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
  header("Content-Type: " . ($ctype ?: "image/jpeg"));
  header("Cache-Control: public, max-age=604800");
  header("X-Robots-Tag: noindex, nofollow");
  echo $body;
}
