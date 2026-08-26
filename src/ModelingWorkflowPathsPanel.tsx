import { useCallback, useEffect, useState } from "react";
import { getElectronApi } from "./electronApi";
import {
  inferSourceLayout,
  loadModelingWorkflowPathSettings,
  probeSourceLibDirs,
  resetModelingWorkflowPathSettings,
  saveModelingWorkflowPathSettings,
  type ModelingWorkflowResolvedPaths,
} from "./modelingWorkflowConfig";
import { packModelingWorkflowSourceLibs } from "./modelingWorkflowPackSource";

type Props = {
  onPathsChange?: (paths: ModelingWorkflowResolvedPaths) => void;
  showToast: (msg: string) => void;
};

export default function ModelingWorkflowPathsPanel({
  onPathsChange,
  showToast,
}: Props) {
  const [paths, setPaths] = useState<ModelingWorkflowResolvedPaths | null>(null);
  const [libExists, setLibExists] = useState<{
    frontRearSupport: boolean;
    middleRod: boolean;
    fixedBeam: boolean;
  } | null>(null);
  const [packingSource, setPackingSource] = useState(false);
  const [sourceRootDraft, setSourceRootDraft] = useState("");
  const [workspaceDraft, setWorkspaceDraft] = useState("");

  const applyResolved = useCallback(
    async (resolved: ModelingWorkflowResolvedPaths) => {
      setPaths(resolved);
      setSourceRootDraft(resolved.sourceRoot);
      setWorkspaceDraft(resolved.workspaceDir);
      setLibExists(await probeSourceLibDirs(resolved));
      onPathsChange?.(resolved);
    },
    [onPathsChange],
  );

  useEffect(() => {
    void (async () => {
      const resolved = await loadModelingWorkflowPathSettings();
      await applyResolved(resolved);
    })();
  }, [applyResolved]);

  const pickDirectory = useCallback(
    async (title: string, defaultPath?: string): Promise<string | null> => {
      const api = getElectronApi();
      if (!api?.openDirectory) {
        showToast("网页端无法选择本地文件夹，请使用 Electron 版");
        return null;
      }
      return api.openDirectory({
        title,
        ...(defaultPath ? { defaultPath } : {}),
      });
    },
    [showToast],
  );

  const applySourceRoot = useCallback(
    async (root: string) => {
      const trimmed = root.trim();
      if (!trimmed) {
        showToast("原模型地址不能为空");
        return;
      }
      const layout = await inferSourceLayout(trimmed);
      const resolved = await saveModelingWorkflowPathSettings({
        sourceRoot: trimmed,
        layout,
      });
      await applyResolved(resolved);
      const probe = await probeSourceLibDirs(resolved);
      if (!probe) {
        showToast(
          `已设置原模型地址（${layout === "packed" ? "打包目录" : "设计模型库"}）`,
        );
        return;
      }
      const missing: string[] = [];
      if (!probe.frontRearSupport) missing.push("前后支撑");
      if (!probe.middleRod) missing.push("装配中间杆");
      if (!probe.fixedBeam) missing.push("固定梁");
      showToast(
        missing.length === 0
          ? `已设置原模型地址（${layout === "packed" ? "打包目录" : "设计模型库"}）`
          : `已设置，但缺少：${missing.join("、")}`,
      );
    },
    [applyResolved, showToast],
  );

  const applyWorkspace = useCallback(
    async (dir: string) => {
      const trimmed = dir.trim();
      if (!trimmed) {
        showToast("工作区不能为空");
        return;
      }
      const resolved = await saveModelingWorkflowPathSettings({
        workspaceDir: trimmed,
      });
      await applyResolved(resolved);
      showToast(`已设置工作区：${resolved.workspaceDir}`);
    },
    [applyResolved, showToast],
  );

  return (
    <section className="modeling-wf-panel modeling-workflow-paths">
      <div className="modeling-wf-section-title">原模型与工作区</div>
      <div className="modeling-wf-page-sub modeling-wf-paths-hint">
        本机打包三个库（前后支撑、装配中间杆、固定梁）到同一目录，拷到另一台电脑后把该目录设为原模型地址即可测试。
      </div>
      <div className="modeling-workflow-input-grid">
        <label className="modeling-wf-field modeling-wf-field--wide">
          <span className="modeling-wf-field-label">
            原模型地址
            {paths
              ? ` · ${paths.layout === "packed" ? "打包目录" : "设计模型库"}`
              : ""}
          </span>
          <input
            type="text"
            value={sourceRootDraft}
            spellCheck={false}
            placeholder="打包目录，或本机 设计模型库"
            onChange={(e) => setSourceRootDraft(e.target.value)}
            onBlur={() => {
              if (
                sourceRootDraft.trim() &&
                sourceRootDraft.trim() !== (paths?.sourceRoot ?? "")
              ) {
                void applySourceRoot(sourceRootDraft);
              }
            }}
          />
        </label>
        <label className="modeling-wf-field modeling-wf-field--wide">
          <span className="modeling-wf-field-label">工作区（试做装配体 / 状态）</span>
          <input
            type="text"
            value={workspaceDraft}
            spellCheck={false}
            placeholder="例如 E:\my_data\modeling_workflow"
            onChange={(e) => setWorkspaceDraft(e.target.value)}
            onBlur={() => {
              if (
                workspaceDraft.trim() &&
                workspaceDraft.trim() !== (paths?.workspaceDir ?? "")
              ) {
                void applyWorkspace(workspaceDraft);
              }
            }}
          />
        </label>
      </div>
      <div className="modeling-wf-path-actions">
        <button
          type="button"
          className="part-drawing-btn"
          onClick={() => {
            void (async () => {
              const chosen = await pickDirectory(
                "选择原模型地址（打包目录或设计模型库）",
                paths?.sourceRoot,
              );
              if (chosen) await applySourceRoot(chosen);
            })();
          }}
        >
          选择原模型地址
        </button>
        <button
          type="button"
          className="part-drawing-btn"
          onClick={() => {
            void (async () => {
              const chosen = await pickDirectory(
                "选择工作区（试做装配体与状态）",
                paths?.workspaceDir,
              );
              if (chosen) await applyWorkspace(chosen);
            })();
          }}
        >
          选择工作区
        </button>
        <button
          type="button"
          className="part-drawing-btn"
          disabled={packingSource}
          onClick={() => {
            void (async () => {
              const dest = await pickDirectory(
                "选择原模型打包目录（将创建 前后支撑 / 装配中间杆 / 固定梁）",
                paths?.workspaceDir,
              );
              if (!dest) return;
              setPackingSource(true);
              try {
                const result = await packModelingWorkflowSourceLibs(dest);
                showToast(result.message);
                if (result.ok) {
                  const api = getElectronApi();
                  if (api?.openPath) await api.openPath(result.destRoot);
                }
              } finally {
                setPackingSource(false);
              }
            })();
          }}
        >
          {packingSource ? "打包中…" : "打包原模型"}
        </button>
        <button
          type="button"
          className="part-drawing-btn"
          onClick={() => {
            void (async () => {
              const api = getElectronApi();
              if (!api?.openPath || !paths?.sourceRoot) {
                showToast("无法打开原模型目录");
                return;
              }
              const error = await api.openPath(paths.sourceRoot);
              if (error) showToast(`打开失败：${error}`);
            })();
          }}
        >
          打开原模型文件夹
        </button>
        <button
          type="button"
          className="part-drawing-btn"
          onClick={() => {
            void (async () => {
              const resolved = await resetModelingWorkflowPathSettings();
              await applyResolved(resolved);
              showToast("已恢复本机默认原模型地址与工作区");
            })();
          }}
        >
          恢复默认地址
        </button>
      </div>
      {paths ? (
        <div className="modeling-wf-path-resolved">
          <div>
            前后支撑：{paths.frontRearSupportLibDir}
            {libExists
              ? libExists.frontRearSupport
                ? " · 已找到"
                : " · 不存在"
              : ""}
          </div>
          <div>
            装配中间杆：{paths.middleRodLibDir}
            {libExists
              ? libExists.middleRod
                ? " · 已找到"
                : " · 不存在"
              : ""}
          </div>
          <div>
            固定梁：{paths.fixedBeamLibDir}
            {libExists ? (libExists.fixedBeam ? " · 已找到" : " · 不存在") : ""}
          </div>
        </div>
      ) : null}
    </section>
  );
}
