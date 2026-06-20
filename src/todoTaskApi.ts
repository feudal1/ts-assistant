import { getElectronApi, isElectron } from "./electronApi";
import type { TodoTask } from "./todoTaskLlmContext";

export const TODO_TASKS_DB_PATH = "E:\\my_data\\todo_tasks.db";

export type TodoTasksListResult = {
  success: boolean;
  message: string;
  dbPath?: string;
  tasks: TodoTask[];
};

export type TodoTasksSaveResult = {
  success: boolean;
  message: string;
  dbPath?: string;
};

export async function listTodoTasksFromDb(): Promise<TodoTasksListResult> {
  const api = getElectronApi();
  if (!api?.listTodoTasks) {
    return { success: false, message: "非 Electron 环境", tasks: [] };
  }
  const res = await api.listTodoTasks({ dbPath: TODO_TASKS_DB_PATH });
  return {
    success: Boolean(res.success),
    message: res.message,
    dbPath: res.dbPath,
    tasks: Array.isArray(res.tasks) ? (res.tasks as TodoTask[]) : [],
  };
}

export async function saveAllTodoTasksToDb(tasks: TodoTask[]): Promise<TodoTasksSaveResult> {
  const api = getElectronApi();
  if (!api?.saveAllTodoTasks) {
    return { success: false, message: "非 Electron 环境" };
  }
  const res = await api.saveAllTodoTasks({ dbPath: TODO_TASKS_DB_PATH, tasks });
  return {
    success: Boolean(res.success),
    message: res.message,
    dbPath: res.dbPath,
  };
}

export function todoTasksDbAvailable(): boolean {
  return isElectron() && Boolean(getElectronApi()?.listTodoTasks);
}
