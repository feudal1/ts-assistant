/**
 * 流程大厅 · 零件 BOM 完成勾选与备料汇总（chat-proxy 端）
 * 读写 bom_workflow.db：workflow_complete + 按零件汇总未完成表需求，反查整机 section_name。
 */
import { createRequire } from "node:module";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { syncAssemblyBomFromExcel } from "./assemblyBomDb.mjs";

const require = createRequire(import.meta.url);

const SW_DATA_DIR = (process.env.SW_DATA_DIR ?? "E:\\my_data").trim() || "E:\\my_data";
export const BOM_WORKFLOW_DEFAULT_DB =
  process.env.BOM_WORKFLOW_DB_PATH || `${SW_DATA_DIR}\\bom_workflow.db`;

const PART_BOM_EXPORT_TYPE = "喷漆单位零件BOM";
const ORDER_SCOPE_MARKERS = ["订单", "散件", "打包机"];
const PLUGIN_APPDATA_SUBDIR = "SolidWorksAddinStudy";
const BOM_EXPORT_HISTORY_LATEST_FILENAME = "bom_export_history_latest.json";
const PRODUCTION_DEFAULT = "未提交";
const PRODUCTION_STATUSES = {
  sheetMetal: ["未提交", "已下料折弯", "已喷漆入库"],
  purchased: ["未提交", "已提交", "已入库"],
  pipe: ["未提交", "已提交", "已焊接", "已喷漆入库"],
};
const PRODUCTION_CATEGORY_ORDER = [
  "钣金",
  "方管",
  "机加",
  "外购",
  "喷漆",
  "焊接件",
  "装配体",
  "组合件",
  "其他",
];

function productionCategoryRank(categoryGroup) {
  const c = String(categoryGroup ?? "").trim().toLowerCase();
  const idx = PRODUCTION_CATEGORY_ORDER.findIndex((x) => x.toLowerCase() === c);
  return idx >= 0 ? idx : PRODUCTION_CATEGORY_ORDER.length;
}

let _SQL = null;
async function loadSqlJs() {
  if (_SQL) return _SQL;
  const initSqlJs = require("sql.js");
  _SQL = await initSqlJs();
  return _SQL;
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

function ensureSchema(db) {
  if (!tableColumnExists(db, "bom_export_items", "section_name")) {
    try {
      db.run(`ALTER TABLE bom_export_items ADD COLUMN section_name TEXT NOT NULL DEFAULT ''`);
    } catch {
      /* ignore */
    }
  }
  if (!tableColumnExists(db, "bom_exports", "workflow_complete")) {
    try {
      db.run(`ALTER TABLE bom_exports ADD COLUMN workflow_complete INTEGER NOT NULL DEFAULT 0`);
    } catch {
      /* ignore */
    }
  }
}

async function openWorkflowDb({ createIfMissing = false } = {}) {
  const dbPath = path.resolve(BOM_WORKFLOW_DEFAULT_DB);
  const SQL = await loadSqlJs();
  if (!existsSync(dbPath)) {
    if (!createIfMissing) return { db: null, dbPath, missing: true };
    const db = new SQL.Database();
    db.run(`
      CREATE TABLE IF NOT EXISTS bom_exports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        assembly_path TEXT NOT NULL,
        export_type TEXT NOT NULL,
        excel_path TEXT NOT NULL,
        assembly_display_name TEXT,
        exported_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
        workflow_complete INTEGER NOT NULL DEFAULT 0
      );
    `);
    ensureSchema(db);
    return { db, dbPath, missing: false };
  }
  const buf = await fs.readFile(dbPath);
  if (!buf.length) {
    if (!createIfMissing) return { db: null, dbPath, missing: true };
    const db = new SQL.Database();
    ensureSchema(db);
    return { db, dbPath, missing: false };
  }
  const db = new SQL.Database(buf);
  ensureSchema(db);
  return { db, dbPath, missing: false };
}

function resolveExportId(db, { exportIdHint = 0, excelPath = "", assemblyPath = "", exportType = "" } = {}) {
  let exportId = Math.floor(Number(exportIdHint) || 0);
  if (exportId > 0) {
    const hit = db.exec(`SELECT id FROM bom_exports WHERE id = ${exportId} LIMIT 1`);
    if (hit[0]?.values?.length) return exportId;
    exportId = 0;
  }
  if (excelPath) {
    const key = excelPath.replace(/'/g, "''");
    const hit = db.exec(
      `SELECT id FROM bom_exports WHERE lower(excel_path) = lower('${key}') LIMIT 1`,
    );
    exportId = Number(hit[0]?.values?.[0]?.[0] ?? 0);
    if (exportId > 0) return exportId;
  }
  if (assemblyPath) {
    const asm = assemblyPath.replace(/'/g, "''");
    const type = (exportType || PART_BOM_EXPORT_TYPE).replace(/'/g, "''");
    const hit = db.exec(
      `SELECT id FROM bom_exports
       WHERE lower(assembly_path) = lower('${asm}')
         AND lower(export_type) = lower('${type}')
       ORDER BY id DESC LIMIT 1`,
    );
    exportId = Number(hit[0]?.values?.[0]?.[0] ?? 0);
  }
  return exportId;
}

function insertExportStub(db, { assemblyPath, excelPath, exportType, assemblyDisplayName }) {
  const type = String(exportType || PART_BOM_EXPORT_TYPE).trim() || PART_BOM_EXPORT_TYPE;
  const asm = String(assemblyPath || "").trim();
  const excel = String(excelPath || "").trim();
  if (!asm || !excel) return 0;
  const display =
    String(assemblyDisplayName || "").trim() ||
    pathLeafName(asm).replace(/\.sldasm$/i, "");
  const hasComplete = tableColumnExists(db, "bom_exports", "workflow_complete");
  if (hasComplete) {
    db.run(
      `INSERT INTO bom_exports (assembly_path, export_type, excel_path, assembly_display_name, exported_at, workflow_complete)
       VALUES (?, ?, ?, ?, datetime('now','localtime'), 0)`,
      [asm, type, excel, display],
    );
  } else {
    db.run(
      `INSERT INTO bom_exports (assembly_path, export_type, excel_path, assembly_display_name, exported_at)
       VALUES (?, ?, ?, ?, datetime('now','localtime'))`,
      [asm, type, excel, display],
    );
  }
  const idRes = db.exec("SELECT last_insert_rowid()");
  return Number(idRes[0]?.values?.[0]?.[0] ?? 0);
}

async function persistDb(db, dbPath) {
  const data = Buffer.from(db.export());
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  await fs.writeFile(dbPath, data);
}

function coerceProductionStatus(categoryGroup, raw) {
  const text = String(raw ?? "").trim();
  const cat = String(categoryGroup ?? "").trim();
  let options = PRODUCTION_STATUSES.purchased;
  if (cat === "钣金") options = PRODUCTION_STATUSES.sheetMetal;
  else if (cat === "方管") options = PRODUCTION_STATUSES.pipe;
  if (text && options.includes(text)) return text;
  return PRODUCTION_DEFAULT;
}

function finalProductionStatus(categoryGroup) {
  const c = String(categoryGroup ?? "").trim();
  if (c === "钣金" || c === "方管") return "已喷漆入库";
  return "已入库";
}

function isProductionComplete(categoryGroup, status) {
  return coerceProductionStatus(categoryGroup, status) === finalProductionStatus(categoryGroup);
}

function pathLeafName(fullPath) {
  const t = String(fullPath ?? "").replace(/[/\\]+$/, "");
  const parts = t.split(/[/\\]/);
  return parts[parts.length - 1] ?? "";
}

function resolveOrderFolderFromPath(fullPath) {
  const raw = String(fullPath ?? "").trim();
  if (!raw || !ORDER_SCOPE_MARKERS.some((m) => raw.includes(m))) return null;
  const sep = raw.includes("\\") ? "\\" : "/";
  const parts = raw.replace(/[/\\]+$/, "").split(/[/\\]/).filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (!ORDER_SCOPE_MARKERS.some((m) => seg === m || seg.includes(m))) continue;
    if (i + 1 < parts.length) return parts.slice(0, i + 2).join(sep);
    return parts.slice(0, i + 1).join(sep);
  }
  return null;
}

function orderFolderMeta(assemblyPath, excelPath) {
  const folder =
    resolveOrderFolderFromPath(excelPath) || resolveOrderFolderFromPath(assemblyPath);
  return { orderFolder: folder, orderFolderName: folder ? pathLeafName(folder) : null };
}

/** 删除指定 export 的明细 / 子件 / 状态日志 / 头表 */
function deleteExportCascade(db, exportId) {
  const id = Math.floor(Number(exportId) || 0);
  if (id <= 0) return;
  db.run(`DELETE FROM bom_export_item_status_log WHERE export_id = ?`, [id]);
  db.run(`DELETE FROM bom_export_item_children WHERE export_id = ?`, [id]);
  db.run(`DELETE FROM bom_export_items WHERE export_id = ?`, [id]);
  db.run(`DELETE FROM bom_exports WHERE id = ?`, [id]);
}

/**
 * 同一订单/项目只保留一张零件 BOM：删除同 orderFolder 下较旧的记录（覆盖库内容）。
 * @returns 删除条数
 */
function dedupePartBomsByOrderFolder(db, { keepExportId = 0 } = {}) {
  const typeKey = PART_BOM_EXPORT_TYPE.replace(/'/g, "''");
  const res = db.exec(
    `SELECT id, assembly_path, excel_path, exported_at
     FROM bom_exports
     WHERE lower(export_type) = lower('${typeKey}')
     ORDER BY exported_at DESC, id DESC`,
  );
  if (!res.length) return 0;

  /** @type {Map<string, number>} orderFolderLower -> keepId */
  const keepByFolder = new Map();
  const victims = [];
  const keepHint = Math.floor(Number(keepExportId) || 0);

  for (const row of res[0].values) {
    const id = Number(row[0] ?? 0);
    const assemblyPath = String(row[1] ?? "");
    const excelPath = String(row[2] ?? "");
    const order = orderFolderMeta(assemblyPath, excelPath);
    if (!order.orderFolder) continue;
    const key = order.orderFolder.trim().replace(/[/\\]+$/, "").toLowerCase();
    if (keepHint > 0 && id === keepHint) {
      // 强制保留当前写入的 id；若该项目此前已有 keep，则旧 keep 改列为 victim
      const prev = keepByFolder.get(key);
      if (prev && prev !== id) victims.push(prev);
      keepByFolder.set(key, id);
      continue;
    }
    if (!keepByFolder.has(key)) {
      keepByFolder.set(key, id);
    } else if (keepByFolder.get(key) !== id) {
      victims.push(id);
    }
  }

  for (const id of victims) {
    deleteExportCascade(db, id);
  }
  return victims.length;
}

function sortPartBomExportRows(rows) {
  rows.sort((a, b) => {
    const ac = Boolean(a.workflowComplete);
    const bc = Boolean(b.workflowComplete);
    if (ac !== bc) return ac ? 1 : -1;
    return String(b.exportedAt).localeCompare(String(a.exportedAt));
  });
  return rows;
}

function countPartBomProgress(db, exportId) {
  const hasSection = tableColumnExists(db, "bom_export_items", "section_name");
  const sectionFilter = hasSection
    ? "AND TRIM(COALESCE(section_name, '')) != '目录'"
    : "";
  const res = db.exec(
    `SELECT category_group, production_status FROM bom_export_items
     WHERE export_id = ${Math.floor(exportId)} ${sectionFilter}`,
  );
  if (!res.length) return { itemCount: 0, completedItemCount: 0 };
  let completed = 0;
  for (const row of res[0].values) {
    if (isProductionComplete(String(row[0] ?? ""), String(row[1] ?? ""))) completed += 1;
  }
  return { itemCount: res[0].values.length, completedItemCount: completed };
}

async function readPartBomExportHistoryEntries() {
  const appData = process.env.APPDATA || "";
  if (!appData) return [];
  const jsonPath = path.join(appData, PLUGIN_APPDATA_SUBDIR, BOM_EXPORT_HISTORY_LATEST_FILENAME);
  try {
    let text = await fs.readFile(jsonPath, "utf-8");
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const parsed = JSON.parse(text);
    const raw = Array.isArray(parsed?.entries) ? parsed.entries : [];
    const out = [];
    for (const e of raw) {
      if (!e || typeof e !== "object") continue;
      const exportType = String(e.exportType ?? "").trim();
      if (exportType !== PART_BOM_EXPORT_TYPE) continue;
      const assemblyPath = String(e.assemblyPath ?? "").trim();
      const excelPath = String(e.excelPath ?? "").trim();
      if (!assemblyPath || !excelPath) continue;
      if (e.success === false) continue;
      out.push({
        assemblyPath,
        excelPath,
        exportType,
        exportedAt:
          typeof e.exportedAt === "number" && Number.isFinite(e.exportedAt)
            ? e.exportedAt
            : 0,
      });
    }
    return out;
  } catch {
    return [];
  }
}

function formatHistoryExportedAt(ms) {
  if (!ms) return "";
  try {
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch {
    return "";
  }
}

/** 零件 BOM 表列表 */
export async function listPartBomExports(options = {}) {
  const includeCompleted = options.includeCompleted !== false;
  const history = await readPartBomExportHistoryEntries();

  // 导出历史有、库里没有：自动从 Excel 补入库（最多 8 张）
  if (history.length) {
    const openedProbe = await openWorkflowDb();
    const known = new Set();
    if (openedProbe.db) {
      try {
        const typeKey = PART_BOM_EXPORT_TYPE.replace(/'/g, "''");
        const res = openedProbe.db.exec(
          `SELECT lower(excel_path), lower(assembly_path) FROM bom_exports
           WHERE lower(export_type) = lower('${typeKey}')`,
        );
        if (res.length) {
          for (const row of res[0].values) {
            known.add(String(row[0] ?? ""));
            known.add(String(row[1] ?? ""));
          }
        }
      } finally {
        try {
          openedProbe.db.close();
        } catch {
          /* ignore */
        }
      }
    }
    let repaired = 0;
    for (const h of history) {
      if (repaired >= 40) break;
      const excelKey = h.excelPath.toLowerCase();
      const asmKey = h.assemblyPath.toLowerCase();
      if (known.has(excelKey) || known.has(asmKey)) continue;
      const order = orderFolderMeta(h.assemblyPath, h.excelPath);
      if (!order.orderFolder || !existsSync(h.excelPath)) continue;
      try {
        const sync = await syncAssemblyBomFromExcel({
          assemblyPath: h.assemblyPath,
          excelPath: h.excelPath,
          exportType: PART_BOM_EXPORT_TYPE,
          assemblyDisplayName: pathLeafName(h.assemblyPath).replace(/\.sldasm$/i, ""),
        });
        if (sync?.success) {
          known.add(excelKey);
          known.add(asmKey);
          repaired += 1;
        }
      } catch {
        /* ignore */
      }
    }
  }

  const opened = await openWorkflowDb();
  if (!opened.db) {
    return { success: true, message: "数据库尚不存在", dbPath: opened.dbPath, rows: [] };
  }
  const db = opened.db;
  try {
    // 兼容旧数据：同项目多张零件 BOM 时只留最新，旧库记录一并删掉
    const removed = dedupePartBomsByOrderFolder(db);
    if (removed > 0) {
      await persistDb(db, opened.dbPath);
    }

    const hasComplete = tableColumnExists(db, "bom_exports", "workflow_complete");
    const cols = hasComplete
      ? "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at, workflow_complete"
      : "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at";
    const typeKey = PART_BOM_EXPORT_TYPE.replace(/'/g, "''");
    const res = db.exec(
      `SELECT ${cols}
       FROM bom_exports
       WHERE lower(export_type) = lower('${typeKey}')
       ORDER BY exported_at DESC, id DESC`,
    );
    const rows = [];
    const seenExcel = new Set();
    const seenAsm = new Set();
    const seenOrderFolder = new Set();
    if (res.length) {
      for (const row of res[0].values) {
        const exportId = Number(row[0] ?? 0);
        const assemblyPath = String(row[1] ?? "");
        const excelPath = String(row[3] ?? "");
        const workflowComplete = hasComplete ? Number(row[6] ?? 0) !== 0 : false;
        const order = orderFolderMeta(assemblyPath, excelPath);
        // 已入库（含已完成）都要占住路径，避免历史幽灵行在「隐藏已完成」时再次冒出
        if (excelPath) seenExcel.add(excelPath.toLowerCase());
        if (assemblyPath) seenAsm.add(assemblyPath.toLowerCase());
        if (order.orderFolder) {
          seenOrderFolder.add(order.orderFolder.trim().replace(/[/\\]+$/, "").toLowerCase());
        }
        if (!includeCompleted && workflowComplete) continue;
        if (!order.orderFolder) continue;
        const folderKey = order.orderFolder.trim().replace(/[/\\]+$/, "").toLowerCase();
        // 同订单只展示一张（库内已按 exported_at 排序）
        if (rows.some((r) => (r.orderFolder || "").trim().replace(/[/\\]+$/, "").toLowerCase() === folderKey)) {
          continue;
        }
        const progress = countPartBomProgress(db, exportId);
        rows.push({
          exportId,
          assemblyPath,
          assemblyDisplayName: String(row[4] ?? "").trim() || pathLeafName(assemblyPath),
          excelPath,
          exportType: String(row[2] ?? ""),
          exportedAt: String(row[5] ?? ""),
          workflowComplete,
          itemCount: progress.itemCount,
          completedItemCount: progress.completedItemCount,
          orderFolder: order.orderFolder,
          orderFolderName: order.orderFolderName,
        });
      }
    }

    for (const h of history) {
      if (seenExcel.has(h.excelPath.toLowerCase()) || seenAsm.has(h.assemblyPath.toLowerCase())) {
        continue;
      }
      const order = orderFolderMeta(h.assemblyPath, h.excelPath);
      if (!order.orderFolder) continue;
      const folderKey = order.orderFolder.trim().replace(/[/\\]+$/, "").toLowerCase();
      if (seenOrderFolder.has(folderKey)) continue;
      seenOrderFolder.add(folderKey);
      rows.push({
        exportId: 0,
        assemblyPath: h.assemblyPath,
        assemblyDisplayName: pathLeafName(h.assemblyPath).replace(/\.sldasm$/i, ""),
        excelPath: h.excelPath,
        exportType: PART_BOM_EXPORT_TYPE,
        exportedAt: formatHistoryExportedAt(h.exportedAt),
        workflowComplete: false,
        itemCount: 0,
        completedItemCount: 0,
        orderFolder: order.orderFolder,
        orderFolderName: order.orderFolderName,
      });
    }

    sortPartBomExportRows(rows);

    return {
      success: true,
      message:
        rows.length > 0
          ? `共 ${rows.length} 张有订单/项目的零件 BOM`
          : "尚无落在订单/散件/打包机下的零件 BOM",
      dbPath: opened.dbPath,
      rows,
    };
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
      dbPath: opened.dbPath,
      rows: [],
    };
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}

/** 勾选 / 取消整张表完成 */
export async function setExportWorkflowComplete(options = {}) {
  const exportIdHint = Math.floor(Number(options.exportId) || 0);
  const excelPath = String(options.excelPath ?? "").trim();
  const assemblyPath = String(options.assemblyPath ?? "").trim();
  const exportType =
    String(options.exportType ?? "").trim() || PART_BOM_EXPORT_TYPE;
  const assemblyDisplayName = String(options.assemblyDisplayName ?? "").trim();
  const workflowComplete = Boolean(options.workflowComplete);

  if (exportIdHint <= 0 && !excelPath && !assemblyPath) {
    return { success: false, message: "exportId / excelPath / assemblyPath 不能为空", changed: 0 };
  }

  // Excel 仍在磁盘但库漏写：先补入库再勾选
  if (excelPath && existsSync(excelPath) && assemblyPath) {
    const openedProbe = await openWorkflowDb();
    let needSync = true;
    if (openedProbe.db) {
      try {
        const id = resolveExportId(openedProbe.db, {
          exportIdHint,
          excelPath,
          assemblyPath,
          exportType,
        });
        needSync = id <= 0;
      } finally {
        try {
          openedProbe.db.close();
        } catch {
          /* ignore */
        }
      }
    }
    if (needSync) {
      try {
        await syncAssemblyBomFromExcel({
          assemblyPath,
          excelPath,
          exportType,
          assemblyDisplayName:
            assemblyDisplayName || pathLeafName(assemblyPath).replace(/\.sldasm$/i, ""),
        });
      } catch {
        /* ignore，后面仍可走 stub */
      }
    }
  }

  const opened = await openWorkflowDb({ createIfMissing: true });
  if (!opened.db) {
    return { success: false, message: "无法打开数据库", changed: 0 };
  }
  const db = opened.db;
  try {
    ensureSchema(db);
    let exportId = resolveExportId(db, {
      exportIdHint,
      excelPath,
      assemblyPath,
      exportType,
    });

    // 历史有记录但 Excel 已删：写一条空头表，允许勾选完成（备料本就不会统计它）
    if (exportId <= 0 && assemblyPath && excelPath) {
      exportId = insertExportStub(db, {
        assemblyPath,
        excelPath,
        exportType,
        assemblyDisplayName,
      });
    }

    if (exportId <= 0) {
      return {
        success: false,
        message: "未找到对应的零件 BOM 导出记录（Excel 可能已移动或删除，且缺少装配体路径）",
        changed: 0,
      };
    }

    db.run(`UPDATE bom_exports SET workflow_complete = ? WHERE id = ?`, [
      workflowComplete ? 1 : 0,
      exportId,
    ]);
    await persistDb(db, opened.dbPath);
    return {
      success: true,
      message: workflowComplete ? "已勾选为完成" : "已取消完成",
      changed: 1,
      exportId,
      workflowComplete,
    };
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
      changed: 0,
    };
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}

/** 备料：未完成表零件汇总 + 整机反查 */
export async function aggregateIncompletePartBom(options = {}) {
  const keyword = String(options.partNameKeyword ?? "").trim().toLowerCase();
  const opened = await openWorkflowDb();
  if (!opened.db) {
    return {
      success: true,
      message: "数据库尚不存在",
      dbPath: opened.dbPath,
      incompleteExportCount: 0,
      rows: [],
    };
  }
  const db = opened.db;
  try {
    const hasComplete = tableColumnExists(db, "bom_exports", "workflow_complete");
    const hasSection = tableColumnExists(db, "bom_export_items", "section_name");
    const typeKey = PART_BOM_EXPORT_TYPE.replace(/'/g, "''");
    const completeFilter = hasComplete ? "AND COALESCE(e.workflow_complete, 0) = 0" : "";
    const sectionSelect = hasSection
      ? "COALESCE(NULLIF(TRIM(i.section_name), ''), '全部')"
      : "'全部'";
    const sectionFilter = hasSection
      ? "AND TRIM(COALESCE(i.section_name, '')) != '目录'"
      : "";

    const detail = db.exec(
      `SELECT e.id, e.assembly_path, e.assembly_display_name, e.excel_path,
              i.part_name, i.category_group, i.quantity, ${sectionSelect} AS section_name,
              COALESCE(TRIM(i.dimension), '') AS dimension
       FROM bom_export_items i
       INNER JOIN bom_exports e ON e.id = i.export_id
       WHERE lower(e.export_type) = lower('${typeKey}')
         ${completeFilter}
         ${sectionFilter}
       ORDER BY i.part_name COLLATE NOCASE, e.id, section_name`,
    );

    const agg = new Map();
    if (detail.length) {
      for (const row of detail[0].values) {
        const exportId = Number(row[0] ?? 0);
        const assemblyPath = String(row[1] ?? "");
        const assemblyDisplayName =
          String(row[2] ?? "").trim() || pathLeafName(assemblyPath);
        const excelPath = String(row[3] ?? "");
        const partName = String(row[4] ?? "").trim();
        const categoryGroup = String(row[5] ?? "").trim();
        const quantity = Number(row[6] ?? 0) || 0;
        const sectionName = String(row[7] ?? "").trim() || "全部";
        const dimension = String(row[8] ?? "").trim();
        if (!partName || quantity <= 0) continue;
        if (keyword && !partName.toLowerCase().includes(keyword)) continue;
        const order = orderFolderMeta(assemblyPath, excelPath);
        // 备料只统计有订单/项目路径的来源
        if (!order.orderFolder) continue;

        const key = `${partName.toLowerCase()}\0${categoryGroup.toLowerCase()}`;
        let bucket = agg.get(key);
        if (!bucket) {
          bucket = {
            partName,
            categoryGroup,
            totalQuantity: 0,
            dimension: "",
            _dims: new Set(),
            sources: [],
          };
          agg.set(key, bucket);
        }
        bucket.totalQuantity += quantity;
        if (dimension) bucket._dims.add(dimension);
        const existingSrc = bucket.sources.find(
          (s) =>
            s.exportId === exportId &&
            String(s.sectionName).toLowerCase() === sectionName.toLowerCase(),
        );
        if (existingSrc) {
          existingSrc.quantity += quantity;
        } else {
          bucket.sources.push({
            exportId,
            assemblyPath,
            assemblyDisplayName,
            excelPath,
            sectionName,
            quantity,
            orderFolder: order.orderFolder,
            orderFolderName: order.orderFolderName,
          });
        }
      }
    }

    const rows = [...agg.values()].map((row) => {
      const dims = [...row._dims];
      return {
        partName: row.partName,
        categoryGroup: row.categoryGroup,
        totalQuantity: row.totalQuantity,
        dimension: dims.join(" / "),
        sources: row.sources.sort(
          (a, b) =>
            String(a.assemblyDisplayName).localeCompare(String(b.assemblyDisplayName), "zh-CN") ||
            String(a.sectionName).localeCompare(String(b.sectionName), "zh-CN"),
        ),
      };
    });
    rows.sort(
      (a, b) =>
        productionCategoryRank(a.categoryGroup) - productionCategoryRank(b.categoryGroup) ||
        String(a.partName).localeCompare(String(b.partName), "zh-CN"),
    );

    const scopedIncomplete = db.exec(
      `SELECT e.id, e.assembly_path, e.excel_path FROM bom_exports e
       WHERE lower(e.export_type) = lower('${typeKey}')
       ${completeFilter}`,
    );
    let scopedIncompleteCount = 0;
    if (scopedIncomplete.length) {
      for (const row of scopedIncomplete[0].values) {
        const order = orderFolderMeta(String(row[1] ?? ""), String(row[2] ?? ""));
        if (order.orderFolder) scopedIncompleteCount += 1;
      }
    }

    return {
      success: true,
      message:
        rows.length > 0
          ? `未完成订单表 ${scopedIncompleteCount} 张，汇总 ${rows.length} 种零件`
          : scopedIncompleteCount > 0
            ? "未完成订单表中尚无零件明细"
            : "没有未完成且带订单/项目的零件 BOM 表",
      dbPath: opened.dbPath,
      incompleteExportCount: scopedIncompleteCount,
      rows,
    };
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
      dbPath: opened.dbPath,
      incompleteExportCount: 0,
      rows: [],
    };
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}
