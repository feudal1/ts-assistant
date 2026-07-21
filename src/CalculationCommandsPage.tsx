import { useCallback, useState } from "react";
import { swBridgeRequest } from "./swMcpClient";
import type { SwCommandBridgeResult } from "./electronApiTypes";
import BeamDimensionMapper from "./BeamDimensionMapper";

type FixedBeamRow = {
  toothKey: string;
  toothLabel: string;
  segmentCount: number;
  pitchSpacingMm: number;
  adjustmentMm: number;
  edgeDistanceMm: number;
  actualLengthMm: number;
  deltaFromDesignMm: number;
  formula: string;
  reason: string;
  mountScrewCount: number;
  mountScrewPositionsMm: number[];
  mountScrewReason: string;
};

type EquationUpdateRow = {
  role: string;
  variableName: string;
  oldValue: string;
  newValue: string;
  applied: boolean;
};

function ApplyUpdatesTable({ updates }: { updates: EquationUpdateRow[] }) {
  if (updates.length === 0) {
    return <div style={{ fontSize: 13, marginTop: 8 }}>无方程式更新</div>;
  }
  return (
    <table className="part-status-table" style={{ width: "100%", fontSize: 13, marginTop: 8 }}>
      <thead>
        <tr>
          <th>角色</th>
          <th>变量名</th>
          <th>旧值</th>
          <th>新值</th>
          <th>状态</th>
        </tr>
      </thead>
      <tbody>
        {updates.map((u, i) => (
          <tr key={i}>
            <td>{u.role}</td>
            <td>{u.variableName}</td>
            <td>{u.oldValue}</td>
            <td>{u.newValue}</td>
            <td>{u.applied ? "已应用" : "未应用"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function CalculationCommandsPage() {
  const [toothKey, setToothKey] = useState<"all" | "11" | "14">("all");
  const [centerDistance, setCenterDistance] = useState("63.2");
  const [designLength, setDesignLength] = useState("1700");
  const [partKeyword, setPartKeyword] = useState("固定梁");
  const [documentPath, setDocumentPath] = useState("");
  const [partCandidates, setPartCandidates] = useState<{ path: string; name: string }[]>([]);
  const [mappingOpen, setMappingOpen] = useState(false);
  const [mappingPartIdentifier, setMappingPartIdentifier] = useState("");
  const [mappingDocumentPath, setMappingDocumentPath] = useState("");
  const [mappingExpected, setMappingExpected] = useState<{
    centerDistanceMm: number;
    edgeDistanceMm: number;
    totalLengthMm: number;
    holeCount: number;
  } | null>(null);
  const [result, setResult] = useState<SwCommandBridgeResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [applyResult, setApplyResult] = useState<SwCommandBridgeResult | null>(null);
  const [applyLoading, setApplyLoading] = useState(false);
  const [copyResult, setCopyResult] = useState<SwCommandBridgeResult | null>(null);
  const [copyLoading, setCopyLoading] = useState(false);
  const [copyToothKey, setCopyToothKey] = useState<"11" | "14">("11");
  const [copyDirection, setCopyDirection] = useState("X+");

  const handleCalculate = useCallback(async () => {
    const centerDistanceMm = Number.parseFloat(centerDistance);
    const designLengthMm = Number.parseFloat(designLength);
    if (!Number.isFinite(centerDistanceMm) || centerDistanceMm <= 0) {
      alert("请输入有效的中心距（正数）");
      return;
    }
    if (!Number.isFinite(designLengthMm) || designLengthMm <= 0) {
      alert("请输入有效的设计长度（正数）");
      return;
    }

    setLoading(true);
    setResult(null);
    setApplyResult(null);
    setMappingOpen(false);
    setMappingExpected(null);
    setPartCandidates([]);
    setDocumentPath("");
    try {
      const res = await swBridgeRequest(
        {
          action: "calc_fixed_beam_mount_hole_length",
          centerDistanceMm,
          designLengthMm,
        },
        { userInitiated: true },
      );
      setResult(res);

      const listRes = await swBridgeRequest(
        {
          action: "list_fixed_beam_parts",
          keyword: partKeyword.trim() || "固定梁",
        } as any,
        { userInitiated: true },
      );
      const candidates = (listRes as any).data?.fixedBeamPartCandidates as
        | { path: string; name: string }[]
        | undefined;
      if (candidates && candidates.length > 0) {
        setPartCandidates(candidates);
      }
    } catch (e) {
      setResult({
        success: false,
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setLoading(false);
    }
  }, [centerDistance, designLength, partKeyword]);

  const rows: FixedBeamRow[] | undefined = ((result as any)?.fixedBeamMountHoleRows as FixedBeamRow[] | undefined)?.filter(
    (r) => toothKey === "all" || r.toothKey === toothKey,
  );

  const handleApply = useCallback(
    async (row?: FixedBeamRow) => {
      const allRows =
        ((result as any).fixedBeamMountHoleRows as FixedBeamRow[] | undefined) ?? [];
      const selected =
        row ?? (toothKey === "all" ? allRows[0] : allRows.find((r) => r.toothKey === toothKey));
      if (!selected) {
        alert("未找到可应用的计算结果");
        return;
      }

      setApplyLoading(true);
      setApplyResult(null);
      setPartCandidates([]);
      try {
        const payload: Record<string, unknown> = {
          action: "apply_fixed_beam_equations",
          designLengthMm: selected.actualLengthMm,
          centerDistanceMm: selected.pitchSpacingMm,
          toothKey: selected.toothKey,
        };
        const docPath = documentPath.trim();
        if (docPath) {
          payload.documentPath = docPath;
        } else {
          payload.keyword = partKeyword.trim() || "固定梁";
        }
        const res = await swBridgeRequest(payload as any, { userInitiated: true });
        setApplyResult(res);
        const candidates = (res as any).data?.fixedBeamPartCandidates as { path: string; name: string }[] | undefined;
        if (candidates && candidates.length > 0) {
          setPartCandidates(candidates);
        }

        const msg = (res.message ?? "").toString();
        if (!res.success && msg.includes("缺少方程式变量")) {
          const resolvedPartName = ((res as any).resolvedPartName as string | undefined) ?? "";
          const resolvedPartPath = ((res as any).resolvedPartPath as string | undefined) ?? "";
          const targetPath = documentPath.trim() || resolvedPartPath;
          const fileName = targetPath.split(/[/\\\\]/).pop()?.replace(/\.sldprt$/i, "");
          setMappingPartIdentifier(resolvedPartName || fileName || partKeyword.trim() || "固定梁");
          setMappingDocumentPath(targetPath);
          setMappingExpected({
            centerDistanceMm: selected.pitchSpacingMm,
            edgeDistanceMm: selected.edgeDistanceMm,
            totalLengthMm: selected.actualLengthMm,
            holeCount: selected.segmentCount + 1,
          });
          setMappingOpen(true);
        }
      } catch (e) {
        setApplyResult({
          success: false,
          message: e instanceof Error ? e.message : String(e),
        });
      } finally {
        setApplyLoading(false);
      }
    },
    [result, toothKey, partKeyword, documentPath],
  );

  const handleCopySketchEntities = useCallback(async () => {
    const allRows =
      ((result as any).fixedBeamMountHoleRows as FixedBeamRow[] | undefined) ?? [];
    const selected = allRows.find((r) => r.toothKey === copyToothKey);
    if (!selected) {
      alert(`未找到 ${copyToothKey} 齿的计算结果`);
      return;
    }
    if (selected.mountScrewPositionsMm.length === 0) {
      alert("该齿型没有螺丝位置可复制");
      return;
    }

    setCopyLoading(true);
    setCopyResult(null);
    try {
      const res = await swBridgeRequest(
        {
          action: "copy_sketch_entities_by_screw_positions",
          arguments: {
            mountScrewPositionsMm: selected.mountScrewPositionsMm,
            direction: copyDirection,
          },
        } as any,
        { userInitiated: true },
      );
      setCopyResult(res);
      if (!res.success) {
        alert(res.message ?? "复制失败");
      }
    } catch (e) {
      setCopyResult({
        success: false,
        message: e instanceof Error ? e.message : String(e),
      });
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setCopyLoading(false);
    }
  }, [result, copyToothKey, copyDirection]);

  const handleSelectPart = useCallback(
    (selectedPath: string) => {
      setDocumentPath(selectedPath);
      if (!selectedPath) {
        setMappingOpen(false);
        return;
      }
      const allRows =
        ((result as any).fixedBeamMountHoleRows as FixedBeamRow[] | undefined) ?? [];
      const selected =
        toothKey === "all" ? allRows[0] : allRows.find((r) => r.toothKey === toothKey);
      if (!selected) {
        alert("未找到可应用的计算结果");
        return;
      }
      const fileName =
        selectedPath.split(/[\/\\]/).pop()?.replace(/\.sldprt$/i, "") || selectedPath;
      setMappingPartIdentifier(fileName || "固定梁");
      setMappingDocumentPath(selectedPath);
      setMappingExpected({
        centerDistanceMm: selected.pitchSpacingMm,
        edgeDistanceMm: selected.edgeDistanceMm,
        totalLengthMm: selected.actualLengthMm,
        holeCount: selected.segmentCount + 1,
      });
      setMappingOpen(true);
      setApplyResult(null);
    },
    [result, toothKey],
  );

  return (
    <div className="workflow-shell" style={{ padding: 16 }}>
      <h2 style={{ margin: "0 0 12px", fontSize: 16 }}>固定梁设计计算</h2>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-end", marginBottom: 12 }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          零件关键字
          <input
            type="text"
            value={partKeyword}
            onChange={(e) => setPartKeyword(e.target.value)}
            placeholder="固定梁"
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 120 }}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          齿型
          <select
            value={toothKey}
            onChange={(e) => setToothKey(e.target.value as "all" | "11" | "14")}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 100 }}
          >
            <option value="all">全部</option>
            <option value="11">11 齿</option>
            <option value="14">14 齿</option>
          </select>
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          中心距 (mm)
          <input
            type="number"
            value={centerDistance}
            onChange={(e) => setCenterDistance(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 120 }}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          设计长度 (mm)
          <input
            type="number"
            value={designLength}
            onChange={(e) => setDesignLength(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 120 }}
          />
        </label>
        <button
          type="button"
          className="primary"
          disabled={loading}
          onClick={() => void handleCalculate()}
          style={{ padding: "6px 14px", borderRadius: 6, fontSize: 13 }}
        >
          {loading ? "计算中…" : "计算"}
        </button>
      </div>

      {result?.success && rows && rows.length > 0 ? (
        <div style={{ display: "flex", gap: 12, alignItems: "flex-end", marginBottom: 12 }}>
          {partCandidates.length > 0 ? (
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
              选择固定梁零件
              <select
                value={documentPath}
                onChange={(e) => handleSelectPart(e.target.value)}
                style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 220 }}
              >
                <option value="">请选择…</option>
                {partCandidates.map((c) => (
                  <option key={c.path} value={c.path}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
              精确路径
              <input
                type="text"
                value={documentPath}
                onChange={(e) => setDocumentPath(e.target.value)}
                placeholder="手动填写完整路径"
                style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 220 }}
              />
            </label>
          )}
          <button
            type="button"
            className="primary"
            disabled={applyLoading}
            onClick={() => void handleApply()}
            style={{ padding: "6px 14px", borderRadius: 6, fontSize: 13 }}
          >
            {applyLoading ? "应用中…" : "应用到 SW 零件"}
          </button>
        </div>
      ) : null}

      {result?.success && rows && rows.length > 0 ? (
        <div style={{ display: "flex", gap: 12, alignItems: "flex-end", marginBottom: 12 }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
            复制草图线段到螺丝位置（齿型）
            <select
              value={copyToothKey}
              onChange={(e) => setCopyToothKey(e.target.value as "11" | "14")}
              style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 100 }}
            >
              <option value="11">11 齿</option>
              <option value="14">14 齿</option>
            </select>
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
            复制方向
            <select
              value={copyDirection}
              onChange={(e) => setCopyDirection(e.target.value)}
              style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 80 }}
            >
              <option value="X+">X+</option>
              <option value="X-">X-</option>
              <option value="Y+">Y+</option>
              <option value="Y-">Y-</option>
              <option value="Z+">Z+</option>
              <option value="Z-">Z-</option>
            </select>
          </label>
          <div style={{ fontSize: 12, color: "#666", maxWidth: 260, lineHeight: 1.4 }}>
            在 SolidWorks 中选择要复制的草图线段，再点此按钮。
          </div>
          <button
            type="button"
            className="primary"
            disabled={copyLoading}
            onClick={() => void handleCopySketchEntities()}
            style={{ padding: "6px 14px", borderRadius: 6, fontSize: 13 }}
          >
            {copyLoading ? "复制中…" : "复制到螺丝位置"}
          </button>
        </div>
      ) : null}

      {applyResult ? (
        <div
          className="header-panel"
          style={{
            marginBottom: 12,
            fontSize: 13,
            borderLeft: `4px solid ${applyResult.success ? "#00b42a" : "#f53f3f"}`,
          }}
        >
          <strong>{applyResult.success ? "应用成功" : "应用失败"}</strong>
          <div style={{ marginTop: 6, whiteSpace: "pre-wrap" }}>{applyResult.message}</div>
        </div>
      ) : null}

      {copyResult ? (
        <div
          className="header-panel"
          style={{
            marginBottom: 12,
            fontSize: 13,
            borderLeft: `4px solid ${copyResult.success ? "#00b42a" : "#f53f3f"}`,
          }}
        >
          <strong>{copyResult.success ? "复制成功" : "复制失败"}</strong>
          <div style={{ marginTop: 6, whiteSpace: "pre-wrap" }}>{copyResult.message}</div>
        </div>
      ) : null}

      {applyResult?.success ? (
        <ApplyUpdatesTable updates={((applyResult as any).fixedBeamEquationUpdates as EquationUpdateRow[] | undefined) ?? []} />
      ) : null}

      {mappingOpen && mappingExpected ? (
        <BeamDimensionMapper
          partIdentifier={mappingPartIdentifier}
          documentPath={mappingDocumentPath}
          expected={mappingExpected}
          onClose={() => setMappingOpen(false)}
          onApplied={() => {
            setMappingOpen(false);
            setApplyResult({
              success: true,
              message: "尺寸映射已应用并写入零件（通过 set_dimension_value）",
            });
          }}
        />
      ) : null}

      {result ? (
        <div
          className="header-panel"
          style={{
            marginBottom: 12,
            fontSize: 13,
            borderLeft: `4px solid ${result.success ? "#00b42a" : "#f53f3f"}`,
          }}
        >
          <strong>{result.success ? "成功" : "失败"}</strong>
          <div style={{ marginTop: 6, whiteSpace: "pre-wrap" }}>{result.message}</div>
        </div>
      ) : null}

      {result?.success && rows && rows.length === 0 ? (
        <div className="header-panel" style={{ fontSize: 13, color: "#f53f3f" }}>
          所选齿型在当前中心距下无可行解
        </div>
      ) : null}

      {result?.success && rows && rows.length > 0 ? (
        <table className="part-status-table" style={{ width: "100%", fontSize: 13 }}>
          <thead>
            <tr>
              <th>齿型</th>
              <th>段数</th>
              <th>孔数</th>
              <th>中心距</th>
              <th>单边离边</th>
              <th>总离边</th>
              <th>实际长度</th>
              <th>与设计差</th>
              <th>螺丝数</th>
              <th>公式</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>{r.toothLabel}</td>
                <td>{r.segmentCount}</td>
                <td>{r.segmentCount + 1}</td>
                <td>{r.pitchSpacingMm.toFixed(2)}</td>
                <td>{r.edgeDistanceMm.toFixed(2)}</td>
                <td>{r.adjustmentMm.toFixed(2)}</td>
                <td>{r.actualLengthMm.toFixed(2)}</td>
                <td>{r.deltaFromDesignMm.toFixed(2)}</td>
                <td>{r.mountScrewCount}</td>
                <td>{r.formula}</td>
                <td>{r.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {result?.success && rows && rows.some((r) => r.mountScrewCount > 0) ? (
        <>
          <h3 style={{ marginTop: 16, marginBottom: 8 }}>安装螺丝位置</h3>
          <table className="part-status-table" style={{ width: "100%", fontSize: 13 }}>
            <thead>
              <tr>
                <th>齿型</th>
                <th>螺丝序号</th>
                <th>距左边 (mm)</th>
              </tr>
            </thead>
            <tbody>
              {rows.flatMap((r) =>
                r.mountScrewPositionsMm.map((p, idx) => (
                  <tr key={`${r.toothKey}-${idx}`}>
                    <td>{r.toothLabel}</td>
                    <td>{idx + 1}</td>
                    <td>{p.toFixed(2)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </>
      ) : null}
    </div>
  );
}
