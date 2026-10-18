import { readAppCache } from "./appLocalCache";

export const TODO_TASKS_STORAGE_KEY = "todo_task_page_tasks_v1";

export type TodoTask = {
  id: string;
  title: string;
  note: string;
  imageDataUrl?: string;
  completed: boolean;
  /** 未完成，但等用户确认 */
  awaitingConfirm: boolean;
  createdAt: number;
  completedAt?: number;
};

export function parseTodoTasksRaw(raw: string | null): TodoTask[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.flatMap((item): TodoTask[] => {
      if (!item || typeof item !== "object") {
        return [];
      }
      const task = item as Partial<TodoTask>;
      const ok =
        typeof task.id === "string" &&
        typeof task.title === "string" &&
        typeof task.note === "string" &&
        typeof task.completed === "boolean" &&
        (typeof task.awaitingConfirm === "boolean" || typeof task.awaitingConfirm === "undefined") &&
        typeof task.createdAt === "number" &&
        (typeof task.completedAt === "number" || typeof task.completedAt === "undefined") &&
        (typeof task.imageDataUrl === "string" || typeof task.imageDataUrl === "undefined");
      if (!ok) return [];
      return [{ ...(item as TodoTask), awaitingConfirm: task.awaitingConfirm === true }];
    });
  } catch {
    return [];
  }
}

export async function loadTodoTasksFromAppCache(): Promise<TodoTask[]> {
  const raw = await readAppCache(TODO_TASKS_STORAGE_KEY);
  return parseTodoTasksRaw(raw);
}

/** 未完成在前，同组内按创建时间倒序（新的在前） */
export function sortTodoTasks(tasks: TodoTask[]): TodoTask[] {
  return [...tasks].sort((a, b) => {
    if (a.completed !== b.completed) {
      return a.completed ? 1 : -1;
    }
    return b.createdAt - a.createdAt;
  });
}

/**
 * 供 LLM 上下文：标题、备注节选、是否完成（不含图片 base64，避免撑爆 token）。
 * whenEmpty：omit 时无任务返回 null；short 时返回一行说明。
 */
export function formatTodoTasksForLlmPrompt(
  tasks: TodoTask[],
  whenEmpty: "omit" | "short" = "short",
): string | null {
  if (!tasks.length) {
    if (whenEmpty === "omit") return null;
    return "【待做任务】当前无条目。";
  }
  const sorted = sortTodoTasks(tasks);
  const done = sorted.filter((t) => t.completed).length;
  const take = sorted.slice(0, 60);
  const lines = take.map((t) => {
    const flag = t.completed ? "已完成" : t.awaitingConfirm ? "待确认" : "未完成";
    const note = t.note.trim()
      ? ` | 备注:${t.note.trim().replace(/\s+/g, " ").slice(0, 160)}`
      : "";
    return `- [${flag}] ${t.title}${note}`;
  });
  const extra =
    sorted.length > take.length ? `\n… 另有 ${sorted.length - take.length} 条未列出` : "";
  return [
    `【待做任务】来自应用「待做任务」页：共 ${sorted.length} 项，已完成 ${done} 项。`,
    ...lines,
    extra.trim(),
  ]
    .filter(Boolean)
    .join("\n");
}
