import { getElectronApi, isElectron } from "./electronApi";
import { readAppCache, writeAppCache } from "./appLocalCache";

export const EXTRA_PART_ITEMS_STORAGE_KEY = "extra_part_list_page_items_v1";

export type ExtraPartItem = {
  id: string;
  title: string;
  qty: number;
  note: string;
  imageDataUrl?: string;
  completed: boolean;
  createdAt: number;
  completedAt?: number;
};

export function isValidExtraPartItem(item: unknown): item is ExtraPartItem {
  if (!item || typeof item !== "object") {
    return false;
  }
  const part = item as Partial<ExtraPartItem>;
  return (
    typeof part.id === "string" &&
    typeof part.title === "string" &&
    typeof part.note === "string" &&
    typeof part.qty === "number" &&
    Number.isFinite(part.qty) &&
    typeof part.completed === "boolean" &&
    typeof part.createdAt === "number" &&
    (typeof part.completedAt === "number" || typeof part.completedAt === "undefined") &&
    (typeof part.imageDataUrl === "string" || typeof part.imageDataUrl === "undefined")
  );
}

export function parseExtraPartItemsRaw(raw: string | null): ExtraPartItem[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(isValidExtraPartItem);
  } catch {
    return [];
  }
}

export async function loadExtraPartItemsFromAppCache(): Promise<ExtraPartItem[]> {
  const raw = await readAppCache(EXTRA_PART_ITEMS_STORAGE_KEY);
  return parseExtraPartItemsRaw(raw);
}

export async function saveExtraPartItemsToAppCache(items: ExtraPartItem[]): Promise<void> {
  await writeAppCache(EXTRA_PART_ITEMS_STORAGE_KEY, JSON.stringify(items));
}

/** 未完成在前，同组内按创建时间倒序（新的在前） */
export function sortExtraPartItems(items: ExtraPartItem[]): ExtraPartItem[] {
  return [...items].sort((a, b) => {
    if (a.completed !== b.completed) {
      return a.completed ? 1 : -1;
    }
    return b.createdAt - a.createdAt;
  });
}

export const EXTRA_PART_ITEMS_DB_PATH = "E:\\my_data\\extra_part_items.db";

export type ExtraPartItemsListResult = {
  success: boolean;
  message: string;
  dbPath?: string;
  items: ExtraPartItem[];
};

export type ExtraPartItemsSaveResult = {
  success: boolean;
  message: string;
  dbPath?: string;
};

export async function listExtraPartItemsFromDb(): Promise<ExtraPartItemsListResult> {
  const api = getElectronApi();
  if (!api?.listExtraPartItems) {
    return { success: false, message: "非 Electron 环境", items: [] };
  }
  const res = await api.listExtraPartItems({ dbPath: EXTRA_PART_ITEMS_DB_PATH });
  return {
    success: Boolean(res.success),
    message: res.message,
    dbPath: res.dbPath,
    items: Array.isArray(res.items) ? (res.items as ExtraPartItem[]) : [],
  };
}

export async function saveAllExtraPartItemsToDb(
  items: ExtraPartItem[],
): Promise<ExtraPartItemsSaveResult> {
  const api = getElectronApi();
  if (!api?.saveAllExtraPartItems) {
    return { success: false, message: "非 Electron 环境" };
  }
  const res = await api.saveAllExtraPartItems({
    dbPath: EXTRA_PART_ITEMS_DB_PATH,
    items,
  });
  return {
    success: Boolean(res.success),
    message: res.message,
    dbPath: res.dbPath,
  };
}

export function extraPartItemsDbAvailable(): boolean {
  return isElectron() && Boolean(getElectronApi()?.listExtraPartItems);
}
