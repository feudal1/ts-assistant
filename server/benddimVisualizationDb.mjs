/**
 * 折弯标注可视化：本机 SQLite（与 C# BendDimVisualizationStore 对齐）。
 * 默认 E:\my_data\benddim_visualizations.db；优先读 svg_text，回退 png_blob。
 */
import { createRequire } from "node:module";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, "..");

const SW_DATA_DIR = (process.env.SW_DATA_DIR ?? "E:\\my_data").trim() || "E:\\my_data";
export const BENDDIM_VIS_DB_PATH =
  process.env.BENDDIM_VISUALIZATIONS_DB_PATH || `${SW_DATA_DIR}\\benddim_visualizations.db`;
/** @deprecated 兼容旧引用；现为本机表名 */
export const BENDDIM_VIS_REMOTE_TABLE = "benddim_visualizations";

const KIND_LABELS = {
  graph: "折弯图",
  first_first: "一级—一级",
  first_secondary: "一级—二级",
  inter_node: "节点间",
  slot_result: "方管插槽结果",
  slot_diagnostic_candidates: "方管插槽诊断（候选面）",
};

/** 可视化来源标签；未知来源直接显示原始值。 */
export const SOURCE_LABELS = {
  benddim: "折弯标注",
  square_tube_slot: "方管插槽",
};

export function getSourceLabel(source) {
  const key = String(source ?? "").trim() || "benddim";
  return SOURCE_LABELS[key] || key;
}

function getKindLabel(kind) {
  if (KIND_LABELS[kind]) return KIND_LABELS[kind];
  const firstFirst = /^first_first_(\d+)$/i.exec(kind);
  if (firstFirst) return `一级—一级 · ${firstFirst[1]}`;
  const firstSecondary = /^first_secondary_(\d+)$/i.exec(kind);
  if (firstSecondary) return `一级—二级 · ${firstSecondary[1]}`;
  const interNode = /^inter_node_(\d+)$/i.exec(kind);
  if (interNode) return `节点间 · ${interNode[1]}`;
  return kind || "未知";
}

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

function ensureColumn(db, columnName, columnTypeSql) {
  const info = db.exec("PRAGMA table_info(benddim_visualizations);");
  const cols = info[0]?.values?.map((row) => String(row[1] ?? "")) ?? [];
  if (!cols.some((c) => c.toLowerCase() === columnName.toLowerCase())) {
    db.run(`ALTER TABLE benddim_visualizations ADD COLUMN ${columnName} ${columnTypeSql};`);
  }
}

async function openDb() {
  const resolved = path.resolve(BENDDIM_VIS_DB_PATH);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  const SQL = await loadSqlJs();
  let db;
  if (existsSync(resolved)) {
    const buf = await fs.readFile(resolved);
    db = buf.length ? new SQL.Database(buf) : new SQL.Database();
  } else {
    db = new SQL.Database();
  }
  db.run(`
    CREATE TABLE IF NOT EXISTS benddim_visualizations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT,
      part_name TEXT,
      part_path TEXT,
      drw_path TEXT,
      view_name TEXT,
      kind TEXT,
      dimension_count INTEGER,
      png_blob BLOB,
      svg_text TEXT,
      created_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_bdv_run_id ON benddim_visualizations(run_id);
    CREATE INDEX IF NOT EXISTS idx_bdv_part_name ON benddim_visualizations(part_name COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS idx_bdv_created_at ON benddim_visualizations(created_at);
  `);
  ensureColumn(db, "svg_text", "TEXT");
  ensureColumn(db, "source", "TEXT");
  db.run("UPDATE benddim_visualizations SET source = 'benddim' WHERE source IS NULL OR trim(source) = '';");
  return { db, dbPath: resolved };
}

async function persistDb(db, dbPath) {
  const data = db.export();
  await fs.writeFile(dbPath, Buffer.from(data));
}

function mapRow(row) {
  const kind = String(row.kind ?? "");
  const source = String(row.source ?? "").trim() || "benddim";
  const hasSvg = Boolean(String(row.has_svg ?? row.svg_text ?? "").trim());
  return {
    id: Number(row.id),
    runId: String(row.run_id ?? ""),
    partName: String(row.part_name ?? ""),
    partPath: String(row.part_path ?? ""),
    drwPath: String(row.drw_path ?? ""),
    viewName: String(row.view_name ?? ""),
    kind,
    kindLabel: getKindLabel(kind),
    source,
    sourceLabel: getSourceLabel(source),
    format: hasSvg ? "svg" : "png",
    dimensionCount:
      row.dimension_count == null || row.dimension_count === ""
        ? 0
        : Math.max(0, Math.floor(Number(row.dimension_count) || 0)),
    createdAt: String(row.created_at ?? ""),
  };
}

function blobToBuffer(value) {
  if (value == null) return null;
  if (Buffer.isBuffer(value)) return value.length > 0 ? value : null;
  if (value instanceof Uint8Array) {
    return value.length > 0 ? Buffer.from(value) : null;
  }
  if (typeof value === "string") {
    const s = value.trim();
    if (!s) return null;
    // 兼容旧远程 hex
    if (/^[0-9a-fA-F]+$/.test(s) && s.length % 2 === 0) {
      try {
        const buf = Buffer.from(s, "hex");
        return buf.length > 0 ? buf : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * @param {{ search?: string, limit?: number, source?: string }} options
 */
export async function queryBenddimVisualizations(options = {}) {
  const search = String(options.search ?? "").trim().toLowerCase();
  const limit = Math.min(Math.max(Number(options.limit) || 200, 1), 2000);
  const source = String(options.source ?? "").trim();
  const { db, dbPath } = await openDb();
  try {
    const result = db.exec(`
      SELECT id, run_id, part_name, part_path, drw_path, view_name, kind, dimension_count, created_at, source,
             CASE WHEN svg_text IS NOT NULL AND length(trim(svg_text)) > 0 THEN 1 ELSE 0 END AS has_svg
      FROM benddim_visualizations
      ORDER BY created_at DESC, id DESC
    `);
    const cols = result[0]?.columns ?? [];
    const values = result[0]?.values ?? [];
    let rows = values.map((vals) => {
      /** @type {Record<string, unknown>} */
      const obj = {};
      cols.forEach((c, i) => {
        obj[c] = vals[i];
      });
      return mapRow(obj);
    });

    if (source) {
      rows = rows.filter((r) => r.source === source);
    }

    if (search) {
      rows = rows.filter((r) => {
        const hay = [
          r.partName,
          r.partPath,
          r.drwPath,
          r.viewName,
          r.kind,
          r.kindLabel,
          r.source,
          r.sourceLabel,
          r.runId,
          r.createdAt,
        ]
          .join("\n")
          .toLowerCase();
        return hay.includes(search);
      });
    }

    rows = rows.slice(0, limit);

    /** @type {Map<string, any>} */
    const groups = new Map();
    for (const r of rows) {
      const key = r.runId || `id:${r.id}`;
      let g = groups.get(key);
      if (!g) {
        g = {
          runId: r.runId || key,
          partName: r.partName,
          partPath: r.partPath,
          drwPath: r.drwPath,
          viewName: r.viewName,
          createdAt: r.createdAt,
          dimensionCount: r.dimensionCount,
          source: r.source,
          sourceLabel: r.sourceLabel,
          images: [],
        };
        groups.set(key, g);
      }
      g.images.push(r);
      if (r.dimensionCount > g.dimensionCount) g.dimensionCount = r.dimensionCount;
    }

    return {
      success: true,
      message: `本机库 ${path.basename(dbPath)} · 共 ${groups.size} 次标注 · ${rows.length} 张图（优先 SVG）`,
      runs: [...groups.values()],
      rows,
      dbPath,
    };
  } finally {
    db.close();
  }
}

/**
 * @returns {Promise<{ contentType: string, body: Buffer, format: "svg"|"png" } | null>}
 */
export async function readBenddimVisualizationImage(id) {
  const recordId = Math.floor(Number(id) || 0);
  if (recordId <= 0) return null;
  const { db } = await openDb();
  try {
    const stmt = db.prepare(
      `SELECT svg_text, png_blob FROM benddim_visualizations WHERE id = ? LIMIT 1`,
    );
    stmt.bind([recordId]);
    if (!stmt.step()) {
      stmt.free();
      return null;
    }
    const row = stmt.getAsObject();
    stmt.free();

    const svgText = typeof row.svg_text === "string" ? row.svg_text.trim() : "";
    if (svgText) {
      return {
        contentType: "image/svg+xml; charset=utf-8",
        body: Buffer.from(svgText, "utf8"),
        format: "svg",
      };
    }

    const png = blobToBuffer(row.png_blob);
    if (!png) return null;
    return {
      contentType: "image/png",
      body: png,
      format: "png",
    };
  } finally {
    db.close();
  }
}

/** @deprecated 使用 readBenddimVisualizationImage */
export async function readBenddimVisualizationPng(id) {
  const img = await readBenddimVisualizationImage(id);
  if (!img) return null;
  return img.body;
}

/**
 * 供手工/脚本写入本机库（调试用）。
 * @param {Array<{ runId?: string, partName?: string, partPath?: string, drwPath?: string, viewName?: string, kind: string, dimensionCount?: number, png?: Buffer, svgText?: string, createdAt?: string, source?: string }>} items
 */
export async function insertBenddimVisualizationLocal(items) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return { inserted: 0 };
  const { db, dbPath } = await openDb();
  try {
    const runIdDefault = `manual_${Date.now()}`;
    const createdAtDefault = new Date().toISOString().slice(0, 19).replace("T", " ");
    let inserted = 0;
    for (const item of list) {
      const svgText = typeof item.svgText === "string" ? item.svgText : "";
      const png = Buffer.isBuffer(item.png) ? item.png : Buffer.from(item.png ?? []);
      if (!svgText.trim() && !png.length) continue;
      db.run(
        `INSERT INTO benddim_visualizations
          (run_id, part_name, part_path, drw_path, view_name, kind, dimension_count, png_blob, svg_text, created_at, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          String(item.runId ?? runIdDefault),
          String(item.partName ?? ""),
          String(item.partPath ?? ""),
          String(item.drwPath ?? ""),
          String(item.viewName ?? ""),
          String(item.kind ?? "graph"),
          Math.max(0, Math.floor(Number(item.dimensionCount) || 0)),
          png.length ? png : null,
          svgText.trim() || null,
          String(item.createdAt ?? createdAtDefault),
          String(item.source ?? "benddim"),
        ],
      );
      inserted += 1;
    }
    await persistDb(db, dbPath);
    return { inserted, dbPath };
  } finally {
    db.close();
  }
}
