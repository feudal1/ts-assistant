import { OrbitControls } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { MMDAnimationHelper } from "three-stdlib";
import * as THREE from "three";
import { CharacterController, type MmdHelperLike } from "./endfield/CharacterController";
import { disposeObject3D } from "./endfield/disposeObject";
import { cameraPoseFor, computeBounds, type ModelBounds } from "./endfield/fitCamera";
import {
  detectModelKind,
  isSupportedModelFile,
  loadModelFromFile,
  loadPmxFromUrl,
  loadVmdClipFromUrl,
} from "./endfield/modelLoader";
import "./endfield.css";

type OrbitLike = { target: THREE.Vector3; update: () => void };

type LoadStatus =
  | { kind: "idle"; message: string }
  | { kind: "loading"; message: string }
  | { kind: "ready"; message: string; fileName: string }
  | { kind: "error"; message: string };

type ModelEntry = { name: string; pmxFiles: string[]; fileCount: number };
type MotionEntry = { name: string; file: string };

const IDLE_STATUS: LoadStatus = {
  kind: "idle",
  message: "从模型库选择 PMX，或拖入 .fbx / .glb / .gltf",
};

const MODELS_DIR_HINT = "C:\\my_data\\endfield_mods\\models";

/** 模型库/动作接口路径（数组段逐段编码，保留目录结构的斜杠） */
function apiUrl(segments: string[]): string {
  return `/api/endfield/${segments.map((seg) => encodeURIComponent(seg)).join("/")}`;
}

function CameraRig({
  bounds,
  resetKey,
}: {
  bounds: ModelBounds;
  resetKey: number;
}) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const controls = useThree((s) => s.controls) as OrbitLike | null;
  useLayoutEffect(() => {
    if (!controls) return;
    const pose = cameraPoseFor(bounds);
    camera.near = pose.near;
    camera.far = pose.far;
    camera.updateProjectionMatrix();
    camera.position.set(...pose.position);
    controls.target.set(bounds.cx, bounds.cy, bounds.cz);
    controls.update();
  }, [bounds, resetKey, controls, camera]);
  return null;
}

function LoadedModel({ object }: { object: THREE.Object3D }) {
  return <primitive object={object} />;
}

const CLEAR = "#ffffff";

/** WebGL's default clear is black. Set both the renderer clear and scene.background. */
function WhiteBackdrop() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useLayoutEffect(() => {
    const color = new THREE.Color(CLEAR);
    scene.background = color;
    scene.fog = null;
    gl.setClearColor(color, 1);
    gl.domElement.style.backgroundColor = CLEAR;
  }, [gl, scene]);
  return <color attach="background" args={[CLEAR]} />;
}

function EndfieldScene({
  model,
  bounds,
  resetKey,
  helper,
  playing,
  onPadChange,
}: {
  model: THREE.Object3D | null;
  bounds: ModelBounds | null;
  resetKey: number;
  helper: MmdHelperLike | null;
  playing: boolean;
  onPadChange: (connected: boolean) => void;
}) {
  // 调试口：控制台/自动化可读取场景与骨骼状态
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__endfieldMesh = model;
  }, [model]);
  return (
    <>
      <WhiteBackdrop />
      <hemisphereLight args={["#ffffff", "#f2f4f7", 0.9]} />
      <directionalLight position={[8, 14, 6]} intensity={1.55} color="#ffffff" castShadow={false} />
      <directionalLight position={[-7, 5, -6]} intensity={0.45} color="#ffffff" />
      <ambientLight intensity={0.55} color="#ffffff" />

      <gridHelper args={[120, 60, "#6b7785", "#c5ced8"]} />

      {model ? <LoadedModel object={model} /> : null}
      {model ? (
        <CharacterController
          object={model}
          helper={helper}
          playing={playing}
          resetKey={resetKey}
          focusY={bounds ? bounds.cy * 0.9 : 1}
          onPadChange={onPadChange}
        />
      ) : null}
      {bounds ? <CameraRig bounds={bounds} resetKey={resetKey} /> : null}
      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.08}
        maxPolarAngle={Math.PI * 0.495}
        mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN }}
      />
    </>
  );
}

export default function EndfieldPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const modelRef = useRef<THREE.Object3D | null>(null);
  const helperRef = useRef<MMDAnimationHelper | null>(null);
  const getHelper = useCallback(() => {
    if (!helperRef.current) helperRef.current = new MMDAnimationHelper();
    // 游戏改造模型的付与/IK 表不可靠（静止时 grant solver 也会把姿势打乱），默认全关，
    // 动作加载时按 VMD 是否带 足IK 再开 IK
    const helper = helperRef.current as unknown as { enable(key: string, enabled: boolean): void };
    helper.enable("grant", false);
    helper.enable("ik", false);
    return helperRef.current;
  }, []);
  const mountedRef = useRef(true);
  const bootedRef = useRef(false);

  const [model, setModel] = useState<THREE.Object3D | null>(null);
  const [bounds, setBounds] = useState<ModelBounds | null>(null);
  const [status, setStatus] = useState<LoadStatus>(IDLE_STATUS);
  const [dragging, setDragging] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const [models, setModels] = useState<ModelEntry[]>([]);
  const [motions, setMotions] = useState<MotionEntry[]>([]);
  const [selectedPmx, setSelectedPmx] = useState("");
  const [selectedMotion, setSelectedMotion] = useState("");
  const [loadedMotion, setLoadedMotion] = useState("");
  const [playing, setPlaying] = useState(false);
  const [padConnected, setPadConnected] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const applyObject = useCallback((object: THREE.Object3D) => {
    modelRef.current = object;
    const nextBounds = computeBounds(object);
    setModel(object);
    setBounds(nextBounds);
    setResetKey((k) => k + 1);
  }, []);

  const clearModel = useCallback(() => {
    const helper = helperRef.current as MmdHelperLike | null;
    if (modelRef.current && helper?.objects.has(modelRef.current)) {
      helper.remove(modelRef.current);
    }
    if (modelRef.current) {
      disposeObject3D(modelRef.current);
      modelRef.current = null;
    }
    setModel(null);
    setBounds(null);
    setLoadedMotion("");
    setPlaying(false);
  }, []);

  useEffect(() => () => clearModel(), [clearModel]);

  /** 给当前模型加载 VMD 动作 */
  const loadMotion = useCallback(
    async (file: string, target?: THREE.Object3D) => {
      const mesh = (target ?? modelRef.current) as THREE.SkinnedMesh | null;
      if (!mesh) {
        setStatus({ kind: "error", message: "请先加载模型，再加载动作" });
        return;
      }
      setStatus({ kind: "loading", message: `正在加载动作 ${file}…` });
      try {
        const clip = await loadVmdClipFromUrl(apiUrl(["motions", file]), mesh);
        if (!mountedRef.current) return;
        const helper = getHelper();
        if (helper.objects.has(mesh)) helper.remove(mesh);
        // 纯 FK 动作（无 足IK 关键帧）必须关 IK，否则 IK 目标停在静置位会把腿钉直
        // （three-stdlib 的 add 参数类型漏了运行时实际支持的 ik 字段）
        const hasLegIk = clip.tracks.some((t) => t.name.includes("IK") || t.name.includes("ＩＫ"));
        (helper as unknown as { enable(key: string, enabled: boolean): void }).enable("ik", hasLegIk);
        const addParams = { animation: clip, physics: false, ik: hasLegIk } as Parameters<
          ReturnType<typeof getHelper>["add"]
        >[1];
        helper.add(mesh, addParams);
        setLoadedMotion(file);
        setSelectedMotion(file);
        setPlaying(true);
        setStatus({ kind: "ready", fileName: file, message: `动作已就绪：${file}` });
      } catch (err) {
        if (!mountedRef.current) return;
        setStatus({
          kind: "error",
          message: err instanceof Error ? err.message : "VMD 动作加载失败",
        });
      }
    },
    [getHelper],
  );

  /** 从模型库加载 PMX（整包文件走 /api/endfield/models/…） */
  const loadLibraryPmx = useCallback(
    async (pmxPath: string, wantMotionFile: string) => {
      setStatus({ kind: "loading", message: `正在加载模型 ${pmxPath}…` });
      try {
        const mesh = await loadPmxFromUrl(apiUrl(["models", ...pmxPath.split("/")]));
        if (!mountedRef.current) return;
        clearModel();
        applyObject(mesh);
        setStatus({
          kind: "ready",
          fileName: pmxPath,
          message: `已加载：${pmxPath}`,
        });
        if (wantMotionFile) {
          await loadMotion(wantMotionFile, mesh);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setStatus({
          kind: "error",
          message: err instanceof Error ? err.message : "PMX 模型加载失败",
        });
      }
    },
    [applyObject, clearModel, loadMotion],
  );

  /** 启动：拉模型库与动作清单，自动加载第一个模型 + 第一个动作 */
  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    (async () => {
      let firstMotion = "";
      let firstPmx = "";
      try {
        const [modelsRes, motionsRes] = await Promise.all([
          fetch("/api/endfield/models"),
          fetch("/api/endfield/motions"),
        ]);
        const modelsData = (await modelsRes.json()) as { models?: ModelEntry[] };
        const motionsData = (await motionsRes.json()) as { motions?: MotionEntry[] };
        if (!mountedRef.current) return;
        setModels(modelsData.models ?? []);
        setMotions(motionsData.motions ?? []);
        firstMotion = motionsData.motions?.[0]?.file ?? "";
        firstPmx = modelsData.models?.[0]?.pmxFiles[0] ?? "";
      } catch {
        if (!mountedRef.current) return;
        setStatus({ kind: "error", message: "模型库接口不可用（chat-proxy 8787）" });
        return;
      }
      if (firstPmx) {
        setSelectedPmx(firstPmx);
        await loadLibraryPmx(firstPmx, firstMotion);
      }
    })();
  }, [loadLibraryPmx]);

  const onPickLibraryModel = (event: ChangeEvent<HTMLSelectElement>) => {
    const pmxPath = event.target.value;
    setSelectedPmx(pmxPath);
    if (pmxPath) void loadLibraryPmx(pmxPath, loadedMotion || selectedMotion);
  };

  const onPickMotion = (event: ChangeEvent<HTMLSelectElement>) => {
    setSelectedMotion(event.target.value);
  };

  const importFile = useCallback(
    async (file: File | undefined | null) => {
      if (!file) return;
      const kind = detectModelKind(file.name);
      if (kind === "pmx") {
        setStatus({
          kind: "error",
          message: `本地 PMX 请先放入 ${MODELS_DIR_HINT} 目录，再用「模型库」下拉加载`,
        });
        return;
      }
      if (!isSupportedModelFile(file.name)) {
        setStatus({
          kind: "error",
          message: `不支持「${file.name}」，请使用 .fbx / .glb / .gltf`,
        });
        return;
      }

      setStatus({ kind: "loading", message: `正在加载 ${file.name}…` });
      try {
        const loaded = await loadModelFromFile(file);
        if (!mountedRef.current) return;
        clearModel();
        applyObject(loaded);
        setStatus({
          kind: "ready",
          fileName: file.name,
          message: nextBoundsReady(loaded) ? `已加载：${file.name}` : `已加载：${file.name}（无法计算包围盒）`,
        });
      } catch (err) {
        setStatus({
          kind: "error",
          message: err instanceof Error ? err.message : "模型加载失败",
        });
      }
    },
    [applyObject, clearModel],
  );

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    void importFile(file);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    void importFile(file);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!dragging) setDragging(true);
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragging(false);
  };

  const statusClass =
    status.kind === "error"
      ? "endfield-status endfield-status--error"
      : status.kind === "loading"
        ? "endfield-status endfield-status--loading"
        : status.kind === "ready"
          ? "endfield-status endfield-status--ready"
          : "endfield-status";

  return (
    <div className="endfield-page">
      <div className="endfield-toolbar">
        <div className="endfield-toolbar-title">
          <span className="endfield-badge">EF</span>
          <div>
            <strong>终末地 · 角色沙盒</strong>
            <p className="endfield-sub">PMX 模型 + VMD 动作 + 手柄操控</p>
          </div>
        </div>
        <div className="endfield-lib">
          <span>模型库</span>
          <select
            className="endfield-select"
            value={selectedPmx}
            onChange={onPickLibraryModel}
            disabled={models.length === 0}
          >
            {models.length === 0 ? <option value="">（空：{MODELS_DIR_HINT}）</option> : null}
            {models.map((m) =>
              m.pmxFiles.map((pmx) => (
                <option key={pmx} value={pmx}>
                  {m.name === pmx ? m.name : `${m.name} · ${pmx}`}
                </option>
              )),
            )}
          </select>
        </div>
        <div className="endfield-lib">
          <span>动作</span>
          <select
            className="endfield-select"
            value={selectedMotion}
            onChange={onPickMotion}
            disabled={motions.length === 0}
          >
            {motions.length === 0 ? <option value="">（无 VMD）</option> : null}
            {motions.map((m) => (
              <option key={m.file} value={m.file}>
                {m.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="endfield-btn"
            disabled={!selectedMotion || (!model && !loadedMotion)}
            onClick={() => void loadMotion(selectedMotion)}
          >
            加载动作
          </button>
          <button
            type="button"
            className="endfield-btn"
            disabled={!loadedMotion}
            onClick={() => setPlaying((p) => !p)}
          >
            {playing ? "暂停动作" : "播放动作"}
          </button>
        </div>
        <div className="endfield-actions">
          <button type="button" className="endfield-btn endfield-btn--primary" onClick={() => fileInputRef.current?.click()}>
            导入 FBX/GLB
          </button>
          <button
            type="button"
            className="endfield-btn"
            disabled={!model}
            onClick={() => setResetKey((k) => k + 1)}
          >
            重置视角
          </button>
          <button
            type="button"
            className="endfield-btn"
            disabled={!model}
            onClick={() => {
              clearModel();
              setStatus(IDLE_STATUS);
            }}
          >
            清除
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".fbx,.glb,.gltf,model/gltf-binary,model/gltf+json"
            hidden
            onChange={onFileChange}
          />
        </div>
        <span className={padConnected ? "endfield-pad endfield-pad--on" : "endfield-pad"}>
          {padConnected ? "🎮 手柄已连接" : "🎮 未连接手柄（WASD 可用）"}
        </span>
        <p className={statusClass} role="status">
          {status.message}
        </p>
        <p className="endfield-hint">
          手柄左摇杆移动（角色面朝移动方向，移动时自动播跑步动作，静止停帧）· 右摇杆转视角 · WASD/方向键兜底。
          新 PMX 整包放进 {MODELS_DIR_HINT}\&lt;名字&gt;\ 即出现在模型库。左键旋转 · 中/右键平移 · 滚轮缩放。
        </p>
      </div>

      <div
        className={dragging ? "endfield-stage endfield-stage--drag" : "endfield-stage"}
        onDrop={onDrop}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
      >
        <Canvas
          flat
          camera={{ position: [6, 5, 8], fov: 42, near: 0.05, far: 500 }}
          dpr={[1, 2]}
          gl={{ antialias: true, alpha: false }}
          style={{ width: "100%", height: "100%", background: CLEAR }}
          onCreated={({ gl, scene }) => {
            const color = new THREE.Color(CLEAR);
            scene.background = color;
            scene.fog = null;
            gl.setClearColor(color, 1);
          }}
        >
          <EndfieldScene
            model={model}
            bounds={bounds}
            resetKey={resetKey}
            helper={helperRef.current as MmdHelperLike | null}
            playing={playing}
            onPadChange={setPadConnected}
          />
        </Canvas>
        {dragging ? <div className="endfield-drop-overlay">松开以导入模型</div> : null}
        {!model && status.kind !== "loading" ? (
          <div className="endfield-empty">
            <p>从上方「模型库」选择角色，或将 .fbx / .glb / .gltf 拖到此处</p>
            <p className="endfield-empty-sub">模型库目录：{MODELS_DIR_HINT}</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function nextBoundsReady(object: THREE.Object3D): boolean {
  return computeBounds(object) !== null;
}
