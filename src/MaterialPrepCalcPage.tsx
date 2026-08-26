import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getAssemblyBomItemThumbnailUrl } from "./assemblyBomApi";
import { computeManualPrepCapacity } from "./manualMaterialPrepApi";
import type { ManualPrepCapacityMachine, ManualPrepCapacityPart } from "./manualMaterialPrepTypes";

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

function parsePositiveInt(raw: string, fallback = 1): number {
  const n = Math.floor(Number((raw ?? "").trim()));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return n;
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
  const [machines, setMachines] = useState<ManualPrepCapacityMachine[]>([]);
  const [loading, setLoading] = useState(false);
  const [hint, setHint] = useState("尚未计算");
  const [prepItemCount, setPrepItemCount] = useState(0);
  const [makeableMachineCount, setMakeableMachineCount] = useState(0);
  const [computedTargetUnits, setComputedTargetUnits] = useState(1);
  const [toast, setToast] = useState<ToastState>(null);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterKind>("all");
  const [targetUnitsRaw, setTargetUnitsRaw] = useState("1");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [thumbPreview, setThumbPreview] = useState<{ url: string; title: string } | null>(null);

  const toastTimerRef = useRef<number | null>(null);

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
        setSelectedKey((prev) =>
          prev && res.machines.some((m) => capacityRowKey(m) === prev) ? prev : null,
        );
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
      if (document.visibilityState === "visible") void reload({ silent: true });
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void reload({ silent: true });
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
    () => machines.find((m) => capacityRowKey(m) === selectedKey) ?? null,
    [machines, selectedKey],
  );

  const visibleParts: ManualPrepCapacityPart[] = selected?.parts ?? [];

  return (
    <div className="workflow-shell manual-prep-page">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>备料计算</div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            用当前「手动备料」清单对照整机零件 BOM。同一整机名可以对应多个订单，按订单分行，不会被旧单盖掉。刚标的一般在「全部 / 0 台」。点整机查看全部零件对照；本页会自动刷新。
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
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

        <div className="manual-prep-body prep-calc-body">
          <div className="manual-prep-panel">
            <div className="asm-toolbar" style={{ flexShrink: 0 }}>
              <strong>整机可做台数</strong>
              <span className="toolbar-muted">
                {filteredMachines.length} / {machines.length}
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
                      const active = selectedKey === rowKey;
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
                            className={active ? "prep-calc-row prep-calc-row--active" : "prep-calc-row"}
                            onClick={() => setSelectedKey(rowKey)}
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

          <div className="manual-prep-panel">
            <div className="asm-toolbar" style={{ flexShrink: 0, gap: 8, flexWrap: "wrap" }}>
              <strong>
                {selected
                  ? `「${selected.machineName}」零件${selected.orderFolderName ? ` · ${selected.orderFolderName}` : ""}`
                  : "零件对照"}
              </strong>
              {selected ? (
                <span className="toolbar-muted">
                  可做 {selected.canMakeCount} 台 · 目标 {computedTargetUnits} 台
                </span>
              ) : null}
            </div>
            <div className="manual-prep-scroll">
              {!selected ? (
                <p className="toolbar-muted" style={{ padding: 16 }}>
                  在左侧点一种整机，查看全部零件对照和差几个。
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
                      <th style={{ width: 80 }}>每台用量</th>
                      <th style={{ width: 72 }}>已备</th>
                      <th style={{ width: 88 }}>差几个</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleParts.map((p) => (
                      <tr key={p.partName}>
                        <td>
                          <PartThumb
                            partName={p.partName}
                            onPreview={(url, title) => setThumbPreview({ url, title })}
                          />
                        </td>
                        <td>{p.partName}</td>
                        <td className="toolbar-muted">{p.categoryGroup || "—"}</td>
                        <td>{p.quantityPerMachine}</td>
                        <td>{p.prepQuantity}</td>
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
                    ))}
                  </tbody>
                </table>
              )}
            </div>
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
