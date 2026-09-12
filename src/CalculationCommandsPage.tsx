import { useCallback, useState } from "react";
import { swBridgeRequest } from "./swMcpClient";
import type { SwCommandBridgeResult } from "./electronApiTypes";
import BeamDimensionMapper from "./BeamDimensionMapper";
import {
  calcSyncBeltPitchLength,
  type SyncBeltPitchLengthResult,
} from "./syncBeltPitchLengthCalc";
import {
  calculateParallelKeyway,
  type ParallelKeywayRow,
} from "./parallelKeywayCalc";
import {
  calculateDrumCenterDistance,
  getDrumCenterDistanceAdvisories,
  getDrumModelCenterDistanceMm,
  type DrumCenterDistanceRow,
} from "./drumCenterDistanceCalc";
import {
  calcSocketHeadScrewSize,
  type SocketHeadScrewSizeRow,
} from "./socketHeadScrewCalc";
import {
  calcWasherOuterDiameter,
  type WasherOuterDiameterRow,
} from "./washerOuterDiaCalc";
import {
  selectDeepGrooveBearings,
  type DeepGrooveBearingRow,
} from "./deepGrooveBearingCalc";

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
  const [centerDistance, setCenterDistance] = useState("95");
  const [designLength, setDesignLength] = useState("1700");
  const [partKeyword, setPartKeyword] = useState("");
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
  const [drumCenterDistance, setDrumCenterDistance] = useState("95");
  const [drumTeeth, setDrumTeeth] = useState("11");
  const [drumLinks, setDrumLinks] = useState("48");
  const [drumPitch, setDrumPitch] = useState("12.7");
  const [drumH, setDrumH] = useState<number | null>(null);
  const [drumError, setDrumError] = useState("");
  const [beltPitch, setBeltPitch] = useState("5");
  const [beltDrivingTeeth, setBeltDrivingTeeth] = useState("20");
  const [beltDrivenTeeth, setBeltDrivenTeeth] = useState("20");
  const [beltCenterDistance, setBeltCenterDistance] = useState("640");
  const [beltResult, setBeltResult] = useState<SyncBeltPitchLengthResult | null>(null);
  const [beltError, setBeltError] = useState("");
  const [keywayDiameter, setKeywayDiameter] = useState("20");
  const [keywayRows, setKeywayRows] = useState<ParallelKeywayRow[]>([]);
  const [keywayError, setKeywayError] = useState("");
  const [screwSpec, setScrewSpec] = useState("M5");
  const [screwRows, setScrewRows] = useState<SocketHeadScrewSizeRow[]>([]);
  const [screwMatched, setScrewMatched] = useState<string | null>(null);
  const [screwError, setScrewError] = useState("");
  const [washerSpec, setWasherSpec] = useState("M6");
  const [washerRows, setWasherRows] = useState<WasherOuterDiameterRow[]>([]);
  const [washerMatched, setWasherMatched] = useState<string | null>(null);
  const [washerError, setWasherError] = useState("");
  const [bearingBore, setBearingBore] = useState("20");
  const [bearingRequiredCr, setBearingRequiredCr] = useState("");
  const [bearingSpeed, setBearingSpeed] = useState("");
  const [bearingRows, setBearingRows] = useState<DeepGrooveBearingRow[]>([]);
  const [bearingError, setBearingError] = useState("");
  const [drumDistanceTeeth, setDrumDistanceTeeth] = useState<"11" | "14">("11");
  const [drumDistanceLinks, setDrumDistanceLinks] = useState("32");
  const [drumDistanceRow, setDrumDistanceRow] = useState<DrumCenterDistanceRow | null>(null);
  const [drumDistanceError, setDrumDistanceError] = useState("");
  const [drumPartResult, setDrumPartResult] = useState<SwCommandBridgeResult | null>(null);
  const [drumPartLoading, setDrumPartLoading] = useState(false);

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
          // 空关键字 → 固定梁 + 链条护板，供下拉选择（一次只应用到所选那一个）
          keyword: partKeyword.trim(),
        } as any,
        { userInitiated: true },
      );
      const candidates = (listRes as any).data?.fixedBeamPartCandidates as
        | { path: string; name: string }[]
        | undefined;
      if (candidates && candidates.length > 0) {
        setPartCandidates(candidates);
        if (candidates.length === 1) {
          setDocumentPath(candidates[0].path);
        }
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
          // 空关键字列出固定梁+链条护板供选择；有选中路径时只改那一个
          const kw = partKeyword.trim();
          if (kw) {
            payload.keyword = kw;
          }
        }
        const res = await swBridgeRequest(payload as any, { userInitiated: true });
        setApplyResult(res);
        const candidates = (res as any).data?.fixedBeamPartCandidates as { path: string; name: string }[] | undefined;
        if (candidates && candidates.length > 0) {
          setPartCandidates(candidates);
          if (candidates.length === 1) {
            setDocumentPath(candidates[0].path);
          }
        }

        const msg = (res.message ?? "").toString();
        const needsMapping =
          !res.success &&
          (((res as any).needsDimensionMapping as boolean | undefined) === true ||
            msg.includes("缺少尺寸映射") ||
            msg.includes("缺少方程式变量") ||
            msg.includes("没有全局变量方程式"));
        if (needsMapping) {
          const resolvedPartName = ((res as any).resolvedPartName as string | undefined) ?? "";
          const resolvedPartPath = ((res as any).resolvedPartPath as string | undefined) ?? "";
          const targetPath = documentPath.trim() || resolvedPartPath;
          if (!targetPath) {
            // 还没定位到零件，等用户选零件后再开映射
            return;
          }
          const fileName = targetPath.split(/[/\\]/).pop()?.replace(/\.sldprt$/i, "");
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

  const handleClear = useCallback(() => {
    setResult(null);
    setApplyResult(null);
    setCopyResult(null);
    setDrumH(null);
    setDrumError("");
    setDrumDistanceRow(null);
    setDrumDistanceError("");
    setDrumPartResult(null);
    setBeltResult(null);
    setBeltError("");
    setScrewRows([]);
    setScrewMatched(null);
    setScrewError("");
    setWasherRows([]);
    setWasherMatched(null);
    setWasherError("");
    setBearingRows([]);
    setBearingError("");
  }, []);

  const handleCalcSyncBeltTeeth = useCallback(() => {
    const pitchMm = Number.parseFloat(beltPitch);
    const drivingTeeth = Number.parseInt(beltDrivingTeeth, 10);
    const drivenTeeth = Number.parseInt(beltDrivenTeeth, 10);
    const centerDistanceMm = Number.parseFloat(beltCenterDistance);
    if (!Number.isFinite(pitchMm) || pitchMm <= 0) {
      alert("请输入有效的节距（正数）");
      return;
    }
    if (!Number.isFinite(drivingTeeth) || drivingTeeth < 1) {
      alert("请输入有效的主动轮齿数（正整数）");
      return;
    }
    if (!Number.isFinite(drivenTeeth) || drivenTeeth < 1) {
      alert("请输入有效的从动轮齿数（正整数）");
      return;
    }
    if (!Number.isFinite(centerDistanceMm) || centerDistanceMm <= 0) {
      alert("请输入有效的同步带中心距（正数）");
      return;
    }

    setBeltError("");
    const res = calcSyncBeltPitchLength({
      pitchMm,
      drivingTeeth,
      drivenTeeth,
      centerDistanceMm,
    });
    if (!res.ok) {
      setBeltResult(null);
      setBeltError(res.error);
      return;
    }
    setBeltResult(res);
  }, [beltPitch, beltDrivingTeeth, beltDrivenTeeth, beltCenterDistance]);

  const handleCalcParallelKeyway = useCallback(() => {
    const diameterMm = Number.parseFloat(keywayDiameter);
    const calculation = calculateParallelKeyway(diameterMm);
    if (!calculation.ok) {
      setKeywayRows([]);
      setKeywayError(calculation.error);
      return;
    }
    setKeywayError("");
    setKeywayRows(calculation.rows);
  }, [keywayDiameter]);

  const handleCalcSocketHeadScrew = useCallback(() => {
    const specInput = screwSpec.trim();
    const calculation = calcSocketHeadScrewSize(specInput ? { specification: specInput } : {});
    if (!calculation.ok) {
      setScrewRows([]);
      setScrewMatched(null);
      setScrewError(calculation.error);
      return;
    }
    setScrewError("");
    setScrewRows(calculation.sizes);
    setScrewMatched(calculation.specification);
  }, [screwSpec]);

  const handleCalcWasherOuterDia = useCallback(() => {
    const specInput = washerSpec.trim();
    const calculation = calcWasherOuterDiameter(specInput ? { specification: specInput } : {});
    if (!calculation.ok) {
      setWasherRows([]);
      setWasherMatched(null);
      setWasherError(calculation.error);
      return;
    }
    setWasherError("");
    setWasherRows(calculation.sizes);
    setWasherMatched(calculation.specification);
  }, [washerSpec]);

  const handleCalcDeepGrooveBearing = useCallback(() => {
    const boreDiameterMm = Number.parseFloat(bearingBore);
    const requiredDynamicLoadKn =
      bearingRequiredCr.trim() === "" ? undefined : Number.parseFloat(bearingRequiredCr);
    const requiredSpeedRpm =
      bearingSpeed.trim() === "" ? undefined : Number.parseFloat(bearingSpeed);
    const calculation = selectDeepGrooveBearings({
      boreDiameterMm,
      requiredDynamicLoadKn,
      requiredSpeedRpm,
    });
    if (!calculation.ok) {
      setBearingRows([]);
      setBearingError(calculation.error);
      return;
    }
    setBearingError("");
    setBearingRows(calculation.rows);
  }, [bearingBore, bearingRequiredCr, bearingSpeed]);

  const handleCalcDrumCenterDistance = useCallback(() => {
    const teeth = Number(drumDistanceTeeth);
    const links = Number(drumDistanceLinks);
    const calculation = calculateDrumCenterDistance(teeth, links);
    if (!calculation.ok) {
      setDrumDistanceRow(null);
      setDrumDistanceError(calculation.error);
      return;
    }
    setDrumDistanceError("");
    setDrumDistanceRow(calculation.row);
  }, [drumDistanceTeeth, drumDistanceLinks]);

  const handleCreateDrumPart = useCallback(async () => {
    if (!drumDistanceRow) {
      setDrumDistanceError("请先计算中心距");
      return;
    }
    const centerDistanceMm = getDrumModelCenterDistanceMm(drumDistanceRow.centerDistanceParameterMm);
    setDrumPartLoading(true);
    setDrumPartResult(null);
    try {
      const res = await swBridgeRequest({
        action: "create_drum_surface_part_and_insert",
        templateAssemblyPath: "E:\\cqh-图纸\\设计模型库\\传动链条设计\\两头\\12齿两头模拟.SLDASM",
        teeth: Number(drumDistanceRow.teeth),
        links: drumDistanceRow.links,
        centerDistanceMm,
        activeAssemblyPath: undefined,
      } as any, { userInitiated: true });
      setDrumPartResult(res);
    } catch (e) {
      setDrumPartResult({ success: false, message: e instanceof Error ? e.message : String(e) });
    } finally {
      setDrumPartLoading(false);
    }
  }, [drumDistanceRow]);

  const handleCalcDrumH = useCallback(async () => {
    const a = Number.parseFloat(drumCenterDistance);
    const z = Number.parseInt(drumTeeth, 10);
    const n = Number.parseInt(drumLinks, 10);
    const p = Number.parseFloat(drumPitch);
    if (!Number.isFinite(a) || a <= 0) {
      alert("请输入有效的中心距（正数）");
      return;
    }
    if (!Number.isFinite(z) || z <= 0 || !Number.isInteger(z)) {
      alert("请输入有效的齿数（正整数）");
      return;
    }
    if (!Number.isFinite(n) || n <= 0 || !Number.isInteger(n)) {
      alert("请输入有效的节数（正整数）");
      return;
    }
    if (!Number.isFinite(p) || p <= 0) {
      alert("请输入有效的节距（正数）");
      return;
    }

    setDrumH(null);
    setDrumError("");
    try {
      const res = await swBridgeRequest(
        {
          action: "calculate_drum_vertical_motor_h",
          arguments: {
            centerDistanceMm: a,
            teeth: z,
            links: n,
            pitchMm: p,
          },
        } as any,
        { userInitiated: true },
      );
      const data = (res as any).data as { vertical_distance_mm?: number } | undefined;
      if (res.success && data?.vertical_distance_mm != null) {
        setDrumH(Number(data.vertical_distance_mm));
      } else {
        setDrumError(res.message || "计算失败");
      }
    } catch (e) {
      setDrumError(e instanceof Error ? e.message : String(e));
    }
  }, [drumCenterDistance, drumTeeth, drumLinks, drumPitch]);

  return (
    <div className="workflow-shell" style={{ padding: 16 }}>
      <h2 style={{ margin: "0 0 12px", fontSize: 16 }}>同步带齿数计算</h2>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-end", marginBottom: 12, flexWrap: "wrap" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          节距 pitchMm (mm)
          <input
            type="number"
            value={beltPitch}
            onChange={(e) => setBeltPitch(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 120 }}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          主动轮齿数 drivingTeeth
          <input
            type="number"
            value={beltDrivingTeeth}
            onChange={(e) => setBeltDrivingTeeth(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 100 }}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          从动轮齿数 drivenTeeth
          <input
            type="number"
            value={beltDrivenTeeth}
            onChange={(e) => setBeltDrivenTeeth(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 100 }}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          中心距 centerDistanceMm (mm)
          <input
            type="number"
            value={beltCenterDistance}
            onChange={(e) => setBeltCenterDistance(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 140 }}
          />
        </label>
        <button
          type="button"
          className="primary"
          onClick={handleCalcSyncBeltTeeth}
          style={{ padding: "6px 14px", borderRadius: 6, fontSize: 13 }}
        >
          计算齿数
        </button>
      </div>
      {beltResult ? (
        <div
          className="header-panel"
          style={{
            marginBottom: 12,
            fontSize: 13,
            borderLeft: "4px solid #00b42a",
          }}
        >
          <strong>实际齿数：{beltResult.actualTeeth}</strong>
          <div style={{ marginTop: 6, lineHeight: 1.6 }}>
            <div>节线长：{beltResult.pitchLineLengthMm.toFixed(4)} mm</div>
            <div>计算齿数：{beltResult.calculatedTeeth.toFixed(4)}</div>
            <div>
              节圆直径 d1={beltResult.pitchDiameter1Mm.toFixed(4)} mm，d2=
              {beltResult.pitchDiameter2Mm.toFixed(4)} mm
            </div>
            <div style={{ marginTop: 4, color: "#86909c", fontSize: 12 }}>
              L = 2×C + 1.57×(d1+d2) + (d1−d2)²/(4×C)；齿数 = L / 节距
            </div>
          </div>
        </div>
      ) : null}
      {beltError ? (
        <div
          className="header-panel"
          style={{
            marginBottom: 12,
            fontSize: 13,
            borderLeft: "4px solid #f53f3f",
          }}
        >
          <strong>计算失败</strong>
          <div style={{ marginTop: 6 }}>{beltError}</div>
        </div>
      ) : null}

      <h2 style={{ margin: "20px 0 12px", fontSize: 16 }}>平键和键槽标准尺寸计算</h2>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-end", marginBottom: 12, flexWrap: "wrap" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          轴/孔直径 d (mm)
          <input
            type="number"
            min="11"
            max="30"
            step="0.1"
            value={keywayDiameter}
            onChange={(e) => setKeywayDiameter(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 120 }}
          />
        </label>
        <button
          type="button"
          className="primary"
          onClick={handleCalcParallelKeyway}
          style={{ padding: "6px 14px", borderRadius: 6, fontSize: 13 }}
        >
          计算平键尺寸
        </button>
        <span style={{ fontSize: 12, color: "#86909c", paddingBottom: 7 }}>
          适用直径：11–30 mm；按图纸标准尺寸表显示当前标准档及小一档
        </span>
      </div>
      {keywayError ? (
        <div className="header-panel" style={{ marginBottom: 12, fontSize: 13, borderLeft: "4px solid #f53f3f" }}>
          <strong>计算失败</strong>
          <div style={{ marginTop: 6 }}>{keywayError}</div>
        </div>
      ) : null}
      {keywayRows.length > 0 ? (
        <table className="part-status-table" style={{ width: "100%", fontSize: 13, marginBottom: 16 }}>
          <thead>
            <tr>
              <th>类型</th>
              <th>标准档</th>
              <th>键宽 b</th>
              <th>剩余尺寸</th>
              <th>适用轴径</th>
            </tr>
          </thead>
          <tbody>
            {keywayRows.map((row) => (
              <tr key={`${row.option}-${row.kind}`}>
                <td>{row.kindLabel}</td>
                <td>{row.option}（{row.keySize}）</td>
                <td>{row.bMm.toFixed(1)} mm</td>
                <td>{row.remainingMm.toFixed(1)} mm</td>
                <td>{row.standardRange} mm</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {keywayRows.length > 0 ? (
        <div style={{ fontSize: 12, color: "#86909c", marginBottom: 16, lineHeight: 1.6 }}>
          轴截面剩余尺寸 = 直径 − 轴槽深度；毂孔剩余尺寸 = 直径 + 毂槽深度。实际配合请以选定的平键公差及图纸要求为准。
        </div>
      ) : null}

      <h2 style={{ margin: "20px 0 12px", fontSize: 16 }}>内六角圆柱头大小</h2>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-end", marginBottom: 12, flexWrap: "wrap" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          螺纹规格
          <input
            type="text"
            value={screwSpec}
            onChange={(e) => setScrewSpec(e.target.value)}
            placeholder="如 M5、m6、8；留空显示全部"
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 160 }}
          />
        </label>
        <button
          type="button"
          className="primary"
          onClick={handleCalcSocketHeadScrew}
          style={{ padding: "6px 14px", borderRadius: 6, fontSize: 13 }}
        >
          查头部大小
        </button>
        <span style={{ fontSize: 12, color: "#86909c", paddingBottom: 7 }}>
          支持 M3–M12；头部最大值 = 国标 dk 最大值 + h13 上偏差（GB/T 70.1）
        </span>
      </div>
      {screwError ? (
        <div className="header-panel" style={{ marginBottom: 12, fontSize: 13, borderLeft: "4px solid #f53f3f" }}>
          <strong>查询失败</strong>
          <div style={{ marginTop: 6 }}>{screwError}</div>
        </div>
      ) : null}
      {screwRows.length > 0 ? (
        <>
          {screwMatched ? (
            <div className="header-panel" style={{ marginBottom: 12, fontSize: 13, borderLeft: "4px solid #00b42a" }}>
              <strong>
                {screwMatched} 头部最大直径：
                {screwRows.find((r) => r.specification === screwMatched)?.headSizeMm} mm
              </strong>
              <div style={{ marginTop: 6, color: "#86909c" }}>
                dk 最大值 {screwRows.find((r) => r.specification === screwMatched)?.dkMaxMm} mm + h13 上偏差 +
                {screwRows.find((r) => r.specification === screwMatched)?.h13UpperToleranceMm.toFixed(2)} mm（GB/T 70.1 / ISO 4762）
              </div>
            </div>
          ) : null}
          <table className="part-status-table" style={{ width: "100%", fontSize: 13, marginBottom: 16 }}>
            <thead>
              <tr>
                <th>规格</th>
                <th>螺纹公称直径</th>
                <th>dk 最大值</th>
                <th>h13 上偏差</th>
                <th>头部最大值（dk+h13）</th>
              </tr>
            </thead>
            <tbody>
              {screwRows.map((row) => (
                <tr
                  key={row.specification}
                  style={row.specification === screwMatched ? { background: "#e8ffea" } : undefined}
                >
                  <td>{row.specification}</td>
                  <td>{row.threadNominalDiameterMm} mm</td>
                  <td>{row.dkMaxMm} mm</td>
                  <td>+{row.h13UpperToleranceMm.toFixed(2)} mm</td>
                  <td>{row.headSizeMm} mm</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      <h2 style={{ margin: "20px 0 12px", fontSize: 16 }}>垫片外径</h2>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-end", marginBottom: 12, flexWrap: "wrap" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          螺纹规格
          <input
            type="text"
            value={washerSpec}
            onChange={(e) => setWasherSpec(e.target.value)}
            placeholder="如 M5、m6、4；留空显示全部"
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 160 }}
          />
        </label>
        <button
          type="button"
          className="primary"
          onClick={handleCalcWasherOuterDia}
          style={{ padding: "6px 14px", borderRadius: 6, fontSize: 13 }}
        >
          查垫片外径
        </button>
        <span style={{ fontSize: 12, color: "#86909c", paddingBottom: 7 }}>
          支持 M4–M12；按 GB/T 97.1（ISO 7089）平垫圈外径 d2 (mm)
        </span>
      </div>
      {washerError ? (
        <div className="header-panel" style={{ marginBottom: 12, fontSize: 13, borderLeft: "4px solid #f53f3f" }}>
          <strong>查询失败</strong>
          <div style={{ marginTop: 6 }}>{washerError}</div>
        </div>
      ) : null}
      {washerRows.length > 0 ? (
        <>
          {washerMatched ? (
            <div className="header-panel" style={{ marginBottom: 12, fontSize: 13, borderLeft: "4px solid #00b42a" }}>
              <strong>
                {washerMatched} 垫片外径：
                {washerRows.find((r) => r.specification === washerMatched)?.outerDiameterMm} mm
              </strong>
            </div>
          ) : null}
          <table className="part-status-table" style={{ width: "100%", fontSize: 13, marginBottom: 16 }}>
            <thead>
              <tr>
                <th>规格</th>
                <th>螺纹公称直径</th>
                <th>垫片外径</th>
              </tr>
            </thead>
            <tbody>
              {washerRows.map((row) => (
                <tr
                  key={row.specification}
                  style={row.specification === washerMatched ? { background: "#e8ffea" } : undefined}
                >
                  <td>{row.specification}</td>
                  <td>{row.threadNominalDiameterMm} mm</td>
                  <td>{row.outerDiameterMm} mm</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      <h2 style={{ margin: "20px 0 12px", fontSize: 16 }}>深沟球轴承选型</h2>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-end", marginBottom: 12, flexWrap: "wrap" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          轴径 d (mm)
          <input
            type="number"
            step="0.1"
            value={bearingBore}
            onChange={(e) => setBearingBore(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 120 }}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          所需 Cr (kN，可选)
          <input
            type="number"
            step="0.1"
            value={bearingRequiredCr}
            onChange={(e) => setBearingRequiredCr(e.target.value)}
            placeholder="留空不过滤"
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 130 }}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          工作转速 (rpm，可选)
          <input
            type="number"
            value={bearingSpeed}
            onChange={(e) => setBearingSpeed(e.target.value)}
            placeholder="留空不过滤"
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 130 }}
          />
        </label>
        <button
          type="button"
          className="primary"
          onClick={handleCalcDeepGrooveBearing}
          style={{ padding: "6px 14px", borderRadius: 6, fontSize: 13 }}
        >
          查轴承型号
        </button>
        <span style={{ fontSize: 12, color: "#86909c", paddingBottom: 7 }}>
          支持轴径 10–120 mm（60/62/63 系列共 50 型，数据源：怡合达 F01F5 选型表），按 Cr、极限转速过滤后列出选型参数
        </span>
      </div>
      {bearingError ? (
        <div className="header-panel" style={{ marginBottom: 12, fontSize: 13, borderLeft: "4px solid #f53f3f" }}>
          <strong>选型失败</strong>
          <div style={{ marginTop: 6 }}>{bearingError}</div>
        </div>
      ) : null}
      {bearingRows.length > 0 ? (
        <table className="part-status-table" style={{ width: "100%", fontSize: 13, marginBottom: 16 }}>
          <thead>
            <tr>
              <th rowSpan={2}>轴承型号</th>
              <th rowSpan={2}>d</th>
              <th rowSpan={2}>D</th>
              <th rowSpan={2}>B</th>
              <th rowSpan={2}>r1 (min)</th>
              <th colSpan={2}>基本额定负载 (kN)</th>
              <th rowSpan={2}>极限转速 rpm (参考)</th>
              <th colSpan={4}>安装尺寸 (mm)</th>
            </tr>
            <tr>
              <th>Cr (动)</th>
              <th>Co (静)</th>
              <th>db (min)</th>
              <th>db (max)</th>
              <th>da (max)</th>
              <th>r (max)</th>
            </tr>
          </thead>
          <tbody>
            {bearingRows.map((row) => (
              <tr key={row.model}>
                <td style={{ fontWeight: 600, color: "#1d6feb" }}>{row.model}</td>
                <td>{row.boreDiameterMm}</td>
                <td>{row.outerDiameterMm}</td>
                <td>{row.widthMm}</td>
                <td>{row.r1MinMm}</td>
                <td>{row.dynamicLoadRatingKn}</td>
                <td>{row.staticLoadRatingKn}</td>
                <td>{row.limitSpeedRpm}</td>
                <td>{row.dbMinMm}</td>
                <td>{row.dbMaxMm}</td>
                <td>{row.daMaxMm}</td>
                <td>{row.filletRMaxMm}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      <h2 style={{ margin: "20px 0 12px", fontSize: 16 }}>两滚筒中心距计算（08B 链条）</h2>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-end", marginBottom: 12, flexWrap: "wrap" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          齿轮类型
          <select
            value={drumDistanceTeeth}
            onChange={(e) => setDrumDistanceTeeth(e.target.value as "11" | "14")}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 100 }}
          >
            <option value="11">11 齿</option>
            <option value="14">14 齿</option>
          </select>
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          节数
          <input
            type="number"
            step="1"
            value={drumDistanceLinks}
            onChange={(e) => setDrumDistanceLinks(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 100 }}
          />
        </label>
        <button
          type="button"
          className="primary"
          onClick={handleCalcDrumCenterDistance}
          style={{ padding: "6px 14px", borderRadius: 6, fontSize: 13 }}
        >
          计算中心距
        </button>
      </div>
      {drumDistanceRow ? (
        <div className="header-panel" style={{ marginBottom: 12, fontSize: 13, borderLeft: "4px solid #00b42a" }}>
          <strong>中心距参数弧长：{drumDistanceRow.centerDistanceParameterMm.toFixed(2)} mm</strong>
          <div style={{ marginTop: 6, lineHeight: 1.6 }}>
            <div>齿轮类型：{drumDistanceRow.teeth} 齿</div>
            <div>链条节数：{drumDistanceRow.links} 节</div>
            <div>小轮包角：180°（同齿数恒定，满足 ≥120°）</div>
            <div>
              用于模型的中心距：
              {getDrumModelCenterDistanceMm(drumDistanceRow.centerDistanceParameterMm).toFixed(1)} mm
              （比设计参考小 {(drumDistanceRow.centerDistanceParameterMm - getDrumModelCenterDistanceMm(drumDistanceRow.centerDistanceParameterMm)).toFixed(2)} mm）
            </div>
          </div>
          {getDrumCenterDistanceAdvisories(drumDistanceRow.teeth, drumDistanceRow.links).length > 0 ? (
            <div style={{ marginTop: 6, lineHeight: 1.6 }}>
              {getDrumCenterDistanceAdvisories(drumDistanceRow.teeth, drumDistanceRow.links).map((advisory, index) => (
                <div
                  key={index}
                  style={{ color: advisory.level === "warn" ? "#d4820a" : "#8c8a84" }}
                >
                  {advisory.level === "warn" ? "⚠ " : "· "}
                  {advisory.message}
                </div>
              ))}
            </div>
          ) : null}
          <button
            type="button"
            className="primary"
            disabled={drumPartLoading}
            onClick={() => void handleCreateDrumPart()}
            style={{ marginTop: 10, padding: "6px 14px", borderRadius: 6, fontSize: 13 }}
          >
            {drumPartLoading ? "生成并导入中…" : "生成曲面 SLDPRT 并导入当前装配体"}
          </button>
        </div>
      ) : null}
      {drumDistanceError ? (
        <div className="header-panel" style={{ marginBottom: 12, fontSize: 13, borderLeft: "4px solid #f53f3f" }}>
          <strong>计算失败</strong>
          <div style={{ marginTop: 6 }}>{drumDistanceError}</div>
        </div>
      ) : null}
      {drumPartResult ? (
        <div className="header-panel" style={{ marginBottom: 12, fontSize: 13, borderLeft: `4px solid ${drumPartResult.success ? "#00b42a" : "#f53f3f"}` }}>
          <strong>{drumPartResult.success ? "生成并导入成功" : "生成并导入失败"}</strong>
          <div style={{ marginTop: 6, whiteSpace: "pre-wrap" }}>{drumPartResult.message}</div>
        </div>
      ) : null}

      <h2 style={{ margin: "20px 0 12px", fontSize: 16 }}>滚筒垂直电机位置 h 计算（弦长模型）</h2>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-end", marginBottom: 12 }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          中心距 a (mm)
          <input
            type="number"
            value={drumCenterDistance}
            onChange={(e) => setDrumCenterDistance(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 120 }}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          齿数 Z
          <input
            type="number"
            value={drumTeeth}
            onChange={(e) => setDrumTeeth(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 100 }}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          节数 N
          <input
            type="number"
            value={drumLinks}
            onChange={(e) => setDrumLinks(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 100 }}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          节距 p (mm)
          <input
            type="number"
            value={drumPitch}
            onChange={(e) => setDrumPitch(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 120 }}
          />
        </label>
        <button
          type="button"
          className="primary"
          onClick={() => void handleCalcDrumH()}
          style={{ padding: "6px 14px", borderRadius: 6, fontSize: 13 }}
        >
          计算 h
        </button>
      </div>
      {drumH !== null ? (
        <div
          className="header-panel"
          style={{
            marginBottom: 12,
            fontSize: 13,
            borderLeft: "4px solid #00b42a",
          }}
        >
          <strong>垂直高度 h</strong>
          <div style={{ marginTop: 6 }}>{drumH.toFixed(4)} mm</div>
        </div>
      ) : null}
      {drumError ? (
        <div
          className="header-panel"
          style={{
            marginBottom: 12,
            fontSize: 13,
            borderLeft: "4px solid #f53f3f",
          }}
        >
          <strong>计算失败</strong>
          <div style={{ marginTop: 6 }}>{drumError}</div>
        </div>
      ) : null}

      <h2 style={{ margin: "0 0 12px", fontSize: 16 }}>固定梁设计计算</h2>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-end", marginBottom: 12 }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          零件关键字
          <input
            type="text"
            value={partKeyword}
            onChange={(e) => setPartKeyword(e.target.value)}
            placeholder="留空列出固定梁与链条护板"
            title="留空：下拉同时列出固定梁和链条护板，选中一个再应用。可只填「固定梁」或「链条护板」过滤"
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #e5e6eb", minWidth: 160 }}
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
        <button
          type="button"
          disabled={!result}
          onClick={handleClear}
          style={{ padding: "6px 14px", borderRadius: 6, fontSize: 13, border: "1px solid #e5e6eb", background: "#fff" }}
        >
          清空结果
        </button>
      </div>

      {result?.success && rows && rows.length > 0 ? (
        <div style={{ display: "flex", gap: 12, alignItems: "flex-end", marginBottom: 12 }}>
          {partCandidates.length > 0 ? (
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
              选择零件（固定梁/链条护板）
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
          {!applyResult.success && mappingOpen ? (
            <div style={{ marginTop: 6, color: "#86909c" }}>缺少尺寸（总长/离边/孔数/中心距 缺一不可），已打开下方 AI 尺寸映射；未选全 4 个尺寸前不会执行任何尺寸值修改。</div>
          ) : null}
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
          onApplied={(summary) => {
            setMappingOpen(false);
            setApplyResult({
              success: true,
              message: summary ?? "尺寸映射已应用并写入零件（通过 set_dimension_value）",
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
