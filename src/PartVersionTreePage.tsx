import {
  ChangeEvent,
  ClipboardEvent,
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { persistMediumShortLabel, readAppCache, writeAppCache } from "./appLocalCache";
import { onDocChanged } from "./docBus";
import { mergeWriteIdList, setListBaseline } from "./sharedListWrite";
import { getElectronApi } from "./electronApi";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

const PART_VERSION_STORAGE_KEY = "part_version_tree_v1";

type PartVersionEntry = {
  id: string;
  note: string;
  imageDataUrl?: string;
  imageName?: string;
  createdAt: number;
  /** 可选：本版本绑定的单个 SolidWorks 文档（.sldprt / .sldasm / .slddrw 均可） */
  swDocumentPath?: string;
};

type PartRecord = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  versions: PartVersionEntry[];
};

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function coerceVersion(raw: unknown): PartVersionEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Partial<PartVersionEntry>;
  if (typeof v.id !== "string" || typeof v.note !== "string" || typeof v.createdAt !== "number") {
    return null;
  }
  const pathRaw = v.swDocumentPath;
  const swDocumentPath =
    typeof pathRaw === "string" && pathRaw.trim() ? pathRaw.trim() : undefined;
  return {
    id: v.id,
    note: v.note,
    createdAt: v.createdAt,
    imageDataUrl: typeof v.imageDataUrl === "string" ? v.imageDataUrl : undefined,
    imageName: typeof v.imageName === "string" ? v.imageName : undefined,
    swDocumentPath,
  };
}

function coercePart(raw: unknown): PartRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Partial<PartRecord>;
  if (typeof p.id !== "string" || typeof p.name !== "string") return null;
  if (typeof p.createdAt !== "number" || typeof p.updatedAt !== "number") return null;
  const versionsRaw = Array.isArray(p.versions) ? p.versions : [];
  let versions = versionsRaw.map(coerceVersion).filter((x): x is PartVersionEntry => x != null);
  const str = (x: unknown): string | undefined =>
    typeof x === "string" && x.trim() ? x.trim() : undefined;
  /** 旧版零件级三槽位合并到首个版本节点（若该节点尚无路径） */
  const legacy =
    str((p as { swSldprtPath?: unknown }).swSldprtPath) ??
    str((p as { swSldasmPath?: unknown }).swSldasmPath) ??
    str((p as { swSlddrwPath?: unknown }).swSlddrwPath);
  if (legacy && versions.length > 0 && !versions.some((x) => x.swDocumentPath)) {
    versions = versions.map((v, idx) =>
      idx === 0 ? { ...v, swDocumentPath: legacy } : v,
    );
  }
  return {
    id: p.id,
    name: p.name,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    versions,
  };
}

function parsePartsPayload(raw: string | null): PartRecord[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.map(coercePart).filter((x): x is PartRecord => x != null);
    }
    if (parsed && typeof parsed === "object" && Array.isArray((parsed as { parts?: unknown }).parts)) {
      const parts = (parsed as { parts: unknown[] }).parts;
      return parts.map(coercePart).filter((x): x is PartRecord => x != null);
    }
  } catch {
    return [];
  }
  return [];
}

async function loadParts(): Promise<PartRecord[]> {
  const raw = await readAppCache(PART_VERSION_STORAGE_KEY);
  return parsePartsPayload(raw);
}

function toDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
}

/** SW 文件完整路径 → 主文件名（去掉 .sldprt/.sldasm/.slddrw） */
function partNameStemFromSwPath(fullPath: string): string {
  const t = fullPath.trim();
  if (!t) return "";
  const base = t.split(/[/\\]/).pop() ?? t;
  const stem = base.replace(/\.(sldprt|sldasm|slddrw)$/i, "").trim();
  return stem || base;
}

function partHasAnySwDoc(p: PartRecord): boolean {
  return p.versions.some((v) => Boolean(v.swDocumentPath?.trim()));
}

/** 仍为默认「新零件 …」或未命名时，允许用 SW 文档名覆盖零件名称 */
function shouldAutoFillPartNameFromSw(p: PartRecord): boolean {
  const n = p.name.trim();
  return n.length === 0 || /^新零件\s/.test(n);
}

export default function PartVersionTreePage() {
  const [parts, setParts] = useState<PartRecord[]>([]);
  const [cacheHydrated, setCacheHydrated] = useState(false);
  const [activePartId, setActivePartId] = useState<string | null>(null);
  const [swBindHint, setSwBindHint] = useState("");

  const [versionNote, setVersionNote] = useState("");
  const [versionSwDocPath, setVersionSwDocPath] = useState("");
  const [imageDataUrl, setImageDataUrl] = useState<string | undefined>(undefined);
  const [imageName, setImageName] = useState("");
  const [isReadingImage, setIsReadingImage] = useState(false);

  const activePart = useMemo(
    () => parts.find((p) => p.id === activePartId) ?? null,
    [parts, activePartId],
  );

  const versionsSorted = useMemo(() => {
    if (!activePart) return [];
    return [...activePart.versions].sort((a, b) => b.createdAt - a.createdAt);
  }, [activePart]);

  const bridgeAvailable = useMemo(() => isSwBridgeAvailable(), []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const list = await loadParts();
      if (cancelled) return;
      setParts(list);
      setListBaseline(PART_VERSION_STORAGE_KEY, list);
      setCacheHydrated(true);
      if (list.length > 0) {
        setActivePartId((prev) =>
          prev && list.some((p) => p.id === prev) ? prev : list[0]!.id,
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const skipPartSave = useRef(false);

  useEffect(() => {
    return onDocChanged((id) => {
      if (id !== PART_VERSION_STORAGE_KEY) return;
      void loadParts().then((list) => {
        setListBaseline(PART_VERSION_STORAGE_KEY, list);
        skipPartSave.current = true;
        setParts(list);
      });
    });
  }, []);

  useEffect(() => {
    if (!cacheHydrated) return;
    if (skipPartSave.current) {
      skipPartSave.current = false;
      return;
    }
    void mergeWriteIdList({
      docId: PART_VERSION_STORAGE_KEY,
      local: parts,
      read: () => loadParts(),
      write: async (merged) => {
        await writeAppCache(PART_VERSION_STORAGE_KEY, JSON.stringify(merged));
      },
    }).then((merged) => {
      if (JSON.stringify(merged) !== JSON.stringify(parts)) {
        skipPartSave.current = true;
        setParts(merged);
      }
    });
  }, [parts, cacheHydrated]);

  useEffect(() => {
    if (!activePartId) return;
    if (!parts.some((p) => p.id === activePartId)) {
      setActivePartId(parts[0]?.id ?? null);
    }
  }, [parts, activePartId]);

  const createPart = useCallback(() => {
    const now = Date.now();
    const part: PartRecord = {
      id: newId(),
      name: `新零件 ${new Date(now).toLocaleString()}`,
      createdAt: now,
      updatedAt: now,
      versions: [],
    };
    setParts((prev) => [part, ...prev]);
    setActivePartId(part.id);
  }, []);

  const updateActivePartName = useCallback(
    (name: string) => {
      if (!activePartId) return;
      const t = Date.now();
      setParts((prev) =>
        prev.map((p) => (p.id === activePartId ? { ...p, name, updatedAt: t } : p)),
      );
    },
    [activePartId],
  );

  const deletePart = useCallback((id: string) => {
    setParts((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const fetchActiveSwDocumentPath = useCallback(async (): Promise<string | null> => {
    if (!bridgeAvailable) {
      window.alert(
        "未检测到插件命令桥：请用 Electron 打开应用并启动 SolidWorks 插件，或配置 VITE_SW_BRIDGE_URL / VITE_CHAT_API_URL。",
      );
      return null;
    }
    try {
      const res = await swBridgeRequest(
        { action: "get_active_document_path" },
        { userInitiated: true },
      );
      if (!res.success || !res.activeDocumentPath) {
        window.alert(res.message || "无法读取当前文档");
        return null;
      }
      return res.activeDocumentPath;
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [bridgeAvailable]);

  const updateVersionSwDoc = useCallback(
    (
      partId: string,
      versionId: string,
      path: string,
      opts?: { fromBinding?: boolean },
    ) => {
      const trimmed = path.trim();
      const t = Date.now();
      const fromBinding = Boolean(opts?.fromBinding);
      setParts((prev) =>
        prev.map((p) => {
          if (p.id !== partId) return p;
          const hadAnySw = partHasAnySwDoc(p);
          const nextVersions = p.versions.map((v) =>
            v.id === versionId
              ? { ...v, swDocumentPath: trimmed.length > 0 ? trimmed : undefined }
              : v,
          );
          let name = p.name;
          if (
            fromBinding &&
            !hadAnySw &&
            trimmed.length > 0 &&
            shouldAutoFillPartNameFromSw(p)
          ) {
            const stem = partNameStemFromSwPath(trimmed);
            if (stem) name = stem;
          }
          return {
            ...p,
            name,
            updatedAt: t,
            versions: nextVersions,
          };
        }),
      );
    },
    [],
  );

  const maybeRenamePartForDraftFirstSw = useCallback((partId: string, swPath: string) => {
    const stem = partNameStemFromSwPath(swPath);
    if (!stem) return;
    setParts((prev) =>
      prev.map((p) => {
        if (p.id !== partId) return p;
        if (partHasAnySwDoc(p)) return p;
        if (!shouldAutoFillPartNameFromSw(p)) return p;
        return { ...p, name: stem, updatedAt: Date.now() };
      }),
    );
  }, []);

  const bindNewVersionSwFromPlugin = useCallback(async () => {
    setSwBindHint("正在读取 SolidWorks 当前文档…");
    const path = await fetchActiveSwDocumentPath();
    if (!path) {
      setSwBindHint("");
      return;
    }
    setVersionSwDocPath(path);
    if (activePartId) {
      maybeRenamePartForDraftFirstSw(activePartId, path);
    }
    setSwBindHint("已填入当前 SW 文档路径；新建零件且名称仍为「新零件…」时已用文档主文件名作为零件名称。");
  }, [fetchActiveSwDocumentPath, activePartId, maybeRenamePartForDraftFirstSw]);

  const browseSwFileForNewVersion = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.openFile) {
      window.alert("「浏览」选择文件仅在 Electron 桌面版可用；也可在输入框中粘贴完整路径。");
      return;
    }
    const picked = await api.openFile({
      title: "选择 SolidWorks 文档",
      filters: [
        {
          name: "SolidWorks (*.sldprt;*.sldasm;*.slddrw)",
          extensions: ["sldprt", "sldasm", "slddrw"],
        },
      ],
    });
    if (picked) {
      setVersionSwDocPath(picked);
      if (activePartId) {
        maybeRenamePartForDraftFirstSw(activePartId, picked);
      }
      setSwBindHint(`已选择：${picked}（名称仍为「新零件…」时已同步为文档名）`);
    }
  }, [activePartId, maybeRenamePartForDraftFirstSw]);

  const bindVersionSwFromPlugin = useCallback(
    async (partId: string, versionId: string) => {
      setSwBindHint("正在读取 SolidWorks 当前文档…");
      const path = await fetchActiveSwDocumentPath();
      if (!path) {
        setSwBindHint("");
        return;
      }
      updateVersionSwDoc(partId, versionId, path, { fromBinding: true });
      setSwBindHint(`已绑定到该版本节点；若为首次绑定 SW，零件名称已用文档名更新。`);
    },
    [fetchActiveSwDocumentPath, updateVersionSwDoc],
  );

  const browseSwFileForVersion = useCallback(
    async (partId: string, versionId: string) => {
      const api = getElectronApi();
      if (!api?.openFile) {
        window.alert("「浏览」选择文件仅在 Electron 桌面版可用；也可在输入框中粘贴完整路径。");
        return;
      }
      const picked = await api.openFile({
        title: "选择 SolidWorks 文档",
        filters: [
          {
            name: "SolidWorks (*.sldprt;*.sldasm;*.slddrw)",
            extensions: ["sldprt", "sldasm", "slddrw"],
          },
        ],
      });
      if (picked) {
        updateVersionSwDoc(partId, versionId, picked, { fromBinding: true });
        setSwBindHint(`已从磁盘选择并绑定到该版本；若为首次绑定 SW，零件名称已用文档名更新。`);
      }
    },
    [updateVersionSwDoc],
  );

  const handleImagePaste = useCallback(async (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const imageItem = Array.from(event.clipboardData.items).find((item) =>
      item.type.startsWith("image/"),
    );
    if (!imageItem) return;
    const file = imageItem.getAsFile();
    if (!file) return;
    event.preventDefault();
    try {
      setIsReadingImage(true);
      const dataUrl = await toDataUrl(file);
      setImageDataUrl(dataUrl);
      setImageName(file.name || "粘贴图片");
    } catch {
      window.alert("图片读取失败，请重试");
    } finally {
      setIsReadingImage(false);
    }
  }, []);

  const onPickImageFile = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !file.type.startsWith("image/")) return;
    try {
      setIsReadingImage(true);
      const dataUrl = await toDataUrl(file);
      setImageDataUrl(dataUrl);
      setImageName(file.name || "本地图片");
    } catch {
      window.alert("图片读取失败，请重试");
    } finally {
      setIsReadingImage(false);
    }
  }, []);

  const addVersion = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!activePartId) return;
      const note = versionNote.trim();
      if (!note && !imageDataUrl) {
        window.alert("请填写版本说明，或附加一张图片。");
        return;
      }
      const now = Date.now();
      const swPath = versionSwDocPath.trim();
      const entry: PartVersionEntry = {
        id: newId(),
        note,
        createdAt: now,
        imageDataUrl,
        imageName: imageName || undefined,
        swDocumentPath: swPath.length > 0 ? swPath : undefined,
      };
      setParts((prev) =>
        prev.map((p) => {
          if (p.id !== activePartId) return p;
          const hadAnySw = partHasAnySwDoc(p);
          let name = p.name;
          if (
            !hadAnySw &&
            swPath.length > 0 &&
            shouldAutoFillPartNameFromSw(p)
          ) {
            const stem = partNameStemFromSwPath(swPath);
            if (stem) name = stem;
          }
          return {
            ...p,
            name,
            versions: [...p.versions, entry],
            updatedAt: now,
          };
        }),
      );
      setVersionNote("");
      setImageDataUrl(undefined);
      setImageName("");
      setVersionSwDocPath("");
      setSwBindHint("");
    },
    [activePartId, versionNote, imageDataUrl, imageName, versionSwDocPath],
  );

  const removeVersion = useCallback((partId: string, versionId: string) => {
    if (!window.confirm("确定删除该版本记录？")) return;
    const t = Date.now();
    setParts((prev) =>
      prev.map((p) =>
        p.id === partId
          ? {
              ...p,
              updatedAt: t,
              versions: p.versions.filter((v) => v.id !== versionId),
            }
          : p,
      ),
    );
  }, []);

  return (
    <div className="order-shell">
      <aside className="order-sidebar">
        <h2 className="order-sidebar-title">零件版本树</h2>
        <p className="toolbar-muted">
          数据保存至 {persistMediumShortLabel()}。SolidWorks 文档绑定可选（需本机插件 HTTP 桥）。
        </p>
        <button type="button" className="primary order-new-btn" onClick={createPart}>
          新建零件
        </button>
        {parts.length === 0 ? (
          <p className="toolbar-muted">暂无零件，点击「新建零件」开始记录版本。</p>
        ) : (
          <ul className="order-list" role="list">
            {parts.map((p) => (
              <li key={p.id} className="order-list-item">
                <button
                  type="button"
                  className={
                    p.id === activePartId
                      ? "order-list-button order-list-button--active"
                      : "order-list-button"
                  }
                  onClick={() => setActivePartId(p.id)}
                >
                  <span className="order-list-button-title">{p.name || "（未命名）"}</span>
                  <span className="order-list-button-meta">
                    {p.versions.length} 个版本
                    {p.versions.some((x) => x.swDocumentPath) ? " · 含 SW 文档" : ""} ·{" "}
                    {new Date(p.updatedAt).toLocaleString()}
                  </span>
                </button>
                <button
                  type="button"
                  className="order-delete-btn"
                  title="删除零件"
                  onClick={() => {
                    if (window.confirm("确定删除该零件及其全部版本？")) {
                      deletePart(p.id);
                    }
                  }}
                >
                  删
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <section className="order-editor" aria-label="零件版本">
        {!activePart ? (
          <div className="order-editor-empty">
            <p>请从左侧选择零件，或点击「新建零件」。</p>
          </div>
        ) : (
          <>
            <div className="order-editor-head">
              <label className="order-title-label" htmlFor="part-name-input">
                零件名称
              </label>
              <input
                id="part-name-input"
                type="text"
                className="order-title-input"
                value={activePart.name}
                onChange={(e) => updateActivePartName(e.target.value)}
                placeholder="零件名称"
              />
            </div>

            <h3 className="partver-section-title">新建版本</h3>
            <form className="todo-form" onSubmit={addVersion}>
              <textarea
                placeholder="版本说明（可与下图搭配；至少填写说明或图片其一）"
                value={versionNote}
                onChange={(e) => setVersionNote(e.target.value)}
                rows={4}
                spellCheck={false}
              />

              <div className="todo-image-row">
                <label htmlFor="partver-image-paste">版本附图（单张，可选）</label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={onPickImageFile}
                  disabled={isReadingImage}
                />
                <textarea
                  id="partver-image-paste"
                  className="todo-paste-box"
                  placeholder="或点击此处后 Ctrl+V 粘贴图片"
                  onPaste={handleImagePaste}
                />
                {imageName ? (
                  <span className="toolbar-muted">当前图片：{imageName}</span>
                ) : (
                  <span className="toolbar-muted">未选择图片</span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setImageDataUrl(undefined);
                    setImageName("");
                  }}
                  disabled={!imageDataUrl}
                >
                  清除图片
                </button>
              </div>

              {imageDataUrl ? (
                <img className="todo-image-preview" src={imageDataUrl} alt="版本附图预览" />
              ) : null}

              <div className="partver-sw-block partver-sw-block--nested">
                <label className="order-title-label" htmlFor="partver-new-sw-doc">
                  SolidWorks 文档（可选，每个版本节点最多一个路径）
                </label>
                <p className="toolbar-muted">
                  支持已保存的 .sldprt / .sldasm / .slddrw。在 SW 中激活目标文档后点「当前 SW
                  文档」，或粘贴路径 / 桌面版「浏览」。
                  {!bridgeAvailable ? " 当前未检测到插件桥时仍可手动填路径。" : null}
                </p>
                {swBindHint ? <p className="toolbar-muted">{swBindHint}</p> : null}
                <div className="partver-sw-row">
                  <input
                    id="partver-new-sw-doc"
                    type="text"
                    className="order-title-input partver-sw-input"
                    value={versionSwDocPath}
                    onChange={(e) => setVersionSwDocPath(e.target.value)}
                    placeholder="例如 D:\work\part.sldprt"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    disabled={!bridgeAvailable}
                    title={bridgeAvailable ? "get_active_document_path" : "未配置插件桥"}
                    onClick={() => void bindNewVersionSwFromPlugin()}
                  >
                    当前 SW 文档
                  </button>
                  <button type="button" onClick={() => void browseSwFileForNewVersion()}>
                    浏览…
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setVersionSwDocPath("");
                      setSwBindHint("");
                    }}
                    disabled={!versionSwDocPath}
                  >
                    清除
                  </button>
                </div>
              </div>

              <button className="primary" type="submit" disabled={isReadingImage}>
                {isReadingImage ? "读取图片中…" : "添加版本节点"}
              </button>
            </form>

            <h3 className="partver-section-title">版本历史（新在上）</h3>
            {versionsSorted.length === 0 ? (
              <p className="toolbar-muted">该零件尚无版本记录。</p>
            ) : (
              <ul className="todo-list partver-version-scroll">
                {versionsSorted.map((v) => (
                  <li key={v.id} className="todo-item">
                    <div className="todo-item-head">
                      <span>
                        版本 · {new Date(v.createdAt).toLocaleString()}
                        {v.imageName ? ` · ${v.imageName}` : ""}
                      </span>
                      <button
                        type="button"
                        className="order-delete-btn"
                        title="删除此版本"
                        onClick={() => removeVersion(activePart.id, v.id)}
                      >
                        删
                      </button>
                    </div>
                    <div className="partver-sw-block partver-sw-block--nested">
                      <div className="partver-sw-row">
                        <span className="partver-sw-label">SW 文档</span>
                        <input
                          type="text"
                          className="order-title-input partver-sw-input"
                          value={v.swDocumentPath ?? ""}
                          onChange={(e) =>
                            updateVersionSwDoc(activePart.id, v.id, e.target.value)
                          }
                          placeholder="本版本绑定的单个 SW 文件路径"
                          spellCheck={false}
                        />
                        <button
                          type="button"
                          disabled={!bridgeAvailable}
                          onClick={() => void bindVersionSwFromPlugin(activePart.id, v.id)}
                        >
                          当前 SW
                        </button>
                        <button
                          type="button"
                          onClick={() => void browseSwFileForVersion(activePart.id, v.id)}
                        >
                          浏览…
                        </button>
                        <button
                          type="button"
                          onClick={() => updateVersionSwDoc(activePart.id, v.id, "")}
                          disabled={!v.swDocumentPath}
                        >
                          清除
                        </button>
                      </div>
                    </div>

                    {(v.note || v.imageDataUrl) && (
                      <div className="todo-item-detail-box">
                        {v.note ? <p className="todo-item-note">{v.note}</p> : null}
                        {v.imageDataUrl ? (
                          <img
                            className="todo-item-image"
                            src={v.imageDataUrl}
                            alt={v.note || "版本附图"}
                          />
                        ) : null}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </div>
  );
}
