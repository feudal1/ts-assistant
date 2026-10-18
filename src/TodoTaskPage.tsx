import { ClipboardEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { fileToDataUrl } from "./clipboardImage";
import { persistMediumShortLabel, writeAppCache } from "./appLocalCache";
import {
  TODO_TASKS_STORAGE_KEY,
  type TodoTask,
  loadTodoTasksFromAppCache,
  sortTodoTasks,
} from "./todoTaskLlmContext";
import {
  listTodoTasksFromDb,
  saveAllTodoTasksToDb,
  todoTasksDbAvailable,
} from "./todoTaskApi";
import { onDocChanged } from "./docBus";
import { putDocCas, rememberDocRev } from "./docCasClient";
import { mergeTodoPayloads } from "./docMerge";
import { dirtyAndDeleted, setListBaseline } from "./sharedListWrite";

const TODO_API_URL = import.meta.env.VITE_TODO_API_URL?.trim() ?? "";
const AUTO_SYNC_DEBOUNCE_MS = 1000;
const TODO_SEED_FLAG = "todo_task_seed_20261017_v1";

const SEEDED_TODO_TASKS: Omit<TodoTask, "createdAt">[] = [
  {
    id: "seed-20261017-lift",
    title: "Feudal3D：画一个可模拟的升降台",
    note: "要有机械结构，并且能做运动模拟。",
    completed: false,
    awaitingConfirm: false,
  },
  {
    id: "seed-20261017-motor",
    title: "Feudal3D：给零件加电机",
    note: "增加电机功能，可以把一个零件绑到固定的旋转变量上。",
    completed: false,
    awaitingConfirm: false,
  },
  {
    id: "seed-20261017-drone-repo",
    title: "寻找 GitHub 自动寻路无人机开源项目",
    note: "在 GitHub 上找无人机开源项目，重点是能自动寻路的。",
    completed: false,
    awaitingConfirm: false,
  },
  {
    id: "seed-20261017-drone-course",
    title: "AI 讲寻路无人机设计课（20 节）",
    note: "让 AI 讲寻路无人机设计课，共 20 节，每节 10 分钟。",
    completed: false,
    awaitingConfirm: false,
  },
  {
    id: "seed-20261017-l4d2-cat",
    title: "求生之路2：做猫猫 Mod",
    note: "给求生之路 2 做猫猫 mod。",
    completed: false,
    awaitingConfirm: false,
  },
];

/** 只并入一次。之后删掉的任务不会再被加回来。 */
function mergeSeededTodoTasks(tasks: TodoTask[]): TodoTask[] {
  try {
    if (localStorage.getItem(TODO_SEED_FLAG) === "1") return tasks;
  } catch {
    return tasks;
  }
  const ids = new Set(tasks.map((task) => task.id));
  const titles = new Set(tasks.map((task) => task.title.trim()));
  const now = Date.now();
  const extra = SEEDED_TODO_TASKS.filter(
    (task) => !ids.has(task.id) && !titles.has(task.title.trim()),
  ).map((task, index) => ({
    ...task,
    createdAt: now + (SEEDED_TODO_TASKS.length - index),
  }));
  try {
    localStorage.setItem(TODO_SEED_FLAG, "1");
  } catch {
    return tasks;
  }
  return extra.length > 0 ? [...extra, ...tasks] : tasks;
}

type TodoCachePayload = {
  version: 1;
  updatedAt: number;
  tasks: TodoTask[];
};

function getTodoApiUrl(): string {
  if (TODO_API_URL) {
    return TODO_API_URL;
  }
  const chatApiUrl = import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";
  if (chatApiUrl) {
    return chatApiUrl.replace(/\/api\/chat$/i, "/api/todo");
  }
  if (typeof window !== "undefined" && (window.location.protocol === "http:" || window.location.protocol === "https:")) {
    return `${window.location.origin}/api/todo`;
  }
  return "";
}

function isValidTodoTask(item: unknown): item is TodoTask {
  if (!item || typeof item !== "object") {
    return false;
  }
  const task = item as Partial<TodoTask>;
  return (
    typeof task.id === "string" &&
    typeof task.title === "string" &&
    typeof task.note === "string" &&
    typeof task.completed === "boolean" &&
    (typeof task.awaitingConfirm === "boolean" || typeof task.awaitingConfirm === "undefined") &&
    typeof task.createdAt === "number" &&
    (typeof task.completedAt === "number" || typeof task.completedAt === "undefined") &&
    (typeof task.imageDataUrl === "string" || typeof task.imageDataUrl === "undefined")
  );
}

async function loadRemoteTodoTasks(todoApiUrl: string): Promise<TodoTask[]> {
  const res = await fetch(todoApiUrl);
  const text = await res.text();
  if (!res.ok) {
    throw new Error(text || `HTTP ${res.status}`);
  }
  const payload = JSON.parse(text) as TodoCachePayload & { rev?: number };
  if (!Array.isArray(payload.tasks)) {
    throw new Error("返回数据格式无效");
  }
  rememberDocRev("todo", payload.rev);
  return payload.tasks.filter(isValidTodoTask).map((task) => ({
    ...task,
    awaitingConfirm: task.awaitingConfirm === true,
  }));
}

export default function TodoTaskPage() {
  const [tasks, setTasks] = useState<TodoTask[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [imageDataUrl, setImageDataUrl] = useState<string | undefined>(undefined);
  const [imageName, setImageName] = useState("");
  const [isReadingImage, setIsReadingImage] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [storageStatus, setStorageStatus] = useState(
    () => `加载中…（${persistMediumShortLabel()}）`,
  );
  const todoApiUrl = getTodoApiUrl();
  const useDb = todoTasksDbAvailable();
  const skipRemoteSave = useRef(false);
  const baselined = useRef(false);

  const completedCount = useMemo(
    () => tasks.filter((task) => task.completed).length,
    [tasks],
  );

  const sortedTasks = useMemo(() => {
    const sorted = sortTodoTasks(tasks);
    let pendingSeq = 0;
    return sorted.map((task) => ({
      task,
      pendingIndex: task.completed ? null : ++pendingSeq,
    }));
  }, [tasks]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        if (useDb) {
          const dbRes = await listTodoTasksFromDb();
          if (cancelled) return;
          if (dbRes.success && dbRes.tasks.length > 0) {
            setTasks(mergeSeededTodoTasks(dbRes.tasks));
            setStorageStatus(`已从数据库加载（${dbRes.tasks.length} 项）`);
            setHydrated(true);
            return;
          }

          const legacy = await loadTodoTasksFromAppCache();
          let merged = legacy;
          if (todoApiUrl) {
            try {
              const remote = await loadRemoteTodoTasks(todoApiUrl);
              if (remote.length > 0) {
                merged = remote;
              }
            } catch {
              /* 忽略远程失败，用本地 legacy */
            }
          }
          if (merged.length > 0) {
            await saveAllTodoTasksToDb(merged);
            setTasks(merged);
            setStorageStatus(`已从旧缓存迁移到数据库（${merged.length} 项）`);
          } else {
            setStorageStatus("数据库为空，可新建任务");
          }
          setHydrated(true);
          return;
        }

        let local = mergeSeededTodoTasks(await loadTodoTasksFromAppCache());
        if (todoApiUrl) {
          try {
            const remote = await loadRemoteTodoTasks(todoApiUrl);
            if (remote.length > local.length) local = remote;
          } catch {
            /* 远程没有时保持本地列表 */
          }
        }
        if (cancelled) return;
        setTasks(local);
        setStorageStatus(
          local.length > 0
            ? `已加载 ${local.length} 项`
            : `已从 ${persistMediumShortLabel()} 加载`,
        );
        setHydrated(true);
      } catch (error) {
        if (!cancelled) {
          setStorageStatus(`加载失败：${error instanceof Error ? error.message : String(error)}`);
          setHydrated(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [todoApiUrl, useDb]);

  useEffect(() => {
    if (!hydrated || baselined.current) return;
    baselined.current = true;
    setListBaseline("todo", tasks);
  }, [hydrated, tasks]);

  useEffect(() => {
    if (!todoApiUrl) return;
    return onDocChanged((id) => {
      if (id !== "todo") return;
      void (async () => {
        try {
          const remote = await loadRemoteTodoTasks(todoApiUrl);
          setListBaseline("todo", remote);
          skipRemoteSave.current = true;
          setTasks(remote);
          if (useDb) await saveAllTodoTasksToDb(remote);
          else await writeAppCache(TODO_TASKS_STORAGE_KEY, JSON.stringify(remote));
        } catch {
          /* 其它窗口通知时拉失败则保持当前 */
        }
      })();
    });
  }, [todoApiUrl, useDb]);

  useEffect(() => {
    if (!hydrated) return;
    if (skipRemoteSave.current) {
      skipRemoteSave.current = false;
      return;
    }

    const timer = window.setTimeout(async () => {
      try {
        if (useDb) {
          const res = await saveAllTodoTasksToDb(tasks);
          if (!res.success) {
            throw new Error(res.message);
          }
          setStorageStatus(`已保存到数据库（${new Date().toLocaleTimeString()}）`);
        } else {
          await writeAppCache(TODO_TASKS_STORAGE_KEY, JSON.stringify(tasks));
          setStorageStatus(`已写入 ${persistMediumShortLabel()}（${new Date().toLocaleTimeString()}）`);
        }

        if (todoApiUrl) {
          const result = await putDocCas(
            "todo",
            todoApiUrl,
            { version: 1, updatedAt: Date.now(), tasks } as TodoCachePayload & Record<string, unknown>,
            (local, remote) => {
              const localTasks = (local.tasks as TodoTask[] | undefined) ?? [];
              const { dirty, deleted } = dirtyAndDeleted("todo", localTasks);
              const merged = mergeTodoPayloads(local, remote, dirty);
              const tasksMerged = ((merged.tasks as TodoTask[] | undefined) ?? []).filter(
                (task) => !deleted.has(task.id),
              );
              return { ...merged, tasks: tasksMerged } as TodoCachePayload & Record<string, unknown>;
            },
          );
          const applied = (result.applied.tasks as TodoTask[] | undefined) ?? tasks;
          setListBaseline("todo", applied);
          if (JSON.stringify(applied) !== JSON.stringify(tasks)) {
            skipRemoteSave.current = true;
            setTasks(applied);
            if (useDb) await saveAllTodoTasksToDb(applied);
            else await writeAppCache(TODO_TASKS_STORAGE_KEY, JSON.stringify(applied));
          }
          setStorageStatus((prev) => `${prev}；已同步项目文件`);
        }
      } catch (error) {
        setStorageStatus(`保存失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }, AUTO_SYNC_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [tasks, hydrated, todoApiUrl, useDb]);

  useEffect(() => {
    if (!showCreateModal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowCreateModal(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showCreateModal]);

  async function handleImagePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const imageItem = Array.from(event.clipboardData.items).find((item) =>
      item.type.startsWith("image/"),
    );
    if (!imageItem) {
      return;
    }
    const file = imageItem.getAsFile();
    if (!file) {
      return;
    }
    event.preventDefault();
    try {
      setIsReadingImage(true);
      const dataUrl = await fileToDataUrl(file);
      setImageDataUrl(dataUrl);
      setImageName(file.name || "粘贴图片");
    } catch {
      alert("图片读取失败，请重试");
    } finally {
      setIsReadingImage(false);
    }
  }

  function handleCreateTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      return;
    }

    const nextTask: TodoTask = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      title: trimmedTitle,
      note: note.trim(),
      imageDataUrl,
      completed: false,
      awaitingConfirm: false,
      createdAt: Date.now(),
    };

    setTasks((prev) => [nextTask, ...prev]);
    setTitle("");
    setNote("");
    setImageDataUrl(undefined);
    setImageName("");
    setShowCreateModal(false);
  }

  function toggleAwaitingConfirm(taskId: string) {
    setTasks((prev) =>
      prev.map((task) => {
        if (task.id !== taskId || task.completed) {
          return task;
        }
        return { ...task, awaitingConfirm: !task.awaitingConfirm };
      }),
    );
  }

  function toggleCompleted(taskId: string) {
    setTasks((prev) =>
      prev.map((task) => {
        if (task.id !== taskId) {
          return task;
        }
        const completed = !task.completed;
        return {
          ...task,
          completed,
          awaitingConfirm: completed ? false : task.awaitingConfirm,
          completedAt: completed ? Date.now() : undefined,
        };
      }),
    );
  }

  return (
    <div className="todo-shell">
      <section className="todo-list-panel">
        <div className="todo-list-head">
          <div className="todo-list-head-info">
            <h3>任务列表</h3>
            <p className="toolbar-muted">
              共 {tasks.length} 项，已完成 {completedCount} 项
              {useDb ? " · 存储：SQLite 数据库" : ""}
            </p>
            <p className="toolbar-muted">{storageStatus}</p>
          </div>
          <button
            type="button"
            className="primary todo-add-button"
            onClick={() => setShowCreateModal(true)}
          >
            ＋ 添加任务
          </button>
        </div>

        {tasks.length === 0 ? (
          <p className="toolbar-muted">还没有任务，点击右上角「添加任务」新建。</p>
        ) : (
          <ul className="todo-list">
            {sortedTasks.map(({ task, pendingIndex }) => (
              <li
                key={task.id}
                className={task.completed ? "todo-item todo-item--completed" : "todo-item"}
              >
                <div className="todo-item-head">
                  <label className="todo-item-head-main">
                    <input
                      type="checkbox"
                      checked={task.completed}
                      onChange={() => toggleCompleted(task.id)}
                    />
                    {pendingIndex != null ? (
                      <span className="todo-item-index">{pendingIndex}</span>
                    ) : null}
                    <span>{task.title}</span>
                  </label>
                  {pendingIndex != null ? (
                    <button
                      type="button"
                      className={
                        task.awaitingConfirm
                          ? "todo-item-confirm todo-item-confirm--on"
                          : "todo-item-confirm"
                      }
                      onClick={() => toggleAwaitingConfirm(task.id)}
                    >
                      待确认
                    </button>
                  ) : null}
                </div>

                {task.note || task.imageDataUrl ? (
                  <div className="todo-item-detail-box">
                    {task.note ? <p className="todo-item-note">{task.note}</p> : null}
                    {task.imageDataUrl ? (
                      <img className="todo-item-image" src={task.imageDataUrl} alt={task.title} />
                    ) : null}
                  </div>
                ) : null}

                <span className="toolbar-muted">
                  创建：{new Date(task.createdAt).toLocaleString()}
                  {task.completedAt
                    ? ` · 完成：${new Date(task.completedAt).toLocaleString()}`
                    : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {showCreateModal ? (
        <div
          className="todo-modal-overlay"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) {
              setShowCreateModal(false);
            }
          }}
        >
          <section className="todo-modal" role="dialog" aria-modal="true" aria-label="添加任务">
            <div className="todo-modal-head">
              <h2>添加任务</h2>
              <button
                type="button"
                className="todo-modal-close"
                title="关闭"
                onClick={() => setShowCreateModal(false)}
              >
                ✕
              </button>
            </div>
            <form className="todo-form" onSubmit={handleCreateTask}>
              <input
                type="text"
                placeholder="任务标题（必填）"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                autoFocus
              />
              <textarea
                placeholder="任务说明（可选）"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />

              <div className="todo-image-row">
                <label htmlFor="todo-image-paste">任务图片（在下方文本框粘贴）：</label>
                <textarea
                  id="todo-image-paste"
                  className="todo-paste-box"
                  placeholder="点击这里后，按 Ctrl+V 粘贴图片"
                  onPaste={handleImagePaste}
                />
                {imageName ? (
                  <span className="toolbar-muted">已粘贴：{imageName}</span>
                ) : (
                  <span className="toolbar-muted">未粘贴图片</span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setImageDataUrl(undefined);
                    setImageName("");
                  }}
                  disabled={!imageDataUrl}
                >
                  清空图片
                </button>
              </div>

              {imageDataUrl ? (
                <img className="todo-image-preview" src={imageDataUrl} alt="任务图片预览" />
              ) : null}

              <div className="todo-modal-actions">
                <button type="button" onClick={() => setShowCreateModal(false)}>
                  取消
                </button>
                <button
                  className="primary"
                  type="submit"
                  disabled={!title.trim() || isReadingImage}
                >
                  {isReadingImage ? "读取图片中..." : "新建任务"}
                </button>
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </div>
  );
}
