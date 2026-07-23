import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  deletePartInventoryItem,
  ensureCloudInventoryTable,
  getPartInventoryStorageLabel,
  listPartInventoryItems,
  pingCloudInventory,
  setPartInventoryItemQuantity,
} from "./partInventoryApi";
import type { PartInventoryItem } from "./partInventoryTypes";
import { PART_DRAWING_KNOWN_TYPES, normalizePartDrawingDisplayType } from "./partDrawingStatusTypes";

/** 自定义事件：从「零件出图状态」页批量入库/出库后，通知本页刷新 */
export const PART_INVENTORY_CHANGED_EVENT = "part-inventory:changed";

/** 自定义事件：保留以兼容旧调用（本页不再提供对话框，仅刷新数据） */
export const PART_INVENTORY_OPEN_INBOUND_EVENT = "part-inventory:open-inbound";

type ToastKind = "info" | "success" | "error";
type ToastState = { kind: ToastKind; text: string } | null;

const ALL_TYPES = ["", ...PART_DRAWING_KNOWN_TYPES];

function parseIntStrict(raw: string): number {
  const t = (raw ?? "").trim();
  if (!t) return NaN;
  const n = Number(t);
  if (!Number.isFinite(n)) return NaN;
  return Math.floor(n);
}

function formatTimestamp(ts: number | null | undefined): string {
  if (!ts || !Number.isFinite(ts)) return "—";
  return new Date(ts).toLocaleString("zh-CN", { hour12: false });
}

export default function PartInventoryPage() {
  const [items, setItems] = useState<PartInventoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [hint, setHint] = useState("尚未加载");
  const [toast, setToast] = useState<ToastState>(null);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [showZero, setShowZero] = useState(false);

  const [cloudEndpoint, setCloudEndpoint] = useState<string>("");
  const [cloudTable, setCloudTable] = useState<string>("");
  const [cloudStatus, setCloudStatus] = useState<"unknown" | "ok" | "down" | "initing">(
    "unknown",
  );
  const [initBusy, setInitBusy] = useState(false);

  /** 内联编辑数量：当前正在编辑的零件 id */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState<string>("");

  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((kind: ToastKind, text: string) => {
    if (toastTimerRef.current != null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ kind, text });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const reload = useCallback(
    async (options?: { notify?: boolean; silent?: boolean }) => {
      setLoading(true);
      try {
        const res = await listPartInventoryItems();
        setItems(res.items);
        setUpdatedAt(res.updatedAt);
        setHint(res.message || (res.success ? "ok" : "加载失败"));
        if (options?.notify && !options.silent) {
          showToast(res.success ? "success" : "error", res.message || "ok");
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setHint(msg);
        if (!options?.silent) showToast("error", msg);
      } finally {
        setLoading(false);
      }
    },
    [showToast],
  );

  const refreshCloudStatus = useCallback(async () => {
    const res = await pingCloudInventory();
    if (res.endpoint) setCloudEndpoint(res.endpoint);
    if (res.table) setCloudTable(res.table);
    if (res.success) {
      setCloudStatus("ok");
    } else {
      setCloudStatus("down");
    }
  }, []);

  useEffect(() => {
    void reload({ silent: true });
    void refreshCloudStatus();
  }, [reload, refreshCloudStatus]);

  useEffect(() => {
    const handler = (): void => {
      void reload({ silent: true });
    };
    window.addEventListener(PART_INVENTORY_CHANGED_EVENT, handler);
    return (): void => window.removeEventListener(PART_INVENTORY_CHANGED_EVENT, handler);
  }, [reload]);

  useEffect(() => {
    return (): void => {
      if (toastTimerRef.current != null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const handleInitCloudTable = useCallback(async () => {
    setInitBusy(true);
    setCloudStatus("initing");
    try {
      const res = await ensureCloudInventoryTable();
      if (res.endpoint) setCloudEndpoint(res.endpoint);
      if (res.table) setCloudTable(res.table);
      if (res.success) {
        showToast("success", res.message || "公网表已就绪");
        setCloudStatus("ok");
        await reload({ silent: true });
      } else {
        showToast("error", res.message || "初始化失败");
        setCloudStatus("down");
      }
    } catch (e) {
      showToast("error", e instanceof Error ? e.message : String(e));
      setCloudStatus("down");
    } finally {
      setInitBusy(false);
    }
  }, [reload, showToast]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const tf = typeFilter.trim();
    return items.filter((it) => {
      if (
        tf &&
        normalizePartDrawingDisplayType(it.partType) !== normalizePartDrawingDisplayType(tf)
      ) {
        return false;
      }
      if (!showZero && it.quantity <= 0) return false;
      if (!q) return true;
      const hay = `${it.partName} ${it.partType} ${it.note}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, search, typeFilter, showZero]);

  const totalsByType = useMemo(() => {
    const map = new Map<string, { count: number; quantity: number }>();
    for (const it of items) {
      const t = normalizePartDrawingDisplayType(it.partType) || "其他";
      const cur = map.get(t) ?? { count: 0, quantity: 0 };
      cur.count += 1;
      cur.quantity += it.quantity;
      map.set(t, cur);
    }
    return map;
  }, [items]);

  const startEditQuantity = useCallback((it: PartInventoryItem) => {
    setEditingId(it.id);
    setEditingValue(String(it.quantity));
  }, []);

  const cancelEditQuantity = useCallback(() => {
    setEditingId(null);
    setEditingValue("");
  }, []);

  const commitEditQuantity = useCallback(
    async (it: PartInventoryItem) => {
      const n = parseIntStrict(editingValue);
      if (!Number.isFinite(n) || n < 0) {
        showToast("error", "数量必须是非负整数");
        return;
      }
      if (n === it.quantity) {
        cancelEditQuantity();
        return;
      }
      try {
        const res = await setPartInventoryItemQuantity({ id: it.id, quantity: n });
        if (!res.success) {
          showToast("error", res.message || "修改失败");
          return;
        }
        showToast("success", res.message || "已修改");
        cancelEditQuantity();
        await reload({ silent: true });
      } catch (e) {
        showToast("error", e instanceof Error ? e.message : String(e));
      }
    },
    [editingValue, reload, showToast, cancelEditQuantity],
  );

  const handleDelete = useCallback(
    async (it: PartInventoryItem) => {
      const ok = window.confirm(
        `确定删除「${it.partName}（${it.partType}）」库存记录？该操作不可撤销。`,
      );
      if (!ok) return;
      try {
        const res = await deletePartInventoryItem(it.id);
        if (!res.success) {
          showToast("error", res.message || "删除失败");
          return;
        }
        showToast("success", res.message || "已删除");
        await reload({ silent: true });
      } catch (e) {
        showToast("error", e instanceof Error ? e.message : String(e));
      }
    },
    [reload, showToast],
  );

  const cloudStatusLabel =
    cloudStatus === "ok"
      ? "✓ 公网 MySQL 可达"
      : cloudStatus === "down"
        ? "✗ 公网 MySQL 不可达"
        : cloudStatus === "initing"
          ? "… 正在初始化"
          : "? 未检测";

  const cloudStatusColor =
    cloudStatus === "ok"
      ? "#1f8a3a"
      : cloudStatus === "down"
        ? "#a40000"
        : cloudStatus === "initing"
          ? "#1664ff"
          : "#666";

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>零件库存（公网 MySQL）</div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            <strong>数据存在公网</strong>：走 chat-proxy（默认{" "}
            <code>http://127.0.0.1:8787</code>）→ InfinityFree MySQL 代理
            （<code>api_db_proxy.php</code>）。多端数据共享，但出入库动作请在
            <strong>「零件出图状态」</strong>页操作（按当前可见行批量入库/出库，或点单行 +/-）。
            本页用于浏览、改单条数量、删除，以及首次使用前点「初始化云端表」创建公网表。
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            className="primary"
            disabled={initBusy}
            onClick={() => void handleInitCloudTable()}
            title="在公网 MySQL 上确保 part_inventory__part_inventory 表存在（首次使用必点）"
          >
            {initBusy ? "初始化中…" : "初始化云端表"}
          </button>
          <button
            type="button"
            onClick={() => void refreshCloudStatus()}
            title="健康检查：测试 chat-proxy → 公网 MySQL 是否可达"
          >
            检测连接
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void reload({ notify: true })}
            title="重新拉取公网库存"
          >
            {loading ? "加载中…" : "刷新"}
          </button>
        </div>
      </header>

      <section
        className="detail-panel"
        style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}
      >
        <div className="asm-toolbar" style={{ flexShrink: 0, gap: 12, flexWrap: "wrap" }}>
          <span
            className="toolbar-muted"
            style={{ color: cloudStatusColor, fontWeight: 600 }}
            title={getPartInventoryStorageLabel()}
          >
            {cloudStatusLabel}
          </span>
          {cloudEndpoint ? (
            <span className="toolbar-muted" style={{ fontSize: 11 }}>
              API: <code>{cloudEndpoint}</code>
            </span>
          ) : null}
          {cloudTable ? (
            <span className="toolbar-muted" style={{ fontSize: 11 }}>
              Table: <code>{cloudTable}</code>
            </span>
          ) : null}
        </div>
        <div className="asm-toolbar" style={{ flexShrink: 0, gap: 12, flexWrap: "wrap" }}>
          <input
            type="text"
            className="form-input"
            placeholder="搜索零件名称 / 类别 / 备注"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ minWidth: 220, padding: "4px 8px" }}
          />
          <select
            className="form-input"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            title="按零件类别筛选"
            style={{ padding: "4px 8px" }}
          >
            {ALL_TYPES.map((t) => (
              <option key={t || "__all__"} value={t}>
                {t ? t : "全部类别"}
              </option>
            ))}
          </select>
          <label
            className="toolbar-muted"
            style={{ display: "flex", gap: 6, alignItems: "center" }}
            title="显示数量为 0 的零件"
          >
            <input
              type="checkbox"
              checked={showZero}
              onChange={(e) => setShowZero(e.target.checked)}
            />
            显示 0 库存
          </label>
          <span className="toolbar-muted">
            共 {items.length} 条 · 已显示 {filteredItems.length} 条 · 更新时间 {formatTimestamp(updatedAt)}
          </span>
          <span className="toolbar-muted">{hint}</span>
        </div>

        {items.length > 0 ? (
          <div className="asm-toolbar" style={{ flexShrink: 0, gap: 6, flexWrap: "wrap" }}>
            <span
              onClick={() => setTypeFilter("")}
              style={{
                cursor: "pointer",
                padding: "2px 8px",
                borderRadius: 4,
                background: typeFilter === "" ? "#e8f3ff" : "#f0f1f3",
                border: typeFilter === "" ? "1px solid #1664ff" : "1px solid transparent",
                color: typeFilter === "" ? "#1664ff" : "#333",
                fontWeight: typeFilter === "" ? 600 : 400,
                fontSize: 12,
                userSelect: "none",
              }}
              title="查看全部类别"
            >
              全部 {items.length}
            </span>
            {Array.from(totalsByType.entries())
              .sort((a, b) => a[0].localeCompare(b[0], "zh-CN"))
              .map(([t, stat]) => {
                const isActive =
                  typeFilter !== "" &&
                  normalizePartDrawingDisplayType(typeFilter) ===
                    normalizePartDrawingDisplayType(t);
                return (
                  <span
                    key={t}
                    onClick={() => setTypeFilter(isActive ? "" : t)}
                    style={{
                      cursor: "pointer",
                      padding: "2px 8px",
                      borderRadius: 4,
                      background: isActive ? "#e8f3ff" : "#f0f1f3",
                      border: isActive ? "1px solid #1664ff" : "1px solid transparent",
                      color: isActive ? "#1664ff" : "#333",
                      fontWeight: isActive ? 600 : 400,
                      fontSize: 12,
                      userSelect: "none",
                    }}
                    title={isActive ? "点击取消筛选" : `点击筛选${t}`}
                  >
                    {t} {stat.count} / 库存 {stat.quantity}
                  </span>
                );
              })}
          </div>
        ) : null}

        <div className="detail-scroll" style={{ flex: 1, minHeight: 0 }}>
          <div style={{ overflow: "auto", borderRadius: 8, border: "1px solid #e5e6eb" }}>
            <table className="part-status-table">
              <thead>
                <tr>
                  <th>零件名称</th>
                  <th>零件类别</th>
                  <th style={{ width: 140 }}>当前库存</th>
                  <th>备注</th>
                  <th>更新时间</th>
                  <th style={{ width: 100 }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="toolbar-muted" style={{ padding: "16px 12px" }}>
                      {cloudStatus === "down"
                        ? "公网 MySQL 不可达。请先在「零件出图状态」页确认 chat-proxy 启动，或点击「初始化云端表」/「检测连接」排查。"
                        : "暂无库存数据。点击「初始化云端表」创建表后，再到「零件出图状态」页批量入库。"}
                    </td>
                  </tr>
                ) : (
                  filteredItems.map((it) => {
                    const isEditing = editingId === it.id;
                    return (
                      <tr key={it.id}>
                        <td>{it.partName}</td>
                        <td>{it.partType}</td>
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
                              style={{ width: 96, padding: "2px 6px" }}
                            />
                          ) : (
                            <button
                              type="button"
                              className={
                                it.quantity <= 0
                                  ? "part-drawn-badge part-drawn-badge--todo"
                                  : "part-drawn-badge part-drawn-badge--done"
                              }
                              style={{ cursor: "text", minWidth: 56 }}
                              title="点击修改数量"
                              onClick={() => startEditQuantity(it)}
                            >
                              {it.quantity}
                            </button>
                          )}
                        </td>
                        <td className="toolbar-muted">{it.note || "—"}</td>
                        <td className="toolbar-muted">{formatTimestamp(it.updatedAt)}</td>
                        <td>
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: "2px 8px", fontSize: 12 }}
                            onClick={() => startEditQuantity(it)}
                            title="修改数量"
                          >
                            改
                          </button>
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: "2px 8px", fontSize: 12, marginLeft: 4 }}
                            onClick={() => void handleDelete(it)}
                            title="删除该库存记录"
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
    </div>
  );
}
