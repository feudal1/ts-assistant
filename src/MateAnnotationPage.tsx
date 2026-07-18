import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SwCommandBridgeResult } from "./electronApiTypes";
import { getElectronApi, isElectron } from "./electronApi";
import {
  BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST,
  BRIDGE_ACTION_SAMPLE_ASSEMBLY_MATE_POINT_CLOUD_PREVIEW,
  MATE_ANNOTATION_RELATIVE_TO_APPDATA,
} from "./mateAnnotationPaths";
import MatePointCloudViewer from "./MatePointCloudViewer";
import type {
  AssemblyComponentPointCloudRow,
} from "./mateAnnotationTypes";
import {
  loadMateAnnotationLibrary,
  type DiskApi,
} from "./mateAnnotationStorage";
import { executeSolidWorksRegisteredCommand } from "./swCommandRegistry";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

const REGISTER_TOPOLOGY_PART_COMMAND = "register_topology_part_menu";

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

function parseNumber3Array(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: number[] = [];
  for (const v of raw) {
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n)) return undefined;
    out.push(n);
  }
  return out.length === 3 ? out : undefined;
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
    topologyRegistered: o.topologyRegistered === true,
    partCategoryType: typeof o.partCategoryType === "string" ? o.partCategoryType.trim() : "",
    partBBoxMin: parseNumber3Array(o.partBBoxMin),
    partBBoxMax: parseNumber3Array(o.partBBoxMax),
    assemblyBBoxMin: parseNumber3Array(o.assemblyBBoxMin),
    assemblyBBoxMax: parseNumber3Array(o.assemblyBBoxMax),
  };
}

function getDiskApi(): (DiskApi & { writeTextFile: (path: string, content: string) => Promise<void> }) | null {
  const api = getElectronApi();
  if (api?.readTextFile != null && api.writeTextFile != null && api.getPath != null) {
    return api as DiskApi & { writeTextFile: (path: string, content: string) => Promise<void> };
  }
  return null;
}

export default function MateAnnotationPage() {
  const [bridgeHint, setBridgeHint] = useState("尚未加载点云");
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [assemblyComponentClouds, setAssemblyComponentClouds] = useState<
    AssemblyComponentPointCloudRow[]
  >([]);
  const hydratingPromiseRef = useRef<Promise<void> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const loadAssemblyPointCloudPreview = useCallback(async (templateId: string, userInitiated = false): Promise<{ clouds: AssemblyComponentPointCloudRow[]; message?: string }> => {
    console.log("[MateAnnotationPage] loadAssemblyPointCloudPreview called, templateId:", templateId, "userInitiated:", userInitiated);
    if (!isSwBridgeAvailable()) {
      console.log("[MateAnnotationPage] SW bridge not available in loadAssemblyPointCloudPreview");
      setAssemblyComponentClouds([]);
      return { clouds: [] };
    }
    try {
      const res: SwCommandBridgeResult = await swBridgeRequest(
        {
          action: BRIDGE_ACTION_SAMPLE_ASSEMBLY_MATE_POINT_CLOUD_PREVIEW,
          ...(templateId.trim() ? { templateId: templateId.trim() } : {}),
        },
        { userInitiated },
      );
      console.log("[MateAnnotationPage] swBridgeRequest response:", { success: res.success, hasData: !!res.assemblyComponentPointClouds, message: res.message });

      // 如果锁卡住了，自动重置并重试
      if (!res.success && res.message?.includes("点云采样正在执行中")) {
        console.log("[MateAnnotationPage] Sampling lock stuck, resetting and retrying...");
        await swBridgeRequest({ action: "reset_point_cloud_sampling_lock" }, {});
        // 重试一次
        const retryRes: SwCommandBridgeResult = await swBridgeRequest(
          {
            action: BRIDGE_ACTION_SAMPLE_ASSEMBLY_MATE_POINT_CLOUD_PREVIEW,
            ...(templateId.trim() ? { templateId: templateId.trim() } : {}),
          },
          { userInitiated },
        );
        console.log("[MateAnnotationPage] Retry response:", { success: retryRes.success, hasData: !!retryRes.assemblyComponentPointClouds, message: retryRes.message });
        if (!retryRes.success || !Array.isArray(retryRes.assemblyComponentPointClouds)) {
          setAssemblyComponentClouds([]);
          return { clouds: [], message: retryRes.message || undefined };
        }
        const clouds = retryRes.assemblyComponentPointClouds
          .map((row) => normalizeAssemblyComponentCloud(row))
          .filter((row): row is AssemblyComponentPointCloudRow => row != null);
        console.log("[MateAnnotationPage] Normalized clouds after retry:", clouds.length);
        setAssemblyComponentClouds(clouds);
        return { clouds };
      }

      if (!res.success || !Array.isArray(res.assemblyComponentPointClouds)) {
        setAssemblyComponentClouds([]);
        return { clouds: [], message: res.message || undefined };
      }
      const clouds = res.assemblyComponentPointClouds
        .map((row) => normalizeAssemblyComponentCloud(row))
        .filter((row): row is AssemblyComponentPointCloudRow => row != null);
      console.log("[MateAnnotationPage] Normalized clouds:", clouds.length);
      setAssemblyComponentClouds(clouds);
      return { clouds };
    } catch (err) {
      console.error("[MateAnnotationPage] loadAssemblyPointCloudPreview error:", err);
      setAssemblyComponentClouds([]);
      return { clouds: [], message: err instanceof Error ? err.message : String(err) };
    }
  }, []);

  const hydrate = useCallback(async (userInitiated = false) => {
    console.log("[MateAnnotationPage] hydrate called, userInitiated:", userInitiated);
    const diskApi = getDiskApi();
    const library = await loadMateAnnotationLibrary(diskApi);

    const listHint = diskApi
      ? `已从 ${MATE_ANNOTATION_RELATIVE_TO_APPDATA} 加载`
      : `已通过命令桥 ${BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST} 加载`;

    if (!isSwBridgeAvailable()) {
      console.log("[MateAnnotationPage] SW bridge not available");
      setBridgeHint(`${listHint}（无 SW 桥，未采样点云）`);
      return;
    }

    setBridgeHint(`${listHint} · 正在采样点云…（大装配体可能需要数分钟）`);
    try {
      const { clouds, message } = await loadAssemblyPointCloudPreview(library.selectedTemplateId, userInitiated);
      console.log("[MateAnnotationPage] loadAssemblyPointCloudPreview returned:", { cloudsCount: clouds.length, message });
      if (clouds.length > 0) {
        setBridgeHint(
          `${listHint} · 当前装配体 ${clouds.length} 零件点云（灰=未入库 · 彩色=已入库）`,
        );
        return;
      }

      if (message) {
        setBridgeHint(`${listHint}（${message}）`);
      } else {
        setBridgeHint(
          `${listHint}（点云采样失败，请在 SolidWorks 中打开目标装配体）`,
        );
      }
    } catch (err) {
      console.error("[MateAnnotationPage] hydrate error:", err);
      setBridgeHint(
        `${listHint}（点云采样异常: ${err instanceof Error ? err.message : String(err)}）`,
      );
    }
  }, [loadAssemblyPointCloudPreview]);

  useEffect(() => {
    const p = hydrate();
    hydratingPromiseRef.current = p;
    p.finally(() => { if (hydratingPromiseRef.current === p) hydratingPromiseRef.current = null; });
  }, [hydrate]);

  const refreshFromBridge = useCallback(async () => {
    console.log("[MateAnnotationPage] refreshFromBridge called");
    // 如果上一次 hydrate 还在进行，等待它结束后再重新触发
    if (hydratingPromiseRef.current) {
      try { await hydratingPromiseRef.current; } catch { /* ignore */ }
    }
    setLoading(true);
    try {
      const p = hydrate(true);
      hydratingPromiseRef.current = p;
      await p;
    } finally {
      hydratingPromiseRef.current = null;
      setLoading(false);
    }
  }, [hydrate]);

  const runRegisterTopologyPart = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥，无法执行注册拓扑");
      return;
    }
    setLoading(true);
    try {
      const res = await executeSolidWorksRegisteredCommand(REGISTER_TOPOLOGY_PART_COMMAND, {
        userInitiated: true,
      });
      showToast(res.message || (res.success ? "注册拓扑完成" : "注册拓扑失败"));
      if (res.success) {
        await hydrate();
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [hydrate, showToast]);

  const inDbComponentCount = useMemo(
    () => assemblyComponentClouds.filter((c) => c.topologyRegistered).length,
    [assemblyComponentClouds],
  );

  const notInDbComponentCount = useMemo(
    () => assemblyComponentClouds.filter((c) => !c.topologyRegistered).length,
    [assemblyComponentClouds],
  );

  return (
    <div className="part-drawing-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">装配体点云预览</h1>
          <p className="part-drawing-subtitle">
            直接显示当前装配体的零件点云；彩色=已入库，灰色=未入库
          </p>
        </div>
        <div className="part-drawing-actions">
          <button
            type="button"
            className="part-drawing-btn"
            disabled={loading}
            title="在当前打开的装配体中采样点云预览"
            onClick={() => void refreshFromBridge()}
          >
            {loading ? "加载中…" : "加载点云"}
          </button>
          <button
            type="button"
            className="part-drawing-btn"
            disabled={loading || !isSwBridgeAvailable()}
            title="在 SolidWorks 中选中零件（面/边/组件）后点击，弹出与右键相同的「注册拓扑零件」对话框"
            onClick={() => void runRegisterTopologyPart()}
          >
            注册拓扑（SW）
          </button>
        </div>
      </header>

      <p className="part-drawing-bridge-hint">{bridgeHint}</p>

      {assemblyComponentClouds.length > 0 ? (
        <section className="mate-annotation-preview">
          <h2 className="mate-annotation-preview-title">
            点云预览
            <span className="mate-annotation-preview-meta">
              {assemblyComponentClouds.length} 零件 · {inDbComponentCount} 已入库 · {notInDbComponentCount} 未入库 · 可旋转
            </span>
          </h2>
          <MatePointCloudViewer
            mates={[]}
            assemblyComponents={assemblyComponentClouds}
            hasFullAssembly
          />
        </section>
      ) : (
        <p className="mate-annotation-preview-empty">
          请在 SolidWorks 中打开装配体并连接插件后点「加载点云」。灰点=未入库，彩色=已入库。
        </p>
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
