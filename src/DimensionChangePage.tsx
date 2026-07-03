import { useCallback, useEffect, useMemo, useState } from "react";
import {
  addDimensionChangeRecord,
  checkDimensionChangesInSw,
  listDimensionChangeRecords,
} from "./dimensionChangeApi";
import {
  DIMENSION_CHANGE_DB_PATH,
  DIMENSION_CHANGE_MATCH_TYPE_LABELS,
  type DimensionChangeHitRow,
  type DimensionChangeMatchType,
  type DimensionChangeRecordRow,
} from "./dimensionChangeTypes";
import { isSwBridgeAvailable } from "./swMcpClient";

function formatDiameterMm(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, "");
}

function matchTypeLabel(matchType: string): string {
  return DIMENSION_CHANGE_MATCH_TYPE_LABELS[matchType] ?? matchType;
}

const MATCH_TYPE_OPTIONS: { value: DimensionChangeMatchType; label: string }[] = [
  { value: "functional_component_contains", label: "功能构件包含（默认）" },
  { value: "part_name_contains", label: "零件名包含" },
  { value: "functional_component_exact", label: "功能构件精确" },
];

export default function DimensionChangePage() {
  const [rows, setRows] = useState<DimensionChangeRecordRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [bridgeHint, setBridgeHint] = useState("尚未加载尺寸变更规则");
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [lastHits, setLastHits] = useState<DimensionChangeHitRow[]>([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [addBusy, setAddBusy] = useState(false);
  const [checkBusy, setCheckBusy] = useState(false);

  const [formMatchKey, setFormMatchKey] = useState("固定梁");
  const [formFeature, setFormFeature] = useState("滚筒固定孔");
  const [formOldMm, setFormOldMm] = useState("8");
  const [formNewMm, setFormNewMm] = useState("8.2");
  const [formMatchType, setFormMatchType] =
    useState<DimensionChangeMatchType>("functional_component_contains");
  const [formNote, setFormNote] = useState("");

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const hydrate = useCallback(async (search?: string) => {
    if (!isSwBridgeAvailable()) {
      setRows([]);
      setBridgeHint("无 SolidWorks 桥：请启动 SolidWorks 并加载插件");
      return;
    }
    setLoading(true);
    try {
      const res = await listDimensionChangeRecords({ search, limit: 500 });
      if (!res.success) {
        setRows([]);
        setBridgeHint(res.message || "读取尺寸变更规则失败");
        return;
      }
      setRows(res.records);
      setBridgeHint(`数据来源：${DIMENSION_CHANGE_DB_PATH}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const stats = useMemo(() => {
    const enabled = rows.filter((r) => r.enabled).length;
    const uniqueKeys = new Set(rows.map((r) => r.matchKey)).size;
    return { total: rows.length, enabled, uniqueKeys };
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const hay = [
        row.matchKey,
        row.featureDescription,
        row.matchType,
        row.note,
        matchTypeLabel(row.matchType),
        `Ø${formatDiameterMm(row.oldValueMm)}`,
        `Ø${formatDiameterMm(row.newValueMm)}`,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [query, rows]);

  const runCheck = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥，无法检查当前零件");
      return;
    }
    setCheckBusy(true);
    try {
      const res = await checkDimensionChangesInSw();
      setLastHits(res.hits);
      showToast(res.message || (res.success ? "检查完成" : "检查失败"));
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setCheckBusy(false);
    }
  }, [showToast]);

  const submitAdd = useCallback(async () => {
    const matchKey = formMatchKey.trim();
    const oldValueMm = Number(formOldMm);
    const newValueMm = Number(formNewMm);
    if (!matchKey) {
      showToast("请填写匹配键（如 固定梁）");
      return;
    }
    if (!Number.isFinite(oldValueMm) || !Number.isFinite(newValueMm)) {
      showToast("旧直径与新直径须为有效数字");
      return;
    }
    setAddBusy(true);
    try {
      const res = await addDimensionChangeRecord({
        matchKey,
        featureDescription: formFeature.trim(),
        oldValueMm,
        newValueMm,
        matchType: formMatchType,
        note: formNote.trim() || undefined,
      });
      showToast(res.message);
      if (res.success) {
        setShowAddForm(false);
        await hydrate();
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setAddBusy(false);
    }
  }, [
    formFeature,
    formMatchKey,
    formMatchType,
    formNewMm,
    formNote,
    formOldMm,
    hydrate,
    showToast,
  ]);

  return (
    <div className="part-drawing-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">尺寸变更规则</h1>
          <p className="part-drawing-subtitle">
            记录设计尺寸变更（如固定梁滚筒固定孔 Ø8→Ø8.2）；newdrw 出图前与「检查尺寸变更遗留」命令会自动扫描零件拓扑圆直径，仍含旧值时弹窗提示。
          </p>
        </div>
        <div className="part-drawing-actions">
          <button
            type="button"
            className="part-drawing-btn"
            disabled={loading}
            onClick={() => void hydrate(query)}
          >
            {loading ? "刷新中…" : "刷新列表"}
          </button>
          <button
            type="button"
            className="part-drawing-btn"
            disabled={checkBusy || !isSwBridgeAvailable()}
            title="检查 SolidWorks 当前活动零件是否仍含旧直径圆"
            onClick={() => void runCheck()}
          >
            {checkBusy ? "检查中…" : "检查当前零件（SW）"}
          </button>
          <button
            type="button"
            className="part-drawing-btn part-drawing-btn--primary"
            disabled={!isSwBridgeAvailable()}
            onClick={() => setShowAddForm((v) => !v)}
          >
            {showAddForm ? "收起新增" : "新增规则"}
          </button>
        </div>
      </header>

      <div className="topology-registry-stats" aria-label="规则统计">
        <span className="topology-registry-stat">
          <strong>{stats.total}</strong> 条规则
        </span>
        <span className="topology-registry-stat">
          <strong>{stats.enabled}</strong> 条启用
        </span>
        <span className="topology-registry-stat">
          <strong>{stats.uniqueKeys}</strong> 个匹配键
        </span>
      </div>

      {showAddForm ? (
        <section className="dimension-change-add-form" aria-label="新增尺寸变更规则">
          <div className="dimension-change-add-grid">
            <label>
              <span>匹配键</span>
              <input
                type="text"
                value={formMatchKey}
                onChange={(e) => setFormMatchKey(e.target.value)}
                placeholder="如 固定梁"
              />
            </label>
            <label>
              <span>特征说明</span>
              <input
                type="text"
                value={formFeature}
                onChange={(e) => setFormFeature(e.target.value)}
                placeholder="如 滚筒固定孔"
              />
            </label>
            <label>
              <span>旧直径 (mm)</span>
              <input
                type="text"
                inputMode="decimal"
                value={formOldMm}
                onChange={(e) => setFormOldMm(e.target.value)}
              />
            </label>
            <label>
              <span>新直径 (mm)</span>
              <input
                type="text"
                inputMode="decimal"
                value={formNewMm}
                onChange={(e) => setFormNewMm(e.target.value)}
              />
            </label>
            <label>
              <span>匹配方式</span>
              <select
                value={formMatchType}
                onChange={(e) => setFormMatchType(e.target.value as DimensionChangeMatchType)}
              >
                {MATCH_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="dimension-change-add-note">
              <span>备注</span>
              <input
                type="text"
                value={formNote}
                onChange={(e) => setFormNote(e.target.value)}
                placeholder="可选"
              />
            </label>
          </div>
          <div className="dimension-change-add-actions">
            <button
              type="button"
              className="part-drawing-btn part-drawing-btn--primary"
              disabled={addBusy}
              onClick={() => void submitAdd()}
            >
              {addBusy ? "写入中…" : "写入规则库"}
            </button>
          </div>
        </section>
      ) : null}

      {lastHits.length > 0 ? (
        <section className="dimension-change-hits" aria-label="最近检查结果">
          <h2 className="dimension-change-hits-title">最近检查命中</h2>
          <ul className="dimension-change-hits-list">
            {lastHits.map((hit) => (
              <li key={hit.recordId}>
                <strong>
                  {hit.matchKey}
                  {hit.featureDescription ? ` / ${hit.featureDescription}` : ""}
                </strong>
                ：仍检测到 Ø
                {hit.foundDiametersMm.map((d) => formatDiameterMm(d)).join("、Ø")} mm，应改为 Ø
                {formatDiameterMm(hit.newValueMm)} mm
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="topology-registry-toolbar">
        <label className="topology-registry-search-wrap">
          <span className="topology-registry-search-label">筛选</span>
          <input
            type="search"
            className="topology-registry-search"
            placeholder="匹配键 / 特征 / 备注 / 直径"
            value={query}
            disabled={loading}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <span className="topology-registry-count">
          显示 {filteredRows.length} / {rows.length}
        </span>
      </div>

      <p className="part-drawing-bridge-hint">{bridgeHint}</p>

      {rows.length === 0 && !loading ? (
        <div className="part-drawing-empty">
          <p>尺寸变更规则库为空。</p>
          <p>首次初始化会写入示例：固定梁 / 滚筒固定孔，Ø8 → Ø8.2 mm。</p>
        </div>
      ) : (
        <div className="topology-registry-table-wrap">
          <table className="part-status-table topology-registry-table dimension-change-table">
            <thead>
              <tr>
                <th>#</th>
                <th>匹配键</th>
                <th>匹配方式</th>
                <th>特征说明</th>
                <th>旧直径</th>
                <th>新直径</th>
                <th>容差</th>
                <th>状态</th>
                <th>备注</th>
                <th>更新时间</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => (
                <tr key={row.id}>
                  <td>{row.id}</td>
                  <td className="topology-registry-part-name">{row.matchKey}</td>
                  <td>{matchTypeLabel(row.matchType)}</td>
                  <td>{row.featureDescription || "—"}</td>
                  <td>Ø{formatDiameterMm(row.oldValueMm)}</td>
                  <td>Ø{formatDiameterMm(row.newValueMm)}</td>
                  <td>±{formatDiameterMm(row.toleranceMm)}</td>
                  <td>
                    {row.enabled ? (
                      <span className="dimension-change-badge dimension-change-badge--on">启用</span>
                    ) : (
                      <span className="dimension-change-badge">停用</span>
                    )}
                  </td>
                  <td className="part-drawing-meta-path" title={row.note}>
                    {row.note || "—"}
                  </td>
                  <td>{row.updatedAt || row.createdAt || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {toast ? <div className="part-drawing-toast">{toast}</div> : null}

      <p className="part-drawing-footnote">
        桥接 <code>list_dimension_change_records</code> · <code>add_dimension_change_record</code> ·{" "}
        <code>check_dimension_changes</code>
      </p>
    </div>
  );
}
