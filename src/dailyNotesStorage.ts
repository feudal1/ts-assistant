import { persistMediumShortLabel, readAppCache, writeAppCache } from "./appLocalCache";
import { mergeWriteIdList, setListBaseline } from "./sharedListWrite";

export const DAILY_NOTES_STORAGE_KEY = "daily-notes.v1";

/** 一般笔记不再分子类；旧数据里的分类会归一成「一般」 */
export const DAILY_NOTE_CATEGORIES = ["一般"] as const;
export type DailyNoteCategory = (typeof DAILY_NOTE_CATEGORIES)[number];

export type DailyNote = {
  id: string;
  title: string;
  category: DailyNoteCategory;
  body: string;
  createdAt: number;
  updatedAt: number;
};

type DailyNotesPayload = {
  version: 1;
  updatedAt: number;
  selectedId: string | null;
  entries: DailyNote[];
};

export function persistDailyNotesLabel(): string {
  return persistMediumShortLabel();
}

export function createDailyNoteId(): string {
  return `daily-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

export function createEmptyDailyNote(
  category: DailyNoteCategory = "一般",
  now = Date.now(),
): DailyNote {
  return {
    id: createDailyNoteId(),
    title: "新笔记",
    category,
    body: "",
    createdAt: now,
    updatedAt: now,
  };
}

function seedNotes(): DailyNote[] {
  const t1 = Date.parse("2026-10-24T14:00:00+08:00") || Date.now();
  const t2 = Date.parse("2026-10-24T14:54:00+08:00") || Date.now();
  return [
    {
      id: "daily-seed-device-roles",
      title: "各设备用途",
      category: "一般",
      body: "平板用来画画，笔记本用来建模，掌机原来写代码，台式机训练模型\n",
      createdAt: t2,
      updatedAt: t2,
    },
    {
      id: "daily-seed-clean-lines",
      title: "画画线条要干净",
      category: "一般",
      body: "笔记页面里添加笔记、画示意图时，线条保持干净利落。\n",
      createdAt: t1,
      updatedAt: t1,
    },
  ];
}

function normalizeCategory(_raw: unknown): DailyNoteCategory {
  return "一般";
}

function isDailyNoteShape(item: unknown): item is Omit<DailyNote, "category"> & { category: string } {
  if (!item || typeof item !== "object") return false;
  const entry = item as Partial<DailyNote>;
  return (
    typeof entry.id === "string" &&
    typeof entry.title === "string" &&
    typeof entry.category === "string" &&
    typeof entry.body === "string" &&
    typeof entry.createdAt === "number" &&
    typeof entry.updatedAt === "number"
  );
}

function coerceDailyNote(item: unknown): DailyNote | null {
  if (!isDailyNoteShape(item)) return null;
  return {
    id: item.id,
    title: item.title,
    category: normalizeCategory(item.category),
    body: item.body,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

export function sortDailyNotes(entries: DailyNote[]): DailyNote[] {
  return [...entries].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function inferDailyTitle(body: string): string {
  const firstLine = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return "无标题笔记";
  return firstLine.replace(/^#+\s*/, "").slice(0, 40) || "无标题笔记";
}

function ensureSeedNotes(entries: DailyNote[]): DailyNote[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  for (const seed of seedNotes()) {
    if (!byId.has(seed.id)) {
      byId.set(seed.id, seed);
    }
  }
  // 若已有同内容「各设备用途」用别的 id，不重复插入标题完全相同且正文相同的
  const deviceTitle = "各设备用途";
  const deviceBodyKey = "平板用来画画";
  const seeds = seedNotes();
  const deviceSeed = seeds[0];
  const hasDevice = [...byId.values()].some(
    (e) => e.id === deviceSeed.id || (e.title === deviceTitle && e.body.includes(deviceBodyKey)),
  );
  if (!hasDevice) byId.set(deviceSeed.id, deviceSeed);
  return sortDailyNotes([...byId.values()]);
}

export async function loadDailyNotesState(): Promise<{
  entries: DailyNote[];
  selectedId: string | null;
}> {
  const raw = await readAppCache(DAILY_NOTES_STORAGE_KEY);
  if (!raw) {
    const entries = seedNotes();
    return { entries, selectedId: entries[0]?.id ?? null };
  }
  try {
    const payload = JSON.parse(raw) as Partial<DailyNotesPayload>;
    const coerced = Array.isArray(payload.entries)
      ? payload.entries.map(coerceDailyNote).filter((e): e is DailyNote => e != null)
      : [];
    const entries = ensureSeedNotes(coerced.length ? coerced : seedNotes());
    const selectedId =
      typeof payload.selectedId === "string" && entries.some((e) => e.id === payload.selectedId)
        ? payload.selectedId
        : entries[0]?.id ?? null;
    setListBaseline(DAILY_NOTES_STORAGE_KEY, entries);
    return { entries, selectedId };
  } catch {
    const entries = seedNotes();
    return { entries, selectedId: entries[0]?.id ?? null };
  }
}

export async function saveDailyNotesState(
  entries: DailyNote[],
  selectedId: string | null,
): Promise<DailyNote[]> {
  return mergeWriteIdList({
    docId: DAILY_NOTES_STORAGE_KEY,
    local: entries,
    read: async () => (await loadDailyNotesState()).entries,
    write: async (merged) => {
      const payload: DailyNotesPayload = {
        version: 1,
        updatedAt: Date.now(),
        selectedId,
        entries: merged,
      };
      await writeAppCache(DAILY_NOTES_STORAGE_KEY, JSON.stringify(payload));
    },
  });
}
