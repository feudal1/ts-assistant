import { useCallback, useEffect, useMemo, useState } from "react";
import type { SwCommandBridgeResult } from "./electronApiTypes";
import { getElectronApi, isElectron } from "./electronApi";
import {
  BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST,
  BRIDGE_ACTION_SAMPLE_ASSEMBLY_MATE_POINT_CLOUD_PREVIEW,
  MATE_ANNOTATION_RELATIVE_TO_APPDATA,
} from "./mateAnnotationPaths";
import {
  collectMatePointCloudLayers,
} from "./mateAnnotationPointCloudVisual";
import MatePointCloudViewer from "./MatePointCloudViewer";
import type {
  AssemblyComponentPointCloudRow,
  MateAnnotationSnapshot,
  MateTemplateRow,
  RegisteredMateEntityRow,
  RegisteredMateRow,
} from "./mateAnnotationTypes";
import {
  createMateAnnotationTemplate,
  deleteMateAnnotationTemplate,
  deleteMateAnnotations,
  loadMateAnnotationLibrary,
  loadMateAnnotationSnapshot,
  renameMateAnnotationTemplate,
  selectMateAnnotationTemplate,
  type DiskApi,
} from "./mateAnnotationStorage";
import { executeSolidWorksRegisteredCommand } from "./swCommandRegistry";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

const REGISTER_TOPOLOGY_PART_COMMAND = "register_topology_part_menu";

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
  };
}

function getDiskApi(): (DiskApi & { writeTextFile: (path: string, content: string) => Promise<void> }) | null {
  const api = getElectronApi();
  if (api?.readTextFile != null && api.writeTextFile != null && api.getPath != null) {
    return api as DiskApi & { writeTextFile: (path: string, content: string) => Promise<void> };
  }
  return null;
}

function applySnapshotToState(
  snapshot: MateAnnotationSnapshot | null,
  setters: {
    setMates: (mates: RegisteredMateRow[]) => void;
    setTemplateId: (id: string) => void;
    setTemplateName: (name: string) => void;
    setAssemblyPath: (path: string) => void;
    setUpdatedAt: (at: number | null) => void;
  },
) {
  if (!snapshot) {
    setters.setMates([]);
    setters.setAssemblyPath("");
    setters.setUpdatedAt(null);
    return;
  }
  setters.setTemplateId(snapshot.templateId);
  setters.setTemplateName(snapshot.templateName);
  setters.setAssemblyPath(snapshot.assemblyPath ?? "");
  setters.setUpdatedAt(typeof snapshot.updatedAt === "number" ? snapshot.updatedAt : null);
  setters.setMates(snapshot.mates ?? []);
}

export default function MateAnnotationPage() {
  const [templates, setTemplates] = useState<MateTemplateRow[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [mates, setMates] = useState<RegisteredMateRow[]>([]);
  const [assemblyPath, setAssemblyPath] = useState("");
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [bridgeHint, setBridgeHint] = useState("尚未加载配合模板");
  const [loading, setLoading] = useState(false);
  const [expandedMate, setExpandedMate] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [assemblyComponentClouds, setAssemblyComponentClouds] = useState<
    AssemblyComponentPointCloudRow[]
  >([]);
  /** Electron 下 window.prompt 不可靠；用页内输入代替 */
  const [templateNameDialog, setTemplateNameDialog] = useState<null | "create" | "rename">(
    null,
  );
  const [templateNameDraft, setTemplateNameDraft] = useState("");

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const loadAssemblyPointCloudPreview = useCallback(async (templateId: string) => {
    if (!isSwBridgeAvailable()) {
      setAssemblyComponentClouds([]);
      return [];
    }
    try {
      const res: SwCommandBridgeResult = await swBridgeRequest(
        {
          action: BRIDGE_ACTION_SAMPLE_ASSEMBLY_MATE_POINT_CLOUD_PREVIEW,
          ...(templateId.trim() ? { templateId: templateId.trim() } : {}),
        },
        {},
      );
      if (!res.success || !Array.isArray(res.assemblyComponentPointClouds)) {
        setAssemblyComponentClouds([]);
        return [];
      }
      const clouds = res.assemblyComponentPointClouds
        .map((row) => normalizeAssemblyComponentCloud(row))
        .filter((row): row is AssemblyComponentPointCloudRow => row != null);
      setAssemblyComponentClouds(clouds);
      return clouds;
    } catch {
      setAssemblyComponentClouds([]);
      return [];
    }
  }, []);

  const hydrate = useCallback(async () => {
    const diskApi = getDiskApi();
    const library = await loadMateAnnotationLibrary(diskApi);
    setTemplates(library.templates);
    setSelectedTemplateId(library.selectedTemplateId);

    const snapshot = library.selectedTemplateId
      ? await loadMateAnnotationSnapshot(library.selectedTemplateId, diskApi)
      : null;

    applySnapshotToState(snapshot, {
      setMates,
      setTemplateId: setSelectedTemplateId,
      setTemplateName,
      setAssemblyPath,
      setUpdatedAt,
    });

    if (library.templates.length === 0) {
      setBridgeHint(
        "尚无配合模板：请新建模板，或在源装配体特征树选中 Mate 后执行「标注配合」",
      );
      setAssemblyComponentClouds([]);
      return;
    }

    const listHint = diskApi
      ? `已从 ${MATE_ANNOTATION_RELATIVE_TO_APPDATA} 加载`
      : `已通过命令桥 ${BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST} 加载`;

    if (!isSwBridgeAvailable()) {
      setBridgeHint(`${listHint} · 模板「${snapshot?.templateName || "—"}」（无 SW 桥，未采样点云）`);
      return;
    }

    const clouds = await loadAssemblyPointCloudPreview(library.selectedTemplateId);
    if (clouds.length > 0) {
      setBridgeHint(
        `${listHint} · 模板「${snapshot?.templateName || "—"}」· 当前装配体 ${clouds.length} 零件点云（灰=未绑定功能构件 · 白=已绑定无配合 · 彩色=配合命中）`,
      );
      return;
    }

    setBridgeHint(
      `${listHint} · 模板「${snapshot?.templateName || "—"}」（点云采样失败，请在 SolidWorks 中打开目标装配体）`,
    );
  }, [loadAssemblyPointCloudPreview]);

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

  const handleSelectTemplate = useCallback(
    async (templateId: string) => {
      if (!templateId || templateId === selectedTemplateId) return;
      setLoading(true);
      try {
        const diskApi = getDiskApi();
        const res = await selectMateAnnotationTemplate(templateId, diskApi);
        if (!res.success) {
          showToast(res.message || "选择模板失败");
          return;
        }
        if (res.library) {
          setTemplates(res.library.templates);
          setSelectedTemplateId(res.library.selectedTemplateId);
        }
        applySnapshotToState(res.snapshot ?? null, {
          setMates,
          setTemplateId: setSelectedTemplateId,
          setTemplateName,
          setAssemblyPath,
          setUpdatedAt,
        });
        await loadAssemblyPointCloudPreview(templateId);
        showToast(res.message || "已切换模板");
      } finally {
        setLoading(false);
      }
    },
    [loadAssemblyPointCloudPreview, selectedTemplateId, showToast],
  );

  const openCreateTemplateDialog = useCallback(() => {
    setTemplateNameDraft(`配合模板 ${new Date().toLocaleString()}`);
    setTemplateNameDialog("create");
  }, []);

  const openRenameTemplateDialog = useCallback(() => {
    if (!selectedTemplateId) {
      showToast("请先选择模板");
      return;
    }
    setTemplateNameDraft(templateName || "");
    setTemplateNameDialog("rename");
  }, [selectedTemplateId, showToast, templateName]);

  const cancelTemplateNameDialog = useCallback(() => {
    setTemplateNameDialog(null);
  }, []);

  const commitTemplateNameDialog = useCallback(async () => {
    const trimmed = templateNameDraft.trim();
    if (!trimmed) {
      showToast("模板名称不能为空");
      return;
    }
    const mode = templateNameDialog;
    if (!mode) return;

    setLoading(true);
    try {
      if (mode === "create") {
        const res = await createMateAnnotationTemplate(trimmed, getDiskApi());
        if (!res.success) {
          showToast(res.message || "新建模板失败");
          return;
        }
        if (res.library) {
          setTemplates(res.library.templates);
          setSelectedTemplateId(res.library.selectedTemplateId);
        }
        applySnapshotToState(res.snapshot ?? null, {
          setMates,
          setTemplateId: setSelectedTemplateId,
          setTemplateName,
          setAssemblyPath,
          setUpdatedAt,
        });
        setAssemblyComponentClouds([]);
        showToast(res.message || "已新建模板");
      } else {
        if (!selectedTemplateId) {
          showToast("请先选择模板");
          return;
        }
        const res = await renameMateAnnotationTemplate(
          selectedTemplateId,
          trimmed,
          getDiskApi(),
        );
        if (!res.success) {
          showToast(res.message || "重命名失败");
          return;
        }
        if (res.library) setTemplates(res.library.templates);
        setTemplateName(trimmed);
        showToast(res.message || "已重命名模板");
      }
      setTemplateNameDialog(null);
    } finally {
      setLoading(false);
    }
  }, [selectedTemplateId, showToast, templateNameDialog, templateNameDraft]);

  const handleRenameTemplate = openRenameTemplateDialog;
  const handleCreateTemplate = openCreateTemplateDialog;

  const handleDeleteTemplate = useCallback(async () => {
    if (!selectedTemplateId) {
      showToast("请先选择模板");
      return;
    }
    const current = templates.find((t) => t.id === selectedTemplateId);
    const ok = window.confirm(
      [
        `确定删除模板「${current?.templateName || templateName || selectedTemplateId}」？`,
        "",
        "将删除该模板下的全部配合记录，不会修改 SolidWorks 装配体里的配合。",
      ].join("\n"),
    );
    if (!ok) return;

    setLoading(true);
    try {
      const res = await deleteMateAnnotationTemplate(selectedTemplateId, getDiskApi());
      if (!res.success) {
        showToast(res.message || "删除模板失败");
        return;
      }
      if (res.library) {
        setTemplates(res.library.templates);
        setSelectedTemplateId(res.library.selectedTemplateId);
      }
      applySnapshotToState(res.snapshot ?? null, {
        setMates,
        setTemplateId: setSelectedTemplateId,
        setTemplateName,
        setAssemblyPath,
        setUpdatedAt,
      });
      setExpandedMate(null);
      await loadAssemblyPointCloudPreview(res.library?.selectedTemplateId ?? "");
      showToast(res.message || "已删除模板");
    } finally {
      setLoading(false);
    }
  }, [
    loadAssemblyPointCloudPreview,
    selectedTemplateId,
    showToast,
    templateName,
    templates,
  ]);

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

  const runRegisterCommand = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥，无法执行标注配合命令");
      return;
    }
    setLoading(true);
    try {
      const res = await executeSolidWorksRegisteredCommand("register_mate_annotation", {
        userInitiated: true,
        templateId: selectedTemplateId || undefined,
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
  }, [hydrate, selectedTemplateId, showToast]);

  const runRestoreCommand = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥，无法执行重建配合命令");
      return;
    }
    if (!selectedTemplateId && mates.length === 0) {
      showToast("请先选择或创建配合模板");
      return;
    }
    setLoading(true);
    try {
      const res = await executeSolidWorksRegisteredCommand("restore_mate_annotations", {
        userInitiated: true,
        templateId: selectedTemplateId || undefined,
      });
      if (!res.success) {
        showToast(res.message || "重建配合失败");
        return;
      }
      showToast(res.message || "重建配合完成");
      await loadAssemblyPointCloudPreview(selectedTemplateId);
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [loadAssemblyPointCloudPreview, mates.length, selectedTemplateId, showToast]);

  const runDeleteMate = useCallback(
    async (mateName: string) => {
      const trimmed = mateName.trim();
      if (!trimmed) return;

      const ok = window.confirm(
        [
          `确定从模板「${templateName || "—"}」删除配合「${trimmed}」？`,
          "",
          "仅删除 AppData JSON 中的模板记录，不会修改 SolidWorks 装配体里的配合。",
        ].join("\n"),
      );
      if (!ok) return;

      setLoading(true);
      try {
        const res = await deleteMateAnnotations(selectedTemplateId, [trimmed], getDiskApi());
        if (!res.success) {
          showToast(res.message || "删除失败");
          return;
        }

        setMates((prev) => prev.filter((m) => (m.mateName ?? "").trim() !== trimmed));
        setUpdatedAt(Date.now());
        setTemplates((prev) =>
          prev.map((t) =>
            t.id === selectedTemplateId
              ? { ...t, mateCount: Math.max(0, t.mateCount - res.removedCount), updatedAt: Date.now() }
              : t,
          ),
        );
        if (expandedMate === trimmed) {
          setExpandedMate(null);
        }
        showToast(res.message || "已删除配合");
        await loadAssemblyPointCloudPreview(selectedTemplateId);
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    },
    [
      expandedMate,
      loadAssemblyPointCloudPreview,
      selectedTemplateId,
      showToast,
      templateName,
    ],
  );

  const mateCountLabel = useMemo(() => `${mates.length} 个配合`, [mates.length]);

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

  const functionalOnlyComponentCount = useMemo(
    () =>
      assemblyComponentClouds.filter((c) => c.topologyRegistered && !c.isAnnotated).length,
    [assemblyComponentClouds],
  );

  const updatedLabel = useMemo(() => {
    if (updatedAt == null) return "—";
    return new Date(updatedAt).toLocaleString();
  }, [updatedAt]);

  const selectedTemplateMeta = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) ?? null,
    [selectedTemplateId, templates],
  );

  return (
    <div className="part-drawing-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">装配配合模板</h1>
          <p className="part-drawing-subtitle">
            零件须先在拓扑库注册（与右键「注册拓扑零件」相同）；配合模板按已注册功能构件类型匹配零件并重建配合
          </p>
        </div>
        <div className="part-drawing-actions">
          <button
            type="button"
            className="part-drawing-btn"
            disabled={loading}
            title="读取 AppData 配合模板，并在当前打开的装配体中采样点云预览；不重建配合"
            onClick={() => void refreshFromBridge()}
          >
            {loading ? "刷新中…" : "刷新列表"}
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
                ? "请先在当前模板中标注配合"
                : "在当前装配体中按所选模板的点云/拓扑匹配相似零件与面，重建配合"
            }
            onClick={() => void runRestoreCommand()}
          >
            重建配合（SW）
          </button>
        </div>
      </header>

      <section className="mate-template-toolbar">
        <label className="mate-template-select-wrap">
          <span className="mate-template-select-label">当前模板</span>
          <select
            className="mate-template-select"
            value={selectedTemplateId}
            disabled={loading || templates.length === 0}
            onChange={(e) => void handleSelectTemplate(e.target.value)}
          >
            {templates.length === 0 ? (
              <option value="">（暂无模板）</option>
            ) : (
              templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.templateName || "（未命名）"} · {t.mateCount} 配合
                </option>
              ))
            )}
          </select>
        </label>
        <button
          type="button"
          className="part-drawing-btn"
          disabled={loading || !selectedTemplateId || templateNameDialog != null}
          onClick={() => handleRenameTemplate()}
        >
          重命名
        </button>
        <button
          type="button"
          className="part-drawing-btn"
          disabled={loading || templateNameDialog != null}
          onClick={() => handleCreateTemplate()}
        >
          新建模板
        </button>
        <button
          type="button"
          className="part-drawing-btn"
          disabled={loading || !selectedTemplateId || templateNameDialog != null}
          onClick={() => void handleDeleteTemplate()}
        >
          删除模板
        </button>
        {templateNameDialog ? (
          <div className="mate-template-name-dialog">
            <span className="mate-template-name-dialog-label">
              {templateNameDialog === "create" ? "新建模板名称" : "重命名模板"}
            </span>
            <input
              type="text"
              className="mate-template-name-input"
              aria-label={
                templateNameDialog === "create" ? "新建模板名称" : "重命名模板"
              }
              value={templateNameDraft}
              disabled={loading}
              autoFocus
              onChange={(e) => setTemplateNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void commitTemplateNameDialog();
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  cancelTemplateNameDialog();
                }
              }}
            />
            <button
              type="button"
              className="part-drawing-btn part-drawing-btn--primary"
              disabled={loading}
              onClick={() => void commitTemplateNameDialog()}
            >
              确定
            </button>
            <button
              type="button"
              className="part-drawing-btn"
              disabled={loading}
              onClick={cancelTemplateNameDialog}
            >
              取消
            </button>
          </div>
        ) : null}
      </section>

      <div className="part-drawing-meta">
        <span>{mateCountLabel}</span>
        <span>更新时间：{updatedLabel}</span>
        {templateName ? <span>模板名：{templateName}</span> : null}
        {assemblyPath ? (
          <span className="part-drawing-meta-path" title={assemblyPath}>
            采集来源：{assemblyPath}
          </span>
        ) : selectedTemplateMeta?.assemblyPath ? (
          <span className="part-drawing-meta-path" title={selectedTemplateMeta.assemblyPath}>
            采集来源：{selectedTemplateMeta.assemblyPath}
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
                ? `${assemblyComponentClouds.length} 零件 · ${annotatedComponentCount} 配合命中 · ${functionalOnlyComponentCount} 已绑功能构件 · 可旋转`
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
          请在 SolidWorks 中打开目标装配体并连接插件后点「刷新列表」。灰点=未绑定功能构件，白点=已绑定功能构件但无配合记录，彩色=配合模板命中；不会重建配合。
        </p>
      ) : null}

      {templates.length === 0 ? (
        <div className="part-drawing-empty">
          <p>暂无配合模板。</p>
          <p>
            配合前请用「注册拓扑（SW）」将各零件写入拓扑库（与 SolidWorks 右键「注册拓扑零件」相同对话框）。
          </p>
          <p>
            点击「新建模板」创建模板库条目，或在源装配体中选中 Mate 后执行「标注配合（SW）」自动创建模板。
          </p>
          <p>
            采集后可在其它装配体中切换模板并点「重建配合（SW）」：按拓扑库已注册的功能构件类型匹配零件，再用 WL/点云定位配合面。
          </p>
          <p>
            数据落盘：
            <code> %AppData%\{MATE_ANNOTATION_RELATIVE_TO_APPDATA}</code>
          </p>
        </div>
      ) : mates.length === 0 ? (
        <div className="part-drawing-empty">
          <p>当前模板「{templateName || "—"}」尚无配合记录。</p>
          <p>在源装配体特征树选中 Mate 后点「标注配合（SW）」，将写入当前选中的模板。</p>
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
                <div className="mate-annotation-card-row">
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
                  <button
                    type="button"
                    className="mate-annotation-delete-btn"
                    title="从当前模板删除此配合"
                    disabled={loading}
                    onClick={(e) => {
                      e.stopPropagation();
                      void runDeleteMate(mate.mateName || key);
                    }}
                  >
                    删除
                  </button>
                </div>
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
