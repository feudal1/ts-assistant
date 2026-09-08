/**
 * 流程大厅 · 零件 BOM 完成勾选与备料汇总（chat-proxy 端）
 * 读写 bom_workflow.db：workflow_complete + 按零件汇总未完成表需求，反查整机 section_name。
 */
import { createRequire } from "node:module";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { syncAssemblyBomFromExcel } from "./assemblyBomDb.mjs";
import { listManualPrepItems } from "./manualMaterialPrepDb.mjs";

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

/** 规格/展开尺寸：按数字分量升序，空尺寸靠后（如 8x200x500） */
function compareSpecDimension(a, b) {
  const da = String(a ?? "").trim();
  const db = String(b ?? "").trim();
  if (!da && !db) return 0;
  if (!da) return 1;
  if (!db) return -1;
  const numsA = da.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  const numsB = db.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  const n = Math.max(numsA.length, numsB.length);
  for (let i = 0; i < n; i++) {
    const xa = numsA[i];
    const xb = numsB[i];
    if (xa === undefined && xb === undefined) break;
    if (xa === undefined) return -1;
    if (xb === undefined) return 1;
    if (xa !== xb) return xa - xb;
  }
  return da.localeCompare(db, "zh-CN", { numeric: true, sensitivity: "base" });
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
  return repairDuplicateBomExportIds(db);
}

/**
 * 无主键时可能出现同 id 多行（如 6.13 与 8.9吴卫平 都是 178）。
 * 保留最小 rowid 的原 id，其余改成新 id，并尽量重建 PRIMARY KEY。
 * @returns {boolean} 是否改写了库内容（调用方应 persist）
 */
function repairDuplicateBomExportIds(db) {
  let changed = false;
  try {
    const nullIds = db.exec(
      `SELECT COUNT(*) FROM bom_exports WHERE id IS NULL OR id = 0`,
    );
    if (Number(nullIds[0]?.values?.[0]?.[0] ?? 0) > 0) {
      db.run(`UPDATE bom_exports SET id = rowid WHERE id IS NULL OR id = 0`);
      changed = true;
    }
  } catch {
    /* ignore */
  }
  try {
    const dups = db.exec(`
      SELECT id FROM bom_exports
      WHERE id IS NOT NULL AND id > 0
      GROUP BY id HAVING COUNT(*) > 1
    `);
    if (dups.length && dups[0].values.length) {
      let nextId = Number(
        db.exec(`SELECT IFNULL(MAX(id), 0) FROM bom_exports`)[0]?.values?.[0]?.[0] ?? 0,
      );
      for (const row of dups[0].values) {
        const badId = Number(row[0] ?? 0);
        if (badId <= 0) continue;
        const rows = db.exec(
          `SELECT rowid FROM bom_exports WHERE id = ${badId} ORDER BY rowid ASC`,
        );
        if (!rows.length || rows[0].values.length < 2) continue;
        for (let i = 1; i < rows[0].values.length; i++) {
          const rid = Number(rows[0].values[i][0] ?? 0);
          if (rid <= 0) continue;
          nextId += 1;
          db.run(`UPDATE bom_exports SET id = ${nextId} WHERE rowid = ${rid}`);
          changed = true;
        }
      }
    }
  } catch {
    /* ignore */
  }
  try {
    const info = db.exec(`PRAGMA table_info(bom_exports)`);
    if (!info.length) return changed;
    const idCol = info[0].values.find((r) => String(r[1]) === "id");
    const isPk = idCol && Number(idCol[5] ?? 0) === 1;
    if (isPk) return changed;
    const hasComplete = info[0].values.some((r) => String(r[1]) === "workflow_complete");
    db.run(`
      CREATE TABLE bom_exports__pk_fix (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        assembly_path TEXT NOT NULL,
        export_type TEXT NOT NULL,
        excel_path TEXT NOT NULL,
        assembly_display_name TEXT,
        exported_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        ${hasComplete ? ", workflow_complete INTEGER NOT NULL DEFAULT 0" : ""}
      );
    `);
    if (hasComplete) {
      db.run(`
        INSERT INTO bom_exports__pk_fix
          (id, assembly_path, export_type, excel_path, assembly_display_name, exported_at, workflow_complete)
        SELECT id, assembly_path, export_type, excel_path, assembly_display_name, exported_at,
               COALESCE(workflow_complete, 0)
        FROM bom_exports
        WHERE id IS NOT NULL AND id > 0
        ORDER BY id
      `);
    } else {
      db.run(`
        INSERT INTO bom_exports__pk_fix
          (id, assembly_path, export_type, excel_path, assembly_display_name, exported_at)
        SELECT id, assembly_path, export_type, excel_path, assembly_display_name, exported_at
        FROM bom_exports
        WHERE id IS NOT NULL AND id > 0
        ORDER BY id
      `);
    }
    db.run(`DROP TABLE bom_exports`);
    db.run(`ALTER TABLE bom_exports__pk_fix RENAME TO bom_exports`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_be_excel_path ON bom_exports(excel_path)`);
    changed = true;
  } catch {
    /* ignore */
  }
  return changed;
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
  const repaired = ensureSchema(db);
  if (repaired) {
    try {
      await persistDb(db, dbPath);
    } catch {
      /* ignore */
    }
  }
  return { db, dbPath, missing: false };
}

function resolveExportId(db, { exportIdHint = 0, excelPath = "", assemblyPath = "", exportType = "" } = {}) {
  // 优先 Excel 路径：避免历史重复 id 误命中其它订单
  if (excelPath) {
    const key = excelPath.replace(/'/g, "''");
    const hit = db.exec(
      `SELECT id FROM bom_exports WHERE lower(excel_path) = lower('${key}') ORDER BY id DESC LIMIT 1`,
    );
    const byExcel = Number(hit[0]?.values?.[0]?.[0] ?? 0);
    if (byExcel > 0) return byExcel;
  }
  let exportId = Math.floor(Number(exportIdHint) || 0);
  if (exportId > 0) {
    const hit = db.exec(`SELECT id FROM bom_exports WHERE id = ${exportId} LIMIT 1`);
    if (hit[0]?.values?.length) return exportId;
    exportId = 0;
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

function stripCadExt(name) {
  return String(name ?? "")
    .trim()
    .replace(/\.(sldprt|sldasm|prt|asm)$/i, "");
}

function mostFrequentNumber(nums) {
  const counts = new Map();
  for (const n of nums) counts.set(n, (counts.get(n) || 0) + 1);
  let best = nums[0] || 0;
  let bestC = 0;
  for (const [n, c] of counts) {
    if (c > bestC || (c === bestC && n < best)) {
      best = n;
      bestC = c;
    }
  }
  return best;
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

function normalizeOrderFolderKey(folder) {
  return String(folder ?? "")
    .trim()
    .replace(/[/\\]+$/, "")
    .toLowerCase();
}

/**
 * 同一订单/项目只保留一张零件 BOM：删除同 orderFolder 下较旧的记录。
 * 若被删记录已勾选完成，把完成态继承到保留的那张，避免「点完成 → 刷新又冒出未完成」。
 * @returns 删除条数
 */
function dedupePartBomsByOrderFolder(db, { keepExportId = 0 } = {}) {
  const typeKey = PART_BOM_EXPORT_TYPE.replace(/'/g, "''");
  const hasComplete = tableColumnExists(db, "bom_exports", "workflow_complete");
  const cols = hasComplete
    ? "id, assembly_path, excel_path, exported_at, COALESCE(workflow_complete, 0)"
    : "id, assembly_path, excel_path, exported_at";
  const res = db.exec(
    `SELECT ${cols}
     FROM bom_exports
     WHERE lower(export_type) = lower('${typeKey}')
     ORDER BY exported_at DESC, id DESC`,
  );
  if (!res.length) return 0;

  /** @type {Map<string, number>} orderFolderLower -> keepId */
  const keepByFolder = new Map();
  /** @type {Map<string, boolean>} 该订单是否曾有完成勾选 */
  const folderHadComplete = new Map();
  /** @type {{ id: number, folderKey: string }[]} */
  const victims = [];
  const keepHint = Math.floor(Number(keepExportId) || 0);

  for (const row of res[0].values) {
    const id = Number(row[0] ?? 0);
    const assemblyPath = String(row[1] ?? "");
    const excelPath = String(row[2] ?? "");
    const complete = hasComplete ? Number(row[4] ?? 0) !== 0 : false;
    const order = orderFolderMeta(assemblyPath, excelPath);
    if (!order.orderFolder) continue;
    const key = normalizeOrderFolderKey(order.orderFolder);
    if (complete) folderHadComplete.set(key, true);
    if (keepHint > 0 && id === keepHint) {
      // 强制保留当前写入的 id；若该项目此前已有 keep，则旧 keep 改列为 victim
      const prev = keepByFolder.get(key);
      if (prev && prev !== id) victims.push({ id: prev, folderKey: key });
      keepByFolder.set(key, id);
      continue;
    }
    if (!keepByFolder.has(key)) {
      keepByFolder.set(key, id);
    } else if (keepByFolder.get(key) !== id) {
      victims.push({ id, folderKey: key });
    }
  }

  if (hasComplete) {
    for (const [folderKey, keepId] of keepByFolder) {
      if (!folderHadComplete.get(folderKey)) continue;
      db.run(`UPDATE bom_exports SET workflow_complete = 1 WHERE id = ?`, [keepId]);
    }
  }

  for (const { id } of victims) {
    deleteExportCascade(db, id);
  }
  return victims.length;
}

/** 列出同订单/项目下全部零件 BOM 导出 id（用于整单勾选完成） */
function listPartBomExportIdsInOrderFolder(db, orderFolder) {
  const key = normalizeOrderFolderKey(orderFolder);
  if (!key) return [];
  const typeKey = PART_BOM_EXPORT_TYPE.replace(/'/g, "''");
  const res = db.exec(
    `SELECT id, assembly_path, excel_path
     FROM bom_exports
     WHERE lower(export_type) = lower('${typeKey}')`,
  );
  if (!res.length) return [];
  const ids = [];
  for (const row of res[0].values) {
    const id = Number(row[0] ?? 0);
    const order = orderFolderMeta(String(row[1] ?? ""), String(row[2] ?? ""));
    if (!order.orderFolder) continue;
    if (normalizeOrderFolderKey(order.orderFolder) !== key) continue;
    if (id > 0) ids.push(id);
  }
  return ids;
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

  // 导出历史有、库里没有：自动从 Excel 补入库。
  // 同订单已有零件 BOM 时不再补其它装配体，否则会顶掉刚勾选的完成态。
  if (history.length) {
    const openedProbe = await openWorkflowDb();
    const known = new Set();
    const knownOrderFolders = new Set();
    if (openedProbe.db) {
      try {
        const typeKey = PART_BOM_EXPORT_TYPE.replace(/'/g, "''");
        const res = openedProbe.db.exec(
          `SELECT excel_path, assembly_path FROM bom_exports
           WHERE lower(export_type) = lower('${typeKey}')`,
        );
        if (res.length) {
          for (const row of res[0].values) {
            const excelPath = String(row[0] ?? "");
            const assemblyPath = String(row[1] ?? "");
            known.add(excelPath.toLowerCase());
            known.add(assemblyPath.toLowerCase());
            const order = orderFolderMeta(assemblyPath, excelPath);
            if (order.orderFolder) {
              knownOrderFolders.add(normalizeOrderFolderKey(order.orderFolder));
            }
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
      const folderKey = normalizeOrderFolderKey(order.orderFolder);
      if (folderKey && knownOrderFolders.has(folderKey)) continue;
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
          if (folderKey) knownOrderFolders.add(folderKey);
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
      // 有订单目录时同一订单只展示一张（库内已按 exported_at 排序）；
      // 无法按目录归类的服务器 BOM 也要展示，不能因路径不含「订单/散件/打包机」而丢失。
      if (order.orderFolder) {
        const folderKey = order.orderFolder.trim().replace(/[/\\]+$/, "").toLowerCase();
        if (rows.some((r) => (r.orderFolder || "").trim().replace(/[/\\]+$/, "").toLowerCase() === folderKey)) {
          continue;
        }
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
      if (order.orderFolder) {
        const folderKey = order.orderFolder.trim().replace(/[/\\]+$/, "").toLowerCase();
        if (seenOrderFolder.has(folderKey)) continue;
        seenOrderFolder.add(folderKey);
      }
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
          ? `共 ${rows.length} 张服务器零件 BOM`
          : "服务器尚无零件 BOM",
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

    // 同订单可能有多张零件 BOM：整单一起勾选/取消，避免勾一张又冒出另一张
    const header = db.exec(
      `SELECT assembly_path, excel_path FROM bom_exports WHERE id = ${exportId} LIMIT 1`,
    );
    const headerAsm = String(header[0]?.values?.[0]?.[0] ?? assemblyPath);
    const headerExcel = String(header[0]?.values?.[0]?.[1] ?? excelPath);
    const order = orderFolderMeta(headerAsm, headerExcel);
    let changed = 1;
    if (order.orderFolder) {
      const siblingIds = listPartBomExportIdsInOrderFolder(db, order.orderFolder);
      for (const id of siblingIds) {
        if (id === exportId) continue;
        db.run(`UPDATE bom_exports SET workflow_complete = ? WHERE id = ?`, [
          workflowComplete ? 1 : 0,
          id,
        ]);
        changed += 1;
      }
    }

    await persistDb(db, opened.dbPath);
    return {
      success: true,
      message: workflowComplete
        ? changed > 1
          ? `已勾选为完成（同订单共 ${changed} 张）`
          : "已勾选为完成"
        : changed > 1
          ? `已取消完成（同订单共 ${changed} 张）`
          : "已取消完成",
      changed,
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
      const dims = [...row._dims].sort(compareSpecDimension);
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
        compareSpecDimension(a.dimension, b.dimension) ||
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

/** 整机目录：未完成表 Excel「目录」页整机汇总 + 订单来源反查 */
export async function aggregateIncompleteMachineCatalog(options = {}) {
  const keyword = String(options.machineNameKeyword ?? "").trim().toLowerCase();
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
    if (!hasSection) {
      return {
        success: true,
        message: "数据库尚无目录分页字段，请先从 Excel 刷新零件 BOM",
        dbPath: opened.dbPath,
        incompleteExportCount: 0,
        rows: [],
      };
    }
    const typeKey = PART_BOM_EXPORT_TYPE.replace(/'/g, "''");
    const completeFilter = hasComplete ? "AND COALESCE(e.workflow_complete, 0) = 0" : "";

    const detail = db.exec(
      `SELECT e.id, e.assembly_path, e.assembly_display_name, e.excel_path,
              i.part_name, i.category_group, i.quantity,
              COALESCE(TRIM(i.dimension), '') AS dimension,
              COALESCE(TRIM(i.paint_status), '') AS paint_status,
              COALESCE(TRIM(i.paint_color), '') AS paint_color
       FROM bom_export_items i
       INNER JOIN bom_exports e ON e.id = i.export_id
       WHERE lower(e.export_type) = lower('${typeKey}')
         ${completeFilter}
         AND TRIM(COALESCE(i.section_name, '')) = '目录'
       ORDER BY i.part_name COLLATE NOCASE, e.id`,
    );

    const sourceDetails = [detail].filter(
      (result) => result.length && result[0].values.length,
    );

    const agg = new Map();
    for (const sourceDetail of sourceDetails) {
      for (const row of sourceDetail[0].values) {
        const exportId = Number(row[0] ?? 0);
        const assemblyPath = String(row[1] ?? "");
        const assemblyDisplayName =
          String(row[2] ?? "").trim() || pathLeafName(assemblyPath);
        const excelPath = String(row[3] ?? "");
        const machineName = String(row[4] ?? "").trim();
        const categoryGroup = String(row[5] ?? "").trim() || "目录";
        const quantity = Number(row[6] ?? 0) || 0;
        const dimension = String(row[7] ?? "").trim();
        const paintStatus = String(row[8] ?? "").trim();
        const paintColor = String(row[9] ?? "").trim();
        if (!machineName || quantity <= 0) continue;
        if (keyword && !machineName.toLowerCase().includes(keyword)) continue;
        const order = orderFolderMeta(assemblyPath, excelPath);
        if (!order.orderFolder) continue;

        const key = machineName.toLowerCase();
        let bucket = agg.get(key);
        if (!bucket) {
          bucket = {
            machineName,
            categoryGroup,
            totalQuantity: 0,
            _dims: new Set(),
            _paints: new Set(),
            _colors: new Set(),
            sources: [],
          };
          agg.set(key, bucket);
        }
        bucket.totalQuantity += quantity;
        if (dimension) bucket._dims.add(dimension);
        if (paintStatus) bucket._paints.add(paintStatus);
        if (paintColor) bucket._colors.add(paintColor);
        if (categoryGroup && categoryGroup !== "目录") {
          bucket.categoryGroup = categoryGroup;
        }
        const existingSrc = bucket.sources.find((s) => s.exportId === exportId);
        if (existingSrc) {
          existingSrc.quantity += quantity;
        } else {
          bucket.sources.push({
            exportId,
            assemblyPath,
            assemblyDisplayName,
            excelPath,
            quantity,
            orderFolder: order.orderFolder,
            orderFolderName: order.orderFolderName,
            categoryGroup,
            dimension,
            paintStatus,
            paintColor,
          });
        }
      }
    }

    const rows = [...agg.values()].map((row) => ({
      machineName: row.machineName,
      categoryGroup: row.categoryGroup,
      totalQuantity: row.totalQuantity,
      dimension: [...row._dims].join(" / "),
      paintStatus: [...row._paints].join(" / "),
      paintColor: [...row._colors].join(" / "),
      sources: row.sources.sort(
        (a, b) =>
          String(a.orderFolderName || "").localeCompare(String(b.orderFolderName || ""), "zh-CN") ||
          String(a.assemblyDisplayName).localeCompare(String(b.assemblyDisplayName), "zh-CN"),
      ),
    }));
    rows.sort((a, b) =>
      String(a.machineName).localeCompare(String(b.machineName), "zh-CN"),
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
          ? `未完成订单表 ${scopedIncompleteCount} 张，汇总 ${rows.length} 种整机`
          : scopedIncompleteCount > 0
            ? "未完成订单表中尚无整机分段（零件行无 section_name，且无目录页）"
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

/**
 * 右键「标注为整机」登记清单：bom_workflow.db 中「喷漆单位零件BOM」导出记录的
 * assembly_path 即整机（含零件整机）自身完整路径；同名多路径全保留，按路径去重。
 */
export async function listRegisteredWholeMachines() {
  const opened = await openWorkflowDb();
  if (!opened.db) {
    return { success: true, message: "bom_workflow.db 尚不存在", rows: [] };
  }
  const db = opened.db;
  try {
    const typeKey = PART_BOM_EXPORT_TYPE.replace(/'/g, "''");
    const detail = db.exec(
      `SELECT assembly_display_name, assembly_path, exported_at FROM bom_exports
       WHERE lower(export_type) = lower('${typeKey}')
       ORDER BY assembly_display_name COLLATE NOCASE, exported_at DESC`,
    );
    const rows = [];
    const seen = new Set();
    for (const row of detail[0]?.values ?? []) {
      const assemblyPath = String(row[1] ?? "").trim();
      if (!assemblyPath) continue;
      const key = assemblyPath.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const displayName =
        String(row[0] ?? "").trim() ||
        pathLeafName(assemblyPath).replace(/\.(sldasm|sldprt)$/i, "");
      rows.push({
        machineName: displayName,
        assemblyPath,
        exportedAt: String(row[2] ?? ""),
      });
    }
    return { success: true, message: `登记整机 ${rows.length} 台`, rows };
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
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

/**
 * 手动备料：按零件名反查整机 BOM（喷漆单位零件BOM 的 section_name）。
 * 含已完成表；不限订单路径。目录页排除。无分段时回退为装配体名。
 */
export async function lookupPartBomMachinesForPart(partName) {
  const rawName = String(partName ?? "").trim();
  const normalized = stripCadExt(rawName);
  if (!normalized) {
    return {
      success: false,
      message: "缺少零件名称",
      partName: rawName,
      matchedPartNames: [],
      machines: [],
    };
  }
  const opened = await openWorkflowDb();
  if (!opened.db) {
    return {
      success: true,
      message: "整机 BOM 数据库尚不存在",
      dbPath: opened.dbPath,
      partName: rawName,
      matchedPartNames: [],
      machines: [],
    };
  }
  const db = opened.db;
  try {
    const hasSection = tableColumnExists(db, "bom_export_items", "section_name");
    const typeKey = PART_BOM_EXPORT_TYPE.replace(/'/g, "''");
    const nameKey = normalized.toLowerCase().replace(/'/g, "''");
    const sectionSelect = hasSection
      ? "COALESCE(NULLIF(TRIM(i.section_name), ''), '')"
      : "''";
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
         ${sectionFilter}
         AND (
           LOWER(TRIM(i.part_name)) = '${nameKey}'
           OR LOWER(TRIM(i.part_name)) = '${nameKey}.sldprt'
           OR LOWER(TRIM(i.part_name)) = '${nameKey}.sldasm'
         )
       ORDER BY section_name COLLATE NOCASE, e.id`,
    );

    const matchedNames = new Set();
    /** @type {Map<string, any>} */
    const agg = new Map();
    if (detail.length) {
      for (const row of detail[0].values) {
        const exportId = Number(row[0] ?? 0);
        const assemblyPath = String(row[1] ?? "");
        const assemblyDisplayName =
          String(row[2] ?? "").trim() || pathLeafName(assemblyPath).replace(/\.sldasm$/i, "");
        const excelPath = String(row[3] ?? "");
        const itemPartName = String(row[4] ?? "").trim();
        const categoryGroup = String(row[5] ?? "").trim();
        const quantity = Number(row[6] ?? 0) || 0;
        const sectionName = String(row[7] ?? "").trim();
        const dimension = String(row[8] ?? "").trim();
        if (!itemPartName || quantity <= 0) continue;
        if (stripCadExt(itemPartName).toLowerCase() !== normalized.toLowerCase()) continue;
        matchedNames.add(itemPartName);

        const machineName =
          sectionName && sectionName !== "全部" ? sectionName : assemblyDisplayName || "未分段";
        if (!machineName) continue;

        const order = orderFolderMeta(assemblyPath, excelPath);
        const key = machineName.toLowerCase();
        let bucket = agg.get(key);
        if (!bucket) {
          bucket = {
            machineName,
            categoryGroup,
            _qtys: [],
            _dims: new Set(),
            sources: [],
          };
          agg.set(key, bucket);
        }
        if (categoryGroup && !bucket.categoryGroup) bucket.categoryGroup = categoryGroup;
        bucket._qtys.push(quantity);
        if (dimension) bucket._dims.add(dimension);
        const existingSrc = bucket.sources.find(
          (s) =>
            s.exportId === exportId &&
            String(s.sectionName).toLowerCase() === (sectionName || machineName).toLowerCase(),
        );
        if (existingSrc) {
          existingSrc.quantity += quantity;
        } else {
          bucket.sources.push({
            exportId,
            assemblyPath,
            assemblyDisplayName,
            excelPath,
            sectionName: sectionName || machineName,
            quantity,
            orderFolder: order.orderFolder,
            orderFolderName: order.orderFolderName,
          });
        }
      }
    }

    const machines = [...agg.values()].map((row) => {
      const qtys = row._qtys;
      const quantityPerMachine = mostFrequentNumber(qtys);
      return {
        machineName: row.machineName,
        quantityPerMachine,
        quantityMin: qtys.length ? Math.min(...qtys) : 0,
        quantityMax: qtys.length ? Math.max(...qtys) : 0,
        categoryGroup: row.categoryGroup || "",
        dimension: [...row._dims].sort(compareSpecDimension).join(" / "),
        sourceCount: row.sources.length,
        sources: row.sources.sort(
          (a, b) =>
            String(a.orderFolderName || "").localeCompare(String(b.orderFolderName || ""), "zh-CN") ||
            String(a.assemblyDisplayName).localeCompare(String(b.assemblyDisplayName), "zh-CN"),
        ),
      };
    });
    machines.sort((a, b) =>
      String(a.machineName).localeCompare(String(b.machineName), "zh-CN"),
    );

    const matchedPartNames = [...matchedNames];
    return {
      success: true,
      message: machines.length
        ? `在 ${machines.length} 种整机 BOM 中找到「${rawName}」`
        : `整机 BOM 中未找到零件「${rawName}」`,
      dbPath: opened.dbPath,
      partName: rawName,
      matchedPartNames,
      machines,
    };
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
      dbPath: opened.dbPath,
      partName: rawName,
      matchedPartNames: [],
      machines: [],
    };
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}

function partMatchKey(name) {
  return stripCadExt(name).toLowerCase();
}

function prepQuantityFor(stock, partName) {
  const hit = stock.get(partMatchKey(partName));
  return hit ? hit.quantity : 0;
}

/**
 * 手动备料 × 整机 BOM：每种整机独立计算「当前备料能做几台」（向下取整，不够为 0），
 * 以及按目标台数还差哪些零件、差几个。
 * 可做台数互斥：同一批零件不能同时计入多种整机。
 */
export async function computeManualPrepMachineCapacity(options = {}) {
  const keyword = String(options.keyword ?? "").trim().toLowerCase();
  const machineNameFilter = String(options.machineName ?? "").trim();
  const targetUnits = Math.max(1, Math.floor(Number(options.targetUnits) || 1));
  const includeAllParts = options.includeAllParts !== false;

  const prep = await listManualPrepItems();
  /** @type {Map<string, { partName: string, quantity: number }>} */
  const stock = new Map();
  for (const it of prep.items || []) {
    const key = partMatchKey(it.partName);
    if (!key) continue;
    const prev = stock.get(key);
    if (prev) prev.quantity += Number(it.quantity) || 0;
    else stock.set(key, { partName: it.partName, quantity: Number(it.quantity) || 0 });
  }

  const opened = await openWorkflowDb();
  if (!opened.db) {
    return {
      success: true,
      message: "整机 BOM 数据库尚不存在",
      dbPath: opened.dbPath,
      prepDbPath: prep.dbPath || "",
      prepItemCount: stock.size,
      targetUnits,
      makeableMachineCount: 0,
      makeableUnitTotal: 0,
      machines: [],
    };
  }

  const db = opened.db;
  try {
    const hasSection = tableColumnExists(db, "bom_export_items", "section_name");
    const typeKey = PART_BOM_EXPORT_TYPE.replace(/'/g, "''");
    const sectionSelect = hasSection
      ? "COALESCE(NULLIF(TRIM(i.section_name), ''), '')"
      : "''";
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
         ${sectionFilter}
       ORDER BY e.id, section_name COLLATE NOCASE, i.part_name COLLATE NOCASE`,
    );

    /**
     * machineKey -> {
     *   machineName,
     *   templates: Map<exportKey, template>
     * }
     */
    const machinesAgg = new Map();
    if (detail.length) {
      for (const row of detail[0].values) {
        const exportId = Number(row[0] ?? 0);
        const assemblyPath = String(row[1] ?? "");
        const assemblyDisplayName =
          String(row[2] ?? "").trim() || pathLeafName(assemblyPath).replace(/\.sldasm$/i, "");
        const excelPath = String(row[3] ?? "");
        const itemPartName = String(row[4] ?? "").trim();
        const categoryGroup = String(row[5] ?? "").trim();
        const quantity = Number(row[6] ?? 0) || 0;
        const sectionName = String(row[7] ?? "").trim();
        const dimension = String(row[8] ?? "").trim();
        if (!itemPartName || quantity <= 0) continue;
        const partKey = partMatchKey(itemPartName);
        if (!partKey) continue;
        // 只认整机分段（section_name），避免把订单装配体名 / 工作表名当成一种整机
        if (
          !sectionName ||
          sectionName === "全部" ||
          sectionName === "目录" ||
          /^零件\s*BOM$/i.test(sectionName)
        ) {
          continue;
        }
        const machineName = sectionName;
        if (machineNameFilter && machineName.toLowerCase() !== machineNameFilter.toLowerCase()) {
          continue;
        }
        if (keyword && !machineName.toLowerCase().includes(keyword)) continue;

        const order = orderFolderMeta(assemblyPath, excelPath);
        const orderKey =
          normalizeOrderFolderKey(order.orderFolder) ||
          assemblyPath.trim().replace(/[/\\]+$/, "").toLowerCase() ||
          `export:${exportId}`;
        // 同一整机名可出现在多个订单；按订单分行，避免旧单把新单盖掉。
        const machineKey = `${orderKey}\0${machineName.toLowerCase()}`;
        let machine = machinesAgg.get(machineKey);
        if (!machine) {
          machine = { machineName, machineKey, templates: new Map() };
          machinesAgg.set(machineKey, machine);
        }

        const exportKey = `${exportId}\0${(sectionName || machineName).toLowerCase()}`;
        let tpl = machine.templates.get(exportKey);
        if (!tpl) {
          tpl = {
            exportId,
            assemblyPath,
            assemblyDisplayName,
            excelPath,
            sectionName: sectionName || machineName,
            orderFolder: order.orderFolder,
            orderFolderName: order.orderFolderName,
            parts: new Map(),
          };
          machine.templates.set(exportKey, tpl);
        }

        let part = tpl.parts.get(partKey);
        if (!part) {
          part = {
            partName: stripCadExt(itemPartName),
            categoryGroup,
            dimension,
            quantity: 0,
          };
          tpl.parts.set(partKey, part);
        }
        part.quantity += quantity;
        if (categoryGroup && !part.categoryGroup) part.categoryGroup = categoryGroup;
        if (dimension && !part.dimension) part.dimension = dimension;
      }
    }

    const machines = [];
    for (const machine of machinesAgg.values()) {
      /** @type {any} */
      let canonical = null;
      for (const tpl of machine.templates.values()) {
        if (
          !canonical ||
          tpl.parts.size > canonical.parts.size ||
          (tpl.parts.size === canonical.parts.size && tpl.exportId > canonical.exportId)
        ) {
          canonical = tpl;
        }
      }
      if (!canonical || canonical.parts.size === 0) continue;

      const parts = [];
      let canMakeCount = Number.POSITIVE_INFINITY;
      let missingPartCount = 0;
      for (const part of canonical.parts.values()) {
        const need = part.quantity;
        if (need <= 0) continue;
        const prepQuantity = prepQuantityFor(stock, part.partName);
        const partCanMake = Math.floor(prepQuantity / need);
        if (partCanMake < canMakeCount) canMakeCount = partCanMake;
        const shortage = Math.max(0, need * targetUnits - prepQuantity);
        if (shortage > 0) missingPartCount += 1;
        if (includeAllParts || shortage > 0) {
          parts.push({
            partName: part.partName,
            categoryGroup: part.categoryGroup || "",
            dimension: part.dimension || "",
            quantityPerMachine: need,
            prepQuantity,
            canMakeCount: partCanMake,
            shortage,
          });
        }
      }
      if (!Number.isFinite(canMakeCount)) canMakeCount = 0;
      canMakeCount = Math.max(0, Math.floor(canMakeCount));

      parts.sort((a, b) => {
        const ds = (b.shortage || 0) - (a.shortage || 0);
        if (ds !== 0) return ds;
        const cat = productionCategoryRank(a.categoryGroup) - productionCategoryRank(b.categoryGroup);
        if (cat !== 0) return cat;
        return String(a.partName).localeCompare(String(b.partName), "zh-CN");
      });

      machines.push({
        machineKey: machine.machineKey,
        machineName: machine.machineName,
        partCount: canonical.parts.size,
        canMakeCount,
        missingPartCount,
        sourceCount: machine.templates.size,
        assemblyDisplayName: canonical.assemblyDisplayName || "",
        sectionName: canonical.sectionName || machine.machineName,
        orderFolderName: canonical.orderFolderName || "",
        parts,
      });
    }

    machines.sort((a, b) => {
      const byOrder = String(a.orderFolderName || "").localeCompare(
        String(b.orderFolderName || ""),
        "zh-CN",
      );
      if (byOrder !== 0) return byOrder;
      return String(a.machineName).localeCompare(String(b.machineName), "zh-CN");
    });

    const makeable = machines.filter((m) => m.canMakeCount > 0);
    const makeableUnitTotal = makeable.reduce((sum, m) => sum + m.canMakeCount, 0);
    return {
      success: true,
      message: machines.length
        ? `对照 ${machines.length} 条整机（同名可对应多个订单）：${makeable.length} 条可做至少 1 台`
        : "整机 BOM 中没有带分段名称的整机（请在 SolidWorks 里标注为整机）",
      dbPath: opened.dbPath,
      prepDbPath: prep.dbPath || "",
      prepItemCount: stock.size,
      targetUnits,
      makeableMachineCount: makeable.length,
      makeableUnitTotal,
      machines,
    };
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
      dbPath: opened.dbPath,
      prepDbPath: prep.dbPath || "",
      prepItemCount: stock.size,
      targetUnits,
      makeableMachineCount: 0,
      makeableUnitTotal: 0,
      machines: [],
    };
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}

/* ------------------------------------------------------------------ *
 * 流程大厅 · 零件 BOM 明细（网页端支持）
 * 与 Electron main.ts 的 bom-workflow:* IPC 保持同形状，让浏览器
 * 「查明细 / 勾选完成 / 从 Excel 刷新」无需 Electron 也能工作。
 * ------------------------------------------------------------------ */

/** 分类可选生产状态（与 src/bomWorkflowTypes.ts productionStatusOptions 一致） */
function productionStatusOptionsFor(categoryGroup) {
  const c = String(categoryGroup ?? "").trim();
  if (c === "钣金") return PRODUCTION_STATUSES.sheetMetal;
  if (c === "方管") return PRODUCTION_STATUSES.pipe;
  return PRODUCTION_STATUSES.purchased;
}

function productionStatusRank(categoryGroup, status) {
  const options = productionStatusOptionsFor(categoryGroup);
  const idx = options.indexOf(coerceProductionStatus(categoryGroup, status));
  return idx >= 0 ? idx : options.length;
}

function sortBomWorkflowItems(items) {
  return [...items].sort((a, b) => {
    const cat =
      productionCategoryRank(a.categoryGroup) - productionCategoryRank(b.categoryGroup);
    if (cat !== 0) return cat;
    const status =
      productionStatusRank(a.categoryGroup, a.productionStatus) -
      productionStatusRank(b.categoryGroup, b.productionStatus);
    if (status !== 0) return status;
    return String(a.partName).localeCompare(String(b.partName), "zh-CN");
  });
}

function bomItemKey(partName, categoryGroup) {
  return `${String(partName ?? "").trim().toLowerCase()}\0${String(categoryGroup ?? "").trim().toLowerCase()}`;
}

function migrateLegacyIsProduced(categoryGroup, isProduced) {
  return isProduced
    ? finalProductionStatus(categoryGroup)
    : PRODUCTION_DEFAULT;
}

function readBomItemProductionStatus(row, categoryGroup) {
  const fromColumn = String(row.production_status ?? "").trim();
  if (fromColumn) return coerceProductionStatus(categoryGroup, fromColumn);
  if (Object.prototype.hasOwnProperty.call(row, "is_produced")) {
    return migrateLegacyIsProduced(categoryGroup, Number(row.is_produced ?? 0) !== 0);
  }
  return PRODUCTION_DEFAULT;
}

/** 与 src/bomWorkflowTypes.ts shouldAppendProductionStatusLog 一致 */
function shouldAppendProductionStatusLog(previousStatus, nextStatus, options = {}) {
  const prev = String(previousStatus ?? "").trim();
  const next = String(nextStatus ?? "").trim();
  if (!next || prev === next) return false;
  if (!options.allowInitialDefault && !prev && next === PRODUCTION_DEFAULT) return false;
  return true;
}

/** 明细读取/写日志依赖的两张附表（旧库可能没有） */
function ensureBomWorkflowAuxTables(db) {
  try {
    db.run(`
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
      CREATE TABLE IF NOT EXISTS bom_export_item_status_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        export_id INTEGER NOT NULL,
        part_name TEXT NOT NULL,
        category_group TEXT NOT NULL,
        production_status TEXT NOT NULL,
        changed_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
      );
    `);
  } catch {
    /* ignore */
  }
}

function appendProductionStatusLog(db, exportId, partName, categoryGroup, productionStatus) {
  const status = coerceProductionStatus(categoryGroup, productionStatus);
  try {
    db.run(
      `INSERT INTO bom_export_item_status_log
        (export_id, part_name, category_group, production_status, changed_at)
       VALUES (?, ?, ?, ?, datetime('now','localtime'))`,
      [Math.floor(exportId), String(partName ?? ""), String(categoryGroup ?? ""), status],
    );
    const idRes = db.exec("SELECT last_insert_rowid()");
    const logId = Number(idRes[0]?.values?.[0]?.[0] ?? 0);
    const timeRes = db.exec(
      `SELECT changed_at FROM bom_export_item_status_log WHERE id = ${logId} LIMIT 1`,
    );
    const changedAt = String(timeRes[0]?.values?.[0]?.[0] ?? "");
    return logId > 0 ? { id: logId, productionStatus: status, changedAt } : null;
  } catch {
    return null;
  }
}

function loadStatusHistoryMap(db, exportId) {
  const map = new Map();
  try {
    const res = db.exec(
      `SELECT id, part_name, category_group, production_status, changed_at
       FROM bom_export_item_status_log
       WHERE export_id = ${Math.floor(exportId)}
       ORDER BY id DESC`,
    );
    if (!res.length) return map;
    for (const row of res[0].values) {
      const entry = {
        id: Number(row[0] ?? 0),
        productionStatus: String(row[3] ?? ""),
        changedAt: String(row[4] ?? ""),
      };
      const key = bomItemKey(String(row[1] ?? ""), String(row[2] ?? ""));
      const list = map.get(key) ?? [];
      list.push(entry);
      map.set(key, list);
    }
  } catch {
    /* ignore */
  }
  return map;
}

function readBomItemChildrenByExportId(db, exportId) {
  const map = new Map();
  try {
    const res = db.exec(
      `SELECT parent_part_name, part_name, quantity, dimension, category_group, paint_status, paint_color
       FROM bom_export_item_children
       WHERE export_id = ${Math.floor(exportId)}
       ORDER BY parent_part_name, row_index`,
    );
    if (!res.length) return map;
    for (const row of res[0].values) {
      const child = {
        partName: String(row[1] ?? ""),
        quantity: Number(row[2] ?? 1) || 1,
        dimension: String(row[3] ?? ""),
        categoryGroup: String(row[4] ?? ""),
        paintStatus: String(row[5] ?? ""),
        paintColor: String(row[6] ?? ""),
      };
      const parent = String(row[0] ?? "");
      const bucket = map.get(parent) ?? [];
      bucket.push(child);
      map.set(parent, bucket);
    }
  } catch {
    /* ignore */
  }
  return map;
}

function readBomItemsByExportId(db, exportId) {
  const hasSection = tableColumnExists(db, "bom_export_items", "section_name");
  const hasLegacy = tableColumnExists(db, "bom_export_items", "is_produced");
  const selectCols = [
    "id",
    "export_id",
    "row_index",
    "part_name",
    "quantity",
    "dimension",
    "category_group",
    "paint_status",
    "paint_color",
    "production_status",
    ...(hasLegacy ? ["is_produced"] : []),
    ...(hasSection ? ["section_name"] : []),
  ].join(", ");
  let res;
  try {
    res = db.exec(
      `SELECT ${selectCols} FROM bom_export_items WHERE export_id = ${Math.floor(exportId)}`,
    );
  } catch {
    return [];
  }
  if (!res.length) return [];
  const cols = res[0].columns;
  const get = (row, name) => {
    const idx = cols.indexOf(name);
    return idx >= 0 ? row[idx] : "";
  };
  const historyMap = loadStatusHistoryMap(db, exportId);
  const childrenMap = readBomItemChildrenByExportId(db, exportId);
  const items = res[0].values.map((row) => {
    const partName = String(get(row, "part_name") ?? "");
    const categoryGroup = String(get(row, "category_group") ?? "");
    const sectionName = hasSection ? String(get(row, "section_name") ?? "").trim() : "";
    const children = childrenMap.get(partName) ?? [];
    const statusRecord = { production_status: get(row, "production_status") };
    if (hasLegacy) statusRecord.is_produced = get(row, "is_produced");
    return {
      id: Number(get(row, "id") ?? 0),
      exportId: Number(get(row, "export_id") ?? 0),
      rowIndex: Number(get(row, "row_index") ?? 0),
      partName,
      quantity: Number(get(row, "quantity") ?? 1) || 1,
      dimension: String(get(row, "dimension") ?? ""),
      categoryGroup,
      paintStatus: String(get(row, "paint_status") ?? ""),
      paintColor: String(get(row, "paint_color") ?? ""),
      productionStatus: readBomItemProductionStatus(statusRecord, categoryGroup),
      sectionName: sectionName || undefined,
      statusHistory: historyMap.get(bomItemKey(partName, categoryGroup)) ?? [],
      children: children.length > 0 ? children : undefined,
      childCount: children.length > 0 ? children.length : undefined,
    };
  });
  return sortBomWorkflowItems(items);
}

function readBomExportByExcelPath(db, excelPath) {
  const hasComplete = tableColumnExists(db, "bom_exports", "workflow_complete");
  const cols = hasComplete
    ? "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at, workflow_complete"
    : "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at";
  const key = String(excelPath ?? "").trim().replace(/'/g, "''");
  if (!key) return null;
  const res = db.exec(
    `SELECT ${cols} FROM bom_exports WHERE lower(excel_path) = lower('${key}') LIMIT 1`,
  );
  if (!res.length || !res[0].values.length) return null;
  const row = res[0].values[0];
  return {
    id: Number(row[0] ?? 0),
    assemblyPath: String(row[1] ?? ""),
    exportType: String(row[2] ?? ""),
    excelPath: String(row[3] ?? ""),
    assemblyDisplayName: String(row[4] ?? ""),
    exportedAt: String(row[5] ?? ""),
    workflowComplete: hasComplete ? Number(row[6] ?? 0) !== 0 : false,
  };
}

function readBomItemById(db, itemId) {
  const id = Math.floor(Number(itemId) || 0);
  if (id <= 0) return null;
  let res;
  try {
    res = db.exec(
      `SELECT export_id, part_name, category_group, production_status
       FROM bom_export_items WHERE id = ${id} LIMIT 1`,
    );
  } catch {
    return null;
  }
  if (!res.length || !res[0].values.length) return null;
  const row = res[0].values[0];
  const categoryGroup = String(row[2] ?? "");
  return {
    exportId: Number(row[0] ?? 0),
    partName: String(row[1] ?? ""),
    categoryGroup,
    productionStatus: readBomItemProductionStatus(
      { production_status: row[3] },
      categoryGroup,
    ),
  };
}

/** 网页端「查明细」：按 Excel 路径查 bom_workflow.db */
export async function queryPartBomWorkflowByExcel(options = {}) {
  const excelPath = String(options.excelPath ?? "").trim();
  if (!excelPath) {
    return { success: false, message: "excelPath 不能为空", export: null, items: [] };
  }
  const opened = await openWorkflowDb();
  if (!opened.db) {
    return {
      success: true,
      message: "数据库尚不存在，预览时将尝试从 Excel 导入",
      dbPath: opened.dbPath,
      export: null,
      items: [],
    };
  }
  const db = opened.db;
  try {
    ensureBomWorkflowAuxTables(db);
    const exp = readBomExportByExcelPath(db, excelPath);
    if (!exp) {
      return {
        success: true,
        message: "数据库中尚无该 Excel 对应记录",
        dbPath: opened.dbPath,
        export: null,
        items: [],
      };
    }
    const items = readBomItemsByExportId(db, exp.id);
    return {
      success: true,
      message: items.length > 0 ? `共 ${items.length} 条零件` : "尚无零件明细",
      dbPath: opened.dbPath,
      export: exp,
      items,
    };
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
      dbPath: opened.dbPath,
      export: null,
      items: [],
    };
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}

/** 网页端「从 Excel 刷新/导入」：解析 Excel 写库后按标准形状返回明细 */
export async function syncPartBomWorkflowFromExcel(options = {}) {
  const excelPath = String(options.excelPath ?? "").trim();
  const assemblyPath = String(options.assemblyPath ?? "").trim();
  const exportType =
    String(options.exportType ?? "").trim() || PART_BOM_EXPORT_TYPE;
  const assemblyDisplayName = String(options.assemblyDisplayName ?? "").trim();
  if (!excelPath || !existsSync(excelPath)) {
    return { success: false, message: "Excel 文件不存在", export: null, items: [] };
  }
  if (!assemblyPath) {
    return { success: false, message: "assemblyPath 不能为空", export: null, items: [] };
  }
  try {
    const synced = await syncAssemblyBomFromExcel({
      assemblyPath,
      excelPath,
      exportType,
      assemblyDisplayName,
    });
    if (!synced?.success) {
      console.error("[part-bom] sync-from-excel failed:", synced?.message ?? "unknown");
      return { success: false, message: "从 Excel 导入失败", export: null, items: [] };
    }
    // 用标准读取函数回查，保证与 Electron 端同形状（含 statusHistory.id / children）
    const queried = await queryPartBomWorkflowByExcel({ excelPath });
    if (queried.success && queried.export && queried.items.length > 0) {
      queried.message = `已从 Excel 导入 ${queried.items.length} 条零件`;
      return queried;
    }
    return {
      success: true,
      message: "已从 Excel 导入（暂无零件明细）",
      dbPath: queried.dbPath,
      export: queried.export,
      items: queried.items ?? [],
    };
  } catch (err) {
    console.error("[part-bom] sync-from-excel error:", err);
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
      export: null,
      items: [],
    };
  }
}

/** 网页端：更新单条零件生产状态（写状态日志） */
export async function updatePartBomProductionStatus(options = {}) {
  const itemId = Math.floor(Number(options.itemId) || 0);
  const categoryGroup = String(options.categoryGroup ?? "").trim();
  const productionStatus = coerceProductionStatus(
    categoryGroup,
    String(options.productionStatus ?? ""),
  );
  if (itemId <= 0) {
    return { success: false, message: "itemId 无效" };
  }
  const opened = await openWorkflowDb();
  if (!opened.db) {
    return { success: false, message: "数据库文件尚不存在" };
  }
  const db = opened.db;
  try {
    ensureBomWorkflowAuxTables(db);
    const current = readBomItemById(db, itemId);
    if (!current) {
      return { success: false, message: `未找到 id=${itemId} 的零件记录` };
    }
    if (current.productionStatus === productionStatus) {
      return {
        success: true,
        message: `生产状态已是「${productionStatus}」`,
        logEntry: null,
      };
    }
    db.run(`UPDATE bom_export_items SET production_status = ? WHERE id = ?`, [
      productionStatus,
      itemId,
    ]);
    let logEntry = null;
    if (shouldAppendProductionStatusLog(current.productionStatus, productionStatus)) {
      logEntry = appendProductionStatusLog(
        db,
        current.exportId,
        current.partName,
        current.categoryGroup,
        productionStatus,
      );
    }
    await persistDb(db, opened.dbPath);
    return {
      success: true,
      message: `生产状态已更新为「${productionStatus}」`,
      changed: 1,
      logEntry,
    };
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
    };
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}

/** 网页端：整类批量更新生产状态（如钣金全部已喷漆入库） */
export async function markPartBomCategoryStatus(options = {}) {
  const exportId = Math.floor(Number(options.exportId) || 0);
  const categoryGroup = String(options.categoryGroup ?? "").trim();
  const productionStatus = coerceProductionStatus(
    categoryGroup,
    String(options.productionStatus ?? finalProductionStatus(categoryGroup)),
  );
  if (exportId <= 0) {
    return { success: false, message: "exportId 无效" };
  }
  if (!categoryGroup) {
    return { success: false, message: "categoryGroup 不能为空" };
  }
  const opened = await openWorkflowDb();
  if (!opened.db) {
    return { success: false, message: "数据库文件尚不存在" };
  }
  const db = opened.db;
  try {
    ensureBomWorkflowAuxTables(db);
    const beforeItems = readBomItemsByExportId(db, exportId).filter(
      (x) => x.categoryGroup === categoryGroup,
    );
    db.run(
      `UPDATE bom_export_items SET production_status = ? WHERE export_id = ? AND category_group = ?`,
      [productionStatus, exportId, categoryGroup],
    );
    let changed = 0;
    for (const item of beforeItems) {
      if (item.productionStatus === productionStatus) continue;
      if (shouldAppendProductionStatusLog(item.productionStatus, productionStatus)) {
        appendProductionStatusLog(
          db,
          exportId,
          item.partName,
          item.categoryGroup,
          productionStatus,
        );
      }
      changed += 1;
    }
    await persistDb(db, opened.dbPath);
    return {
      success: true,
      message: `已将 ${changed} 条「${categoryGroup}」更新为「${productionStatus}」`,
      changed,
    };
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
    };
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}
