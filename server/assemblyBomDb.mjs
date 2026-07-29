/**
 * 装配体 BOM 数据访问层（chat-proxy 端）。
 * 读 / 写 `bom_workflow.db`、`assembly_refresh_records.db`，并在写入前从 AppData JSON 合并
 * bom 导出历史记录（与 C# 插件写入的 AppData\\work-project-helper\\bom_export_history_latest.json 兼容）。
 *
 * 浏览器独立页（`/assembly-bom`）通过 chat-proxy 调这里，不依赖 Electron IPC 或 SW 桥。
 * 重型操作（解析 Excel）走 `syncAssemblyBomFromExcel`，写入时使用 sql.js 内存库 → 原子写回磁盘。
 */
import { createRequire } from "node:module";
import { existsSync, readdirSync, statSync, promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  hasPartDrawingDimensionThumbnailsByNames,
  readPartDrawingDimensionThumbnailPngByPartName,
} from "./partDrawingDimensionDb.mjs";
import {
  readPartThumbnailStorePngByPartName,
} from "./partThumbnailStoreDb.mjs";
import {
  hasPartThumbnailNames,
  readAssemblyThumbnailPngByPath,
} from "./thumbnailCloudDb.mjs";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, "..");

const SW_DATA_DIR = (process.env.SW_DATA_DIR ?? "E:\\my_data").trim() || "E:\\my_data";
const THUMBNAIL_DISABLE_LOCAL = process.env.THUMBNAIL_DISABLE_LOCAL !== "0";

export const BOM_WORKFLOW_DEFAULT_DB =
  process.env.BOM_WORKFLOW_DB_PATH || `${SW_DATA_DIR}\\bom_workflow.db`;
export const ASSEMBLY_REFRESH_RECORD_DEFAULT_DB =
  process.env.ASSEMBLY_REFRESH_RECORD_DB_PATH ||
  `${SW_DATA_DIR}\\assembly_refresh_records.db`;
const PLUGIN_APPDATA_SUBDIR = "work-project-helper";
const BOM_EXPORT_HISTORY_LATEST_FILENAME = "bom_export_history_latest.json";

const PRODUCTION_STATUSES = {
  sheetMetal: ["未提交", "已下料折弯", "已喷漆入库"],
  purchased: ["未提交", "已提交", "已入库"],
  pipe: ["未提交", "已提交", "已焊接", "已喷漆入库"],
};

const PRODUCTION_FINAL = {
  钣金: "已喷漆入库",
  方管: "已喷漆入库",
  外购: "已入库",
  机加: "已入库",
  喷漆: "已入库",
  装配体: "已入库",
  组合件: "已入库",
  其他: "已入库",
};

const PRODUCTION_DEFAULT = "未提交";

const CATEGORY_SORT_ORDER = [
  "钣金",
  "方管",
  "机加",
  "外购",
  "喷漆",
  "装配体",
  "组合件",
  "其他",
  "",
];

const SW_BRIDGE_URL = (process.env.SW_BRIDGE_URL || "http://127.0.0.1:8789").trim();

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

function tableColumnExists(db, tableName, columnName) {
  try {
    const res = db.exec(`PRAGMA table_info(${tableName})`);
    if (!res.length) return false;
    return res[0].values.some((row) => String(row[1] ?? "") === columnName);
  } catch {
    return false;
  }
}

/**
 * 旧库 bom_exports.id 可能不是 PRIMARY KEY，sql.js INSERT 后 id 一直为 NULL，
 * 明细却写在 last_insert_rowid() 上，导致「有写入但查不到行」。
 */
function repairBomExportsIdColumn(db) {
  try {
    db.run(`UPDATE bom_exports SET id = rowid WHERE id IS NULL OR id = 0`);
  } catch {
    /* ignore */
  }
  // 同装配体+类型只保留最大 id（避免反复同步产生重复行）
  try {
    db.run(`
      DELETE FROM bom_export_items WHERE export_id IN (
        SELECT e.id FROM bom_exports e
        WHERE e.id NOT IN (
          SELECT MAX(e2.id) FROM bom_exports e2
          GROUP BY LOWER(e2.assembly_path), LOWER(e2.export_type)
        )
      )
    `);
    db.run(`
      DELETE FROM bom_export_item_children WHERE export_id IN (
        SELECT e.id FROM bom_exports e
        WHERE e.id NOT IN (
          SELECT MAX(e2.id) FROM bom_exports e2
          GROUP BY LOWER(e2.assembly_path), LOWER(e2.export_type)
        )
      )
    `);
    db.run(`
      DELETE FROM bom_exports WHERE id NOT IN (
        SELECT MAX(e2.id) FROM bom_exports e2
        GROUP BY LOWER(e2.assembly_path), LOWER(e2.export_type)
      )
    `);
  } catch {
    /* ignore */
  }
}

/** 统一取 export 主键（兼容 id 为空的旧行） */
const BOM_EXPORT_ID_EXPR = "COALESCE(id, rowid)";

function coerceProductionStatus(categoryGroup, raw) {
  const text = String(raw ?? "").trim();
  const cat = String(categoryGroup ?? "").trim();
  let options;
  if (cat === "钣金") options = PRODUCTION_STATUSES.sheetMetal;
  else if (cat === "方管") options = PRODUCTION_STATUSES.pipe;
  else options = PRODUCTION_STATUSES.purchased;
  if (text && options.includes(text)) return text;
  return PRODUCTION_DEFAULT;
}

function categoryRank(cat) {
  const idx = CATEGORY_SORT_ORDER.findIndex((x) => x.toLowerCase() === String(cat ?? "").trim().toLowerCase());
  return idx >= 0 ? idx : CATEGORY_SORT_ORDER.length;
}

function statusRank(cat, status) {
  const c = String(cat ?? "").trim();
  let options;
  if (c === "钣金") options = PRODUCTION_STATUSES.sheetMetal;
  else if (c === "方管") options = PRODUCTION_STATUSES.pipe;
  else options = PRODUCTION_STATUSES.purchased;
  return options.indexOf(coerceProductionStatus(c, status));
}

function compareItemsByCategoryThenName(a, b) {
  const ca = categoryRank(a.categoryGroup) - categoryRank(b.categoryGroup);
  if (ca !== 0) return ca;
  const sa = statusRank(a.categoryGroup, a.productionStatus);
  const sb = statusRank(b.categoryGroup, b.productionStatus);
  if (sa !== sb) return sa - sb;
  return String(a.partName ?? "").localeCompare(String(b.partName ?? ""), "zh-CN");
}

function predictPaintBomExcelPath(assemblyPath) {
  const trimmed = String(assemblyPath ?? "").trim().replace(/[/\\]+$/, "");
  const sep = trimmed.includes("\\") ? "\\" : "/";
  const lastSep = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  const dir = lastSep >= 0 ? trimmed.slice(0, lastSep) : trimmed;
  const file = trimmed.slice(lastSep + 1).replace(/\.sldasm$/i, "") || "assembly";
  return `${dir}${sep}钣金${sep}${file}_喷漆.xlsx`;
}

function predictPaintUnitBomExcelPath(assemblyPath) {
  const trimmed = String(assemblyPath ?? "").trim().replace(/[/\\]+$/, "");
  const sep = trimmed.includes("\\") ? "\\" : "/";
  const lastSep = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  const dir = lastSep >= 0 ? trimmed.slice(0, lastSep) : trimmed;
  const file = trimmed.slice(lastSep + 1).replace(/\.sldasm$/i, "") || "assembly";
  return `${dir}${sep}钣金${sep}${file}_零件BOM.xlsx`;
}

function collectPaintBomExcelPathCandidates(assemblyPath, preferred) {
  const out = [];
  const seen = new Set();
  const push = (p) => {
    const trimmed = String(p ?? "").trim();
    const key = trimmed.toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(trimmed);
  };
  for (const p of [preferred, predictPaintUnitBomExcelPath(assemblyPath), predictPaintBomExcelPath(assemblyPath)]) {
    push(p);
  }
  // 同目录钣金文件夹里，文件名包含装配体名的 *_零件BOM.xlsx / *_喷漆.xlsx
  try {
    const asmDir = path.dirname(String(assemblyPath ?? "").trim());
    const stem = assemblyBaseName(assemblyPath).toLowerCase();
    const sheetDir = path.join(asmDir, "钣金");
    if (stem && existsSync(sheetDir)) {
      for (const name of readdirSync(sheetDir)) {
        const lower = name.toLowerCase();
        if (!lower.endsWith(".xlsx") && !lower.endsWith(".xlsm")) continue;
        if (!lower.includes(stem)) continue;
        if (!/_零件bom\./i.test(lower) && !/_喷漆\./i.test(lower)) continue;
        push(path.join(sheetDir, name));
      }
    }
  } catch {
    // ignore filesystem errors
  }
  return out;
}

/** Excel 是否比库里 exported_at 更新（判定需要重新导入） */
function isExcelNewerThanExport(excelPath, exportedAt) {
  const excel = String(excelPath ?? "").trim();
  const at = String(exportedAt ?? "").trim();
  if (!excel || !at || !existsSync(excel)) return false;
  try {
    const mtimeMs = statSync(excel).mtimeMs;
    // SQLite localtime："YYYY-MM-DD HH:mm:ss" —— 勿用 Date.parse（无时区时 Node 常当 UTC）
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(at);
    if (!m) return false;
    const exportedMs = new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
      Number(m[6]),
    ).getTime();
    if (!Number.isFinite(exportedMs)) return false;
    return mtimeMs > exportedMs + 5000;
  } catch {
    return false;
  }
}

function inferExportTypeFromExcelPath(excelPath) {
  const name = String(excelPath ?? "").trim().toLowerCase();
  if (name.includes("_零件bom.xlsx") || name.includes("_零件bom.xls")) return "喷漆单位零件BOM";
  return "喷漆";
}

/** 折叠路径中的重复反斜杠，避免写入非法 assembly_path */
function normalizeFsPath(p) {
  const s = String(p ?? "").trim();
  if (!s) return "";
  // 保留 UNC \\server\share 前缀
  if (s.startsWith("\\\\")) {
    return `\\\\${s.slice(2).replace(/\\+/g, "\\")}`;
  }
  return s.replace(/\\+/g, "\\");
}

const PAINT_BOM_EXPORT_TYPES = new Set(["喷漆单位零件BOM", "喷漆", "装配体层级表"]);

function isPaintBomExportType(exportType) {
  return PAINT_BOM_EXPORT_TYPES.has(String(exportType ?? "").trim());
}

async function readBomExportHistorySnapshot() {
  const appData =
    process.env.APPDATA || (process.env.HOME ? path.join(process.env.HOME, "AppData", "Roaming") : "");
  if (!appData) return null;
  const jsonPath = path.join(appData, PLUGIN_APPDATA_SUBDIR, BOM_EXPORT_HISTORY_LATEST_FILENAME);
  try {
    const text = await fs.readFile(jsonPath, "utf-8");
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object") return null;
    const rawEntries = Array.isArray(parsed.entries) ? parsed.entries : [];
    const entries = [];
    const seen = new Set();
    for (const raw of rawEntries) {
      if (!raw || typeof raw !== "object") continue;
      const o = raw;
      const excelPath = typeof o.excelPath === "string" ? o.excelPath.trim() : "";
      if (!excelPath) continue;
      const assemblyPath = typeof o.assemblyPath === "string" ? o.assemblyPath : "";
      const exportType = typeof o.exportType === "string" ? o.exportType : "";
      if (!isPaintBomExportType(exportType)) continue;
      const exportedAt = typeof o.exportedAt === "number" ? o.exportedAt : 0;
      const key = `${assemblyPath.trim().toLowerCase()}\0${exportType.trim().toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({ id: typeof o.id === "string" ? o.id : "", exportedAt, assemblyPath, exportType, excelPath, success: o.success !== false });
    }
    entries.sort((a, b) => b.exportedAt - a.exportedAt);
    return { updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0, entries };
  } catch {
    return null;
  }
}

function assemblyBaseName(assemblyPath) {
  const p = String(assemblyPath ?? "").trim().replace(/[/\\]+$/, "");
  const parts = p.split(/[/\\]/);
  const file = parts[parts.length - 1] ?? "";
  return file.replace(/\.sldasm$/i, "") || file || "assembly";
}

async function openDb(dbPath, label) {
  const resolved = path.resolve(String(dbPath || (label === "workflow" ? BOM_WORKFLOW_DEFAULT_DB : ASSEMBLY_REFRESH_RECORD_DEFAULT_DB)));
  let buf;
  try {
    buf = await fs.readFile(resolved);
  } catch (err) {
    const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
    if (code === "ENOENT") {
      return { db: null, dbPath: resolved, missing: true };
    }
    throw err;
  }
  if (!buf.length) return { db: null, dbPath: resolved, missing: true };
  const SQL = await loadSqlJs();
  return { db: new SQL.Database(buf), dbPath: resolved, missing: false };
}

async function persistDb(db, dbPath) {
  const data = Buffer.from(db.export());
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  await fs.writeFile(dbPath, data);
}

/**
 * 装配体列表 = assembly_refresh_records ⊕ bom_exports（取该装配体最近一次「喷漆」类导出）
 * @param {{ search?: string, limit?: number }} options
 */
export async function queryAssemblyBomList(options = {}) {
  const search = String(options.search ?? "").trim();
  const limit = Math.min(Math.max(Number(options.limit ?? 500) || 500, 1), 5000);

  const refresh = await openDb(ASSEMBLY_REFRESH_RECORD_DEFAULT_DB, "refresh");
  const workflow = await openDb(BOM_WORKFLOW_DEFAULT_DB, "workflow");
  const history = await readBomExportHistorySnapshot();

  // 从 bom_workflow.db 取每个装配体最近一次喷漆类导出
  /** @type {Map<string, any>} */
  const latestExportByAsm = new Map();
  if (workflow.db) {
    try {
      const res = workflow.db.exec(`
        SELECT id, assembly_path, export_type, excel_path, assembly_display_name, exported_at
        FROM bom_exports
        WHERE LOWER(export_type) IN ('喷漆', '喷漆单位零件bom', '装配体层级表')
        ORDER BY
          CASE LOWER(export_type)
            WHEN '喷漆单位零件bom' THEN 0
            WHEN '喷漆' THEN 1
            ELSE 2
          END,
          exported_at DESC, id DESC
      `);
      if (res.length) {
        for (const row of res[0].values) {
          const id = Number(row[0]);
          const assemblyPath = String(row[1] ?? "").trim();
          const exportType = String(row[2] ?? "").trim();
          const excelPath = String(row[3] ?? "").trim();
          const displayName = String(row[4] ?? "").trim();
          const exportedAt = String(row[5] ?? "").trim();
          if (!assemblyPath) continue;
          if (!isPaintBomExportType(exportType)) continue;
          const key = assemblyPath.toLowerCase();
          if (latestExportByAsm.has(key)) continue;
          latestExportByAsm.set(key, { id, assemblyPath, exportType, excelPath, assemblyDisplayName: displayName, exportedAt });
        }
      }
    } catch {
      // ignore
    }
  }

  // bom_export_history JSON 里可能比 bom_workflow.db 写入更快，先合并
  for (const entry of history?.entries ?? []) {
    if (!isPaintBomExportType(entry.exportType)) continue;
    const key = entry.assemblyPath.trim().toLowerCase();
    if (!key) continue;
    if (latestExportByAsm.has(key)) continue;
    latestExportByAsm.set(key, {
      id: 0,
      assemblyPath: entry.assemblyPath,
      exportType: entry.exportType,
      excelPath: entry.excelPath,
      assemblyDisplayName: assemblyBaseName(entry.assemblyPath),
      exportedAt: entry.exportedAt ? new Date(entry.exportedAt).toISOString().replace("T", " ").slice(0, 19) : "",
    });
  }

  // 装配体列表 = assembly_refresh_records ∪ bom_exports/history（导出零件/喷漆 BOM 即可出现，不必先刷新模型）
  /** @type {any[]} */
  let rows = [];
  /** @type {Set<string>} */
  const seenAsm = new Set();
  if (refresh.db) {
    try {
      // 兼容旧库无 last_refreshed_at：查询失败则回退只读 first
      let res;
      try {
        res = refresh.db.exec(`
          SELECT id, assembly_name, assembly_path, first_refreshed_at, last_refreshed_at, length(thumbnail_png)
          FROM assembly_refresh_records
          ORDER BY COALESCE(NULLIF(TRIM(last_refreshed_at), ''), first_refreshed_at) DESC, id DESC
          LIMIT ${limit}
        `);
      } catch {
        res = refresh.db.exec(`
          SELECT id, assembly_name, assembly_path, first_refreshed_at, first_refreshed_at, length(thumbnail_png)
          FROM assembly_refresh_records
          ORDER BY first_refreshed_at DESC, id DESC
          LIMIT ${limit}
        `);
      }
      if (res.length) {
        for (const row of res[0].values) {
          const rec = String(row[1] ?? "").trim();
          const asm = String(row[2] ?? "").trim();
          const firstAt = String(row[3] ?? "").trim();
          const lastAt = String(row[4] ?? "").trim() || firstAt;
          const hasThumb = Number(row[5] ?? 0) > 0;
          if (!asm) continue;
          if (search) {
            const q = search.toLowerCase();
            if (!rec.toLowerCase().includes(q) && !asm.toLowerCase().includes(q)) continue;
          }
          const key = asm.toLowerCase();
          seenAsm.add(key);
          const hist = latestExportByAsm.get(key);
          const paintExcelPath = hist?.excelPath || predictPaintUnitBomExcelPath(asm);
          rows.push({
            id: Number(row[0]),
            assemblyName: rec || assemblyBaseName(asm),
            assemblyPath: asm,
            firstRefreshedAt: firstAt,
            lastRefreshedAt: lastAt,
            hasThumbnail: hasThumb,
            paintExcelPath,
            paintExportedAt: hist?.exportedAt ? Date.parse(hist.exportedAt.replace(" ", "T")) || 0 : 0,
            paintExportType: hist?.exportType || "",
          });
        }
      }
    } catch {
      // ignore
    }
  }

  // 仅有 BOM 导出、尚未进入 refresh 库的装配体也并入列表
  for (const [key, hist] of latestExportByAsm) {
    if (seenAsm.has(key)) continue;
    if (search) {
      const q = search.toLowerCase();
      const name = (hist.assemblyDisplayName || assemblyBaseName(hist.assemblyPath)).toLowerCase();
      if (!name.includes(q) && !key.includes(q)) continue;
    }
    seenAsm.add(key);
    const stamped = hist.exportedAt || "";
    rows.push({
      id: 0,
      assemblyName: hist.assemblyDisplayName || assemblyBaseName(hist.assemblyPath),
      assemblyPath: hist.assemblyPath,
      firstRefreshedAt: stamped,
      lastRefreshedAt: stamped,
      hasThumbnail: false,
      paintExcelPath: hist.excelPath,
      paintExportedAt: hist.exportedAt ? Date.parse(hist.exportedAt.replace(" ", "T")) || 0 : 0,
      paintExportType: hist.exportType,
    });
  }

  // 优先按最近更新（refresh 库），再按 BOM 导出时间
  rows.sort((a, b) => {
    const al = String(a.lastRefreshedAt || a.firstRefreshedAt || "");
    const bl = String(b.lastRefreshedAt || b.firstRefreshedAt || "");
    if (al !== bl) return bl.localeCompare(al);
    const ae = Number(a.paintExportedAt || 0);
    const be = Number(b.paintExportedAt || 0);
    if (ae !== be) return be - ae;
    return 0;
  });
  if (rows.length > limit) {
    rows = rows.slice(0, limit);
  }

  return {
    success: true,
    message: rows.length > 0
      ? `共 ${rows.length} 个装配体`
      : "尚无装配体记录，请先导出零件/喷漆 BOM，或执行「刷新模型」",
    dbPath: BOM_WORKFLOW_DEFAULT_DB,
    rows,
  };
}

/**
 * 单个装配体的 BOM 明细：优先零件 BOM（喷漆单位零件BOM），无缓存时自动从 Excel 同步。
 * @param {{ assemblyPath: string, preferredExcelPath?: string, preferredExportType?: string, skipAutoExcelRefresh?: boolean }} options
 */
export async function queryAssemblyBomDetail(options) {
  const assemblyPath = normalizeFsPath(String(options.assemblyPath ?? "").trim());
  if (!assemblyPath) {
    return { success: false, message: "缺少 assemblyPath", source: "workflow_db", items: [], partFileRows: [] };
  }
  const preferredExportType = String(options.preferredExportType ?? "").trim();
  const skipAutoExcelRefresh = options.skipAutoExcelRefresh === true;
  const excelPaths = collectPaintBomExcelPathCandidates(assemblyPath, options.preferredExcelPath);
  // 零件 BOM 优先于喷漆（装配体 BOM 页以零件明细为主）
  const exportTypeOrderSql = preferredExportType
    ? `CASE
         WHEN LOWER(export_type) = '${preferredExportType.toLowerCase().replace(/'/g, "''")}' THEN 0
         WHEN LOWER(export_type) = '喷漆单位零件bom' THEN 1
         WHEN LOWER(export_type) = '喷漆' THEN 2
         ELSE 3 END`
    : `CASE
         WHEN LOWER(export_type) = '喷漆单位零件bom' THEN 0
         WHEN LOWER(export_type) = '喷漆' THEN 1
         ELSE 2 END`;
  const exportTypeFilterSql = `LOWER(export_type) IN ('喷漆', '喷漆单位零件bom', '装配体层级表')`;

  const { db, dbPath } = await openDb(BOM_WORKFLOW_DEFAULT_DB, "workflow");
  if (!db) {
    // 无库时尝试从 Excel 建库同步
    const synced = await tryAutoSyncAssemblyBomFromExcel({
      assemblyPath,
      excelPaths,
      preferredExportType,
      assemblyDisplayName: assemblyBaseName(assemblyPath),
    });
    if (synced?.items?.length) return synced;
    return {
      success: true,
      message: "数据库文件尚不存在；请先导出零件 BOM，或点「从 Excel 同步」",
      source: "workflow_db",
      assemblyPath,
      assemblyName: assemblyBaseName(assemblyPath),
      excelPath: excelPaths[0] ?? "",
      export: null,
      items: [],
      partFileRows: [],
      dbPath: BOM_WORKFLOW_DEFAULT_DB,
    };
  }

  try {
    const nullIdRes = db.exec(`SELECT COUNT(*) FROM bom_exports WHERE id IS NULL OR id = 0`);
    const nullIds = nullIdRes.length ? Number(nullIdRes[0].values[0][0]) || 0 : 0;
    ensureBomWorkflowSchema(db);
    if (nullIds > 0) {
      await persistDb(db, dbPath);
    }

    const key = assemblyPath.toLowerCase();
    const baseName = assemblyBaseName(assemblyPath);
    const baseKey = baseName.toLowerCase().replace(/'/g, "''");
    let exportRow = null;
    {
      const r = db.exec(
        `SELECT ${BOM_EXPORT_ID_EXPR}, assembly_path, export_type, excel_path, assembly_display_name, exported_at
         FROM bom_exports
         WHERE LOWER(assembly_path) = '${key.replace(/'/g, "''")}'
           AND ${exportTypeFilterSql}
         ORDER BY ${exportTypeOrderSql}, exported_at DESC, ${BOM_EXPORT_ID_EXPR} DESC
         LIMIT 1`,
      );
      if (r.length && r[0].values.length) {
        const row = r[0].values[0];
        exportRow = {
          id: Number(row[0]),
          assemblyPath: String(row[1] ?? ""),
          exportType: String(row[2] ?? ""),
          excelPath: String(row[3] ?? ""),
          assemblyDisplayName: String(row[4] ?? ""),
          exportedAt: String(row[5] ?? ""),
        };
      }
    }
    // 路径变了（文件夹改名）但文件名相同：按 basename / 显示名回退
    if (!exportRow && baseKey) {
      const r = db.exec(
        `SELECT ${BOM_EXPORT_ID_EXPR}, assembly_path, export_type, excel_path, assembly_display_name, exported_at
         FROM bom_exports
         WHERE ${exportTypeFilterSql}
           AND (
             LOWER(assembly_display_name) = '${baseKey}'
             OR LOWER(assembly_path) LIKE '%\\${baseKey}.sldasm'
             OR LOWER(assembly_path) LIKE '%/${baseKey}.sldasm'
           )
         ORDER BY ${exportTypeOrderSql}, exported_at DESC, ${BOM_EXPORT_ID_EXPR} DESC
         LIMIT 1`,
      );
      if (r.length && r[0].values.length) {
        const row = r[0].values[0];
        exportRow = {
          id: Number(row[0]),
          assemblyPath: String(row[1] ?? ""),
          exportType: String(row[2] ?? ""),
          excelPath: String(row[3] ?? ""),
          assemblyDisplayName: String(row[4] ?? ""),
          exportedAt: String(row[5] ?? ""),
        };
      }
    }
    if (!exportRow) {
      for (const ep of excelPaths) {
        const epKey = ep.toLowerCase().replace(/'/g, "''");
        const r = db.exec(
          `SELECT ${BOM_EXPORT_ID_EXPR}, assembly_path, export_type, excel_path, assembly_display_name, exported_at
           FROM bom_exports
           WHERE LOWER(excel_path) = '${epKey}'
           ORDER BY exported_at DESC, ${BOM_EXPORT_ID_EXPR} DESC
           LIMIT 1`,
        );
        if (r.length && r[0].values.length) {
          const row = r[0].values[0];
          exportRow = {
            id: Number(row[0]),
            assemblyPath: String(row[1] ?? ""),
            exportType: String(row[2] ?? ""),
            excelPath: String(row[3] ?? ""),
            assemblyDisplayName: String(row[4] ?? ""),
            exportedAt: String(row[5] ?? ""),
          };
          break;
        }
      }
    }

    if (exportRow) {
      const itemsRes = db.exec(
        `SELECT id, export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status,
                COALESCE(section_name, '') AS section_name
         FROM bom_export_items
         WHERE export_id = ${exportRow.id}
         ORDER BY row_index`,
      );
      const itemRows = itemsRes.length ? itemsRes[0].values : [];
      // 把库里记录的 excel 也加入候选，便于判定是否过期
      if (exportRow.excelPath) {
        const ep = exportRow.excelPath.trim();
        if (ep && !excelPaths.some((p) => p.toLowerCase() === ep.toLowerCase())) {
          excelPaths.unshift(ep);
        }
      }
      const newerExcel = skipAutoExcelRefresh
        ? null
        : excelPaths.find((p) => isExcelNewerThanExport(p, exportRow.exportedAt));
      // 旧缓存无分页 section_name：若磁盘有零件 BOM Excel，自动重同步一次以恢复分页
      const hasSection = itemRows.some((row) => String(row[10] ?? "").trim());
      let needSectionResync =
        !skipAutoExcelRefresh
        && itemRows.length > 0
        && !hasSection
        && String(exportRow.exportType ?? "").includes("零件")
        && excelPaths.some((p) => /_零件bom\.xlsx?$/i.test(p) && existsSync(p));
      // 记录的 Excel 丢了，但同名装配体另有带 section 的导出（文件夹改名）→ 改用那份
      if (!skipAutoExcelRefresh && itemRows.length > 0 && !hasSection && baseKey) {
        const alt = db.exec(
          `SELECT ${BOM_EXPORT_ID_EXPR}, assembly_path, export_type, excel_path, assembly_display_name, exported_at
           FROM bom_exports
           WHERE ${exportTypeFilterSql}
             AND ${BOM_EXPORT_ID_EXPR} != ${Number(exportRow.id) || 0}
             AND (
               LOWER(assembly_display_name) = '${baseKey}'
               OR LOWER(assembly_path) LIKE '%\\${baseKey}.sldasm'
               OR LOWER(assembly_path) LIKE '%/${baseKey}.sldasm'
             )
           ORDER BY ${exportTypeOrderSql}, exported_at DESC, ${BOM_EXPORT_ID_EXPR} DESC
           LIMIT 5`,
        );
        if (alt.length && alt[0].values.length) {
          for (const row of alt[0].values) {
            const altId = Number(row[0]);
            if (!altId) continue;
            const altItems = db.exec(
              `SELECT COUNT(*) FROM bom_export_items
               WHERE export_id = ${altId}
                 AND TRIM(COALESCE(section_name, '')) != ''`,
            );
            const withSec = altItems.length ? Number(altItems[0].values[0][0]) || 0 : 0;
            if (withSec <= 0) continue;
            exportRow = {
              id: altId,
              assemblyPath: String(row[1] ?? ""),
              exportType: String(row[2] ?? ""),
              excelPath: String(row[3] ?? ""),
              assemblyDisplayName: String(row[4] ?? ""),
              exportedAt: String(row[5] ?? ""),
            };
            const refreshed = db.exec(
              `SELECT id, export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status,
                      COALESCE(section_name, '') AS section_name
               FROM bom_export_items
               WHERE export_id = ${altId}
               ORDER BY row_index`,
            );
            if (refreshed.length && refreshed[0].values.length) {
              return await buildAssemblyBomDetailResponse({
                db,
                dbPath,
                assemblyPath,
                exportRow,
                itemRows: refreshed[0].values,
              });
            }
          }
        }
      }
      if (needSectionResync) {
        const synced = await tryAutoSyncAssemblyBomFromExcel({
          assemblyPath,
          excelPaths,
          preferredExportType: "喷漆单位零件BOM",
          assemblyDisplayName: exportRow.assemblyDisplayName || assemblyBaseName(assemblyPath),
        });
        if (synced?.items?.length) return synced;
      }
      if (itemRows.length > 0) {
        const localExcelExists = excelPaths.some((p) => existsSync(p));
        const recordedExcelMissing = exportRow.excelPath && !existsSync(exportRow.excelPath);
        // 记录路径已失效（如文件夹改名），但当前目录有 Excel → 重新同步到新路径
        if (!skipAutoExcelRefresh && recordedExcelMissing && localExcelExists) {
          const synced = await tryAutoSyncAssemblyBomFromExcel({
            assemblyPath,
            excelPaths,
            preferredExportType: preferredExportType || exportRow.exportType || "喷漆单位零件BOM",
            assemblyDisplayName: exportRow.assemblyDisplayName || assemblyBaseName(assemblyPath),
          });
          if (synced?.items?.length) return synced;
        }
        const cached = await buildAssemblyBomDetailResponse({
          db,
          dbPath,
          assemblyPath,
          exportRow,
          itemRows,
        });
        // 有旧明细时不自动覆盖（避免误解析/死循环）；仅提示 Excel 已更新
        if (newerExcel) {
          cached.message = `${cached.message} · 磁盘 Excel 已更新，请点「从 Excel 同步」刷新`;
          cached.excelStale = true;
        }
        return cached;
      }
      // 无明细 → 自动从 Excel 导入
      if (!skipAutoExcelRefresh) {
        const synced = await tryAutoSyncAssemblyBomFromExcel({
          assemblyPath,
          excelPaths: newerExcel ? [newerExcel, ...excelPaths] : excelPaths,
          preferredExportType: preferredExportType || exportRow.exportType || "喷漆单位零件BOM",
          assemblyDisplayName: exportRow.assemblyDisplayName || assemblyBaseName(assemblyPath),
        });
        if (synced?.items?.length) return synced;
      }
    }

    // 无 export / 无 items：自动从磁盘 Excel 同步（优先 _零件BOM.xlsx）
    if (!skipAutoExcelRefresh) {
      const synced = await tryAutoSyncAssemblyBomFromExcel({
        assemblyPath,
        excelPaths,
        preferredExportType: preferredExportType || exportRow?.exportType || "喷漆单位零件BOM",
        assemblyDisplayName: exportRow?.assemblyDisplayName || assemblyBaseName(assemblyPath),
      });
      if (synced?.items?.length) return synced;
    }

    const existingExcels = excelPaths.filter((p) => existsSync(p));
    return {
      success: true,
      message: existingExcels.length
        ? `数据库中尚无该装配体明细；已找到 Excel 但未能解析，可点「从 Excel 同步」：${existingExcels[0]}`
        : "数据库中尚无零件 BOM 明细；请先「导出零件BOM」，或确认钣金目录下有 *_零件BOM.xlsx",
      source: "workflow_db",
      assemblyPath,
      assemblyName: assemblyBaseName(assemblyPath),
      excelPath: excelPaths[0] ?? "",
      export: null,
      items: [],
      partFileRows: [],
      dbPath,
    };
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
      source: "workflow_db",
      assemblyPath,
      items: [],
      partFileRows: [],
    };
  }
}

async function buildAssemblyBomDetailResponse({ db, dbPath, assemblyPath, exportRow, itemRows }) {
  const childrenRes = db.exec(
    `SELECT parent_part_name, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color
     FROM bom_export_item_children
     WHERE export_id = ${exportRow.id}
     ORDER BY parent_part_name, row_index`,
  );
  /** @type {Map<string, any[]>} */
  const childrenByParent = new Map();
  if (childrenRes.length) {
    for (const row of childrenRes[0].values) {
      const parent = String(row[0] ?? "").trim();
      const child = {
        partName: String(row[2] ?? ""),
        quantity: Number(row[3] ?? 1) || 1,
        dimension: String(row[4] ?? ""),
        categoryGroup: String(row[5] ?? ""),
        paintStatus: String(row[6] ?? ""),
        paintColor: String(row[7] ?? ""),
      };
      if (!childrenByParent.has(parent)) childrenByParent.set(parent, []);
      childrenByParent.get(parent).push(child);
    }
  }

  const logRes = db.exec(
    `SELECT part_name, category_group, production_status, changed_at
     FROM bom_export_item_status_log
     WHERE export_id = ${exportRow.id}
     ORDER BY changed_at DESC, id DESC
     LIMIT 200`,
  );
  /** @type {Map<string, any[]>} */
  const logByPart = new Map();
  if (logRes.length) {
    for (const row of logRes[0].values) {
      const partName = String(row[0] ?? "").trim();
      const categoryGroup = String(row[1] ?? "").trim();
      const key = `${partName}\0${categoryGroup}`;
      if (!logByPart.has(key)) logByPart.set(key, []);
      logByPart.get(key).push({
        productionStatus: String(row[2] ?? ""),
        changedAt: String(row[3] ?? ""),
      });
    }
  }

  const items = itemRows.map((row) => {
    const id = Number(row[0]);
    const partName = String(row[3] ?? "");
    const categoryGroup = String(row[6] ?? "");
    const sectionName = String(row[10] ?? "").trim();
    const children = childrenByParent.get(partName) ?? [];
    return {
      id,
      exportId: Number(row[1]),
      rowIndex: Number(row[2]),
      partName,
      quantity: Number(row[4] ?? 1) || 1,
      dimension: String(row[5] ?? ""),
      categoryGroup,
      paintStatus: String(row[7] ?? ""),
      paintColor: String(row[8] ?? ""),
      productionStatus: String(row[9] ?? "") || PRODUCTION_DEFAULT,
      sectionName,
      children,
      childCount: children.length,
      statusHistory: logByPart.get(`${partName}\0${categoryGroup}`) ?? [],
    };
  });
  // 分页内排序；目录页保持原顺序
  const bySection = new Map();
  for (const it of items) {
    const sec = it.sectionName || "全部";
    if (!bySection.has(sec)) bySection.set(sec, []);
    bySection.get(sec).push(it);
  }
  for (const [sec, list] of bySection) {
    if (sec !== "目录") list.sort(compareItemsByCategoryThenName);
  }
  /** @type {{ name: string, items: any[] }[]} */
  const pages = [];
  if (bySection.has("目录")) {
    pages.push({ name: "目录", items: bySection.get("目录") });
    bySection.delete("目录");
  }
  for (const [sec, list] of bySection) {
    pages.push({ name: sec, items: list });
  }
  if (pages.length === 0 && items.length) {
    pages.push({ name: "全部", items });
  }
  await annotateBomItemsWithThumbnails(items);

  const typeLabel = exportRow.exportType === "喷漆单位零件BOM" ? "零件 BOM" : exportRow.exportType;
  const pageHint = pages.length > 1 ? `，${pages.length} 页` : "";
  return {
    success: true,
    message: `共 ${items.length} 条 ${typeLabel} 明细${pageHint}（来自 ${exportRow.excelPath}）`,
    source: "workflow_db",
    assemblyPath,
    assemblyName: exportRow.assemblyDisplayName || assemblyBaseName(assemblyPath),
    excelPath: exportRow.excelPath,
    export: {
      id: exportRow.id,
      assemblyPath: exportRow.assemblyPath,
      exportType: exportRow.exportType,
      excelPath: exportRow.excelPath,
      assemblyDisplayName: exportRow.assemblyDisplayName,
      exportedAt: exportRow.exportedAt,
    },
    items,
    pages,
    partFileRows: [],
    dbPath,
  };
}

/** 详情无缓存时：按候选 Excel 自动同步（按 preferredExportType 优先对应文件） */
async function tryAutoSyncAssemblyBomFromExcel(options) {
  const assemblyPath = String(options.assemblyPath ?? "").trim();
  const excelPaths = Array.isArray(options.excelPaths) ? options.excelPaths : [];
  const preferredExportType = String(options.preferredExportType ?? "").trim();
  const assemblyDisplayName = String(options.assemblyDisplayName ?? "").trim();
  if (!assemblyPath || !excelPaths.length) return null;

  const preferPart = preferredExportType !== "喷漆";
  const ordered = [...excelPaths];
  ordered.sort((a, b) => {
    const score = (p) => {
      if (/_零件bom\.xlsx?$/i.test(p)) return preferPart ? 0 : 2;
      if (/_喷漆\.xlsx?$/i.test(p)) return preferPart ? 2 : 0;
      return 1;
    };
    return score(a) - score(b);
  });

  for (const excelPath of ordered) {
    if (!excelPath || !existsSync(excelPath)) continue;
    const inferred = inferExportTypeFromExcelPath(excelPath);
    if (preferPart && inferred !== "喷漆单位零件BOM") continue;
    if (!preferPart && inferred === "喷漆单位零件BOM") continue;
    const exportType = preferredExportType || inferred;
    const synced = await syncAssemblyBomFromExcel({
      assemblyPath,
      excelPath,
      exportType,
      assemblyDisplayName: assemblyDisplayName || assemblyBaseName(assemblyPath),
    });
    if (synced?.success && Array.isArray(synced.items) && synced.items.length > 0) {
      const label = exportType === "喷漆" ? "喷漆 BOM" : "零件 BOM";
      synced.message = `已自动从 Excel 导入 ${synced.items.length} 条${label}明细`;
      return synced;
    }
  }
  return null;
}

/**
 * 从磁盘 Excel 解析并写入 bom_workflow.db（覆盖原 exportId 的 items / children）。
 * @param {{ assemblyPath: string, excelPath: string, exportType?: string, assemblyDisplayName?: string }} options
 */
export async function syncAssemblyBomFromExcel(options) {
  const assemblyPath = normalizeFsPath(String(options.assemblyPath ?? "").trim());
  const excelPath = normalizeFsPath(String(options.excelPath ?? "").trim());
  if (!assemblyPath || !excelPath) {
    return { success: false, message: "缺少 assemblyPath 或 excelPath", items: [] };
  }
  if (!existsSync(excelPath)) {
    return { success: false, message: `Excel 不存在：${excelPath}`, items: [] };
  }
  const exportType = String(options.exportType ?? inferExportTypeFromExcelPath(excelPath)).trim() || "喷漆";
  const assemblyDisplayName = String(options.assemblyDisplayName ?? assemblyBaseName(assemblyPath)).trim();

  // 1) 读 Excel（跳过「目录」等无零件号表头的 sheet；多整机时合并各明细 sheet）
  let parsed;
  try {
    const ExcelJS = require("exceljs");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(excelPath);
    if (!wb.worksheets.length) {
      return { success: false, message: `Excel 无工作表：${excelPath}`, items: [] };
    }
    /** @type {{ assemblyDisplayName: string, headerRowIndex: number, rows: any[] }} */
    parsed = { assemblyDisplayName: "", headerRowIndex: -1, rows: [] };
    let sheetOrder = 0;
    for (const ws of wb.worksheets) {
      const matrix = [];
      ws.eachRow({ includeEmpty: false }, (row) => {
        const arr = [];
        // 按列号填充，避免缩略图空列导致「零件号」错位
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          while (arr.length < colNumber - 1) arr.push("");
          arr[colNumber - 1] = cell.text == null ? "" : String(cell.text);
        });
        matrix.push(arr);
      });
      const one = parseBomExcelMatrix(matrix, exportType);
      if (!one.rows.length) continue;
      if (!parsed.assemblyDisplayName && one.assemblyDisplayName) {
        parsed.assemblyDisplayName = one.assemblyDisplayName;
      }
      if (parsed.headerRowIndex < 0) parsed.headerRowIndex = one.headerRowIndex;
      const sectionName =
        one.kind === "目录"
          ? "目录"
          : (String(ws.name ?? "").trim()
            || String(one.assemblyDisplayName ?? "").replace(/\s+\d+套$/, "").trim()
            || `页${sheetOrder + 1}`);
      sheetOrder += 1;
      for (const row of one.rows) {
        parsed.rows.push({
          ...row,
          sectionName,
          // 目录页不按零件名合并；明细页同 sheet 内同名合并数量
        });
      }
    }
    // 同 section 内按零件+类别合并数量（目录页不合并不同行）
    /** @type {Map<string, any>} */
    const mergedByKey = new Map();
    for (const row of parsed.rows) {
      const section = String(row.sectionName ?? "").trim() || "全部";
      if (section === "目录") {
        const key = `目录\0${row.partName}\0${mergedByKey.size}`;
        mergedByKey.set(key, { ...row, sectionName: section });
        continue;
      }
      const key = `${section}\0${String(row.partName ?? "").trim().toLowerCase()}\0${String(row.categoryGroup ?? "").trim().toLowerCase()}`;
      const prev = mergedByKey.get(key);
      if (!prev) {
        mergedByKey.set(key, { ...row, sectionName: section });
      } else {
        prev.quantity = (Number(prev.quantity) || 0) + (Number(row.quantity) || 0);
      }
    }
    parsed.rows = [...mergedByKey.values()];
  } catch (err) {
    return { success: false, message: `Excel 解析失败：${err instanceof Error ? err.message : String(err)}`, items: [] };
  }

  if (!parsed.rows.length) {
    return { success: false, message: `Excel 未解析到零件行（请确认含「零件号」明细表，而非仅目录页）：${excelPath}`, items: [] };
  }

  // 2) 写 bom_workflow.db（库不存在则新建）
  let { db, dbPath } = await openDb(BOM_WORKFLOW_DEFAULT_DB, "workflow");
  if (!db) {
    const SQL = await loadSqlJs();
    db = new SQL.Database();
    ensureBomWorkflowSchema(db);
  }

  try {
    ensureBomWorkflowSchema(db);

    const excelKey = excelPath.toLowerCase().replace(/'/g, "''");
    const asmKey = assemblyPath.toLowerCase().replace(/'/g, "''");
    const typeKey = exportType.toLowerCase().replace(/'/g, "''");

    // 找到现有 export（先按 excel_path 找，再按 assembly_path + export_type）
    let exportId = 0;
    const findRes = db.exec(
      `SELECT ${BOM_EXPORT_ID_EXPR} FROM bom_exports
       WHERE LOWER(excel_path) = '${excelKey}'
          OR (LOWER(assembly_path) = '${asmKey}' AND LOWER(export_type) = '${typeKey}')
       ORDER BY exported_at DESC, ${BOM_EXPORT_ID_EXPR} DESC
       LIMIT 1`,
    );
    if (findRes.length && findRes[0].values.length) {
      exportId = Number(findRes[0].values[0][0]) || 0;
    }

    db.run("BEGIN");
    if (exportId > 0) {
      db.run(
        `UPDATE bom_exports SET id = ?, assembly_path = ?, export_type = ?, excel_path = ?, assembly_display_name = ?, exported_at = datetime('now','localtime')
         WHERE ${BOM_EXPORT_ID_EXPR} = ?`,
        [exportId, assemblyPath, exportType, excelPath, assemblyDisplayName, exportId],
      );
    } else {
      const nextIdRes = db.exec(`SELECT IFNULL(MAX(${BOM_EXPORT_ID_EXPR}), 0) + 1 FROM bom_exports`);
      exportId = nextIdRes.length ? Number(nextIdRes[0].values[0][0]) || 1 : 1;
      db.run(
        `INSERT INTO bom_exports (id, assembly_path, export_type, excel_path, assembly_display_name, exported_at)
         VALUES (?, ?, ?, ?, ?, datetime('now','localtime'))`,
        [exportId, assemblyPath, exportType, excelPath, assemblyDisplayName],
      );
    }

    if (!(exportId > 0)) {
      db.run("ROLLBACK");
      return { success: false, message: "写入 bom_exports 失败：无法分配 id", items: [] };
    }

    // 保留 production_status
    const preserved = new Map();
    {
      const r = db.exec(`SELECT part_name, category_group, production_status FROM bom_export_items WHERE export_id = ${exportId}`);
      if (r.length) {
        for (const row of r[0].values) {
          preserved.set(`${String(row[0] ?? "").trim().toLowerCase()}\0${String(row[1] ?? "").trim().toLowerCase()}`, String(row[2] ?? ""));
        }
      }
      db.run(`DELETE FROM bom_export_item_children WHERE export_id = ?`, [exportId]);
      db.run(`DELETE FROM bom_export_items WHERE export_id = ?`, [exportId]);
    }

    // 插入 items
    let rowIndex = 0;
    for (const row of parsed.rows) {
      const partName = row.partName;
      const cat = row.categoryGroup;
      const key = `${partName.trim().toLowerCase()}\0${cat.trim().toLowerCase()}`;
      const status = preserved.get(key) || coerceProductionStatus(cat, PRODUCTION_DEFAULT);
      db.run(
        `INSERT INTO bom_export_items (export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status, section_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          exportId,
          rowIndex,
          partName,
          row.quantity,
          row.dimension,
          cat,
          row.paintStatus,
          row.paintColor,
          status,
          String(row.sectionName ?? "").trim(),
        ],
      );
      rowIndex++;
    }

    db.run("COMMIT");
    await persistDb(db, dbPath);
  } catch (err) {
    try { db.run("ROLLBACK"); } catch { /* ignore */ }
    return { success: false, message: `写入 bom_workflow.db 失败：${err instanceof Error ? err.message : String(err)}`, items: [] };
  }

  return await queryAssemblyBomDetail({
    assemblyPath,
    preferredExcelPath: excelPath,
    preferredExportType: exportType,
    skipAutoExcelRefresh: true,
  });
}

function ensureBomWorkflowSchema(db) {
  // 表若不存在则建空表（与 C# 实现对齐）
  db.run(`
    CREATE TABLE IF NOT EXISTS bom_exports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assembly_path TEXT NOT NULL,
      export_type TEXT NOT NULL,
      excel_path TEXT NOT NULL,
      assembly_display_name TEXT,
      exported_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_be_excel_path ON bom_exports(excel_path);
    CREATE TABLE IF NOT EXISTS bom_export_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      export_id INTEGER NOT NULL,
      row_index INTEGER NOT NULL,
      part_name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      dimension TEXT,
      category_group TEXT NOT NULL DEFAULT '',
      paint_status TEXT,
      paint_color TEXT,
      production_status TEXT NOT NULL DEFAULT '未提交',
      UNIQUE(export_id, row_index)
    );
    CREATE INDEX IF NOT EXISTS idx_bei_export_id ON bom_export_items(export_id);
    CREATE TABLE IF NOT EXISTS bom_export_item_children (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      export_id INTEGER NOT NULL,
      parent_part_name TEXT NOT NULL,
      row_index INTEGER NOT NULL DEFAULT 0,
      part_name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      dimension TEXT,
      category_group TEXT NOT NULL DEFAULT '',
      paint_status TEXT,
      paint_color TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_beic_export_parent ON bom_export_item_children(export_id, parent_part_name);
    CREATE TABLE IF NOT EXISTS bom_export_item_status_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      export_id INTEGER NOT NULL,
      part_name TEXT NOT NULL,
      category_group TEXT NOT NULL,
      production_status TEXT NOT NULL,
      changed_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_beisl_export_part ON bom_export_item_status_log(export_id, part_name, category_group);
  `);
  repairBomExportsIdColumn(db);
  if (!tableColumnExists(db, "bom_export_items", "production_status")) {
    try { db.run(`ALTER TABLE bom_export_items ADD COLUMN production_status TEXT NOT NULL DEFAULT '未提交'`); } catch { /* ignore */ }
  }
  if (!tableColumnExists(db, "bom_export_items", "section_name")) {
    try { db.run(`ALTER TABLE bom_export_items ADD COLUMN section_name TEXT NOT NULL DEFAULT ''`); } catch { /* ignore */ }
  }
}

export async function readAssemblyBomThumbnailPng(recordId, options = {}) {
  const id = Math.floor(Number(recordId) || 0);
  const assemblyPath = String(options?.assemblyPath ?? "").trim();
  if (id <= 0) return null;

  // 1) 优先读本机 assembly_refresh_records.db（列表 id 即本地主键；含 thumbnail_png）
  let fallbackAssemblyPath = "";
  const { db } = await openDb(ASSEMBLY_REFRESH_RECORD_DEFAULT_DB, "refresh");
  if (db) {
    try {
      const r = db.exec(`SELECT thumbnail_png, assembly_path FROM assembly_refresh_records WHERE id = ${id}`);
      if (r.length && r[0].values.length) {
        const blob = r[0].values[0][0];
        fallbackAssemblyPath = String(r[0].values[0][1] ?? "").trim();
        if (blob != null) {
          if (Buffer.isBuffer(blob) && blob.length > 0) return blob;
          if (blob instanceof Uint8Array && blob.length > 0) return Buffer.from(blob);
        }
      }
    } catch {
      // fall through
    }
  }

  // 2) 公网缓存兜底
  const pathToQuery = assemblyPath || fallbackAssemblyPath;
  if (pathToQuery) {
    try {
      const fromCloud = await readAssemblyThumbnailPngByPath(pathToQuery);
      if (fromCloud && fromCloud.length > 0) return fromCloud;
    } catch {
      // fall through
    }
  }
  return null;
}

/**
 * 读 BOM 明细中每行零件的缩略图信息；不影响排版与状态。
 * 优先查 part_drawing_dimensions（带出图/钣金等关联数据），未命中再回退到 part_thumbnails。
 * 失败时不影响 items，缩略图字段留空。
 */
export async function annotateBomItemsWithThumbnails(items) {
  if (!Array.isArray(items) || items.length === 0) return;

  const names = new Set();
  for (const it of items) {
    const mainName = String(it?.partName ?? "").trim();
    if (mainName) names.add(mainName);
    if (Array.isArray(it?.children)) {
      for (const child of it.children) {
        const cn = String(child?.partName ?? "").trim();
        if (cn) names.add(cn);
      }
    }
  }
  const partNames = [...names];
  if (!partNames.length) return;

  // 1) 公网缓存优先命中
  /** @type {Map<string, { id: number }>} */
  let cloudDrawingMap = new Map();
  try {
    cloudDrawingMap = await hasPartDrawingDimensionThumbnailsByNames({
      partNames,
      dbPath: "mysql://public",
    });
  } catch {
    cloudDrawingMap = new Map();
  }

  /** @type {Set<string>} */
  let cloudThumbnailNames = new Set();
  try {
    cloudThumbnailNames = await hasPartThumbnailNames(partNames);
  } catch {
    cloudThumbnailNames = new Set();
  }

  // 2) 本地库始终查（装配体 BOM 页主要在本机看图；不再被 THUMBNAIL_DISABLE_LOCAL 挡住）
  /** @type {Map<string, { id: number }>} */
  let localDrawingMap = new Map();
  try {
    localDrawingMap = await hasPartDrawingDimensionThumbnailsByNames({ partNames });
  } catch {
    localDrawingMap = new Map();
  }

  for (const it of items) {
    const mainName = String(it?.partName ?? "").trim();
    const key = mainName.toLowerCase();
    const localHit = localDrawingMap.get(key);
    const cloudHit = cloudDrawingMap.get(key);
    if (localHit) {
      it.hasThumbnail = true;
      it.thumbnailRecordId = localHit.id;
      it.thumbnailSource = "part_drawing_dimensions";
    } else if (cloudHit || cloudThumbnailNames.has(key)) {
      it.hasThumbnail = true;
      it.thumbnailRecordId = null;
      it.thumbnailSource = cloudHit ? "part_drawing_dimensions_cloud" : "part_thumbnails_cloud";
    } else {
      // 仍标记可尝试按名拉取（本地 part_thumbnails / 模糊名），前端走 URL，404 再占位
      it.hasThumbnail = true;
      it.thumbnailRecordId = null;
      it.thumbnailSource = "name_lookup";
    }
  }
}

/** 单条明细缩略图读取（前端无 recordId 时按 partName 查询）。公网优先，本地兜底（受 THUMBNAIL_DISABLE_LOCAL 控制）。 */
export async function readAssemblyBomItemThumbnailPng({ partName, partPath }) {
  const trimmedName = String(partName ?? "").trim();
  const trimmedPath = String(partPath ?? "").trim();
  if (!trimmedName && !trimmedPath) return null;

  // 1) 公网 part_drawing_dimensions
  try {
    const fromDrawing = await readPartDrawingDimensionThumbnailPngByPartName({
      partName: trimmedName,
      partPath: trimmedPath,
      dbPath: "mysql://public",
    });
    if (fromDrawing?.png) return fromDrawing.png;
  } catch {
    // fall through
  }

  // 2) 公网 part_thumbnails（其内部默认已禁用本地，仅当 THUMBNAIL_DISABLE_LOCAL=0 时本地兜底）
  try {
    const fromStore = await readPartThumbnailStorePngByPartName({
      partName: trimmedName,
      partPath: trimmedPath,
    });
    if (fromStore) return fromStore;
  } catch {
    // fall through
  }

  // 3) 本地 part_drawing_dimensions（装配体 BOM 页始终尝试本地）
  try {
    const fromDrawingLocal = await readPartDrawingDimensionThumbnailPngByPartName({
      partName: trimmedName,
      partPath: trimmedPath,
    });
    if (fromDrawingLocal?.png) return fromDrawingLocal.png;
  } catch {
    // fall through
  }

  // 4) 本地 part_thumbnails（整机装配体缩略图在此；BOM 页强制可读，不受 THUMBNAIL_DISABLE_LOCAL 挡）
  try {
    const fromStoreLocal = await readPartThumbnailStorePngByPartName({
      partName: trimmedName,
      partPath: trimmedPath,
      forceLocal: true,
    });
    if (fromStoreLocal) return fromStoreLocal;
  } catch {
    // fall through
  }

  // 5) 本地 assembly_refresh_records（按装配体名 / 路径 basename）
  try {
    const fromAsm = await readAssemblyRefreshThumbnailPngByName(trimmedName);
    if (fromAsm) return fromAsm;
  } catch {
    // fall through
  }

  return null;
}

/** 从 assembly_refresh_records 按装配体名取缩略图（目录整机常用） */
async function readAssemblyRefreshThumbnailPngByName(assemblyName) {
  const name = String(assemblyName ?? "").trim();
  if (!name) return null;
  const { db } = await openDb(ASSEMBLY_REFRESH_RECORD_DEFAULT_DB, "refresh");
  if (!db) return null;
  try {
    const esc = name.replace(/'/g, "''");
    const r = db.exec(
      `SELECT thumbnail_png FROM assembly_refresh_records
       WHERE thumbnail_png IS NOT NULL AND length(thumbnail_png) > 0
         AND (
           assembly_name = '${esc}' COLLATE NOCASE
           OR assembly_path LIKE '%\\${esc}.sldasm' COLLATE NOCASE
           OR assembly_path LIKE '%/${esc}.sldasm' COLLATE NOCASE
           OR assembly_path LIKE '%\\${esc}\\%' COLLATE NOCASE
         )
       ORDER BY
         CASE WHEN assembly_name = '${esc}' COLLATE NOCASE THEN 0 ELSE 1 END,
         CASE WHEN assembly_path LIKE '%\\${esc}.sldasm' COLLATE NOCASE THEN 0 ELSE 1 END,
         id DESC
       LIMIT 1`,
    );
    if (!r.length || !r[0].values.length) return null;
    const raw = r[0].values[0][0];
    if (raw instanceof Uint8Array) return Buffer.from(raw);
    if (Array.isArray(raw)) return Buffer.from(raw);
    return null;
  } finally {
    db.close();
  }
}

/* ===== 与 src/bomExcelImport.ts 对齐的纯 JS 解析 ===== */
function normalizeHeader(cell) {
  return String(cell ?? "").trim().replace(/\s+/g, "");
}
function isPartNameHeader(cell) {
  const h = normalizeHeader(cell);
  return h === "零件号" || h === "零件名称" || h === "零件名";
}
function findHeaderRowIndex(matrix) {
  const limit = Math.min(matrix.length, 8);
  for (let i = 0; i < limit; i++) {
    const row = matrix[i] ?? [];
    if (row.some((c) => isPartNameHeader(c))) return i;
  }
  return 0;
}
function columnIndex(headers, candidates) {
  for (let i = 0; i < headers.length; i++) {
    const h = normalizeHeader(headers[i] ?? "");
    for (const c of candidates) {
      const cc = normalizeHeader(c);
      if (h === cc || (cc && h.includes(cc))) return i;
    }
  }
  return -1;
}
function parseQuantity(text) {
  const n = Math.floor(Number(String(text ?? "").trim()));
  return Number.isFinite(n) && n > 0 ? n : 1;
}
function cellAt(row, index) {
  if (index < 0) return "";
  return String(row[index] ?? "").trim();
}
function mapExcelCategoryToGroup(raw, exportType) {
  const t = String(raw ?? "").trim();
  if (t) {
    if (t.includes("钣金")) return "钣金";
    if (t.includes("管件") || t.includes("方管")) return "方管";
    if (t.includes("机加")) return "机加";
    if (t.includes("外购")) return "外购";
    if (t.includes("组合") || t.includes("装配")) return "装配体";
    return t;
  }
  const et = String(exportType ?? "").trim();
  if (et === "喷漆" || et === "装配体层级表") return "喷漆";
  if (et.includes("钣金")) return "钣金";
  if (et.includes("管件") || et.includes("方管")) return "方管";
  if (et.includes("机加")) return "机加";
  return "其他";
}
function parseBomExcelMatrix(matrix, exportType) {
  if (!matrix.length) return { assemblyDisplayName: "", headerRowIndex: -1, rows: [], kind: "empty" };
  // 目录页：序号 | 整机名称 | 缩略图 | 套数
  const toc = parseDirectorySheetMatrix(matrix);
  if (toc.rows.length) return toc;

  const headerRowIndex = findHeaderRowIndex(matrix);
  const headers = matrix[headerRowIndex] ?? [];
  const partCol = columnIndex(headers, ["零件号", "零件名称", "零件名"]);
  // 无零件号表头直接跳过
  if (partCol < 0) {
    return { assemblyDisplayName: "", headerRowIndex: -1, rows: [], kind: "empty" };
  }
  const qtyCol = columnIndex(headers, ["数量", "总数"]);
  const dimCol = columnIndex(headers, ["尺寸", "规格尺寸", "展开尺寸"]);
  const catCol = columnIndex(headers, ["类别", "生产类型"]);
  const paintStatusCol = columnIndex(headers, ["喷漆/非喷漆", "喷漆状态"]);
  const paintColorCol = columnIndex(headers, ["喷漆颜色", "颜色"]);
  let assemblyDisplayName = "";
  if (headerRowIndex > 0) {
    const titleRow = matrix[headerRowIndex - 1] ?? [];
    assemblyDisplayName = cellAt(titleRow, 0) || titleRow.find((c) => String(c ?? "").trim()) || "";
  }
  const rows = [];
  for (let r = headerRowIndex + 1; r < matrix.length; r++) {
    const row = matrix[r] ?? [];
    if (row.every((c) => !String(c ?? "").trim())) continue;
    const partName = cellAt(row, partCol);
    if (!partName || isPartNameHeader(partName)) continue;
    if (partName === "返回目录") continue;
    rows.push({
      partName,
      quantity: qtyCol >= 0 ? parseQuantity(cellAt(row, qtyCol)) : parseQuantity(cellAt(row, 2)),
      dimension: dimCol >= 0 ? cellAt(row, dimCol) : "",
      categoryGroup: mapExcelCategoryToGroup(catCol >= 0 ? cellAt(row, catCol) : "", exportType),
      paintStatus: paintStatusCol >= 0 ? cellAt(row, paintStatusCol) : "",
      paintColor: paintColorCol >= 0 ? cellAt(row, paintColorCol) : "",
    });
  }
  return { assemblyDisplayName, headerRowIndex, rows, kind: "parts" };
}

/** 解析零件 BOM「目录」页 */
function parseDirectorySheetMatrix(matrix) {
  const limit = Math.min(matrix.length, 8);
  let headerRowIndex = -1;
  for (let i = 0; i < limit; i++) {
    const row = matrix[i] ?? [];
    const headers = row.map((c) => normalizeHeader(c));
    const hasName = headers.some((h) => h === "整机名称" || h === "整机名" || h === "名称");
    const hasIndex = headers.some((h) => h === "序号");
    const hasSuite = headers.some((h) => h === "套数" || h === "数量");
    if (hasName && (hasIndex || hasSuite)) {
      headerRowIndex = i;
      break;
    }
  }
  if (headerRowIndex < 0) {
    return { assemblyDisplayName: "", headerRowIndex: -1, rows: [], kind: "empty" };
  }
  const headers = matrix[headerRowIndex] ?? [];
  const nameCol = columnIndex(headers, ["整机名称", "整机名", "名称"]);
  const qtyCol = columnIndex(headers, ["套数", "数量"]);
  if (nameCol < 0) {
    return { assemblyDisplayName: "", headerRowIndex: -1, rows: [], kind: "empty" };
  }
  let assemblyDisplayName = "";
  if (headerRowIndex > 0) {
    const titleRow = matrix[headerRowIndex - 1] ?? [];
    assemblyDisplayName = cellAt(titleRow, 0) || "";
  }
  const rows = [];
  for (let r = headerRowIndex + 1; r < matrix.length; r++) {
    const row = matrix[r] ?? [];
    const partName = cellAt(row, nameCol);
    if (!partName || partName === "整机名称") continue;
    rows.push({
      partName,
      quantity: qtyCol >= 0 ? parseQuantity(cellAt(row, qtyCol)) : 1,
      dimension: "",
      categoryGroup: "目录",
      paintStatus: "",
      paintColor: "",
    });
  }
  return { assemblyDisplayName, headerRowIndex, rows, kind: "目录" };
}

// =====================================================================
// 喷漆 BOM 纯数据库直算（不依赖 SolidWorks 插件 1045）
// 数据源：
//   - part_assembly_membership.db（assembly_registry + part_assembly_members）
//   - part_drawing_dimensions.db（category / is_painted / is_stainless / paint_color / spec_dimension / quantity）
//   - painted_parts_vector.db（向量库标注的喷漆件）
//   - bom_workflow.db（SW 1045 之前的 cached items，用于补充子装配体本身）
// 喷漆件判定规则（对齐 asm2bom.cs BuildPaintedDescendantBomRowsFromTree 简化版）：
//   - 钣金件 + 非不锈钢 → 默认入；is_stainless=1 → 需向量库标注
//   - 方管 / 机加 / 外购 / 装配体 / 喷漆 / 组合件 → 需向量库标注
//   - "其他" → 不入
// 子装配体：递归下钻已被采集的内部成员；未找到子件时按 1045 规则用自身 pdd 判定。
// 输出 Excel 4 列：零件号 | 缩略图 | 数量 | 喷漆颜色（与 SW 1045 一致）。
// =====================================================================

const PAINT_BOM_PDD_DEFAULT_DB =
  process.env.PART_DRAWING_DIMENSIONS_DB_PATH || `${SW_DATA_DIR}\\part_drawing_dimensions.db`;
const PAINT_BOM_PAM_DEFAULT_DB =
  process.env.PART_ASSEMBLY_MEMBERSHIP_DB_PATH || `${SW_DATA_DIR}\\part_assembly_membership.db`;
const PAINT_BOM_PPV_DEFAULT_DB =
  process.env.PAINTED_PARTS_VECTOR_DB_PATH || `${SW_DATA_DIR}\\painted_parts_vector.db`;

const PAINT_BOM_CATEGORY_MAP = new Map([
  ["钣金件", "钣金"],
  ["管件", "方管"],
  ["机加件", "机加"],
  ["外购件", "外购"],
  ["组合件", "组合件"],
  ["装配体", "装配体"],
  ["喷漆", "喷漆"],
  ["其他", "其他"],
]);

async function openSqliteReadonly(dbPath) {
  const resolved = path.resolve(String(dbPath || ""));
  if (!existsSync(resolved)) return { db: null, dbPath: resolved };
  let buf;
  try { buf = await fs.readFile(resolved); } catch { return { db: null, dbPath: resolved }; }
  if (!buf.length) return { db: null, dbPath: resolved };
  const SQL = await loadSqlJs();
  return { db: new SQL.Database(buf), dbPath: resolved };
}

async function openSqliteReadWrite(dbPath) {
  const resolved = path.resolve(String(dbPath || ""));
  if (!existsSync(resolved)) {
    // 文件不存在则建空库
    const SQL = await loadSqlJs();
    return { db: new SQL.Database(), dbPath: resolved };
  }
  let buf;
  try { buf = await fs.readFile(resolved); } catch { buf = null; }
  const SQL = await loadSqlJs();
  return { db: buf && buf.length ? new SQL.Database(buf) : new SQL.Database(), dbPath: resolved };
}

async function persistSqlite(db, dbPath) {
  const data = Buffer.from(db.export());
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  await fs.writeFile(dbPath, data);
}

/** 加载 painted_parts 索引：document_name / file_path → paint_color */
async function loadPaintedPartsIndex(dbPath = PAINT_BOM_PPV_DEFAULT_DB) {
  const out = { byName: new Map(), byPath: new Map() };
  const { db } = await openSqliteReadonly(dbPath);
  if (!db) return out;
  try {
    const r = db.exec("SELECT document_name, file_path, paint_color FROM painted_parts");
    if (r.length) {
      for (const v of r[0].values) {
        const name = String(v[0] ?? "").trim();
        const fp = String(v[1] ?? "").trim();
        const color = String(v[2] ?? "").trim();
        if (name) out.byName.set(name.toLowerCase(), color);
        if (fp) out.byPath.set(fp.toLowerCase(), color);
      }
    }
  } catch { /* table missing */ }
  db.close();
  return out;
}

/** 加载 pdd 索引：part_name(小写) → pdd row */
async function loadPddIndex(dbPath = PAINT_BOM_PDD_DEFAULT_DB) {
  const m = new Map();
  const { db } = await openSqliteReadonly(dbPath);
  if (!db) return m;
  try {
    const r = db.exec(
      "SELECT part_name, part_path, category, is_stainless, is_painted, paint_color, spec_dimension, unfolded_dimension, quantity FROM part_drawing_dimensions"
    );
    if (r.length) for (const v of r[0].values) {
      const name = String(v[0] ?? "").trim();
      if (!name) continue;
      m.set(name.toLowerCase(), {
        part_name: name,
        part_path: String(v[1] ?? "").trim(),
        category: String(v[2] ?? "").trim(),
        is_stainless: Number(v[3] ?? 0) === 1,
        is_painted: Number(v[4] ?? 0) === 1,
        paint_color: String(v[5] ?? "").trim(),
        spec_dimension: String(v[6] ?? "").trim(),
        unfolded_dimension: String(v[7] ?? "").trim(),
        quantity: Number(v[8] ?? 1) || 1,
      });
    }
  } catch { /* table missing */ }
  db.close();
  return m;
}

/** 加载 pam 索引：assembly_path(小写) → [{part_name, part_path}]，并返回 subAsmRegistry（name→path） */
async function loadPamIndexes(dbPath = PAINT_BOM_PAM_DEFAULT_DB) {
  const members = new Map();
  const subAsmRegistry = new Map();
  const { db } = await openSqliteReadonly(dbPath);
  if (!db) return { members, subAsmRegistry };
  try {
    const r = db.exec("SELECT assembly_path, part_name, part_path FROM part_assembly_members");
    if (r.length) for (const v of r[0].values) {
      const ap = String(v[0] ?? "").trim();
      const pn = String(v[1] ?? "").trim();
      const pp = String(v[2] ?? "").trim();
      if (!ap || !pn) continue;
      const k = ap.toLowerCase();
      if (!members.has(k)) members.set(k, []);
      members.get(k).push({ part_name: pn, part_path: pp });
    }
  } catch { /* ignore */ }
  try {
    const r2 = pam_exec_safe(db, "SELECT assembly_name, assembly_path FROM assembly_registry");
    if (r2.length) for (const v of r2[0].values) {
      const n = String(v[0] ?? "").trim();
      const p = String(v[1] ?? "").trim();
      if (n) subAsmRegistry.set(n.toLowerCase(), p);
    }
  } catch { /* ignore */ }
  // 同时把 part_assembly_members.assembly_name 全集加进 registry（覆盖未在 assembly_registry 的子装配体）
  try {
    const r3 = pam_exec_safe(db, "SELECT DISTINCT assembly_name, assembly_path FROM part_assembly_members WHERE assembly_path != '' AND assembly_path IS NOT NULL");
    if (r3.length) for (const v of r3[0].values) {
      const n = String(v[0] ?? "").trim();
      const p = String(v[1] ?? "").trim();
      if (n && p && !subAsmRegistry.has(n.toLowerCase())) subAsmRegistry.set(n.toLowerCase(), p);
    }
  } catch { /* ignore */ }
  db.close();
  return { members, subAsmRegistry };
}

function pam_exec_safe(db, sql) {
  try { return db.exec(sql); } catch { return []; }
}

/** 喷漆件判定：返回 {ok, color} 或 null */
function judgePaintable({ pdd, vectorColor }) {
  if (!pdd) return null;
  const cat = PAINT_BOM_CATEGORY_MAP.get(String(pdd.category ?? "").trim()) || String(pdd.category ?? "").trim();
  if (cat === "钣金") {
    if (!pdd.is_stainless) return { ok: true, color: pdd.paint_color || vectorColor || "" };
    return vectorColor ? { ok: true, color: vectorColor } : null;
  }
  if (cat === "方管" || cat === "机加" || cat === "外购" || cat === "装配体" || cat === "喷漆" || cat === "组合件") {
    if (vectorColor) return { ok: true, color: vectorColor };
    return null;
  }
  return null; // 其他
}

/** 在已采集的 pam 数据上递归计算喷漆件 */
function computePaintableFromPam(assemblyPath, pddIndex, vectorIndex, pamMembers, subAsmRegistry) {
  const out = [];
  const seen = new Set();
  walkAssembly(assemblyPath, pddIndex, vectorIndex, pamMembers, subAsmRegistry, out, seen, 0);
  return out;
}

function walkAssembly(asmPath, pddIndex, vectorIndex, pamMembers, subAsmRegistry, out, seen, depth) {
  if (depth > 8) return;
  const asmKey = String(asmPath || "").trim().toLowerCase();
  const members = pamMembers.get(asmKey) || [];
  for (const m of members) {
    const partName = String(m.part_name || "").trim();
    if (!partName) continue;
    const pk = partName.toLowerCase();
    if (seen.has(pk)) continue;
    seen.add(pk);
    const pdd = pddIndex.get(pk);
    const partPath = String(m.part_path || pdd?.part_path || "").trim();
    const vectorColor =
      vectorIndex.byName.get(pk) ||
      (partPath ? vectorIndex.byPath.get(partPath.toLowerCase()) : null) ||
      null;
    const verdict = judgePaintable({ pdd, vectorColor });
    if (verdict?.ok) {
      out.push({
        partName,
        partPath,
        color: verdict.color,
        quantity: pdd?.quantity || 1,
        categoryGroup: pdd ? (PAINT_BOM_CATEGORY_MAP.get(pdd.category) || pdd.category) : "",
        source: "db",
      });
      continue;
    }
    // 零件不入 → 子装配体递归
    if (/\.sldasm$/i.test(partPath)) {
      const subAsmPath = subAsmRegistry.get(pk);
      if (subAsmPath) {
        const subKey = subAsmPath.toLowerCase();
        const subMembers = pamMembers.get(subKey) || [];
        if (subMembers.length > 0) {
          const subSeen = new Set(seen);
          let addedAny = false;
          for (const sm of subMembers) {
            const sk = String(sm.part_name).trim().toLowerCase();
            if (subSeen.has(sk)) continue;
            subSeen.add(sk);
            const pdd2 = pddIndex.get(sk);
            const sp2 = String(sm.part_path || pdd2?.part_path || "").trim();
            const vc2 =
              vectorIndex.byName.get(sk) ||
              (sp2 ? vectorIndex.byPath.get(sp2.toLowerCase()) : null) ||
              null;
            const v2 = judgePaintable({ pdd: pdd2, vectorColor: vc2 });
            if (v2?.ok) {
              out.push({
                partName: sm.part_name,
                partPath: sp2,
                color: v2.color,
                quantity: pdd2?.quantity || 1,
                categoryGroup: pdd2 ? (PAINT_BOM_CATEGORY_MAP.get(pdd2.category) || pdd2.category) : "",
                source: "db-sub",
              });
              addedAny = true;
            }
          }
          if (addedAny) continue;
        }
      }
      // 子装配体本身没找到子件 → 按 1045 规则：按它自己的 pdd 判定
      const selfVerdict = judgePaintable({ pdd, vectorColor });
      if (selfVerdict?.ok) {
        out.push({
          partName,
          partPath,
          color: selfVerdict.color,
          quantity: pdd?.quantity || 1,
          categoryGroup: pdd ? (PAINT_BOM_CATEGORY_MAP.get(pdd.category) || pdd.category) : "",
          source: "db-self",
        });
      }
    }
  }
}

/** 从 bom_workflow.db 取该装配体的「喷漆/装配体层级表」cached items */
function loadCachedPaintItemsFromBomDb(bwDb, assemblyPath) {
  if (!bwDb) return [];
  const key = assemblyPath.replace(/'/g, "''");
  const types = ["喷漆", "装配体层级表"];
  for (const t of types) {
    const tKey = t.replace(/'/g, "''");
    let r;
    try {
      r = bwDb.exec(
        `SELECT id, export_type FROM bom_exports
         WHERE LOWER(assembly_path) = LOWER('${key}') AND LOWER(export_type) = LOWER('${tKey}')
         ORDER BY exported_at DESC, id DESC LIMIT 1`
      );
    } catch { continue; }
    if (r.length && r[0].values.length) {
      const eid = Number(r[0].values[0][0]);
      const exportType = String(r[0].values[0][1] ?? "");
      let ir;
      try {
        ir = bwDb.exec(
          `SELECT part_name, quantity, paint_color FROM bom_export_items WHERE export_id = ${eid} ORDER BY row_index`
        );
      } catch { continue; }
      const out = [];
      if (ir.length) for (const v of ir[0].values) {
        out.push({
          partName: String(v[0] ?? ""),
          quantity: Number(v[1] ?? 1) || 1,
          color: String(v[2] ?? ""),
          categoryGroup: "喷漆",
          source: "cached",
        });
      }
      return { items: out, exportType, exportId: eid };
    }
  }
  return { items: [], exportType: null, exportId: 0 };
}

function comparePaintItems(a, b) {
  const ca = CATEGORY_SORT_ORDER.indexOf(String(a.categoryGroup ?? "").trim());
  const cb = CATEGORY_SORT_ORDER.indexOf(String(b.categoryGroup ?? "").trim());
  const ra = ca >= 0 ? ca : CATEGORY_SORT_ORDER.length;
  const rb = cb >= 0 ? cb : CATEGORY_SORT_ORDER.length;
  if (ra !== rb) return ra - rb;
  return String(a.partName).localeCompare(String(b.partName), "zh-CN");
}

/** 主函数：纯数据库直算喷漆 BOM（不调 SW 插件） */
export async function computePaintBomForAssembly(options = {}) {
  const assemblyPath = String(options.assemblyPath ?? "").trim();
  if (!assemblyPath) {
    return { success: false, message: "缺少 assemblyPath", items: [] };
  }
  const assemblyDisplayName = String(options.assemblyDisplayName ?? "").trim() ||
    assemblyBaseName(assemblyPath);

  // 1) 并行加载所有索引
  const [pddIndex, pamResult, vectorIndex, bomResult] = await Promise.all([
    loadPddIndex(),
    loadPamIndexes(),
    loadPaintedPartsIndex(),
    openSqliteReadonly(BOM_WORKFLOW_DEFAULT_DB),
  ]);
  const { members: pamMembers, subAsmRegistry } = pamResult;
  const bwDb = bomResult.db;

  if (pamMembers.size === 0 && pddIndex.size === 0) {
    if (bwDb) bwDb.close();
    return {
      success: false,
      message: "数据库中既无装配体成员记录（part_assembly_membership.db）也无零件主库（part_drawing_dimensions.db）；请先在 SolidWorks 中对该装配体执行「刷新模型」",
      source: "workflow_db",
      assemblyPath,
      assemblyName: assemblyDisplayName,
      items: [],
    };
  }

  // 2) 数据库算出喷漆件
  const dbItems = computePaintableFromPam(assemblyPath, pddIndex, vectorIndex, pamMembers, subAsmRegistry);

  // 3) 用 bom_workflow.db 的 cached 喷漆类 items 补充（子装配体本身等数据库没采集到的）
  const cached = loadCachedPaintItemsFromBomDb(bwDb, assemblyPath);
  const dbNames = new Set(dbItems.map((x) => x.partName.toLowerCase()));
  const mergedItems = [...dbItems];
  let cachedAdded = 0;
  for (const ci of cached.items) {
    if (dbNames.has(ci.partName.toLowerCase())) continue;
    mergedItems.push(ci);
    cachedAdded++;
  }
  mergedItems.sort(comparePaintItems);

  if (bwDb) bwDb.close();

  if (mergedItems.length === 0) {
    return {
      success: false,
      message: "数据库中未找到任何喷漆件（钣金非不锈钢件 / 向量库标注件）；请确认装配体已「刷新模型」并对需要喷漆的装配体/外购/机加件做向量库标注",
      source: "workflow_db",
      assemblyPath,
      assemblyName: assemblyDisplayName,
      items: [],
      dbItemCount: 0,
      cachedItemCount: 0,
    };
  }

  // 4) 计算输出路径
  const sep = assemblyPath.includes("\\") ? "\\" : "/";
  const lastSep = Math.max(assemblyPath.lastIndexOf("\\"), assemblyPath.lastIndexOf("/"));
  const dir = lastSep >= 0 ? assemblyPath.slice(0, lastSep) : assemblyPath;
  const outDir = `${dir}${sep}钣金`;
  const base = assemblyBaseName(assemblyPath);
  const outPath = options.preferredExcelPath || `${outDir}${sep}${base}_喷漆.xlsx`;

  // 5) 写 Excel
  const ExcelJS = require("exceljs");
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("BOM", { views: [{ showGridLines: false }] });
  ws.columns = [
    { width: 42 },
    { width: 16 },
    { width: 10 },
    { width: 16 },
  ];

  // 装配体名（合并 0-3）
  ws.mergeCells(1, 1, 1, 4);
  const titleRow = ws.getRow(1);
  titleRow.height = 24;
  const titleCell = titleRow.getCell(1);
  titleCell.value = assemblyDisplayName;
  titleCell.font = { bold: true, size: 14 };
  titleCell.alignment = { vertical: "middle", horizontal: "center" };

  // 表头
  const headerRow = ws.getRow(2);
  headerRow.height = 22;
  ["零件号", "缩略图", "数量", "喷漆颜色"].forEach((text, i) => {
    const c = headerRow.getCell(i + 1);
    c.value = text;
    c.font = { bold: true };
    c.alignment = { vertical: "middle", horizontal: "center" };
    c.border = {
      top: { style: "thin" }, left: { style: "thin" },
      bottom: { style: "thin" }, right: { style: "thin" },
    };
  });

  // 数据行
  for (let i = 0; i < mergedItems.length; i++) {
    const r = mergedItems[i];
    const excelRow = 3 + i;
    const row = ws.getRow(excelRow);
    row.height = 56;
    row.getCell(1).value = r.partName;
    row.getCell(2).value = "";
    row.getCell(3).value = r.quantity;
    row.getCell(4).value = r.color || "";
    for (let c = 1; c <= 4; c++) {
      row.getCell(c).alignment = { vertical: "middle", horizontal: "center" };
    }
    // 缩略图嵌入
    try {
      const png = await readPartThumbnailStorePngByPartName({ partName: r.partName, partPath: r.partPath });
      if (png && png.length) {
        const imageId = wb.addImage({ buffer: png, extension: "png" });
        ws.addImage(imageId, {
          tl: { col: 1.1, row: excelRow - 1 + 0.05 },
          ext: { width: 90, height: 54 },
          editAs: "oneCell",
        });
      }
    } catch { /* ignore */ }
  }

  await fs.mkdir(outDir, { recursive: true });
  await wb.xlsx.writeFile(outPath);

  // 6) 回写 bom_workflow.db（upsert 一条「喷漆」export + 全部 items），便于列表/下载预测
  try {
    await writePaintBomBackToBomDb({
      assemblyPath,
      assemblyDisplayName,
      outPath,
      items: mergedItems,
    });
  } catch (err) {
    console.warn("[computePaintBomForAssembly] 回写 bom_workflow.db 失败:", err && err.message);
  }

  // 7) 写 AppData JSON 历史
  try {
    await appendBomExportHistory({
      assemblyPath,
      exportType: "喷漆",
      excelPath: outPath,
    });
  } catch (err) {
    console.warn("[computePaintBomForAssembly] 写历史 JSON 失败:", err && err.message);
  }

  return {
    success: true,
    message:
      `已从数据库生成喷漆 BOM（${mergedItems.length} 条；数据库 ${dbItems.length} 条 + cached 补充 ${cachedAdded} 条）：${outPath}`,
    source: "workflow_db",
    assemblyPath,
    assemblyName: assemblyDisplayName,
    excelPath: outPath,
    itemCount: mergedItems.length,
    dbItemCount: dbItems.length,
    cachedItemCount: cachedAdded,
    items: mergedItems,
  };
}

/** 把刚生成的喷漆 BOM 写回 bom_workflow.db（upsert exportType='喷漆'） */
async function writePaintBomBackToBomDb({ assemblyPath, assemblyDisplayName, outPath, items }) {
  const { db, dbPath } = await openSqliteReadWrite(BOM_WORKFLOW_DEFAULT_DB);
  // 确保表存在
  ensureBomWorkflowSchema(db);
  const now = new Date().toISOString().replace("T", " ").slice(0, 19);
  const key = assemblyPath.replace(/'/g, "''");
  const exist = pam_exec_safe(db, `SELECT id FROM bom_exports WHERE LOWER(assembly_path) = LOWER('${key}') AND LOWER(export_type) = '喷漆' LIMIT 1`);
  let exportId = 0;
  if (exist.length && exist[0].values.length) {
    exportId = Number(exist[0].values[0][0]);
    db.run(
      `UPDATE bom_exports SET excel_path = ?, assembly_display_name = ?, exported_at = ? WHERE id = ?`,
      [outPath, assemblyDisplayName, now, exportId]
    );
    db.run(`DELETE FROM bom_export_items WHERE export_id = ?`, [exportId]);
    db.run(`DELETE FROM bom_export_item_children WHERE export_id = ?`, [exportId]);
  } else {
    db.run(
      `INSERT INTO bom_exports (assembly_path, export_type, excel_path, assembly_display_name, exported_at) VALUES (?, ?, ?, ?, ?)`,
      [assemblyPath, "喷漆", outPath, assemblyDisplayName, now]
    );
    const idRes = db.exec("SELECT last_insert_rowid()");
    exportId = Number(idRes[0].values[0][0]);
  }
  for (let i = 0; i < items.length; i++) {
    const r = items[i];
    db.run(
      `INSERT INTO bom_export_items (export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [exportId, i, r.partName, r.quantity, "", r.categoryGroup || "喷漆", "喷漆", r.color || "", "未提交"]
    );
  }
  await persistSqlite(db, dbPath);
  db.close();
}

/** 把刚生成的导出追加到 AppData JSON 历史 */
async function appendBomExportHistory({ assemblyPath, exportType, excelPath }) {
  const appData =
    process.env.APPDATA || (process.env.HOME ? path.join(process.env.HOME, "AppData", "Roaming") : "");
  if (!appData) return;
  const jsonPath = path.join(appData, PLUGIN_APPDATA_SUBDIR, BOM_EXPORT_HISTORY_LATEST_FILENAME);
  let snapshot = { updatedAt: 0, entries: [] };
  try {
    const text = await fs.readFile(jsonPath, "utf-8");
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object") {
      snapshot = {
        updatedAt: Number(parsed.updatedAt) || 0,
        entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      };
    }
  } catch { /* 不存在则从空开始 */ }

  const newEntry = {
    id: `db_compute_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    exportedAt: Date.now(),
    assemblyPath,
    exportType,
    excelPath,
    success: true,
  };
  // 移除相同 assembly+type 的旧条目
  snapshot.entries = snapshot.entries.filter((e) => {
    if (!e || typeof e !== "object") return false;
    if (String(e.assemblyPath ?? "").trim() !== assemblyPath) return true;
    if (String(e.exportType ?? "").trim() !== exportType) return true;
    return false;
  });
  snapshot.entries.unshift(newEntry);
  snapshot.entries.sort((a, b) => Number(b.exportedAt ?? 0) - Number(a.exportedAt ?? 0));
  snapshot.updatedAt = Date.now();

  await fs.mkdir(path.dirname(jsonPath), { recursive: true });
  await fs.writeFile(jsonPath, JSON.stringify(snapshot, null, 2), "utf-8");
}

