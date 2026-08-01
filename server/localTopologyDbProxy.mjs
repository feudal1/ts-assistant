/**
 * 本机拓扑标注库 SQLite 代理：承接 topology__* 表，协议兼容 ApiDbProxyClient。
 * 数据落在 SW_DATA_DIR/topology_labels.db（默认 E:\my_data）。
 * 插件默认直连本机 SQLite；其它机器经 FRP → vite → /api/db-proxy-forward 打到这里。
 */
import { createRequire } from "node:module";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, "..");

const SW_DATA_DIR = (process.env.SW_DATA_DIR ?? "E:\\my_data").trim() || "E:\\my_data";
const DB_FILE = path.resolve(SW_DATA_DIR, "topology_labels.db");

/** remote 表名 → 本地物理表名 */
const TABLE_MAP = {
  topology__parts: "parts",
  topology__bodies: "bodies",
  topology__faces: "faces",
  topology__wl_results: "wl_results",
  topology__face_wl_results: "face_wl_results",
  topology__user_labels: "user_labels",
  topology__face_user_labels: "face_user_labels",
  topology__assemblies: "assemblies",
  topology__assembly_parts: "assembly_parts",
  topology__assembly_wl_faces: "assembly_wl_faces",
};

const ENSURE_SQL = `
CREATE TABLE IF NOT EXISTS parts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  part_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime')),
  thumbnail_png TEXT,
  UNIQUE(part_name, file_path)
);
CREATE TABLE IF NOT EXISTS bodies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  part_id INTEGER NOT NULL,
  body_name TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  UNIQUE(part_id, body_name)
);
CREATE TABLE IF NOT EXISTS faces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  body_id INTEGER NOT NULL,
  face_index INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  UNIQUE(body_id, face_index)
);
CREATE TABLE IF NOT EXISTS wl_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  body_id INTEGER NOT NULL,
  iteration INTEGER NOT NULL,
  label_frequencies TEXT NOT NULL,
  UNIQUE(body_id, iteration)
);
CREATE TABLE IF NOT EXISTS face_wl_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  face_id INTEGER NOT NULL,
  iteration INTEGER NOT NULL,
  label_frequencies TEXT NOT NULL,
  UNIQUE(face_id, iteration)
);
CREATE TABLE IF NOT EXISTS user_labels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  body_id INTEGER NOT NULL,
  label_category TEXT NOT NULL,
  label_value TEXT NOT NULL,
  confidence REAL DEFAULT 1.0,
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  UNIQUE(body_id, label_category)
);
CREATE TABLE IF NOT EXISTS face_user_labels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  face_id INTEGER NOT NULL,
  label_category TEXT NOT NULL,
  label_value TEXT NOT NULL,
  confidence REAL DEFAULT 1.0,
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  UNIQUE(face_id, label_category)
);
CREATE TABLE IF NOT EXISTS assemblies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assembly_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  part_count INTEGER NOT NULL DEFAULT 0,
  face_count INTEGER NOT NULL DEFAULT 0,
  wl_iteration INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime')),
  UNIQUE(assembly_name, file_path)
);
CREATE TABLE IF NOT EXISTS assembly_parts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assembly_id INTEGER NOT NULL,
  part_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  UNIQUE(assembly_id, file_path)
);
CREATE TABLE IF NOT EXISTS assembly_wl_faces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assembly_part_id INTEGER NOT NULL,
  body_name TEXT NOT NULL,
  face_index INTEGER NOT NULL,
  face_type TEXT NOT NULL,
  area REAL NOT NULL,
  wl_label TEXT NOT NULL,
  UNIQUE(assembly_part_id, body_name, face_index)
);
CREATE INDEX IF NOT EXISTS idx_part_name ON parts(part_name);
CREATE INDEX IF NOT EXISTS idx_body_part ON bodies(part_id);
CREATE INDEX IF NOT EXISTS idx_wl_body ON wl_results(body_id);
CREATE INDEX IF NOT EXISTS idx_label_category ON user_labels(label_category);
CREATE INDEX IF NOT EXISTS idx_label_value ON user_labels(label_value);
`;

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

export function isLocalTopologyTable(table) {
  const raw = String(table ?? "").trim();
  return Boolean(raw && TABLE_MAP[raw]);
}

export function listLocalTopologyTableKeys() {
  return Object.keys(TABLE_MAP);
}

export function getLocalTopologyDbPath() {
  return DB_FILE;
}

async function openDb() {
  await fs.mkdir(path.dirname(DB_FILE), { recursive: true });
  const SQL = await loadSqlJs();
  let db;
  if (existsSync(DB_FILE)) {
    const buf = await fs.readFile(DB_FILE);
    db = buf.length ? new SQL.Database(buf) : new SQL.Database();
  } else {
    db = new SQL.Database();
  }
  db.run(ENSURE_SQL);
  return db;
}

async function persistDb(db) {
  const data = Buffer.from(db.export());
  await fs.mkdir(path.dirname(DB_FILE), { recursive: true });
  const tmp = `${DB_FILE}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, DB_FILE);
}

function rowsFromExec(db, sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    if (params.length) stmt.bind(params);
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    return rows;
  } finally {
    stmt.free();
  }
}

function countRows(db, table) {
  try {
    const r = db.exec(`SELECT COUNT(*) AS c FROM ${table}`);
    return Number(r[0]?.values?.[0]?.[0] ?? 0);
  } catch {
    return 0;
  }
}

function jsonOk(obj) {
  return { status: 200, text: JSON.stringify(obj) };
}

function jsonErr(status, message) {
  return { status, text: JSON.stringify({ error: message }) };
}

/**
 * @param {object} body ApiDbProxyClient 风格请求
 * @returns {Promise<{status:number,text:string}>}
 */
export async function handleLocalTopologyDbProxy(body) {
  const action = String(body?.action ?? "").trim();

  if (action === "ping") {
    return jsonOk({ ok: true, local: true, backend: "sqlite", dbPath: DB_FILE });
  }

  if (action === "list_tables") {
    return jsonOk({ tables: listLocalTopologyTableKeys(), local: true, dbPath: DB_FILE });
  }

  const remoteTable = String(body?.table ?? "").trim();
  const localTable = TABLE_MAP[remoteTable];
  if (!localTable) {
    return jsonErr(400, `不是本机拓扑表: ${remoteTable}`);
  }

  const db = await openDb();
  try {
    if (action === "exec_ddl") {
      return jsonOk({ ok: true, local: true });
    }

    if (action === "select_all") {
      const requested = Array.isArray(body.columns) ? body.columns.map(String) : null;
      let colSql = "*";
      if (requested && requested.length > 0) {
        const info = db.exec(`PRAGMA table_info(${localTable})`);
        const existing = new Set((info[0]?.values ?? []).map((v) => String(v[1] ?? "")));
        const cols = requested.filter((c) => existing.has(c));
        if (cols.length > 0) {
          colSql = cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(", ");
        }
      }
      const rows = rowsFromExec(db, `SELECT ${colSql} FROM ${localTable}`);
      return jsonOk({ rows, local: true, dbPath: DB_FILE });
    }

    if (action === "select_where") {
      const column = String(body.column ?? "").trim();
      const value = body.value;
      const limit = Math.max(1, Math.min(Number(body.limit) || 1000, 50000));
      if (!column) return jsonErr(400, "缺少 column");
      const rows = rowsFromExec(
        db,
        `SELECT * FROM ${localTable} WHERE "${column.replace(/"/g, '""')}" = ? COLLATE NOCASE LIMIT ?`,
        [value, limit],
      );
      return jsonOk({ rows, local: true });
    }

    if (action === "insert_batch") {
      const columns = Array.isArray(body.columns) ? body.columns.map(String) : [];
      const rows = Array.isArray(body.rows) ? body.rows : [];
      if (!columns.length || !rows.length) return jsonOk({ inserted: 0, local: true });
      const colList = columns.map((c) => `"${c.replace(/"/g, '""')}"`).join(", ");
      const placeholders = columns.map(() => "?").join(", ");
      let inserted = 0;
      for (const row of rows) {
        const values = columns.map((c) => {
          const v = row?.[c];
          return v === undefined ? null : v;
        });
        db.run(`INSERT OR REPLACE INTO ${localTable} (${colList}) VALUES (${placeholders})`, values);
        inserted += 1;
      }
      await persistDb(db);
      return jsonOk({ inserted, local: true });
    }

    if (action === "delete_where") {
      const column = String(body.column ?? "").trim();
      const value = body.value;
      const limit = Math.max(1, Math.min(Number(body.limit) || 1000, 50000));
      if (!column) return jsonErr(400, "缺少 column");
      const before = countRows(db, localTable);
      db.run(
        `DELETE FROM ${localTable} WHERE rowid IN (
          SELECT rowid FROM ${localTable}
          WHERE "${column.replace(/"/g, '""')}" = ? COLLATE NOCASE
          LIMIT ?
        )`,
        [value, limit],
      );
      const after = countRows(db, localTable);
      await persistDb(db);
      return jsonOk({ deleted: Math.max(0, before - after), local: true });
    }

    if (action === "delete_all") {
      db.run(`DELETE FROM ${localTable}`);
      await persistDb(db);
      return jsonOk({ deleted: true, local: true });
    }

    if (action === "update_where") {
      const whereColumn = String(body.where_column ?? "").trim();
      const whereValue = body.where_value;
      const set = body.set && typeof body.set === "object" ? body.set : {};
      const keys = Object.keys(set);
      if (!whereColumn || keys.length === 0) return jsonOk({ updated: 0, local: true });
      const setSql = keys.map((k) => `"${k.replace(/"/g, '""')}" = ?`).join(", ");
      const values = [...keys.map((k) => set[k]), whereValue];
      db.run(
        `UPDATE ${localTable} SET ${setSql} WHERE "${whereColumn.replace(/"/g, '""')}" = ?`,
        values,
      );
      await persistDb(db);
      return jsonOk({ updated: 1, local: true });
    }

    return jsonErr(400, `本地拓扑库不支持 action: ${action}`);
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}
