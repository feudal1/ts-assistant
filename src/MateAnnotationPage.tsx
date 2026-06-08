import { useCallback, useEffect, useMemo, useState } from "react";
import type { SwCommandBridgeResult } from "./electronApiTypes";
import { getElectronApi, isElectron } from "./electronApi";
import {
  BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST,
  BRIDGE_ACTION_SAMPLE_ASSEMBLY_MATE_POINT_CLOUD_PREVIEW,
  MATE_ANNOTATION_RELATIVE_TO_APPDATA,
  resolveMateAnnotationLatestJsonPath,
} from "./mateAnnotationPaths";
import {
  collectMatePointCloudLayers,
} from "./mateAnnotationPointCloudVisual";
import MatePointCloudViewer from "./MatePointCloudViewer";
import type {
  AssemblyComponentPointCloudRow,
  MateAnnotationSnapshot,
  RegisteredMateEntityRow,
  RegisteredMateRow,
} from "./mateAnnotationTypes";
import { executeSolidWorksRegisteredCommand } from "./swCommandRegistry";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

function parseEntityPoints(raw: unknown): number[][] {
  if (!Array.isArray(raw)) return [];
  const out: number[][] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length < 3) continue;
    const x = Number(item[0]);
    const y = Number(item[1]);
    const z = Number(item[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    out.push([x, y, z]);
  }
  return out;
}

function normalizeEntity(raw: unknown): RegisteredMateEntityRow {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const points = parseEntityPoints(o.points);
  const pointCount =
    typeof o.pointCount === "number" && o.pointCount > 0
      ? o.pointCount
      : points.length;
  return {
    componentName: typeof o.componentName === "string" ? o.componentName : "",
    componentPath: typeof o.componentPath === "string" ? o.componentPath : "",
    entityType: typeof o.entityType === "string" ? o.entityType : "",
    recordMode: typeof o.recordMode === "string" ? o.recordMode : "",
    bodyName: typeof o.bodyName === "string" ? o.bodyName : "",
    faceIndex: typeof o.faceIndex === "number" ? o.faceIndex : 0,
    faceType: typeof o.faceType === "string" ? o.faceType : "",
    wlLabel: typeof o.wlLabel === "string" ? o.wlLabel : "",
    area: typeof o.area === "number" ? o.area : 0,
    pointCount,
    points: points.length > 0 ? points : undefined,
  };
}

function normalizeMateRow(raw: unknown): RegisteredMateRow {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const rawEntities = Array.isArray(o.entities) ? o.entities : [];
  return {
    mateName: typeof o.mateName === "string" ? o.mateName : "",
    mateType: typeof o.mateType === "string" ? o.mateType : "",
    alignment: typeof o.alignment === "string" ? o.alignment : "",
    mateValue: typeof o.mateValue === "number" ? o.mateValue : undefined,
    mateValueUnit: typeof o.mateValueUnit === "string" ? o.mateValueUnit : "",
    registeredAt: typeof o.registeredAt === "string" ? o.registeredAt : "",
    entities: rawEntities.map((e) => normalizeEntity(e)),
  };
}

function parseMateAnnotationFileJson(text: string): MateAnnotationSnapshot | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const root = parsed as Record<string, unknown>;
    const assemblies = Array.isArray(root.assemblies) ? root.assemblies : [];
    if (assemblies.length === 0) return null;

    let best: Record<string, unknown> | null = null;
    let bestUpdated = -1;
    for (const item of assemblies) {
      if (!item || typeof item !== "object") continue;
      const a = item as Record<string, unknown>;
      const updated = typeof a.updatedAt === "number" ? a.updatedAt : 0;
      const mates = Array.isArray(a.mates) ? a.mates : [];
      if (mates.length === 0) continue;
      if (updated >= bestUpdated) {
        bestUpdated = updated;
        best = a;
      }
    }
    if (!best) return null;

    const mates = (Array.isArray(best.mates) ? best.mates : []).map((m) =>
      normalizeMateRow(m),
    );
    return {
      assemblyPath: typeof best.assemblyPath === "string" ? best.assemblyPath : "",
      assemblyName: typeof best.assemblyName === "string" ? best.assemblyName : "",
      updatedAt: typeof best.updatedAt === "number" ? best.updatedAt : Date.now(),
      mates,
    };
  } catch {
    return null;
  }
}

function formatEntitySummary(ent: RegisteredMateEntityRow): string {
  if (ent.recordMode === "topology") {
    const wl = ent.wlLabel.trim() || ent.faceType.trim() || "—";
    return `拓扑 · ${ent.componentName} · WL=${wl} · 面#${ent.faceIndex}`;
  }
  if (ent.recordMode === "pointcloud") {
    return `点云 · ${ent.componentName} · ${ent.pointCount} 点`;
  }
  return `${ent.recordMode || "—"} · ${ent.componentName}`;
}

type DiskReadApi = {
  readTextFile: (path: string) => Promise<string>;
  getPath: (name: "appData") => Promise<string>;
};

async function readSnapshotFromDisk(
  api: DiskReadApi,
): Promise<MateAnnotationSnapshot | null> {
  try {
    const p = await resolveMateAnnotationLatestJsonPath(api);
    if (!p) return null;
    const text = await api.readTextFile(p);
    return parseMateAnnotationFileJson(text);
  } catch {
    return null;
  }
}

async function readSnapshotFromBridge(): Promise<MateAnnotationSnapshot | null> {
  if (!isSwBridgeAvailable()) return null;
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      { action: BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST },
      {},
    );
    if (!res.success || !Array.isArray(res.registeredMateRows)) {
      return null;
    }
    return {
      assemblyPath: res.assemblyPath ?? "",
      assemblyName: "",
      updatedAt:
        typeof res.mateAnnotationSnapshotUpdatedAt === "number"
          ? res.mateAnnotationSnapshotUpdatedAt
          : Date.now(),
      mates: (res.registeredMateRows ?? []).map((m) => normalizeMateRow(m)),
    };
  } catch {
    return null;
  }
}

function normalizeAssemblyComponentCloud(raw: unknown): AssemblyComponentPointCloudRow | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  const points = parseEntityPoints(o.points);
  return {
    componentName: typeof o.componentName === "string" ? o.componentName : "",
    componentPath: typeof o.componentPath === "string" ? o.componentPath : "",
    points: points.length > 0 ? points : undefined,
    isAnnotated: o.isAnnotated === true,
  };
}

async function sampleAssemblyPointCloudFromBridge(): Promise<AssemblyComponentPointCloudRow[]> {
  if (!isSwBridgeAvailable()) return [];
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      { action: BRIDGE_ACTION_SAMPLE_ASSEMBLY_MATE_POINT_CLOUD_PREVIEW },
      {},
    );
    if (!res.success || !Array.isArray(res.assemblyComponentPointClouds)) {
      return [];
    }
    return res.assemblyComponentPointClouds
      .map((row) => normalizeAssemblyComponentCloud(row))
      .filter((row): row is AssemblyComponentPointCloudRow => row != null);
  } catch {
    return [];
  }
}

export default function MateAnnotationPage() {
  const [mates, setMates] = useState<RegisteredMateRow[]>([]);
  const [assemblyPath, setAssemblyPath] = useState("");
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [bridgeHint, setBridgeHint] = useState("尚未加载配合标注");
  const [loading, setLoading] = useState(false);
  const [expandedMate, setExpandedMate] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [assemblyComponentClouds, setAssemblyComponentClouds] = useState<
    AssemblyComponentPointCloudRow[]
  >([]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const loadAssemblyPointCloudPreview = useCallback(async () => {
    const clouds = await sampleAssemblyPointCloudFromBridge();
    setAssemblyComponentClouds(clouds);
    return clouds;
  }, []);

  const loadMateListOnly = useCallback(async (): Promise<"disk" | "bridge" | "empty"> => {
    const api = getElectronApi();
    let fromDisk: MateAnnotationSnapshot | null = null;
    if (api?.readTextFile != null && api.getPath != null) {
      fromDisk = await readSnapshotFromDisk(api as DiskReadApi);
    }
    if (fromDisk && (fromDisk.mates?.length ?? 0) > 0) {
      setAssemblyPath(fromDisk.assemblyPath ?? "");
      setUpdatedAt(typeof fromDisk.updatedAt === "number" ? fromDisk.updatedAt : null);
      setMates(fromDisk.mates);
      return "disk";
    }

    const fromBridge = await readSnapshotFromBridge();
    if (fromBridge && (fromBridge.mates?.length ?? 0) > 0) {
      setAssemblyPath(fromBridge.assemblyPath ?? "");
      setUpdatedAt(typeof fromBridge.updatedAt === "number" ? fromBridge.updatedAt : null);
      setMates(fromBridge.mates);
      return "bridge";
    }

    setMates([]);
    setAssemblyPath("");
    setUpdatedAt(null);
    setAssemblyComponentClouds([]);
    setBridgeHint(
      "尚无配合标注：请在 SolidWorks 装配体特征树选中 Mate 后执行「标注配合」（命令 1059）",
    );
    return "empty";
  }, []);

  const hydrate = useCallback(async () => {
    const source = await loadMateListOnly();
    if (source === "empty") return;

    const listHint =
      source === "disk"
        ? `已从 ${MATE_ANNOTATION_RELATIVE_TO_APPDATA} 加载`
        : `已通过命令桥 ${BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST} 加载`;

    if (!isSwBridgeAvailable()) {
      setBridgeHint(`${listHint}（无 SW 桥，未采样点云）`);
      return;
    }

    const clouds = await loadAssemblyPointCloudPreview();
    if (clouds.length > 0) {
      setBridgeHint(
        `${listHint} · 整装配体 ${clouds.length} 零件点云（灰=未标注，彩色=已标注）`,
      );
      return;
    }

    setBridgeHint(`${listHint}（点云采样失败，请打开对应装配体）`);
  }, [loadAssemblyPointCloudPreview, loadMateListOnly]);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const refreshFromBridge = useCallback(async () => {
    setLoading(true);
    try {
      await hydrate();
    } finally {
      setLoading(false);
    }
  }, [hydrate]);

  const runRegisterCommand = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥，无法执行标注配合命令");
      return;
    }
    setLoading(true);
    try {
      const res = await executeSolidWorksRegisteredCommand("register_mate_annotation", {
        userInitiated: true,
      });
      if (!res.success) {
        showToast(res.message || "标注配合失败");
        return;
      }
      showToast(res.message || "已标注配合");
      await hydrate();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [hydrate, showToast]);

  const runRestoreCommand = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥，无法执行重建配合命令");
      return;
    }
    const ok = window.confirm(
      [
        "即将在 SolidWorks 中按 AppData 标注重建配合（点云找零件、WL 拓扑找面）。",
        "",
        "此操作会修改装配体配合，与「刷新列表」无关。是否继续？",
      ].join("\n"),
    );
    if (!ok) return;

    setLoading(true);
    try {
      const res = await executeSolidWorksRegisteredCommand("restore_mate_annotations", {
        userInitiated: true,
      });
      if (!res.success) {
        showToast(res.message || "重建配合失败");
        return;
      }
      showToast(res.message || "重建配合完成");
      await hydrate();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [hydrate, showToast]);

  const mateCountLabel = useMemo(() => `${mates.length} 个已注册配合`, [mates.length]);

  const hasPointCloudPreview = useMemo(
    () => collectMatePointCloudLayers(mates, assemblyComponentClouds).length > 0,
    [mates, assemblyComponentClouds],
  );

  const pointCloudLayerCount = useMemo(
    () => collectMatePointCloudLayers(mates, assemblyComponentClouds).length,
    [mates, assemblyComponentClouds],
  );

  const annotatedComponentCount = useMemo(
    () => assemblyComponentClouds.filter((c) => c.isAnnotated).length,
    [assemblyComponentClouds],
  );

  const updatedLabel = useMemo(() => {
    if (updatedAt == null) return "—";
    return new Date(updatedAt).toLocaleString();
  }, [updatedAt]);

  return (
    <div className="part-drawing-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">装配配合标注</h1>
          <p className="part-drawing-subtitle">
            查看当前装配体已注册的配合（面→WL 拓扑，边/点等→装配坐标点云）
          </p>
        </div>
        <div className="part-drawing-actions">
          <button
            type="button"
            className="part-drawing-btn"
            disabled={loading}
            title="读取 AppData JSON 并在 SolidWorks 中采样点云预览；不重建配合"
            onClick={() => void refreshFromBridge()}
          >
            {loading ? "刷新中…" : "刷新列表"}
          </button>
          <button
            type="button"
            className="part-drawing-btn part-drawing-btn--primary"
            disabled={loading}
            onClick={() => void runRegisterCommand()}
          >
            标注配合（SW）
          </button>
          <button
            type="button"
            className="part-drawing-btn"
            disabled={loading || mates.length === 0}
            title={
              mates.length === 0
                ? "请先标注配合或刷新列表加载 JSON"
                : "按点云/拓扑从 AppData 在 SW 中重建配合（需打开对应装配体；与刷新列表无关）"
            }
            onClick={() => void runRestoreCommand()}
          >
            重建配合（SW）
          </button>
        </div>
      </header>

      <div className="part-drawing-meta">
        <span>{mateCountLabel}</span>
        <span>更新时间：{updatedLabel}</span>
        {assemblyPath ? (
          <span className="part-drawing-meta-path" title={assemblyPath}>
            装配体：{assemblyPath}
          </span>
        ) : null}
      </div>

      <p className="part-drawing-bridge-hint">{bridgeHint}</p>

      {hasPointCloudPreview ? (
        <section className="mate-annotation-preview">
          <h2 className="mate-annotation-preview-title">
            点云预览
            <span className="mate-annotation-preview-meta">
              {assemblyComponentClouds.length > 0
                ? `${assemblyComponentClouds.length} 零件 · ${annotatedComponentCount} 已标注 · 可旋转`
                : `${pointCloudLayerCount} 组 · 可旋转 · 装配坐标 mm`}
            </span>
          </h2>
          <MatePointCloudViewer
            mates={mates}
            assemblyComponents={assemblyComponentClouds}
            hasFullAssembly={assemblyComponentClouds.length > 0}
          />
        </section>
      ) : mates.length > 0 ? (
        <p className="mate-annotation-preview-empty">
          请在 SolidWorks 中打开对应装配体并连接插件后点「刷新列表」，以采样整装配体点云（灰点=未标注，彩色=已标注零件）；不会重建配合。
        </p>
      ) : null}

      {mates.length === 0 ? (
        <div className="part-drawing-empty">
          <p>暂无已注册配合。</p>
          <p>
            在 SolidWorks 中打开已保存装配体 → 特征树选中一个或多个 Mate → 执行插件命令
            <code> 标注配合 </code>
            或点击上方「标注配合（SW）」。
          </p>
          <p>
            数据落盘：
            <code> %AppData%\{MATE_ANNOTATION_RELATIVE_TO_APPDATA}</code>
          </p>
        </div>
      ) : (
        <div className="mate-annotation-list">
          {mates.map((mate) => {
            const key = mate.mateName || mate.mateType;
            const expanded = expandedMate === key;
            const valueText =
              mate.mateValue != null && mate.mateValueUnit
                ? ` · ${mate.mateValue}${mate.mateValueUnit}`
                : "";
            return (
              <article key={key} className="mate-annotation-card">
                <button
                  type="button"
                  className="mate-annotation-card-head"
                  onClick={() => setExpandedMate(expanded ? null : key)}
                >
                  <span className="mate-annotation-name">{mate.mateName || "（未命名）"}</span>
                  <span className="mate-annotation-type">
                    {mate.mateType}
                    {valueText}
                  </span>
                  <span className="mate-annotation-align">{mate.alignment}</span>
                  <span className="mate-annotation-entity-count">{mate.entities.length} 实体</span>
                </button>
                {expanded ? (
                  <ul className="mate-annotation-entities">
                    {mate.entities.map((ent, idx) => (
                      <li key={`${key}-${idx}`}>{formatEntitySummary(ent)}</li>
                    ))}
                  </ul>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      {toast ? <div className="part-drawing-toast">{toast}</div> : null}

      {!isElectron() ? (
        <p className="part-drawing-footnote">
          浏览器模式可通过命令桥{" "}
          <code>action: &quot;{BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST}&quot;</code>{" "}
          读取与 Electron 同源的 JSON。
        </p>
      ) : null}
    </div>
  );
}
