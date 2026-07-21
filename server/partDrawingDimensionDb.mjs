import { createRequire } from "node:module";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  hasPartDrawingDimensionThumbnailsByNamesMysql,
  queryPartDrawingDimensionsMysql,
  readPartDrawingDimensionFilePathMysql,
  readPartDrawingDimensionThumbnailPngByPartNameMysql,
  readPartDrawingDimensionThumbnailPngMysql,
  updatePartDrawingDimensionIsCutMysql,
} from "./partDrawingDimensionDbMySql.mjs";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, "..");

const SW_DATA_DIR = (process.env.SW_DATA_DIR ?? "E:\\my_data").trim() || "E:\\my_data";

export const PART_DRAWING_DIMENSION_DEFAULT_DB =
  process.env.PART_DRAWING_DIMENSION_DB_PATH || `${SW_DATA_DIR}\\part_drawing_dimensions.db`;

const PART_DRAWING_DIMENSION_BACKUP_RETENTION = 14;
const PART_DRAWING_DIMENSION_BACKUP_INTERVAL_MS = 60 * 60 * 1000;
const PART_DRAWING_DIMENSION_BACKUP_DIR_NAME = "part_drawing_dimensions_backups";

const SHEET_METAL_CARBON_DENSITY_KG_PER_MM3 = 7.85 / 1_000_000;
const SHEET_METAL_STAINLESS_DENSITY_KG_PER_MM3 = 7.93 / 1_000_000;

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

function isRemoteDbPath(dbPath) {
  return /^https?:\/\//i.test(String(dbPath ?? ""));
}

function isMysqlDbPath(dbPath) {
  return /^mysql:\/\//i.test(String(dbPath ?? ""));
}

function resolvePartDrawingDimensionDbPath(rawDbPath) {
  const p = String(rawDbPath || PART_DRAWING_DIMENSION_DEFAULT_DB).trim();
  if (isRemoteDbPath(p) || isMysqlDbPath(p)) {
    return p;
  }
  return path.resolve(p);
}

function partDrawingDbExists(dbPath) {
  return isRemoteDbPath(dbPath) || isMysqlDbPath(dbPath) || existsSync(dbPath);
}

async function fetchRemoteDbBuffer(dbPath) {
  const res = await fetch(dbPath, { method: "GET" });
  if (!res.ok) {
    throw new Error(`无法从公网读取数据库：HTTP ${res.status} ${res.statusText || ""}`);
  }
  const arrayBuffer = await res.arrayBuffer();
  if (!arrayBuffer || arrayBuffer.byteLength === 0) {
    throw new Error("公网数据库文件为空");
  }
  return Buffer.from(arrayBuffer);
}

function partDrawingDbColumnExists(db, columnName) {
  const result = db.exec(`PRAGMA table_info(part_drawing_dimensions)`);
  if (!result.length) {
    return false;
  }
  const names = result[0].values.map((row) => String(row[1] ?? ""));
  return names.includes(columnName);
}

function buildPartDrawingRecentSelectCols(options) {
  const {
    hasAssemblyPath,
    hasThicknessCols,
    hasMaterialDisplayCol,
    hasIsCutCol,
    hasPartPathCol = false,
    hasPaintCols = false,
    hasThumbnailCol = true,
  } = options;
  const parts = [];
  const columnNames = [];
  const add = (expr, name) => {
    parts.push(expr);
    columnNames.push(name);
  };

  add("id", "id");
  add("part_name", "part_name");
  add("file_path", "file_path");
  add("drw_path", "drw_path");
  add("category", "category");
  add("spec_dimension", "spec_dimension");
  add("unfolded_dimension", "unfolded_dimension");
  add("surface_area", "surface_area");
  add("source", "source");
  add("created_at", "created_at");
  add("quantity", "quantity");
  if (hasPartPathCol) {
    add("part_path", "part_path");
  }
  if (hasThicknessCols) {
    add("thickness_mm", "thickness_mm");
    add("is_stainless", "is_stainless");
  }
  if (hasMaterialDisplayCol) {
    add("material_display", "material_display");
  }
  if (hasAssemblyPath) {
    add("assembly_path", "assembly_path");
  }
  if (hasIsCutCol) {
    add("is_cut", "is_cut");
  }
  if (hasPaintCols) {
    add("paint_color", "paint_color");
    add("is_painted", "is_painted");
  }
  if (hasThumbnailCol) {
    add(
      "(CASE WHEN thumbnail_png IS NOT NULL AND length(thumbnail_png) > 0 THEN 1 ELSE 0 END) AS has_thumbnail",
      "has_thumbnail",
    );
  } else {
    add("0 AS has_thumbnail", "has_thumbnail");
  }

  return { selectSql: parts.join(", "), columnNames };
}

function buildPartDrawingRecentSearchWhere(
  hasAssemblyPath,
  pat,
  hasPartPathCol = false,
  hasMaterialDisplayCol = false,
  hasPaintCols = false,
) {
  const clauses = [
    `part_name LIKE '${pat}' COLLATE NOCASE`,
    `file_path LIKE '${pat}' COLLATE NOCASE`,
    `category LIKE '${pat}' COLLATE NOCASE`,
    `spec_dimension LIKE '${pat}' COLLATE NOCASE`,
    `unfolded_dimension LIKE '${pat}' COLLATE NOCASE`,
    `source LIKE '${pat}' COLLATE NOCASE`,
  ];
  if (hasPartPathCol) {
    clauses.push(`part_path LIKE '${pat}' COLLATE NOCASE`);
  }
  if (hasMaterialDisplayCol) {
    clauses.push(`material_display LIKE '${pat}' COLLATE NOCASE`);
  }
  if (hasAssemblyPath) {
    clauses.push(`assembly_path LIKE '${pat}' COLLATE NOCASE`);
  }
  if (hasPaintCols) {
    clauses.push(`paint_color LIKE '${pat}' COLLATE NOCASE`);
  }
  return `WHERE ${clauses.join(" OR ")}`;
}

function formatSheetMetalMassKgDisplay(options) {
  const quantity = Math.max(1, Math.floor(options.quantity || 1));
  const thicknessMm = options.thicknessMm ?? 0;
  const surfaceArea = options.surfaceArea ?? 0;
  if (quantity <= 0 || thicknessMm <= 0 || surfaceArea <= 0) {
    return "";
  }
  const density = options.isStainless
    ? SHEET_METAL_STAINLESS_DENSITY_KG_PER_MM3
    : SHEET_METAL_CARBON_DENSITY_KG_PER_MM3;
  const totalKg = quantity * thicknessMm * surfaceArea * density;
  return totalKg > 0 ? totalKg.toFixed(2) : "";
}

export function mapPartDrawingRow(values, columnNames, hasPaintCols) {
  const byName = {};
  columnNames.forEach((name, idx) => {
    byName[name] = values[idx];
  });
  const quantity =
    byName.quantity == null || byName.quantity === ""
      ? 1
      : Math.max(1, Math.floor(Number(byName.quantity) || 1));
  const surfaceArea =
    byName.surface_area == null || byName.surface_area === ""
      ? null
      : Number(byName.surface_area);
  const thicknessMm =
    byName.thickness_mm == null || byName.thickness_mm === ""
      ? null
      : Number(byName.thickness_mm);
  const isStainless = Number(byName.is_stainless ?? 0) !== 0;
  const isCut = Number(byName.is_cut ?? 0) !== 0;
  const hasThumbnail = Number(byName.has_thumbnail ?? 0) !== 0;
  const isPainted = hasPaintCols && Number(byName.is_painted ?? 0) !== 0;
  const paintColor = hasPaintCols && byName.paint_color != null ? String(byName.paint_color) : "";
  const materialDisplay =
    byName.material_display == null ? "" : String(byName.material_display);
  return {
    id: Number(byName.id),
    partName: String(byName.part_name ?? ""),
    filePath: String(byName.file_path ?? ""),
    partPath: byName.part_path == null ? "" : String(byName.part_path),
    drwPath: byName.drw_path == null ? "" : String(byName.drw_path),
    category: String(byName.category ?? ""),
    specDimension: String(byName.spec_dimension ?? ""),
    unfoldedDimension: String(byName.unfolded_dimension ?? ""),
    surfaceArea,
    thicknessMm:
      thicknessMm != null && Number.isFinite(thicknessMm) && thicknessMm > 0 ? thicknessMm : null,
    isStainless,
    materialDisplay,
    massKg: formatSheetMetalMassKgDisplay({
      quantity,
      thicknessMm: thicknessMm != null && Number.isFinite(thicknessMm) ? thicknessMm : null,
      surfaceArea: surfaceArea != null && Number.isFinite(surfaceArea) ? surfaceArea : null,
      isStainless,
    }),
    source: String(byName.source ?? ""),
    createdAt: String(byName.created_at ?? ""),
    quantity,
    isCut,
    hasThumbnail,
    isPainted,
    paintColor,
    assemblyPath: byName.assembly_path == null ? "" : String(byName.assembly_path),
  };
}

async function openPartDrawingDimensionDb(dbPath) {
  const resolvedDbPath = resolvePartDrawingDimensionDbPath(dbPath);
  let fileBuffer;
  try {
    fileBuffer = isRemoteDbPath(resolvedDbPath)
      ? await fetchRemoteDbBuffer(resolvedDbPath)
      : await fs.readFile(resolvedDbPath);
  } catch (err) {
    if (isRemoteDbPath(resolvedDbPath)) {
      throw new Error(
        `读取公网数据库失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
    if (code === "ENOENT") {
      throw new Error("数据库文件不存在");
    }
    if (code === "EBUSY" || code === "EPERM") {
      throw new Error("数据库正被占用，请关闭 SolidWorks 写入后重试");
    }
    throw err;
  }
  if (!fileBuffer.length) {
    throw new Error("数据库文件为空");
  }
  const SQL = await loadSqlJs();
  try {
    return { db: new SQL.Database(fileBuffer), dbPath: resolvedDbPath };
  } catch (err) {
    throw new Error(
      `无法打开 SQLite 库：${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function ensurePartDrawingDimensionColumn(db, columnName, alterSql) {
  if (partDrawingDbColumnExists(db, columnName)) {
    return;
  }
  try {
    db.run(alterSql);
  } catch {
    // 旧库补列失败时不阻断只读查询
  }
}

function ensurePartDrawingDimensionSchema(db) {
  ensurePartDrawingDimensionColumn(
    db,
    "thumbnail_png",
    "ALTER TABLE part_drawing_dimensions ADD COLUMN thumbnail_png BLOB",
  );
  ensurePartDrawingDimensionColumn(
    db,
    "quantity",
    "ALTER TABLE part_drawing_dimensions ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1",
  );
  ensurePartDrawingDimensionColumn(
    db,
    "assembly_path",
    "ALTER TABLE part_drawing_dimensions ADD COLUMN assembly_path TEXT",
  );
  ensurePartDrawingDimensionColumn(
    db,
    "thickness_mm",
    "ALTER TABLE part_drawing_dimensions ADD COLUMN thickness_mm REAL",
  );
  ensurePartDrawingDimensionColumn(
    db,
    "is_stainless",
    "ALTER TABLE part_drawing_dimensions ADD COLUMN is_stainless INTEGER NOT NULL DEFAULT 0",
  );
  ensurePartDrawingDimensionColumn(
    db,
    "material_display",
    "ALTER TABLE part_drawing_dimensions ADD COLUMN material_display TEXT",
  );
  ensurePartDrawingDimensionColumn(
    db,
    "is_cut",
    "ALTER TABLE part_drawing_dimensions ADD COLUMN is_cut INTEGER NOT NULL DEFAULT 0",
  );
  ensurePartDrawingDimensionColumn(
    db,
    "part_path",
    "ALTER TABLE part_drawing_dimensions ADD COLUMN part_path TEXT",
  );
  ensurePartDrawingDimensionColumn(
    db,
    "paint_color",
    "ALTER TABLE part_drawing_dimensions ADD COLUMN paint_color TEXT",
  );
  ensurePartDrawingDimensionColumn(
    db,
    "is_painted",
    "ALTER TABLE part_drawing_dimensions ADD COLUMN is_painted INTEGER NOT NULL DEFAULT 0",
  );
}

function formatPartDrawingBackupStamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function getPartDrawingDimensionBackupDirectory(dbPath) {
  const resolvedDbPath = resolvePartDrawingDimensionDbPath(String(dbPath || PART_DRAWING_DIMENSION_DEFAULT_DB));
  if (isMysqlDbPath(resolvedDbPath)) {
    return "";
  }
  return path.join(path.dirname(resolvedDbPath), PART_DRAWING_DIMENSION_BACKUP_DIR_NAME);
}

async function prunePartDrawingDimensionBackups(backupDir, keepCount = PART_DRAWING_DIMENSION_BACKUP_RETENTION) {
  let entries;
  try {
    entries = await fs.readdir(backupDir);
  } catch {
    return;
  }
  const files = entries
    .filter((name) => /^part_drawing_dimensions_\d{8}_\d{6}\.db$/.test(name))
    .map((name) => path.join(backupDir, name));
  const stats = await Promise.all(
    files.map(async (filePath) => {
      const stat = await fs.stat(filePath);
      return { filePath, mtimeMs: stat.mtimeMs };
    }),
  );
  stats.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const stale of stats.slice(keepCount)) {
    try {
      await fs.unlink(stale.filePath);
    } catch {
      // ignore
    }
  }
}

/**
 * 写入前自动备份（默认 1 小时内不重复备份）。
 * @param {string} dbPath
 * @param {{ minIntervalMs?: number }} [options]
 * @returns {Promise<string|null>} 备份文件路径；跳过或失败时返回 null
 */
export async function backupPartDrawingDimensionDbIfDue(dbPath, options = {}) {
  const resolvedDbPath = resolvePartDrawingDimensionDbPath(String(dbPath || PART_DRAWING_DIMENSION_DEFAULT_DB));
  if (isRemoteDbPath(resolvedDbPath) || isMysqlDbPath(resolvedDbPath)) {
    return null;
  }
  const minIntervalMs = options.minIntervalMs ?? PART_DRAWING_DIMENSION_BACKUP_INTERVAL_MS;
  if (!partDrawingDbExists(resolvedDbPath)) {
    return null;
  }

  const backupDir = getPartDrawingDimensionBackupDirectory(resolvedDbPath);
  await fs.mkdir(backupDir, { recursive: true });

  let latestMtimeMs = 0;
  try {
    const entries = await fs.readdir(backupDir);
    for (const name of entries) {
      if (!/^part_drawing_dimensions_\d{8}_\d{6}\.db$/.test(name)) {
        continue;
      }
      const stat = await fs.stat(path.join(backupDir, name));
      latestMtimeMs = Math.max(latestMtimeMs, stat.mtimeMs);
    }
  } catch {
    // ignore
  }

  if (latestMtimeMs > 0 && Date.now() - latestMtimeMs < minIntervalMs) {
    return null;
  }

  const backupPath = path.join(
    backupDir,
    `part_drawing_dimensions_${formatPartDrawingBackupStamp()}.db`,
  );
  try {
    await fs.copyFile(resolvedDbPath, backupPath);
    await prunePartDrawingDimensionBackups(backupDir);
    return backupPath;
  } catch {
    return null;
  }
}

async function persistPartDrawingDimensionDb(db, dbPath) {
  if (isRemoteDbPath(dbPath) || isMysqlDbPath(dbPath)) {
    throw new Error("远程/公网数据库不支持写入");
  }
  await backupPartDrawingDimensionDbIfDue(dbPath);
  await fs.writeFile(dbPath, Buffer.from(db.export()));
}

/**
 * @param {{ search?: string, limit?: number, dbPath?: string }} [options]
 */
export async function queryPartDrawingDimensions(options = {}) {
  const dbPath = resolvePartDrawingDimensionDbPath(String(options.dbPath || PART_DRAWING_DIMENSION_DEFAULT_DB));
  if (isMysqlDbPath(dbPath)) {
    return queryPartDrawingDimensionsMysql({ search: options.search, limit: options.limit, dbPath });
  }
  const search = String(options.search ?? "").trim();
  const limit = Math.min(Math.max(Number(options.limit ?? 500) || 500, 1), 5000);

  if (!partDrawingDbExists(dbPath)) {
    return {
      success: true,
      message: "数据库文件尚不存在（请先生成工程图）",
      dbPath,
      rows: [],
    };
  }

  const { db } = await openPartDrawingDimensionDb(dbPath);
  try {
    ensurePartDrawingDimensionSchema(db);
    const hasAssemblyPath = partDrawingDbColumnExists(db, "assembly_path");
    const hasThicknessCols = partDrawingDbColumnExists(db, "thickness_mm");
    const hasMaterialDisplayCol = partDrawingDbColumnExists(db, "material_display");
    const hasIsCutCol = partDrawingDbColumnExists(db, "is_cut");
    const hasPartPathCol = partDrawingDbColumnExists(db, "part_path");
    const hasPaintCols = partDrawingDbColumnExists(db, "paint_color");
    const hasThumbnailCol = partDrawingDbColumnExists(db, "thumbnail_png");
    const { selectSql, columnNames } = buildPartDrawingRecentSelectCols({
      hasAssemblyPath,
      hasThicknessCols,
      hasMaterialDisplayCol,
      hasIsCutCol,
      hasPartPathCol,
      hasPaintCols,
      hasThumbnailCol,
    });

    let rows = [];
    if (!search) {
      const sql = `SELECT ${selectSql}
        FROM part_drawing_dimensions
        ORDER BY created_at DESC, id DESC
        LIMIT ${limit}`;
      const result = db.exec(sql);
      if (result.length > 0 && result[0].values.length > 0) {
        rows = result[0].values.map((v) => mapPartDrawingRow(v, columnNames, hasPaintCols));
      }
    } else {
      const pat = `%${search.replace(/'/g, "''")}%`;
      const sql = `SELECT ${selectSql}
        FROM part_drawing_dimensions
        ${buildPartDrawingRecentSearchWhere(
          hasAssemblyPath,
          pat,
          hasPartPathCol,
          hasMaterialDisplayCol,
          hasPaintCols,
        )}
        ORDER BY created_at DESC, id DESC
        LIMIT ${limit}`;
      const result = db.exec(sql);
      if (result.length > 0 && result[0].values.length > 0) {
        rows = result[0].values.map((v) => mapPartDrawingRow(v, columnNames, hasPaintCols));
      }
    }

    return {
      success: true,
      message: rows.length > 0 ? `共 ${rows.length} 条` : "尚无出图尺寸记录",
      dbPath,
      rows,
    };
  } finally {
    db.close();
  }
}

/**
 * @param {{ id: number, isCut: boolean, dbPath?: string }} options
 */
export async function updatePartDrawingDimensionIsCut(options) {
  const dbPath = resolvePartDrawingDimensionDbPath(String(options.dbPath || PART_DRAWING_DIMENSION_DEFAULT_DB));
  if (isMysqlDbPath(dbPath)) {
    return updatePartDrawingDimensionIsCutMysql({ id: options.id, isCut: options.isCut, dbPath });
  }
  const id = Math.floor(Number(options.id) || 0);
  const isCut = options.isCut === true;

  if (id <= 0) {
    return { success: false, message: "记录 id 无效" };
  }
  if (!partDrawingDbExists(dbPath)) {
    return { success: false, message: "数据库文件尚不存在" };
  }

  const { db } = await openPartDrawingDimensionDb(dbPath);
  try {
    db.run("UPDATE part_drawing_dimensions SET is_cut = ? WHERE id = ?", [isCut ? 1 : 0, id]);
    const changed = db.getRowsModified();
    if (changed <= 0) {
      return { success: false, message: `未找到 id=${id} 的出图尺寸记录` };
    }
    await persistPartDrawingDimensionDb(db, dbPath);
    return {
      success: true,
      message: `已更新 #${id} 是否已切割为 ${isCut ? "是" : "否"}`,
    };
  } finally {
    db.close();
  }
}

function normalizeLookupPartName(raw) {
  if (!raw) return "";
  const text = String(raw).trim();
  return text;
}

function normalizeLookupPartPath(raw) {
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
 * 模糊匹配模式选择 part_name 的 SQL 片段。
 * - exact: 精确（COLLATE NOCASE）
 * - prefix: 前缀匹配
 * - contains: 包含匹配
 * @param {string} partName
 * @param {string} mode
 */
function partNameSqlExpr(partName, mode) {
  const safe = String(partName ?? "").replace(/'/g, "''");
  if (mode === "exact") {
    return `(part_name = '${safe}' COLLATE NOCASE)`;
  }
  if (mode === "prefix") {
    return `(part_name LIKE '${safe}%' COLLATE NOCASE)`;
  }
  return `(part_name LIKE '%${safe}%' COLLATE NOCASE)`;
}

/**
 * 按 part_name / part_path 查最匹配一条（包含 thumbnail_png）。
 * 优先精确路径 + 路径匹配 + 文件名匹配 + 名称匹配。
 * @param {{ partName: string, partPath?: string, dbPath?: string, preferPath?: boolean }} options
 * @returns {Promise<{ id: number, png: Buffer } | null>}
 */
export async function readPartDrawingDimensionThumbnailPngByPartName(options) {
  const partName = normalizeLookupPartName(options?.partName);
  const partPath = normalizeLookupPartPath(options?.partPath);
  const dbPath = resolvePartDrawingDimensionDbPath(String(options?.dbPath || PART_DRAWING_DIMENSION_DEFAULT_DB));

  if (isMysqlDbPath(dbPath)) {
    return readPartDrawingDimensionThumbnailPngByPartNameMysql(options);
  }
  if (!partName && !partPath) return null;
  if (!partDrawingDbExists(dbPath)) return null;

  const { db } = await openPartDrawingDimensionDb(dbPath);
  try {
    ensurePartDrawingDimensionSchema(db);
    const hasPartPathCol = partDrawingDbColumnExists(db, "part_path");
    const nameEsc = partName.replace(/'/g, "''");
    const pathEsc = partPath.replace(/'/g, "''");

    const whereClauses = [];
    if (partPath) {
      whereClauses.push(`part_path = '${pathEsc}' COLLATE NOCASE`);
    }
    if (partName) {
      whereClauses.push(`part_name = '${nameEsc}' COLLATE NOCASE`);
      if (hasPartPathCol) {
        const suffix = `%\\${nameEsc}.sldprt`;
        whereClauses.push(
          `(file_path LIKE '${suffix}' COLLATE NOCASE OR part_path LIKE '${suffix}' COLLATE NOCASE)`,
        );
      }
    }
    if (!whereClauses.length) return null;

    const orderBy = ["updated_at DESC, id DESC"];
    if (partName) {
      orderBy.unshift(
        `CASE WHEN part_name = '${nameEsc}' COLLATE NOCASE THEN 0 ELSE 1 END`,
      );
    }
    if (partPath) {
      orderBy.unshift(
        `CASE WHEN part_path = '${pathEsc}' COLLATE NOCASE THEN 0 ELSE 1 END`,
      );
    }

    const sql =
      `SELECT id, thumbnail_png FROM part_drawing_dimensions
       WHERE thumbnail_png IS NOT NULL
         AND length(thumbnail_png) > 0
         AND (${whereClauses.join(" OR ")})
       ORDER BY ${orderBy.join(", ")}
       LIMIT 1`;
    const result = db.exec(sql);
    if (!result.length || !result[0].values.length) return null;
    const row = result[0].values[0];
    const id = Number(row[0]);
    const raw = row[1];
    if (!raw) return null;
    if (raw instanceof Uint8Array) {
      return { id, png: Buffer.from(raw) };
    }
    if (Array.isArray(raw)) {
      return { id, png: Buffer.from(raw) };
    }
    return null;
  } finally {
    db.close();
  }
}

/**
 * 批量按 part_name 查 part_drawing_dimensions 缩略图存在性（不读 BLOB）。
 * @param {{ partNames: string[], partPathByName?: Record<string,string>, dbPath?: string }} options
 * @returns {Promise<Map<string, { id: number }>>}
 */
export async function hasPartDrawingDimensionThumbnailsByNames(options) {
  const partNames = Array.isArray(options?.partNames)
    ? options.partNames.map((n) => String(n || "").trim()).filter(Boolean)
    : [];
  const partPathByName =
    options?.partPathByName && typeof options.partPathByName === "object"
      ? options.partPathByName
      : {};
  const dbPath = resolvePartDrawingDimensionDbPath(String(options?.dbPath || PART_DRAWING_DIMENSION_DEFAULT_DB));
  if (isMysqlDbPath(dbPath)) {
    return hasPartDrawingDimensionThumbnailsByNamesMysql(options);
  }
  /** @type {Map<string, { id: number }>} */
  const out = new Map();
  if (!partNames.length) return out;
  if (!partDrawingDbExists(dbPath)) return out;

  const { db } = await openPartDrawingDimensionDb(dbPath);
  try {
    ensurePartDrawingDimensionSchema(db);
    const hasPartPathCol = partDrawingDbColumnExists(db, "part_path");
    const safeNames = partNames.map((n) => n.replace(/'/g, "''"));
    const inList = safeNames.map((n) => `'${n}'`).join(",");
    const sql = `SELECT id, part_name, part_path
                 FROM part_drawing_dimensions
                 WHERE thumbnail_png IS NOT NULL
                   AND length(thumbnail_png) > 0
                   AND part_name IN (${inList}) COLLATE NOCASE
                 ORDER BY id DESC`;
    const result = db.exec(sql);
    if (!result.length) return out;
    for (const row of result[0].values) {
      const id = Number(row[0]);
      const dbName = String(row[1] ?? "").trim();
      const dbPath = String(row[2] ?? "").trim();
      if (!dbName) continue;
      const key = dbName.toLowerCase();
      if (out.has(key)) continue;
      out.set(key, { id });
    }
    return out;
  } finally {
    db.close();
  }
}

/**
 * @param {number} id
 * @param {string} [dbPath]
 * @returns {Promise<Buffer|null>}
 */
export async function readPartDrawingDimensionThumbnailPng(
  id,
  dbPath = PART_DRAWING_DIMENSION_DEFAULT_DB,
) {
  const recordId = Math.floor(Number(id) || 0);
  if (recordId <= 0) {
    return null;
  }

  const resolvedDbPath = resolvePartDrawingDimensionDbPath(String(dbPath || PART_DRAWING_DIMENSION_DEFAULT_DB));
  if (isMysqlDbPath(resolvedDbPath)) {
    return readPartDrawingDimensionThumbnailPngMysql(recordId, resolvedDbPath);
  }
  if (!partDrawingDbExists(resolvedDbPath)) {
    return null;
  }

  const { db } = await openPartDrawingDimensionDb(resolvedDbPath);
  try {
    const stmt = db.prepare(
      "SELECT thumbnail_png FROM part_drawing_dimensions WHERE id = ? AND thumbnail_png IS NOT NULL LIMIT 1",
    );
    stmt.bind([recordId]);
    if (!stmt.step()) {
      return null;
    }
    const row = stmt.get();
    stmt.free();
    const raw = row?.[0];
    if (!raw) {
      return null;
    }
    if (raw instanceof Uint8Array) {
      return Buffer.from(raw);
    }
    if (Array.isArray(raw)) {
      return Buffer.from(raw);
    }
    return null;
  } finally {
    db.close();
  }
}

/**
 * 按 id 读取记录的文件路径（用于浏览器经 chat-proxy 下载而不泄露本地绝对路径）。
 * @param {number} id
 * @param {string} [dbPath]
 * @returns {Promise<string|null>}
 */
export async function readPartDrawingDimensionFilePath(
  id,
  dbPath = PART_DRAWING_DIMENSION_DEFAULT_DB,
) {
  const recordId = Math.floor(Number(id) || 0);
  if (recordId <= 0) {
    return null;
  }

  const resolvedDbPath = resolvePartDrawingDimensionDbPath(String(dbPath || PART_DRAWING_DIMENSION_DEFAULT_DB));
  if (isMysqlDbPath(resolvedDbPath)) {
    return readPartDrawingDimensionFilePathMysql(recordId, resolvedDbPath);
  }
  if (!partDrawingDbExists(resolvedDbPath)) {
    return null;
  }

  const { db } = await openPartDrawingDimensionDb(resolvedDbPath);
  try {
    const stmt = db.prepare(
      "SELECT file_path FROM part_drawing_dimensions WHERE id = ? LIMIT 1",
    );
    stmt.bind([recordId]);
    if (!stmt.step()) {
      return null;
    }
    const row = stmt.get();
    stmt.free();
    const raw = row?.[0];
    if (!raw) {
      return null;
    }
    return String(raw);
  } finally {
    db.close();
  }
}
