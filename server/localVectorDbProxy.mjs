/**
 * 本机向量库 SQLite 代理：与 ApiDbProxyClient / api_db_proxy.php 动作协议兼容。
 * 表落在 SW_DATA_DIR（默认 E:\my_data），经 chat-proxy /api/db-proxy-forward 对外开放。
 */
import { createRequire } from "node:module";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { forwardDbProxyRequest } from "./dbProxyForward.mjs";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, "..");

const SW_DATA_DIR = (process.env.SW_DATA_DIR ?? "E:\\my_data").trim() || "E:\\my_data";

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

/**
 * remote 表名 → 本地文件与物理表名（与 C# 本地 SQLite 一致）
 * @type {Record<string, { fileName: string, table: string, ensureSql: string }>}
 */
const VECTOR_TABLES = {
  topology_part_vector__topology_parts: {
    fileName: "topology_parts_vector.db",
    table: "topology_parts",
    ensureSql: `
      CREATE TABLE IF NOT EXISTS topology_parts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        doc_type TEXT NOT NULL,
        label_category TEXT NOT NULL DEFAULT '',
        label_value TEXT NOT NULL DEFAULT '',
        embed_text TEXT NOT NULL,
        embedding_json TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
        UNIQUE(document_name)
      );
      CREATE INDEX IF NOT EXISTS idx_topology_document_name ON topology_parts(document_name);
      CREATE INDEX IF NOT EXISTS idx_topology_doc_type ON topology_parts(doc_type);
    `,
  },
  painted_parts_vector__painted_parts: {
    fileName: "painted_parts_vector.db",
    table: "painted_parts",
    ensureSql: `
      CREATE TABLE IF NOT EXISTS painted_parts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        doc_type TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '喷漆件',
        embed_text TEXT NOT NULL,
        embedding_json TEXT,
        paint_color TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
        UNIQUE(document_name)
      );
      CREATE INDEX IF NOT EXISTS idx_painted_document_name ON painted_parts(document_name);
      CREATE INDEX IF NOT EXISTS idx_painted_doc_type ON painted_parts(doc_type);
    `,
  },
};

/** 短表名别名 → remote 表名 */
const SHORT_ALIAS = {
  topology_parts: "topology_part_vector__topology_parts",
  painted_parts: "painted_parts_vector__painted_parts",
};

const importedFromRemote = new Set();

function resolveTableKey(table) {
  const raw = String(table ?? "").trim();
  if (!raw) return null;
  if (VECTOR_TABLES[raw]) return raw;
  if (SHORT_ALIAS[raw]) return SHORT_ALIAS[raw];
  return null;
}

export function isLocalVectorTable(table) {
  return resolveTableKey(table) != null;
}

export function listLocalVectorTableKeys() {
  return Object.keys(VECTOR_TABLES);
}

function dbPathFor(meta) {
  return path.resolve(SW_DATA_DIR, meta.fileName);
}

async function openDb(meta, { readWrite = true } = {}) {
  const dbPath = dbPathFor(meta);
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  const SQL = await loadSqlJs();
  let db;
  if (existsSync(dbPath)) {
    const buf = await fs.readFile(dbPath);
    db = buf.length ? new SQL.Database(buf) : new SQL.Database();
  } else {
    db = new SQL.Database();
  }
  db.run(meta.ensureSql);
  // painted：旧库可能缺 paint_color
  if (meta.table === "painted_parts") {
    try {
      const info = db.exec("PRAGMA table_info(painted_parts)");
      const cols = info[0]?.values?.map((v) => String(v[1] ?? "")) ?? [];
      if (!cols.includes("paint_color")) {
        db.run("ALTER TABLE painted_parts ADD COLUMN paint_color TEXT NOT NULL DEFAULT ''");
      }
    } catch {
      /* ignore */
    }
  }
  return { db, dbPath, readWrite };
}

async function persistDb(db, dbPath) {
  const data = Buffer.from(db.export());
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  const tmp = `${dbPath}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, dbPath);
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

/** 本地空表时尝试从公网拉一次（仅首次），避免切换丢数据。返回是否写入了新行。 */
async function maybeImportFromRemote(tableKey, db) {
  if (importedFromRemote.has(tableKey)) return false;
  importedFromRemote.add(tableKey);
  const meta = VECTOR_TABLES[tableKey];
  if (!meta || countRows(db, meta.table) > 0) return false;
  if (process.env.SW_VECTOR_SKIP_REMOTE_IMPORT === "1") return false;

  try {
    const upstream = await forwardDbProxyRequest({
      action: "select_all",
      table: tableKey,
    });
    if (upstream.status < 200 || upstream.status >= 300) return false;
    const json = JSON.parse(upstream.text);
    const remoteRows = Array.isArray(json.rows) ? json.rows : [];
    if (remoteRows.length === 0) return false;

    const cols = Object.keys(remoteRows[0]).filter((c) => c !== "id");
    if (cols.length === 0) return false;
    const placeholders = cols.map(() => "?").join(",");
    const colList = cols.join(", ");
    const insertSql = `INSERT OR REPLACE INTO ${meta.table} (${colList}) VALUES (${placeholders})`;
    for (const row of remoteRows) {
      const values = cols.map((c) => {
        const v = row[c];
        return v == null ? null : v;
      });
      db.run(insertSql, values);
    }
    console.log(
      `[localVectorDb] imported ${remoteRows.length} rows from remote → ${meta.fileName}:${meta.table}`,
    );
    return true;
  } catch (err) {
    console.warn(
      `[localVectorDb] remote import skipped for ${tableKey}:`,
      err instanceof Error ? err.message : err,
    );
    return false;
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
export async function handleLocalVectorDbProxy(body) {
  const action = String(body?.action ?? "").trim();
  if (action === "list_tables") {
    return jsonOk({ tables: listLocalVectorTableKeys() });
  }

  const tableKey = resolveTableKey(body?.table);
  if (!tableKey) {
    return jsonErr(400, `不是本机向量表: ${body?.table ?? ""}`);
  }
  const meta = VECTOR_TABLES[tableKey];

  const { db, dbPath } = await openDb(meta, { readWrite: true });
  try {
    const imported = await maybeImportFromRemote(tableKey, db);
    if (imported) await persistDb(db, dbPath);

    if (action === "exec_ddl") {
      // C# EnsureRemoteTable 发的是 MySQL DDL；本地已 ensureSql，直接成功
      return jsonOk({ ok: true, local: true });
    }

    if (action === "select_all") {
      const requested = Array.isArray(body.columns) ? body.columns.map(String) : null;
      let colSql = "*";
      if (requested && requested.length > 0) {
        const info = db.exec(`PRAGMA table_info(${meta.table})`);
        const existing = new Set((info[0]?.values ?? []).map((v) => String(v[1] ?? "")));
        const cols = requested.filter((c) => existing.has(c));
        if (cols.length > 0) {
          colSql = cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(", ");
        }
      }
      const rows = rowsFromExec(db, `SELECT ${colSql} FROM ${meta.table}`);
      return jsonOk({ rows, local: true, dbPath });
    }

    if (action === "select_where") {
      const column = String(body.column ?? "").trim();
      const value = body.value;
      const limit = Math.max(1, Math.min(Number(body.limit) || 1000, 50000));
      if (!column) return jsonErr(400, "缺少 column");
      const rows = rowsFromExec(
        db,
        `SELECT * FROM ${meta.table} WHERE "${column.replace(/"/g, '""')}" = ? COLLATE NOCASE LIMIT ?`,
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
      // 与 C# UpsertRemote 一致：按 document_name 覆盖
      let inserted = 0;
      for (const row of rows) {
        const docName = row?.document_name;
        if (docName != null && String(docName).trim()) {
          db.run(`DELETE FROM ${meta.table} WHERE document_name = ? COLLATE NOCASE`, [
            String(docName).trim(),
          ]);
        }
        const values = columns.map((c) => {
          const v = row?.[c];
          return v === undefined ? null : v;
        });
        db.run(`INSERT INTO ${meta.table} (${colList}) VALUES (${placeholders})`, values);
        inserted += 1;
      }
      await persistDb(db, dbPath);
      return jsonOk({ inserted, local: true });
    }

    if (action === "delete_where") {
      const column = String(body.column ?? "").trim();
      const value = body.value;
      const limit = Math.max(1, Math.min(Number(body.limit) || 1000, 50000));
      if (!column) return jsonErr(400, "缺少 column");
      const before = countRows(db, meta.table);
      // SQLite DELETE 无 LIMIT（除非编译支持）；用子查询
      db.run(
        `DELETE FROM ${meta.table} WHERE rowid IN (
          SELECT rowid FROM ${meta.table}
          WHERE "${column.replace(/"/g, '""')}" = ? COLLATE NOCASE
          LIMIT ?
        )`,
        [value, limit],
      );
      const after = countRows(db, meta.table);
      await persistDb(db, dbPath);
      return jsonOk({ deleted: Math.max(0, before - after), local: true });
    }

    if (action === "delete_all") {
      db.run(`DELETE FROM ${meta.table}`);
      await persistDb(db, dbPath);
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
        `UPDATE ${meta.table} SET ${setSql} WHERE "${whereColumn.replace(/"/g, '""')}" = ?`,
        values,
      );
      await persistDb(db, dbPath);
      return jsonOk({ updated: 1, local: true });
    }

    return jsonErr(400, `本地向量库不支持 action: ${action}`);
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}

/**
 * 供 topologyVectorSearch 直接读本地行（不经 HTTP）。
 * @param {string} table remote 或短表名
 * @param {string[]} [columns]
 */
export async function selectLocalVectorRows(table, columns) {
  const tableKey = resolveTableKey(table);
  if (!tableKey) throw new Error(`不是本机向量表: ${table}`);
  const meta = VECTOR_TABLES[tableKey];
  const { db, dbPath } = await openDb(meta);
  try {
    const imported = await maybeImportFromRemote(tableKey, db);
    if (imported) await persistDb(db, dbPath);
    let colSql = "*";
    if (Array.isArray(columns) && columns.length > 0) {
      const info = db.exec(`PRAGMA table_info(${meta.table})`);
      const existing = new Set((info[0]?.values ?? []).map((v) => String(v[1] ?? "")));
      const cols = columns.map(String).filter((c) => existing.has(c));
      if (cols.length > 0) {
        colSql = cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(", ");
      }
    }
    return rowsFromExec(db, `SELECT ${colSql} FROM ${meta.table}`);
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}

export function getLocalVectorDbPath(table) {
  const tableKey = resolveTableKey(table);
  if (!tableKey) return null;
  return dbPathFor(VECTOR_TABLES[tableKey]);
}

export const VECTOR_LABEL_KINDS = {
  category: "topology_part_vector__topology_parts",
  paint: "painted_parts_vector__painted_parts",
};

/**
 * 列出类别 / 喷漆向量标注（供前端管理页）。
 * @param {"category"|"paint"|"all"} kind
 */
export async function listVectorLabels(kind = "all") {
  const kinds =
    kind === "all" ? ["category", "paint"] : kind === "paint" ? ["paint"] : ["category"];
  /** @type {Array<Record<string, unknown>>} */
  const items = [];
  for (const k of kinds) {
    const table = VECTOR_LABEL_KINDS[k];
    if (!table) continue;
    const rows = await selectLocalVectorRows(table);
    for (const r of rows) {
      if (k === "category") {
        items.push({
          kind: "category",
          documentName: String(r.document_name ?? "").trim(),
          filePath: String(r.file_path ?? "").trim(),
          docType: String(r.doc_type ?? "").trim(),
          labelCategory: String(r.label_category ?? "").trim(),
          labelValue: String(r.label_value ?? "").trim(),
          embedText: String(r.embed_text ?? "").trim(),
          paintColor: "",
          updatedAt: String(r.updated_at ?? r.created_at ?? "").trim(),
          dbPath: getLocalVectorDbPath(table),
        });
      } else {
        items.push({
          kind: "paint",
          documentName: String(r.document_name ?? "").trim(),
          filePath: String(r.file_path ?? "").trim(),
          docType: String(r.doc_type ?? "").trim(),
          labelCategory: "喷漆",
          labelValue: String(r.label ?? "喷漆件").trim(),
          embedText: String(r.embed_text ?? "").trim(),
          paintColor: String(r.paint_color ?? "").trim(),
          updatedAt: String(r.updated_at ?? r.created_at ?? "").trim(),
          dbPath: getLocalVectorDbPath(table),
        });
      }
    }
  }
  items.sort((a, b) => {
    const ta = String(a.updatedAt || "");
    const tb = String(b.updatedAt || "");
    if (ta !== tb) return tb.localeCompare(ta);
    return String(a.documentName).localeCompare(String(b.documentName), "zh");
  });
  return items;
}

/**
 * 按文档名删除一条类别或喷漆标注。
 * @param {"category"|"paint"} kind
 * @param {string} documentName
 */
export async function deleteVectorLabel(kind, documentName) {
  const table = VECTOR_LABEL_KINDS[kind];
  if (!table) {
    throw new Error(`不支持的 kind: ${kind}`);
  }
  const name = String(documentName ?? "").trim();
  if (!name) {
    throw new Error("缺少 documentName");
  }
  const result = await handleLocalVectorDbProxy({
    action: "delete_where",
    table,
    column: "document_name",
    value: name,
    limit: 10,
  });
  const json = JSON.parse(result.text);
  if (result.status < 200 || result.status >= 300) {
    throw new Error(json.error || `删除失败 HTTP ${result.status}`);
  }
  return {
    deleted: Number(json.deleted ?? 0),
    kind,
    documentName: name,
    table,
    dbPath: getLocalVectorDbPath(table),
  };
}
