/**
 * 公网 MySQL（InfinityFree PHP 代理）缩略图缓存读取。
 * 表：
 *   - part_thumbnails__part_thumbnails
 *   - assembly_refresh_records__assembly_refresh_records
 * 仅用于本地缺失时的兜底回源，避免跨网络反复查询可本地命中的场景。
 */

import path from "node:path";

const API_BASE_URL = (process.env.DB_SYNC_API_BASE_URL || "https://rjbbom.ifree.page/api_db_proxy.php").trim();
const API_AUTH_TOKEN = (process.env.DB_SYNC_API_AUTH_TOKEN || "sw_sync_2026_8f3a").trim();

const PART_THUMBNAILS_TABLE = "part_thumbnails__part_thumbnails";
const ASSEMBLY_REFRESH_TABLE = "assembly_refresh_records__assembly_refresh_records";

let challengeCookie = "";

function isChallengeResponse(text) {
  return text.includes("aes.js") || text.includes("toNumbers(");
}

async function solveChallengeCookie(html) {
  const matches = [...html.matchAll(/toNumbers\("([a-f0-9]+)"\)/gi)];
  if (matches.length < 3) {
    throw new Error("无法解析 InfinityFree JS 挑战");
  }
  const { createDecipheriv } = await import("node:crypto");
  const key = Buffer.from(matches[0][1], "hex");
  const iv = Buffer.from(matches[1][1], "hex");
  const data = Buffer.from(matches[2][1], "hex");
  const decipher = createDecipheriv("aes-128-cbc", key, iv);
  decipher.setAutoPadding(false);
  let decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  const padLen = decrypted[decrypted.length - 1];
  if (padLen > 0 && padLen <= 16) {
    decrypted = decrypted.subarray(0, decrypted.length - padLen);
  }
  return decrypted.toString("hex");
}

async function apiCall(action, extra = {}) {
  const body = JSON.stringify({ action, ...extra });
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "X-Auth-Token": API_AUTH_TOKEN,
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
  };
  if (challengeCookie) {
    headers["Cookie"] = `__test=${challengeCookie}`;
  }

  let res = await fetch(API_BASE_URL, { method: "POST", headers, body });
  let text = await res.text();

  if (isChallengeResponse(text)) {
    challengeCookie = await solveChallengeCookie(text);
    const retryHeaders = { ...headers, Cookie: `__test=${challengeCookie}` };
    res = await fetch(API_BASE_URL, { method: "POST", headers: retryHeaders, body });
    text = await res.text();
  }

  if (!text.trim()) {
    return {};
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`公网数据库代理返回非 JSON（可能被拦截）：${text.slice(0, 200)}`);
  }
  if (data && data.error) {
    throw new Error(`公网数据库代理错误：${data.error}`);
  }
  return data;
}

function hexToBuffer(hex) {
  const s = String(hex ?? "").trim();
  if (!s) return null;
  try {
    const buf = Buffer.from(s, "hex");
    return buf.length > 0 ? buf : null;
  } catch {
    return null;
  }
}

function normalizePartName(raw) {
  if (!raw) return "";
  return String(raw).trim();
}

function normalizePartPath(raw) {
  if (!raw) return "";
  const text = String(raw).trim();
  if (!text) return "";
  try {
    return path.resolve(text);
  } catch {
    return text;
  }
}

function partPathMatches(partPath, candidates) {
  if (!partPath) return false;
  const p = String(partPath).trim().toLowerCase();
  for (const c of candidates) {
    const t = String(c).trim().toLowerCase();
    if (t && (p === t || p.endsWith("\\" + t) || p.endsWith("/" + t))) return true;
  }
  return false;
}

/**
 * 批量判断哪些零件在公网缓存里有缩略图（不拉取 BLOB）。
 * @param {string[]} partNames
 * @returns {Promise<Set<string>>} 已缓存的 partName 小写集合
 */
export async function hasPartThumbnailNames(partNames) {
  const names = Array.isArray(partNames)
    ? partNames.map((n) => String(n || "").trim()).filter(Boolean)
    : [];
  const out = new Set();
  if (names.length === 0) return out;

  try {
    const data = await apiCall("select_all", {
      table: PART_THUMBNAILS_TABLE,
      columns: ["part_name"],
      computed: ["thumbnail_png"],
    });
    const rows = Array.isArray(data.rows) ? data.rows : [];
    const nameSet = new Set(names.map((n) => n.toLowerCase()));
    for (const row of rows) {
      if (!Number(row.has_thumbnail_png)) continue;
      const name = String(row.part_name ?? "").trim();
      if (name && nameSet.has(name.toLowerCase())) {
        out.add(name.toLowerCase());
      }
    }
  } catch {
    // 公网兜底失败不影响主流程
  }
  return out;
}

/**
 * 按 part_name / part_path 从公网缓存读 PNG。
 * @param {{ partName?: string, partPath?: string }} options
 * @returns {Promise<Buffer|null>}
 */
export async function readPartThumbnailPngByPartName(options) {
  const partName = normalizePartName(options?.partName);
  const partPath = normalizePartPath(options?.partPath);
  if (!partName && !partPath) return null;

  let rows = [];
  try {
    if (partName) {
      const data = await apiCall("select_where", {
        table: PART_THUMBNAILS_TABLE,
        column: "part_name",
        value: partName,
        limit: 20,
      });
      rows = Array.isArray(data.rows) ? data.rows : [];
    }
    if (rows.length === 0 && partPath) {
      const data = await apiCall("select_where", {
        table: PART_THUMBNAILS_TABLE,
        column: "part_path",
        value: partPath,
        limit: 5,
      });
      rows = Array.isArray(data.rows) ? data.rows : [];
    }
  } catch {
    return null;
  }

  if (rows.length === 0) return null;

  // 优先按更新时间倒序，partPath 存在时额外优先精确/后缀匹配
  const candidates = rows
    .filter((r) => r.thumbnail_png)
    .sort((a, b) => {
      const ta = String(a.updated_at ?? a.created_at ?? "");
      const tb = String(b.updated_at ?? b.created_at ?? "");
      if (ta !== tb) return ta < tb ? 1 : -1;
      return Number(b.id ?? 0) - Number(a.id ?? 0);
    });

  for (const row of candidates) {
    const buf = hexToBuffer(row.thumbnail_png);
    if (!buf) continue;
    if (partPath && partName) {
      const dbPath = String(row.part_path ?? "");
      const base = partName.toLowerCase();
      if (partPathMatches(dbPath, [base, `${base}.sldprt`, `${base}.SLDPRT`])) return buf;
    }
    if (!partPath || partPathMatches(String(row.part_path ?? ""), [partName])) {
      return buf;
    }
  }
  // 若路径均不匹配，至少返回最新一张
  for (const row of candidates) {
    const buf = hexToBuffer(row.thumbnail_png);
    if (buf) return buf;
  }
  return null;
}

/**
 * 按 assembly_path 从公网缓存读装配体缩略图 PNG。
 * @param {string} assemblyPath
 * @returns {Promise<Buffer|null>}
 */
export async function readAssemblyThumbnailPngByPath(assemblyPath) {
  const p = String(assemblyPath ?? "").trim();
  if (!p) return null;
  try {
    const data = await apiCall("select_where", {
      table: ASSEMBLY_REFRESH_TABLE,
      column: "assembly_path",
      value: p,
      limit: 1,
    });
    const rows = Array.isArray(data.rows) ? data.rows : [];
    if (!rows.length) return null;
    const raw = rows[0]?.thumbnail_png;
    if (!raw) return null;
    if (/^https?:\/\//i.test(String(raw).trim())) {
      const res = await fetch(raw, { method: "GET" });
      if (!res.ok) return null;
      const ab = await res.arrayBuffer();
      return ab && ab.byteLength > 0 ? Buffer.from(ab) : null;
    }
    return hexToBuffer(raw);
  } catch {
    return null;
  }
}
