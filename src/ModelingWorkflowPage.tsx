import { useCallback, useEffect, useMemo, useState } from "react";
import {
  buildTrialAssemblyPath,
  createEmptyAssembly,
  getActiveAssemblyPath,
  runInsertFixedBeamStep,
  runInsertFrontRearSupportsStep,
  runInsertMiddleRodStep,
  runRestoreMatesStep,
} from "./modelingWorkflowApi";
import {
  MODELING_WORKFLOW_MATE_TEMPLATE_NAME,
  MODELING_WORKFLOW_STATE_PATH,
  MODELING_WORKFLOW_TRIALS_DIR,
} from "./modelingWorkflowPaths";
import ModelingWorkflowPathsPanel from "./ModelingWorkflowPathsPanel";
import {
  loadModelingWorkflowPathSettings,
  type ModelingWorkflowResolvedPaths,
} from "./modelingWorkflowConfig";
import { getElectronFsApi } from "./modelingWorkflowElectronFs";
import {
  appendWorkflowLog,
  createEmptyPersistedState,
  loadModelingWorkflowState,
  saveModelingWorkflowState,
  type ModelingWorkflowPersistedState,
} from "./modelingWorkflowState";
import {
  MODELING_CONVEYOR_KIND_OPTIONS,
  buildModelingStepsForKind,
  modelingConveyorKindLabel,
  type ModelingConveyorKind,
  type ModelingEdgeWalkState,
  type ModelingStepRuntime,
  type ModelingStepStatus,
  type ModelingWorkflowInputs,
} from "./modelingWorkflowTypes";
import { getElectronApi } from "./electronApi";
import { isSwBridgeAvailable } from "./swMcpClient";

const EMPTY_INPUTS: ModelingWorkflowInputs = {
  widthMm: "600",
  totalLengthMm: "1500",
  centerDistanceMm: "95",
  kind: "unpowered",
};

function statusLabel(status: ModelingStepStatus): string {
  switch (status) {
    case "done":
      return "已完成";
    case "active":
      return "进行中";
    case "skipped":
      return "已跳过";
    case "blocked":
      return "阻塞";
    default:
      return "待执行";
  }
}

function edgeStateBetween(
  prev: ModelingStepStatus,
  next: ModelingStepStatus,
): ModelingEdgeWalkState {
  if (prev === "done" || prev === "skipped") {
    if (next === "active") return "active";
    if (next === "done" || next === "skipped") return "walked";
    return "walked";
  }
  if (prev === "active") return "active";
  return "idle";
}

function markSteps(
  steps: ModelingStepRuntime[],
  patch: { id: string; status: ModelingStepStatus; detail?: string },
  activateNextWhenDone = true,
): ModelingStepRuntime[] {
  let activateNext = false;
  return steps.map((step) => {
    if (activateNext) {
      activateNext = false;
      if (step.status === "pending") {
        return { ...step, status: "active" };
      }
    }
    if (step.id !== patch.id) return step;
    const next: ModelingStepRuntime = {
      ...step,
      status: patch.status,
      detail: patch.detail ?? step.detail,
    };
    if (activateNextWhenDone && patch.status === "done") {
      activateNext = true;
    }
    return next;
  });
}

export default function ModelingWorkflowPage() {
  const [inputs, setInputs] = useState<ModelingWorkflowInputs>(EMPTY_INPUTS);
  const [started, setStarted] = useState(false);
  const [steps, setSteps] = useState<ModelingStepRuntime[]>([]);
  const [busy, setBusy] = useState(false);
  const [openingTrialsFolder, setOpeningTrialsFolder] = useState(false);
  const [hint, setHint] = useState("填写参数后开始工作流");
  const [toast, setToast] = useState<string | null>(null);
  const [assemblyPath, setAssemblyPath] = useState("");
  const [supportInfo, setSupportInfo] = useState<
    ModelingWorkflowPersistedState["support"]
  >(undefined);
  const [middleRodInfo, setMiddleRodInfo] = useState<
    ModelingWorkflowPersistedState["middleRod"]
  >(undefined);
  const [matesInfo, setMatesInfo] = useState<
    ModelingWorkflowPersistedState["mates"]
  >(undefined);
  const [fixedBeamInfo, setFixedBeamInfo] = useState<
    ModelingWorkflowPersistedState["fixedBeam"]
  >(undefined);
  const [paths, setPaths] = useState<ModelingWorkflowResolvedPaths | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const persist = useCallback(
    async (partial: Partial<ModelingWorkflowPersistedState> & { log?: string; logLevel?: "info" | "warn" | "error" }) => {
      const base: ModelingWorkflowPersistedState = {
        updatedAt: new Date().toISOString(),
        started,
        inputs,
        assemblyPath,
        steps,
        hint,
        support: supportInfo,
        middleRod: middleRodInfo,
        mates: matesInfo,
        fixedBeam: fixedBeamInfo,
        logs: [],
        ...partial,
      };
      let next = base;
      if (partial.log) {
        next = appendWorkflowLog(next, partial.logLevel ?? "info", partial.log);
      }
      await saveModelingWorkflowState(next);
    },
    [
      assemblyPath,
      fixedBeamInfo,
      hint,
      inputs,
      matesInfo,
      middleRodInfo,
      started,
      steps,
      supportInfo,
    ],
  );

  useEffect(() => {
    void (async () => {
      const resolved = await loadModelingWorkflowPathSettings();
      setPaths(resolved);
      const saved = await loadModelingWorkflowState();
      if (saved) {
        setInputs(saved.inputs ?? EMPTY_INPUTS);
        setStarted(Boolean(saved.started));
        setSteps(saved.steps ?? []);
        setAssemblyPath(saved.assemblyPath ?? "");
        setHint(saved.hint || "已从本地状态恢复");
        setSupportInfo(saved.support);
        setMiddleRodInfo(saved.middleRod);
        setMatesInfo(saved.mates);
        setFixedBeamInfo(saved.fixedBeam);
      }
    })();
  }, []);

  const previewDefs = useMemo(
    () => buildModelingStepsForKind(inputs.kind),
    [inputs.kind],
  );

  const runEnsureAssembly = useCallback(
    async (currentSteps: ModelingStepRuntime[], currentInputs: ModelingWorkflowInputs) => {
      const active = await getActiveAssemblyPath();
      if (active.ok) {
        const nextSteps = markSteps(currentSteps, {
          id: "ensure_assembly",
          status: "done",
          detail: active.path,
        });
        setAssemblyPath(active.path);
        setSteps(nextSteps);
        setHint(active.message);
        await persist({
          started: true,
          inputs: currentInputs,
          assemblyPath: active.path,
          steps: nextSteps,
          hint: active.message,
          log: `装配体就绪：${active.path}`,
        });
        return { ok: true, path: active.path, steps: nextSteps };
      }

      const width = Number(currentInputs.widthMm);
      const length = Number(currentInputs.totalLengthMm);
      const center = Number(currentInputs.centerDistanceMm);
      const trialPath = buildTrialAssemblyPath(
        width,
        length,
        currentInputs.kind,
        center,
      );
      const created = await createEmptyAssembly(trialPath);
      if (created.ok) {
        const nextSteps = markSteps(currentSteps, {
          id: "ensure_assembly",
          status: "done",
          detail: created.path,
        });
        setAssemblyPath(created.path);
        setSteps(nextSteps);
        setHint(created.message);
        await persist({
          started: true,
          inputs: currentInputs,
          assemblyPath: created.path,
          steps: nextSteps,
          hint: created.message,
          log: `新建空装配体：${created.path}`,
        });
        return { ok: true, path: created.path, steps: nextSteps };
      }

      const nextSteps = markSteps(
        currentSteps,
        {
          id: "ensure_assembly",
          status: "active",
          detail: `${active.message}；自动新建也失败：${created.message}`,
        },
        false,
      );
      setSteps(nextSteps);
      setHint(created.message);
      await persist({
        started: true,
        inputs: currentInputs,
        steps: nextSteps,
        hint: created.message,
        log: `装配体未就绪：${created.message}`,
        logLevel: "error",
      });
      return { ok: false, path: "", steps: nextSteps };
    },
    [persist],
  );

  const runInsertSupports = useCallback(
    async (
      hostAssembly: string,
      currentSteps: ModelingStepRuntime[],
      currentInputs: ModelingWorkflowInputs,
    ) => {
      const width = Number(currentInputs.widthMm);
      const res = await runInsertFrontRearSupportsStep({
        assemblyPath: hostAssembly,
        widthMm: width,
        kind: currentInputs.kind,
      });
      const support = {
        componentPath: res.support.componentPath,
        sourcePath: res.support.sourcePath,
        exactMatch: res.support.exactMatch,
        copied: res.support.copied,
        needsDimensionAdjust: res.support.needsDimensionAdjust,
        insertedNames: res.support.insertedNames,
      };
      setSupportInfo(support);
      if (res.ok) {
        const nextSteps = markSteps(currentSteps, {
          id: "insert_front_rear_supports",
          status: "done",
          detail: res.message,
        });
        setSteps(nextSteps);
        setHint(res.message);
        await persist({
          started: true,
          inputs: currentInputs,
          assemblyPath: hostAssembly,
          steps: nextSteps,
          hint: res.message,
          support,
          log: res.message,
        });
        return true;
      }
      const nextSteps = markSteps(
        currentSteps,
        {
          id: "insert_front_rear_supports",
          status: "active",
          detail: res.message,
        },
        false,
      );
      setSteps(nextSteps);
      setHint(res.message);
      await persist({
        started: true,
        inputs: currentInputs,
        assemblyPath: hostAssembly,
        steps: nextSteps,
        hint: res.message,
        support,
        log: res.message,
        logLevel: "error",
      });
      return false;
    },
    [persist],
  );

  const runInsertMiddleRod = useCallback(
    async (
      hostAssembly: string,
      currentSteps: ModelingStepRuntime[],
      currentInputs: ModelingWorkflowInputs,
    ) => {
      const width = Number(currentInputs.widthMm);
      const length = Number(currentInputs.totalLengthMm);
      const res = await runInsertMiddleRodStep({
        assemblyPath: hostAssembly,
        widthMm: width,
        totalLengthMm: length,
      });
      const middleRod = {
        componentPath: res.middleRod.componentPath,
        sourcePath: res.middleRod.sourcePath,
        exactMatch: res.middleRod.exactMatch,
        packed: res.middleRod.packed,
        targetLengthMm: res.middleRod.targetLengthMm,
        insertedNames: res.middleRod.insertedNames,
      };
      setMiddleRodInfo(middleRod);
      if (res.ok) {
        const nextSteps = markSteps(currentSteps, {
          id: "insert_middle_rod",
          status: "done",
          detail: res.message,
        });
        setSteps(nextSteps);
        setHint(res.message);
        await persist({
          started: true,
          inputs: currentInputs,
          assemblyPath: hostAssembly,
          steps: nextSteps,
          hint: res.message,
          middleRod,
          log: res.message,
        });
        return { ok: true as const, steps: nextSteps };
      }
      const nextSteps = markSteps(
        currentSteps,
        {
          id: "insert_middle_rod",
          status: "active",
          detail: res.message,
        },
        false,
      );
      setSteps(nextSteps);
      setHint(res.message);
      await persist({
        started: true,
        inputs: currentInputs,
        assemblyPath: hostAssembly,
        steps: nextSteps,
        hint: res.message,
        middleRod,
        log: res.message,
        logLevel: "error",
      });
      return { ok: false as const, steps: nextSteps };
    },
    [persist],
  );

  const runRestoreMates = useCallback(
    async (
      hostAssembly: string,
      currentSteps: ModelingStepRuntime[],
      currentInputs: ModelingWorkflowInputs,
    ) => {
      const res = await runRestoreMatesStep({
        assemblyPath: hostAssembly,
        templateId: matesInfo?.templateId,
      });
      const mates = {
        templateId: res.templateId || matesInfo?.templateId,
        templateName: MODELING_WORKFLOW_MATE_TEMPLATE_NAME,
        mateCount: res.mateCount,
        mateNames: matesInfo?.mateNames,
      };
      setMatesInfo(mates);
      if (res.ok) {
        const nextSteps = markSteps(currentSteps, {
          id: "restore_mates",
          status: "done",
          detail: res.message,
        });
        setSteps(nextSteps);
        setHint(res.message);
        await persist({
          started: true,
          inputs: currentInputs,
          assemblyPath: hostAssembly,
          steps: nextSteps,
          hint: res.message,
          mates,
          log: res.message,
        });
        return { ok: true as const, steps: nextSteps };
      }
      const nextSteps = markSteps(
        currentSteps,
        {
          id: "restore_mates",
          status: "active",
          detail: res.message,
        },
        false,
      );
      setSteps(nextSteps);
      setHint(res.message);
      await persist({
        started: true,
        inputs: currentInputs,
        assemblyPath: hostAssembly,
        steps: nextSteps,
        hint: res.message,
        mates,
        log: res.message,
        logLevel: "error",
      });
      return { ok: false as const, steps: nextSteps };
    },
    [matesInfo?.mateNames, matesInfo?.templateId, persist],
  );

  const runInsertFixedBeam = useCallback(
    async (
      hostAssembly: string,
      currentSteps: ModelingStepRuntime[],
      currentInputs: ModelingWorkflowInputs,
    ) => {
      const res = await runInsertFixedBeamStep({
        assemblyPath: hostAssembly,
        designLengthMm: Number(currentInputs.totalLengthMm),
        centerDistanceMm: Number(currentInputs.centerDistanceMm),
        toothKey: "11",
      });
      const fixedBeam = {
        componentPath: res.fixedBeam.componentPath,
        sourcePath: res.fixedBeam.sourcePath,
        copied: res.fixedBeam.copied,
        applied: res.fixedBeam.applied,
        designLengthMm: res.fixedBeam.designLengthMm,
        actualLengthMm: res.fixedBeam.actualLengthMm,
        toothKey: res.fixedBeam.toothKey,
        insertedNames: res.fixedBeam.insertedNames,
      };
      setFixedBeamInfo(fixedBeam);
      if (res.ok) {
        const nextSteps = markSteps(currentSteps, {
          id: "insert_fixed_beam",
          status: "done",
          detail: res.message,
        });
        setSteps(nextSteps);
        setHint(res.message);
        await persist({
          started: true,
          inputs: currentInputs,
          assemblyPath: hostAssembly,
          steps: nextSteps,
          hint: res.message,
          fixedBeam,
          log: res.message,
        });
        return { ok: true as const, steps: nextSteps };
      }
      const nextSteps = markSteps(
        currentSteps,
        {
          id: "insert_fixed_beam",
          status: "active",
          detail: res.message,
        },
        false,
      );
      setSteps(nextSteps);
      setHint(res.message);
      await persist({
        started: true,
        inputs: currentInputs,
        assemblyPath: hostAssembly,
        steps: nextSteps,
        hint: res.message,
        fixedBeam,
        log: res.message,
        logLevel: "error",
      });
      return { ok: false as const, steps: nextSteps };
    },
    [persist],
  );

  const startWorkflow = useCallback(async () => {
    const width = inputs.widthMm.trim();
    const length = inputs.totalLengthMm.trim();
    const center = inputs.centerDistanceMm.trim();
    if (!width || !length || !center) {
      showToast("请填写宽度、全长与中心距");
      return;
    }
    if (
      Number.isNaN(Number(width)) ||
      Number.isNaN(Number(length)) ||
      Number.isNaN(Number(center))
    ) {
      showToast("宽度、全长与中心距需为数字");
      return;
    }
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥");
      return;
    }

    const defs = buildModelingStepsForKind(inputs.kind);
    let currentSteps: ModelingStepRuntime[] = defs.map((d, i) => ({
      ...d,
      status: i === 0 ? "active" : "pending",
    }));
    setSteps(currentSteps);
    setStarted(true);
    setBusy(true);
    setSupportInfo(undefined);
    setMiddleRodInfo(undefined);
    setMatesInfo(undefined);
    setFixedBeamInfo(undefined);
    try {
      const ensured = await runEnsureAssembly(currentSteps, inputs);
      if (!ensured.ok) {
        showToast("请先准备装配体");
        return;
      }
      currentSteps = ensured.steps;
      showToast("装配体就绪，开始插入前后支撑…");
      const supportsOk = await runInsertSupports(ensured.path, currentSteps, inputs);
      if (!supportsOk) {
        showToast("插入前后支撑失败，见步骤详情");
        return;
      }
      showToast("开始插入装配中间杆…");
      const latest = await loadModelingWorkflowState();
      let stepsNow = latest?.steps?.length ? latest.steps : currentSteps;
      const rod = await runInsertMiddleRod(ensured.path, stepsNow, inputs);
      if (!rod.ok) {
        showToast("插入中间杆失败，见步骤详情");
        return;
      }
      showToast("开始插入固定梁（先复制再改尺寸）…");
      const afterRod = await loadModelingWorkflowState();
      stepsNow = afterRod?.steps?.length ? afterRod.steps : rod.steps;
      const beam = await runInsertFixedBeam(ensured.path, stepsNow, inputs);
      if (!beam.ok) {
        showToast("插入固定梁失败，见步骤详情");
        return;
      }
      showToast("开始重建配合（含固定梁）…");
      const afterBeam = await loadModelingWorkflowState();
      stepsNow = afterBeam?.steps?.length ? afterBeam.steps : beam.steps;
      const mates = await runRestoreMates(ensured.path, stepsNow, inputs);
      showToast(mates.ok ? "配合已重建" : "重建配合失败，见步骤详情");
    } finally {
      setBusy(false);
    }
  }, [
    inputs,
    runEnsureAssembly,
    runInsertFixedBeam,
    runInsertMiddleRod,
    runInsertSupports,
    runRestoreMates,
    showToast,
  ]);

  const retryActiveStep = useCallback(async () => {
    if (!started || busy) return;
    setBusy(true);
    try {
      const active = steps.find((s) => s.status === "active");
      if (!active) {
        showToast("没有进行中的步骤");
        return;
      }
      if (active.id === "ensure_assembly") {
        await runEnsureAssembly(steps, inputs);
        return;
      }
      if (active.id === "insert_front_rear_supports") {
        let host = assemblyPath;
        if (!host) {
          const ensured = await runEnsureAssembly(steps, inputs);
          if (!ensured.ok) return;
          host = ensured.path;
          await runInsertSupports(host, ensured.steps, inputs);
          return;
        }
        await runInsertSupports(host, steps, inputs);
        return;
      }
      if (active.id === "insert_middle_rod") {
        const host = assemblyPath;
        if (!host) {
          showToast("缺少总装路径");
          return;
        }
        await runInsertMiddleRod(host, steps, inputs);
        return;
      }
      if (active.id === "restore_mates") {
        const host = assemblyPath;
        if (!host) {
          showToast("缺少总装路径");
          return;
        }
        await runRestoreMates(host, steps, inputs);
        return;
      }
      if (active.id === "insert_fixed_beam") {
        const host = assemblyPath;
        if (!host) {
          showToast("缺少总装路径");
          return;
        }
        await runInsertFixedBeam(host, steps, inputs);
      }
    } finally {
      setBusy(false);
    }
  }, [
    assemblyPath,
    busy,
    inputs,
    runEnsureAssembly,
    runInsertFixedBeam,
    runInsertMiddleRod,
    runInsertSupports,
    runRestoreMates,
    showToast,
    started,
    steps,
  ]);

  const resetWorkflow = useCallback(() => {
    setStarted(false);
    setSteps([]);
    setAssemblyPath("");
    setSupportInfo(undefined);
    setMiddleRodInfo(undefined);
    setMatesInfo(undefined);
    setFixedBeamInfo(undefined);
    setHint("填写参数后开始工作流");
    void saveModelingWorkflowState(createEmptyPersistedState(inputs));
  }, [inputs]);

  const openTrialsFolder = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.openPath) {
      showToast("网页端无法直接打开本地文件夹，请使用 Electron 版");
      return;
    }
    const trialsDir = paths?.trialsDir ?? MODELING_WORKFLOW_TRIALS_DIR;
    const fsApi = getElectronFsApi();
    if (fsApi?.ensureDir) {
      await fsApi.ensureDir(trialsDir);
    }
    setOpeningTrialsFolder(true);
    try {
      const error = await api.openPath(trialsDir);
      showToast(
        error
          ? `打开试做文件夹失败：${error}`
          : `已打开试做文件夹：${trialsDir}`,
      );
    } finally {
      setOpeningTrialsFolder(false);
    }
  }, [paths?.trialsDir, showToast]);

  const displaySteps = started
    ? steps
    : previewDefs.map((d) => ({
        ...d,
        status: "pending" as ModelingStepStatus,
        detail: undefined as string | undefined,
      }));

  const activeStep = steps.find((s) => s.status === "active");

  return (
    <div className="modeling-workflow-page">
      <header className="modeling-wf-panel modeling-wf-toolbar">
        <div className="modeling-wf-toolbar-text">
          <div className="modeling-wf-page-title">建模工作流</div>
          <div className="modeling-wf-page-sub">
            状态同步：{paths?.statePath ?? MODELING_WORKFLOW_STATE_PATH}
            {!isSwBridgeAvailable() ? " · 桥未连接" : ""}
          </div>
        </div>
        <div className="modeling-workflow-toolbar-actions">
          <button
            type="button"
            className="part-drawing-btn"
            disabled={openingTrialsFolder}
            title={paths?.trialsDir ?? MODELING_WORKFLOW_TRIALS_DIR}
            onClick={() => void openTrialsFolder()}
          >
            {openingTrialsFolder ? "打开中…" : "打开试做文件夹"}
          </button>
          {started ? (
            <>
              <button
                type="button"
                className="part-drawing-btn"
                disabled={busy || !activeStep}
                onClick={() => void retryActiveStep()}
              >
                重试当前步
              </button>
              <button type="button" className="part-drawing-btn" disabled={busy} onClick={resetWorkflow}>
                重置
              </button>
            </>
          ) : null}
          <button
            type="button"
            className="part-drawing-btn part-drawing-btn--primary"
            disabled={busy || started}
            onClick={() => void startWorkflow()}
          >
            {busy ? "执行中…" : "开始工作流"}
          </button>
        </div>
      </header>

      <ModelingWorkflowPathsPanel
        showToast={showToast}
        onPathsChange={setPaths}
      />

      <section className="modeling-wf-panel modeling-workflow-inputs">
        <div className="modeling-wf-section-title">参数输入</div>
        <div className="modeling-workflow-input-grid">
          <label className="modeling-wf-field">
            <span className="modeling-wf-field-label">宽度 (mm)</span>
            <input
              type="text"
              inputMode="decimal"
              value={inputs.widthMm}
              disabled={started}
              placeholder="例如 600"
              onChange={(e) =>
                setInputs((prev) => ({ ...prev, widthMm: e.target.value }))
              }
            />
          </label>
          <label className="modeling-wf-field">
            <span className="modeling-wf-field-label">全长 (mm)</span>
            <input
              type="text"
              inputMode="decimal"
              value={inputs.totalLengthMm}
              disabled={started}
              placeholder="例如 1500"
              onChange={(e) =>
                setInputs((prev) => ({ ...prev, totalLengthMm: e.target.value }))
              }
            />
          </label>
          <label className="modeling-wf-field">
            <span className="modeling-wf-field-label">中心距 (mm)</span>
            <input
              type="text"
              inputMode="decimal"
              value={inputs.centerDistanceMm}
              disabled={started}
              placeholder="例如 82（文件名末尾 c82）"
              onChange={(e) =>
                setInputs((prev) => ({ ...prev, centerDistanceMm: e.target.value }))
              }
            />
          </label>
          <label className="modeling-wf-field">
            <span className="modeling-wf-field-label">种类</span>
            <select
              value={inputs.kind}
              disabled={started}
              onChange={(e) =>
                setInputs((prev) => ({
                  ...prev,
                  kind: e.target.value as ModelingConveyorKind,
                }))
              }
            >
              {MODELING_CONVEYOR_KIND_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="modeling-wf-page-sub">
          {hint}
          {!started && inputs.widthMm && inputs.totalLengthMm && inputs.centerDistanceMm
            ? ` · 将保存为 ${inputs.widthMm}x${inputs.totalLengthMm}${modelingConveyorKindLabel(inputs.kind)}c${inputs.centerDistanceMm}.SLDASM`
            : ""}
        </div>
        {started ? (
          <div className="modeling-wf-page-sub">
            参数：宽 {inputs.widthMm} · 全长 {inputs.totalLengthMm} · 中心距 c
            {inputs.centerDistanceMm} · {modelingConveyorKindLabel(inputs.kind)}
            {assemblyPath ? ` · ${assemblyPath}` : ""}
          </div>
        ) : null}
        {supportInfo?.componentPath ? (
          <div className="modeling-wf-page-sub">
            支撑：{supportInfo.componentPath}
            {supportInfo.exactMatch ? "（精确）" : "（相邻复制）"}
            {supportInfo.needsDimensionAdjust ? " · 待改尺寸" : ""}
          </div>
        ) : null}
        {middleRodInfo?.componentPath ? (
          <div className="modeling-wf-page-sub">
            中间杆：{middleRodInfo.componentPath}
            {middleRodInfo.targetLengthMm != null
              ? ` · 目标长 ${middleRodInfo.targetLengthMm}`
              : ""}
            {middleRodInfo.exactMatch ? "（精确）" : middleRodInfo.packed ? "（已打包改尺寸）" : ""}
          </div>
        ) : null}
        {matesInfo?.templateId || matesInfo?.mateCount ? (
          <div className="modeling-wf-page-sub">
            配合模板：{matesInfo.templateName || MODELING_WORKFLOW_MATE_TEMPLATE_NAME}
            {matesInfo.mateCount != null ? ` · ${matesInfo.mateCount} 条` : ""}
            {matesInfo.mateNames?.length
              ? ` · ${matesInfo.mateNames.slice(0, 6).join("、")}${
                  matesInfo.mateNames.length > 6 ? "…" : ""
                }`
              : ""}
          </div>
        ) : null}
        {fixedBeamInfo?.componentPath ? (
          <div className="modeling-wf-page-sub">
            固定梁：{fixedBeamInfo.componentPath}
            {fixedBeamInfo.actualLengthMm != null
              ? ` · 实际长 ${fixedBeamInfo.actualLengthMm}`
              : ""}
            {fixedBeamInfo.copied ? " · 已从库复制" : " · 复用试做副本"}
            {fixedBeamInfo.applied ? " · 已 apply" : " · 未 apply"}
          </div>
        ) : null}
      </section>

      <section className="modeling-wf-panel modeling-workflow-tree-panel">
        <div className="modeling-wf-section-title">
          步骤树
          <span className="modeling-wf-page-sub">
            {started
              ? " · 已走过路径高亮"
              : " · 命名示例：600x1500无动力c82.SLDASM"}
          </span>
        </div>

        <ol className="modeling-workflow-tree">
          {displaySteps.map((step, index) => {
            const prev = index > 0 ? displaySteps[index - 1] : null;
            const edge: ModelingEdgeWalkState = prev
              ? edgeStateBetween(prev.status, step.status)
              : "idle";
            return (
              <li key={step.id} className={`modeling-wf-node modeling-wf-node--${step.status}`}>
                {index > 0 ? (
                  <div className={`modeling-wf-edge modeling-wf-edge--${edge}`} aria-hidden />
                ) : null}
                <div className="modeling-wf-node-row">
                  <span className="modeling-wf-dot" aria-hidden />
                  <div className="modeling-wf-node-body">
                    <div className="modeling-wf-node-head">
                      <span className="modeling-wf-node-title">
                        {index + 1}. {step.title}
                      </span>
                      <span className={`modeling-wf-badge modeling-wf-badge--${step.status}`}>
                        {started ? statusLabel(step.status) : "预览"}
                      </span>
                    </div>
                    {step.description ? (
                      <div className="modeling-wf-page-sub modeling-wf-node-desc">{step.description}</div>
                    ) : null}
                    {step.detail ? (
                      <div className="modeling-wf-node-detail">{step.detail}</div>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}
