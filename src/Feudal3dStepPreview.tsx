import { OrbitControls } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { registerFeudal3dGamepadMenu } from "./feudal3dGamepad";
import * as THREE from "three";
import { disposeStepGroup, parseStepFile, stepResultToGroup } from "./stepLoader";
import type { StepParseResult } from "./stepParseTypes";

/**
 * Feudal3D「STEP 预览」浮层：选择/拖入 .step/.stp 文件，Worker 里用 OpenCascade
 * 网格化后展示。纯预览不改当前模型；首次使用才加载 occt wasm，不影响页面启动。
 */

type OrbitLike = { target: THREE.Vector3; update: () => void };

/** 载入后把相机对到整个模型包围盒（对齐 MateFaceGlbViewer 的 FaceFocus 口径）。 */
function FitAll({ box }: { box: THREE.Box3 | null }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as OrbitLike | null;
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (!box || !controls) return;
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(box.getBoundingSphere(new THREE.Sphere()).radius, 1e-4);
    const dir = new THREE.Vector3(0.6, 0.5, 1).normalize();
    const fov = THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov || 38);
    const dist = (radius / Math.sin(fov / 2)) * 1.35;
    camera.position.copy(center).addScaledVector(dir, dist);
    camera.near = Math.max(dist / 1000, 0.01);
    camera.far = dist * 100;
    camera.updateProjectionMatrix();
    camera.lookAt(center);
    controls.target.copy(center);
    controls.update();
    invalidate();
  }, [box, camera, controls, invalidate]);
  return null;
}

const overlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 2600,
  background: "rgba(15, 23, 42, 0.45)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const cardStyle: CSSProperties = {
  width: "min(1080px, 94vw)",
  height: "min(720px, 88vh)",
  background: "#fff",
  borderRadius: 12,
  boxShadow: "0 18px 50px rgba(15, 23, 42, 0.35)",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
};

const headerBtnStyle: CSSProperties = {
  border: "1px solid #cbd5e1",
  background: "#fff",
  borderRadius: 6,
  padding: "5px 10px",
  fontSize: 12,
  cursor: "pointer",
};

const primaryBtnStyle: CSSProperties = {
  ...headerBtnStyle,
  background: "#2563eb",
  borderColor: "#2563eb",
  color: "#fff",
};

export default function Feudal3dStepPreview(props: { onClose: () => void }) {
  const [status, setStatus] = useState<"idle" | "parsing" | "done" | "error">("idle");
  const [result, setResult] = useState<StepParseResult | null>(null);
  const [error, setError] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // 连续解析时用序号丢弃上一文件的迟到结果
  const parseSeqRef = useRef(0);

  const openFile = async (file: File) => {
    if (!/\.(step|stp)$/i.test(file.name)) {
      setStatus("error");
      setError(`不支持的文件：${file.name}（请选择 .step / .stp）`);
      return;
    }
    const seq = ++parseSeqRef.current;
    setStatus("parsing");
    setError("");
    try {
      const parsed = await parseStepFile(file);
      if (parseSeqRef.current === seq) {
        setResult(parsed);
        setStatus("done");
      }
    } catch (err) {
      if (parseSeqRef.current === seq) {
        setStatus("error");
        setError(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const group = useMemo(() => (result ? stepResultToGroup(result) : null), [result]);
  useEffect(() => () => {
    if (group) disposeStepGroup(group);
  }, [group]);

  const box = useMemo(() => {
    if (!group) return null;
    group.updateMatrixWorld(true);
    return new THREE.Box3().setFromObject(group);
  }, [group]);

  const grid = useMemo(() => {
    if (!box) return null;
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(box.getBoundingSphere(new THREE.Sphere()).radius, 1);
    const size = Math.pow(10, Math.ceil(Math.log10(radius * 2.4)));
    return { size, divisions: 20, center };
  }, [box]);

  const triangleCount = useMemo(
    () => (result ? result.meshes.reduce((sum, mesh) => sum + mesh.indices.length / 3, 0) : 0),
    [result],
  );

  useEffect(() => registerFeudal3dGamepadMenu("step", [
    { id: "pick", label: "选择 STEP 文件", group: "面板", run: () => fileInputRef.current?.click() },
    { id: "close", label: "关闭", group: "面板", run: props.onClose },
  ], { overlay: true }), [props.onClose]);

  return (
    <div
      style={overlayStyle}
      onClick={props.onClose}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void openFile(file);
      }}
    >
      <div style={{ ...cardStyle, outline: dragOver ? "2px dashed #2563eb" : undefined }} onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "10px 14px",
            borderBottom: "1px solid #e2e8f0",
            flexWrap: "wrap",
          }}
        >
          <strong style={{ fontSize: 14 }}>STEP 预览</strong>
          <input
            ref={fileInputRef}
            type="file"
            accept=".step,.stp"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void openFile(file);
              e.target.value = "";
            }}
          />
          <button type="button" style={primaryBtnStyle} onClick={() => fileInputRef.current?.click()}>
            选择 STEP 文件
          </button>
          <span style={{ fontSize: 12, color: "#64748b" }}>
            {status === "parsing"
              ? "正在解析（首次需加载几何内核，大装配体可能要等一会儿）…"
              : status === "done" && result
                ? `${result.fileName} · ${result.meshes.length} 个实体 · ${triangleCount.toLocaleString()} 三角形 · 网格化 ${result.parseMs} ms`
                : "支持 .step / .stp，可直接拖到本窗口"}
          </span>
          <span style={{ flex: 1 }} />
          <button type="button" style={headerBtnStyle} onClick={props.onClose}>
            关闭
          </button>
        </div>
        {error ? (
          <div style={{ padding: "8px 14px", color: "#b91c1c", fontSize: 12, borderBottom: "1px solid #fee2e2" }}>{error}</div>
        ) : null}
        <div style={{ flex: 1, minHeight: 0, background: "#f8fafc" }}>
          {group ? (
            <Canvas dpr={[1, 2]} gl={{ antialias: true }} camera={{ position: [300, 220, 420], fov: 38, near: 1, far: 100000 }}>
              <color attach="background" args={["#f8fafc"]} />
              <hemisphereLight intensity={1.4} groundColor="#cbd5e1" />
              <directionalLight position={[300, 420, 500]} intensity={2.2} />
              {grid ? (
                <gridHelper
                  args={[grid.size, grid.divisions, "#cbd5e1", "#e2e8f0"]}
                  position={[grid.center.x, box ? box.min.y - 0.01 : 0, grid.center.z]}
                />
              ) : null}
              <primitive object={group} />
              <FitAll box={box} />
              <OrbitControls
                makeDefault
                enableDamping
                mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN }}
              />
            </Canvas>
          ) : (
            <div
              style={{
                height: "100%",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                color: "#94a3b8",
                fontSize: 13,
              }}
            >
              <div style={{ fontSize: 40 }}>📐</div>
              <div>{status === "parsing" ? "解析中…" : "选择或拖入 .step / .stp 文件开始预览"}</div>
            </div>
          )}
        </div>
        <div style={{ padding: "6px 14px", borderTop: "1px solid #e2e8f0", fontSize: 11, color: "#94a3b8" }}>
          左拖旋转 · 中键/右拖平移 · 滚轮缩放；毫米单位，仅网格预览，不影响当前 Feudal3D 模型
        </div>
      </div>
    </div>
  );
}
