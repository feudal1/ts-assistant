/**
 * 读 E:\my_data\part_thumbnails.db（与 C# PartThumbnailStore 对齐）。
 * 表 part_thumbnails: id, part_name, part_path, thumbnail_png, source, file_size, created_at, updated_at。
 * 浏览器 BOM 缩略图渲染 / chat-proxy /api/assembly-bom-item-thumbnail 共用。
 */
import { createRequire } from "node:module";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, "..");

const SW_DATA_DIR = (process.env.SW_DATA_DIR ?? "E:\\my_data").trim() || "E:\\my_data";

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
 * 优先：路径精确 > 路径以 "\<partName>.sldprt" 结尾 > 名称精确。
 * @param {{ partName?: string, partPath?: string, dbPath?: string }} options
 * @returns {Promise<Buffer|null>}
 */
export async function readPartThumbnailStorePngByPartName(options) {
  const partName = normalizePartName(options?.partName);
  const partPath = normalizePartPath(options?.partPath);
  const { db, dbPath } = await openDb(options?.dbPath);
  if (!db) return null;
  try {
    const nameEsc = partName.replace(/'/g, "''");
    const pathEsc = partPath.replace(/'/g, "''");

    const where = [];
    if (partPath) {
      where.push(`part_path = '${pathEsc}' COLLATE NOCASE`);
    }
    if (partName) {
      where.push(`part_name = '${nameEsc}' COLLATE NOCASE`);
      const suffix = `%\\${nameEsc}.sldprt`;
      where.push(
        `(part_path LIKE '${suffix}' COLLATE NOCASE OR part_path LIKE '%\\${nameEsc}.SLDPRT' COLLATE NOCASE)`,
      );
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
    if (!result.length || !result[0].values.length) return null;
    const raw = result[0].values[0][0];
    if (!raw) return null;
    if (raw instanceof Uint8Array) return Buffer.from(raw);
    if (Array.isArray(raw)) return Buffer.from(raw);
    return null;
  } finally {
    db.close();
  }
}
