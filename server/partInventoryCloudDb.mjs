// 零件库存公网数据库适配（InfinityFree + PHP 代理 + MySQL）
//
// 与 partDrawingDimensionDbMySql.mjs 同一套：
//   - InfinityFree 会首次返回 JS 挑战页，需 AES-128-CBC 解出 __test cookie 后重试
//   - 所有读写走 https://rjbbom.ifree.page/api_db_proxy.php（可经 DB_SYNC_API_BASE_URL 覆盖）
//   - 鉴权令牌：DB_SYNC_API_AUTH_TOKEN，默认 sw_sync_2026_8f3a
//
// 公网表结构（首次访问时自动 CREATE TABLE IF NOT EXISTS）：
//   part_inventory__part_inventory
//     id INT AUTO_INCREMENT PRIMARY KEY
//     part_name VARCHAR(255) NOT NULL
//     part_type VARCHAR(64) NOT NULL
//     quantity INT NOT NULL DEFAULT 0
//     note TEXT
//     created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
//     updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
//     UNIQUE KEY uniq_part (part_name, part_type)

const API_BASE_URL = (process.env.DB_SYNC_API_BASE_URL || "https://rjbbom.ifree.page/api_db_proxy.php").trim();
const API_AUTH_TOKEN = (process.env.DB_SYNC_API_AUTH_TOKEN || "sw_sync_2026_8f3a").trim();
export const REMOTE_TABLE_NAME = "part_inventory__part_inventory";

let challengeCookie = "";

function isChallengeResponse(text) {
  return text.includes("aes.js") || text.includes("toNumbers(");
}

async function solveChallengeCookie(html) {
  const matches = [...html.matchAll(/toNumbers\("([a-f0-9]+)"\)/gi)];
  if (matches.length < 3) {
    throw new Error("无法解析 InfinityFree JS 挑战");
  }
  const { createDecipheriv } = await import("node:crypto");
  const key = Buffer.from(matches[0][1], "hex");
  const iv = Buffer.from(matches[1][1], "hex");
  const data = Buffer.from(matches[2][1], "hex");
  const decipher = createDecipheriv("aes-128-cbc", key, iv);
  decipher.setAutoPadding(false);
  let decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  const padLen = decrypted[decrypted.length - 1];
  if (padLen > 0 && padLen <= 16) {
    decrypted = decrypted.subarray(0, decrypted.length - padLen);
  }
  return decrypted.toString("hex");
}

async function apiCall(action, extra = {}) {
  const body = JSON.stringify({ action, ...extra });
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "X-Auth-Token": API_AUTH_TOKEN,
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
  };
  if (challengeCookie) {
    headers["Cookie"] = `__test=${challengeCookie}`;
  }

  let res = await fetch(API_BASE_URL, { method: "POST", headers, body });
  let text = await res.text();

  if (isChallengeResponse(text)) {
    challengeCookie = await solveChallengeCookie(text);
    const retryHeaders = { ...headers, Cookie: `__test=${challengeCookie}` };
    res = await fetch(API_BASE_URL, { method: "POST", headers: retryHeaders, body });
    text = await res.text();
  }

  if (!text.trim()) {
    return {};
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`公网数据库代理返回非 JSON（可能被拦截）：${text.slice(0, 200)}`);
  }
  if (data && data.error) {
    throw new Error(`公网数据库代理错误：${data.error}`);
  }
  return data;
}

const LIST_COLUMNS = [
  "id",
  "part_name",
  "part_type",
  "quantity",
  "note",
  "created_at",
  "updated_at",
];

export async function pingCloudInventory() {
  const data = await apiCall("ping");
  return { ok: data && data.ok === true, version: data?.version ?? "" };
}

export async function ensureCloudInventoryTable() {
  const sql = `CREATE TABLE IF NOT EXISTS \`${REMOTE_TABLE_NAME}\` (
    \`id\` INT AUTO_INCREMENT PRIMARY KEY,
    \`part_name\` VARCHAR(255) NOT NULL,
    \`part_type\` VARCHAR(64) NOT NULL,
    \`quantity\` INT NOT NULL DEFAULT 0,
    \`note\` TEXT,
    \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY \`uniq_part\` (\`part_name\`, \`part_type\`),
    KEY \`idx_type\` (\`part_type\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;
  await apiCall("exec_ddl", { sql });
  return { ok: true };
}

export async function selectAllCloudInventory() {
  const data = await apiCall("select_all", { table: REMOTE_TABLE_NAME, columns: LIST_COLUMNS });
  return Array.isArray(data.rows) ? data.rows : [];
}

export async function selectCloudInventoryByKey(partName, partType) {
  const data = await apiCall("select_where", {
    table: REMOTE_TABLE_NAME,
    column: "part_name",
    value: String(partName),
    limit: 1,
  });
  const rows = Array.isArray(data.rows) ? data.rows : [];
  return rows.find(
    (r) => String(r.part_type ?? "") === String(partType ?? ""),
  ) || null;
}

/**
 * 按 id 精确更新（避开 part_name 单字段 where 会误改同名不同 part_type 行的坑）。
 * 所有 /api/part-inventory/* 写操作都应走这里。
 */
export async function updateCloudInventoryById(id, set) {
  const idStr = String(id ?? "").trim();
  if (!idStr) return 0;
  if (!set || Object.keys(set).length === 0) return 0;
  const data = await apiCall("update_where", {
    table: REMOTE_TABLE_NAME,
    set,
    where_column: "id",
    where_value: idStr,
  });
  return Number(data.updated ?? 0);
}

export async function deleteCloudInventoryWhere(partName, partType) {
  // 由于 update_where 不支持复合 where，先按 part_name 查 id，再按 id 删
  const data = await apiCall("select_where", {
    table: REMOTE_TABLE_NAME,
    column: "part_name",
    value: String(partName),
    limit: 10,
  });
  const rows = Array.isArray(data.rows) ? data.rows : [];
  const target = rows.find(
    (r) => String(r.part_type ?? "") === String(partType ?? ""),
  );
  if (!target) return 0;
  const del = await apiCall("delete_where", {
    table: REMOTE_TABLE_NAME,
    column: "id",
    value: String(target.id),
    limit: 1,
  });
  return Number(del.deleted ?? 0);
}

export async function insertCloudInventoryBatch(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return 0;
  const data = await apiCall("insert_batch", {
    table: REMOTE_TABLE_NAME,
    columns: ["part_name", "part_type", "quantity", "note"],
    rows: rows.map((r) => ({
      part_name: String(r.part_name ?? ""),
      part_type: String(r.part_type ?? ""),
      quantity: Math.max(0, Math.floor(Number(r.quantity) || 0)),
      note: r.note == null ? "" : String(r.note),
    })),
  });
  return Number(data.inserted ?? 0);
}

export function getCloudInventoryEndpoint() {
  return API_BASE_URL;
}
