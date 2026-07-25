/**
 * 装配体 BOM 数据访问层（chat-proxy 端）。
 * 读 / 写 `bom_workflow.db`、`assembly_refresh_records.db`，并在写入前从 AppData JSON 合并
 * bom 导出历史记录（与 C# 插件写入的 AppData\\work-project-helper\\bom_export_history_latest.json 兼容）。
 *
 * 浏览器独立页（`/assembly-bom`）通过 chat-proxy 调这里，不依赖 Electron IPC 或 SW 桥。
 * 重型操作（解析 Excel）走 `syncAssemblyBomFromExcel`，写入时使用 sql.js 内存库 → 原子写回磁盘。
 */
import { createRequire } from "node:module";
import { existsSync, promises as fs } from "node:fs";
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
  for (const p of [preferred, predictPaintUnitBomExcelPath(assemblyPath), predictPaintBomExcelPath(assemblyPath)]) {
    const key = String(p ?? "").trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(String(p).trim());
  }
  return out;
}

function inferExportTypeFromExcelPath(excelPath) {
  const name = String(excelPath ?? "").trim().toLowerCase();
  if (name.includes("_零件bom.xlsx") || name.includes("_零件bom.xls")) return "喷漆单位零件BOM";
  return "喷漆";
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
        ORDER BY exported_at DESC, id DESC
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

  // 装配体列表首选 assembly_refresh_records
  /** @type {any[]} */
  let rows = [];
  if (refresh.db) {
    try {
      const res = refresh.db.exec(`
        SELECT id, assembly_name, assembly_path, first_refreshed_at, length(thumbnail_png)
        FROM assembly_refresh_records
        ORDER BY first_refreshed_at DESC, id DESC
        LIMIT ${limit}
      `);
      if (res.length) {
        for (const row of res[0].values) {
          const rec = String(row[1] ?? "").trim();
          const asm = String(row[2] ?? "").trim();
          const stamped = String(row[3] ?? "").trim();
          const hasThumb = Number(row[4] ?? 0) > 0;
          if (!asm) continue;
          if (search) {
            const q = search.toLowerCase();
            if (!rec.toLowerCase().includes(q) && !asm.toLowerCase().includes(q)) continue;
          }
          const hist = latestExportByAsm.get(asm.toLowerCase());
          const paintExcelPath = hist?.excelPath || predictPaintUnitBomExcelPath(asm);
          rows.push({
            id: Number(row[0]),
            assemblyName: rec || assemblyBaseName(asm),
            assemblyPath: asm,
            firstRefreshedAt: stamped,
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

  // 没有 refresh 记录时退回 bom_exports / history
  if (rows.length === 0) {
    for (const [key, hist] of latestExportByAsm) {
      if (search) {
        const q = search.toLowerCase();
        const name = assemblyBaseName(hist.assemblyPath).toLowerCase();
        if (!name.includes(q) && !key.includes(q)) continue;
      }
      rows.push({
        id: 0,
        assemblyName: hist.assemblyDisplayName || assemblyBaseName(hist.assemblyPath),
        assemblyPath: hist.assemblyPath,
        firstRefreshedAt: "",
        hasThumbnail: false,
        paintExcelPath: hist.excelPath,
        paintExportedAt: hist.exportedAt ? Date.parse(hist.exportedAt.replace(" ", "T")) || 0 : 0,
        paintExportType: hist.exportType,
      });
    }
    rows.sort((a, b) => (b.paintExportedAt || 0) - (a.paintExportedAt || 0));
  }

  return {
    success: true,
    message: rows.length > 0 ? `共 ${rows.length} 个装配体` : "尚无装配体记录，请先在 SolidWorks 中对装配体执行「刷新模型」",
    dbPath: BOM_WORKFLOW_DEFAULT_DB,
    rows,
  };
}

/**
 * 单个装配体的 BOM 明细：先查 bom_workflow.db，无结果时返回空 + partFileRows
 * @param {{ assemblyPath: string, preferredExcelPath?: string, preferredExportType?: string }} options
 */
export async function queryAssemblyBomDetail(options) {
  const assemblyPath = String(options.assemblyPath ?? "").trim();
  if (!assemblyPath) {
    return { success: false, message: "缺少 assemblyPath", source: "workflow_db", items: [], partFileRows: [] };
  }
  const excelPaths = collectPaintBomExcelPathCandidates(assemblyPath, options.preferredExcelPath);
  const exportTypes = ["喷漆", "喷漆单位零件BOM", "装配体层级表"];

  const { db, dbPath } = await openDb(BOM_WORKFLOW_DEFAULT_DB, "workflow");
  if (!db) {
    return {
      success: true,
      message: "数据库文件尚不存在（请先在 SolidWorks 中执行「刷新模型」并导出喷漆 BOM）",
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
    const key = assemblyPath.toLowerCase();
    // 优先按 assembly_path 找最近一条
    let exportRow = null;
    for (const exportType of exportTypes) {
      const r = db.exec(
        `SELECT id, assembly_path, export_type, excel_path, assembly_display_name, exported_at
         FROM bom_exports
         WHERE LOWER(assembly_path) = '${key.replace(/'/g, "''")}'
           AND LOWER(export_type) = '${exportType.toLowerCase().replace(/'/g, "''")}'
         ORDER BY exported_at DESC, id DESC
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
    // 退而求其次：按 excel_path 找
    if (!exportRow) {
      for (const ep of excelPaths) {
        const epKey = ep.toLowerCase().replace(/'/g, "''");
        const r = db.exec(
          `SELECT id, assembly_path, export_type, excel_path, assembly_display_name, exported_at
           FROM bom_exports
           WHERE LOWER(excel_path) = '${epKey}'
           ORDER BY exported_at DESC, id DESC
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

    if (!exportRow) {
      return {
        success: true,
        message: "数据库中尚无该装配体的 BOM 明细；可点「从 Excel 同步」",
        source: "workflow_db",
        assemblyPath,
        assemblyName: assemblyBaseName(assemblyPath),
        excelPath: excelPaths[0] ?? "",
        export: null,
        items: [],
        partFileRows: [],
        dbPath,
      };
    }

    // 拉 items
    const itemsRes = db.exec(
      `SELECT id, export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status
       FROM bom_export_items
       WHERE export_id = ${exportRow.id}
       ORDER BY row_index`,
    );
    const itemRows = itemsRes.length ? itemsRes[0].values : [];

    // 拉 children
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

    // 拉 status log（最近 20 条）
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
        children,
        childCount: children.length,
        statusHistory: logByPart.get(`${partName}\0${categoryGroup}`) ?? [],
      };
    });
    items.sort(compareItemsByCategoryThenName);

    await annotateBomItemsWithThumbnails(items);

    return {
      success: true,
      message: `共 ${items.length} 条 BOM 明细（来自 ${exportRow.excelPath}）`,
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

/**
 * 从磁盘 Excel 解析并写入 bom_workflow.db（覆盖原 exportId 的 items / children）。
 * @param {{ assemblyPath: string, excelPath: string, exportType?: string, assemblyDisplayName?: string }} options
 */
export async function syncAssemblyBomFromExcel(options) {
  const assemblyPath = String(options.assemblyPath ?? "").trim();
  const excelPath = String(options.excelPath ?? "").trim();
  if (!assemblyPath || !excelPath) {
    return { success: false, message: "缺少 assemblyPath 或 excelPath", items: [] };
  }
  const exportType = String(options.exportType ?? inferExportTypeFromExcelPath(excelPath)).trim() || "喷漆";
  const assemblyDisplayName = String(options.assemblyDisplayName ?? assemblyBaseName(assemblyPath)).trim();

  // 1) 读 Excel
  let parsed;
  try {
    const ExcelJS = require("exceljs");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(excelPath);
    const ws = wb.worksheets[0];
    if (!ws) {
      return { success: false, message: `Excel 无工作表：${excelPath}`, items: [] };
    }
    const matrix = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const arr = [];
      row.eachCell({ includeEmpty: true }, (cell) => {
        arr.push(cell.text == null ? "" : String(cell.text));
      });
      matrix.push(arr);
    });
    parsed = parseBomExcelMatrix(matrix, exportType);
  } catch (err) {
    return { success: false, message: `Excel 解析失败：${err instanceof Error ? err.message : String(err)}`, items: [] };
  }

  if (!parsed.rows.length) {
    return { success: false, message: `Excel 未解析到零件行：${excelPath}`, items: [] };
  }

  // 2) 写 bom_workflow.db
  const { db, dbPath } = await openDb(BOM_WORKFLOW_DEFAULT_DB, "workflow");
  if (!db) {
    return { success: false, message: `bom_workflow.db 不存在，请先由 SolidWorks 插件创建：${BOM_WORKFLOW_DEFAULT_DB}`, items: [] };
  }

  try {
    ensureBomWorkflowSchema(db);

    const excelKey = excelPath.toLowerCase().replace(/'/g, "''");
    const asmKey = assemblyPath.toLowerCase().replace(/'/g, "''");
    const typeKey = exportType.toLowerCase().replace(/'/g, "''");

    // 找到现有 export（先按 excel_path 找，再按 assembly_path + export_type）
    let exportId = 0;
    const findRes = db.exec(
      `SELECT id FROM bom_exports
       WHERE LOWER(excel_path) = '${excelKey}'
          OR (LOWER(assembly_path) = '${asmKey}' AND LOWER(export_type) = '${typeKey}')
       ORDER BY exported_at DESC, id DESC
       LIMIT 1`,
    );
    if (findRes.length && findRes[0].values.length) {
      exportId = Number(findRes[0].values[0][0]);
    }

    db.run("BEGIN");
    if (exportId > 0) {
      db.run(`UPDATE bom_exports SET assembly_path = ?, export_type = ?, excel_path = ?, assembly_display_name = ?, exported_at = datetime('now','localtime') WHERE id = ?`,
        [assemblyPath, exportType, excelPath, assemblyDisplayName, exportId]);
    } else {
      db.run(`INSERT INTO bom_exports (assembly_path, export_type, excel_path, assembly_display_name, exported_at)
              VALUES (?, ?, ?, ?, datetime('now','localtime'))`,
        [assemblyPath, exportType, excelPath, assemblyDisplayName]);
      const idRes = db.exec(`SELECT last_insert_rowid()`);
      exportId = idRes.length ? Number(idRes[0].values[0][0]) : 0;
    }

    // 保留 production_status
    const preserved = new Map();
    if (exportId > 0) {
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
        `INSERT INTO bom_export_items (export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [exportId, rowIndex, partName, row.quantity, row.dimension, cat, row.paintStatus, row.paintColor, status],
      );
      rowIndex++;
    }

    db.run("COMMIT");
    await persistDb(db, dbPath);
  } catch (err) {
    try { db.run("ROLLBACK"); } catch { /* ignore */ }
    return { success: false, message: `写入 bom_workflow.db 失败：${err instanceof Error ? err.message : String(err)}`, items: [] };
  }

  return await queryAssemblyBomDetail({ assemblyPath, preferredExcelPath: excelPath, preferredExportType: exportType });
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
  if (!tableColumnExists(db, "bom_export_items", "production_status")) {
    try { db.run(`ALTER TABLE bom_export_items ADD COLUMN production_status TEXT NOT NULL DEFAULT '未提交'`); } catch { /* ignore */ }
  }
}

export async function readAssemblyBomThumbnailPng(recordId, options = {}) {
  const id = Math.floor(Number(recordId) || 0);
  const assemblyPath = String(options?.assemblyPath ?? "").trim();
  if (id <= 0) return null;

  // 1) 公网缓存优先命中（按用户要求：不要本地）
  if (assemblyPath) {
    try {
      const fromCloud = await readAssemblyThumbnailPngByPath(assemblyPath);
      if (fromCloud && fromCloud.length > 0) return fromCloud;
    } catch {
      // fall through
    }
  }

  if (THUMBNAIL_DISABLE_LOCAL) return null;

  // 2) 本地 SQLite 兜底
  let fallbackAssemblyPath = "";
  const { db } = await openDb(ASSEMBLY_REFRESH_RECORD_DEFAULT_DB, "refresh");
  if (db) {
    try {
      const r = db.exec(`SELECT thumbnail_png, assembly_path FROM assembly_refresh_records WHERE id = ${id}`);
      if (r.length && r[0].values.length) {
        const blob = r[0].values[0][0];
        if (blob != null) {
          if (Buffer.isBuffer(blob)) return blob;
          if (blob instanceof Uint8Array) return Buffer.from(blob);
        }
        fallbackAssemblyPath = String(r[0].values[0][1] ?? "").trim();
      }
    } catch {
      // fall through
    }
  }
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

  /** @type {Map<string, { id: number }>} */
  let localDrawingMap = new Map();
  if (!THUMBNAIL_DISABLE_LOCAL) {
    try {
      localDrawingMap = await hasPartDrawingDimensionThumbnailsByNames({ partNames });
    } catch {
      localDrawingMap = new Map();
    }
  }

  for (const it of items) {
    const mainName = String(it?.partName ?? "").trim();
    const key = mainName.toLowerCase();
    const localHit = localDrawingMap.get(key);
    const cloudHit = cloudDrawingMap.get(key);
    if (localHit) {
      // 本地 id 有效，前端可用 /api/part-drawing-dimension-thumbnail?id=... 直接拉图
      it.hasThumbnail = true;
      it.thumbnailRecordId = localHit.id;
      it.thumbnailSource = "part_drawing_dimensions";
    } else if (cloudHit || cloudThumbnailNames.has(key)) {
      // 公网缓存命中，id 来自远端不能直接走本地 endpoint，让前端走 name 路径
      it.hasThumbnail = true;
      it.thumbnailRecordId = null;
      it.thumbnailSource = cloudHit ? "part_drawing_dimensions_cloud" : "part_thumbnails_cloud";
    } else {
      it.hasThumbnail = false;
      it.thumbnailRecordId = null;
      it.thumbnailSource = "";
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

  if (THUMBNAIL_DISABLE_LOCAL) return null;

  // 3) 本地 part_drawing_dimensions
  try {
    const fromDrawingLocal = await readPartDrawingDimensionThumbnailPngByPartName({
      partName: trimmedName,
      partPath: trimmedPath,
    });
    if (fromDrawingLocal?.png) return fromDrawingLocal.png;
  } catch {
    // fall through
  }

  return null;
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
  if (!matrix.length) return { assemblyDisplayName: "", headerRowIndex: -1, rows: [] };
  const headerRowIndex = findHeaderRowIndex(matrix);
  const headers = matrix[headerRowIndex] ?? [];
  const partCol = columnIndex(headers, ["零件号", "零件名称", "零件名"]);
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
    const partName = partCol >= 0
      ? cellAt(row, partCol)
      : (cellAt(row, 1) || cellAt(row, 0));
    if (!partName || isPartNameHeader(partName)) continue;
    rows.push({
      partName,
      quantity: qtyCol >= 0 ? parseQuantity(cellAt(row, qtyCol)) : parseQuantity(cellAt(row, 2)),
      dimension: dimCol >= 0 ? cellAt(row, dimCol) : "",
      categoryGroup: mapExcelCategoryToGroup(catCol >= 0 ? cellAt(row, catCol) : "", exportType),
      paintStatus: paintStatusCol >= 0 ? cellAt(row, paintStatusCol) : "",
      paintColor: paintColorCol >= 0 ? cellAt(row, paintColorCol) : "",
    });
  }
  return { assemblyDisplayName, headerRowIndex, rows };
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

