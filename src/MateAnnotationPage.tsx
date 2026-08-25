import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SwCommandBridgeResult } from "./electronApiTypes";
import { getElectronApi, isElectron } from "./electronApi";
import {
  BRIDGE_ACTION_LIST_ASSEMBLY_MATES,
  BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST,
  BRIDGE_ACTION_RESTORE_MATE_ANNOTATIONS,
  BRIDGE_ACTION_SAMPLE_ASSEMBLY_MATE_POINT_CLOUD_PREVIEW,
  MATE_ANNOTATION_RELATIVE_TO_APPDATA,
} from "./mateAnnotationPaths";
import {
  assemblyMateNameSet,
  mateExistsInAssembly,
  sortMatesByExistence,
} from "./mateAnnotationExistence";
import MateExistenceViewer from "./MateExistenceViewer";
import MatePointCloudViewer from "./MatePointCloudViewer";
import type {
  AssemblyComponentPointCloudRow,
  AssemblyMateRow,
  MateAnnotationSnapshot,
} from "./mateAnnotationTypes";
import {
  loadMateAnnotationLibrary,
  loadMateAnnotationSnapshot,
  type DiskApi,
} from "./mateAnnotationStorage";
import { executeSolidWorksRegisteredCommand } from "./swCommandRegistry";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

const REGISTER_TOPOLOGY_PART_COMMAND = "register_topology_part_menu";
const REGISTER_MATE_COMMAND = "register_mate_annotation";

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

function getField(o: Record<string, unknown>, name: string): unknown {
  if (name in o) return o[name];
  const key = Object.keys(o).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? o[key] : undefined;
}

function normalizeAssemblyComponentCloud(raw: unknown): AssemblyComponentPointCloudRow | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  const points = parseEntityPoints(getField(o, "points"));
  return {
    componentName: typeof getField(o, "componentName") === "string" ? getField(o, "componentName") as string : "",
    componentPath: typeof getField(o, "componentPath") === "string" ? getField(o, "componentPath") as string : "",
    points: points.length > 0 ? points : undefined,
    isAnnotated: getField(o, "isAnnotated") === true,
    topologyRegistered: getField(o, "topologyRegistered") === true,
    partCategoryType: typeof getField(o, "partCategoryType") === "string" ? (getField(o, "partCategoryType") as string).trim() : "",
    partBBoxMin: parseNumber3Array(getField(o, "partBBoxMin")),
    partBBoxMax: parseNumber3Array(getField(o, "partBBoxMax")),
    assemblyBBoxMin: parseNumber3Array(getField(o, "assemblyBBoxMin")),
    assemblyBBoxMax: parseNumber3Array(getField(o, "assemblyBBoxMax")),
  };
}

function getDiskApi(): (DiskApi & { writeTextFile: (path: string, content: string) => Promise<void> }) | null {
  const api = getElectronApi();
  if (api?.readTextFile != null && api.writeTextFile != null && api.getPath != null) {
    return api as DiskApi & { writeTextFile: (path: string, content: string) => Promise<void> };
  }
  return null;
}

function normalizeAssemblyMateRow(raw: unknown): AssemblyMateRow | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  const mateName = typeof getField(o, "mateName") === "string" ? (getField(o, "mateName") as string) : "";
  if (!mateName.trim()) return null;
  return {
    mateName,
    mateType: typeof getField(o, "mateType") === "string" ? (getField(o, "mateType") as string) : "",
    alignment: typeof getField(o, "alignment") === "string" ? (getField(o, "alignment") as string) : "",
    suppressed: getField(o, "suppressed") === true,
    errorCode: typeof getField(o, "errorCode") === "number" ? (getField(o, "errorCode") as number) : 0,
    isError: getField(o, "isError") === true,
  };
}

export default function MateAnnotationPage() {
  const [bridgeHint, setBridgeHint] = useState("尚未加载点云");
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [assemblyComponentClouds, setAssemblyComponentClouds] = useState<
    AssemblyComponentPointCloudRow[]
  >([]);
  const [snapshot, setSnapshot] = useState<MateAnnotationSnapshot | null>(null);
  const [assemblyMates, setAssemblyMates] = useState<AssemblyMateRow[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [selectedMateName, setSelectedMateName] = useState("");
  const hydratingPromiseRef = useRef<Promise<void> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const reloadMateSnapshot = useCallback(async (templateId = "") => {
    const diskApi = getDiskApi();
    const library = await loadMateAnnotationLibrary(diskApi);
    const id = (templateId || library.selectedTemplateId || "").trim();
    setSelectedTemplateId(id);
    const snap = await loadMateAnnotationSnapshot(id, diskApi);
    setSnapshot(snap);
    const mates = snap?.mates ?? [];
    setSelectedMateName((prev) => {
      if (prev && mates.some((m) => m.mateName === prev)) return prev;
      return "";
    });
    return { library, snap };
  }, []);

  const loadAssemblyMates = useCallback(async (): Promise<AssemblyMateRow[]> => {
    if (!isSwBridgeAvailable()) {
      setAssemblyMates([]);
      return [];
    }
    try {
      const res: SwCommandBridgeResult = await swBridgeRequest({
        action: BRIDGE_ACTION_LIST_ASSEMBLY_MATES,
      });
      const rows = Array.isArray(res.assemblyMateRows)
        ? res.assemblyMateRows
            .map((row) => normalizeAssemblyMateRow(row))
            .filter((row): row is AssemblyMateRow => row != null)
        : [];
      setAssemblyMates(rows);
      return rows;
    } catch {
      setAssemblyMates([]);
      return [];
    }
  }, []);

  const loadAssemblyPointCloudPreview = useCallback(async (templateId: string, userInitiated = false): Promise<{ clouds: AssemblyComponentPointCloudRow[]; message?: string }> => {
    if (!isSwBridgeAvailable()) {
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

      if (!res.success && res.message?.includes("点云采样正在执行中")) {
        await swBridgeRequest({ action: "reset_point_cloud_sampling_lock" }, {});
        const retryRes: SwCommandBridgeResult = await swBridgeRequest(
          {
            action: BRIDGE_ACTION_SAMPLE_ASSEMBLY_MATE_POINT_CLOUD_PREVIEW,
            ...(templateId.trim() ? { templateId: templateId.trim() } : {}),
          },
          { userInitiated },
        );
        if (!retryRes.success || !Array.isArray(retryRes.assemblyComponentPointClouds)) {
          setAssemblyComponentClouds([]);
          return { clouds: [], message: retryRes.message || undefined };
        }
        const clouds = retryRes.assemblyComponentPointClouds
          .map((row) => normalizeAssemblyComponentCloud(row))
          .filter((row): row is AssemblyComponentPointCloudRow => row != null);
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
      setAssemblyComponentClouds(clouds);
      return { clouds };
    } catch (err) {
      setAssemblyComponentClouds([]);
      return { clouds: [], message: err instanceof Error ? err.message : String(err) };
    }
  }, []);

  const hydrate = useCallback(async (userInitiated = false) => {
    const diskApi = getDiskApi();
    const { library, snap } = await reloadMateSnapshot();

    const mateCount = snap?.mates?.length ?? 0;
    const listHint = diskApi
      ? `已从 ${MATE_ANNOTATION_RELATIVE_TO_APPDATA} 加载（${mateCount} 条配合）`
      : `已通过命令桥 ${BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST} 加载（${mateCount} 条配合）`;

    if (!isSwBridgeAvailable()) {
      setBridgeHint(`${listHint}（无 SW 桥，未采样点云）`);
      return;
    }

    setBridgeHint(`${listHint} · 正在对照装配体配合并采样点云…（大装配体可能需要数分钟）`);
    try {
      const [, cloudResult] = await Promise.all([
        loadAssemblyMates(),
        loadAssemblyPointCloudPreview(library.selectedTemplateId, userInitiated),
      ]);
      const { clouds, message } = cloudResult;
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
      setBridgeHint(
        `${listHint}（点云采样异常: ${err instanceof Error ? err.message : String(err)}）`,
      );
    }
  }, [loadAssemblyMates, loadAssemblyPointCloudPreview, reloadMateSnapshot]);

  useEffect(() => {
    const p = hydrate();
    hydratingPromiseRef.current = p;
    // finally() 返回的 Promise 仍会在原始请求失败时 rejected；显式 catch，
    // 避免初始化失败只出现在控制台而界面没有任何反馈。
    void p
      .catch((err) => {
        setBridgeHint(`点云采样异常: ${err instanceof Error ? err.message : String(err)}`);
      })
      .finally(() => {
        if (hydratingPromiseRef.current === p) hydratingPromiseRef.current = null;
      });
  }, [hydrate]);

  const refreshFromBridge = useCallback(async () => {
    // 先更新 UI，再等待页面初始化时已经发出的采样请求；否则大装配体
    // 采样期间点击按钮完全没有可见反馈，会被误认为按钮失效。
    setLoading(true);
    setBridgeHint("正在等待当前点云采样完成…");
    if (hydratingPromiseRef.current) {
      try { await hydratingPromiseRef.current; } catch { /* ignore */ }
    }
    try {
      const p = hydrate(true);
      hydratingPromiseRef.current = p;
      await p;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setBridgeHint(`点云采样异常: ${message}`);
      showToast(`加载点云失败：${message}`);
    } finally {
      hydratingPromiseRef.current = null;
      setLoading(false);
    }
  }, [hydrate, showToast]);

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
        await hydrate(true);
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [hydrate, showToast]);

  const runRecordMate = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥，无法记录配合");
      return;
    }
    setLoading(true);
    try {
      const res = await executeSolidWorksRegisteredCommand(REGISTER_MATE_COMMAND, {
        userInitiated: true,
        ...(selectedTemplateId ? { templateId: selectedTemplateId } : {}),
      });
      showToast(res.message || (res.success ? "已记录配合" : "记录配合失败"));
      if (res.success) {
        await reloadMateSnapshot(selectedTemplateId);
        await loadAssemblyMates();
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [loadAssemblyMates, reloadMateSnapshot, selectedTemplateId, showToast]);

  const runGenerateMate = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥，无法生成配合");
      return;
    }
    const mateName = selectedMateName.trim();
    if (!mateName) {
      showToast("请先选择一条尚未存在于装配体的记录配合");
      return;
    }
    if (mateExistsInAssembly(mateName, assemblyMateNameSet(assemblyMates))) {
      showToast("该配合已存在于装配体，不能再次生成");
      return;
    }
    setLoading(true);
    try {
      const res = await swBridgeRequest(
        {
          action: BRIDGE_ACTION_RESTORE_MATE_ANNOTATIONS,
          ...(selectedTemplateId ? { templateId: selectedTemplateId } : {}),
          mateNames: [mateName],
        },
        { userInitiated: true },
      );
      showToast(
        res.success
          ? `已生成配合：${mateName}`
          : res.message || "生成配合失败",
      );
      if (res.success) {
        await loadAssemblyMates();
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [assemblyMates, loadAssemblyMates, selectedMateName, selectedTemplateId, showToast]);

  const mates = snapshot?.mates ?? [];
  const existingNames = useMemo(() => assemblyMateNameSet(assemblyMates), [assemblyMates]);
  const { missing: missingMates, existing: existingMates } = useMemo(
    () => sortMatesByExistence(mates, existingNames),
    [mates, existingNames],
  );

  const missingKey = missingMates.map((m) => m.mateName).join("\n");
  useEffect(() => {
    const names = missingKey ? missingKey.split("\n") : [];
    setSelectedMateName((prev) => {
      if (prev && names.includes(prev)) return prev;
      return names[0] ?? "";
    });
  }, [missingKey]);

  const selectedMateExists = mateExistsInAssembly(selectedMateName, existingNames);
  const canGenerateSelected =
    Boolean(selectedMateName) && !selectedMateExists && isSwBridgeAvailable() && !loading;

  const inDbComponentCount = useMemo(
    () => assemblyComponentClouds.filter((c) => c.topologyRegistered).length,
    [assemblyComponentClouds],
  );

  const notInDbComponentCount = useMemo(
    () => assemblyComponentClouds.filter((c) => !c.topologyRegistered).length,
    [assemblyComponentClouds],
  );

  return (
    <div className="part-drawing-page mate-annotation-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">配合模板</h1>
          <p className="part-drawing-subtitle">
            在 SolidWorks 特征树选中配合后点「记录配合」（面→WL 拓扑，边/点→零件坐标系点云）；
            右下对照图：橙色未生成可点选后「生成配合」，灰色已存在不可点。零件名在对照图下方列表。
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

      <div className="mate-annotation-work">
        <div className="mate-annotation-preview-grid">
          {assemblyComponentClouds.length > 0 ? (
            <section className="mate-annotation-preview">
              <h2 className="mate-annotation-preview-title">
                点云预览
                <span className="mate-annotation-preview-meta">
                  {assemblyComponentClouds.length} 零件 · {inDbComponentCount} 已入库 · {notInDbComponentCount} 未入库
                </span>
              </h2>
              <MatePointCloudViewer
                mates={mates}
                assemblyComponents={assemblyComponentClouds}
                hasFullAssembly
              />
            </section>
          ) : (
            <p className="mate-annotation-preview-empty">
              请在 SolidWorks 中打开装配体并连接插件后点「加载点云」。灰点=未入库，彩色=已入库。
            </p>
          )}

          <section className="mate-annotation-preview">
            <h2 className="mate-annotation-preview-title">
              <span>
                记录配合对照
                <span className="mate-annotation-preview-meta">
                  {missingMates.length} 未生成 · {existingMates.length} 已存在
                  {assemblyMates.length > 0 ? ` · 装配体 ${assemblyMates.length} 条配合` : ""}
                </span>
              </span>
              <span className="mate-annotation-preview-actions">
                <button
                  type="button"
                  className="part-drawing-btn part-drawing-btn--primary"
                  disabled={loading || !isSwBridgeAvailable()}
                  title="请先在 SolidWorks 装配体特征树中选中一个（或多个）配合特征，再点击记录"
                  onClick={() => void runRecordMate()}
                >
                  记录配合
                </button>
                <button
                  type="button"
                  className="part-drawing-btn part-drawing-btn--primary"
                  disabled={!canGenerateSelected}
                  title={
                    selectedMateExists
                      ? "该配合已存在于装配体，不能再次生成"
                      : "在当前打开的目标装配体中，按所选配合的拓扑/点云信息重建该配合"
                  }
                  onClick={() => void runGenerateMate()}
                >
                  生成配合
                </button>
              </span>
            </h2>
            {mates.length > 0 ? (
              <MateExistenceViewer
                mates={mates}
                assemblyComponents={assemblyComponentClouds}
                existingMateNames={existingNames}
                selectedMateName={selectedMateName}
                onSelectMissingMate={setSelectedMateName}
              />
            ) : (
              <p className="mate-annotation-preview-empty">记录配合后，这里会画出哪些已在装配体中、哪些还可以生成。</p>
            )}
          </section>
        </div>
      </div>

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
