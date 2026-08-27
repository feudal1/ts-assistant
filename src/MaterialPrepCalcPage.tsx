import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getAssemblyBomItemThumbnailUrl } from "./assemblyBomApi";
import { getElectronApi, isElectron } from "./electronApi";
import { computeManualPrepCapacity, upsertManualPrepItem } from "./manualMaterialPrepApi";
import type { ManualPrepCapacityMachine, ManualPrepCapacityPart } from "./manualMaterialPrepTypes";
import { requestRootTab } from "./rootTabs";

type ToastKind = "info" | "success" | "error";
type ToastState = { kind: ToastKind; text: string } | null;
type FilterKind = "all" | "makeable" | "missing";

const THUMB_SIZE = 48;

function capacityRowKey(m: ManualPrepCapacityMachine): string {
  return m.machineKey || `${m.orderFolderName}\0${m.machineName}`;
}

function orderGroupLabel(m: ManualPrepCapacityMachine): string {
  return (m.orderFolderName || m.assemblyDisplayName || "未分订单").trim();
}

type PrepMachineUrlSel = {
  machineName: string;
  orderFolderName: string;
  targetUnits: number;
};

function readPrepMachineFromUrl(): PrepMachineUrlSel | null {
  try {
    const p = new URLSearchParams(window.location.search);
    const machineName = (p.get("prepMachineName") ?? "").trim();
    if (!machineName) return null;
    return {
      machineName,
      orderFolderName: (p.get("prepOrderFolderName") ?? "").trim(),
      targetUnits: parsePositiveInt(p.get("targetUnits") ?? "", 1),
    };
  } catch {
    return null;
  }
}

function matchesPrepMachine(m: ManualPrepCapacityMachine, sel: PrepMachineUrlSel): boolean {
  if (m.machineName !== sel.machineName) return false;
  return (m.orderFolderName || "").trim() === sel.orderFolderName;
}

function parsePositiveInt(raw: string, fallback = 1): number {
  const n = Math.floor(Number((raw ?? "").trim()));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return n;
}

function parseNonNegativeInt(raw: string): number {
  const n = Math.floor(Number((raw ?? "").trim()));
  if (!Number.isFinite(n) || n < 0) return NaN;
  return n;
}

function partNameKey(name: string): string {
  return (name ?? "").trim().toLowerCase();
}

/** 改某一零件备料数量后，本地重算各整机可做台数 / 差件（随后仍会向服务端刷新）。 */
function applyPrepQuantityLocally(
  machines: ManualPrepCapacityMachine[],
  partName: string,
  prepQuantity: number,
  targetUnits: number,
): ManualPrepCapacityMachine[] {
  const key = partNameKey(partName);
  const qty = Math.max(0, Math.floor(prepQuantity));
  const units = Math.max(1, Math.floor(targetUnits) || 1);
  return machines.map((m) => {
    let partsChanged = false;
    const parts = m.parts.map((p) => {
      if (partNameKey(p.partName) !== key) return p;
      partsChanged = true;
      const need = p.quantityPerMachine;
      const partCanMake = need > 0 ? Math.floor(qty / need) : 0;
      const shortage = Math.max(0, need * units - qty);
      return { ...p, prepQuantity: qty, canMakeCount: partCanMake, shortage };
    });
    if (!partsChanged) return m;
    let canMakeCount = Number.POSITIVE_INFINITY;
    let missingPartCount = 0;
    for (const p of parts) {
      if (p.quantityPerMachine <= 0) continue;
      if (p.canMakeCount < canMakeCount) canMakeCount = p.canMakeCount;
      if (p.shortage > 0) missingPartCount += 1;
    }
    if (!Number.isFinite(canMakeCount)) canMakeCount = 0;
    return {
      ...m,
      parts,
      canMakeCount: Math.max(0, Math.floor(canMakeCount)),
      missingPartCount,
    };
  });
}

function PartThumb({
  partName,
  size = THUMB_SIZE,
  onPreview,
}: {
  partName: string;
  size?: number;
  onPreview?: (url: string, title: string) => void;
}) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    setSrc(getAssemblyBomItemThumbnailUrl(partName));
  }, [partName]);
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

export default function MaterialPrepCalcPage() {
  const prepFromUrl = useMemo(() => readPrepMachineFromUrl(), []);
  const partsOnly = prepFromUrl != null;

  const [machines, setMachines] = useState<ManualPrepCapacityMachine[]>([]);
  const [loading, setLoading] = useState(false);
  const [hint, setHint] = useState("尚未计算");
  const [prepItemCount, setPrepItemCount] = useState(0);
  const [makeableMachineCount, setMakeableMachineCount] = useState(0);
  const [computedTargetUnits, setComputedTargetUnits] = useState(1);
  const [toast, setToast] = useState<ToastState>(null);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterKind>("all");
  const [targetUnitsRaw, setTargetUnitsRaw] = useState(() =>
    prepFromUrl ? String(prepFromUrl.targetUnits) : "1",
  );
  const [thumbPreview, setThumbPreview] = useState<{ url: string; title: string } | null>(null);
  const [editingPartName, setEditingPartName] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const [savingPartName, setSavingPartName] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const editingPartNameRef = useRef<string | null>(null);
  const savingPartNameRef = useRef<string | null>(null);
  const skipCommitRef = useRef(false);

  const showToast = useCallback((kind: ToastKind, text: string) => {
    if (toastTimerRef.current != null) window.clearTimeout(toastTimerRef.current);
    setToast({ kind, text });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const reload = useCallback(
    async (options?: { notify?: boolean; targetUnits?: number; silent?: boolean }) => {
      const targetUnits = Math.max(
        1,
        Math.floor(options?.targetUnits ?? parsePositiveInt(targetUnitsRaw, 1)),
      );
      if (!options?.silent) setLoading(true);
      try {
        const res = await computeManualPrepCapacity({ targetUnits, includeAllParts: true });
        setMachines(res.machines);
        setPrepItemCount(res.prepItemCount);
        setMakeableMachineCount(res.makeableMachineCount);
        setComputedTargetUnits(res.targetUnits || targetUnits);
        setHint(res.message || (res.success ? "ok" : "计算失败"));
        if (options?.notify) {
          showToast(res.success ? "success" : "error", res.message || "ok");
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setHint(msg);
        if (options?.notify) showToast("error", msg);
      } finally {
        if (!options?.silent) setLoading(false);
      }
    },
    [targetUnitsRaw, showToast],
  );

  useEffect(() => {
    void reload();
    const onVis = () => {
      if (document.visibilityState !== "visible") return;
      if (editingPartNameRef.current || savingPartNameRef.current) return;
      void reload({ silent: true });
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (editingPartNameRef.current || savingPartNameRef.current) return;
      void reload({ silent: true });
    }, 8000);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current != null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const filteredMachines = useMemo(() => {
    const q = search.trim().toLowerCase();
    return machines.filter((m) => {
      if (filter === "makeable" && m.canMakeCount <= 0) return false;
      if (filter === "missing" && m.canMakeCount > 0) return false;
      if (!q) return true;
      const hay = `${m.machineName} ${m.assemblyDisplayName} ${m.orderFolderName}`.toLowerCase();
      return hay.includes(q);
    });
  }, [machines, search, filter]);

  const selected = useMemo(
    () =>
      prepFromUrl ? (machines.find((m) => matchesPrepMachine(m, prepFromUrl)) ?? null) : null,
    [machines, prepFromUrl],
  );

  const visibleParts: ManualPrepCapacityPart[] = selected?.parts ?? [];

  const openMachinePartsPopup = useCallback(
    (m: ManualPrepCapacityMachine) => {
      const units = String(computedTargetUnits || parsePositiveInt(targetUnitsRaw, 1));
      const order = (m.orderFolderName || "").trim();
      const api = getElectronApi();
      if (api?.openDetachedWindow) {
        void api.openDetachedWindow("materialPrepCalc", {
          mode: "popup",
          prepMachineName: m.machineName,
          ...(order ? { prepOrderFolderName: order } : {}),
          targetUnits: units,
        });
        return;
      }
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("initialTab", "materialPrepCalc");
        url.searchParams.set("detached", "1");
        url.searchParams.set("windowMode", "popup");
        url.searchParams.set("prepMachineName", m.machineName);
        if (order) url.searchParams.set("prepOrderFolderName", order);
        else url.searchParams.delete("prepOrderFolderName");
        url.searchParams.set("targetUnits", units);
        url.searchParams.delete("hallTab");
        const opened = window.open(url.toString(), "_blank", "noopener,noreferrer");
        if (!opened) showToast("error", "浏览器拦截了新标签，请允许弹出窗口");
      } catch {
        showToast("error", "无法打开零件对照");
      }
    },
    [computedTargetUnits, showToast, targetUnitsRaw],
  );

  const startEditPrepQty = useCallback((p: ManualPrepCapacityPart) => {
    if (savingPartNameRef.current) return;
    skipCommitRef.current = false;
    editingPartNameRef.current = p.partName;
    setEditingPartName(p.partName);
    setEditingValue(String(p.prepQuantity));
  }, []);

  const cancelEditPrepQty = useCallback(() => {
    skipCommitRef.current = true;
    editingPartNameRef.current = null;
    setEditingPartName(null);
    setEditingValue("");
  }, []);

  const commitEditPrepQty = useCallback(
    async (p: ManualPrepCapacityPart) => {
      if (skipCommitRef.current) {
        skipCommitRef.current = false;
        return;
      }
      if (savingPartNameRef.current) return;
      const n = parseNonNegativeInt(editingValue);
      if (!Number.isFinite(n)) {
        showToast("error", "备料数量必须是 ≥ 0 的整数");
        return;
      }
      if (n === p.prepQuantity) {
        cancelEditPrepQty();
        return;
      }
      savingPartNameRef.current = p.partName;
      setSavingPartName(p.partName);
      try {
        const res = await upsertManualPrepItem({
          partName: p.partName,
          partType: p.categoryGroup,
          quantity: n,
          source: "manual",
          mode: "set",
        });
        showToast(res.success ? "success" : "error", res.message);
        if (!res.success) return;
        skipCommitRef.current = true;
        editingPartNameRef.current = null;
        setEditingPartName(null);
        setEditingValue("");
        const next = applyPrepQuantityLocally(machines, p.partName, n, computedTargetUnits);
        setMachines(next);
        setMakeableMachineCount(next.filter((m) => m.canMakeCount > 0).length);
        void reload({ silent: true });
      } finally {
        savingPartNameRef.current = null;
        setSavingPartName(null);
      }
    },
    [editingValue, cancelEditPrepQty, computedTargetUnits, machines, reload, showToast],
  );

  return (
    <div className="workflow-shell manual-prep-page">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>
            {partsOnly
              ? `备料计算 · ${prepFromUrl?.machineName || "零件对照"}`
              : "备料计算"}
          </div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            {partsOnly
              ? `对照「${prepFromUrl?.machineName || "整机"}」${
                  prepFromUrl?.orderFolderName ? ` · ${prepFromUrl.orderFolderName}` : ""
                } 的零件 BOM。点备料数量可改，会写入手动备料清单。本页会自动刷新。`
              : "用当前「手动备料」清单对照整机零件 BOM。同一整机名可以对应多个订单，按订单分行，不会被旧单盖掉。刚标的一般在「全部 / 0 台」。点整机在新标签页打开零件对照（与备料汇总相同）。本页会自动刷新。"}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {partsOnly ? null : (
            <button type="button" className="btn-secondary" onClick={() => requestRootTab("manualMaterialPrep")}>
              手动备料
            </button>
          )}
          <label className="toolbar-muted" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            按
            <input
              type="number"
              className="form-input"
              min={1}
              step={1}
              value={targetUnitsRaw}
              onChange={(e) => setTargetUnitsRaw(e.target.value)}
              onBlur={() => {
                const n = parsePositiveInt(targetUnitsRaw, 1);
                setTargetUnitsRaw(String(n));
                void reload({ targetUnits: n });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  const n = parsePositiveInt(targetUnitsRaw, 1);
                  setTargetUnitsRaw(String(n));
                  void reload({ targetUnits: n, notify: true });
                }
              }}
              title="计算差件时的目标台数"
              style={{ width: 72, padding: "4px 8px" }}
            />
            台算差件
          </label>
          <button type="button" disabled={loading} onClick={() => void reload({ notify: true })}>
            {loading ? "计算中…" : "重新计算"}
          </button>
        </div>
      </header>

      <section className="detail-panel" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        {partsOnly ? (
          <div className="asm-toolbar" style={{ flexShrink: 0, gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <strong>
              {selected
                ? `「${selected.machineName}」零件${selected.orderFolderName ? ` · ${selected.orderFolderName}` : ""}`
                : "零件对照"}
            </strong>
            {selected ? (
              <span className="toolbar-muted">
                可做 {selected.canMakeCount} 台 · 目标 {computedTargetUnits} 台 · 点备料数量可改
              </span>
            ) : (
              <span className="toolbar-muted">{loading ? "正在对照整机 BOM…" : hint}</span>
            )}
          </div>
        ) : (
          <div className="asm-toolbar" style={{ flexShrink: 0, gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input
              type="search"
              className="form-input"
              placeholder="筛选整机或订单名"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ minWidth: 180, padding: "4px 8px" }}
            />
            <button
              type="button"
              className={filter === "all" ? "primary" : "btn-secondary"}
              onClick={() => setFilter("all")}
            >
              全部 {machines.length}
            </button>
            <button
              type="button"
              className={filter === "makeable" ? "primary" : "btn-secondary"}
              onClick={() => setFilter("makeable")}
            >
              可做 {makeableMachineCount}
            </button>
            <button
              type="button"
              className={filter === "missing" ? "primary" : "btn-secondary"}
              onClick={() => setFilter("missing")}
            >
              0 台 {machines.filter((m) => m.canMakeCount <= 0).length}
            </button>
            <span className="toolbar-muted">
              备料 {prepItemCount} 种 · {hint}
            </span>
          </div>
        )}

        <div className="manual-prep-body prep-calc-body">
          {partsOnly ? (
            <div className="manual-prep-panel">
              <div className="manual-prep-scroll">
                {loading && !selected ? (
                  <p className="toolbar-muted" style={{ padding: 16 }}>
                    正在对照整机 BOM…
                  </p>
                ) : !selected ? (
                  <p className="toolbar-muted" style={{ padding: 16 }}>
                    未找到该整机的零件对照，可关闭本页后从备料计算列表再打开。
                  </p>
                ) : visibleParts.length === 0 ? (
                  <p className="toolbar-muted" style={{ padding: 16 }}>
                    该整机 BOM 没有零件行。
                  </p>
                ) : (
                  <table className="part-status-table">
                    <thead>
                      <tr>
                        <th style={{ width: 64 }}>缩略图</th>
                        <th>零件名称</th>
                        <th>类别</th>
                        <th>规格尺寸</th>
                        <th style={{ width: 80 }}>每台用量</th>
                        <th style={{ width: 96 }}>备料数量</th>
                        <th style={{ width: 88 }}>差几个</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleParts.map((p) => {
                        const isEditing = editingPartName === p.partName;
                        const isSaving = savingPartName === p.partName;
                        return (
                          <tr key={p.partName}>
                            <td>
                              <PartThumb
                                partName={p.partName}
                                onPreview={(url, title) => setThumbPreview({ url, title })}
                              />
                            </td>
                            <td>{p.partName}</td>
                            <td className="toolbar-muted">{p.categoryGroup || "—"}</td>
                            <td className="toolbar-muted" title={p.dimension || undefined}>
                              {p.dimension || "—"}
                            </td>
                            <td>{p.quantityPerMachine}</td>
                            <td>
                              {isEditing ? (
                                <input
                                  type="number"
                                  className="form-input prep-calc-qty-input"
                                  min={0}
                                  step={1}
                                  value={editingValue}
                                  autoFocus
                                  disabled={isSaving}
                                  onChange={(e) => setEditingValue(e.target.value)}
                                  onClick={(e) => e.stopPropagation()}
                                  onBlur={() => void commitEditPrepQty(p)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      void commitEditPrepQty(p);
                                    } else if (e.key === "Escape") {
                                      e.preventDefault();
                                      cancelEditPrepQty();
                                    }
                                  }}
                                  title="改完回车或点别处保存，写入手动备料清单"
                                />
                              ) : (
                                <button
                                  type="button"
                                  className={
                                    p.prepQuantity <= 0
                                      ? "part-drawn-badge part-drawn-badge--todo"
                                      : "part-drawn-badge part-drawn-badge--done"
                                  }
                                  style={{ cursor: isSaving ? "wait" : "text", minWidth: 48 }}
                                  title="点击修改备料数量，写入手动备料清单"
                                  disabled={isSaving}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    startEditPrepQty(p);
                                  }}
                                >
                                  {isSaving ? "…" : p.prepQuantity}
                                </button>
                              )}
                            </td>
                            <td>
                              <span
                                className={
                                  p.shortage > 0
                                    ? "part-drawn-badge part-drawn-badge--todo"
                                    : "part-drawn-badge part-drawn-badge--done"
                                }
                              >
                                {p.shortage}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          ) : (
            <div className="manual-prep-panel">
              <div className="asm-toolbar" style={{ flexShrink: 0 }}>
                <strong>整机可做台数</strong>
                <span className="toolbar-muted">
                  {filteredMachines.length} / {machines.length} · 点整机
                  {isElectron() ? "弹出独立窗口" : "在新标签页打开"}
                </span>
              </div>
              <div className="manual-prep-scroll">
                <table className="part-status-table">
                  <thead>
                    <tr>
                      <th>整机</th>
                      <th style={{ width: 88 }}>可做台数</th>
                      <th style={{ width: 96 }}>BOM 零件</th>
                      <th style={{ width: 110 }}>差 {computedTargetUnits} 台（种）</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredMachines.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="toolbar-muted" style={{ padding: "16px 12px" }}>
                          {loading
                            ? "正在对照整机 BOM…"
                            : machines.length === 0
                              ? "没有可对照的整机。请在 SolidWorks 里对子装配体「标注为整机」。"
                              : filter === "makeable"
                                ? "没有能做满 1 台的整机。点「全部」或「0 台」查看已标注的整机。"
                                : "没有符合筛选的整机。"}
                        </td>
                      </tr>
                    ) : (
                      filteredMachines.map((m, i) => {
                        const rowKey = capacityRowKey(m);
                        const group = orderGroupLabel(m);
                        const prevGroup =
                          i > 0 ? orderGroupLabel(filteredMachines[i - 1]) : "";
                        const showGroup = group !== prevGroup;
                        return (
                          <Fragment key={rowKey}>
                            {showGroup ? (
                              <tr className="prep-calc-order-group">
                                <td colSpan={4}>{group}</td>
                              </tr>
                            ) : null}
                            <tr
                              className="prep-calc-row"
                              title={isElectron() ? "在独立弹窗中打开零件对照" : "在新标签页打开零件对照"}
                              onClick={() => openMachinePartsPopup(m)}
                            >
                              <td>
                                <div style={{ fontWeight: 600 }}>{m.machineName}</div>
                              </td>
                              <td>
                                <span
                                  className={
                                    m.canMakeCount > 0
                                      ? "part-drawn-badge part-drawn-badge--done"
                                      : "part-drawn-badge part-drawn-badge--todo"
                                  }
                                >
                                  {m.canMakeCount} 台
                                </span>
                              </td>
                              <td className="toolbar-muted">{m.partCount}</td>
                              <td style={{ fontWeight: m.missingPartCount > 0 ? 600 : 400 }}>
                                {m.missingPartCount > 0 ? `${m.missingPartCount} 种` : "齐套"}
                              </td>
                            </tr>
                          </Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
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
