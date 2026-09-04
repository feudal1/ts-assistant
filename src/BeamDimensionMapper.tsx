import { useCallback, useEffect, useState } from "react";
import { swBridgeRequest } from "./swMcpClient";
import DimensionVisualGlbViewer, { type DimensionVisualRow } from "./DimensionVisualGlbViewer";
import {
  askDeepSeekForBeamDimensions,
  type BeamDimensionCandidate,
  type BeamDimensionConfirmedMapping,
  type BeamDimensionMatchResult,
  BEAM_DIMENSION_MAPPING_STORAGE_KEY,
} from "./beamDimensionDeepSeek";

const ROLES: { key: keyof BeamDimensionMatchResult; label: string; unit: string; targetName: string; colorHex: string }[] = [
  { key: "centerDistance", label: "中心距", unit: "mm", targetName: "中心距", colorHex: "#2563eb" },
  { key: "edgeDistance", label: "单边离边", unit: "mm", targetName: "离边", colorHex: "#f97316" },
  { key: "totalLength", label: "总长", unit: "mm", targetName: "总长", colorHex: "#16a34a" },
  { key: "holeCount", label: "孔数", unit: "", targetName: "孔数", colorHex: "#9333ea" },
];

type SwFeatureDimension = {
  featureName: string;
  featureTypeName: string;
  dimensionName: string;
  dimensionFullName: string;
  valueMm: number;
  valueType: string;
  dimensionType: number;
  linkedVariableName?: string;
};

function renamedFullName(fullName: string, newName: string): string {
  // dimensionFullName 格式为「尺寸名@特征名@...」，重命名只改首段尺寸名
  const idx = fullName.indexOf("@");
  return idx === -1 ? newName : `${newName}${fullName.slice(idx)}`;
}

function getMappingHistory(): BeamDimensionConfirmedMapping[] {
  try {
    const raw = localStorage.getItem(BEAM_DIMENSION_MAPPING_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveMappingHistory(history: BeamDimensionConfirmedMapping[]): void {
  try {
    localStorage.setItem(BEAM_DIMENSION_MAPPING_STORAGE_KEY, JSON.stringify(history));
  } catch {
    /* ignore */
  }
}

export default function BeamDimensionMapper(props: {
  partIdentifier: string;
  documentPath: string;
  expected: {
    centerDistanceMm: number;
    edgeDistanceMm: number;
    totalLengthMm: number;
    holeCount: number;
  };
  onClose: () => void;
  onApplied: (summary?: string) => void;
}) {
  const { partIdentifier, documentPath, expected, onClose, onApplied } = props;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<BeamDimensionCandidate[]>([]);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [aiMapping, setAiMapping] = useState<BeamDimensionMatchResult | null>(null);
  const [applying, setApplying] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [locatingKey, setLocatingKey] = useState<string | null>(null);
  const [visLoading, setVisLoading] = useState(false);
  const [visError, setVisError] = useState<string | null>(null);
  const [visGlbPath, setVisGlbPath] = useState("");
  const [visRows, setVisRows] = useState<DimensionVisualRow[]>([]);
  const [focusFullName, setFocusFullName] = useState<string | null>(null);

  const handleLoad = useCallback(async () => {
    setLoading(true);
    setError(null);
    setApplyError(null);
    setCandidates([]);
    setSelected({});
    setAiMapping(null);
    setLocatingKey(null);
    setVisLoading(false);
    setVisError(null);
    setVisGlbPath("");
    setVisRows([]);
    setFocusFullName(null);
    try {
      const res = await swBridgeRequest(
        {
          action: "ai_read_all_feature_dimensions",
          documentPath,
        },
        { userInitiated: true },
      );
      const dims = ((res as any).featureDimensions as SwFeatureDimension[] | undefined) ?? [];
      const mapped: BeamDimensionCandidate[] = dims.map((d) => ({
        featureName: d.featureName ?? "",
        featureTypeName: d.featureTypeName ?? "",
        dimensionName: d.dimensionName ?? "",
        dimensionFullName: d.dimensionFullName ?? "",
        valueMm: d.valueMm ?? 0,
        valueType: d.valueType ?? "",
        dimensionType: d.dimensionType ?? 0,
        linkedVariableName: d.linkedVariableName,
      }));
      setCandidates(mapped);

      const history = getMappingHistory();
      const { prompt, mapping, raw, durationMs } = await askDeepSeekForBeamDimensions(mapped, expected, history);
      await swBridgeRequest(
        {
          action: "log",
          argument: `=== 发给 DeepSeek 的 Prompt ===\n${prompt}\n\n=== DeepSeek 原始返回（耗时 ${durationMs} ms，plainCompletion 非流式） ===\n${raw}`,
        } as any,
        { userInitiated: true },
      );
      setAiMapping(mapping);
      setSelected({
        centerDistance: mapping.centerDistance?.dimensionFullName ?? "",
        edgeDistance: mapping.edgeDistance?.dimensionFullName ?? "",
        totalLength: mapping.totalLength?.dimensionFullName ?? "",
        holeCount: mapping.holeCount?.dimensionFullName ?? "",
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [documentPath, expected]);

  useEffect(() => {
    void handleLoad();
  }, [handleLoad]);

  // 尺寸可视化：导出模型 GLB 并逐尺寸提取标注几何（画线/画点/画区域），在面板内 3D 显示。
  // 插件侧 GLB 按文件修改时间缓存，二次调用很快。
  const loadDimensionVisual = useCallback(async (): Promise<boolean> => {
    const items = ROLES
      .map((role) => {
        const fullName = (selected[role.key] ?? "").trim();
        return fullName ? { dimensionFullName: fullName, label: role.label, colorHex: role.colorHex } : null;
      })
      .filter((x): x is { dimensionFullName: string; label: string; colorHex: string } => x !== null);
    if (items.length === 0) {
      setVisError("先为至少一个目标选择尺寸后再可视化");
      return false;
    }
    setVisLoading(true);
    setVisError(null);
    try {
      const res = await swBridgeRequest(
        {
          action: "export_dimension_visual",
          documentPath,
          dimensions: items,
        } as any,
        { userInitiated: true },
      );
      if (!res.success) {
        setVisError(`尺寸可视化失败：${res.message || "未知错误"}`);
        return false;
      }
      const rows = (res.dimensionVisualRows as DimensionVisualRow[] | undefined) ?? [];
      if (rows.length === 0) {
        setVisError("插件未返回任何尺寸几何行");
        return false;
      }
      // 以请求里的标签/颜色为准（插件缺省时补齐），避免展示串位
      const byName = new Map(items.map((i) => [i.dimensionFullName, i]));
      setVisRows(rows.map((r) => {
        const req = byName.get(r.dimensionFullName);
        return {
          ...r,
          label: req?.label ?? r.label ?? r.dimensionFullName,
          colorHex: req?.colorHex ?? (r.colorHex || "#2563eb"),
        };
      }));
      const glb = typeof res.dimensionVisualGlbPath === "string" ? res.dimensionVisualGlbPath : "";
      if (!glb) {
        setVisError("插件未返回模型 GLB 路径");
        return false;
      }
      setVisGlbPath(glb);
      return true;
    } catch (e) {
      setVisError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setVisLoading(false);
    }
  }, [documentPath, selected]);

  // 定位：加载（或复用）GLB 可视化并把相机聚焦到该尺寸
  const handleLocate = useCallback(
    async (role: (typeof ROLES)[number]) => {
      const fullName = (selected[role.key] ?? "").trim();
      if (!fullName) return;
      setLocatingKey(role.key);
      try {
        const ok = await loadDimensionVisual();
        if (ok) setFocusFullName(fullName);
      } finally {
        setLocatingKey(null);
      }
    },
    [loadDimensionVisual, selected],
  );

  const saveConfirmedMapping = useCallback((mappingOverride?: Record<string, string | undefined>) => {
    const history = getMappingHistory();
    const existingIndex = history.findIndex((h) => h.partIdentifier === partIdentifier);
    const mapping = mappingOverride ?? {
      centerDistance: selected.centerDistance || undefined,
      edgeDistance: selected.edgeDistance || undefined,
      totalLength: selected.totalLength || undefined,
      holeCount: selected.holeCount || undefined,
    };
    const confirmed: BeamDimensionConfirmedMapping = {
      partIdentifier,
      mapping,
      updatedAt: Date.now(),
    };
    if (existingIndex >= 0) {
      history[existingIndex] = confirmed;
    } else {
      history.push(confirmed);
    }
    if (history.length > 50) history.splice(0, history.length - 50);
    saveMappingHistory(history);
  }, [partIdentifier, selected]);

  const handleApply = useCallback(async () => {
    // 应用前校验：4 个尺寸（中心距/离边/总长/孔数）必须全部选择，
    // 缺任意一个 → 报错，不执行任何尺寸值修改。
    const missingRoles = ROLES.filter((role) => !selected[role.key]?.trim());
    if (missingRoles.length > 0) {
      setApplyError(
        `缺少尺寸：${missingRoles.map((r) => r.label).join("、")}。` +
          `请为全部 4 个尺寸选择后再应用，未选择完整前不执行任何尺寸值修改。`,
      );
      return;
    }

    setApplying(true);
    setApplyError(null);
    try {
      const values: Record<string, number> = {
        centerDistance: expected.centerDistanceMm,
        edgeDistance: expected.edgeDistanceMm,
        totalLength: expected.totalLengthMm,
        holeCount: expected.holeCount,
      };

      for (const role of ROLES) {
        const fullName = selected[role.key]?.trim();
        if (!fullName) {
          throw new Error(`${role.label} 未选择尺寸，已中止应用（不执行任何尺寸值修改）`);
        }
        const res = await swBridgeRequest(
          {
            action: "set_dimension_value",
            documentPath,
            dimensionFullName: fullName,
            designLengthMm: values[role.key],
          } as any,
          { userInitiated: true },
        );
        if (!res.success) {
          throw new Error(`${role.label} 写入失败：${res.message}`);
        }
      }

      // 值写入成功后，顺便把尺寸名也映射为 中心距/离边/总长/孔数，
      // 后续可按名称定位尺寸（与「重命名尺寸名称」按钮同一 action）。
      const renamedFullNames: Record<string, string | undefined> = {};
      for (const role of ROLES) {
        const fullName = selected[role.key]?.trim() ?? "";
        const res = await swBridgeRequest(
          {
            action: "rename_dimension",
            documentPath,
            dimensionFullName: fullName,
            variableName: role.targetName,
          } as any,
          { userInitiated: true },
        );
        if (!res.success) {
          throw new Error(`${role.label} 尺寸值已写入，但重命名为「${role.targetName}」失败：${res.message}`);
        }
        renamedFullNames[role.key] = renamedFullName(fullName, role.targetName);
      }

      // 历史里存重命名后的新全名，旧全名已失效，避免误导下次 AI 匹配
      saveConfirmedMapping(renamedFullNames);
      onApplied("尺寸映射已应用并写入零件（set_dimension_value 写值 + rename_dimension 已把尺寸名映射为 中心距/离边/总长/孔数）");
    } catch (e) {
      setApplyError(e instanceof Error ? e.message : String(e));
    } finally {
      setApplying(false);
    }
  }, [documentPath, expected, onApplied, saveConfirmedMapping, selected]);

  const handleRename = useCallback(async () => {
    setRenaming(true);
    try {
      for (const role of ROLES) {
        const fullName = selected[role.key]?.trim();
        if (!fullName) continue;
        const res = await swBridgeRequest(
          {
            action: "rename_dimension",
            documentPath,
            dimensionFullName: fullName,
            variableName: role.targetName,
          } as any,
          { userInitiated: true },
        );
        if (!res.success) {
          throw new Error(`${role.label} 重命名失败：${res.message}`);
        }
      }

      const renamedFullNames: Record<string, string | undefined> = {};
      for (const role of ROLES) {
        const fullName = selected[role.key]?.trim();
        if (fullName) renamedFullNames[role.key] = renamedFullName(fullName, role.targetName);
      }
      saveConfirmedMapping(renamedFullNames);
      onApplied("尺寸名称已映射并写入零件（rename_dimension）");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRenaming(false);
    }
  }, [documentPath, onApplied, saveConfirmedMapping, selected]);

  if (loading) {
    return (
      <div className="header-panel" style={{ fontSize: 13, marginBottom: 12 }}>
        正在读取零件尺寸并调用 DeepSeek 匹配…
      </div>
    );
  }

  if (error) {
    return (
      <div className="header-panel" style={{ fontSize: 13, marginBottom: 12, color: "#f53f3f" }}>
        尺寸匹配失败：{error}
        <button onClick={onClose} style={{ marginLeft: 12 }}>关闭</button>
      </div>
    );
  }

  if (candidates.length === 0) {
    return (
      <div className="header-panel" style={{ fontSize: 13, marginBottom: 12 }}>
        未读取到可用尺寸。
        <button onClick={onClose} style={{ marginLeft: 12 }}>关闭</button>
      </div>
    );
  }

  return (
    <div className="header-panel" style={{ marginBottom: 12, fontSize: 13 }}>
      <div style={{ marginBottom: 8 }}>
        <strong>AI 尺寸映射</strong>
        {aiMapping ? " — 可下拉修正后应用" : ""}
        <span style={{ marginLeft: 8, fontSize: 12, color: "#86909c" }}>
          不确定尺寸在哪：选中尺寸后点「定位」，在导出的 GLB 模型上画线/画区域显示 AI 预测的尺寸，可旋转缩放
        </span>
      </div>
      <table className="part-status-table" style={{ width: "100%", fontSize: 13, marginBottom: 8 }}>
        <thead>
          <tr>
            <th>目标</th>
            <th>目标值</th>
            <th>选择尺寸</th>
            <th>当前尺寸值</th>
            <th>AI 理由</th>
            <th>定位</th>
          </tr>
        </thead>
        <tbody>
          {ROLES.map((role) => {
            const fullName = selected[role.key] ?? "";
            const dim = candidates.find((c) => c.dimensionFullName === fullName);
            const ai = aiMapping?.[role.key];
            return (
              <tr key={role.key}>
                <td>{role.label}</td>
                <td>
                  {role.key === "holeCount"
                    ? expected.holeCount
                    : (expected as any)[`${role.key}Mm`].toFixed(2)}
                  {role.unit}
                </td>
                <td>
                  <select
                    value={fullName}
                    onChange={(e) => {
                      setApplyError(null);
                      setSelected((prev) => ({ ...prev, [role.key]: e.target.value }));
                    }}
                    style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #e5e6eb", minWidth: 220 }}
                  >
                    <option value="">不设置</option>
                    {candidates.map((c) => {
                      const isAi = c.dimensionFullName === ai?.dimensionFullName;
                      return (
                        <option key={c.dimensionFullName} value={c.dimensionFullName}>
                          {c.dimensionName} ({c.featureName}) = {c.valueType === "阵列数" ? `${c.valueMm.toFixed(0)} 个` : `${c.valueMm.toFixed(2)} mm`}{isAi ? " (AI 推荐)" : ""}
                        </option>
                      );
                    })}
                  </select>
                </td>
                <td>{dim ? (dim.valueType === "阵列数" ? `${dim.valueMm.toFixed(0)} 个` : `${dim.valueMm.toFixed(2)} mm`) : "—"}</td>
                <td style={{ maxWidth: 200, whiteSpace: "normal" }}>
                  {ai?.reason ?? "—"}
                </td>
                <td>
                  <button
                    type="button"
                    disabled={!fullName || locatingKey === role.key || visLoading}
                    onClick={() => void handleLocate(role)}
                    title={
                      fullName
                        ? `在 GLB 模型上显示 ${fullName} 并聚焦（其余已选尺寸一同显示）`
                        : "先选择尺寸后再定位"
                    }
                    style={{
                      padding: "3px 10px",
                      borderRadius: 4,
                      fontSize: 12,
                      border: "1px solid #e5e6eb",
                      background: "#fff",
                      cursor: fullName ? "pointer" : "not-allowed",
                      opacity: fullName ? 1 : 0.5,
                    }}
                  >
                    {locatingKey === role.key ? "定位中…" : "定位"}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {visError ? (
        <div
          className="header-panel"
          style={{
            marginBottom: 8,
            fontSize: 13,
            color: "#f53f3f",
            borderLeft: "4px solid #f53f3f",
            whiteSpace: "pre-wrap",
          }}
        >
          {visError}
        </div>
      ) : null}
      {visLoading ? (
        <div className="header-panel" style={{ marginBottom: 8, fontSize: 13 }}>
          正在导出模型 GLB 并提取尺寸标注几何（首次导出稍慢，之后走缓存）…
        </div>
      ) : null}
      {visGlbPath && visRows.length > 0 ? (
        <div
          style={{
            marginBottom: 8,
            border: "1px solid #e5e6eb",
            borderRadius: 6,
            padding: 8,
            background: "#fff",
          }}
        >
          <DimensionVisualGlbViewer
            title="AI 预测尺寸可视化"
            glbPath={visGlbPath}
            visuals={visRows}
            selectedKey={focusFullName}
            onSelect={setFocusFullName}
          />
        </div>
      ) : null}
      {applyError ? (
        <div
          className="header-panel"
          style={{
            marginBottom: 8,
            fontSize: 13,
            color: "#f53f3f",
            borderLeft: "4px solid #f53f3f",
            whiteSpace: "pre-wrap",
          }}
        >
          {applyError}
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button
          type="button"
          className="primary"
          disabled={applying}
          onClick={() => void handleApply()}
          style={{ padding: "6px 14px", borderRadius: 6, fontSize: 13 }}
        >
          {applying ? "应用中…" : "应用尺寸值"}
        </button>
        <button
          type="button"
          disabled={renaming}
          onClick={() => void handleRename()}
          style={{ padding: "6px 14px", borderRadius: 6, fontSize: 13 }}
        >
          {renaming ? "重命名中…" : "重命名尺寸名称"}
        </button>
        <button
          type="button"
          onClick={onClose}
          style={{ padding: "6px 14px", borderRadius: 6, fontSize: 13 }}
        >
          取消
        </button>
      </div>
    </div>
  );
}
