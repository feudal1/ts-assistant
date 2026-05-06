import { readAppCache } from "./appLocalCache";

export const TODO_TASKS_STORAGE_KEY = "todo_task_page_tasks_v1";

export type TodoTask = {
  id: string;
  title: string;
  note: string;
  imageDataUrl?: string;
  completed: boolean;
  createdAt: number;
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
    return parsed.filter((item): item is TodoTask => {
      if (!item || typeof item !== "object") {
        return false;
      }
      const task = item as Partial<TodoTask>;
      return (
        typeof task.id === "string" &&
        typeof task.title === "string" &&
        typeof task.note === "string" &&
        typeof task.completed === "boolean" &&
        typeof task.createdAt === "number" &&
        (typeof task.imageDataUrl === "string" || typeof task.imageDataUrl === "undefined")
      );
    });
  } catch {
    return [];
  }
}

export async function loadTodoTasksFromAppCache(): Promise<TodoTask[]> {
  const raw = await readAppCache(TODO_TASKS_STORAGE_KEY);
  return parseTodoTasksRaw(raw);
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
  const done = tasks.filter((t) => t.completed).length;
  const take = tasks.slice(0, 60);
  const lines = take.map((t) => {
    const flag = t.completed ? "已完成" : "未完成";
    const note = t.note.trim()
      ? ` | 备注:${t.note.trim().replace(/\s+/g, " ").slice(0, 160)}`
      : "";
    return `- [${flag}] ${t.title}${note}`;
  });
  const extra =
    tasks.length > take.length ? `\n… 另有 ${tasks.length - take.length} 条未列出` : "";
  return [
    `【待做任务】来自应用「待做任务」页：共 ${tasks.length} 项，已完成 ${done} 项。`,
    ...lines,
    extra.trim(),
  ]
    .filter(Boolean)
    .join("\n");
}
