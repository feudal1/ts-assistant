import { persistMediumShortLabel, readAppCache, writeAppCache } from "./appLocalCache";
import { mergeWriteIdList, setListBaseline } from "./sharedListWrite";
import firstDiaryMarkdown from "./diaryFirst.md?raw";

export const DIARY_STORAGE_KEY = "diary-entries.v1";
export const FIRST_DIARY_ID = "diary-2026-08-26-itercad";

export type DiaryEntry = {
  id: string;
  title: string;
  date: string;
  markdown: string;
  createdAt: number;
  updatedAt: number;
};

type DiaryCachePayload = {
  version: 1;
  updatedAt: number;
  selectedId: string | null;
  entries: DiaryEntry[];
};

export function persistDiaryLabel(): string {
  return persistMediumShortLabel();
}

export function todayDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function createDiaryId(): string {
  return `diary-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

export function inferDiaryTitle(markdown: string): string {
  const heading = markdown.match(/^#{1,3}\s+(.+)$/m);
  if (heading?.[1]) {
    return heading[1]
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*_`]+/g, "")
      .trim()
      .slice(0, 80);
  }
  const firstLine = markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) {
    return "无标题日记";
  }
  return firstLine
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`>#]+/g, "")
    .trim()
    .slice(0, 40) || "无标题日记";
}

export function createEmptyDiary(now = Date.now()): DiaryEntry {
  return {
    id: createDiaryId(),
    title: "新日记",
    date: todayDateKey(new Date(now)),
    markdown: "",
    createdAt: now,
    updatedAt: now,
  };
}

export function createFirstDiary(): DiaryEntry {
  const createdAt = Date.parse("2026-08-26T15:40:00+08:00") || Date.now();
  return {
    id: FIRST_DIARY_ID,
    title: "AI 进入建模环境：IterCAD 与 Embodied CAD",
    date: "2026-08-26",
    markdown: firstDiaryMarkdown.replace(/^\uFEFF/, "").trimEnd() + "\n",
    createdAt,
    updatedAt: createdAt,
  };
}

function isDiaryEntry(item: unknown): item is DiaryEntry {
  if (!item || typeof item !== "object") {
    return false;
  }
  const entry = item as Partial<DiaryEntry>;
  return (
    typeof entry.id === "string" &&
    typeof entry.title === "string" &&
    typeof entry.date === "string" &&
    typeof entry.markdown === "string" &&
    typeof entry.createdAt === "number" &&
    typeof entry.updatedAt === "number"
  );
}

export function sortDiaryEntries(entries: DiaryEntry[]): DiaryEntry[] {
  return [...entries].sort((a, b) => {
    if (a.date !== b.date) {
      return b.date.localeCompare(a.date);
    }
    return b.updatedAt - a.updatedAt;
  });
}

export async function loadDiaryState(): Promise<{
  entries: DiaryEntry[];
  selectedId: string | null;
}> {
  const raw = await readAppCache(DIARY_STORAGE_KEY);
  if (!raw) {
    const first = createFirstDiary();
    return { entries: [first], selectedId: first.id };
  }
  try {
    const payload = JSON.parse(raw) as Partial<DiaryCachePayload>;
    const entries = Array.isArray(payload.entries) ? payload.entries.filter(isDiaryEntry) : [];
    if (entries.length === 0) {
      const first = createFirstDiary();
      return { entries: [first], selectedId: first.id };
    }
    const selectedId =
      typeof payload.selectedId === "string" && entries.some((e) => e.id === payload.selectedId)
        ? payload.selectedId
        : entries[0]?.id ?? null;
    setListBaseline(DIARY_STORAGE_KEY, entries);
    return { entries, selectedId };
  } catch {
    const first = createFirstDiary();
    return { entries: [first], selectedId: first.id };
  }
}

export async function saveDiaryState(
  entries: DiaryEntry[],
  selectedId: string | null,
): Promise<DiaryEntry[]> {
  return mergeWriteIdList({
    docId: DIARY_STORAGE_KEY,
    local: entries,
    read: async () => (await loadDiaryState()).entries,
    write: async (merged) => {
      const payload: DiaryCachePayload = {
        version: 1,
        updatedAt: Date.now(),
        selectedId,
        entries: merged,
      };
      await writeAppCache(DIARY_STORAGE_KEY, JSON.stringify(payload));
    },
  });
}
