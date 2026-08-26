/**
 * 读 E:\my_data\part_thumbnails.db（与 C# PartThumbnailStore 对齐）。
 * 表 part_thumbnails: id, part_name, part_path, thumbnail_png, source, file_size, created_at, updated_at。
 * 浏览器 BOM 缩略图渲染 / chat-proxy /api/assembly-bom-item-thumbnail 共用。
 */
import { createRequire } from "node:module";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readPartThumbnailPngByPartName } from "./thumbnailCloudDb.mjs";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, "..");

const SW_DATA_DIR = (process.env.SW_DATA_DIR ?? "E:\\my_data").trim() || "E:\\my_data";
const THUMBNAIL_CLOUD_FALLBACK = process.env.THUMBNAIL_CLOUD_FALLBACK !== "0";
const THUMBNAIL_PREFER_CLOUD = process.env.THUMBNAIL_PREFER_CLOUD !== "0";
const THUMBNAIL_DISABLE_LOCAL = process.env.THUMBNAIL_DISABLE_LOCAL !== "0";

export const PART_THUMBNAIL_STORE_DEFAULT_DB =
  process.env.PART_THUMBNAILS_DB_PATH || `${SW_DATA_DIR}\\part_thumbnails.db`;

/** @type {Promise<import("sql.js").SqlJsStatic> | null} */
let sqlJsInitPromise = null;
async function loadSqlJs() {
  if (!sqlJsInitPromise) {
    sqlJsInitPromise = (async () => {
      const initSqlJs = require("sql.js");
      const wasmPath = path.join(PROJECT_ROOT, "node_modules", "sql.js", "dist", "sql-wasm.wasm");
      return initSqlJs({ locateFile: () => wasmPath });
    })();
  }
  return sqlJsInitPromise;
}

async function openDb(dbPath) {
  const resolved = path.resolve(String(dbPath || PART_THUMBNAIL_STORE_DEFAULT_DB));
  if (!existsSync(resolved)) return { db: null, dbPath: resolved };
  let buf;
  try {
    buf = await fs.readFile(resolved);
  } catch {
    return { db: null, dbPath: resolved };
  }
  if (!buf.length) return { db: null, dbPath: resolved };
  const SQL = await loadSqlJs();
  return { db: new SQL.Database(buf), dbPath: resolved };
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

/**
 * 按 part_name / part_path 查最匹配一条。
 * 优先：路径精确 > 路径以 "\<partName>.sldprt|.sldasm" 结尾 > 名称精确。
 * @param {{ partName?: string, partPath?: string, dbPath?: string, forceLocal?: boolean }} options
 * @returns {Promise<Buffer|null>}
 */
export async function readPartThumbnailStorePngByPartName(options) {
  const partName = normalizePartName(options?.partName);
  const partPath = normalizePartPath(options?.partPath);
  const forceLocal = options?.forceLocal === true;

  // 1) 公网缓存优先命中（按用户要求：不要本地）；BOM 页可 forceLocal 跳过此偏好
  if (!forceLocal && THUMBNAIL_PREFER_CLOUD && THUMBNAIL_CLOUD_FALLBACK && (partName || partPath)) {
    try {
      const cloud = await readPartThumbnailPngByPartName({ partName, partPath });
      if (cloud && cloud.length > 0) return cloud;
    } catch {
      // 公网失败继续兜底
    }
  }

  if (!forceLocal && THUMBNAIL_DISABLE_LOCAL) return null;

  // 2) 本地 SQLite（BOM 明细 / 显式 forceLocal 时始终可读）
  const { db } = await openDb(options?.dbPath);
  if (db) {
    try {
      const nameEsc = partName.replace(/'/g, "''");
      const pathEsc = partPath.replace(/'/g, "''");

      const where = [];
      if (partPath) {
        where.push(`part_path = '${pathEsc}' COLLATE NOCASE`);
      }
      if (partName) {
        where.push(`part_name = '${nameEsc}' COLLATE NOCASE`);
        // 零件 .sldprt 与整机装配体 .sldasm 都认
        for (const ext of ["sldprt", "sldasm"]) {
          const suffix = `%\\${nameEsc}.${ext}`;
          where.push(
            `(part_path LIKE '${suffix}' COLLATE NOCASE OR part_path LIKE '%\\${nameEsc}.${ext.toUpperCase()}' COLLATE NOCASE)`,
          );
        }
      }
      if (!where.length) return null;

      const order = ["updated_at DESC, id DESC"];
      if (partName) {
        order.unshift(
          `CASE WHEN part_name = '${nameEsc}' COLLATE NOCASE THEN 0 ELSE 1 END`,
        );
      }
      if (partPath) {
        order.unshift(
          `CASE WHEN part_path = '${pathEsc}' COLLATE NOCASE THEN 0 ELSE 1 END`,
        );
      }

      const sql =
        `SELECT thumbnail_png FROM part_thumbnails
         WHERE thumbnail_png IS NOT NULL
           AND length(thumbnail_png) > 0
           AND (${where.join(" OR ")})
         ORDER BY ${order.join(", ")}
         LIMIT 1`;
      const result = db.exec(sql);
      if (result.length && result[0].values.length) {
        const raw = result[0].values[0][0];
        if (raw instanceof Uint8Array) return Buffer.from(raw);
        if (Array.isArray(raw)) return Buffer.from(raw);
      }
    } finally {
      db.close();
    }
  }

  // 3) 本地未命中且未优先公网时，回源公网缓存
  if (!THUMBNAIL_PREFER_CLOUD && THUMBNAIL_CLOUD_FALLBACK && (partName || partPath)) {
    try {
      return await readPartThumbnailPngByPartName({ partName, partPath });
    } catch {
      // 公网兜底失败保持 null，不阻断流程
    }
  }
  return null;
}

/**
 * 列出缩略图元数据（不含 BLOB），按零件名去重。供手动备料缩略图点选。
 * @param {{ keyword?: string, limit?: number, dbPath?: string }} [options]
 */
export async function listPartThumbnailsMeta(options = {}) {
  const keyword = String(options?.keyword ?? "").trim();
  const limit = Math.min(Math.max(Number(options?.limit) || 2000, 1), 5000);
  const { db } = await openDb(options?.dbPath);
  if (!db) return [];
  try {
    let sql = `SELECT id, part_name, part_path, source, updated_at
      FROM part_thumbnails
      WHERE thumbnail_png IS NOT NULL AND length(thumbnail_png) > 0`;
    if (keyword) {
      const esc = keyword.replace(/'/g, "''");
      sql += ` AND (part_name LIKE '%${esc}%' COLLATE NOCASE OR part_path LIKE '%${esc}%' COLLATE NOCASE)`;
    }
    sql += ` ORDER BY updated_at DESC, id DESC LIMIT ${limit}`;
    const result = db.exec(sql);
    if (!result.length || !result[0].values.length) return [];
    const cols = result[0].columns;
    const idx = (name) => cols.indexOf(name);
    const seen = new Set();
    const out = [];
    for (const v of result[0].values) {
      const partName = String(v[idx("part_name")] ?? "").trim();
      if (!partName) continue;
      const key = partName.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: Number(v[idx("id")]) || 0,
        partName,
        partPath: String(v[idx("part_path")] ?? ""),
        source: String(v[idx("source")] ?? ""),
      });
    }
    return out;
  } finally {
    db.close();
  }
}
