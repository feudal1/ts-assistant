import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BRIDGE_ACTION_SAMPLE_PART_FACE_POINT_CLOUD,
  addPartFaceLabelCategory,
  clearPartFaceLabel,
  deletePartFaceLabelCategory,
  labelPartFace,
  listPartFaceLabelCatalog,
  samplePartFacePointCloud,
  setPartFaceCategoryTolerance,
} from "./partFaceAnnotationApi";
import type { PartFaceCategoryRow, PartFaceCloudRow, PartFaceLabeledPartRow } from "./partFaceAnnotationTypes";
import PartFacePointCloudViewer, { displayName, faceKey } from "./PartFacePointCloudViewer";
import { isSwBridgeAvailable } from "./swMcpClient";

export default function PartFaceAnnotationPage() {
  const [faces, setFaces] = useState<PartFaceCloudRow[]>([]);
  const [vocabulary, setVocabulary] = useState<string[]>([]);
  const [categoryRows, setCategoryRows] = useState<PartFaceCategoryRow[]>([]);
  const [labeledParts, setLabeledParts] = useState<PartFaceLabeledPartRow[]>([]);
  const [partName, setPartName] = useState("");
  const [partPath, setPartPath] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [labelDraft, setLabelDraft] = useState("");
  const [categoryDraft, setCategoryDraft] = useState("");
  const [upperDraft, setUpperDraft] = useState("");
  const [lowerDraft, setLowerDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [bridgeHint, setBridgeHint] = useState("打开已保存零件，或在装配体中选中零件后点「采样当前零件」。");
  const [toast, setToast] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2800);
  }, []);

  const applyCatalog = useCallback(
    (vocabularyNext: string[], labeledPartsNext: PartFaceLabeledPartRow[], categoryRowsNext?: PartFaceCategoryRow[]) => {
      setVocabulary(vocabularyNext);
      setLabeledParts(labeledPartsNext);
      setCategoryRows(
        categoryRowsNext && categoryRowsNext.length > 0
          ? categoryRowsNext
          : vocabularyNext.map((name) => ({
              name,
              toleranceUpper: null,
              toleranceLower: null,
              toleranceText: "",
            })),
      );
    },
    [],
  );

  const loadCatalog = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      setBridgeHint("无 SolidWorks 桥：请启动 SolidWorks 并加载插件");
      return;
    }
    const res = await listPartFaceLabelCatalog();
    if (!res.success) {
      setBridgeHint(res.message || "读取面名称类别失败");
      return;
    }
    applyCatalog(res.vocabulary, res.labeledParts, res.categoryRows);
    setBridgeHint(
      `${res.vocabulary.length} 个面名称类别 · ${res.labeledParts.length} 个已标注零件`,
    );
  }, [applyCatalog]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const selectedFace = useMemo(
    () => faces.find((f) => faceKey(f) === selectedKey) ?? null,
    [faces, selectedKey],
  );

  const stats = useMemo(() => {
    const labeled = faces.filter((f) => f.faceLabel.trim()).length;
    const predicted = faces.filter((f) => !f.faceLabel.trim() && f.predictedFaceLabel).length;
    return { total: faces.length, labeled, predicted };
  }, [faces]);

  const filteredFaces = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return faces;
    return faces.filter((face) => {
      const hay = [
        face.bodyName,
        String(face.faceIndex),
        face.faceType,
        face.faceLabel,
        face.predictedFaceLabel ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [faces, query]);

  const labelOptions = useMemo(() => {
    const names = [...vocabulary];
    const extra = labelDraft.trim();
    if (extra && !names.some((n) => n === extra)) names.push(extra);
    return names;
  }, [labelDraft, vocabulary]);

  useEffect(() => {
    const name = labelDraft.trim();
    const row = categoryRows.find((c) => c.name === name);
    setUpperDraft(formatDevDraft(row?.toleranceUpper));
    setLowerDraft(formatDevDraft(row?.toleranceLower));
  }, [labelDraft, categoryRows]);

  const sampleCurrent = useCallback(
    async (documentPath = "") => {
      if (!isSwBridgeAvailable()) {
        setBridgeHint("无 SolidWorks 桥：请启动 SolidWorks 并加载插件");
        showToast("无 SolidWorks 桥");
        return;
      }
      setLoading(true);
      try {
        const res = await samplePartFacePointCloud(documentPath);
        if (!res.success) {
          setFaces([]);
          setSelectedKey(null);
          setBridgeHint(res.message || "采样失败");
          showToast(res.message || "采样失败");
          return;
        }
        setFaces(res.faces);
        applyCatalog(res.vocabulary, res.labeledParts, res.categoryRows);
        setPartName(res.partName);
        setPartPath(res.partPath);
        setSelectedKey((prev) => {
          if (prev && res.faces.some((f) => faceKey(f) === prev)) return prev;
          return res.faces[0] ? faceKey(res.faces[0]) : null;
        });
        const first = res.faces[0];
        if (first) {
          setLabelDraft(first.faceLabel || first.predictedFaceLabel || res.vocabulary[0] || "");
        }
        setBridgeHint(
          `${res.partName} · ${res.faces.length} 个面 · 已标注 ${res.faces.filter((f) => f.faceLabel).length} · 拓扑召回 ${res.faces.filter((f) => !f.faceLabel && f.predictedFaceLabel).length}`,
        );
      } finally {
        setLoading(false);
      }
    },
    [applyCatalog, showToast],
  );

  const selectFace = useCallback((key: string) => {
    setSelectedKey(key);
    const face = faces.find((f) => faceKey(f) === key);
    if (!face) return;
    setLabelDraft(face.faceLabel || face.predictedFaceLabel || vocabulary[0] || "");
  }, [faces, vocabulary]);

  const saveLabel = useCallback(async () => {
    if (!selectedFace) {
      showToast("请先在曲面图中选中一个面");
      return;
    }
    const text = labelDraft.trim();
    if (!text) {
      showToast("请选择面名称，例如「轴承孔面」");
      return;
    }
    setSaving(true);
    try {
      const res = await labelPartFace({
        faceIndex: selectedFace.faceIndex,
        faceLabel: text,
        bodyName: selectedFace.bodyName,
        documentPath: selectedFace.partPath || partPath,
      });
      showToast(res.message);
      if (!res.success) return;
      applyCatalog(res.vocabulary, res.labeledParts, res.categoryRows);
      setFaces((prev) =>
        prev.map((face) =>
          faceKey(face) === faceKey(selectedFace)
            ? {
                ...face,
                faceLabel: text,
                predictedFaceLabel: undefined,
                predictedSimilarity: undefined,
                points: res.face?.points ?? face.points,
              }
            : face,
        ),
      );
    } finally {
      setSaving(false);
    }
  }, [applyCatalog, labelDraft, partPath, selectedFace, showToast]);

  const clearLabel = useCallback(async () => {
    if (!selectedFace) return;
    setSaving(true);
    try {
      const res = await clearPartFaceLabel({
        faceIndex: selectedFace.faceIndex,
        bodyName: selectedFace.bodyName,
        documentPath: selectedFace.partPath || partPath,
      });
      showToast(res.message);
      if (!res.success) return;
      applyCatalog(res.vocabulary, res.labeledParts, res.categoryRows);
      setFaces((prev) =>
        prev.map((face) =>
          faceKey(face) === faceKey(selectedFace)
            ? { ...face, faceLabel: "", predictedFaceLabel: face.predictedFaceLabel }
            : face,
        ),
      );
      setLabelDraft(selectedFace.predictedFaceLabel || vocabulary[0] || "");
    } finally {
      setSaving(false);
    }
  }, [applyCatalog, partPath, selectedFace, showToast, vocabulary]);

  const addCategory = useCallback(async () => {
    const name = categoryDraft.trim();
    if (!name) {
      showToast("请输入要增加的类别名");
      return;
    }
    setSaving(true);
    try {
      const res = await addPartFaceLabelCategory(name);
      showToast(res.message);
      if (!res.success) return;
      applyCatalog(res.vocabulary, res.labeledParts, res.categoryRows);
      setCategoryDraft("");
      setLabelDraft(name);
    } finally {
      setSaving(false);
    }
  }, [applyCatalog, categoryDraft, showToast]);

  const removeCategory = useCallback(
    async (name: string) => {
      const ok = window.confirm(
        `删除类别「${name}」？所有已用该名称标注的面记录会一并删除。`,
      );
      if (!ok) return;
      setSaving(true);
      try {
        const res = await deletePartFaceLabelCategory(name);
        showToast(res.message);
        if (!res.success) return;
        applyCatalog(res.vocabulary, res.labeledParts, res.categoryRows);
        setFaces((prev) =>
          prev.map((face) => ({
            ...face,
            faceLabel: face.faceLabel === name ? "" : face.faceLabel,
            predictedFaceLabel: face.predictedFaceLabel === name ? undefined : face.predictedFaceLabel,
          })),
        );
        if (labelDraft === name) setLabelDraft(res.vocabulary[0] || "");
      } finally {
        setSaving(false);
      }
    },
    [applyCatalog, labelDraft, showToast],
  );

  const saveCategoryTolerance = useCallback(async () => {
    const name = labelDraft.trim();
    if (!name) {
      showToast("请先选择一个面名称类别");
      return;
    }
    const upperParsed = parseDevDraft(upperDraft);
    const lowerParsed = parseDevDraft(lowerDraft);
    if (!upperParsed.ok || !lowerParsed.ok) {
      showToast("上/下偏差须为数字；符号按填写，无 - 不为负");
      return;
    }
    setSaving(true);
    try {
      const res = await setPartFaceCategoryTolerance(name, upperParsed.value, lowerParsed.value);
      showToast(res.message);
      if (!res.success) return;
      applyCatalog(res.vocabulary, res.labeledParts, res.categoryRows);
    } finally {
      setSaving(false);
    }
  }, [applyCatalog, labelDraft, lowerDraft, showToast, upperDraft]);

  const selectedCategory = categoryRows.find((c) => c.name === labelDraft.trim());
  const upperParsed = parseDevDraft(upperDraft);
  const lowerParsed = parseDevDraft(lowerDraft);
  const toleranceUnchanged =
    upperParsed.ok
    && lowerParsed.ok
    && sameDev(upperParsed.value, selectedCategory?.toleranceUpper ?? null)
    && sameDev(lowerParsed.value, selectedCategory?.toleranceLower ?? null);

  return (
    <div className="part-drawing-page mate-annotation-page part-face-annotation-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">零件面标注</h1>
          <p className="part-drawing-subtitle">
            面名称默认含轴承孔面、普通孔面、配合面、轴承轴面、外攻牙面、内攻牙面。
            外攻牙按实测直径加 M，内攻牙按底孔对照（Ø6.8→M8、Ø5→M6、Ø4.2→M5），CNC 出图写成 M8x20。
            其它类别可填上偏差、下偏差；新建 CNC 图纸时会把已标注面画到工程图上，尺寸带上下公差。
          </p>
        </div>
        <div className="part-drawing-actions part-face-header-actions">
          <label className="part-face-labeled-parts">
            <span>已标注零件</span>
            <select
              className="topology-registry-search"
              value={labeledParts.some((p) => p.filePath === partPath) ? partPath : ""}
              disabled={loading || !isSwBridgeAvailable()}
              onChange={(e) => {
                const path = e.target.value;
                if (path) void sampleCurrent(path);
              }}
            >
              <option value="">下拉查看…</option>
              {labeledParts.map((part) => (
                <option key={part.filePath || part.partName} value={part.filePath}>
                  {part.partName || part.filePath}（{part.labeledCount} 面）
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="part-drawing-btn part-drawing-btn--primary"
            disabled={loading || !isSwBridgeAvailable()}
            onClick={() => void sampleCurrent()}
          >
            {loading ? "采样中…" : "采样当前零件"}
          </button>
        </div>
      </header>

      <div className="part-face-category-bar">
        <span className="part-face-category-label">面名称类别</span>
        <div className="part-face-chips" aria-label="面名称类别">
          {vocabulary.map((name) => {
            const tol = categoryRows.find((c) => c.name === name)?.toleranceText ?? "";
            return (
              <span
                key={name}
                className={labelDraft.trim() === name ? "part-face-chip part-face-chip--active" : "part-face-chip"}
              >
                <button type="button" className="part-face-chip-pick" onClick={() => setLabelDraft(name)}>
                  {name}
                  {tol ? <span className="part-face-chip-tol">{tol}</span> : null}
                </button>
                <button
                  type="button"
                  className="part-face-chip-remove"
                  title={`删除「${name}」并清除已标注数据`}
                  disabled={saving || !isSwBridgeAvailable()}
                  onClick={() => void removeCategory(name)}
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
        <label className="part-face-add-category">
          <input
            className="topology-registry-search"
            placeholder="新类别名"
            value={categoryDraft}
            disabled={saving}
            onChange={(e) => setCategoryDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void addCategory();
              }
            }}
          />
          <button
            type="button"
            className="part-drawing-btn"
            disabled={saving || !isSwBridgeAvailable()}
            onClick={() => void addCategory()}
          >
            增加
          </button>
        </label>
        <div className="part-face-category-tolerance">
          <span className="part-face-category-label">
            {labelDraft.trim() ? `「${labelDraft.trim()}」公差` : "类别公差"}
          </span>
          <label className="part-face-dev-field">
            <span>上偏差</span>
            <input
              className="topology-registry-search"
              placeholder="+0.05"
              value={upperDraft}
              disabled={saving || !labelDraft.trim() || !isSwBridgeAvailable()}
              onChange={(e) => setUpperDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void saveCategoryTolerance();
                }
              }}
            />
          </label>
          <label className="part-face-dev-field">
            <span>下偏差</span>
            <input
              className="topology-registry-search"
              placeholder="-0.05"
              value={lowerDraft}
              disabled={saving || !labelDraft.trim() || !isSwBridgeAvailable()}
              onChange={(e) => setLowerDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void saveCategoryTolerance();
                }
              }}
            />
          </label>
          <button
            type="button"
            className="part-drawing-btn part-drawing-btn--primary"
            disabled={
              saving
              || !labelDraft.trim()
              || !isSwBridgeAvailable()
              || toleranceUnchanged
            }
            onClick={() => void saveCategoryTolerance()}
          >
            保存公差
          </button>
        </div>
      </div>

      <div className="topology-registry-stats" aria-label="面标注统计">
        <span className="topology-registry-stat">
          <strong>{partName || "—"}</strong> 当前零件
        </span>
        <span className="topology-registry-stat">
          <strong>{stats.total}</strong> 个面
        </span>
        <span className="topology-registry-stat">
          <strong>{stats.labeled}</strong> 个已标注
        </span>
        <span className="topology-registry-stat">
          <strong>{stats.predicted}</strong> 个拓扑召回
        </span>
        <span className="topology-registry-stat">
          <strong>{labeledParts.length}</strong> 个已标注零件
        </span>
      </div>

      <p className="part-drawing-bridge-hint">{bridgeHint}</p>

      <div className="part-face-annotation-work">
        <section className="mate-annotation-preview part-face-preview">
          {faces.length === 0 ? (
            <div className="mate-annotation-preview-empty">
              {isSwBridgeAvailable()
                ? "尚未采样。打开已保存零件（或装配体中选中零件）后点「采样当前零件」，或从上方下拉选择已标注零件。"
                : "无 SolidWorks 桥，无法采样面几何。"}
            </div>
          ) : (
            <PartFacePointCloudViewer
              faces={faces}
              selectedKey={selectedKey}
              onSelect={selectFace}
            />
          )}
        </section>

        <aside className="part-face-side">
          <div className="part-face-editor">
            <h2 className="part-face-side-title">选中面</h2>
            {selectedFace ? (
              <>
                <dl className="part-face-meta">
                  <div>
                    <dt>实体</dt>
                    <dd>{selectedFace.bodyName || "—"}</dd>
                  </div>
                  <div>
                    <dt>面索引</dt>
                    <dd>{selectedFace.faceIndex}</dd>
                  </div>
                  <div>
                    <dt>类型</dt>
                    <dd>{selectedFace.faceType || "—"}</dd>
                  </div>
                  <div>
                    <dt>面积</dt>
                    <dd>{selectedFace.areaMm2.toFixed(1)} mm²</dd>
                  </div>
                </dl>
                {selectedFace.predictedFaceLabel && !selectedFace.faceLabel ? (
                  <p className="part-face-predict">
                    拓扑召回：{selectedFace.predictedFaceLabel}
                    {selectedFace.predictedSimilarity != null
                      ? `（${Math.round(selectedFace.predictedSimilarity * 100)}%`
                      : ""}
                    {selectedFace.predictedFromPartName
                      ? `，来自 ${selectedFace.predictedFromPartName}`
                      : ""}
                    {selectedFace.predictedSimilarity != null ? "）" : ""}
                  </p>
                ) : null}
                <label className="part-face-label-wrap">
                  <span>面名称</span>
                  <select
                    className="topology-registry-search"
                    value={labelDraft}
                    disabled={saving}
                    onChange={(e) => setLabelDraft(e.target.value)}
                  >
                    <option value="">请选择</option>
                    {labelOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="part-face-editor-actions">
                  <button
                    type="button"
                    className="part-drawing-btn part-drawing-btn--primary"
                    disabled={saving || !isSwBridgeAvailable()}
                    onClick={() => void saveLabel()}
                  >
                    {saving ? "保存中…" : "保存到拓扑库"}
                  </button>
                  <button
                    type="button"
                    className="part-drawing-btn"
                    disabled={saving || !selectedFace.faceLabel || !isSwBridgeAvailable()}
                    onClick={() => void clearLabel()}
                  >
                    清除标注
                  </button>
                </div>
              </>
            ) : (
              <p className="part-face-empty-side">在左侧曲面图中单击一个面开始标注。</p>
            )}
          </div>

          <div className="part-face-list-block">
            <div className="topology-registry-toolbar">
              <label className="topology-registry-search-wrap">
                <span className="topology-registry-search-label">筛选</span>
                <input
                  type="search"
                  className="topology-registry-search"
                  placeholder="面名称 / 类型 / 索引"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <span className="topology-registry-count">
                {filteredFaces.length} / {faces.length}
              </span>
            </div>
            <div className="topology-registry-table-wrap part-face-table-wrap">
              <table className="part-status-table topology-registry-table">
                <thead>
                  <tr>
                    <th>面</th>
                    <th>类型</th>
                    <th>名称</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredFaces.map((face) => {
                    const key = faceKey(face);
                    const name = displayName(face);
                    return (
                      <tr
                        key={key}
                        className={
                          selectedKey === key
                            ? "part-row--selectable part-row--active"
                            : "part-row--selectable"
                        }
                        onClick={() => selectFace(key)}
                      >
                        <td>
                          {face.bodyName ? `${face.bodyName} · ` : ""}#{face.faceIndex}
                        </td>
                        <td>{face.faceType || "—"}</td>
                        <td>
                          {face.faceLabel ? (
                            face.faceLabel
                          ) : face.predictedFaceLabel ? (
                            <span className="part-face-predicted">{face.predictedFaceLabel}（召回）</span>
                          ) : (
                            <span className="topology-registry-empty-cell">未标注</span>
                          )}
                          <span className="part-face-hidden-name">{name}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </aside>
      </div>

      {toast ? <div className="part-drawing-toast">{toast}</div> : null}
      <p className="part-drawing-footnote">
        命令桥 <code>action: &quot;{BRIDGE_ACTION_SAMPLE_PART_FACE_POINT_CLOUD}&quot;</code> /{" "}
        <code>label_part_face</code> / <code>list_part_face_label_catalog</code>
      </p>
    </div>
  );
}

function formatDevDraft(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "";
  const abs = Math.abs(value);
  const s = abs.toFixed(4).replace(/\.?0+$/, "");
  return value < 0 ? `-${s}` : `+${s}`;
}

function parseDevDraft(raw: string): { ok: true; value: number | null } | { ok: false } {
  const t = raw.trim().replace(/\s/g, "").replace(/＋/g, "+").replace(/－/g, "-");
  if (!t) return { ok: true, value: null };
  const n = Number(t);
  if (!Number.isFinite(n)) return { ok: false };
  return { ok: true, value: n };
}

function sameDev(a: number | null | undefined, b: number | null | undefined): boolean {
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  return Math.abs(a - b) < 1e-9;
}
