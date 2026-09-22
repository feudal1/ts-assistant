import { ClipboardEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { fileToDataUrl } from "./clipboardImage";
import { persistMediumShortLabel } from "./appLocalCache";
import {
  type ExtraPartItem,
  isValidExtraPartItem,
  listExtraPartItemsFromDb,
  loadExtraPartItemsFromAppCache,
  saveAllExtraPartItemsToDb,
  saveExtraPartItemsToAppCache,
  sortExtraPartItems,
  extraPartItemsDbAvailable,
} from "./extraPartListApi";
import { onDocChanged } from "./docBus";
import { putDocCas, rememberDocRev } from "./docCasClient";
import { mergeExtraPayloads } from "./docMerge";
import { dirtyAndDeleted, setListBaseline } from "./sharedListWrite";

const EXTRA_PART_API_URL = import.meta.env.VITE_EXTRA_PART_API_URL?.trim() ?? "";
const AUTO_SYNC_DEBOUNCE_MS = 1000;

type ExtraPartCachePayload = {
  version: 1;
  updatedAt: number;
  items: ExtraPartItem[];
};

function getExtraPartApiUrl(): string {
  if (EXTRA_PART_API_URL) {
    return EXTRA_PART_API_URL;
  }
  const chatApiUrl = import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";
  if (!chatApiUrl) {
    return "";
  }
  return chatApiUrl.replace(/\/api\/chat$/i, "/api/extra-part-list");
}

async function loadRemoteExtraPartItems(apiUrl: string): Promise<ExtraPartItem[]> {
  const res = await fetch(apiUrl);
  const text = await res.text();
  if (!res.ok) {
    throw new Error(text || `HTTP ${res.status}`);
  }
  const payload = JSON.parse(text) as ExtraPartCachePayload & { rev?: number };
  if (!Array.isArray(payload.items)) {
    throw new Error("返回数据格式无效");
  }
  rememberDocRev("extra-part", payload.rev);
  return payload.items.filter(isValidExtraPartItem);
}

export default function ExtraPartListPage() {
  const [items, setItems] = useState<ExtraPartItem[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [title, setTitle] = useState("");
  const [qty, setQty] = useState("1");
  const [note, setNote] = useState("");
  const [imageDataUrl, setImageDataUrl] = useState<string | undefined>(undefined);
  const [imageName, setImageName] = useState("");
  const [isReadingImage, setIsReadingImage] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [storageStatus, setStorageStatus] = useState(
    () => `加载中…（${persistMediumShortLabel()}）`,
  );
  const extraPartApiUrl = getExtraPartApiUrl();
  const useDb = extraPartItemsDbAvailable();
  const skipRemoteSave = useRef(false);
  const baselined = useRef(false);

  const completedCount = useMemo(
    () => items.filter((item) => item.completed).length,
    [items],
  );

  const sortedItems = useMemo(() => sortExtraPartItems(items), [items]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        if (useDb) {
          const dbRes = await listExtraPartItemsFromDb();
          if (cancelled) return;
          if (dbRes.success && dbRes.items.length > 0) {
            setItems(dbRes.items);
            setStorageStatus(`已从数据库加载（${dbRes.items.length} 项）`);
            setHydrated(true);
            return;
          }

          const legacy = await loadExtraPartItemsFromAppCache();
          let merged = legacy;
          if (extraPartApiUrl) {
            try {
              const remote = await loadRemoteExtraPartItems(extraPartApiUrl);
              if (remote.length > 0) {
                merged = remote;
              }
            } catch {
              /* 忽略远程失败，用本地 legacy */
            }
          }
          if (merged.length > 0) {
            await saveAllExtraPartItemsToDb(merged);
            setItems(merged);
            setStorageStatus(`已从旧缓存迁移到数据库（${merged.length} 项）`);
          } else {
            setStorageStatus("数据库为空，可新建零件条目");
          }
          setHydrated(true);
          return;
        }

        const local = await loadExtraPartItemsFromAppCache();
        if (cancelled) return;
        setItems(local);
        setStorageStatus(`已从 ${persistMediumShortLabel()} 加载`);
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
  }, [extraPartApiUrl, useDb]);

  useEffect(() => {
    if (!hydrated || baselined.current) return;
    baselined.current = true;
    setListBaseline("extra-part", items);
  }, [hydrated, items]);

  useEffect(() => {
    if (!extraPartApiUrl) return;
    return onDocChanged((id) => {
      if (id !== "extra-part") return;
      void (async () => {
        try {
          const remote = await loadRemoteExtraPartItems(extraPartApiUrl);
          setListBaseline("extra-part", remote);
          skipRemoteSave.current = true;
          setItems(remote);
          if (useDb) await saveAllExtraPartItemsToDb(remote);
          else await saveExtraPartItemsToAppCache(remote);
        } catch {
          /* 其它窗口通知时拉失败则保持当前 */
        }
      })();
    });
  }, [extraPartApiUrl, useDb]);

  useEffect(() => {
    if (!hydrated) return;
    if (skipRemoteSave.current) {
      skipRemoteSave.current = false;
      return;
    }

    const timer = window.setTimeout(async () => {
      try {
        if (useDb) {
          const res = await saveAllExtraPartItemsToDb(items);
          if (!res.success) {
            throw new Error(res.message);
          }
          setStorageStatus(`已保存到数据库（${new Date().toLocaleTimeString()}）`);
        } else {
          await saveExtraPartItemsToAppCache(items);
          setStorageStatus(`已写入 ${persistMediumShortLabel()}（${new Date().toLocaleTimeString()}）`);
        }

        if (extraPartApiUrl) {
          const result = await putDocCas(
            "extra-part",
            extraPartApiUrl,
            { version: 1, updatedAt: Date.now(), items } as ExtraPartCachePayload & Record<string, unknown>,
            (local, remote) => {
              const localItems = (local.items as ExtraPartItem[] | undefined) ?? [];
              const { dirty, deleted } = dirtyAndDeleted("extra-part", localItems);
              const merged = mergeExtraPayloads(local, remote, dirty);
              const itemsMerged = ((merged.items as ExtraPartItem[] | undefined) ?? []).filter(
                (item) => !deleted.has(item.id),
              );
              return { ...merged, items: itemsMerged } as ExtraPartCachePayload & Record<string, unknown>;
            },
          );
          const applied = (result.applied.items as ExtraPartItem[] | undefined) ?? items;
          setListBaseline("extra-part", applied);
          if (JSON.stringify(applied) !== JSON.stringify(items)) {
            skipRemoteSave.current = true;
            setItems(applied);
            if (useDb) await saveAllExtraPartItemsToDb(applied);
            else await saveExtraPartItemsToAppCache(applied);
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
  }, [items, hydrated, extraPartApiUrl, useDb]);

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

  function handleCreateItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      return;
    }
    const qtyValue = Number(qty);
    const nextItem: ExtraPartItem = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      title: trimmedTitle,
      qty: Number.isFinite(qtyValue) && qtyValue > 0 ? qtyValue : 1,
      note: note.trim(),
      imageDataUrl,
      completed: false,
      createdAt: Date.now(),
    };

    setItems((prev) => [nextItem, ...prev]);
    setTitle("");
    setQty("1");
    setNote("");
    setImageDataUrl(undefined);
    setImageName("");
    setShowCreateModal(false);
  }

  function toggleCompleted(itemId: string) {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) {
          return item;
        }
        const completed = !item.completed;
        return {
          ...item,
          completed,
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
            <h3>多做零件清单</h3>
            <p className="toolbar-muted">
              共 {items.length} 项，已完成 {completedCount} 项
              {useDb ? " · 存储：SQLite 数据库" : ""}
            </p>
            <p className="toolbar-muted">{storageStatus}</p>
          </div>
          <button
            type="button"
            className="primary todo-add-button"
            onClick={() => setShowCreateModal(true)}
          >
            ＋ 添加零件
          </button>
        </div>

        {items.length === 0 ? (
          <p className="toolbar-muted">还没有条目，点击右上角「添加零件」新建。</p>
        ) : (
          <ul className="todo-list">
            {sortedItems.map((item) => (
              <li
                key={item.id}
                className={item.completed ? "todo-item todo-item--completed" : "todo-item"}
              >
                <label className="todo-item-head">
                  <input
                    type="checkbox"
                    checked={item.completed}
                    onChange={() => toggleCompleted(item.id)}
                  />
                  <span>
                    {item.title}
                    {item.qty !== 1 ? <b> × {item.qty}</b> : null}
                  </span>
                </label>

                {item.note || item.imageDataUrl ? (
                  <div className="todo-item-detail-box">
                    {item.note ? <p className="todo-item-note">{item.note}</p> : null}
                    {item.imageDataUrl ? (
                      <img className="todo-item-image" src={item.imageDataUrl} alt={item.title} />
                    ) : null}
                  </div>
                ) : null}

                <span className="toolbar-muted">
                  数量：{item.qty} · 创建：{new Date(item.createdAt).toLocaleString()}
                  {item.completedAt
                    ? ` · 完成：${new Date(item.completedAt).toLocaleString()}`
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
          <section className="todo-modal" role="dialog" aria-modal="true" aria-label="添加零件">
            <div className="todo-modal-head">
              <h2>添加零件</h2>
              <button
                type="button"
                className="todo-modal-close"
                title="关闭"
                onClick={() => setShowCreateModal(false)}
              >
                ✕
              </button>
            </div>
            <form className="todo-form" onSubmit={handleCreateItem}>
              <input
                type="text"
                placeholder="零件名称（必填）"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                autoFocus
              />
              <input
                type="number"
                min="1"
                step="1"
                placeholder="数量"
                value={qty}
                onChange={(event) => setQty(event.target.value)}
              />
              <textarea
                placeholder="备注（可选）"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />

              <div className="todo-image-row">
                <label htmlFor="extra-part-image-paste">零件图片（在下方文本框粘贴）：</label>
                <textarea
                  id="extra-part-image-paste"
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
                <img className="todo-image-preview" src={imageDataUrl} alt="零件图片预览" />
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
                  {isReadingImage ? "读取图片中..." : "新建零件条目"}
                </button>
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </div>
  );
}
