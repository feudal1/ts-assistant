import { getManualMaterialPrepApiUrl } from "./chatProxyUrl";
import type {
  ManualPrepDeleteResult,
  ManualPrepEvent,
  ManualPrepEventsResult,
  ManualPrepItem,
  ManualPrepListResult,
  ManualPrepMachineRow,
  ManualPrepMachineSource,
  ManualPrepCapacityMachine,
  ManualPrepCapacityPart,
  ManualPrepCapacityResult,
  ManualPrepMachinesResult,
  ManualPrepThumbnailItem,
  ManualPrepThumbnailsResult,
  ManualPrepUpsertResult,
} from "./manualMaterialPrepTypes";

function resolveBaseUrl(): string {
  return getManualMaterialPrepApiUrl().replace(/\/+$/, "");
}

function normalizeItem(raw: unknown): ManualPrepItem | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const partName = typeof o.partName === "string" ? o.partName.trim() : "";
  if (!partName) return null;
  const id = Number(o.id);
  const thumbRaw = o.thumbnailRecordId;
  const thumbId = thumbRaw == null || thumbRaw === "" ? null : Number(thumbRaw);
  const quantity = Number(o.quantity);
  return {
    id: Number.isFinite(id) ? id : 0,
    partName,
    partType: typeof o.partType === "string" ? o.partType.trim() : "",
    quantity: Number.isFinite(quantity) ? Math.max(0, Math.floor(quantity)) : 0,
    note: typeof o.note === "string" ? o.note : "",
    source: typeof o.source === "string" && o.source.trim() ? o.source.trim() : "manual",
    thumbnailRecordId: Number.isFinite(thumbId) && (thumbId as number) > 0 ? Math.floor(thumbId as number) : null,
    partPath: typeof o.partPath === "string" ? o.partPath : "",
    createdAt: Number(o.createdAt) || 0,
    updatedAt: Number(o.updatedAt) || 0,
  };
}

function normalizeEvent(raw: unknown): ManualPrepEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const partName = typeof o.partName === "string" ? o.partName.trim() : "";
  if (!partName) return null;
  const id = Number(o.id);
  const itemRaw = o.itemId;
  const qtyRaw = o.quantity;
  const deltaRaw = o.delta;
  return {
    id: Number.isFinite(id) ? id : 0,
    itemId: itemRaw == null || itemRaw === "" ? null : Number(itemRaw) || null,
    partName,
    action: typeof o.action === "string" ? o.action : "",
    quantity: qtyRaw == null || qtyRaw === "" ? null : Number(qtyRaw),
    delta: deltaRaw == null || deltaRaw === "" ? null : Number(deltaRaw),
    note: typeof o.note === "string" ? o.note : "",
    source: typeof o.source === "string" ? o.source : "",
    createdAt: Number(o.createdAt) || 0,
  };
}

function normalizeThumb(raw: unknown): ManualPrepThumbnailItem | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const partName = typeof o.partName === "string" ? o.partName.trim() : "";
  if (!partName) return null;
  const thumbRaw = o.thumbnailRecordId;
  const thumbId = thumbRaw == null || thumbRaw === "" ? null : Number(thumbRaw);
  return {
    partName,
    partType: typeof o.partType === "string" ? o.partType.trim() : "",
    partPath: typeof o.partPath === "string" ? o.partPath : "",
    specDimension: typeof o.specDimension === "string" ? o.specDimension : "",
    unfoldedDimension: typeof o.unfoldedDimension === "string" ? o.unfoldedDimension : "",
    hasThumbnail: o.hasThumbnail === true,
    thumbnailRecordId: Number.isFinite(thumbId) && (thumbId as number) > 0 ? Math.floor(thumbId as number) : null,
    source: typeof o.source === "string" ? o.source : "",
  };
}

async function parseJson(res: Response, label: string): Promise<any> {
  const text = await res.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`${label}返回非 JSON（HTTP ${res.status}）：${text.slice(0, 200)}`);
    }
  }
  if (!res.ok) {
    const msg =
      (data && (data.message || data.error)) ||
      `HTTP ${res.status} ${res.statusText || ""}`.trim();
    throw new Error(msg);
  }
  return data;
}

async function getJson<T>(path: string, query?: Record<string, string | number | undefined>): Promise<T> {
  const u = new URL(`${resolveBaseUrl()}${path}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v == null || v === "") continue;
      u.searchParams.set(k, String(v));
    }
  }
  const res = await fetch(u.toString());
  return parseJson(res, "手动备料接口") as Promise<T>;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${resolveBaseUrl()}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body ?? {}),
  });
  return parseJson(res, "手动备料接口") as Promise<T>;
}

export async function listManualPrepItems(): Promise<ManualPrepListResult> {
  try {
    const data = await getJson<{
      success: boolean;
      message: string;
      dbPath?: string;
      items?: unknown;
    }>("");
    const items: ManualPrepItem[] = [];
    if (Array.isArray(data.items)) {
      for (const r of data.items) {
        const it = normalizeItem(r);
        if (it) items.push(it);
      }
    }
    return {
      success: data.success === true,
      message: data.message || (data.success ? "ok" : "加载失败"),
      dbPath: data.dbPath || "",
      items,
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      dbPath: "",
      items: [],
    };
  }
}

export async function listManualPrepEvents(limit = 200): Promise<ManualPrepEventsResult> {
  try {
    const data = await getJson<{
      success: boolean;
      message: string;
      events?: unknown;
    }>("/events", { limit });
    const events: ManualPrepEvent[] = [];
    if (Array.isArray(data.events)) {
      for (const r of data.events) {
        const it = normalizeEvent(r);
        if (it) events.push(it);
      }
    }
    return {
      success: data.success === true,
      message: data.message || "ok",
      events,
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      events: [],
    };
  }
}

export async function listManualPrepThumbnails(options?: {
  keyword?: string;
  limit?: number;
}): Promise<ManualPrepThumbnailsResult> {
  try {
    const data = await getJson<{
      success: boolean;
      message: string;
      items?: unknown;
      total?: number;
    }>("/thumbnails", {
      keyword: options?.keyword,
      limit: options?.limit,
    });
    const items: ManualPrepThumbnailItem[] = [];
    if (Array.isArray(data.items)) {
      for (const r of data.items) {
        const it = normalizeThumb(r);
        if (it) items.push(it);
      }
    }
    return {
      success: data.success === true,
      message: data.message || "ok",
      items,
      total: Number(data.total ?? items.length) || items.length,
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      items: [],
      total: 0,
    };
  }
}

export async function upsertManualPrepItem(input: {
  partName: string;
  partType?: string;
  quantity: number;
  note?: string;
  source?: "manual" | "thumbnail";
  mode?: "add" | "set";
  thumbnailRecordId?: number | null;
  partPath?: string;
}): Promise<ManualPrepUpsertResult> {
  const partName = (input.partName ?? "").trim();
  if (!partName) {
    return { success: false, message: "零件名称不能为空", item: null };
  }
  try {
    const data = await postJson<{
      success: boolean;
      message: string;
      item?: unknown;
    }>("/upsert", {
      partName,
      partType: input.partType ?? "",
      quantity: input.quantity,
      note: input.note ?? "",
      source: input.source ?? "manual",
      mode: input.mode ?? "add",
      thumbnailRecordId: input.thumbnailRecordId ?? null,
      partPath: input.partPath ?? "",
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

export async function setManualPrepQuantity(input: {
  id: number;
  quantity: number;
}): Promise<ManualPrepUpsertResult> {
  try {
    const data = await postJson<{
      success: boolean;
      message: string;
      item?: unknown;
    }>("/set", {
      id: input.id,
      quantity: input.quantity,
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

export async function deleteManualPrepItem(id: number): Promise<ManualPrepDeleteResult> {
  try {
    const data = await postJson<{
      success: boolean;
      message: string;
    }>("/delete", { id });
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

function normalizeMachineSource(raw: unknown): ManualPrepMachineSource | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const assemblyDisplayName =
    typeof o.assemblyDisplayName === "string" ? o.assemblyDisplayName.trim() : "";
  const sectionName = typeof o.sectionName === "string" ? o.sectionName.trim() : "";
  const quantity = Number(o.quantity);
  return {
    exportId: Number(o.exportId) || 0,
    assemblyPath: typeof o.assemblyPath === "string" ? o.assemblyPath : "",
    assemblyDisplayName,
    excelPath: typeof o.excelPath === "string" ? o.excelPath : "",
    sectionName,
    quantity: Number.isFinite(quantity) ? quantity : 0,
    orderFolder: typeof o.orderFolder === "string" && o.orderFolder.trim() ? o.orderFolder : null,
    orderFolderName:
      typeof o.orderFolderName === "string" && o.orderFolderName.trim()
        ? o.orderFolderName
        : null,
  };
}

function normalizeMachineRow(raw: unknown): ManualPrepMachineRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const machineName = typeof o.machineName === "string" ? o.machineName.trim() : "";
  if (!machineName) return null;
  const qty = Number(o.quantityPerMachine);
  const qMin = Number(o.quantityMin);
  const qMax = Number(o.quantityMax);
  const sources: ManualPrepMachineSource[] = [];
  if (Array.isArray(o.sources)) {
    for (const s of o.sources) {
      const src = normalizeMachineSource(s);
      if (src) sources.push(src);
    }
  }
  return {
    machineName,
    quantityPerMachine: Number.isFinite(qty) ? qty : 0,
    quantityMin: Number.isFinite(qMin) ? qMin : 0,
    quantityMax: Number.isFinite(qMax) ? qMax : 0,
    categoryGroup: typeof o.categoryGroup === "string" ? o.categoryGroup : "",
    dimension: typeof o.dimension === "string" ? o.dimension : "",
    sourceCount: Number(o.sourceCount) || sources.length,
    sources,
  };
}

export async function lookupManualPrepMachines(partName: string): Promise<ManualPrepMachinesResult> {
  const name = (partName ?? "").trim();
  if (!name) {
    return {
      success: false,
      message: "缺少零件名称",
      partName: "",
      matchedPartNames: [],
      machines: [],
    };
  }
  try {
    const data = await getJson<{
      success: boolean;
      message: string;
      partName?: string;
      matchedPartNames?: unknown;
      machines?: unknown;
    }>("/machines", { partName: name });
    const machines: ManualPrepMachineRow[] = [];
    if (Array.isArray(data.machines)) {
      for (const r of data.machines) {
        const row = normalizeMachineRow(r);
        if (row) machines.push(row);
      }
    }
    const matchedPartNames = Array.isArray(data.matchedPartNames)
      ? data.matchedPartNames.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : [];
    return {
      success: data.success === true,
      message: data.message || (data.success ? "ok" : "查询失败"),
      partName: typeof data.partName === "string" ? data.partName : name,
      matchedPartNames,
      machines,
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      partName: name,
      matchedPartNames: [],
      machines: [],
    };
  }
}

function normalizeCapacityPart(raw: unknown): ManualPrepCapacityPart | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const partName = typeof o.partName === "string" ? o.partName.trim() : "";
  if (!partName) return null;
  const quantityPerMachine = Number(o.quantityPerMachine);
  const prepQuantity = Number(o.prepQuantity);
  const canMakeCount = Number(o.canMakeCount);
  const shortage = Number(o.shortage);
  return {
    partName,
    categoryGroup: typeof o.categoryGroup === "string" ? o.categoryGroup : "",
    dimension: typeof o.dimension === "string" ? o.dimension : "",
    quantityPerMachine: Number.isFinite(quantityPerMachine) ? quantityPerMachine : 0,
    prepQuantity: Number.isFinite(prepQuantity) ? prepQuantity : 0,
    canMakeCount: Number.isFinite(canMakeCount) ? Math.max(0, Math.floor(canMakeCount)) : 0,
    shortage: Number.isFinite(shortage) ? Math.max(0, shortage) : 0,
  };
}

function normalizeCapacityMachine(raw: unknown): ManualPrepCapacityMachine | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const machineName = typeof o.machineName === "string" ? o.machineName.trim() : "";
  if (!machineName) return null;
  const parts: ManualPrepCapacityPart[] = [];
  if (Array.isArray(o.parts)) {
    for (const p of o.parts) {
      const part = normalizeCapacityPart(p);
      if (part) parts.push(part);
    }
  }
  const orderFolderName = typeof o.orderFolderName === "string" ? o.orderFolderName : "";
  const machineKeyRaw = typeof o.machineKey === "string" ? o.machineKey.trim() : "";
  return {
    machineKey: machineKeyRaw || `${orderFolderName}\0${machineName}`,
    machineName,
    partCount: Number(o.partCount) || parts.length,
    canMakeCount: Math.max(0, Math.floor(Number(o.canMakeCount) || 0)),
    missingPartCount: Math.max(0, Math.floor(Number(o.missingPartCount) || 0)),
    sourceCount: Number(o.sourceCount) || 0,
    assemblyDisplayName: typeof o.assemblyDisplayName === "string" ? o.assemblyDisplayName : "",
    sectionName: typeof o.sectionName === "string" ? o.sectionName : "",
    orderFolderName,
    parts,
  };
}

export async function computeManualPrepCapacity(options?: {
  keyword?: string;
  machineName?: string;
  targetUnits?: number;
  includeAllParts?: boolean;
  syncFromSw?: boolean;
}): Promise<ManualPrepCapacityResult> {
  const targetUnits = Math.max(1, Math.floor(Number(options?.targetUnits) || 1));
  try {
    const data = await getJson<{
      success: boolean;
      message: string;
      dbPath?: string;
      prepDbPath?: string;
      prepItemCount?: number;
      targetUnits?: number;
      makeableMachineCount?: number;
      makeableUnitTotal?: number;
      machines?: unknown;
    }>("/capacity", {
      keyword: options?.keyword,
      machineName: options?.machineName,
      targetUnits,
      includeAllParts: options?.includeAllParts === false ? 0 : 1,
      syncFromSw: options?.syncFromSw === true ? 1 : 0,
    });
    const machines: ManualPrepCapacityMachine[] = [];
    if (Array.isArray(data.machines)) {
      for (const r of data.machines) {
        const row = normalizeCapacityMachine(r);
        if (row) machines.push(row);
      }
    }
    return {
      success: data.success === true,
      message: data.message || (data.success ? "ok" : "计算失败"),
      dbPath: data.dbPath || "",
      prepDbPath: data.prepDbPath || "",
      prepItemCount: Number(data.prepItemCount) || 0,
      targetUnits: Number(data.targetUnits) || targetUnits,
      makeableMachineCount: Number(data.makeableMachineCount) || 0,
      makeableUnitTotal: Number(data.makeableUnitTotal) || 0,
      machines,
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      dbPath: "",
      prepDbPath: "",
      prepItemCount: 0,
      targetUnits,
      makeableMachineCount: 0,
      makeableUnitTotal: 0,
      machines: [],
    };
  }
}

export function getManualPrepStorageLabel(dbPath?: string): string {
  return dbPath ? `本机 SQLite：${dbPath}` : `本机 SQLite（${resolveBaseUrl()}）`;
}
