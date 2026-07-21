// InfinityFree 免费套餐屏蔽外部直连 MySQL（不支持 mysql2 直连），
// 所有读写改走已部署的 PHP 代理（与 C# ApiDbProxyClient 一致）。
const API_BASE_URL =
  (process.env.DB_SYNC_API_BASE_URL || "https://rjbbom.ifree.page/api_db_proxy.php").trim();
const API_AUTH_TOKEN = (process.env.DB_SYNC_API_AUTH_TOKEN || "sw_sync_2026_8f3a").trim();
const REMOTE_TABLE_NAME = "part_drawing_dimensions__part_drawing_dimensions";

const SHEET_METAL_CARBON_DENSITY_KG_PER_MM3 = 7.85 / 1_000_000;
const SHEET_METAL_STAINLESS_DENSITY_KG_PER_MM3 = 7.93 / 1_000_000;

// InfinityFree 会对首次请求返回 JS 挑战页（aes.js），需解出 __test cookie 后重试。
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

async function selectAll(table, { columns, computed } = {}) {
  const extra = { table };
  if (columns && columns.length) extra.columns = columns;
  if (computed && computed.length) extra.computed = computed;
  const data = await apiCall("select_all", extra);
  return Array.isArray(data.rows) ? data.rows : [];
}

/** 列表查询用列（不含 thumbnail_png BLOB，避免响应体过大被截断）。 */
const LIST_COLUMNS = [
  "id",
  "part_name",
  "file_path",
  "part_path",
  "drw_path",
  "category",
  "spec_dimension",
  "unfolded_dimension",
  "surface_area",
  "thickness_mm",
  "is_stainless",
  "material_display",
  "quantity",
  "source",
  "created_at",
  "assembly_path",
  "is_cut",
  "paint_color",
  "is_painted",
];

async function selectWhere(table, column, value, limit = 100) {
  const data = await apiCall("select_where", { table, column, value: String(value), limit });
  return Array.isArray(data.rows) ? data.rows : [];
}

async function updateWhere(table, set, whereColumn, whereValue) {
  const data = await apiCall("update_where", {
    table,
    set,
    where_column: whereColumn,
    where_value: String(whereValue),
  });
  return Number(data.updated ?? 0);
}

async function insertBatch(table, columns, rows) {
  const data = await apiCall("insert_batch", { table, columns, rows });
  return Number(data.inserted ?? 0);
}

function hexToBuffer(hex) {
  const s = String(hex ?? "").trim();
  if (!s) return null;
  try {
    const buf = Buffer.from(s, "hex");
    return buf.length > 0 ? buf : null;
  } catch {
    return null;
  }
}

function formatSheetMetalMassKgDisplay(options) {
  const quantity = Math.max(1, Math.floor(options.quantity || 1));
  const thicknessMm = options.thicknessMm ?? 0;
  const surfaceArea = options.surfaceArea ?? 0;
  if (quantity <= 0 || thicknessMm <= 0 || surfaceArea <= 0) {
    return "";
  }
  const density = options.isStainless
    ? SHEET_METAL_STAINLESS_DENSITY_KG_PER_MM3
    : SHEET_METAL_CARBON_DENSITY_KG_PER_MM3;
  const totalKg = quantity * thicknessMm * surfaceArea * density;
  return totalKg > 0 ? totalKg.toFixed(2) : "";
}

/** @param {Record<string, any>} row 代理返回的 JSON 行（列名到值） */
function mapPartDrawingRow(row) {
  const quantity =
    row.quantity == null || row.quantity === ""
      ? 1
      : Math.max(1, Math.floor(Number(row.quantity) || 1));
  const surfaceArea =
    row.surface_area == null || row.surface_area === "" ? null : Number(row.surface_area);
  const thicknessMm =
    row.thickness_mm == null || row.thickness_mm === "" ? null : Number(row.thickness_mm);
  const isStainless = Number(row.is_stainless ?? 0) !== 0;
  const isCut = Number(row.is_cut ?? 0) !== 0;
  const pngHex = row.thumbnail_png == null ? "" : String(row.thumbnail_png);
  const hasThumbnail =
    row.has_thumbnail_png != null ? Number(row.has_thumbnail_png) !== 0 : pngHex.length > 0;
  const isPainted = Number(row.is_painted ?? 0) !== 0;
  const paintColor = row.paint_color == null ? "" : String(row.paint_color);
  const materialDisplay = row.material_display == null ? "" : String(row.material_display);
  return {
    id: Number(row.id),
    partName: String(row.part_name ?? ""),
    filePath: String(row.file_path ?? ""),
    partPath: row.part_path == null ? "" : String(row.part_path),
    drwPath: row.drw_path == null ? "" : String(row.drw_path),
    category: String(row.category ?? ""),
    specDimension: String(row.spec_dimension ?? ""),
    unfoldedDimension: String(row.unfolded_dimension ?? ""),
    surfaceArea,
    thicknessMm:
      thicknessMm != null && Number.isFinite(thicknessMm) && thicknessMm > 0 ? thicknessMm : null,
    isStainless,
    materialDisplay,
    massKg: formatSheetMetalMassKgDisplay({
      quantity,
      thicknessMm: thicknessMm != null && Number.isFinite(thicknessMm) ? thicknessMm : null,
      surfaceArea: surfaceArea != null && Number.isFinite(surfaceArea) ? surfaceArea : null,
      isStainless,
    }),
    source: String(row.source ?? ""),
    createdAt: String(row.created_at ?? ""),
    quantity,
    isCut,
    hasThumbnail,
    isPainted,
    paintColor,
    assemblyPath: row.assembly_path == null ? "" : String(row.assembly_path),
  };
}

function rowMatchesSearch(row, pat) {
  const fields = [
    "part_name",
    "file_path",
    "part_path",
    "category",
    "spec_dimension",
    "unfolded_dimension",
    "source",
    "material_display",
    "assembly_path",
    "paint_color",
  ];
  return fields.some((f) => String(row[f] ?? "").toLowerCase().includes(pat));
}

export async function queryPartDrawingDimensionsMysql({ search, limit, dbPath }) {
  const rows = await selectAll(REMOTE_TABLE_NAME, {
    columns: LIST_COLUMNS,
    computed: ["thumbnail_png"],
  });
  const limitNum = Math.min(Math.max(Number(limit) || 500, 1), 5000);
  const rawSearch = String(search ?? "").trim().toLowerCase();
  let filtered = rawSearch ? rows.filter((r) => rowMatchesSearch(r, rawSearch)) : rows;
  filtered = filtered.slice().sort((a, b) => {
    const ca = String(a.created_at ?? "");
    const cb = String(b.created_at ?? "");
    if (ca !== cb) return ca < cb ? 1 : -1;
    return Number(b.id) - Number(a.id);
  });
  filtered = filtered.slice(0, limitNum);
  const mapped = filtered.map(mapPartDrawingRow);
  return {
    success: true,
    message: mapped.length > 0 ? `共 ${mapped.length} 条` : "尚无出图尺寸记录",
    dbPath,
    rows: mapped,
  };
}

export async function updatePartDrawingDimensionIsCutMysql({ id, isCut, dbPath }) {
  const recordId = Math.floor(Number(id) || 0);
  if (recordId <= 0) {
    return { success: false, message: "记录 id 无效" };
  }
  const updated = await updateWhere(
    REMOTE_TABLE_NAME,
    { is_cut: isCut ? 1 : 0 },
    "id",
    recordId,
  );
  if (updated <= 0) {
    return { success: false, message: `未找到 id=${recordId} 的出图尺寸记录` };
  }
  return {
    success: true,
    message: `已更新 #${recordId} 是否已切割为 ${isCut ? "是" : "否"}`,
  };
}

export async function readPartDrawingDimensionThumbnailPngMysql(id, dbPath) {
  const recordId = Math.floor(Number(id) || 0);
  if (recordId <= 0) {
    return null;
  }
  const rows = await selectWhere(REMOTE_TABLE_NAME, "id", recordId, 1);
  if (!rows.length) {
    return null;
  }
  const raw = rows[0]?.thumbnail_png;
  if (!raw) {
    return null;
  }
  const asStr = String(raw).trim();
  if (/^https?:\/\//i.test(asStr)) {
    const res = await fetch(asStr, { method: "GET" });
    if (!res.ok) return null;
    const ab = await res.arrayBuffer();
    return ab && ab.byteLength > 0 ? Buffer.from(ab) : null;
  }
  return hexToBuffer(asStr);
}

export async function readPartDrawingDimensionFilePathMysql(id, dbPath) {
  const recordId = Math.floor(Number(id) || 0);
  if (recordId <= 0) {
    return null;
  }
  const rows = await selectWhere(REMOTE_TABLE_NAME, "id", recordId, 1);
  if (!rows.length) {
    return null;
  }
  return String(rows[0]?.file_path ?? "");
}

export async function readPartDrawingDimensionThumbnailPngByPartNameMysql(options) {
  const partName = String(options?.partName ?? "").trim();
  const partPath = String(options?.partPath ?? "").trim();
  if (!partName && !partPath) return null;

  let rows = [];
  if (partPath) {
    rows = await selectWhere(REMOTE_TABLE_NAME, "part_path", partPath, 20);
  }
  if (!rows.length && partName) {
    rows = await selectWhere(REMOTE_TABLE_NAME, "part_name", partName, 20);
  }
  if (!rows.length) return null;

  rows = rows
    .filter((r) => r.thumbnail_png)
    .sort((a, b) => {
      const ca = String(a.updated_at ?? a.created_at ?? "");
      const cb = String(b.updated_at ?? b.created_at ?? "");
      if (ca !== cb) return ca < cb ? 1 : -1;
      return Number(b.id) - Number(a.id);
    });
  if (!rows.length) return null;

  const buf = hexToBuffer(rows[0].thumbnail_png);
  if (!buf) return null;
  return { id: Number(rows[0].id), png: buf };
}

export async function hasPartDrawingDimensionThumbnailsByNamesMysql(options) {
  const partNames = Array.isArray(options?.partNames)
    ? options.partNames.map((n) => String(n || "").trim()).filter(Boolean)
    : [];
  /** @type {Map<string, { id: number }>} */
  const out = new Map();
  if (!partNames.length) return out;

  const rows = await selectAll(REMOTE_TABLE_NAME, {
    columns: ["id", "part_name"],
    computed: ["thumbnail_png"],
  });
  const byNameLower = new Map();
  for (const row of rows) {
    if (!row.has_thumbnail_png || Number(row.has_thumbnail_png) === 0) continue;
    const key = String(row.part_name ?? "").trim().toLowerCase();
    if (!key) continue;
    if (!byNameLower.has(key)) {
      byNameLower.set(key, { id: Number(row.id) });
    }
  }
  for (const name of partNames) {
    const hit = byNameLower.get(name.toLowerCase());
    if (hit) {
      out.set(name, hit);
    }
  }
  return out;
}
