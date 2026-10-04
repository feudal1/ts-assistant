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
import * as THREE from "three";
import { disposeObject3D } from "./endfield/disposeObject";
import { cameraPoseFor, computeBounds, type ModelBounds } from "./endfield/fitCamera";
import { detectModelKind, isSupportedModelFile, loadModelFromFile } from "./endfield/modelLoader";
import "./endfield.css";

type OrbitLike = { target: THREE.Vector3; update: () => void };

type LoadStatus =
  | { kind: "idle"; message: string }
  | { kind: "loading"; message: string }
  | { kind: "ready"; message: string; fileName: string }
  | { kind: "error"; message: string };

const IDLE_STATUS: LoadStatus = {
  kind: "idle",
  message: "拖入或选择 .fbx / .glb / .gltf 模型",
};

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
}: {
  model: THREE.Object3D | null;
  bounds: ModelBounds | null;
  resetKey: number;
}) {
  return (
    <>
      <WhiteBackdrop />
      <hemisphereLight args={["#ffffff", "#f2f4f7", 0.9]} />
      <directionalLight position={[8, 14, 6]} intensity={1.55} color="#ffffff" castShadow={false} />
      <directionalLight position={[-7, 5, -6]} intensity={0.45} color="#ffffff" />
      <ambientLight intensity={0.55} color="#ffffff" />

      <gridHelper args={[40, 40, "#6b7785", "#c5ced8"]} />

      {model ? <LoadedModel object={model} /> : null}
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
  const [model, setModel] = useState<THREE.Object3D | null>(null);
  const [bounds, setBounds] = useState<ModelBounds | null>(null);
  const [status, setStatus] = useState<LoadStatus>(IDLE_STATUS);
  const [dragging, setDragging] = useState(false);
  const [resetKey, setResetKey] = useState(0);

  const clearModel = useCallback(() => {
    if (modelRef.current) {
      disposeObject3D(modelRef.current);
      modelRef.current = null;
    }
    setModel(null);
    setBounds(null);
  }, []);

  useEffect(() => () => clearModel(), [clearModel]);

  const importFile = useCallback(
    async (file: File | undefined | null) => {
      if (!file) return;
      const kind = detectModelKind(file.name);
      if (kind === "pmx") {
        setStatus({
          kind: "error",
          message: "PMX 需先转换为 FBX/GLB（本页暂不解析 PMX）",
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
        clearModel();
        modelRef.current = loaded;
        const nextBounds = computeBounds(loaded);
        setModel(loaded);
        setBounds(nextBounds);
        setResetKey((k) => k + 1);
        setStatus({
          kind: "ready",
          fileName: file.name,
          message: nextBounds
            ? `已加载：${file.name}`
            : `已加载：${file.name}（无法计算包围盒）`,
        });
      } catch (err) {
        setStatus({
          kind: "error",
          message: err instanceof Error ? err.message : "模型加载失败",
        });
      }
    },
    [clearModel],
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
            <strong>终末地 · 模型沙盒</strong>
            <p className="endfield-sub">轻量 Three.js 预览 · 白底场景（非游戏资源）</p>
          </div>
        </div>
        <div className="endfield-actions">
          <button type="button" className="endfield-btn endfield-btn--primary" onClick={() => fileInputRef.current?.click()}>
            导入模型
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
        <p className={statusClass} role="status">
          {status.message}
        </p>
        <p className="endfield-hint">
          支持 FBX / GLB / GLTF。PMX 请先用工具转为 FBX 或 GLB 后再导入（解析器留待后续）。左键旋转 · 中/右键平移 · 滚轮缩放。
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
          <EndfieldScene model={model} bounds={bounds} resetKey={resetKey} />
        </Canvas>
        {dragging ? <div className="endfield-drop-overlay">松开以导入模型</div> : null}
        {!model && status.kind !== "loading" ? (
          <div className="endfield-empty">
            <p>将 .fbx / .glb / .gltf 拖到此处</p>
            <p className="endfield-empty-sub">或点击上方「导入模型」</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
