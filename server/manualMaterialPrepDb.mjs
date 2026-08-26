/**
 * 手动备料库：独立 SQLite，默认 E:\my_data\manual_material_prep.db。
 * 清单按零件名唯一；每次创建/加量/改数量/删除写入 events 表。
 */
import { createRequire } from "node:module";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { queryPartDrawingDimensions } from "./partDrawingDimensionDb.mjs";
import { listPartThumbnailsMeta } from "./partThumbnailStoreDb.mjs";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, "..");

const SW_DATA_DIR = (process.env.SW_DATA_DIR ?? "E:\\my_data").trim() || "E:\\my_data";
export const MANUAL_MATERIAL_PREP_DEFAULT_DB =
  process.env.MANUAL_MATERIAL_PREP_DB_PATH || path.join(SW_DATA_DIR, "manual_material_prep.db");

const ENSURE_SQL = `
CREATE TABLE IF NOT EXISTS manual_prep_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  part_name TEXT NOT NULL,
  part_type TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  thumbnail_record_id INTEGER,
  part_path TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_manual_prep_part_name
  ON manual_prep_items(part_name COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS manual_prep_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER,
  part_name TEXT NOT NULL,
  action TEXT NOT NULL,
  quantity INTEGER,
  delta INTEGER,
  note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_manual_prep_events_created
  ON manual_prep_events(created_at DESC);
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

export function getManualMaterialPrepDbPath() {
  return path.resolve(MANUAL_MATERIAL_PREP_DEFAULT_DB);
}

async function openDb() {
  const dbPath = getManualMaterialPrepDbPath();
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  const SQL = await loadSqlJs();
  let db;
  if (existsSync(dbPath)) {
    const buf = await fs.readFile(dbPath);
    db = buf.length ? new SQL.Database(buf) : new SQL.Database();
  } else {
    db = new SQL.Database();
  }
  db.run(ENSURE_SQL);
  return { db, dbPath };
}

async function persistDb(db, dbPath) {
  const data = Buffer.from(db.export());
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  const tmp = `${dbPath}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, dbPath);
}

function lastInsertId(db) {
  const r = db.exec("SELECT last_insert_rowid() AS id");
  return Number(r[0]?.values?.[0]?.[0] ?? 0);
}

function rowToItem(row) {
  const id = Number(row.id ?? 0);
  const thumbRaw = row.thumbnail_record_id;
  const thumbId = thumbRaw == null || thumbRaw === "" ? null : Number(thumbRaw);
  return {
    id,
    partName: String(row.part_name ?? "").trim(),
    partType: String(row.part_type ?? "").trim(),
    quantity: Math.max(0, Math.floor(Number(row.quantity) || 0)),
    note: String(row.note ?? ""),
    source: String(row.source ?? "manual") || "manual",
    thumbnailRecordId: Number.isFinite(thumbId) && thumbId > 0 ? thumbId : null,
    partPath: String(row.part_path ?? ""),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function rowToEvent(row) {
  const qtyRaw = row.quantity;
  const deltaRaw = row.delta;
  const itemRaw = row.item_id;
  return {
    id: Number(row.id ?? 0),
    itemId: itemRaw == null || itemRaw === "" ? null : Number(itemRaw) || null,
    partName: String(row.part_name ?? "").trim(),
    action: String(row.action ?? ""),
    quantity: qtyRaw == null || qtyRaw === "" ? null : Number(qtyRaw),
    delta: deltaRaw == null || deltaRaw === "" ? null : Number(deltaRaw),
    note: String(row.note ?? ""),
    source: String(row.source ?? ""),
    createdAt: Number(row.created_at) || 0,
  };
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

function findItemByName(db, partName) {
  const rows = rowsFromExec(
    db,
    "SELECT * FROM manual_prep_items WHERE part_name = ? COLLATE NOCASE LIMIT 1",
    [partName],
  );
  return rows[0] ? rowToItem(rows[0]) : null;
}

function insertEvent(db, event) {
  db.run(
    `INSERT INTO manual_prep_events (item_id, part_name, action, quantity, delta, note, source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      event.itemId ?? null,
      event.partName,
      event.action,
      event.quantity ?? null,
      event.delta ?? null,
      event.note ?? "",
      event.source ?? "",
      event.createdAt,
    ],
  );
}

/** @type {Promise<void>} */
let writeChain = Promise.resolve();
function enqueueWrite(fn) {
  const run = writeChain.then(fn, fn);
  writeChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function listManualPrepItems() {
  const { db, dbPath } = await openDb();
  try {
    const rows = rowsFromExec(
      db,
      "SELECT * FROM manual_prep_items ORDER BY updated_at DESC, id DESC",
    );
    const items = rows.map(rowToItem);
    return {
      success: true,
      message: items.length ? `共 ${items.length} 条` : "尚无手动备料记录",
      dbPath,
      items,
    };
  } finally {
    db.close();
  }
}

export async function listManualPrepEvents(options = {}) {
  const limit = Math.min(Math.max(Number(options.limit) || 200, 1), 2000);
  const { db } = await openDb();
  try {
    const rows = rowsFromExec(
      db,
      `SELECT * FROM manual_prep_events ORDER BY created_at DESC, id DESC LIMIT ${limit}`,
    );
    const events = rows.map(rowToEvent);
    return {
      success: true,
      message: events.length ? `共 ${events.length} 条操作` : "尚无操作记录",
      events,
    };
  } finally {
    db.close();
  }
}

/**
 * 从缩略图库点选创建，或手填零件名创建。
 * mode=add（默认）：已存在则累加数量；mode=set：覆盖数量。
 */
export async function upsertManualPrepItem(input) {
  const partName = String(input?.partName ?? "").trim();
  if (!partName) {
    return { success: false, message: "零件名称不能为空", item: null };
  }
  const partType = String(input?.partType ?? "").trim();
  const mode = String(input?.mode ?? "add").trim() === "set" ? "set" : "add";
  const quantity = Math.max(0, Math.floor(Number(input?.quantity) || 0));
  if (mode === "add" && quantity <= 0) {
    return { success: false, message: "数量必须大于 0", item: null };
  }
  const note = input?.note == null ? "" : String(input.note);
  const sourceRaw = String(input?.source ?? "manual").trim() || "manual";
  const source = sourceRaw === "thumbnail" ? "thumbnail" : "manual";
  const thumbRaw = Number(input?.thumbnailRecordId);
  const thumbnailRecordId = Number.isFinite(thumbRaw) && thumbRaw > 0 ? Math.floor(thumbRaw) : null;
  const partPath = String(input?.partPath ?? "").trim();
  const now = Date.now();

  return enqueueWrite(async () => {
    const { db, dbPath } = await openDb();
    try {
      const existing = findItemByName(db, partName);
      if (existing) {
        const nextQty = mode === "set" ? quantity : existing.quantity + quantity;
        const nextNote = note || existing.note;
        const nextType = partType || existing.partType;
        const nextThumb = thumbnailRecordId ?? existing.thumbnailRecordId;
        const nextPath = partPath || existing.partPath;
        db.run(
          `UPDATE manual_prep_items
           SET part_type = ?, quantity = ?, note = ?, thumbnail_record_id = ?, part_path = ?, updated_at = ?
           WHERE id = ?`,
          [nextType, nextQty, nextNote, nextThumb, nextPath, now, existing.id],
        );
        const action = mode === "set" ? "set" : "add";
        insertEvent(db, {
          itemId: existing.id,
          partName: existing.partName,
          action,
          quantity: nextQty,
          delta: mode === "set" ? nextQty - existing.quantity : quantity,
          note: nextNote,
          source,
          createdAt: now,
        });
        await persistDb(db, dbPath);
        const item = {
          ...existing,
          partType: nextType,
          quantity: nextQty,
          note: nextNote,
          thumbnailRecordId: nextThumb,
          partPath: nextPath,
          updatedAt: now,
        };
        const verb = mode === "set" ? "已修改数量为" : "已累加";
        return {
          success: true,
          message:
            mode === "set"
              ? `${verb} ${partName} → ${nextQty}`
              : `${verb} ${partName} +${quantity}（现 ${nextQty}）`,
          item,
        };
      }

      db.run(
        `INSERT INTO manual_prep_items
          (part_name, part_type, quantity, note, source, thumbnail_record_id, part_path, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [partName, partType, quantity, note, source, thumbnailRecordId, partPath, now, now],
      );
      const id = lastInsertId(db);
      insertEvent(db, {
        itemId: id,
        partName,
        action: "create",
        quantity,
        delta: quantity,
        note,
        source,
        createdAt: now,
      });
      await persistDb(db, dbPath);
      return {
        success: true,
        message: `已创建 ${partName}，数量 ${quantity}`,
        item: {
          id,
          partName,
          partType,
          quantity,
          note,
          source,
          thumbnailRecordId,
          partPath,
          createdAt: now,
          updatedAt: now,
        },
      };
    } finally {
      db.close();
    }
  });
}

export async function setManualPrepQuantity(input) {
  const id = Math.floor(Number(input?.id) || 0);
  const quantity = Math.max(0, Math.floor(Number(input?.quantity) || 0));
  if (id <= 0) {
    return { success: false, message: "缺少 id", item: null };
  }
  const now = Date.now();
  return enqueueWrite(async () => {
    const { db, dbPath } = await openDb();
    try {
      const rows = rowsFromExec(db, "SELECT * FROM manual_prep_items WHERE id = ? LIMIT 1", [id]);
      if (!rows.length) {
        return { success: false, message: "未找到该零件", item: null };
      }
      const existing = rowToItem(rows[0]);
      db.run("UPDATE manual_prep_items SET quantity = ?, updated_at = ? WHERE id = ?", [
        quantity,
        now,
        id,
      ]);
      insertEvent(db, {
        itemId: id,
        partName: existing.partName,
        action: "set",
        quantity,
        delta: quantity - existing.quantity,
        note: existing.note,
        source: existing.source,
        createdAt: now,
      });
      await persistDb(db, dbPath);
      return {
        success: true,
        message: `已修改 ${existing.partName} 数量为 ${quantity}`,
        item: { ...existing, quantity, updatedAt: now },
      };
    } finally {
      db.close();
    }
  });
}

export async function deleteManualPrepItem(input) {
  const id = Math.floor(Number(input?.id) || 0);
  if (id <= 0) {
    return { success: false, message: "缺少 id" };
  }
  const now = Date.now();
  return enqueueWrite(async () => {
    const { db, dbPath } = await openDb();
    try {
      const rows = rowsFromExec(db, "SELECT * FROM manual_prep_items WHERE id = ? LIMIT 1", [id]);
      if (!rows.length) {
        return { success: false, message: "未找到该零件" };
      }
      const existing = rowToItem(rows[0]);
      db.run("DELETE FROM manual_prep_items WHERE id = ?", [id]);
      insertEvent(db, {
        itemId: id,
        partName: existing.partName,
        action: "delete",
        quantity: 0,
        delta: -existing.quantity,
        note: existing.note,
        source: existing.source,
        createdAt: now,
      });
      await persistDb(db, dbPath);
      return { success: true, message: `已删除 ${existing.partName}` };
    } finally {
      db.close();
    }
  });
}

/**
 * 缩略图可选零件：出图尺寸库 ∪ part_thumbnails.db，按零件名去重。
 */
export async function listManualPrepThumbnails(options = {}) {
  const keyword = String(options.keyword ?? "").trim();
  const limit = Math.min(Math.max(Number(options.limit) || 400, 1), 2000);
  const byName = new Map();

  try {
    const pdd = await queryPartDrawingDimensions({ search: keyword, limit: 2000 });
    for (const row of pdd.rows || []) {
      const partName = String(row.partName ?? "").trim();
      if (!partName) continue;
      const key = partName.toLowerCase();
      const hasThumbnail = Boolean(row.hasThumbnail);
      const cand = {
        partName,
        partType: String(row.category ?? "").trim(),
        partPath: String(row.partPath || row.filePath || "").trim(),
        specDimension: String(row.specDimension ?? "").trim(),
        unfoldedDimension: String(row.unfoldedDimension ?? "").trim(),
        hasThumbnail,
        thumbnailRecordId: hasThumbnail ? Number(row.id) || null : null,
        source: "part_drawing_dimensions",
      };
      const existing = byName.get(key);
      if (!existing || (!existing.hasThumbnail && hasThumbnail)) {
        byName.set(key, cand);
      }
    }
  } catch {
    // 出图尺寸库不可用时仍可读 part_thumbnails
  }

  try {
    const thumbs = await listPartThumbnailsMeta({ keyword, limit: 2000 });
    for (const t of thumbs) {
      const partName = String(t.partName ?? "").trim();
      if (!partName) continue;
      const key = partName.toLowerCase();
      const existing = byName.get(key);
      if (!existing) {
        byName.set(key, {
          partName,
          partType: "",
          partPath: String(t.partPath ?? "").trim(),
          specDimension: "",
          unfoldedDimension: "",
          hasThumbnail: true,
          thumbnailRecordId: null,
          source: "part_thumbnails",
        });
      } else if (!existing.hasThumbnail) {
        existing.hasThumbnail = true;
        existing.source = `${existing.source}+part_thumbnails`;
      }
    }
  } catch {
    // 缩略图库缺失时忽略
  }

  const q = keyword.toLowerCase();
  let items = [...byName.values()];
  if (q) {
    items = items.filter((it) => {
      const hay = `${it.partName} ${it.partType} ${it.specDimension} ${it.unfoldedDimension}`.toLowerCase();
      return hay.includes(q);
    });
  }
  items.sort((a, b) => {
    if (a.hasThumbnail !== b.hasThumbnail) return a.hasThumbnail ? -1 : 1;
    return a.partName.localeCompare(b.partName, "zh-CN");
  });
  const total = items.length;
  return {
    success: true,
    message: total ? `共 ${total} 个可选零件` : "缩略图库中暂无零件",
    items: items.slice(0, limit),
    total,
  };
}
