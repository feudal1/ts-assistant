import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getAssemblyBomItemThumbnailUrl } from "./assemblyBomApi";
import { getPartDrawingDimensionThumbnailUrl } from "./chatProxyUrl";
import {
  deleteManualPrepItem,
  getManualPrepStorageLabel,
  listManualPrepEvents,
  listManualPrepItems,
  listManualPrepThumbnails,
  lookupManualPrepMachines,
  setManualPrepQuantity,
  upsertManualPrepItem,
} from "./manualMaterialPrepApi";
import type {
  ManualPrepEvent,
  ManualPrepItem,
  ManualPrepMachineRow,
  ManualPrepThumbnailItem,
} from "./manualMaterialPrepTypes";
import { PART_DRAWING_KNOWN_TYPES } from "./partDrawingStatusTypes";
import { requestRootTab } from "./rootTabs";

type ToastKind = "info" | "success" | "error";
type ToastState = { kind: ToastKind; text: string } | null;

const THUMB_SIZE = 88;

function formatTimestamp(ts: number | null | undefined): string {
  if (!ts || !Number.isFinite(ts)) return "—";
  return new Date(ts).toLocaleString("zh-CN", { hour12: false });
}

function parseQty(raw: string): number {
  const n = Number((raw ?? "").trim());
  if (!Number.isFinite(n)) return NaN;
  return Math.floor(n);
}

function actionLabel(action: string): string {
  if (action === "create") return "创建";
  if (action === "add") return "加量";
  if (action === "set") return "改数量";
  if (action === "delete") return "删除";
  return action || "—";
}

function sourceLabel(source: string): string {
  if (source.includes("thumbnail")) return "缩略图";
  if (source === "manual") return "手动";
  return source || "—";
}

function resolveThumbSrc(it: {
  partName: string;
  partPath?: string;
  thumbnailRecordId?: number | null;
  hasThumbnail?: boolean;
}): string {
  if (typeof it.thumbnailRecordId === "number" && it.thumbnailRecordId > 0) {
    return getPartDrawingDimensionThumbnailUrl(it.thumbnailRecordId);
  }
  return getAssemblyBomItemThumbnailUrl(it.partName, {
    partPath: it.partPath || undefined,
  });
}

function PartThumb({
  partName,
  partPath,
  thumbnailRecordId,
  size = THUMB_SIZE,
  onPreview,
}: {
  partName: string;
  partPath?: string;
  thumbnailRecordId?: number | null;
  size?: number;
  onPreview?: (url: string, title: string) => void;
}) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    setSrc(resolveThumbSrc({ partName, partPath, thumbnailRecordId }));
  }, [partName, partPath, thumbnailRecordId]);
  if (!src) {
    return (
      <span className="manual-prep-thumb-empty" style={{ width: size, height: size }}>
        无图
      </span>
    );
  }
  return (
    <button
      type="button"
      className="manual-prep-thumb-btn"
      title="点击查看大图"
      onClick={(e) => {
        e.stopPropagation();
        onPreview?.(src, partName);
      }}
    >
      <img
        src={src}
        alt={`${partName} 缩略图`}
        loading="lazy"
        onError={() => setSrc("")}
        style={{ width: size, height: size }}
      />
    </button>
  );
}

export default function ManualMaterialPrepPage() {
  const [items, setItems] = useState<ManualPrepItem[]>([]);
  const [events, setEvents] = useState<ManualPrepEvent[]>([]);
  const [thumbs, setThumbs] = useState<ManualPrepThumbnailItem[]>([]);
  const [dbPath, setDbPath] = useState("");
  const [loading, setLoading] = useState(false);
  const [thumbsLoading, setThumbsLoading] = useState(false);
  const [hint, setHint] = useState("尚未加载");
  const [toast, setToast] = useState<ToastState>(null);

  const [search, setSearch] = useState("");
  const [thumbKeyword, setThumbKeyword] = useState("");
  const [showEvents, setShowEvents] = useState(false);

  const [createName, setCreateName] = useState("");
  const [createType, setCreateType] = useState("");
  const [createQty, setCreateQty] = useState("1");
  const [createNote, setCreateNote] = useState("");
  const [createBusy, setCreateBusy] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState("");

  const [picked, setPicked] = useState<ManualPrepThumbnailItem | null>(null);
  const [pickQty, setPickQty] = useState("1");
  const [pickNote, setPickNote] = useState("");
  const [pickBusy, setPickBusy] = useState(false);
  const [pickMachines, setPickMachines] = useState<{
    partName: string;
    loading: boolean;
    error: string;
    machines: ManualPrepMachineRow[];
  } | null>(null);

  const [thumbPreview, setThumbPreview] = useState<{ url: string; title: string } | null>(null);
  const [machineQuery, setMachineQuery] = useState<{
    partName: string;
    prepQuantity: number;
    loading: boolean;
    error: string;
    machines: ManualPrepMachineRow[];
    expanded: string | null;
  } | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const thumbSearchTimer = useRef<number | null>(null);

  const showToast = useCallback((kind: ToastKind, text: string) => {
    if (toastTimerRef.current != null) window.clearTimeout(toastTimerRef.current);
    setToast({ kind, text });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const reloadList = useCallback(
    async (options?: { notify?: boolean }) => {
      setLoading(true);
      try {
        const [listRes, eventRes] = await Promise.all([
          listManualPrepItems(),
          listManualPrepEvents(200),
        ]);
        setItems(listRes.items);
        setDbPath(listRes.dbPath);
        setEvents(eventRes.events);
        setHint(listRes.message || (listRes.success ? "ok" : "加载失败"));
        if (options?.notify) {
          showToast(listRes.success ? "success" : "error", listRes.message || "ok");
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setHint(msg);
        if (options?.notify) showToast("error", msg);
      } finally {
        setLoading(false);
      }
    },
    [showToast],
  );

  const reloadThumbs = useCallback(async (keyword: string) => {
    setThumbsLoading(true);
    try {
      const res = await listManualPrepThumbnails({ keyword, limit: 400 });
      setThumbs(res.items);
      if (!res.success) showToast("error", res.message);
    } catch (e) {
      showToast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setThumbsLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void reloadList();
    void reloadThumbs("");
  }, [reloadList, reloadThumbs]);

  useEffect(() => {
    if (thumbSearchTimer.current != null) window.clearTimeout(thumbSearchTimer.current);
    thumbSearchTimer.current = window.setTimeout(() => {
      void reloadThumbs(thumbKeyword.trim());
    }, 280);
    return () => {
      if (thumbSearchTimer.current != null) window.clearTimeout(thumbSearchTimer.current);
    };
  }, [thumbKeyword, reloadThumbs]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current != null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!picked) {
      setPickMachines(null);
      return;
    }
    const partName = picked.partName;
    let cancelled = false;
    setPickMachines({ partName, loading: true, error: "", machines: [] });
    void lookupManualPrepMachines(partName).then((res) => {
      if (cancelled) return;
      setPickMachines({
        partName,
        loading: false,
        error: res.success ? "" : res.message,
        machines: res.machines,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [picked]);

  const qtyByName = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of items) m.set(it.partName.toLowerCase(), it.quantity);
    return m;
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((it) => {
      const hay = `${it.partName} ${it.partType} ${it.note}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, search]);

  const handleManualCreate = useCallback(async () => {
    const partName = createName.trim();
    if (!partName) {
      showToast("error", "请填写零件名称");
      return;
    }
    const qty = parseQty(createQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      showToast("error", "数量必须是大于 0 的整数");
      return;
    }
    setCreateBusy(true);
    try {
      const res = await upsertManualPrepItem({
        partName,
        partType: createType.trim(),
        quantity: qty,
        note: createNote.trim(),
        source: "manual",
        mode: "add",
      });
      showToast(res.success ? "success" : "error", res.message);
      if (res.success) {
        setCreateName("");
        setCreateNote("");
        setCreateQty("1");
        await reloadList();
      }
    } finally {
      setCreateBusy(false);
    }
  }, [createName, createType, createQty, createNote, reloadList, showToast]);

  const handlePickConfirm = useCallback(async () => {
    if (!picked) return;
    const qty = parseQty(pickQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      showToast("error", "数量必须是大于 0 的整数");
      return;
    }
    setPickBusy(true);
    try {
      const res = await upsertManualPrepItem({
        partName: picked.partName,
        partType: picked.partType,
        quantity: qty,
        note: pickNote.trim(),
        source: "thumbnail",
        mode: "add",
        thumbnailRecordId: picked.thumbnailRecordId,
        partPath: picked.partPath,
      });
      showToast(res.success ? "success" : "error", res.message);
      if (res.success) {
        setPicked(null);
        setPickQty("1");
        setPickNote("");
        await reloadList();
      }
    } finally {
      setPickBusy(false);
    }
  }, [picked, pickQty, pickNote, reloadList, showToast]);

  const startEditQuantity = useCallback((it: ManualPrepItem) => {
    setEditingId(it.id);
    setEditingValue(String(it.quantity));
  }, []);

  const cancelEditQuantity = useCallback(() => {
    setEditingId(null);
    setEditingValue("");
  }, []);

  const commitEditQuantity = useCallback(
    async (it: ManualPrepItem) => {
      const n = parseQty(editingValue);
      if (!Number.isFinite(n) || n < 0) {
        showToast("error", "数量必须是 ≥ 0 的整数");
        return;
      }
      if (n === it.quantity) {
        cancelEditQuantity();
        return;
      }
      const res = await setManualPrepQuantity({ id: it.id, quantity: n });
      showToast(res.success ? "success" : "error", res.message);
      cancelEditQuantity();
      if (res.success) await reloadList();
    },
    [editingValue, cancelEditQuantity, reloadList, showToast],
  );

  const handleDelete = useCallback(
    async (it: ManualPrepItem) => {
      if (!window.confirm(`删除「${it.partName}」？此操作会写入创建记录。`)) return;
      const res = await deleteManualPrepItem(it.id);
      showToast(res.success ? "success" : "error", res.message);
      if (res.success) await reloadList();
    },
    [reloadList, showToast],
  );

  const handleLookupMachines = useCallback(async (it: ManualPrepItem) => {
    setMachineQuery({
      partName: it.partName,
      prepQuantity: it.quantity,
      loading: true,
      error: "",
      machines: [],
      expanded: null,
    });
    const res = await lookupManualPrepMachines(it.partName);
    setMachineQuery({
      partName: it.partName,
      prepQuantity: it.quantity,
      loading: false,
      error: res.success ? "" : res.message,
      machines: res.machines,
      expanded: null,
    });
    if (!res.success) showToast("error", res.message);
  }, [showToast]);

  const existingQty = picked ? qtyByName.get(picked.partName.toLowerCase()) : undefined;

  return (
    <div className="workflow-shell manual-prep-page">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>手动备料数据库</div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            独立本机 SQLite（与零件库存、流程大厅备料汇总分开）。可手填零件名创建，或从右侧缩略图列表点选并填写数量。
            每次创建 / 加量都会写入操作记录。点「整机」可按零件 BOM 反查可用于哪些整机。对照全部备料看能做几种整机、各做几台，点右侧「备料计算」。
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" className="primary" onClick={() => requestRootTab("materialPrepCalc")}>
            备料计算
          </button>
          <button type="button" disabled={loading} onClick={() => void reloadList({ notify: true })}>
            {loading ? "加载中…" : "刷新清单"}
          </button>
          <button type="button" disabled={thumbsLoading} onClick={() => void reloadThumbs(thumbKeyword.trim())}>
            {thumbsLoading ? "缩略图…" : "刷新缩略图"}
          </button>
        </div>
      </header>

      <section className="detail-panel" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <form
          className="asm-toolbar"
          style={{ flexShrink: 0, gap: 8, flexWrap: "wrap", alignItems: "center" }}
          onSubmit={(e) => {
            e.preventDefault();
            void handleManualCreate();
          }}
        >
          <input
            type="text"
            className="form-input"
            placeholder="零件名称"
            value={createName}
            onChange={(e) => setCreateName(e.target.value)}
            style={{ minWidth: 180, padding: "4px 8px" }}
          />
          <select
            className="form-input"
            value={createType}
            onChange={(e) => setCreateType(e.target.value)}
            style={{ padding: "4px 8px" }}
            title="零件类别"
          >
            <option value="">类别（可选）</option>
            {PART_DRAWING_KNOWN_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <input
            type="number"
            className="form-input"
            min={1}
            step={1}
            value={createQty}
            onChange={(e) => setCreateQty(e.target.value)}
            title="数量"
            style={{ width: 88, padding: "4px 8px" }}
          />
          <input
            type="text"
            className="form-input"
            placeholder="备注（可选）"
            value={createNote}
            onChange={(e) => setCreateNote(e.target.value)}
            style={{ minWidth: 140, padding: "4px 8px" }}
          />
          <button type="submit" className="primary" disabled={createBusy}>
            {createBusy ? "创建中…" : "手动创建"}
          </button>
          <span className="toolbar-muted" title={getManualPrepStorageLabel(dbPath)}>
            {dbPath ? dbPath : hint}
          </span>
        </form>

        <div className="manual-prep-body">
          <div className="manual-prep-panel">
            <div className="asm-toolbar" style={{ flexShrink: 0, gap: 8, flexWrap: "wrap" }}>
              <strong>备料清单</strong>
              <input
                type="search"
                className="form-input"
                placeholder="筛选清单"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ minWidth: 160, padding: "4px 8px" }}
              />
              <span className="toolbar-muted">
                {filteredItems.length} / {items.length} 条
              </span>
            </div>
            <div className="manual-prep-scroll">
              <table className="part-status-table">
                <thead>
                  <tr>
                    <th style={{ width: 64 }}>缩略图</th>
                    <th>零件名称</th>
                    <th>类别</th>
                    <th style={{ width: 120 }}>数量</th>
                    <th>来源</th>
                    <th>备注</th>
                    <th>更新时间</th>
                    <th style={{ width: 148 }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredItems.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="toolbar-muted" style={{ padding: "16px 12px" }}>
                        清单为空。手填上方表单创建，或从右侧缩略图点选零件。
                      </td>
                    </tr>
                  ) : (
                    filteredItems.map((it) => {
                      const isEditing = editingId === it.id;
                      return (
                        <tr key={it.id}>
                          <td>
                            <PartThumb
                              partName={it.partName}
                              partPath={it.partPath}
                              thumbnailRecordId={it.thumbnailRecordId}
                              size={48}
                              onPreview={(url, title) => setThumbPreview({ url, title })}
                            />
                          </td>
                          <td>{it.partName}</td>
                          <td>{it.partType || "—"}</td>
                          <td>
                            {isEditing ? (
                              <input
                                type="number"
                                min={0}
                                step={1}
                                value={editingValue}
                                autoFocus
                                onChange={(e) => setEditingValue(e.target.value)}
                                onBlur={() => void commitEditQuantity(it)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    void commitEditQuantity(it);
                                  } else if (e.key === "Escape") {
                                    e.preventDefault();
                                    cancelEditQuantity();
                                  }
                                }}
                                style={{ width: 72, padding: "2px 6px" }}
                              />
                            ) : (
                              <button
                                type="button"
                                className={
                                  it.quantity <= 0
                                    ? "part-drawn-badge part-drawn-badge--todo"
                                    : "part-drawn-badge part-drawn-badge--done"
                                }
                                style={{ cursor: "text", minWidth: 48 }}
                                title="点击修改数量"
                                onClick={() => startEditQuantity(it)}
                              >
                                {it.quantity}
                              </button>
                            )}
                          </td>
                          <td className="toolbar-muted">{sourceLabel(it.source)}</td>
                          <td className="toolbar-muted">{it.note || "—"}</td>
                          <td className="toolbar-muted">{formatTimestamp(it.updatedAt)}</td>
                          <td>
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ padding: "2px 8px", fontSize: 12 }}
                              title="结合整机 BOM，查询该零件可用于哪些整机"
                              onClick={() => void handleLookupMachines(it)}
                            >
                              整机
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ padding: "2px 8px", fontSize: 12, marginLeft: 4 }}
                              onClick={() => startEditQuantity(it)}
                            >
                              改
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ padding: "2px 8px", fontSize: 12, marginLeft: 4 }}
                              onClick={() => void handleDelete(it)}
                            >
                              删
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="manual-prep-panel">
            <div className="asm-toolbar" style={{ flexShrink: 0, gap: 8, flexWrap: "wrap" }}>
              <strong>从缩略图创建</strong>
              <input
                type="search"
                className="form-input"
                placeholder="搜索缩略图库零件名"
                value={thumbKeyword}
                onChange={(e) => setThumbKeyword(e.target.value)}
                style={{ minWidth: 180, padding: "4px 8px" }}
              />
              <span className="toolbar-muted">
                {thumbsLoading ? "加载中…" : `${thumbs.length} 个`}
              </span>
            </div>
            <div className="manual-prep-thumb-grid">
              {thumbs.length === 0 && !thumbsLoading ? (
                <p className="toolbar-muted" style={{ padding: 12 }}>
                  未找到缩略图。出图尺寸库或 part_thumbnails.db 中有图的零件会出现在这里。
                </p>
              ) : (
                thumbs.map((it) => {
                  const inPrep = qtyByName.get(it.partName.toLowerCase());
                  return (
                    <button
                      key={`${it.source}:${it.partName}`}
                      type="button"
                      className="manual-prep-thumb-card"
                      title={`点击创建「${it.partName}」`}
                      onClick={() => {
                        setPicked(it);
                        setPickQty("1");
                        setPickNote("");
                      }}
                    >
                      {it.hasThumbnail ? (
                        <img
                          src={resolveThumbSrc(it)}
                          alt={it.partName}
                          loading="lazy"
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).style.visibility = "hidden";
                          }}
                        />
                      ) : (
                        <span className="manual-prep-thumb-empty">无图</span>
                      )}
                      <span className="manual-prep-thumb-name">{it.partName}</span>
                      <span className="manual-prep-thumb-meta">
                        {it.partType || it.unfoldedDimension || it.specDimension || "—"}
                      </span>
                      {inPrep != null ? (
                        <span className="manual-prep-thumb-badge">已备 {inPrep}</span>
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <details
          className="manual-prep-events"
          open={showEvents}
          onToggle={(e) => setShowEvents((e.target as HTMLDetailsElement).open)}
        >
          <summary>创建记录（{events.length}）</summary>
          <div className="manual-prep-scroll" style={{ maxHeight: 220 }}>
            <table className="part-status-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>动作</th>
                  <th>零件</th>
                  <th>结果数量</th>
                  <th>变化</th>
                  <th>来源</th>
                  <th>备注</th>
                </tr>
              </thead>
              <tbody>
                {events.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="toolbar-muted" style={{ padding: "12px" }}>
                      尚无操作记录。
                    </td>
                  </tr>
                ) : (
                  events.map((ev) => (
                    <tr key={ev.id}>
                      <td className="toolbar-muted">{formatTimestamp(ev.createdAt)}</td>
                      <td>{actionLabel(ev.action)}</td>
                      <td>{ev.partName}</td>
                      <td>{ev.quantity ?? "—"}</td>
                      <td>
                        {ev.delta == null
                          ? "—"
                          : ev.delta > 0
                            ? `+${ev.delta}`
                            : String(ev.delta)}
                      </td>
                      <td className="toolbar-muted">{sourceLabel(ev.source)}</td>
                      <td className="toolbar-muted">{ev.note || "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </details>
      </section>

      {toast ? (
        <div
          className="toast"
          style={
            toast.kind === "error"
              ? { background: "#fde2e2", color: "#a40000" }
              : toast.kind === "success"
                ? { background: "#e6f7ec", color: "#1f8a3a" }
                : undefined
          }
        >
          {toast.text}
        </div>
      ) : null}

      {picked ? (
        <div
          className="graph-image-modal"
          onClick={() => !pickBusy && setPicked(null)}
          role="dialog"
          aria-modal="true"
          aria-label="从缩略图创建零件"
        >
          <div className="graph-image-modal-inner manual-prep-dialog" onClick={(e) => e.stopPropagation()}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>从缩略图加入备料</div>
            <div className="manual-prep-dialog-preview">
              <PartThumb
                partName={picked.partName}
                partPath={picked.partPath}
                thumbnailRecordId={picked.thumbnailRecordId}
                size={96}
                onPreview={(url, title) => setThumbPreview({ url, title })}
              />
              <div>
                <div style={{ fontWeight: 600 }}>{picked.partName}</div>
                <div className="toolbar-muted">{picked.partType || "未分类"}</div>
                {picked.unfoldedDimension || picked.specDimension ? (
                  <div className="toolbar-muted">
                    规格 {picked.unfoldedDimension || picked.specDimension}
                  </div>
                ) : null}
                {existingQty != null ? (
                  <div className="toolbar-muted">清单中已有 {existingQty}，本次将累加。</div>
                ) : (
                  <div className="toolbar-muted">将作为新零件写入手动备料库。</div>
                )}
              </div>
            </div>
            <div className="manual-prep-dialog-machines">
              <div style={{ fontWeight: 600, marginBottom: 4 }}>来自整机</div>
              {pickMachines?.loading ? (
                <div className="toolbar-muted">正在对照零件 BOM 查询所属整机…</div>
              ) : pickMachines?.error ? (
                <div className="toolbar-muted">{pickMachines.error}</div>
              ) : !pickMachines?.machines.length ? (
                <div className="toolbar-muted">整机 BOM 中未找到该零件（已排除目录页）。</div>
              ) : (
                pickMachines.machines.map((row) => {
                  const qtyLabel =
                    row.quantityMin !== row.quantityMax
                      ? `每台 ${row.quantityPerMachine}（${row.quantityMin}–${row.quantityMax}）`
                      : `每台 ${row.quantityPerMachine}`;
                  const orders = [
                    ...new Set(
                      row.sources
                        .map((s) => s.orderFolderName)
                        .filter((n): n is string => Boolean(n)),
                    ),
                  ];
                  return (
                    <div key={row.machineName} className="manual-prep-dialog-machine-row">
                      <div>
                        <div>{row.machineName}</div>
                        {orders.length ? (
                          <div className="toolbar-muted">{orders.join("、")}</div>
                        ) : null}
                        <div className="toolbar-muted">
                          {row.dimension ? `规格 ${row.dimension}` : "规格 —"}
                        </div>
                      </div>
                      <span className="toolbar-muted" style={{ flexShrink: 0 }}>
                        {qtyLabel}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
            <label className="manual-prep-dialog-field">
              数量
              <input
                type="number"
                min={1}
                step={1}
                value={pickQty}
                autoFocus
                onChange={(e) => setPickQty(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handlePickConfirm();
                  }
                }}
              />
            </label>
            <label className="manual-prep-dialog-field">
              备注
              <input
                type="text"
                value={pickNote}
                onChange={(e) => setPickNote(e.target.value)}
                placeholder="可选"
              />
            </label>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
              <button type="button" disabled={pickBusy} onClick={() => setPicked(null)}>
                取消
              </button>
              <button type="button" className="primary" disabled={pickBusy} onClick={() => void handlePickConfirm()}>
                {pickBusy ? "写入中…" : "加入备料"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {machineQuery ? (
        <div
          className="graph-image-modal"
          onClick={() => setMachineQuery(null)}
          role="dialog"
          aria-modal="true"
          aria-label="零件可用于哪些整机"
        >
          <div
            className="graph-image-modal-inner manual-prep-machines-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
              <div>
                <div style={{ fontWeight: 700 }}>「{machineQuery.partName}」可用于哪些整机</div>
                <div className="toolbar-muted">
                  备料数量 {machineQuery.prepQuantity}
                  {machineQuery.loading
                    ? " · 正在查询整机 BOM…"
                    : machineQuery.error
                      ? ` · ${machineQuery.error}`
                      : ` · ${machineQuery.machines.length} 种整机`}
                </div>
              </div>
              <button type="button" className="graph-image-close" onClick={() => setMachineQuery(null)}>
                关闭
              </button>
            </div>
            <div className="manual-prep-scroll" style={{ maxHeight: "min(70vh, 560px)" }}>
              {machineQuery.loading ? (
                <p className="toolbar-muted" style={{ padding: 16 }}>
                  正在对照零件 BOM 查询…
                </p>
              ) : machineQuery.machines.length === 0 ? (
                <p className="toolbar-muted" style={{ padding: 16 }}>
                  {machineQuery.error || "整机 BOM 中未找到该零件（已排除目录页）。"}
                </p>
              ) : (
                <table className="part-status-table">
                  <thead>
                    <tr>
                      <th>整机</th>
                      <th style={{ width: 88 }}>每台用量</th>
                      <th style={{ width: 96 }}>约可做台数</th>
                      <th>类别</th>
                      <th>规格</th>
                      <th style={{ width: 88 }}>来源</th>
                    </tr>
                  </thead>
                  <tbody>
                    {machineQuery.machines.map((row) => {
                      const open = machineQuery.expanded === row.machineName;
                      const qtyEach = row.quantityPerMachine;
                      const canMake =
                        qtyEach > 0 ? Math.floor(machineQuery.prepQuantity / qtyEach) : null;
                      const qtyLabel =
                        row.quantityMin !== row.quantityMax
                          ? `${qtyEach}（${row.quantityMin}–${row.quantityMax}）`
                          : String(qtyEach);
                      return (
                        <Fragment key={row.machineName}>
                          <tr>
                            <td>{row.machineName}</td>
                            <td>{qtyLabel}</td>
                            <td style={{ fontWeight: 600 }}>
                              {canMake == null ? "—" : `${canMake} 台`}
                            </td>
                            <td className="toolbar-muted">{row.categoryGroup || "—"}</td>
                            <td className="toolbar-muted">{row.dimension || "—"}</td>
                            <td>
                              <button
                                type="button"
                                className="btn-secondary"
                                style={{ padding: "2px 8px", fontSize: 12 }}
                                onClick={() =>
                                  setMachineQuery((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          expanded: open ? null : row.machineName,
                                        }
                                      : prev,
                                  )
                                }
                              >
                                {open ? "收起" : `${row.sourceCount} 处`}
                              </button>
                            </td>
                          </tr>
                          {open ? (
                            <tr className="manual-prep-machine-source-row">
                              <td colSpan={6}>
                                <table className="part-status-table">
                                  <thead>
                                    <tr>
                                      <th>订单/项目</th>
                                      <th>装配体</th>
                                      <th>整机分段</th>
                                      <th>数量</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {row.sources.map((s, idx) => (
                                      <tr key={`${s.exportId}-${s.sectionName}-${idx}`}>
                                        <td title={s.orderFolder ?? undefined}>
                                          {s.orderFolderName || "—"}
                                        </td>
                                        <td title={s.assemblyPath}>
                                          {s.assemblyDisplayName || "—"}
                                        </td>
                                        <td>{s.sectionName || "—"}</td>
                                        <td>{s.quantity}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
            <div className="toolbar-muted" style={{ fontSize: 12 }}>
              数据来自零件 BOM（喷漆单位零件BOM）的整机分段；约可做台数 = 备料数量 ÷ 该整机每台用量（向下取整）。若全部用于某一种整机，不能同时计入其它机型。
            </div>
          </div>
        </div>
      ) : null}

      {thumbPreview ? (
        <div
          className="graph-image-modal"
          onClick={() => setThumbPreview(null)}
          role="dialog"
          aria-modal="true"
          aria-label="缩略图大图"
        >
          <div className="graph-image-modal-inner" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="graph-image-close" onClick={() => setThumbPreview(null)}>
              关闭
            </button>
            <img src={thumbPreview.url} alt={thumbPreview.title} />
            <div className="toolbar-muted">{thumbPreview.title}</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
