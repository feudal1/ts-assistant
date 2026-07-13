import { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, screen, nativeImage } from "electron";
import { existsSync, mkdirSync, watch } from "node:fs";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import ExcelJS from "exceljs";
const ROOT_TAB_IDS = [
  "chat",
  "workflowHall",
  "assemblyBom",
  "partDrawing",
  "partDrawingDimensions",
  "mateAnnotation",
  "topologyRegistry",
  "dimensionChange",
  "partVersionTree",
  "knowledgeGraph",
  "todoTask",
  "yesterdayReview",
  "imageVector",
  "orders",
  "swCommands",
  "pythonCommands",
  "shellCommands",
  "caxaCommands",
  "cadCommands",
  "pluginLog",
  "about"
];
const ROOT_TAB_LABELS = {
  chat: "AI 对话",
  workflowHall: "流程大厅",
  assemblyBom: "装配体 BOM",
  partDrawing: "零件出图状态",
  partDrawingDimensions: "出图尺寸记录",
  mateAnnotation: "配合模板",
  topologyRegistry: "拓扑零件库",
  dimensionChange: "尺寸变更规则",
  partVersionTree: "零件版本树",
  knowledgeGraph: "设计笔记图谱",
  todoTask: "待做任务",
  yesterdayReview: "昨日复盘",
  imageVector: "图片向量库",
  orders: "订单管理",
  swCommands: "SW 命令",
  pythonCommands: "Python 命令",
  shellCommands: "Shell 命令",
  caxaCommands: "CAXA 命令",
  cadCommands: "CAD 命令",
  pluginLog: "插件日志",
  about: "关于"
};
function isRootTab(value) {
  return ROOT_TAB_IDS.includes(value);
}
const SHELL_COMMAND_ROWS = [
  {
    id: "sw-plugin-hot-reload",
    label: "SW插件: 编译并热重载",
    description: "dotnet build sw_plugin → deploy core slot → Loader 热重载（不经 VS Code 调试器）",
    kind: "oneshot",
    launchConfig: "SW插件: 编译并热重载"
  },
  {
    id: "sw-plugin-hot-reload-skip-build",
    label: "SW插件: 热重载（deploy staging，不编译）",
    description: "从 hotreload_staging 部署 slot 并触发 reload（已有编译产物时使用）",
    kind: "oneshot",
    launchConfig: "SW插件: 热重载（deploy staging，不编译）"
  },
  {
    id: "sw-plugin-bridge-reload",
    label: "SW插件: 桥接触发 reload_plugin",
    description: "HTTP 8789 reload_plugin；桥不可达时写 reload.request 由 Loader 拾取",
    kind: "oneshot",
    launchConfig: "SW插件: 桥接触发 reload_plugin"
  },
  {
    id: "launch-solidworks",
    label: "打开 SolidWorks",
    description: "启动 SLDWORKS.exe（如已运行则直接返回 PID）",
    kind: "oneshot",
    launchConfig: "打开 SolidWorks"
  },
  {
    id: "launch-autocad",
    label: "打开 AutoCAD",
    description: "启动 acad.exe（如已运行则直接返回 PID）",
    kind: "oneshot",
    launchConfig: "打开 AutoCAD"
  },
  {
    id: "launch-caxa",
    label: "打开 CAXA",
    description: "启动 CDRAFT_M.exe 并等待命令桥就绪（如已运行则直接返回）",
    kind: "oneshot",
    launchConfig: "打开 CAXA"
  },
  {
    id: "compile-sw-plugin",
    label: "编译 SW 插件",
    description: "dotnet build csharp_sw/sw_plugin/sw_plugin.csproj -c Debug（输出到 hotreload_staging，PostBuild 自动部署+热重载）",
    kind: "oneshot",
    launchConfig: "编译 SW 插件"
  },
  {
    id: "compile-cad-plugin",
    label: "编译 CAD 插件",
    description: "dotnet build csharp_cad/cad_plugin/cad_plugin.csproj -c Debug",
    kind: "oneshot",
    launchConfig: "编译 CAD 插件"
  },
  {
    id: "compile-caxa-plugin",
    label: "编译 CAXA 插件",
    description: "msbuild mycaxa/ObjectCRX_Samples/mycaxa/mycaxa.vcxproj -p:Configuration=Debug-VS2022 -p:Platform=x64",
    kind: "oneshot",
    launchConfig: "编译 CAXA 插件"
  },
  {
    id: "git-commit-push",
    label: "Git: commit a & push",
    description: "git add -A → git commit -m a → git push（工作区根目录，与 launch.json 一致）",
    kind: "oneshot",
    launchConfig: "Git: commit a & push"
  },
  {
    id: "lca-jupyter-notebook",
    label: "LCA: Jupyter Notebook",
    description: "在 otherpeople_code/langchain-academy-main/lc-academy-env 虚拟环境中启动 python -m notebook",
    kind: "detached",
    launchConfig: "LCA: Jupyter Notebook"
  }
];
const BOM_WORKFLOW_DEFAULT_DB = "E:\\my_data\\bom_workflow.db";
const PRODUCTION_STATUS_DEFAULT = "未提交";
const SHEET_METAL_PRODUCTION_STATUSES = [
  "未提交",
  "已下料折弯",
  "已喷漆入库"
];
const PURCHASED_PRODUCTION_STATUSES = ["未提交", "已提交", "已入库"];
const PIPE_PRODUCTION_STATUSES = [
  "未提交",
  "已提交",
  "已焊接",
  "已喷漆入库"
];
function shouldAppendProductionStatusLog(previousStatus, nextStatus, options) {
  const prev = (previousStatus ?? "").trim();
  const next = (nextStatus ?? "").trim();
  if (!next || prev === next) {
    return false;
  }
  if (!prev && next === PRODUCTION_STATUS_DEFAULT) {
    return false;
  }
  return true;
}
const PRODUCTION_CATEGORY_ORDER = [
  "钣金",
  "方管",
  "机加",
  "外购",
  "喷漆",
  "装配体",
  "组合件",
  "其他"
];
function productionCategoryRank(categoryGroup) {
  const c = (categoryGroup ?? "").trim();
  const idx = PRODUCTION_CATEGORY_ORDER.findIndex(
    (x) => x.toLowerCase() === c.toLowerCase()
  );
  return idx >= 0 ? idx : PRODUCTION_CATEGORY_ORDER.length;
}
function productionStatusOptions(categoryGroup) {
  const c = (categoryGroup ?? "").trim();
  if (c === "钣金") return SHEET_METAL_PRODUCTION_STATUSES;
  if (c === "方管") return PIPE_PRODUCTION_STATUSES;
  if (c === "外购") return PURCHASED_PRODUCTION_STATUSES;
  return PURCHASED_PRODUCTION_STATUSES;
}
function defaultProductionStatus(_categoryGroup) {
  return PRODUCTION_STATUS_DEFAULT;
}
function finalProductionStatus(categoryGroup) {
  const c = (categoryGroup ?? "").trim();
  if (c === "钣金" || c === "方管") return "已喷漆入库";
  if (c === "外购") return "已入库";
  return "已入库";
}
function coerceProductionStatus(categoryGroup, raw) {
  const text = (raw ?? "").trim();
  const options = productionStatusOptions(categoryGroup);
  if (text && options.includes(text)) {
    return text;
  }
  return defaultProductionStatus();
}
function productionStatusRank(categoryGroup, status) {
  const options = productionStatusOptions(categoryGroup);
  const idx = options.indexOf(coerceProductionStatus(categoryGroup, status));
  return idx >= 0 ? idx : options.length;
}
function migrateLegacyIsProduced(categoryGroup, isProduced) {
  return isProduced ? finalProductionStatus(categoryGroup) : defaultProductionStatus();
}
function sortBomWorkflowItems(items) {
  return [...items].sort((a, b) => {
    const cat = productionCategoryRank(a.categoryGroup) - productionCategoryRank(b.categoryGroup);
    if (cat !== 0) return cat;
    const status = productionStatusRank(a.categoryGroup, a.productionStatus) - productionStatusRank(b.categoryGroup, b.productionStatus);
    if (status !== 0) return status;
    return a.partName.localeCompare(b.partName, "zh-CN");
  });
}
function mapExcelCategoryToGroup(raw, exportType) {
  const t = (raw ?? "").trim();
  if (t) {
    if (t.includes("钣金")) return "钣金";
    if (t.includes("管件") || t.includes("方管")) return "方管";
    if (t.includes("机加")) return "机加";
    if (t.includes("外购")) return "外购";
    if (t.includes("组合") || t.includes("装配")) return "装配体";
    return t;
  }
  const et = (exportType ?? "").trim();
  if (et === "喷漆" || et === "装配体层级表") return "喷漆";
  if (et.includes("钣金")) return "钣金";
  if (et.includes("管件") || et.includes("方管")) return "方管";
  if (et.includes("机加")) return "机加";
  return "其他";
}
function normalizeHeader(cell) {
  return (cell ?? "").trim().replace(/\s+/g, "");
}
function isPartNameHeader(cell) {
  const h = normalizeHeader(cell);
  return h === "零件号" || h === "零件名称" || h === "零件名";
}
function findHeaderRowIndex(matrix) {
  for (let i = 0; i < Math.min(matrix.length, 8); i++) {
    const row = matrix[i] ?? [];
    if (row.some((cell) => isPartNameHeader(cell))) {
      return i;
    }
  }
  return 0;
}
function columnIndex(headers, candidates) {
  for (let i = 0; i < headers.length; i++) {
    const h = normalizeHeader(headers[i] ?? "");
    for (const c of candidates) {
      if (h === normalizeHeader(c) || h.includes(normalizeHeader(c))) {
        return i;
      }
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
function parseBomExcelMatrix(matrix, exportType) {
  if (matrix.length === 0) {
    return { assemblyDisplayName: "", headerRowIndex: -1, rows: [] };
  }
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
    assemblyDisplayName = cellAt(titleRow, 0) || titleRow.find((c) => c.trim()) || "";
  }
  const rows = [];
  for (let r = headerRowIndex + 1; r < matrix.length; r++) {
    const row = matrix[r] ?? [];
    if (row.every((c) => !String(c ?? "").trim())) {
      continue;
    }
    const partName = partCol >= 0 ? cellAt(row, partCol) : cellAt(row, 1) || cellAt(row, 0);
    if (!partName || isPartNameHeader(partName)) {
      continue;
    }
    rows.push({
      partName,
      quantity: qtyCol >= 0 ? parseQuantity(cellAt(row, qtyCol)) : parseQuantity(cellAt(row, 2)),
      dimension: dimCol >= 0 ? cellAt(row, dimCol) : "",
      categoryGroup: mapExcelCategoryToGroup(
        catCol >= 0 ? cellAt(row, catCol) : "",
        exportType
      ),
      paintStatus: paintStatusCol >= 0 ? cellAt(row, paintStatusCol) : "",
      paintColor: paintColorCol >= 0 ? cellAt(row, paintColorCol) : ""
    });
  }
  return { assemblyDisplayName, headerRowIndex, rows };
}
function parsedRowsToWorkflowItems(exportId, parsed, existingStatuses) {
  return parsed.map((row, index) => {
    const key = `${row.partName.trim().toLowerCase()}\0${row.categoryGroup.trim().toLowerCase()}`;
    const preserved = existingStatuses.get(key);
    return {
      id: 0,
      exportId,
      rowIndex: index,
      partName: row.partName,
      quantity: row.quantity,
      dimension: row.dimension,
      categoryGroup: row.categoryGroup,
      paintStatus: row.paintStatus,
      paintColor: row.paintColor,
      productionStatus: preserved ?? defaultProductionStatus(row.categoryGroup),
      statusHistory: []
    };
  });
}
const ORDER_SCOPE_PATH_MARKERS = ["订单", "散件", "打包机"];
function isOrderScopeAnchorSegment(segment) {
  const seg = String(segment ?? "");
  return ORDER_SCOPE_PATH_MARKERS.some((marker) => seg === marker || seg.includes(marker));
}
function isOrderScopedAbsolutePath(fullPath) {
  const p = String(fullPath ?? "").trim();
  if (!p) return false;
  return ORDER_SCOPE_PATH_MARKERS.some((marker) => p.includes(marker));
}
function resolveOrderFolderFromAbsolutePath(fullPath) {
  const raw = String(fullPath ?? "").trim();
  if (!isOrderScopedAbsolutePath(raw)) return null;
  const sep = raw.includes("\\") ? "\\" : "/";
  const parts = raw.replace(/[/\\]+$/, "").split(/[/\\]/).filter(Boolean);
  if (!parts.length) return null;
  for (let i = 0; i < parts.length; i++) {
    if (!isOrderScopeAnchorSegment(parts[i])) continue;
    if (i + 1 < parts.length) {
      return parts.slice(0, i + 2).join(sep);
    }
    return parts.slice(0, i + 1).join(sep);
  }
  return null;
}
function resolveOrderFolderForPartPaths(filePath, assemblyPath) {
  return resolveOrderFolderFromAbsolutePath(filePath) ?? (assemblyPath ? resolveOrderFolderFromAbsolutePath(assemblyPath) : null);
}
function isOrderScopedPartPaths(filePath, assemblyPath) {
  return isOrderScopedAbsolutePath(filePath) || isOrderScopedAbsolutePath(assemblyPath ?? "");
}
const PLUGIN_APPDATA_SUBDIR = "SolidWorksAddinStudy";
const PART_DRAWING_STATUS_LATEST_FILENAME = "part_drawing_status_latest.json";
function buildPartDrawingStatusLatestJsonFullPath(appDataDir) {
  const trimmed = (appDataDir ?? "").trim().replace(/[/\\]+$/, "");
  if (!trimmed) {
    return `${PLUGIN_APPDATA_SUBDIR}\\${PART_DRAWING_STATUS_LATEST_FILENAME}`;
  }
  return `${trimmed}\\${PLUGIN_APPDATA_SUBDIR}\\${PART_DRAWING_STATUS_LATEST_FILENAME}`;
}
const __dirname$1 = path.dirname(fileURLToPath(import.meta.url));
const require$1 = createRequire(import.meta.url);
const execFileAsync = promisify(execFile);
process.env.APP_ROOT = path.join(__dirname$1, "..");
const PART_DRAWING_DIMENSION_DEFAULT_DB = "E:\\my_data\\part_drawing_dimensions.db";
const PAINTED_PARTS_VECTOR_DEFAULT_DB = "E:\\my_data\\painted_parts_vector.db";
const ASSEMBLY_REFRESH_RECORD_DEFAULT_DB = "E:\\my_data\\assembly_refresh_records.db";
const TODO_TASKS_DEFAULT_DB = "E:\\my_data\\todo_tasks.db";
const TOPOLOGY_LABELS_DEFAULT_DB = "E:\\my_data\\topology_labels.db";
const SHEET_METAL_CARBON_DENSITY_KG_PER_MM3 = 7.85 / 1e6;
const SHEET_METAL_STAINLESS_DENSITY_KG_PER_MM3 = 7.93 / 1e6;
function formatSheetMetalMassKgDisplay(options) {
  const quantity = Math.max(1, Math.floor(options.quantity || 1));
  const thicknessMm = options.thicknessMm ?? 0;
  const surfaceArea = options.surfaceArea ?? 0;
  if (quantity <= 0 || thicknessMm <= 0 || surfaceArea <= 0) {
    return "";
  }
  const density = options.isStainless ? SHEET_METAL_STAINLESS_DENSITY_KG_PER_MM3 : SHEET_METAL_CARBON_DENSITY_KG_PER_MM3;
  const totalKg = quantity * thicknessMm * surfaceArea * density;
  return totalKg > 0 ? totalKg.toFixed(2) : "";
}
function formatPartDrawingPaintDisplay(row) {
  const color = String(row.paintColor ?? "").trim();
  if (color) {
    return color;
  }
  return row.isPainted ? "喷漆" : "";
}
function extractDocumentNameFromPath(filePath) {
  const base = path.basename(filePath.trim());
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}
async function loadPaintedDocumentNameSet() {
  const dbPath = PAINTED_PARTS_VECTOR_DEFAULT_DB;
  if (!existsSync(dbPath)) {
    return /* @__PURE__ */ new Set();
  }
  try {
    const SQL = await loadSqlJs();
    const fileBuffer = readFileSync(dbPath);
    const db = new SQL.Database(fileBuffer);
    try {
      const result = db.exec("SELECT document_name FROM painted_parts");
      const names = /* @__PURE__ */ new Set();
      if (result.length > 0) {
        for (const row of result[0].values) {
          const name = String(row[0] ?? "").trim();
          if (name) {
            names.add(name.toLowerCase());
          }
        }
      }
      return names;
    } finally {
      db.close();
    }
  } catch {
    return /* @__PURE__ */ new Set();
  }
}
function enrichPartDrawingRowsWithPaintVectorStore(rows, paintedNames) {
  if (paintedNames.size === 0) {
    return;
  }
  for (const row of rows) {
    if (row.isPainted) {
      continue;
    }
    const lookup = (row.partPath || row.partName || "").trim();
    if (!lookup) {
      continue;
    }
    const docName = extractDocumentNameFromPath(lookup).toLowerCase();
    if (docName && paintedNames.has(docName)) {
      row.isPainted = true;
    }
  }
}
let sqlJsInitPromise = null;
async function loadSqlJsModule() {
  const initSqlJs = require$1("sql.js");
  const root = process.env.APP_ROOT ?? path.join(__dirname$1, "..");
  const wasmPath = path.join(root, "node_modules", "sql.js", "dist", "sql-wasm.wasm");
  return initSqlJs({ locateFile: () => wasmPath });
}
async function loadSqlJs() {
  if (!sqlJsInitPromise) {
    sqlJsInitPromise = loadSqlJsModule();
  }
  return sqlJsInitPromise;
}
function partDrawingDbColumnExists(db, columnName) {
  var _a, _b;
  const safeName = columnName.replace(/'/g, "''");
  const result = db.exec(
    `SELECT COUNT(*) FROM pragma_table_info('part_drawing_dimensions') WHERE name='${safeName}'`
  );
  const count = (_b = (_a = result[0]) == null ? void 0 : _a.values[0]) == null ? void 0 : _b[0];
  return Number(count) > 0;
}
function partDrawingDbIndexExists(db, indexName) {
  var _a, _b;
  const safeName = indexName.replace(/'/g, "''");
  const result = db.exec(
    `SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='${safeName}'`
  );
  const count = (_b = (_a = result[0]) == null ? void 0 : _a.values[0]) == null ? void 0 : _b[0];
  return Number(count) > 0;
}
function dedupePartDrawingDimensionsByFilePath(db) {
  var _a, _b, _c, _d;
  const before = db.exec("SELECT COUNT(*) FROM part_drawing_dimensions");
  const countBefore = Number(((_b = (_a = before[0]) == null ? void 0 : _a.values[0]) == null ? void 0 : _b[0]) ?? 0);
  db.run(`
    DELETE FROM part_drawing_dimensions
    WHERE id NOT IN (
      SELECT MAX(id) FROM part_drawing_dimensions GROUP BY file_path
    )`);
  const after = db.exec("SELECT COUNT(*) FROM part_drawing_dimensions");
  const countAfter = Number(((_d = (_c = after[0]) == null ? void 0 : _c.values[0]) == null ? void 0 : _d[0]) ?? 0);
  return countAfter < countBefore;
}
function ensurePartDrawingDimensionSchema(db) {
  let modified = false;
  if (!partDrawingDbColumnExists(db, "assembly_path")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN assembly_path TEXT");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "thickness_mm")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN thickness_mm REAL");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "is_stainless")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN is_stainless INTEGER NOT NULL DEFAULT 0");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "material_display")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN material_display TEXT");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "is_cut")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN is_cut INTEGER NOT NULL DEFAULT 0");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "part_path")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN part_path TEXT");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "paint_color")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN paint_color TEXT");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "is_painted")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN is_painted INTEGER NOT NULL DEFAULT 0");
    modified = true;
  }
  if (partDrawingDbColumnExists(db, "part_path")) {
    db.run(`
      UPDATE part_drawing_dimensions
      SET part_path = file_path
      WHERE (part_path IS NULL OR part_path = '')
        AND lower(file_path) LIKE '%.sldprt'`);
    modified = true;
  }
  const removed = dedupePartDrawingDimensionsByFilePath(db);
  if (removed) {
    modified = true;
  }
  if (!partDrawingDbIndexExists(db, "idx_pdd_file_path_unique")) {
    db.run(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_pdd_file_path_unique ON part_drawing_dimensions(file_path)"
    );
    modified = true;
  }
  return modified;
}
async function openPartDrawingDimensionDb(dbPath) {
  const SQL = await loadSqlJs();
  const buffer = await fs.readFile(dbPath);
  const db = new SQL.Database(buffer);
  if (ensurePartDrawingDimensionSchema(db)) {
    await fs.writeFile(dbPath, Buffer.from(db.export()));
  }
  return db;
}
function buildPartDrawingRecentSelectCols(hasAssemblyPath, hasThicknessCols, hasMaterialDisplayCol, hasIsCutCol, hasPartPathCol = false, hasPaintCols = false) {
  const cols = [
    "id",
    "part_name",
    "file_path",
    "drw_path",
    "category",
    "spec_dimension",
    "unfolded_dimension",
    "surface_area",
    "source",
    "created_at",
    "quantity"
  ];
  if (hasPartPathCol) {
    cols.push("part_path");
  }
  if (hasThicknessCols) {
    cols.push("thickness_mm", "is_stainless");
  }
  if (hasMaterialDisplayCol) {
    cols.push("material_display");
  }
  if (hasAssemblyPath) {
    cols.push("assembly_path");
  }
  if (hasIsCutCol) {
    cols.push("is_cut");
  }
  if (hasPaintCols) {
    cols.push("paint_color", "is_painted");
  }
  cols.push(
    "(CASE WHEN thumbnail_png IS NOT NULL AND length(thumbnail_png) > 0 THEN 1 ELSE 0 END) AS has_thumbnail"
  );
  return cols.join(", ");
}
function buildPartDrawingRecentSearchWhere(hasAssemblyPath, pat, hasPartPathCol = false, hasPaintCols = false) {
  const clauses = [
    `part_name LIKE '${pat}' COLLATE NOCASE`,
    `file_path LIKE '${pat}' COLLATE NOCASE`,
    `category LIKE '${pat}' COLLATE NOCASE`,
    `spec_dimension LIKE '${pat}' COLLATE NOCASE`,
    `unfolded_dimension LIKE '${pat}' COLLATE NOCASE`,
    `source LIKE '${pat}' COLLATE NOCASE`,
    `material_display LIKE '${pat}' COLLATE NOCASE`
  ];
  if (hasPartPathCol) {
    clauses.push(`part_path LIKE '${pat}' COLLATE NOCASE`);
  }
  if (hasAssemblyPath) {
    clauses.push(`assembly_path LIKE '${pat}' COLLATE NOCASE`);
  }
  if (hasPaintCols) {
    clauses.push(`paint_color LIKE '${pat}' COLLATE NOCASE`);
  }
  return `WHERE ${clauses.join(" OR ")}`;
}
const RENDERER_DIST = path.join(process.env.APP_ROOT, "dist");
const VITE_DEV_SERVER_URL = process.env["VITE_DEV_SERVER_URL"];
const TRAY_FALLBACK_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
let mainWindow = null;
let tray = null;
let isQuitting = false;
function resolveTrayIcon() {
  const root = process.env.APP_ROOT ?? path.join(__dirname$1, "..");
  const icoCandidates = [
    path.join(root, "public", "favicon.ico"),
    path.join(root, "dist", "favicon.ico")
  ];
  const svgCandidates = process.platform === "win32" ? [] : [
    path.join(root, "public", "favicon.svg"),
    path.join(root, "dist", "favicon.svg")
  ];
  for (const p of [...icoCandidates, ...svgCandidates]) {
    if (!existsSync(p)) {
      continue;
    }
    try {
      let img = nativeImage.createFromPath(p);
      if (img.isEmpty()) {
        continue;
      }
      if (process.platform === "win32") {
        const { width, height } = img.getSize();
        if (width > 32 || height > 32) {
          img = img.resize({ width: 16, height: 16 });
        }
      }
      return img;
    } catch {
    }
  }
  return nativeImage.createFromBuffer(Buffer.from(TRAY_FALLBACK_PNG_BASE64, "base64"));
}
function resolveWindowIconPath() {
  const root = process.env.APP_ROOT ?? path.join(__dirname$1, "..");
  const candidates = [
    path.join(root, "public", "favicon.ico"),
    path.join(root, "dist", "favicon.ico")
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      return p;
    }
  }
  return void 0;
}
function showMainWindow() {
  const win = mainWindow;
  if (!win || win.isDestroyed()) {
    return;
  }
  win.show();
  win.setSkipTaskbar(false);
  if (win.isMinimized()) {
    win.restore();
  }
  win.focus();
  win.webContents.focus();
}
function hideToTray() {
  const win = mainWindow;
  if (!win || win.isDestroyed()) {
    return;
  }
  win.hide();
  win.setSkipTaskbar(true);
}
function setupTray() {
  if (tray) {
    return;
  }
  const icon = resolveTrayIcon();
  tray = new Tray(icon);
  tray.setToolTip(app.name || "应用");
  tray.on("click", () => {
    showMainWindow();
  });
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "显示主窗口", click: () => showMainWindow() },
      { type: "separator" },
      {
        label: "退出",
        click: () => {
          isQuitting = true;
          app.quit();
        }
      }
    ])
  );
}
function destroyTray() {
  if (tray) {
    tray.destroy();
    tray = null;
  }
}
function resolveSafePath(requested) {
  const resolved = path.resolve(requested);
  return resolved;
}
async function ensureParentDir(filePath) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
}
const APP_CACHE_SUBDIR = "app-cache";
function appCacheFilePath(key) {
  const safe = key.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180) || "key";
  return path.join(app.getPath("userData"), APP_CACHE_SUBDIR, `${safe}.json`);
}
function attachWindowToTray(win) {
  win.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      hideToTray();
    }
  });
  if (process.platform !== "darwin") {
    win.on("minimize", () => {
      hideToTray();
    });
  }
}
function loadRendererInto(win, query) {
  if (VITE_DEV_SERVER_URL) {
    const u = new URL(VITE_DEV_SERVER_URL);
    for (const [k, v] of Object.entries(query)) {
      u.searchParams.set(k, v);
    }
    void win.loadURL(u.toString());
  } else {
    const indexPath = path.join(RENDERER_DIST, "index.html");
    const fileHref = pathToFileURL(indexPath).href;
    const u = new URL(fileHref);
    for (const [k, v] of Object.entries(query)) {
      u.searchParams.set(k, String(v));
    }
    void win.loadURL(u.toString());
  }
}
function attachWebContentsFocusOnActivate(win) {
  win.on("focus", () => {
    if (!win.isDestroyed() && win.isFocused()) {
      win.webContents.focus();
    }
  });
}
function refocusRendererFromIpc(event) {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed() || !win.isFocused()) {
    return;
  }
  event.sender.focus();
}
function createWindow() {
  const iconPath = resolveWindowIconPath();
  const win = new BrowserWindow({
    ...iconPath ? { icon: iconPath } : {},
    width: 580,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname$1, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  mainWindow = win;
  setupTray();
  attachWindowToTray(win);
  attachWebContentsFocusOnActivate(win);
  loadRendererInto(win, {});
  return win;
}
const DETACHED_WINDOW_DEFAULT = { width: 640, height: 820 };
const DETACHED_WINDOW_SIZE = {
  todoTask: { width: 960, height: 820 },
  yesterdayReview: { width: 920, height: 860 }
};
const DETACHED_ORB_SIZE = 56;
const DETACHED_WINDOWS_SESSION_KEY = "detached_windows.v1";
const detachedExpandedBounds = /* @__PURE__ */ new Map();
const detachedOrbPosition = /* @__PURE__ */ new Map();
const detachedPopupBoundsByTab = /* @__PURE__ */ new Map();
const detachedWindowMeta = /* @__PURE__ */ new Map();
let persistDetachedSessionEnabled = true;
function detachedOrbCacheKey(tab) {
  return `detached_orb_position.v1.${tab}`;
}
async function loadDetachedOrbPosition(tab) {
  try {
    const raw = await fs.readFile(appCacheFilePath(detachedOrbCacheKey(tab)), "utf8");
    const j = JSON.parse(raw);
    const x = Number(j.x);
    const y = Number(j.y);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      return { x: Math.round(x), y: Math.round(y) };
    }
  } catch {
  }
  return null;
}
function saveDetachedOrbPosition(tab, pos) {
  void (async () => {
    try {
      const filePath = appCacheFilePath(detachedOrbCacheKey(tab));
      await ensureParentDir(filePath);
      await fs.writeFile(
        filePath,
        JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) }),
        "utf8"
      );
    } catch {
    }
  })();
}
function rememberDetachedOrbPosition(win, bounds) {
  const b = bounds ?? win.getBounds();
  const pos = { x: Math.round(b.x), y: Math.round(b.y) };
  detachedOrbPosition.set(win.id, pos);
  const meta = detachedWindowMeta.get(win.id);
  if (meta) {
    saveDetachedOrbPosition(meta.initialTab, pos);
  }
}
function normalizeOrbPosition(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const o = raw;
  const x = Number(o.x);
  const y = Number(o.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }
  return { x: Math.round(x), y: Math.round(y) };
}
function parseDetachedWindowMode(raw) {
  return raw === "popup" || raw === "float" ? raw : void 0;
}
function resolveDetachedWindowMode(extraQuery, restore, explicit) {
  return explicit ?? (extraQuery.autoReview === "1" ? "popup" : "float");
}
function parseDetachedExtraQuery(raw) {
  if (!raw || typeof raw !== "object") {
    return void 0;
  }
  const o = raw;
  const out = {};
  if (o.autoReview === true || o.autoReview === "1") {
    out.autoReview = "1";
  }
  return Object.keys(out).length > 0 ? out : void 0;
}
function collectDetachedWindowsForSession() {
  const out = [];
  for (const [winId, meta] of detachedWindowMeta) {
    if (meta.mode !== "float") {
      continue;
    }
    const win = BrowserWindow.fromId(winId);
    if (!win || win.isDestroyed()) {
      continue;
    }
    const bounds = win.getBounds();
    const expandedFromMap = normalizeDetachedBounds(detachedExpandedBounds.get(winId));
    const expandedBounds = expandedFromMap ?? {
      x: bounds.x,
      y: bounds.y,
      width: meta.defaultWidth,
      height: meta.defaultHeight
    };
    const orbPos = detachedOrbPosition.get(winId) ?? { x: bounds.x, y: bounds.y };
    const extraQuery = Object.keys(meta.extraQuery).length > 0 ? meta.extraQuery : void 0;
    out.push({
      tab: meta.initialTab,
      orbCollapsed: true,
      expandedBounds,
      mode: "float",
      orbBounds: orbPos,
      ...extraQuery ? { extraQuery } : {}
    });
  }
  return out;
}
function persistDetachedWindowsSession() {
  if (!persistDetachedSessionEnabled) {
    return;
  }
  void (async () => {
    try {
      const filePath = appCacheFilePath(DETACHED_WINDOWS_SESSION_KEY);
      await ensureParentDir(filePath);
      await fs.writeFile(
        filePath,
        JSON.stringify({ version: 1, windows: collectDetachedWindowsForSession() }),
        "utf8"
      );
    } catch {
    }
  })();
}
async function loadDetachedWindowsSession() {
  try {
    const raw = await fs.readFile(appCacheFilePath(DETACHED_WINDOWS_SESSION_KEY), "utf8");
    const j = JSON.parse(raw);
    if (j.version !== 1 || !Array.isArray(j.windows)) {
      return [];
    }
    const out = [];
    for (const item of j.windows) {
      if (!item || typeof item !== "object") {
        continue;
      }
      const o = item;
      const tabRaw = typeof o.tab === "string" ? o.tab : "";
      if (!isRootTab(tabRaw)) {
        continue;
      }
      const expandedBounds = normalizeDetachedBounds(o.expandedBounds);
      if (!expandedBounds) {
        continue;
      }
      const orbBounds = normalizeOrbPosition(o.orbBounds) ?? void 0;
      const extraQuery = parseDetachedExtraQuery(o.extraQuery);
      const mode = parseDetachedWindowMode(o.mode);
      out.push({
        tab: tabRaw,
        orbCollapsed: o.orbCollapsed === true,
        expandedBounds,
        ...mode ? { mode } : {},
        ...orbBounds ? { orbBounds } : {},
        ...extraQuery ? { extraQuery } : {}
      });
    }
    return out;
  } catch {
    return [];
  }
}
async function restoreDetachedWindowsOnStartup() {
  persistDetachedSessionEnabled = false;
  try {
    const entries = await loadDetachedWindowsSession();
    for (const entry of entries) {
      if (entry.mode === "popup") {
        continue;
      }
      openDetachedOrb(entry.tab, entry.extraQuery ?? {}, {
        orbBounds: entry.orbBounds,
        expandedBounds: entry.expandedBounds
      });
    }
  } finally {
    persistDetachedSessionEnabled = true;
    persistDetachedWindowsSession();
  }
}
function rememberDetachedPopupBoundsFromWindow(win) {
  const meta = detachedWindowMeta.get(win.id);
  if (!meta || meta.mode !== "popup") {
    return;
  }
  const bounds = win.getBounds();
  if (bounds.width <= DETACHED_ORB_SIZE || bounds.height <= DETACHED_ORB_SIZE) {
    return;
  }
  const saved = {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height
  };
  detachedExpandedBounds.set(win.id, saved);
  detachedPopupBoundsByTab.set(meta.initialTab, saved);
}
function attachDetachedWindowPersistenceHandlers(win) {
  const onBoundsChanged = () => {
    if (win.isDestroyed()) {
      return;
    }
    const meta = detachedWindowMeta.get(win.id);
    if (!meta) {
      return;
    }
    if (meta.mode === "float") {
      rememberDetachedOrbPosition(win);
      persistDetachedWindowsSession();
      return;
    }
    rememberDetachedPopupBoundsFromWindow(win);
    persistDetachedWindowsSession();
  };
  win.on("moved", onBoundsChanged);
  win.on("resized", onBoundsChanged);
}
function setDetachedOrbShape(win) {
  if (process.platform !== "win32" && process.platform !== "darwin") {
    return;
  }
  const size = DETACHED_ORB_SIZE;
  const radius = size / 2;
  const rects = [];
  for (let y = 0; y < size; y += 1) {
    const dy = y + 0.5 - radius;
    const halfWidth = Math.sqrt(Math.max(0, radius * radius - dy * dy));
    const width = Math.ceil(halfWidth * 2);
    const x = Math.floor(radius - halfWidth);
    if (width > 0) {
      rects.push({ x, y, width, height: 1 });
    }
  }
  win.setShape(rects);
}
function normalizeDetachedBounds(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const o = raw;
  const bounds = {
    x: Number(o.x),
    y: Number(o.y),
    width: Number(o.width),
    height: Number(o.height)
  };
  if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y) || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height) || bounds.width <= DETACHED_ORB_SIZE || bounds.height <= DETACHED_ORB_SIZE) {
    return null;
  }
  return bounds;
}
function setupDetachedOrbWindow(win, orbPos) {
  win.setMinimumSize(DETACHED_ORB_SIZE, DETACHED_ORB_SIZE);
  win.setMaximumSize(DETACHED_ORB_SIZE, DETACHED_ORB_SIZE);
  win.setResizable(false);
  win.setBounds(
    {
      x: orbPos.x,
      y: orbPos.y,
      width: DETACHED_ORB_SIZE,
      height: DETACHED_ORB_SIZE
    },
    false
  );
  rememberDetachedOrbPosition(win, orbPos);
  setDetachedOrbShape(win);
}
function findDetachedWindowByTab(tab, mode) {
  for (const [winId, meta] of detachedWindowMeta) {
    if (meta.initialTab !== tab) {
      continue;
    }
    if (mode && meta.mode !== mode) {
      continue;
    }
    const win = BrowserWindow.fromId(winId);
    if (win && !win.isDestroyed()) {
      return win;
    }
  }
  return null;
}
function getDetachedWindowStatusForTab(tab) {
  var _a;
  const orbWin = findDetachedWindowByTab(tab, "float");
  const popupWin = findDetachedWindowByTab(tab, "popup");
  if (!orbWin && !popupWin) {
    return { open: false };
  }
  return {
    open: !!orbWin,
    orbCollapsed: !!orbWin,
    popupOpen: !!popupWin,
    visible: (_a = orbWin ?? popupWin) == null ? void 0 : _a.isVisible()
  };
}
function broadcastDetachedWindowStatus(tab) {
  const status = { tab, ...getDetachedWindowStatusForTab(tab) };
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send("detached-window:status-changed", status);
    }
  }
}
const PART_DRAWING_STATUS_IPC_CHANNEL = "part-drawing-status:cache-updated";
let partDrawingStatusWatchDebounce = null;
function broadcastPartDrawingStatusCacheUpdated() {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(PART_DRAWING_STATUS_IPC_CHANNEL);
    }
  }
}
function schedulePartDrawingStatusCacheBroadcast() {
  if (partDrawingStatusWatchDebounce) {
    clearTimeout(partDrawingStatusWatchDebounce);
  }
  partDrawingStatusWatchDebounce = setTimeout(() => {
    partDrawingStatusWatchDebounce = null;
    broadcastPartDrawingStatusCacheUpdated();
  }, 150);
}
function startPartDrawingStatusFileWatcher() {
  try {
    const jsonPath = buildPartDrawingStatusLatestJsonFullPath(app.getPath("appData"));
    const dir = path.dirname(jsonPath);
    const targetName = PART_DRAWING_STATUS_LATEST_FILENAME.toLowerCase();
    if (!existsSync(dir)) {
      try {
        mkdirSync(dir, { recursive: true });
      } catch {
        return;
      }
    }
    const watcher = watch(dir, (eventType, filename) => {
      if (!filename) {
        return;
      }
      if (String(filename).toLowerCase() !== targetName) {
        return;
      }
      if (eventType !== "change" && eventType !== "rename") {
        return;
      }
      schedulePartDrawingStatusCacheBroadcast();
    });
    watcher.on("error", (err) => {
      console.warn("[part-drawing-status] fs.watch 错误", err);
    });
  } catch (e) {
    console.warn("[part-drawing-status] 监听落盘 JSON 失败", e);
  }
}
function focusDetachedWindow(win) {
  if (win.isMinimized()) {
    win.restore();
  }
  win.show();
  win.focus();
  const meta = detachedWindowMeta.get(win.id);
  if (meta) {
    broadcastDetachedWindowStatus(meta.initialTab);
  }
}
function closeDetachedWindowForTab(tab) {
  for (const [winId, meta] of detachedWindowMeta) {
    if (meta.initialTab !== tab) {
      continue;
    }
    const win = BrowserWindow.fromId(winId);
    if (win && !win.isDestroyed()) {
      win.close();
    }
  }
}
function attachDetachedWindowClosedHandler(win, initialTab) {
  win.on("close", () => {
    if (!win.isDestroyed()) {
      rememberDetachedPopupBoundsFromWindow(win);
    }
  });
  win.on("closed", () => {
    detachedExpandedBounds.delete(win.id);
    detachedOrbPosition.delete(win.id);
    detachedWindowMeta.delete(win.id);
    persistDetachedWindowsSession();
    broadcastDetachedWindowStatus(initialTab);
  });
}
function resolveDetachedPopupBounds(tab, override) {
  const fromOverride = normalizeDetachedBounds(override);
  if (fromOverride) {
    return fromOverride;
  }
  const saved = normalizeDetachedBounds(detachedPopupBoundsByTab.get(tab));
  if (saved) {
    return saved;
  }
  const size = DETACHED_WINDOW_SIZE[tab] ?? DETACHED_WINDOW_DEFAULT;
  return { width: size.width, height: size.height };
}
function openDetachedOrb(initialTab, extraQuery = {}, restore) {
  const existing = findDetachedWindowByTab(initialTab, "float");
  if (existing) {
    focusDetachedWindow(existing);
    return;
  }
  const iconPath = resolveWindowIconPath();
  const size = DETACHED_WINDOW_SIZE[initialTab] ?? DETACHED_WINDOW_DEFAULT;
  const tabLabel = ROOT_TAB_LABELS[initialTab];
  const savedOrb = (restore == null ? void 0 : restore.orbBounds) ?? null;
  const orbPos = savedOrb ?? { x: 0, y: 0 };
  const win = new BrowserWindow({
    ...iconPath ? { icon: iconPath } : {},
    x: orbPos.x,
    y: orbPos.y,
    width: DETACHED_ORB_SIZE,
    height: DETACHED_ORB_SIZE,
    minWidth: DETACHED_ORB_SIZE,
    minHeight: DETACHED_ORB_SIZE,
    maxWidth: DETACHED_ORB_SIZE,
    maxHeight: DETACHED_ORB_SIZE,
    resizable: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    title: tabLabel,
    show: false,
    webPreferences: {
      preload: path.join(__dirname$1, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  if (restore == null ? void 0 : restore.expandedBounds) {
    detachedExpandedBounds.set(win.id, restore.expandedBounds);
  } else {
    detachedExpandedBounds.set(win.id, {
      x: orbPos.x,
      y: orbPos.y,
      width: size.width,
      height: size.height
    });
  }
  detachedWindowMeta.set(win.id, {
    initialTab,
    defaultWidth: size.width,
    defaultHeight: size.height,
    extraQuery,
    orbCollapsed: true,
    mode: "float"
  });
  if (savedOrb) {
    detachedOrbPosition.set(win.id, savedOrb);
  } else {
    void loadDetachedOrbPosition(initialTab).then((pos) => {
      if (pos && !win.isDestroyed()) {
        detachedOrbPosition.set(win.id, pos);
        setupDetachedOrbWindow(win, pos);
      }
    });
  }
  attachDetachedWindowPersistenceHandlers(win);
  attachDetachedWindowClosedHandler(win, initialTab);
  attachWebContentsFocusOnActivate(win);
  win.once("ready-to-show", () => {
    const pos = detachedOrbPosition.get(win.id) ?? savedOrb ?? (() => {
      const display = screen.getPrimaryDisplay();
      const { width, height } = display.workAreaSize;
      const { x: wx, y: wy } = display.workArea;
      return {
        x: Math.round(wx + width - DETACHED_ORB_SIZE - 24),
        y: Math.round(wy + height - DETACHED_ORB_SIZE - 24)
      };
    })();
    setupDetachedOrbWindow(win, pos);
    win.show();
    persistDetachedWindowsSession();
    broadcastDetachedWindowStatus(initialTab);
  });
  loadRendererInto(win, {
    initialTab,
    detached: "1",
    windowMode: "float",
    ...extraQuery
  });
}
function openDetachedPopup(initialTab, extraQuery = {}) {
  const existing = findDetachedWindowByTab(initialTab, "popup");
  if (existing) {
    focusDetachedWindow(existing);
    return;
  }
  const iconPath = resolveWindowIconPath();
  const size = DETACHED_WINDOW_SIZE[initialTab] ?? DETACHED_WINDOW_DEFAULT;
  const tabLabel = ROOT_TAB_LABELS[initialTab];
  const bounds = resolveDetachedPopupBounds(initialTab);
  const win = new BrowserWindow({
    ...iconPath ? { icon: iconPath } : {},
    ...bounds,
    minWidth: 320,
    minHeight: 240,
    frame: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    title: tabLabel,
    show: false,
    webPreferences: {
      preload: path.join(__dirname$1, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  detachedWindowMeta.set(win.id, {
    initialTab,
    defaultWidth: size.width,
    defaultHeight: size.height,
    extraQuery,
    orbCollapsed: false,
    mode: "popup"
  });
  detachedPopupBoundsByTab.set(initialTab, bounds);
  detachedExpandedBounds.set(win.id, bounds);
  attachDetachedWindowPersistenceHandlers(win);
  attachDetachedWindowClosedHandler(win, initialTab);
  attachWebContentsFocusOnActivate(win);
  win.once("ready-to-show", () => {
    rememberDetachedPopupBoundsFromWindow(win);
    win.show();
    persistDetachedWindowsSession();
    broadcastDetachedWindowStatus(initialTab);
  });
  loadRendererInto(win, {
    initialTab,
    detached: "1",
    windowMode: "popup",
    ...extraQuery
  });
}
function openDetachedWindow(initialTab, extraQuery = {}, _restore, options) {
  if (!isRootTab(initialTab)) {
    return;
  }
  const mode = resolveDetachedWindowMode(extraQuery, _restore, options == null ? void 0 : options.mode);
  if (mode === "popup") {
    openDetachedPopup(initialTab, extraQuery);
    return;
  }
  openDetachedOrb(initialTab, extraQuery);
}
app.whenReady().then(async () => {
  startPartDrawingStatusFileWatcher();
  await initGitPushSchedule();
  createWindow();
  await restoreDetachedWindowsOnStartup();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    } else {
      showMainWindow();
    }
  });
}).catch((err) => {
  console.error("[electron] app.whenReady 失败", err);
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("before-quit", () => {
  isQuitting = true;
  persistDetachedWindowsSession();
});
app.on("will-quit", () => {
  destroyTray();
  clearGitPushScheduleTimer();
});
ipcMain.handle("fs:readText", async (_e, filePath) => {
  const p = resolveSafePath(String(filePath));
  return await fs.readFile(p, "utf8");
});
ipcMain.handle("fs:writeText", async (_e, filePath, content) => {
  const p = resolveSafePath(String(filePath));
  await ensureParentDir(p);
  await fs.writeFile(p, String(content), "utf8");
});
ipcMain.handle("fs:writeBinary", async (_e, filePath, base64) => {
  const p = resolveSafePath(String(filePath));
  await ensureParentDir(p);
  await fs.writeFile(p, Buffer.from(String(base64), "base64"));
});
ipcMain.handle(
  "fs:copyFile",
  async (_e, payload) => {
    const sourcePath = resolveSafePath(String((payload == null ? void 0 : payload.sourcePath) ?? "").trim());
    const destPath = resolveSafePath(String((payload == null ? void 0 : payload.destPath) ?? "").trim());
    if (!sourcePath || !destPath) {
      return { success: false, message: "sourcePath 与 destPath 不能为空" };
    }
    try {
      await fs.access(sourcePath);
    } catch {
      return { success: false, message: `源文件不存在：${sourcePath}` };
    }
    await ensureParentDir(destPath);
    await fs.copyFile(sourcePath, destPath);
    return { success: true, message: "已复制", destPath };
  }
);
const INVALID_WIN_DIR_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;
function sanitizeFsDirBaseMain(raw) {
  let s = String(raw ?? "").replace(INVALID_WIN_DIR_CHARS, "_").replace(/[. ]+$/g, "").trim();
  if (!s) s = "未命名";
  if (s.length > 180) s = s.slice(0, 180).trim() || "未命名";
  return s;
}
async function pathEntryKind(fullPath) {
  try {
    const st = await fs.stat(fullPath);
    return st.isDirectory() ? "dir" : "file";
  } catch (e) {
    if (e.code === "ENOENT") return "missing";
    throw e;
  }
}
function normPathKey(p) {
  return path.normalize(String(p)).replace(/\\/g, "/").toLowerCase();
}
ipcMain.handle(
  "fs:mkdirUniqueChild",
  async (_e, parentDir, baseName) => {
    const parent = resolveSafePath(String(parentDir ?? ""));
    const safe = sanitizeFsDirBaseMain(String(baseName ?? ""));
    try {
      await fs.mkdir(parent, { recursive: true });
    } catch (e) {
      return {
        ok: false,
        error: `无法创建或访问父目录：${e instanceof Error ? e.message : String(e)}`
      };
    }
    for (let counter = 0; counter < 500; counter++) {
      const label = counter === 0 ? safe : `${safe} (${counter + 1})`;
      const candidate = path.join(parent, label);
      const kind = await pathEntryKind(candidate);
      if (kind === "missing") {
        try {
          await fs.mkdir(candidate, { recursive: true });
          return { ok: true, path: candidate };
        } catch (e) {
          return {
            ok: false,
            error: `创建文件夹失败：${e instanceof Error ? e.message : String(e)}`
          };
        }
      }
      if (kind === "file") {
        continue;
      }
    }
    return { ok: false, error: "无法生成唯一文件夹名（重试次数过多）" };
  }
);
ipcMain.handle("path:join", (_e, segments) => {
  const arr = Array.isArray(segments) ? segments : [];
  if (!arr.length) return "";
  return path.join(...arr.map((x) => String(x ?? "")));
});
ipcMain.handle(
  "fs:renameOrderDirectory",
  async (_e, oldPathRaw, newOrderNameRaw) => {
    const oldPath = resolveSafePath(String(oldPathRaw ?? ""));
    const safeBase = sanitizeFsDirBaseMain(String(newOrderNameRaw ?? ""));
    let st;
    try {
      st = await fs.stat(oldPath);
    } catch {
      return { ok: false, error: "原订单文件夹不存在或无法访问" };
    }
    if (!st.isDirectory()) {
      return { ok: false, error: "原路径不是文件夹" };
    }
    const parent = path.dirname(oldPath);
    const normalizedOldKey = normPathKey(oldPath);
    for (let counter = 0; counter < 500; counter++) {
      const label = counter === 0 ? safeBase : `${safeBase} (${counter + 1})`;
      const candidate = path.join(parent, label);
      if (normPathKey(candidate) === normalizedOldKey) {
        return { ok: true, path: oldPath };
      }
      const kind = await pathEntryKind(candidate);
      if (kind === "missing") {
        try {
          await fs.rename(oldPath, candidate);
          return { ok: true, path: candidate };
        } catch (e) {
          return {
            ok: false,
            error: `重命名失败：${e instanceof Error ? e.message : String(e)}`
          };
        }
      }
      if (kind === "file") {
        continue;
      }
    }
    return { ok: false, error: "目标文件夹名均被占用，无法重命名" };
  }
);
ipcMain.handle("dialog:openFile", async (event, options) => {
  const res = await dialog.showOpenDialog({
    properties: ["openFile"],
    ...options
  });
  refocusRendererFromIpc(event);
  if (res.canceled || !res.filePaths[0]) return null;
  return res.filePaths[0];
});
ipcMain.handle("dialog:openFiles", async (event, options) => {
  const res = await dialog.showOpenDialog({
    properties: ["openFile", "multiSelections"],
    ...options
  });
  refocusRendererFromIpc(event);
  if (res.canceled) return [];
  return res.filePaths;
});
ipcMain.handle("dialog:openDirectory", async (event, options) => {
  const res = await dialog.showOpenDialog({
    properties: ["openDirectory"],
    ...options
  });
  refocusRendererFromIpc(event);
  if (res.canceled || !res.filePaths[0]) return null;
  return res.filePaths[0];
});
ipcMain.handle("dialog:saveFile", async (event, options) => {
  const res = await dialog.showSaveDialog(
    options
  );
  refocusRendererFromIpc(event);
  if (res.canceled || !res.filePath) return null;
  return res.filePath;
});
ipcMain.handle("app:getPath", (_e, name) => {
  return app.getPath(name);
});
const STARTUP_SHORTCUT_NAME = "工作项目助手.lnk";
function resolveWindowsStartupDir() {
  if (process.platform !== "win32") {
    return null;
  }
  const appData = process.env.APPDATA;
  if (!appData) {
    return null;
  }
  return path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "Startup");
}
function resolveBootStartScriptPath() {
  const root = process.env.APP_ROOT ?? path.join(__dirname$1, "..");
  return path.join(root, "boot-start.ps1");
}
function resolveStartupShortcutPath() {
  const dir = resolveWindowsStartupDir();
  if (!dir) {
    return null;
  }
  return path.join(dir, STARTUP_SHORTCUT_NAME);
}
function shouldUseWindowsStartupScript() {
  return process.platform === "win32" && existsSync(resolveBootStartScriptPath());
}
function readOpenAtLoginSettings() {
  const shortcutPath = resolveStartupShortcutPath();
  if (shouldUseWindowsStartupScript() && shortcutPath && existsSync(shortcutPath)) {
    return { enabled: true, via: "startupShortcut", startupShortcutPath: shortcutPath };
  }
  const login = app.getLoginItemSettings();
  return {
    enabled: login.openAtLogin,
    via: login.openAtLogin ? "loginItem" : void 0,
    startupShortcutPath: shortcutPath && existsSync(shortcutPath) ? shortcutPath : null
  };
}
async function setWindowsStartupShortcut(enabled) {
  const shortcutPath = resolveStartupShortcutPath();
  const bootScript = resolveBootStartScriptPath();
  if (!shortcutPath) {
    throw new Error("无法解析 Windows 启动文件夹。");
  }
  if (!existsSync(bootScript)) {
    throw new Error(`缺少启动脚本：${bootScript}`);
  }
  if (!enabled) {
    if (existsSync(shortcutPath)) {
      await fs.unlink(shortcutPath);
    }
    return;
  }
  const workDir = path.dirname(bootScript);
  const psScript = `
$boot = @'
${bootScript}
'@
$work = @'
${workDir}
'@
$lnk = @'
${shortcutPath}
'@
$WshShell = New-Object -ComObject WScript.Shell
$sc = $WshShell.CreateShortcut($lnk)
$sc.TargetPath = "$env:SystemRoot\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
$sc.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -File \`"$boot\`""
$sc.WorkingDirectory = $work
$sc.Description = "工作项目助手开机启动"
$sc.Save()
`.trim();
  await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript],
    { windowsHide: true }
  );
}
async function applyOpenAtLogin(enabled) {
  if (shouldUseWindowsStartupScript()) {
    await setWindowsStartupShortcut(enabled);
    app.setLoginItemSettings({ openAtLogin: false });
  } else {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: process.execPath,
      args: enabled ? process.argv.slice(1).filter((arg) => arg !== "--updated") : []
    });
  }
  return readOpenAtLoginSettings();
}
ipcMain.handle("app:getOpenAtLogin", () => readOpenAtLoginSettings());
ipcMain.handle("app:setOpenAtLogin", async (_e, enabled) => {
  if (typeof enabled !== "boolean") {
    throw new Error("enabled 须为 boolean");
  }
  return applyOpenAtLogin(enabled);
});
ipcMain.handle("shell:openPath", async (_e, targetPath) => {
  const err = await shell.openPath(resolveSafePath(String(targetPath)));
  return err || null;
});
ipcMain.handle("shell:showItemInFolder", (_e, fullPath) => {
  shell.showItemInFolder(resolveSafePath(String(fullPath)));
});
function resolveRepoRoot() {
  const appRoot = process.env.APP_ROOT ?? path.join(__dirname$1, "..");
  return path.resolve(appRoot, "..");
}
function joinOutput(stdout, stderr) {
  const parts = [stdout, stderr].map((chunk) => (chunk == null ? "" : String(chunk)).trim()).filter(Boolean);
  return parts.join("\n");
}
async function runPowerShellScript(repoRoot, scriptRelativePath, extraArgs = [], successMessage) {
  const scriptPath = path.join(repoRoot, scriptRelativePath);
  try {
    const { stdout, stderr } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptPath,
        ...extraArgs
      ],
      {
        cwd: repoRoot,
        maxBuffer: 20 * 1024 * 1024,
        windowsHide: true
      }
    );
    return {
      success: true,
      message: successMessage,
      output: joinOutput(stdout, stderr) || void 0
    };
  } catch (e) {
    const err = e;
    return {
      success: false,
      message: err.message || "PowerShell 脚本执行失败",
      output: joinOutput(err.stdout, err.stderr) || void 0,
      exitCode: typeof err.code === "number" ? err.code : void 0
    };
  }
}
async function runGitCommitAndPush(repoRoot) {
  const ps = "git add -A; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; git commit -m a; git push; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }";
  try {
    const { stdout, stderr } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-Command", ps],
      {
        cwd: repoRoot,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true
      }
    );
    return {
      success: true,
      message: "git add / commit / push 已完成",
      output: joinOutput(stdout, stderr) || void 0
    };
  } catch (e) {
    const err = e;
    return {
      success: false,
      message: err.message || "git 命令失败",
      output: joinOutput(err.stdout, err.stderr) || void 0,
      exitCode: typeof err.code === "number" ? err.code : void 0
    };
  }
}
const GIT_PUSH_SCHEDULE_DEFAULT_CONFIG = {
  enabled: true,
  hour: 5,
  minute: 30
};
const GIT_PUSH_SCHEDULE_HISTORY_CAP = 20;
const GIT_PUSH_SCHEDULE_CONFIG_FILENAME = "git-push-schedule.json";
const gitPushScheduleState = {
  config: { ...GIT_PUSH_SCHEDULE_DEFAULT_CONFIG },
  history: [],
  running: false,
  timer: null
};
function gitPushScheduleConfigFilePath() {
  return path.join(app.getPath("userData"), GIT_PUSH_SCHEDULE_CONFIG_FILENAME);
}
function clampHour(value, fallback) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(23, Math.floor(n)));
}
function clampMinute(value, fallback) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(59, Math.floor(n)));
}
function normalizeGitPushScheduleConfig(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  return {
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : GIT_PUSH_SCHEDULE_DEFAULT_CONFIG.enabled,
    hour: clampHour(obj.hour, GIT_PUSH_SCHEDULE_DEFAULT_CONFIG.hour),
    minute: clampMinute(
      obj.minute,
      GIT_PUSH_SCHEDULE_DEFAULT_CONFIG.minute
    )
  };
}
function normalizeGitPushScheduleHistory(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item;
    if (typeof o.timestamp !== "number" || !Number.isFinite(o.timestamp)) continue;
    if (typeof o.message !== "string") continue;
    out.push({
      timestamp: o.timestamp,
      success: o.success === true,
      message: o.message,
      scheduled: o.scheduled === true,
      output: typeof o.output === "string" ? o.output : void 0
    });
  }
  return out.slice(0, GIT_PUSH_SCHEDULE_HISTORY_CAP);
}
async function loadGitPushSchedulePersistedState() {
  try {
    const filePath = gitPushScheduleConfigFilePath();
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    gitPushScheduleState.config = normalizeGitPushScheduleConfig(parsed.config);
    gitPushScheduleState.history = normalizeGitPushScheduleHistory(
      parsed.history
    );
  } catch {
  }
}
async function persistGitPushScheduleState() {
  const filePath = gitPushScheduleConfigFilePath();
  await ensureParentDir(filePath);
  const payload = {
    config: gitPushScheduleState.config,
    history: gitPushScheduleState.history
  };
  await fs.writeFile(filePath, JSON.stringify(payload, null, 2), "utf8");
}
function nextGitPushScheduleRunAt(cfg, fromMs = Date.now()) {
  if (!cfg.enabled) return null;
  const now = new Date(fromMs);
  const target = new Date(now);
  target.setHours(cfg.hour, cfg.minute, 0, 0);
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime();
}
function buildGitPushScheduleStatus() {
  const cfg = gitPushScheduleState.config;
  return {
    config: { ...cfg },
    running: gitPushScheduleState.running,
    history: [...gitPushScheduleState.history],
    nextRunAt: nextGitPushScheduleRunAt(cfg),
    repoRoot: resolveRepoRoot()
  };
}
function broadcastGitPushScheduleChanged() {
  const status = buildGitPushScheduleStatus();
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    win.webContents.send("git-push-schedule:changed", status);
  }
}
function clearGitPushScheduleTimer() {
  if (gitPushScheduleState.timer) {
    clearTimeout(gitPushScheduleState.timer);
    gitPushScheduleState.timer = null;
  }
}
function armGitPushScheduleTimer() {
  clearGitPushScheduleTimer();
  const nextAt = nextGitPushScheduleRunAt(gitPushScheduleState.config);
  if (!nextAt) return;
  const delay = Math.max(1e3, nextAt - Date.now());
  gitPushScheduleState.timer = setTimeout(() => {
    gitPushScheduleState.timer = null;
    void runScheduledGitPush();
  }, delay);
}
function appendGitPushHistory(entry) {
  gitPushScheduleState.history = [entry, ...gitPushScheduleState.history].slice(
    0,
    GIT_PUSH_SCHEDULE_HISTORY_CAP
  );
  return gitPushScheduleState.history;
}
async function runScheduledGitPush() {
  if (gitPushScheduleState.running) return;
  gitPushScheduleState.running = true;
  broadcastGitPushScheduleChanged();
  const repoRoot = resolveRepoRoot();
  const startedAt = Date.now();
  let result;
  try {
    result = await runGitCommitAndPush(repoRoot);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    result = { success: false, message };
  }
  appendGitPushHistory({
    timestamp: startedAt,
    success: result.success,
    message: result.message,
    scheduled: true,
    output: result.output
  });
  try {
    await persistGitPushScheduleState();
  } catch {
  }
  gitPushScheduleState.running = false;
  broadcastGitPushScheduleChanged();
  armGitPushScheduleTimer();
}
async function triggerGitPushNowFromUi() {
  if (gitPushScheduleState.running) {
    return {
      success: false,
      message: "已有 git push 正在执行，请稍候。"
    };
  }
  gitPushScheduleState.running = true;
  broadcastGitPushScheduleChanged();
  const repoRoot = resolveRepoRoot();
  const startedAt = Date.now();
  let result;
  try {
    result = await runGitCommitAndPush(repoRoot);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    result = { success: false, message };
  }
  appendGitPushHistory({
    timestamp: startedAt,
    success: result.success,
    message: result.message,
    scheduled: false,
    output: result.output
  });
  try {
    await persistGitPushScheduleState();
  } catch {
  }
  gitPushScheduleState.running = false;
  broadcastGitPushScheduleChanged();
  return result;
}
async function updateGitPushScheduleConfig(patch) {
  const obj = patch && typeof patch === "object" ? patch : {};
  const current = gitPushScheduleState.config;
  const next = {
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : obj.enabled === void 0 ? current.enabled : Boolean(obj.enabled),
    hour: obj.hour === void 0 ? current.hour : clampHour(obj.hour, current.hour),
    minute: obj.minute === void 0 ? current.minute : clampMinute(obj.minute, current.minute)
  };
  gitPushScheduleState.config = next;
  try {
    await persistGitPushScheduleState();
  } catch {
  }
  armGitPushScheduleTimer();
  const status = buildGitPushScheduleStatus();
  broadcastGitPushScheduleChanged();
  return status;
}
async function initGitPushSchedule() {
  await loadGitPushSchedulePersistedState();
  if (gitPushScheduleState.config.enabled) {
    armGitPushScheduleTimer();
  }
}
async function runDotnetBuild(csprojPath, successMessage) {
  try {
    const { stdout, stderr } = await execFileAsync(
      "dotnet",
      ["build", csprojPath, "-c", "Debug"],
      {
        cwd: path.dirname(csprojPath),
        maxBuffer: 30 * 1024 * 1024,
        windowsHide: true
      }
    );
    return {
      success: true,
      message: successMessage,
      output: joinOutput(stdout, stderr) || void 0
    };
  } catch (e) {
    const err = e;
    return {
      success: false,
      message: err.message || "dotnet build 失败",
      output: joinOutput(err.stdout, err.stderr) || void 0,
      exitCode: typeof err.code === "number" ? err.code : void 0
    };
  }
}
async function runMsbuild(vcxprojPath, configuration, platform, successMessage) {
  var _a;
  const vsWhere = "C:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe";
  let msbuildExe = "";
  try {
    if (existsSync(vsWhere)) {
      const { stdout } = await execFileAsync(vsWhere, [
        "-latest",
        "-requires",
        "Microsoft.Component.MSBuild",
        "-find",
        "MSBuild\\**\\Bin\\MSBuild.exe"
      ]);
      msbuildExe = ((_a = stdout.trim().split(/\r?\n/)[0]) == null ? void 0 : _a.trim()) ?? "";
    }
  } catch {
  }
  if (!msbuildExe || !existsSync(msbuildExe)) {
    msbuildExe = "msbuild";
  }
  try {
    const args = [vcxprojPath, `-p:Configuration=${configuration}`, `-p:Platform=${platform}`];
    const { stdout, stderr } = await execFileAsync(msbuildExe, args, {
      cwd: path.dirname(vcxprojPath),
      maxBuffer: 30 * 1024 * 1024,
      windowsHide: true
    });
    return {
      success: true,
      message: successMessage,
      output: joinOutput(stdout, stderr) || void 0
    };
  } catch (e) {
    const err = e;
    return {
      success: false,
      message: err.message || "msbuild 编译失败",
      output: joinOutput(err.stdout, err.stderr) || void 0,
      exitCode: typeof err.code === "number" ? err.code : void 0
    };
  }
}
async function runLcaJupyterNotebook(repoRoot) {
  const lcaDir = path.join(repoRoot, "otherpeople_code", "langchain-academy-main");
  const python = path.join(lcaDir, "lc-academy-env", "Scripts", "python.exe");
  if (!existsSync(python)) {
    return {
      success: false,
      message: `虚拟环境 Python 不存在：${python}
请在 ${lcaDir} 下创建 lc-academy-env 并安装 notebook（pip install notebook）。`
    };
  }
  if (!existsSync(lcaDir)) {
    return {
      success: false,
      message: `LangChain Academy 目录不存在：${lcaDir}`
    };
  }
  const child = spawn(
    "cmd.exe",
    ["/c", "start", "LCA Jupyter", "cmd", "/k", python, "-m", "notebook"],
    {
      cwd: lcaDir,
      detached: true,
      stdio: "ignore",
      windowsHide: false
    }
  );
  child.unref();
  return {
    success: true,
    message: "已在新的终端窗口启动 Jupyter Notebook。",
    detached: true
  };
}
async function runShellCommandById(commandId) {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "Shell 快捷命令当前仅在 Windows 上可用。"
    };
  }
  const known = SHELL_COMMAND_ROWS.find((row) => row.id === commandId);
  if (!known) {
    return {
      success: false,
      message: `未知命令：${commandId}`
    };
  }
  const repoRoot = resolveRepoRoot();
  switch (commandId) {
    case "sw-plugin-hot-reload":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/reload-sw-plugin.ps1",
        [],
        "SW 插件编译并热重载已完成"
      );
    case "sw-plugin-hot-reload-skip-build":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/reload-sw-plugin.ps1",
        ["-SkipBuild"],
        "SW 插件热重载（SkipBuild）已完成"
      );
    case "sw-plugin-bridge-reload":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/sw-bridge-reload-plugin.ps1",
        [],
        "桥接触发 reload_plugin 已完成"
      );
    case "launch-solidworks":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/launch-solidworks.ps1",
        [],
        "SolidWorks 已启动"
      );
    case "launch-autocad":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/launch-autocad.ps1",
        [],
        "AutoCAD 已启动"
      );
    case "launch-caxa":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/launch-caxa.ps1",
        [],
        "CAXA 已启动"
      );
    case "compile-sw-plugin":
      return runDotnetBuild(
        path.join(repoRoot, "csharp_sw", "sw_plugin", "sw_plugin.csproj"),
        "SW 插件编译完成"
      );
    case "compile-cad-plugin":
      return runDotnetBuild(
        path.join(repoRoot, "csharp_cad", "cad_plugin", "cad_plugin.csproj"),
        "CAD 插件编译完成"
      );
    case "compile-caxa-plugin":
      return runMsbuild(
        path.join(repoRoot, "my_caxa", "ObjectCRX_Samples", "mycaxa", "mycaxa.vcxproj"),
        "Debug-VS2022",
        "x64",
        "CAXA 插件编译完成"
      );
    case "git-commit-push":
      return runGitCommitAndPush(repoRoot);
    case "lca-jupyter-notebook":
      return runLcaJupyterNotebook(repoRoot);
    default:
      return {
        success: false,
        message: `命令尚未实现：${commandId}`
      };
  }
}
ipcMain.handle("shell:runCommand", async (_e, body) => {
  const commandId = typeof body === "object" && body !== null && "commandId" in body && typeof body.commandId === "string" ? body.commandId.trim() : "";
  if (!commandId) {
    return { success: false, message: "缺少 commandId" };
  }
  return runShellCommandById(commandId);
});
async function copyFilesToClipboardWin(filePaths) {
  const safePaths = filePaths.map((p) => resolveSafePath(String(p).trim())).filter((p) => p.length > 0 && existsSync(p));
  if (safePaths.length === 0) {
    throw new Error("文件不存在或路径无效");
  }
  const addLines = safePaths.map((p) => {
    const esc = p.replace(/'/g, "''");
    return `$coll.Add('${esc}')`;
  }).join("\n");
  const ps = [
    "Add-Type -AssemblyName System.Windows.Forms",
    "$coll = New-Object System.Collections.Specialized.StringCollection",
    addLines,
    "[System.Windows.Forms.Clipboard]::SetFileDropList($coll)"
  ].join("\n");
  await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-STA", "-Command", ps],
    { windowsHide: true }
  );
}
ipcMain.handle("shell:copyFilesToClipboard", async (_e, filePaths) => {
  const list = Array.isArray(filePaths) ? filePaths.map((p) => String(p ?? "").trim()).filter(Boolean) : [];
  if (list.length === 0) {
    return { ok: false, error: "未指定文件" };
  }
  try {
    if (process.platform === "win32") {
      await copyFilesToClipboardWin(list);
      return { ok: true };
    }
    return { ok: false, error: "当前平台不支持复制文件到剪贴板" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg };
  }
});
ipcMain.handle("app-cache:read", async (_e, key) => {
  const filePath = appCacheFilePath(String(key));
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") {
      return null;
    }
    throw e;
  }
});
ipcMain.handle("app-cache:write", async (_e, key, content) => {
  const filePath = appCacheFilePath(String(key));
  await ensureParentDir(filePath);
  await fs.writeFile(filePath, String(content), "utf8");
});
ipcMain.handle("app-cache:remove", async (_e, key) => {
  const filePath = appCacheFilePath(String(key));
  try {
    await fs.unlink(filePath);
  } catch (e) {
    if (e.code !== "ENOENT") {
      throw e;
    }
  }
});
ipcMain.handle(
  "part-drawing-dimensions:query",
  async (_e, payload) => {
    const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? PART_DRAWING_DIMENSION_DEFAULT_DB));
    const search = String((payload == null ? void 0 : payload.search) ?? "").trim();
    const limit = Math.min(Math.max(Number((payload == null ? void 0 : payload.limit) ?? 500) || 500, 1), 5e3);
    if (!existsSync(dbPath)) {
      return {
        success: true,
        message: "数据库文件尚不存在（请先生成工程图）",
        dbPath,
        rows: []
      };
    }
    try {
      const db = await openPartDrawingDimensionDb(dbPath);
      try {
        const hasAssemblyPath = partDrawingDbColumnExists(db, "assembly_path");
        const hasThicknessCols = partDrawingDbColumnExists(db, "thickness_mm");
        const hasMaterialDisplayCol = partDrawingDbColumnExists(db, "material_display");
        const hasIsCutCol = partDrawingDbColumnExists(db, "is_cut");
        const hasPartPathCol = partDrawingDbColumnExists(db, "part_path");
        const hasPaintCols = partDrawingDbColumnExists(db, "paint_color");
        const selectCols = buildPartDrawingRecentSelectCols(
          hasAssemblyPath,
          hasThicknessCols,
          hasMaterialDisplayCol,
          hasIsCutCol,
          hasPartPathCol,
          hasPaintCols
        );
        const mapRow = (values) => {
          const byName = {};
          const names = selectCols.split(",").map((s) => s.trim());
          names.forEach((name, idx) => {
            byName[name] = values[idx];
          });
          const quantity = byName.quantity == null || byName.quantity === "" ? 1 : Math.max(1, Math.floor(Number(byName.quantity) || 1));
          const surfaceArea = byName.surface_area == null || byName.surface_area === "" ? null : Number(byName.surface_area);
          const thicknessMm = byName.thickness_mm == null || byName.thickness_mm === "" ? null : Number(byName.thickness_mm);
          const isStainless = Number(byName.is_stainless ?? 0) !== 0;
          const isCut = Number(byName.is_cut ?? 0) !== 0;
          const hasThumbnail = Number(byName.has_thumbnail ?? 0) !== 0;
          const isPainted = hasPaintCols && Number(byName.is_painted ?? 0) !== 0;
          const paintColor = hasPaintCols && byName.paint_color != null ? String(byName.paint_color) : "";
          const materialDisplay = byName.material_display == null ? "" : String(byName.material_display);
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
            thicknessMm: thicknessMm != null && Number.isFinite(thicknessMm) && thicknessMm > 0 ? thicknessMm : null,
            isStainless,
            materialDisplay,
            massKg: formatSheetMetalMassKgDisplay({
              quantity,
              thicknessMm: thicknessMm != null && Number.isFinite(thicknessMm) ? thicknessMm : null,
              surfaceArea: surfaceArea != null && Number.isFinite(surfaceArea) ? surfaceArea : null,
              isStainless
            }),
            source: String(byName.source ?? ""),
            createdAt: String(byName.created_at ?? ""),
            quantity,
            isCut,
            hasThumbnail,
            isPainted,
            paintColor,
            assemblyPath: byName.assembly_path == null ? "" : String(byName.assembly_path)
          };
        };
        let rows = [];
        if (!search) {
          const sql = `SELECT ${selectCols}
            FROM part_drawing_dimensions
            ORDER BY created_at DESC, id DESC
            LIMIT ${limit}`;
          const result = db.exec(sql);
          if (result.length > 0 && result[0].values.length > 0) {
            rows = result[0].values.map((v) => mapRow(v));
          }
        } else {
          const pat = `%${search.replace(/'/g, "''")}%`;
          const sql = `SELECT ${selectCols}
            FROM part_drawing_dimensions
            ${buildPartDrawingRecentSearchWhere(hasAssemblyPath, pat, hasPartPathCol, hasPaintCols)}
            ORDER BY created_at DESC, id DESC
            LIMIT ${limit}`;
          const result = db.exec(sql);
          if (result.length > 0 && result[0].values.length > 0) {
            rows = result[0].values.map((v) => mapRow(v));
          }
        }
        const paintedNames = await loadPaintedDocumentNameSet();
        enrichPartDrawingRowsWithPaintVectorStore(rows, paintedNames);
        return {
          success: true,
          message: rows.length > 0 ? `共 ${rows.length} 条` : "尚无出图尺寸记录",
          dbPath,
          rows
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
        rows: []
      };
    }
  }
);
async function loadPartDrawingDimensionExportRows(dbPath, search, limit) {
  const db = await openPartDrawingDimensionDb(dbPath);
  try {
    const hasAssemblyPath = partDrawingDbColumnExists(db, "assembly_path");
    const hasThicknessCols = partDrawingDbColumnExists(db, "thickness_mm");
    const hasMaterialDisplayCol = partDrawingDbColumnExists(db, "material_display");
    const hasPartPathCol = partDrawingDbColumnExists(db, "part_path");
    const hasPaintCols = partDrawingDbColumnExists(db, "paint_color");
    const selectCols = [
      "part_name",
      "quantity",
      "unfolded_dimension",
      "surface_area",
      ...hasThicknessCols ? ["thickness_mm", "is_stainless"] : [],
      ...hasMaterialDisplayCol ? ["material_display"] : [],
      ...hasPaintCols ? ["paint_color", "is_painted"] : [],
      ...hasPartPathCol ? ["part_path"] : [],
      "category",
      "created_at",
      "source",
      ...hasAssemblyPath ? ["assembly_path"] : [],
      "thumbnail_png"
    ].join(", ");
    let sql;
    if (!search) {
      sql = `SELECT ${selectCols}
        FROM part_drawing_dimensions
        ORDER BY created_at DESC, id DESC
        LIMIT ${limit}`;
    } else {
      const pat = `%${search.replace(/'/g, "''")}%`;
      sql = `SELECT ${selectCols}
        FROM part_drawing_dimensions
        ${buildPartDrawingRecentSearchWhere(hasAssemblyPath, pat, hasPartPathCol, hasPaintCols)}
        ORDER BY created_at DESC, id DESC
        LIMIT ${limit}`;
    }
    const result = db.exec(sql);
    if (!result.length || !result[0].values.length) {
      return [];
    }
    const colNames = selectCols.split(",").map((s) => s.trim());
    const rows = result[0].values.map((values) => {
      const byName = {};
      colNames.forEach((name, idx) => {
        byName[name] = values[idx];
      });
      const thumbRaw = byName.thumbnail_png;
      let thumbnail = null;
      if (thumbRaw instanceof Uint8Array && thumbRaw.length > 0) {
        thumbnail = Buffer.from(thumbRaw);
      } else if (Buffer.isBuffer(thumbRaw) && thumbRaw.length > 0) {
        thumbnail = thumbRaw;
      }
      const quantity = Math.max(1, Math.floor(Number(byName.quantity) || 1));
      const surfaceAreaNum = byName.surface_area == null || byName.surface_area === "" ? null : Number(byName.surface_area);
      const thicknessMm = byName.thickness_mm == null || byName.thickness_mm === "" ? null : Number(byName.thickness_mm);
      const isStainless = Number(byName.is_stainless ?? 0) !== 0;
      const isPainted = hasPaintCols && Number(byName.is_painted ?? 0) !== 0;
      const paintColor = hasPaintCols && byName.paint_color != null ? String(byName.paint_color) : "";
      const row = {
        partName: String(byName.part_name ?? ""),
        partPath: hasPartPathCol && byName.part_path != null ? String(byName.part_path) : "",
        quantity,
        massKg: formatSheetMetalMassKgDisplay({
          quantity,
          thicknessMm: thicknessMm != null && Number.isFinite(thicknessMm) && thicknessMm > 0 ? thicknessMm : null,
          surfaceArea: surfaceAreaNum != null && Number.isFinite(surfaceAreaNum) && surfaceAreaNum > 0 ? surfaceAreaNum : null,
          isStainless
        }),
        materialDisplay: hasMaterialDisplayCol && byName.material_display != null ? String(byName.material_display) : "",
        paintDisplay: "",
        isPainted,
        paintColor,
        unfoldedDimension: String(byName.unfolded_dimension ?? ""),
        surfaceArea: byName.surface_area == null || byName.surface_area === "" ? "" : String(byName.surface_area),
        category: String(byName.category ?? ""),
        createdAt: String(byName.created_at ?? ""),
        source: String(byName.source ?? ""),
        assemblyPath: String(byName.assembly_path ?? ""),
        thumbnail
      };
      row.paintDisplay = formatPartDrawingPaintDisplay(row);
      return row;
    });
    const paintedNames = await loadPaintedDocumentNameSet();
    enrichPartDrawingRowsWithPaintVectorStore(rows, paintedNames);
    for (const row of rows) {
      row.paintDisplay = formatPartDrawingPaintDisplay(row);
    }
    return rows.map(({ partName, quantity, massKg, materialDisplay, paintDisplay, unfoldedDimension, surfaceArea, category, createdAt, source, assemblyPath, thumbnail }) => ({
      partName,
      quantity,
      massKg,
      materialDisplay,
      paintDisplay,
      unfoldedDimension,
      surfaceArea,
      category,
      createdAt,
      source,
      assemblyPath,
      thumbnail
    }));
  } finally {
    db.close();
  }
}
ipcMain.handle(
  "part-drawing-dimensions:export-excel",
  async (_e, payload) => {
    let excelPath = resolveSafePath(String((payload == null ? void 0 : payload.excelPath) ?? "").trim());
    if (!excelPath) {
      return { success: false, message: "excelPath 不能为空" };
    }
    if (!excelPath.toLowerCase().endsWith(".xlsx")) {
      excelPath = `${excelPath}.xlsx`;
    }
    const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? PART_DRAWING_DIMENSION_DEFAULT_DB));
    const search = String((payload == null ? void 0 : payload.search) ?? "").trim();
    const limit = Math.min(Math.max(Number((payload == null ? void 0 : payload.limit) ?? 5e3) || 5e3, 1), 5e3);
    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在（请先生成工程图）" };
    }
    try {
      const rows = await loadPartDrawingDimensionExportRows(dbPath, search, limit);
      if (rows.length === 0) {
        return { success: false, message: "没有可导出的出图尺寸记录" };
      }
      await ensureParentDir(excelPath);
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("出图尺寸BOM");
      ws.columns = [
        { header: "缩略图", key: "thumb", width: 14 },
        { header: "零件号", key: "partName", width: 36 },
        { header: "数量", key: "quantity", width: 8 },
        { header: "质量(kg)", key: "massKg", width: 10 },
        { header: "材质", key: "materialDisplay", width: 12 },
        { header: "喷漆颜色", key: "paintDisplay", width: 12 },
        { header: "展开尺寸", key: "unfoldedDimension", width: 16 },
        { header: "表面积", key: "surfaceArea", width: 10 },
        { header: "类别", key: "category", width: 12 },
        { header: "出图时间", key: "createdAt", width: 20 },
        { header: "来源", key: "source", width: 12 },
        { header: "装配体", key: "assemblyPath", width: 48 }
      ];
      const headerRow = ws.getRow(1);
      headerRow.alignment = { vertical: "middle", horizontal: "center" };
      headerRow.font = { bold: true };
      let embedded = 0;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const excelRowNumber = i + 2;
        ws.addRow({
          thumb: "",
          partName: row.partName,
          quantity: row.quantity,
          massKg: row.massKg,
          materialDisplay: row.materialDisplay,
          paintDisplay: row.paintDisplay,
          unfoldedDimension: row.unfoldedDimension,
          surfaceArea: row.surfaceArea,
          category: row.category,
          createdAt: row.createdAt,
          source: row.source,
          assemblyPath: row.assemblyPath
        });
        const dataRow = ws.getRow(excelRowNumber);
        dataRow.height = 56;
        dataRow.alignment = { vertical: "middle", horizontal: "center" };
        if (row.thumbnail && row.thumbnail.length > 0) {
          try {
            const imageId = wb.addImage({
              buffer: row.thumbnail,
              extension: "png"
            });
            ws.addImage(imageId, {
              tl: { col: 0, row: excelRowNumber - 1 },
              ext: { width: 88, height: 66 }
            });
            embedded++;
          } catch {
          }
        }
      }
      await wb.xlsx.writeFile(excelPath);
      return {
        success: true,
        message: `已导出 BOM Excel（${rows.length} 行，${embedded} 张缩略图）`,
        excelPath
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
async function loadAssemblyRefreshRecordExportRows(dbPath, search, limit) {
  var _a, _b;
  const SQL = await loadSqlJs();
  const buffer = await fs.readFile(dbPath);
  const db = new SQL.Database(buffer);
  try {
    const selectCols = "assembly_name, assembly_path, first_refreshed_at, thumbnail_png";
    let sql;
    if (!search) {
      sql = `SELECT ${selectCols}
        FROM assembly_refresh_records
        ORDER BY first_refreshed_at DESC, id DESC
        LIMIT ${limit}`;
    } else {
      const pat = `%${search.replace(/'/g, "''")}%`;
      sql = `SELECT ${selectCols}
        FROM assembly_refresh_records
        WHERE assembly_name LIKE '${pat}' COLLATE NOCASE
           OR assembly_path LIKE '${pat}' COLLATE NOCASE
        ORDER BY first_refreshed_at DESC, id DESC
        LIMIT ${limit}`;
    }
    const result = db.exec(sql);
    if (!result.length || !((_b = (_a = result[0]) == null ? void 0 : _a.values) == null ? void 0 : _b.length)) {
      return [];
    }
    const { columns, values } = result[0];
    const idx = (name) => columns.indexOf(name);
    return values.map((row) => {
      const thumbVal = row[idx("thumbnail_png")];
      let thumbnail = null;
      if (thumbVal instanceof Uint8Array) {
        thumbnail = Buffer.from(thumbVal);
      } else if (Array.isArray(thumbVal)) {
        thumbnail = Buffer.from(thumbVal);
      }
      return {
        assemblyName: String(row[idx("assembly_name")] ?? ""),
        assemblyPath: String(row[idx("assembly_path")] ?? ""),
        firstRefreshedAt: String(row[idx("first_refreshed_at")] ?? ""),
        thumbnail
      };
    });
  } finally {
    db.close();
  }
}
ipcMain.handle(
  "assembly-refresh-records:query",
  async (_e, payload) => {
    const dbPath = resolveSafePath(
      String((payload == null ? void 0 : payload.dbPath) ?? ASSEMBLY_REFRESH_RECORD_DEFAULT_DB).trim()
    );
    const search = String((payload == null ? void 0 : payload.search) ?? "").trim();
    const limit = Math.min(Math.max(Number((payload == null ? void 0 : payload.limit) ?? 500) || 500, 1), 5e3);
    try {
      if (!existsSync(dbPath)) {
        return {
          success: true,
          message: "尚无装配体刷新记录（请先对装配体执行「刷新模型」）",
          dbPath,
          rows: []
        };
      }
      const rawRows = await loadAssemblyRefreshRecordExportRows(dbPath, search, limit);
      const rows = rawRows.map((row) => ({
        assemblyName: row.assemblyName,
        assemblyPath: row.assemblyPath,
        firstRefreshedAt: row.firstRefreshedAt,
        ...row.thumbnail && row.thumbnail.length > 0 ? { thumbnailBase64: row.thumbnail.toString("base64") } : {}
      }));
      return {
        success: true,
        message: rows.length > 0 ? `共 ${rows.length} 条` : "暂无记录",
        dbPath,
        rows
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
        rows: []
      };
    }
  }
);
ipcMain.handle(
  "assembly-refresh-records:export-excel",
  async (_e, payload) => {
    let excelPath = resolveSafePath(String((payload == null ? void 0 : payload.excelPath) ?? "").trim());
    if (!excelPath) {
      return { success: false, message: "excelPath 不能为空" };
    }
    if (!excelPath.toLowerCase().endsWith(".xlsx")) {
      excelPath = `${excelPath}.xlsx`;
    }
    const dbPath = resolveSafePath(
      String((payload == null ? void 0 : payload.dbPath) ?? ASSEMBLY_REFRESH_RECORD_DEFAULT_DB)
    );
    const search = String((payload == null ? void 0 : payload.search) ?? "").trim();
    const limit = Math.min(Math.max(Number((payload == null ? void 0 : payload.limit) ?? 5e3) || 5e3, 1), 5e3);
    if (!existsSync(dbPath)) {
      return { success: false, message: "尚无装配体刷新记录（请先对装配体执行「刷新模型」）" };
    }
    try {
      const rows = await loadAssemblyRefreshRecordExportRows(dbPath, search, limit);
      if (rows.length === 0) {
        return { success: false, message: "没有可导出的装配体刷新记录" };
      }
      await ensureParentDir(excelPath);
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("装配体刷新记录");
      ws.columns = [
        { header: "缩略图", key: "thumb", width: 14 },
        { header: "装配体名称", key: "assemblyName", width: 28 },
        { header: "装配体路径", key: "assemblyPath", width: 56 },
        { header: "首次刷新时间", key: "firstRefreshedAt", width: 20 }
      ];
      const headerRow = ws.getRow(1);
      headerRow.alignment = { vertical: "middle", horizontal: "center" };
      headerRow.font = { bold: true };
      let embedded = 0;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const excelRowNumber = i + 2;
        ws.addRow({
          thumb: "",
          assemblyName: row.assemblyName,
          assemblyPath: row.assemblyPath,
          firstRefreshedAt: row.firstRefreshedAt
        });
        const dataRow = ws.getRow(excelRowNumber);
        dataRow.height = 56;
        dataRow.alignment = { vertical: "middle", horizontal: "center" };
        if (row.thumbnail && row.thumbnail.length > 0) {
          try {
            const imageId = wb.addImage({
              buffer: row.thumbnail,
              extension: "png"
            });
            ws.addImage(imageId, {
              tl: { col: 0, row: excelRowNumber - 1 },
              ext: { width: 88, height: 66 }
            });
            embedded++;
          } catch {
          }
        }
      }
      await wb.xlsx.writeFile(excelPath);
      return {
        success: true,
        message: `已导出装配体刷新记录 Excel（${rows.length} 行，${embedded} 张缩略图）`,
        excelPath
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
function excelCellToDisplayText(value) {
  if (value == null) {
    return "";
  }
  if (value instanceof Date) {
    return value.toLocaleString("zh-CN", { hour12: false });
  }
  if (typeof value === "object") {
    const obj = value;
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((part) => {
        if (part && typeof part === "object" && "text" in part) {
          return String(part.text ?? "");
        }
        return "";
      }).join("");
    }
    if (typeof obj.text === "string") {
      return obj.text;
    }
    if ("result" in obj && obj.result != null) {
      return excelCellToDisplayText(obj.result);
    }
    if (typeof obj.formula === "string") {
      return obj.formula;
    }
  }
  return String(value);
}
ipcMain.handle(
  "excel:read-preview",
  async (_e, payload) => {
    const filePath = resolveSafePath(String((payload == null ? void 0 : payload.filePath) ?? "").trim());
    if (!filePath) {
      return { success: false, message: "filePath 不能为空" };
    }
    if (!existsSync(filePath)) {
      return { success: false, message: "Excel 文件不存在" };
    }
    const lower = filePath.toLowerCase();
    if (!lower.endsWith(".xlsx") && !lower.endsWith(".xlsm")) {
      return { success: false, message: "仅支持 .xlsx / .xlsm 文件" };
    }
    const maxRows = Math.min(Math.max(Number((payload == null ? void 0 : payload.maxRows) ?? 200) || 200, 1), 2e3);
    try {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(filePath);
      const ws = wb.worksheets[0];
      if (!ws) {
        return { success: false, message: "Excel 中没有工作表" };
      }
      const matrix = [];
      ws.eachRow({ includeEmpty: true }, (row) => {
        const cells = [];
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          while (cells.length < colNumber - 1) {
            cells.push("");
          }
          cells[colNumber - 1] = excelCellToDisplayText(cell.value);
        });
        matrix.push(cells);
      });
      while (matrix.length > 0 && matrix[matrix.length - 1].every((cell) => !cell.trim())) {
        matrix.pop();
      }
      if (matrix.length === 0) {
        return {
          success: true,
          message: "工作表为空",
          sheetName: ws.name,
          headers: [],
          rows: [],
          totalRows: 0,
          truncated: false
        };
      }
      const colCount = matrix.reduce((max, row) => Math.max(max, row.length), 0);
      const normalized = matrix.map((row) => {
        const next = [...row];
        while (next.length < colCount) {
          next.push("");
        }
        return next;
      });
      const headers = normalized[0] ?? [];
      const dataRows = normalized.slice(1);
      const totalRows = dataRows.length;
      const truncated = totalRows > maxRows;
      const rows = truncated ? dataRows.slice(0, maxRows) : dataRows;
      return {
        success: true,
        message: truncated ? `已读取 ${maxRows} / ${totalRows} 行（仅预览前 ${maxRows} 行）` : `已读取 ${totalRows} 行`,
        sheetName: ws.name,
        headers,
        rows,
        totalRows,
        truncated
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
async function persistSqliteDatabase(db, dbPath) {
  const data = db.export();
  await fs.writeFile(dbPath, Buffer.from(data));
}
ipcMain.handle(
  "part-drawing-dimensions:update-quantity",
  async (_e, payload) => {
    const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? PART_DRAWING_DIMENSION_DEFAULT_DB));
    const id = Math.floor(Number(payload == null ? void 0 : payload.id) || 0);
    const quantity = Math.max(1, Math.floor(Number(payload == null ? void 0 : payload.quantity) || 1));
    if (id <= 0) {
      return { success: false, message: "记录 id 无效" };
    }
    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在" };
    }
    try {
      const SQL = await loadSqlJs();
      const buffer = await fs.readFile(dbPath);
      const db = new SQL.Database(buffer);
      try {
        db.run(
          "UPDATE part_drawing_dimensions SET quantity = ? WHERE id = ?",
          [quantity, id]
        );
        const changed = db.getRowsModified();
        if (changed <= 0) {
          return { success: false, message: `未找到 id=${id} 的出图尺寸记录` };
        }
        await persistSqliteDatabase(db, dbPath);
        return { success: true, message: `已更新 #${id} 数量为 ${quantity}` };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
ipcMain.handle(
  "part-drawing-dimensions:update-is-cut",
  async (_e, payload) => {
    const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? PART_DRAWING_DIMENSION_DEFAULT_DB));
    const id = Math.floor(Number(payload == null ? void 0 : payload.id) || 0);
    const isCut = (payload == null ? void 0 : payload.isCut) === true;
    if (id <= 0) {
      return { success: false, message: "记录 id 无效" };
    }
    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在" };
    }
    try {
      const db = await openPartDrawingDimensionDb(dbPath);
      try {
        db.run(
          "UPDATE part_drawing_dimensions SET is_cut = ? WHERE id = ?",
          [isCut ? 1 : 0, id]
        );
        const changed = db.getRowsModified();
        if (changed <= 0) {
          return { success: false, message: `未找到 id=${id} 的出图尺寸记录` };
        }
        await persistSqliteDatabase(db, dbPath);
        return { success: true, message: `已更新 #${id} 是否已切割为 ${isCut ? "是" : "否"}` };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
ipcMain.handle(
  "part-drawing-dimensions:thumbnail",
  async (_e, payload) => {
    var _a, _b;
    const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? PART_DRAWING_DIMENSION_DEFAULT_DB));
    const id = Math.floor(Number(payload == null ? void 0 : payload.id) || 0);
    if (id <= 0) {
      return { success: false, message: "记录 id 无效" };
    }
    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在" };
    }
    try {
      const db = await openPartDrawingDimensionDb(dbPath);
      try {
        const result = db.exec(
          `SELECT thumbnail_png FROM part_drawing_dimensions WHERE id = ${id} AND thumbnail_png IS NOT NULL LIMIT 1`
        );
        const raw = (_b = (_a = result[0]) == null ? void 0 : _a.values[0]) == null ? void 0 : _b[0];
        if (!raw) {
          return { success: false, message: `id=${id} 无缩略图` };
        }
        const buf = raw instanceof Uint8Array ? Buffer.from(raw) : Buffer.from(raw);
        if (buf.length === 0) {
          return { success: false, message: `id=${id} 无缩略图` };
        }
        return {
          success: true,
          message: "ok",
          base64: buf.toString("base64")
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
function normalizeDbPath(dbPathRaw, fallback) {
  const p = String(dbPathRaw ?? "").trim();
  return p ? resolveSafePath(p) : fallback;
}
function bomWorkflowColumnExists(db, columnName) {
  var _a, _b;
  const safeName = columnName.replace(/'/g, "''");
  const result = db.exec(
    `SELECT COUNT(*) FROM pragma_table_info('bom_export_items') WHERE name='${safeName}'`
  );
  return Number(((_b = (_a = result[0]) == null ? void 0 : _a.values[0]) == null ? void 0 : _b[0]) ?? 0) > 0;
}
function ensureBomWorkflowSchema(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS bom_exports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assembly_path TEXT NOT NULL,
      export_type TEXT NOT NULL,
      excel_path TEXT NOT NULL,
      assembly_display_name TEXT,
      exported_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE(assembly_path, export_type)
    );
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_be_excel_path ON bom_exports(excel_path);`);
  db.run(`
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
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_bei_export_id ON bom_export_items(export_id);`);
  db.run(`
    CREATE TABLE IF NOT EXISTS bom_export_item_status_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      export_id INTEGER NOT NULL,
      part_name TEXT NOT NULL,
      category_group TEXT NOT NULL,
      production_status TEXT NOT NULL,
      changed_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `);
  db.run(
    `CREATE INDEX IF NOT EXISTS idx_beisl_export_part ON bom_export_item_status_log(export_id, part_name, category_group);`
  );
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
      paint_color TEXT,
      FOREIGN KEY(export_id) REFERENCES bom_exports(id) ON DELETE CASCADE
    );
  `);
  db.run(
    `CREATE INDEX IF NOT EXISTS idx_beic_export_parent ON bom_export_item_children(export_id, parent_part_name);`
  );
  if (!bomWorkflowColumnExists(db, "production_status")) {
    db.run(`ALTER TABLE bom_export_items ADD COLUMN production_status TEXT NOT NULL DEFAULT '未提交'`);
  }
  if (bomWorkflowColumnExists(db, "is_produced")) {
    const legacy = db.exec(
      `SELECT id, category_group, is_produced, production_status FROM bom_export_items`
    );
    if (legacy.length && legacy[0].values.length) {
      for (const row of legacy[0].values) {
        const v = row;
        const id = Number(v[0] ?? 0);
        const categoryGroup = String(v[1] ?? "");
        const isProduced = Number(v[2] ?? 0) !== 0;
        const current = String(v[3] ?? "").trim();
        if (!id || current && current !== defaultProductionStatus()) {
          continue;
        }
        const next = migrateLegacyIsProduced(categoryGroup, isProduced);
        db.run(`UPDATE bom_export_items SET production_status = ? WHERE id = ?`, [next, id]);
      }
    }
  }
}
async function openBomWorkflowDb(dbPath) {
  const SQL = await loadSqlJs();
  let db;
  if (existsSync(dbPath)) {
    const buffer = await fs.readFile(dbPath);
    db = new SQL.Database(buffer);
  } else {
    const dir = path.dirname(dbPath);
    await fs.mkdir(dir, { recursive: true });
    db = new SQL.Database();
  }
  ensureBomWorkflowSchema(db);
  return db;
}
function bomItemKey(partName, categoryGroup) {
  return `${partName.trim().toLowerCase()}\0${categoryGroup.trim().toLowerCase()}`;
}
function appendProductionStatusLog(db, exportId, partName, categoryGroup, productionStatus) {
  var _a, _b, _c, _d;
  const status = coerceProductionStatus(categoryGroup, productionStatus);
  db.run(
    `INSERT INTO bom_export_item_status_log
      (export_id, part_name, category_group, production_status, changed_at)
     VALUES (?, ?, ?, ?, datetime('now','localtime'))`,
    [exportId, partName, categoryGroup, status]
  );
  const result = db.exec(`SELECT last_insert_rowid()`);
  const logId = Number(((_b = (_a = result[0]) == null ? void 0 : _a.values[0]) == null ? void 0 : _b[0]) ?? 0);
  const timeResult = db.exec(
    `SELECT changed_at FROM bom_export_item_status_log WHERE id = ${Math.floor(logId)} LIMIT 1`
  );
  const changedAt = String(((_d = (_c = timeResult[0]) == null ? void 0 : _c.values[0]) == null ? void 0 : _d[0]) ?? "");
  return logId > 0 ? { id: logId, productionStatus: status, changedAt } : null;
}
function loadStatusHistoryMap(db, exportId) {
  const map = /* @__PURE__ */ new Map();
  const result = db.exec(
    `SELECT id, part_name, category_group, production_status, changed_at
     FROM bom_export_item_status_log
     WHERE export_id = ${Math.floor(exportId)}
     ORDER BY id DESC`
  );
  if (!result.length) {
    return map;
  }
  for (const row of result[0].values) {
    const v = row;
    const partName = String(v[1] ?? "");
    const categoryGroup = String(v[2] ?? "");
    const key = bomItemKey(partName, categoryGroup);
    const entry = {
      id: Number(v[0] ?? 0),
      productionStatus: String(v[3] ?? ""),
      changedAt: String(v[4] ?? "")
    };
    const list = map.get(key) ?? [];
    list.push(entry);
    map.set(key, list);
  }
  return map;
}
function readBomItemById(db, itemId) {
  const hasLegacy = bomWorkflowColumnExists(db, "is_produced");
  const selectCols = hasLegacy ? "export_id, part_name, category_group, production_status, is_produced" : "export_id, part_name, category_group, production_status";
  const result = db.exec(
    `SELECT ${selectCols} FROM bom_export_items WHERE id = ${Math.floor(itemId)} LIMIT 1`
  );
  if (!result.length || !result[0].values.length) {
    return null;
  }
  const v = result[0].values[0];
  const categoryGroup = String(v[2] ?? "");
  const rowRecord = { production_status: v[3] };
  if (hasLegacy) {
    rowRecord.is_produced = v[4];
  }
  return {
    exportId: Number(v[0] ?? 0),
    partName: String(v[1] ?? ""),
    categoryGroup,
    productionStatus: readBomItemProductionStatus(rowRecord, categoryGroup)
  };
}
function readBomItemProductionStatus(row, categoryGroup) {
  const fromColumn = String(row.production_status ?? "").trim();
  if (fromColumn) {
    return coerceProductionStatus(categoryGroup, fromColumn);
  }
  if ("is_produced" in row) {
    return migrateLegacyIsProduced(categoryGroup, Number(row.is_produced ?? 0) !== 0);
  }
  return defaultProductionStatus();
}
function readBomExportByExcelPath(db, excelPath) {
  var _a;
  const result = db.exec(
    `SELECT id, assembly_path, export_type, excel_path, assembly_display_name, exported_at
     FROM bom_exports
     WHERE lower(excel_path) = lower('${excelPath.replace(/'/g, "''")}')
     LIMIT 1`
  );
  if (!result.length || !((_a = result[0]) == null ? void 0 : _a.values.length)) {
    return null;
  }
  const v = result[0].values[0];
  return {
    id: Number(v[0] ?? 0),
    assemblyPath: String(v[1] ?? ""),
    exportType: String(v[2] ?? ""),
    excelPath: String(v[3] ?? ""),
    assemblyDisplayName: String(v[4] ?? ""),
    exportedAt: String(v[5] ?? "")
  };
}
function readBomExportByAssemblyPath(db, assemblyPath, exportType) {
  var _a;
  const asm = assemblyPath.replace(/'/g, "''");
  const type = exportType.replace(/'/g, "''");
  const result = db.exec(
    `SELECT id, assembly_path, export_type, excel_path, assembly_display_name, exported_at
     FROM bom_exports
     WHERE lower(assembly_path) = lower('${asm}')
       AND export_type = '${type}'
     LIMIT 1`
  );
  if (!result.length || !((_a = result[0]) == null ? void 0 : _a.values.length)) {
    return null;
  }
  const v = result[0].values[0];
  return {
    id: Number(v[0] ?? 0),
    assemblyPath: String(v[1] ?? ""),
    exportType: String(v[2] ?? ""),
    excelPath: String(v[3] ?? ""),
    assemblyDisplayName: String(v[4] ?? ""),
    exportedAt: String(v[5] ?? "")
  };
}
function readBomItemChildrenByExportId(db, exportId) {
  const map = /* @__PURE__ */ new Map();
  const result = db.exec(
    `SELECT parent_part_name, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color
     FROM bom_export_item_children
     WHERE export_id = ${Math.floor(exportId)}
     ORDER BY parent_part_name, row_index`
  );
  if (!result.length) {
    return map;
  }
  const cols = result[0].columns;
  for (const row of result[0].values) {
    const v = row;
    const get = (name) => {
      const idx = cols.indexOf(name);
      return idx >= 0 ? v[idx] : "";
    };
    const parentPartName = String(get("parent_part_name") ?? "");
    const child = {
      partName: String(get("part_name") ?? ""),
      quantity: Number(get("quantity") ?? 1) || 1,
      dimension: String(get("dimension") ?? ""),
      categoryGroup: String(get("category_group") ?? ""),
      paintStatus: String(get("paint_status") ?? ""),
      paintColor: String(get("paint_color") ?? "")
    };
    const bucket = map.get(parentPartName) ?? [];
    bucket.push(child);
    map.set(parentPartName, bucket);
  }
  return map;
}
function readBomItemsByExportId(db, exportId) {
  const hasLegacy = bomWorkflowColumnExists(db, "is_produced");
  const selectCols = hasLegacy ? "id, export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status, is_produced" : "id, export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status";
  const result = db.exec(
    `SELECT ${selectCols}
     FROM bom_export_items
     WHERE export_id = ${Math.floor(exportId)}`
  );
  if (!result.length) {
    return [];
  }
  const cols = result[0].columns;
  const historyMap = loadStatusHistoryMap(db, exportId);
  const childrenMap = readBomItemChildrenByExportId(db, exportId);
  const items = result[0].values.map((row) => {
    const v = row;
    const get = (name) => {
      const idx = cols.indexOf(name);
      return idx >= 0 ? v[idx] : "";
    };
    const categoryGroup = String(get("category_group") ?? "");
    const partName = String(get("part_name") ?? "");
    const rowRecord = {
      production_status: get("production_status")
    };
    if (hasLegacy) {
      rowRecord.is_produced = get("is_produced");
    }
    const children = childrenMap.get(partName) ?? [];
    return {
      id: Number(get("id") ?? 0),
      exportId: Number(get("export_id") ?? 0),
      rowIndex: Number(get("row_index") ?? 0),
      partName,
      quantity: Number(get("quantity") ?? 1) || 1,
      dimension: String(get("dimension") ?? ""),
      categoryGroup,
      paintStatus: String(get("paint_status") ?? ""),
      paintColor: String(get("paint_color") ?? ""),
      productionStatus: readBomItemProductionStatus(rowRecord, categoryGroup),
      statusHistory: historyMap.get(bomItemKey(partName, categoryGroup)) ?? [],
      children: children.length > 0 ? children : void 0,
      childCount: children.length > 0 ? children.length : void 0
    };
  });
  return sortBomWorkflowItems(items);
}
function loadProductionStatuses(db, exportId) {
  const map = /* @__PURE__ */ new Map();
  const hasLegacy = bomWorkflowColumnExists(db, "is_produced");
  const selectCols = hasLegacy ? "part_name, category_group, production_status, is_produced" : "part_name, category_group, production_status";
  const result = db.exec(
    `SELECT ${selectCols} FROM bom_export_items WHERE export_id = ${Math.floor(exportId)}`
  );
  if (!result.length) {
    return map;
  }
  const cols = result[0].columns;
  for (const row of result[0].values) {
    const v = row;
    const get = (name) => {
      const idx = cols.indexOf(name);
      return idx >= 0 ? v[idx] : "";
    };
    const partName = String(get("part_name") ?? "");
    const categoryGroup = String(get("category_group") ?? "");
    const rowRecord = {
      production_status: get("production_status")
    };
    if (hasLegacy) {
      rowRecord.is_produced = get("is_produced");
    }
    map.set(bomItemKey(partName, categoryGroup), readBomItemProductionStatus(rowRecord, categoryGroup));
  }
  return map;
}
async function readExcelMatrixFromFile(filePath) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const ws = wb.worksheets[0];
  if (!ws) {
    return [];
  }
  const matrix = [];
  ws.eachRow({ includeEmpty: true }, (row) => {
    const cells = [];
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      while (cells.length < colNumber - 1) {
        cells.push("");
      }
      cells[colNumber - 1] = excelCellToDisplayText(cell.value);
    });
    matrix.push(cells);
  });
  while (matrix.length > 0 && matrix[matrix.length - 1].every((cell) => !cell.trim())) {
    matrix.pop();
  }
  return matrix;
}
function upsertBomExportHeader(db, assemblyPath, exportType, excelPath, assemblyDisplayName) {
  var _a, _b;
  db.run(
    `INSERT INTO bom_exports (assembly_path, export_type, excel_path, assembly_display_name, exported_at)
     VALUES (?, ?, ?, ?, datetime('now','localtime'))
     ON CONFLICT(assembly_path, export_type) DO UPDATE SET
       excel_path = excluded.excel_path,
       assembly_display_name = excluded.assembly_display_name,
       exported_at = excluded.exported_at`,
    [assemblyPath, exportType, excelPath, assemblyDisplayName]
  );
  const result = db.exec(
    `SELECT id FROM bom_exports
     WHERE lower(assembly_path) = lower('${assemblyPath.replace(/'/g, "''")}')
       AND lower(export_type) = lower('${exportType.replace(/'/g, "''")}')
     LIMIT 1`
  );
  const id = (_b = (_a = result[0]) == null ? void 0 : _a.values[0]) == null ? void 0 : _b[0];
  return Number(id ?? 0);
}
ipcMain.handle(
  "bom-workflow:query-by-excel",
  async (_e, payload) => {
    const excelPath = resolveSafePath(String((payload == null ? void 0 : payload.excelPath) ?? "").trim());
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    if (!excelPath) {
      return { success: false, message: "excelPath 不能为空" };
    }
    if (!existsSync(dbPath)) {
      return {
        success: true,
        message: "数据库尚不存在，预览时将尝试从 Excel 导入",
        dbPath,
        export: null,
        items: []
      };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const exp = readBomExportByExcelPath(db, excelPath);
        if (!exp) {
          return {
            success: true,
            message: "数据库中尚无该 Excel 对应记录",
            dbPath,
            export: null,
            items: []
          };
        }
        const items = readBomItemsByExportId(db, exp.id);
        return {
          success: true,
          message: items.length > 0 ? `共 ${items.length} 条零件` : "尚无零件明细",
          dbPath,
          export: exp,
          items
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
        export: null,
        items: []
      };
    }
  }
);
ipcMain.handle(
  "bom-workflow:query-by-assembly",
  async (_e, payload) => {
    const assemblyPath = resolveSafePath(String((payload == null ? void 0 : payload.assemblyPath) ?? "").trim());
    const exportType = String((payload == null ? void 0 : payload.exportType) ?? "喷漆").trim() || "喷漆";
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    if (!assemblyPath) {
      return { success: false, message: "assemblyPath 不能为空" };
    }
    if (!existsSync(dbPath)) {
      return {
        success: true,
        message: "数据库尚不存在",
        dbPath,
        export: null,
        items: []
      };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const exp = readBomExportByAssemblyPath(db, assemblyPath, exportType);
        if (!exp) {
          return {
            success: true,
            message: "数据库中尚无该装配体的喷漆 BOM 记录",
            dbPath,
            export: null,
            items: []
          };
        }
        const items = readBomItemsByExportId(db, exp.id);
        return {
          success: true,
          message: items.length > 0 ? `共 ${items.length} 条零件` : "尚无零件明细",
          dbPath,
          export: exp,
          items
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
        export: null,
        items: []
      };
    }
  }
);
const PAINT_BOM_EXPORT_TYPES = ["喷漆单位零件BOM", "喷漆", "装配体层级表"];
function queryBomWorkflowDetailInDb(db, assemblyPath, excelPaths, exportTypes) {
  for (const exportType of exportTypes) {
    const exp = readBomExportByAssemblyPath(db, assemblyPath, exportType);
    if (!exp) {
      continue;
    }
    const items = readBomItemsByExportId(db, exp.id);
    if (items.length > 0) {
      return { export: exp, items };
    }
  }
  const seenExcel = /* @__PURE__ */ new Set();
  for (const excelPath of excelPaths) {
    const key = excelPath.trim().toLowerCase();
    if (!key || seenExcel.has(key)) {
      continue;
    }
    seenExcel.add(key);
    const exp = readBomExportByExcelPath(db, excelPath);
    if (!exp) {
      continue;
    }
    const items = readBomItemsByExportId(db, exp.id);
    if (items.length > 0) {
      return { export: exp, items };
    }
  }
  return null;
}
ipcMain.handle(
  "bom-workflow:query-detail",
  async (_e, payload) => {
    const assemblyPath = resolveSafePath(String((payload == null ? void 0 : payload.assemblyPath) ?? "").trim());
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    const excelPaths = (Array.isArray(payload == null ? void 0 : payload.excelPaths) ? payload.excelPaths : []).map((p) => resolveSafePath(String(p ?? "").trim())).filter(Boolean);
    const exportTypes = (Array.isArray(payload == null ? void 0 : payload.exportTypes) && payload.exportTypes.length > 0 ? payload.exportTypes : [...PAINT_BOM_EXPORT_TYPES]).map((t) => String(t ?? "").trim()).filter(Boolean);
    if (!assemblyPath && excelPaths.length === 0) {
      return { success: false, message: "assemblyPath 或 excelPaths 不能为空" };
    }
    if (!existsSync(dbPath)) {
      return {
        success: true,
        message: "数据库尚不存在",
        dbPath,
        export: null,
        items: []
      };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const hit = queryBomWorkflowDetailInDb(db, assemblyPath, excelPaths, exportTypes);
        if (!hit) {
          return {
            success: true,
            message: "数据库中尚无该装配体的 BOM 明细",
            dbPath,
            export: null,
            items: []
          };
        }
        return {
          success: true,
          message: `共 ${hit.items.length} 条 BOM 明细`,
          dbPath,
          export: hit.export,
          items: hit.items
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
        export: null,
        items: []
      };
    }
  }
);
ipcMain.handle(
  "bom-workflow:sync-from-excel",
  async (_e, payload) => {
    const excelPath = resolveSafePath(String((payload == null ? void 0 : payload.excelPath) ?? "").trim());
    const assemblyPath = resolveSafePath(String((payload == null ? void 0 : payload.assemblyPath) ?? "").trim());
    const exportType = String((payload == null ? void 0 : payload.exportType) ?? "").trim();
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    if (!excelPath || !existsSync(excelPath)) {
      return { success: false, message: "Excel 文件不存在" };
    }
    if (!assemblyPath || !exportType) {
      return { success: false, message: "assemblyPath 与 exportType 不能为空" };
    }
    try {
      const matrix = await readExcelMatrixFromFile(excelPath);
      const parsed = parseBomExcelMatrix(matrix, exportType);
      if (parsed.rows.length === 0) {
        return { success: false, message: "未能从 Excel 解析出 BOM 零件行" };
      }
      const db = await openBomWorkflowDb(dbPath);
      try {
        const existing = readBomExportByExcelPath(db, excelPath);
        const preserved = existing ? loadProductionStatuses(db, existing.id) : /* @__PURE__ */ new Map();
        const exportId = upsertBomExportHeader(
          db,
          assemblyPath,
          exportType,
          excelPath,
          String((payload == null ? void 0 : payload.assemblyDisplayName) ?? parsed.assemblyDisplayName ?? "").trim()
        );
        db.run(`DELETE FROM bom_export_items WHERE export_id = ?`, [exportId]);
        const items = sortBomWorkflowItems(
          parsedRowsToWorkflowItems(exportId, parsed.rows, preserved)
        );
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          db.run(
            `INSERT INTO bom_export_items
              (export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              exportId,
              i,
              item.partName,
              item.quantity,
              item.dimension,
              item.categoryGroup,
              item.paintStatus,
              item.paintColor,
              coerceProductionStatus(item.categoryGroup, item.productionStatus)
            ]
          );
        }
        await persistSqliteDatabase(db, dbPath);
        const exp = readBomExportByExcelPath(db, excelPath);
        const savedItems = readBomItemsByExportId(db, exportId);
        return {
          success: true,
          message: `已从 Excel 导入 ${savedItems.length} 条零件`,
          dbPath,
          export: exp,
          items: savedItems
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
ipcMain.handle(
  "bom-workflow:update-production-status",
  async (_e, payload) => {
    const itemId = Math.floor(Number(payload == null ? void 0 : payload.itemId) || 0);
    const categoryGroup = String((payload == null ? void 0 : payload.categoryGroup) ?? "").trim();
    const productionStatus = coerceProductionStatus(
      categoryGroup,
      String((payload == null ? void 0 : payload.productionStatus) ?? "")
    );
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    if (itemId <= 0) {
      return { success: false, message: "itemId 无效" };
    }
    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在" };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const current = readBomItemById(db, itemId);
        if (!current) {
          return { success: false, message: `未找到 id=${itemId} 的零件记录` };
        }
        if (current.productionStatus === productionStatus) {
          return {
            success: true,
            message: `生产状态已是「${productionStatus}」`,
            logEntry: null
          };
        }
        db.run(`UPDATE bom_export_items SET production_status = ? WHERE id = ?`, [
          productionStatus,
          itemId
        ]);
        let logEntry = null;
        if (shouldAppendProductionStatusLog(current.productionStatus, productionStatus)) {
          logEntry = appendProductionStatusLog(
            db,
            current.exportId,
            current.partName,
            current.categoryGroup,
            productionStatus
          );
        }
        await persistSqliteDatabase(db, dbPath);
        return {
          success: true,
          message: `生产状态已更新为「${productionStatus}」`,
          changed: 1,
          logEntry
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
ipcMain.handle(
  "bom-workflow:mark-category-status",
  async (_e, payload) => {
    const exportId = Math.floor(Number(payload == null ? void 0 : payload.exportId) || 0);
    const categoryGroup = String((payload == null ? void 0 : payload.categoryGroup) ?? "").trim();
    const productionStatus = coerceProductionStatus(
      categoryGroup,
      String((payload == null ? void 0 : payload.productionStatus) ?? finalProductionStatus(categoryGroup))
    );
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    if (exportId <= 0) {
      return { success: false, message: "exportId 无效" };
    }
    if (!categoryGroup) {
      return { success: false, message: "categoryGroup 不能为空" };
    }
    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在" };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const beforeItems = readBomItemsByExportId(db, exportId).filter(
          (x) => x.categoryGroup === categoryGroup
        );
        db.run(
          `UPDATE bom_export_items SET production_status = ? WHERE export_id = ? AND category_group = ?`,
          [productionStatus, exportId, categoryGroup]
        );
        let changed = 0;
        for (const item of beforeItems) {
          if (item.productionStatus === productionStatus) {
            continue;
          }
          if (shouldAppendProductionStatusLog(item.productionStatus, productionStatus)) {
            appendProductionStatusLog(
              db,
              exportId,
              item.partName,
              item.categoryGroup,
              productionStatus
            );
          }
          changed++;
        }
        await persistSqliteDatabase(db, dbPath);
        return {
          success: true,
          message: `已将 ${changed} 条「${categoryGroup}」更新为「${productionStatus}」`,
          changed
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
function swPluginBridgePostUrl() {
  const raw = String(process.env.SW_PLUGIN_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8789").replace(/\/$/, "");
  return `${base}/`;
}
function swPluginHttpBase() {
  return swPluginBridgePostUrl().replace(/\/$/, "");
}
function localDateKeyFromDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function yesterdayDateKey(now = /* @__PURE__ */ new Date()) {
  const d = new Date(now);
  d.setDate(d.getDate() - 1);
  return localDateKeyFromDate(d);
}
function todayDateKey(now = /* @__PURE__ */ new Date()) {
  return localDateKeyFromDate(now);
}
function buildReviewPeriodLabel(reviewDate, includeToday) {
  const today = todayDateKey();
  if (includeToday && reviewDate !== today) {
    return `${reviewDate} ～ ${today}`;
  }
  return reviewDate;
}
function buildSqlDateRangeWhere(column, reviewDate, includeToday, useLocaltime = false) {
  const safeStart = reviewDate.replace(/'/g, "''");
  const today = todayDateKey();
  const endDate = includeToday ? today : reviewDate;
  const safeEnd = endDate.replace(/'/g, "''");
  const col = useLocaltime ? `date(${column}, 'localtime')` : `date(${column})`;
  if (reviewDate === endDate) {
    return `${col} = date('${safeStart}')`;
  }
  return `${col} >= date('${safeStart}') AND ${col} <= date('${safeEnd}')`;
}
function dayRangeMs(dateKey) {
  const parts = dateKey.split("-").map((x) => Number(x));
  const y = parts[0] ?? 1970;
  const m = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  const start = new Date(y, m - 1, day, 0, 0, 0, 0);
  const end = new Date(y, m - 1, day + 1, 0, 0, 0, 0);
  return { startMs: start.getTime(), endMs: end.getTime() };
}
function dateKeyOffset(dateKey, deltaDays) {
  const { startMs } = dayRangeMs(dateKey);
  const d = new Date(startMs);
  d.setDate(d.getDate() + deltaDays);
  return localDateKeyFromDate(d);
}
async function openTodoTasksDb(dbPath) {
  const SQL = await loadSqlJs();
  await ensureParentDir(dbPath);
  let db;
  if (existsSync(dbPath)) {
    const buffer = await fs.readFile(dbPath);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }
  db.run(`
    CREATE TABLE IF NOT EXISTS todo_tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      image_data_url TEXT,
      completed INTEGER NOT NULL DEFAULT 0,
      created_at_ms INTEGER NOT NULL,
      completed_at_ms INTEGER,
      updated_at_ms INTEGER NOT NULL
    )`);
  db.run(
    "CREATE INDEX IF NOT EXISTS idx_todo_created_at_ms ON todo_tasks(created_at_ms)"
  );
  return db;
}
function mapTodoTaskDbRow(values) {
  return {
    id: String(values[0] ?? ""),
    title: String(values[1] ?? ""),
    note: String(values[2] ?? ""),
    imageDataUrl: values[3] == null || values[3] === "" ? void 0 : String(values[3]),
    completed: Number(values[4] ?? 0) !== 0,
    createdAt: Number(values[5] ?? 0),
    completedAt: values[6] == null || values[6] === "" ? void 0 : Number(values[6])
  };
}
function listTodoTasksFromDb(db) {
  const result = db.exec(`
    SELECT id, title, note, image_data_url, completed, created_at_ms, completed_at_ms
    FROM todo_tasks
    ORDER BY completed ASC, created_at_ms DESC`);
  if (!result.length || !result[0].values.length) {
    return [];
  }
  return result[0].values.map((row) => mapTodoTaskDbRow(row));
}
function replaceTodoTasksInDb(db, tasks) {
  db.run("DELETE FROM todo_tasks");
  const now = Date.now();
  for (const task of tasks) {
    const id = String(task.id ?? "").replace(/'/g, "''");
    if (!id) continue;
    const title = String(task.title ?? "").replace(/'/g, "''");
    const note = String(task.note ?? "").replace(/'/g, "''");
    const image = task.imageDataUrl && task.imageDataUrl.length > 0 ? `'${String(task.imageDataUrl).replace(/'/g, "''")}'` : "NULL";
    const completed = task.completed ? 1 : 0;
    const createdAt = Math.floor(Number(task.createdAt) || now);
    const completedAt = task.completedAt != null && Number.isFinite(task.completedAt) ? String(Math.floor(Number(task.completedAt))) : "NULL";
    const updatedAt = now;
    db.run(`
      INSERT INTO todo_tasks (
        id, title, note, image_data_url, completed, created_at_ms, completed_at_ms, updated_at_ms
      ) VALUES (
        '${id}', '${title}', '${note}', ${image}, ${completed}, ${createdAt}, ${completedAt}, ${updatedAt}
      )`);
  }
}
async function openTopologyLabelsDb(dbPath) {
  if (!existsSync(dbPath)) {
    return null;
  }
  const SQL = await loadSqlJs();
  const buffer = await fs.readFile(dbPath);
  return new SQL.Database(buffer);
}
ipcMain.handle("todo-tasks:list", async (_e, payload) => {
  const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? TODO_TASKS_DEFAULT_DB));
  try {
    const db = await openTodoTasksDb(dbPath);
    try {
      const tasks = listTodoTasksFromDb(db);
      return { success: true, message: `共 ${tasks.length} 项`, dbPath, tasks };
    } finally {
      db.close();
    }
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      dbPath,
      tasks: []
    };
  }
});
ipcMain.handle(
  "todo-tasks:save-all",
  async (_e, payload) => {
    const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? TODO_TASKS_DEFAULT_DB));
    const rawTasks = Array.isArray(payload == null ? void 0 : payload.tasks) ? payload.tasks : [];
    const tasks = rawTasks.map((item) => {
      if (!item || typeof item !== "object") return null;
      const t = item;
      const id = typeof t.id === "string" ? t.id.trim() : "";
      const title = typeof t.title === "string" ? t.title.trim() : "";
      if (!id || !title) return null;
      return {
        id,
        title,
        note: typeof t.note === "string" ? t.note : "",
        imageDataUrl: typeof t.imageDataUrl === "string" && t.imageDataUrl.length > 0 ? t.imageDataUrl : void 0,
        completed: Boolean(t.completed),
        createdAt: typeof t.createdAt === "number" && Number.isFinite(t.createdAt) ? t.createdAt : Date.now(),
        completedAt: typeof t.completedAt === "number" && Number.isFinite(t.completedAt) ? t.completedAt : void 0
      };
    }).filter((t) => t != null);
    try {
      const db = await openTodoTasksDb(dbPath);
      try {
        replaceTodoTasksInDb(db, tasks);
        await persistSqliteDatabase(db, dbPath);
        return { success: true, message: `已保存 ${tasks.length} 项`, dbPath };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath
      };
    }
  }
);
ipcMain.handle(
  "yesterday-review:collect",
  async (_e, payload) => {
    const includeToday = (payload == null ? void 0 : payload.includeToday) !== false;
    const reviewDate = String((payload == null ? void 0 : payload.dateKey) ?? yesterdayDateKey()).trim();
    const throughDate = includeToday ? todayDateKey() : reviewDate;
    const reviewPeriodLabel = buildReviewPeriodLabel(reviewDate, includeToday);
    const todoEndMs = dayRangeMs(throughDate).endMs;
    const todoWindowStartDate = dateKeyOffset(
      throughDate,
      -4
    );
    const todoWindowStartMs = dayRangeMs(todoWindowStartDate).startMs;
    const todoDbPath = resolveSafePath(String((payload == null ? void 0 : payload.todoDbPath) ?? TODO_TASKS_DEFAULT_DB));
    const partDrawingDbPath = resolveSafePath(
      String((payload == null ? void 0 : payload.partDrawingDbPath) ?? PART_DRAWING_DIMENSION_DEFAULT_DB)
    );
    const topologyDbPath = resolveSafePath(
      String((payload == null ? void 0 : payload.topologyDbPath) ?? TOPOLOGY_LABELS_DEFAULT_DB)
    );
    const bomWorkflowDbPath = resolveSafePath(
      String((payload == null ? void 0 : payload.bomWorkflowDbPath) ?? BOM_WORKFLOW_DEFAULT_DB)
    );
    const newPartDrawingRows = [];
    const newTopologyParts = [];
    const newTodoTasks = [];
    const newWorkflowStatusChanges = [];
    try {
      if (existsSync(partDrawingDbPath)) {
        const db = await openPartDrawingDimensionDb(partDrawingDbPath);
        try {
          const hasAssemblyPath = partDrawingDbColumnExists(db, "assembly_path");
          const hasPartPathCol = partDrawingDbColumnExists(db, "part_path");
          const selectCols = buildPartDrawingRecentSelectCols(
            hasAssemblyPath,
            partDrawingDbColumnExists(db, "thickness_mm"),
            partDrawingDbColumnExists(db, "material_display"),
            partDrawingDbColumnExists(db, "is_cut"),
            hasPartPathCol
          );
          const sql = `SELECT ${selectCols}
            FROM part_drawing_dimensions
            WHERE ${buildSqlDateRangeWhere("created_at", reviewDate, includeToday)}
            ORDER BY created_at DESC, id DESC
            LIMIT 500`;
          const result = db.exec(sql);
          if (result.length > 0 && result[0].values.length > 0) {
            for (const values of result[0].values) {
              const byName = {};
              const names = selectCols.split(",").map((s) => s.trim());
              names.forEach((name, idx) => {
                byName[name] = values[idx];
              });
              const filePath = String(byName.file_path ?? "");
              const partPath = byName.part_path == null ? "" : String(byName.part_path);
              const assemblyPath = byName.assembly_path == null ? "" : String(byName.assembly_path);
              const scopePath = partPath || filePath;
              if (!isOrderScopedPartPaths(scopePath, assemblyPath)) {
                continue;
              }
              const orderFolder = resolveOrderFolderForPartPaths(scopePath, assemblyPath);
              if (!orderFolder) {
                continue;
              }
              newPartDrawingRows.push({
                partName: String(byName.part_name ?? ""),
                filePath,
                orderFolder,
                category: String(byName.category ?? ""),
                specDimension: String(byName.spec_dimension ?? ""),
                source: String(byName.source ?? ""),
                createdAt: String(byName.created_at ?? "")
              });
            }
          }
        } finally {
          db.close();
        }
      }
      const topologyDb = await openTopologyLabelsDb(topologyDbPath);
      if (topologyDb) {
        try {
          const sql = `SELECT part_name, file_path, datetime(created_at, 'localtime') AS created_at
            FROM parts
            WHERE ${buildSqlDateRangeWhere("created_at", reviewDate, includeToday, true)}
            ORDER BY datetime(created_at, 'localtime') DESC, id DESC
            LIMIT 500`;
          const result = topologyDb.exec(sql);
          if (result.length > 0 && result[0].values.length > 0) {
            for (const values of result[0].values) {
              const row = values;
              const filePath = String(row[1] ?? "");
              if (!isOrderScopedAbsolutePath(filePath)) {
                continue;
              }
              const orderFolder = resolveOrderFolderFromAbsolutePath(filePath);
              if (!orderFolder) {
                continue;
              }
              newTopologyParts.push({
                partName: String(row[0] ?? ""),
                filePath,
                orderFolder,
                createdAt: String(row[2] ?? "")
              });
            }
          }
        } finally {
          topologyDb.close();
        }
      }
      const todoDb = await openTodoTasksDb(todoDbPath);
      try {
        const allTasks = listTodoTasksFromDb(todoDb);
        for (const task of allTasks) {
          if (!task.completed && task.createdAt >= todoWindowStartMs && task.createdAt < todoEndMs) {
            newTodoTasks.push(task);
          }
        }
      } finally {
        todoDb.close();
      }
      if (existsSync(bomWorkflowDbPath)) {
        const db = await openBomWorkflowDb(bomWorkflowDbPath);
        try {
          const sql = `SELECT e.excel_path, l.part_name, l.category_group, l.production_status, l.changed_at
            FROM bom_export_item_status_log l
            INNER JOIN bom_exports e ON e.id = l.export_id
            WHERE ${buildSqlDateRangeWhere("l.changed_at", reviewDate, includeToday)}
            ORDER BY l.changed_at DESC, l.id DESC
            LIMIT 500`;
          const result = db.exec(sql);
          if (result.length > 0 && result[0].values.length > 0) {
            for (const values of result[0].values) {
              const row = values;
              const excelPath = String(row[0] ?? "").trim();
              const orderFolder = excelPath ? path.dirname(excelPath) : "";
              if (!orderFolder || !isOrderScopedAbsolutePath(orderFolder)) {
                continue;
              }
              newWorkflowStatusChanges.push({
                orderFolder,
                partName: String(row[1] ?? ""),
                categoryGroup: String(row[2] ?? ""),
                productionStatus: String(row[3] ?? ""),
                changedAt: String(row[4] ?? "")
              });
            }
          }
        } finally {
          db.close();
        }
      }
      return {
        success: true,
        message: "ok",
        reviewDate,
        throughDate,
        reviewPeriodLabel,
        includeToday,
        newPartDrawingRows,
        newTopologyParts,
        newTodoTasks,
        newWorkflowStatusChanges
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        reviewDate,
        throughDate,
        reviewPeriodLabel,
        includeToday,
        newPartDrawingRows,
        newTopologyParts,
        newTodoTasks,
        newWorkflowStatusChanges
      };
    }
  }
);
ipcMain.handle("window:focusRenderer", (event) => {
  refocusRendererFromIpc(event);
});
ipcMain.handle("window:adjustWidth", (_event, deltaWidth) => {
  const targetWin = mainWindow;
  if (!targetWin || targetWin.isDestroyed()) return;
  if (targetWin.isMaximized()) return;
  const dw = Number(deltaWidth);
  if (!Number.isFinite(dw) || dw === 0) return;
  const bounds = targetWin.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const maxW = display.workAreaSize.width;
  let newWidth = bounds.width + Math.round(dw);
  if (newWidth > maxW) newWidth = maxW;
  if (newWidth < 200) newWidth = 200;
  targetWin.setBounds({
    x: bounds.x,
    y: bounds.y,
    width: newWidth,
    height: bounds.height
  });
});
ipcMain.handle("window:openDetached", (_e, payload) => {
  if (typeof payload === "string") {
    openDetachedWindow(payload);
    return;
  }
  const o = payload && typeof payload === "object" ? payload : {};
  const tab = String(o.tab ?? "");
  const extraQuery = {};
  if (o.autoReview === true || o.autoReview === "1") {
    extraQuery.autoReview = "1";
  }
  const mode = parseDetachedWindowMode(o.mode);
  openDetachedWindow(tab, extraQuery, void 0, mode ? { mode } : void 0);
});
ipcMain.handle("window:openDetachedPopup", (_e, payload) => {
  const o = payload && typeof payload === "object" ? payload : {};
  const tab = String(o.tab ?? "");
  if (!isRootTab(tab)) {
    return;
  }
  const extraQuery = {};
  if (o.autoReview === true || o.autoReview === "1") {
    extraQuery.autoReview = "1";
  }
  openDetachedPopup(tab, extraQuery);
});
ipcMain.handle("window:setDetachedOrbMode", (event, payload) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) {
    return null;
  }
  const meta = detachedWindowMeta.get(win.id);
  if ((meta == null ? void 0 : meta.mode) === "float") {
    openDetachedPopup(meta.initialTab, meta.extraQuery);
  }
  return win.getBounds();
});
ipcMain.handle("window:getDetachedBounds", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) {
    return null;
  }
  const bounds = win.getBounds();
  return normalizeDetachedBounds(bounds) ?? bounds;
});
ipcMain.handle("window:moveDetachedBy", (event, deltaX, deltaY) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) {
    return;
  }
  const dx = Number(deltaX);
  const dy = Number(deltaY);
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || dx === 0 && dy === 0) {
    return;
  }
  const bounds = win.getBounds();
  const next = {
    x: Math.round(bounds.x + dx),
    y: Math.round(bounds.y + dy),
    width: bounds.width,
    height: bounds.height
  };
  win.setBounds(next);
  const meta = detachedWindowMeta.get(win.id);
  if ((meta == null ? void 0 : meta.mode) === "float") {
    rememberDetachedOrbPosition(win, next);
    persistDetachedWindowsSession();
  }
});
ipcMain.handle("window:getDetachedStatus", (_event, tabRaw) => {
  const tab = String(tabRaw ?? "").trim();
  if (!isRootTab(tab)) {
    return { open: false };
  }
  return getDetachedWindowStatusForTab(tab);
});
ipcMain.handle("window:closeDetached", (_event, tabRaw) => {
  const tab = String(tabRaw ?? "").trim();
  if (!isRootTab(tab)) {
    return;
  }
  closeDetachedWindowForTab(tab);
});
ipcMain.handle("window:closeCurrentDetached", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) {
    return;
  }
  const meta = detachedWindowMeta.get(win.id);
  win.close();
  if (meta) {
    broadcastDetachedWindowStatus(meta.initialTab);
  }
});
ipcMain.handle("sw-toolbar:drain", async () => {
  if (process.platform !== "win32") {
    return [];
  }
  const url = `${swPluginHttpBase()}/api/sw-command-drain`;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 15e3);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: ac.signal
    });
    if (!res.ok) {
      return [];
    }
    const data = await res.json();
    return Array.isArray(data.names) ? data.names.map((x) => String(x)) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(t);
  }
});
function ptoolsBridgePostUrl() {
  const raw = String(process.env.PTOOLS_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8790").replace(/\/$/, "");
  return `${base}/`;
}
function caxaPluginBridgePostUrl() {
  const raw = String(process.env.CAXA_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8791").replace(/\/$/, "");
  return `${base}/`;
}
function cadPluginBridgePostUrl() {
  const raw = String(process.env.CAD_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8792").replace(/\/$/, "");
  return `${base}/`;
}
let ensureBridgeMod = null;
async function loadEnsureBridgeModule() {
  if (!ensureBridgeMod) {
    const modUrl = pathToFileURL(
      path.join(path.dirname(fileURLToPath(import.meta.url)), "../server/ensurePluginBridge.mjs")
    ).href;
    ensureBridgeMod = await import(modUrl);
  }
  return ensureBridgeMod;
}
let swBridgeEnsureOkUntilMs = 0;
const SW_BRIDGE_ENSURE_TTL_MS = 3e4;
async function ensureSwBridgeForIpc() {
  if (process.platform !== "win32") return { ok: true };
  const now = Date.now();
  if (swBridgeEnsureOkUntilMs > now) {
    return { ok: true };
  }
  const mod = await loadEnsureBridgeModule();
  const result = await mod.ensureSwBridge({
    bridgeUrl: swPluginBridgePostUrl().replace(/\/$/, "")
  });
  if (result.ok) {
    swBridgeEnsureOkUntilMs = now + SW_BRIDGE_ENSURE_TTL_MS;
  } else {
    swBridgeEnsureOkUntilMs = now + 2e3;
  }
  return result;
}
async function ensureCadBridgeForIpc() {
  if (process.platform !== "win32") return { ok: true };
  const mod = await loadEnsureBridgeModule();
  return mod.ensureCadBridge({
    bridgeUrl: cadPluginBridgePostUrl().replace(/\/$/, "")
  });
}
ipcMain.handle("caxa-bridge:request", async (_e, body) => {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "CAXA 命令桥接仅在 Windows 上可用。"
    };
  }
  const url = caxaPluginBridgePostUrl();
  const payload = JSON.stringify(body ?? {});
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 12e4);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(payload, "utf8"))
      },
      body: payload,
      signal: ac.signal
    });
    const data = await res.json();
    if (!res.ok) {
      const msg = typeof data.message === "string" && data.message ? data.message : `HTTP ${res.status}`;
      return { success: false, message: msg };
    }
    return data;
  } catch (e) {
    const target = caxaPluginBridgePostUrl();
    const msg = e instanceof Error ? e.name === "AbortError" ? `CAXA 命令桥接超时（${target}）：请确认 CAXA 已启动且已 CRXLOAD mycaxa.crx，并在 CAXA 命令行执行 BridgeStatus。` : `无法连接 ${target}：${e.message}。请 CRXLOAD 最新 mycaxa.crx；若改端口请设 CAXA_BRIDGE_URL。` : String(e);
    return { success: false, message: msg };
  } finally {
    clearTimeout(t);
  }
});
ipcMain.handle("cad-bridge:request", async (_e, body) => {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "CAD 命令桥接仅在 Windows 上可用。"
    };
  }
  const ensured = await ensureCadBridgeForIpc();
  if (!ensured.ok) {
    return {
      success: false,
      message: ensured.message || "AutoCAD 桥不可用"
    };
  }
  const url = cadPluginBridgePostUrl();
  const payload = JSON.stringify(body ?? {});
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 18e4);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(payload, "utf8"))
      },
      body: payload,
      signal: ac.signal
    });
    const data = await res.json();
    if (!res.ok) {
      const msg = typeof data.message === "string" && data.message ? data.message : `HTTP ${res.status}`;
      return { success: false, message: msg };
    }
    return data;
  } catch (e) {
    const target = cadPluginBridgePostUrl();
    const msg = e instanceof Error ? e.name === "AbortError" ? `CAD 命令桥接超时（${target}）：请确认 AutoCAD 已启动且已 NETLOAD cad_plugin。` : `无法连接 ${target}：${e.message}。请 NETLOAD cad_plugin；若改端口请设 CAD_BRIDGE_URL。` : String(e);
    return { success: false, message: msg };
  } finally {
    clearTimeout(t);
  }
});
ipcMain.handle("ptools-bridge:request", async (_e, body) => {
  const url = ptoolsBridgePostUrl();
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 6e5);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: ac.signal
    });
    const data = await res.json();
    if (!res.ok) {
      const msg = typeof data.message === "string" && data.message ? data.message : `HTTP ${res.status}`;
      return { success: false, message: msg };
    }
    return data;
  } catch (e) {
    const msg = e instanceof Error ? e.name === "AbortError" ? "ptools 命令桥接超时：请确认已运行 python -m ptools.command_bridge_server。" : e.message : String(e);
    return { success: false, message: msg };
  } finally {
    clearTimeout(t);
  }
});
ipcMain.handle("ptools-bridge:start", async () => {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "ptools 命令桥启动当前仅在 Windows 上可用。"
    };
  }
  const mod = await loadEnsureBridgeModule();
  const result = await mod.ensurePtoolsBridge({
    bridgeUrl: ptoolsBridgePostUrl().replace(/\/$/, "")
  });
  if (result.ok) {
    return {
      success: true,
      message: result.launched ? "ptools 命令桥已启动并就绪（8790）。" : "ptools 命令桥已在运行。"
    };
  }
  return {
    success: false,
    message: result.message || "ptools 命令桥启动失败。请确认 my_python/.venv 已创建（setup_venv.ps1）。"
  };
});
ipcMain.handle(
  "git-push-schedule:get-status",
  () => buildGitPushScheduleStatus()
);
ipcMain.handle(
  "git-push-schedule:set-config",
  async (_e, patch) => updateGitPushScheduleConfig(patch)
);
ipcMain.handle(
  "git-push-schedule:trigger-now",
  async () => triggerGitPushNowFromUi()
);
async function postSwPluginBridge(body) {
  const url = swPluginBridgePostUrl();
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 12e4);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: ac.signal
    });
    const data = await res.json();
    if (!res.ok) {
      const msg = typeof data.message === "string" && data.message ? data.message : `HTTP ${res.status}`;
      return { success: false, message: msg };
    }
    swBridgeEnsureOkUntilMs = Date.now() + SW_BRIDGE_ENSURE_TTL_MS;
    return data;
  } catch (e) {
    const msg = e instanceof Error ? e.name === "AbortError" ? "SolidWorks 命令桥接超时：请确认 SolidWorks 已启动且本仓库插件已加载。" : e.message : String(e);
    return { success: false, message: msg };
  } finally {
    clearTimeout(t);
  }
}
ipcMain.handle("sw-bridge:request", async (_e, body) => {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "SolidWorks 命令桥接仅在 Windows 上可用。"
    };
  }
  const now = Date.now();
  if (swBridgeEnsureOkUntilMs > now) {
    return postSwPluginBridge(body);
  }
  let data = await postSwPluginBridge(body);
  if (data.success !== false || !isSwBridgeConnectionError(data.message)) {
    return data;
  }
  const ensured = await ensureSwBridgeForIpc();
  if (!ensured.ok) {
    return {
      success: false,
      message: ensured.message || data.message || "SolidWorks 桥不可用"
    };
  }
  return postSwPluginBridge(body);
});
function isSwBridgeConnectionError(message) {
  if (typeof message !== "string" || !message.trim()) return true;
  const m = message.toLowerCase();
  return m.includes("econnrefused") || m.includes("fetch failed") || m.includes("network") || m.includes("connect") || m.includes("socket") || m.includes("桥接超时");
}
