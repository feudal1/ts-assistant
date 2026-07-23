import { getPartInventoryApiUrl } from "./chatProxyUrl";
import type {
  PartInventoryAdjust,
  PartInventoryAdjustResult,
  PartInventoryDeleteResult,
  PartInventoryItem,
  PartInventoryListResult,
  PartInventoryUpsertResult,
} from "./partInventoryTypes";

/** 浏览器端：库存统一走 chat-proxy → 公网 MySQL（InfinityFree）。 */

function resolveBaseUrl(): string {
  const explicit = String(import.meta.env.VITE_PART_INVENTORY_API_URL ?? "").trim();
  if (explicit) {
    return explicit.replace(/\/+$/, "");
  }
  return getPartInventoryApiUrl().replace(/\/+$/, "");
}

function normalizeItem(raw: unknown): PartInventoryItem | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const partName = typeof o.partName === "string" ? o.partName.trim() : "";
  if (!partName) return null;
  const partType = typeof o.partType === "string" ? o.partType.trim() : "";
  const quantity = Number(o.quantity);
  const now = Date.now();
  return {
    id:
      typeof o.id === "string" && o.id
        ? o.id
        : `${partType || "其他"}::${partName}`.toLowerCase(),
    partName,
    partType: partType || "其他",
    quantity: Number.isFinite(quantity) ? Math.max(0, Math.floor(quantity)) : 0,
    note: typeof o.note === "string" ? o.note : "",
    updatedAt:
      typeof o.updatedAt === "number" && Number.isFinite(o.updatedAt)
        ? o.updatedAt
        : now,
    createdAt:
      typeof o.createdAt === "number" && Number.isFinite(o.createdAt)
        ? o.createdAt
        : now,
  };
}

function normalizeItemList(raw: unknown): PartInventoryItem[] {
  if (!Array.isArray(raw)) return [];
  const out: PartInventoryItem[] = [];
  for (const r of raw) {
    const it = normalizeItem(r);
    if (it) out.push(it);
  }
  return out;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const url = `${resolveBaseUrl()}${path}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body ?? {}),
  });
  const text = await res.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(
        `零件库存接口返回非 JSON（HTTP ${res.status}）：${text.slice(0, 200)}`,
      );
    }
  }
  if (!res.ok) {
    const msg =
      (data && (data.message || data.error)) ||
      `HTTP ${res.status} ${res.statusText || ""}`.trim();
    throw new Error(msg);
  }
  return data as T;
}

async function getJson<T>(path: string): Promise<T> {
  const url = `${resolveBaseUrl()}${path}`;
  const res = await fetch(url, { method: "GET" });
  const text = await res.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(
        `零件库存接口返回非 JSON（HTTP ${res.status}）：${text.slice(0, 200)}`,
      );
    }
  }
  if (!res.ok) {
    const msg =
      (data && (data.message || data.error)) ||
      `HTTP ${res.status} ${res.statusText || ""}`.trim();
    throw new Error(msg);
  }
  return data as T;
}

/** 健康检查：测试公网 MySQL 是否可达（chat-proxy → PHP → MySQL） */
export async function pingCloudInventory(): Promise<{
  success: boolean;
  message: string;
  endpoint: string;
  table: string;
}> {
  try {
    const data = await getJson<{
      success: boolean;
      message: string;
      endpoint: string;
      table: string;
    }>("/ping");
    return {
      success: data.success === true,
      message: data.message || (data.success ? "公网 MySQL 可达" : "公网 MySQL 不可达"),
      endpoint: data.endpoint || "",
      table: data.table || "",
    };
  } catch (e) {
    const base = resolveBaseUrl();
    let hint =
      "（chat-proxy 未响应或 Vite 代理未转发 /api/part-inventory/*；" +
      "请确认 chat-proxy 已启动，或 vite.config.ts 中已加 part-inventory 代理，t.ps1 需重启）";
    if (base) {
      hint = `（请求 ${base}/ping 失败：` + (e instanceof Error ? e.message : String(e)) + "）";
    }
    return {
      success: false,
      message: `公网 MySQL 不可达 ${hint}`,
      endpoint: base,
      table: "",
    };
  }
}

/** 确保公网表存在（首次访问时调用一次） */
export async function ensureCloudInventoryTable(): Promise<{
  success: boolean;
  message: string;
  endpoint: string;
  table: string;
}> {
  try {
    const data = await postJson<{
      success: boolean;
      message: string;
      endpoint: string;
      table: string;
    }>("/ensure-table", {});
    return {
      success: data.success === true,
      message: data.message || "ok",
      endpoint: data.endpoint || "",
      table: data.table || "",
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      endpoint: "",
      table: "",
    };
  }
}

export async function listPartInventoryItems(): Promise<PartInventoryListResult> {
  try {
    const data = await getJson<{
      success: boolean;
      message: string;
      items: unknown;
      updatedAt: number | null;
      endpoint: string;
      table: string;
    }>("/");
    return {
      success: data.success === true,
      message: data.message || (data.success ? "ok" : "加载失败"),
      items: normalizeItemList(data.items),
      updatedAt: data.updatedAt ?? null,
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      items: [],
      updatedAt: null,
    };
  }
}

export async function upsertPartInventoryItem(input: {
  partName: string;
  partType: string;
  quantity: number;
  note?: string;
}): Promise<PartInventoryUpsertResult> {
  const partName = (input.partName ?? "").trim();
  const partType = (input.partType ?? "").trim() || "其他";
  if (!partName) {
    return { success: false, message: "零件名称不能为空", item: null };
  }
  const quantity = Math.max(0, Math.floor(Number(input.quantity) || 0));
  try {
    const data = await postJson<{
      success: boolean;
      message: string;
      item: unknown;
    }>("/upsert", {
      partName,
      partType,
      quantity,
      note: input.note ?? "",
    });
    return {
      success: data.success === true,
      message: data.message || (data.success ? "ok" : "写入失败"),
      item: normalizeItem(data.item),
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      item: null,
    };
  }
}

export async function adjustPartInventoryItems(
  adjusts: PartInventoryAdjust[],
): Promise<PartInventoryAdjustResult> {
  if (!Array.isArray(adjusts) || adjusts.length === 0) {
    return { success: false, message: "无任何调整项", affected: 0, items: [] };
  }
  try {
    const data = await postJson<{
      success: boolean;
      message: string;
      affected: number;
      items: unknown;
    }>("/adjust", {
      adjusts: adjusts.map((a) => ({
        partName: (a.partName ?? "").trim(),
        partType: (a.partType ?? "").trim() || "其他",
        delta: Math.floor(Number(a.delta) || 0),
        note: a.note ?? "",
      })),
    });
    return {
      success: data.success === true,
      message: data.message || (data.success ? "ok" : "调整失败"),
      affected: Number(data.affected ?? 0),
      items: normalizeItemList(data.items),
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      affected: 0,
      items: [],
    };
  }
}

/** 直接设置数量（库存页内联修改） */
export async function setPartInventoryItemQuantity(input: {
  id: string;
  quantity: number;
}): Promise<PartInventoryUpsertResult> {
  const id = (input.id ?? "").trim();
  if (!id) {
    return { success: false, message: "缺少 id", item: null };
  }
  // id 是 partType::partName 复合键（toLowerCase）；反解出 partName + partType
  const sepIdx = id.indexOf("::");
  if (sepIdx < 0) {
    return { success: false, message: "id 格式不合法", item: null };
  }
  const partType = id.slice(0, sepIdx);
  const partName = id.slice(sepIdx + 2);
  if (!partName) {
    return { success: false, message: "id 缺少 partName", item: null };
  }
  const quantity = Math.max(0, Math.floor(Number(input.quantity) || 0));
  try {
    const data = await postJson<{
      success: boolean;
      message: string;
      item: unknown;
    }>("/set", {
      partName,
      partType,
      quantity,
    });
    return {
      success: data.success === true,
      message: data.message || (data.success ? "ok" : "修改失败"),
      item: normalizeItem(data.item),
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      item: null,
    };
  }
}

export async function deletePartInventoryItem(id: string): Promise<PartInventoryDeleteResult> {
  const trimmed = (id ?? "").trim();
  if (!trimmed) {
    return { success: false, message: "缺少 id" };
  }
  const sepIdx = trimmed.indexOf("::");
  if (sepIdx < 0) {
    return { success: false, message: "id 格式不合法" };
  }
  const partType = trimmed.slice(0, sepIdx);
  const partName = trimmed.slice(sepIdx + 2);
  if (!partName) {
    return { success: false, message: "id 缺少 partName" };
  }
  try {
    const data = await postJson<{
      success: boolean;
      message: string;
    }>("/delete", { partName, partType });
    return {
      success: data.success === true,
      message: data.message || (data.success ? "已删除" : "删除失败"),
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
    };
  }
}

export function getPartInventoryStorageLabel(): string {
  return `公网 MySQL（chat-proxy → ${resolveBaseUrl() || "未配置"}）`;
}
