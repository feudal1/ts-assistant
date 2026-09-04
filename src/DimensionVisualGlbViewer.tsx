import { Html, OrbitControls } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { loadGlbScene } from "./glbLoader";

/** export_dimension_visual 返回的单个尺寸可视化几何（模型空间，米）。 */
export type DimensionVisualRow = {
  dimensionFullName: string;
  label: string;
  colorHex: string;
  valueText: string;
  featureName: string;
  matchLevel: string;
  geometryType: string;
  lines?: number[][] | null;
  points?: number[][] | null;
  labelAnchor?: number[] | null;
  regionVertices?: number[][] | null;
  regionIndices?: number[] | null;
  error?: string | null;
};

function GlbModel({ scene, onOverlayMatrix, onModelBox }: {
  scene: THREE.Group;
  onOverlayMatrix: (m: THREE.Matrix4) => void;
  onModelBox: (box: THREE.Box3) => void;
}) {
  const model = useMemo(() => scene.clone(true), [scene]);
  useEffect(() => {
    model.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.material = new THREE.MeshStandardMaterial({ color: "#94a3b8", roughness: 0.72, metalness: 0.04 });
      node.castShadow = false;
      node.receiveShadow = true;
    });
    // 与 MateFaceGlbViewer 一致：XR 导出的 GLB 节点常带位姿矩阵，
    // 尺寸标注几何是模型空间坐标，必须乘同一矩阵才与模型对齐。
    model.updateMatrixWorld(true);
    let found: THREE.Matrix4 | null = null;
    model.traverse((node) => {
      if (!found && (node as THREE.Mesh).isMesh) found = node.matrixWorld.clone();
    });
    onOverlayMatrix(found ?? new THREE.Matrix4());
    onModelBox(new THREE.Box3().setFromObject(model));
  }, [model, onOverlayMatrix, onModelBox]);
  return <primitive object={model} />;
}

function SegmentMesh({ a, b, color, radius, opacity }: {
  a: number[];
  b: number[];
  color: string;
  radius: number;
  opacity: number;
}) {
  const { geometry, quaternion, mid } = useMemo(() => {
    const va = new THREE.Vector3(a[0], a[1], a[2]);
    const vb = new THREE.Vector3(b[0], b[1], b[2]);
    const dir = new THREE.Vector3().subVectors(vb, va);
    const len = Math.max(dir.length(), 1e-9);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    const geo = new THREE.CylinderGeometry(radius, radius, len, 8, 1, true);
    return { geometry: geo, quaternion: q, mid: new THREE.Vector3().addVectors(va, vb).multiplyScalar(0.5) };
  }, [a, b, radius]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} quaternion={quaternion} position={mid} renderOrder={4}>
      <meshBasicMaterial color={color} transparent opacity={opacity} depthTest={false} depthWrite={false} />
    </mesh>
  );
}

function PointMarker({ p, color, radius, opacity }: {
  p: number[];
  color: string;
  radius: number;
  opacity: number;
}) {
  return (
    <mesh position={new THREE.Vector3(p[0], p[1], p[2])} renderOrder={4}>
      <sphereGeometry args={[radius, 12, 12]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthTest={false} depthWrite={false} />
    </mesh>
  );
}

function RegionMesh({ visual, opacity }: { visual: DimensionVisualRow; opacity: number }) {
  const geometry = useMemo(() => {
    const verts = visual.regionVertices ?? [];
    const indices = visual.regionIndices ?? [];
    if (verts.length < 3 || indices.length < 3) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(verts.flat(), 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  }, [visual.regionIndices, visual.regionVertices]);
  useEffect(() => () => geometry?.dispose(), [geometry]);
  if (!geometry) return null;
  return (
    <mesh geometry={geometry} renderOrder={3}>
      <meshBasicMaterial
        color={visual.colorHex}
        transparent
        opacity={opacity}
        depthTest={false}
        depthWrite={false}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
}

type OrbitLike = { target: THREE.Vector3; update: () => void };

/** 相机对焦到当前尺寸的几何包围盒（世界坐标），小尺寸标注也能放大看清。 */
function VisualFocus({ box }: { box: THREE.Box3 | null }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as OrbitLike | null;
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (!box || !controls) return;
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(box.getBoundingSphere(new THREE.Sphere()).radius, 1e-4);
    const dir = new THREE.Vector3().subVectors(camera.position, center);
    if (dir.lengthSq() < 1e-12) dir.set(0.6, 0.5, 1);
    dir.normalize();
    const fov = THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov || 38);
    const dist = (radius / Math.sin(fov / 2)) * 1.6;
    camera.position.copy(center).addScaledVector(dir, dist);
    camera.lookAt(center);
    controls.target.copy(center);
    controls.update();
    invalidate();
  }, [box, camera, controls, invalidate]);
  return null;
}

/** 单个尺寸的全部几何点（原始模型坐标），供聚焦包围盒计算。 */
function visualPoints(visual: DimensionVisualRow): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (const line of visual.lines ?? []) {
    pts.push(new THREE.Vector3(line[0], line[1], line[2]));
    if (line.length >= 6) pts.push(new THREE.Vector3(line[3], line[4], line[5]));
  }
  for (const p of visual.points ?? []) pts.push(new THREE.Vector3(p[0], p[1], p[2]));
  for (const v of visual.regionVertices ?? []) pts.push(new THREE.Vector3(v[0], v[1], v[2]));
  const anchor = visual.labelAnchor;
  if (!pts.length && anchor) pts.push(new THREE.Vector3(anchor[0], anchor[1], anchor[2]));
  return pts;
}

export default function DimensionVisualGlbViewer({
  title,
  glbPath,
  visuals,
  selectedKey,
  onSelect,
}: {
  title: string;
  glbPath: string;
  visuals: DimensionVisualRow[];
  /** 当前聚焦的尺寸全名（相机对焦 + 高亮），其余尺寸降透明度作上下文。 */
  selectedKey: string | null;
  onSelect: (fullName: string) => void;
}) {
  const [scene, setScene] = useState<THREE.Group | null>(null);
  const [loadError, setLoadError] = useState("");
  const [overlayMatrix, setOverlayMatrix] = useState<THREE.Matrix4 | null>(null);
  const [modelBox, setModelBox] = useState<THREE.Box3 | null>(null);

  useEffect(() => {
    let disposed = false;
    setScene(null);
    setLoadError("");
    loadGlbScene(glbPath)
      .then((loaded) => {
        if (!disposed) setScene(loaded);
      })
      .catch((err: unknown) => {
        if (!disposed) setLoadError(err instanceof Error ? err.message : "GLB 文件读取失败");
      });
    return () => { disposed = true; };
  }, [glbPath]);

  // 线径/球径随模型大小缩放（模型空间是米，护板/滚筒类零件跨度差很大）
  const modelSpan = modelBox ? Math.max(modelBox.getSize(new THREE.Vector3()).length(), 1e-4) : 0;
  const lineRadius = modelSpan > 0 ? Math.max(modelSpan * 0.0012, 1e-5) : 0;
  const markerRadius = modelSpan > 0 ? Math.max(modelSpan * 0.004, 2e-5) : 0;

  const focusBox = useMemo(() => {
    // 有选中尺寸时对焦该尺寸几何，否则整件 fit-all（GLB 世界坐标可能远离原点，必须显式对焦）
    const focus = visuals.find((v) => v.dimensionFullName === selectedKey) ?? null;
    const pts = focus ? visualPoints(focus) : [];
    if (pts.length) {
      const box = new THREE.Box3().setFromPoints(pts);
      if (overlayMatrix) box.applyMatrix4(overlayMatrix);
      return box;
    }
    return modelBox;
  }, [modelBox, overlayMatrix, selectedKey, visuals]);

  const labelAnchor = (visual: DimensionVisualRow): [number, number, number] | null => {
    const a = visual.labelAnchor;
    return a && a.length >= 3 ? [a[0], a[1], a[2]] : null;
  };

  return (
    <figure style={{ margin: 0 }}>
      <figcaption style={{ marginBottom: 6, fontWeight: 700 }}>{title} · {visuals.length} 个尺寸</figcaption>
      <div className="mate-annotation-viewer-wrap part-face-viewer-wrap" style={{ height: 420 }}>
        {loadError ? (
          <p className="mate-annotation-preview-empty">GLB 加载失败：{loadError}</p>
        ) : !scene ? (
          <p className="mate-annotation-preview-empty">正在加载 GLB…</p>
        ) : (
          <Canvas camera={{ position: [0.22, 0.18, 0.28], fov: 38, near: 0.0001, far: 1000 }} dpr={[1, 2]} gl={{ antialias: true }}>
            <color attach="background" args={["#f8fafc"]} />
            <hemisphereLight intensity={1.4} groundColor="#cbd5e1" />
            <directionalLight position={[3, 4, 5]} intensity={2.2} />
            <GlbModel scene={scene} onOverlayMatrix={setOverlayMatrix} onModelBox={setModelBox} />
            {overlayMatrix && lineRadius > 0 && (
              <group matrixAutoUpdate={false} matrix={overlayMatrix}>
                {visuals.map((visual) => {
                  const focused = visual.dimensionFullName === selectedKey;
                  const lineOpacity = focused ? 1 : 0.5;
                  const anchor = labelAnchor(visual);
                  return (
                    <group key={visual.dimensionFullName} onClick={(e) => { e.stopPropagation(); onSelect(visual.dimensionFullName); }}>
                      {(visual.lines ?? []).map((line, i) => (
                        <SegmentMesh
                          key={`l${i}`}
                          a={[line[0], line[1], line[2]]}
                          b={[line[3], line[4], line[5]]}
                          color={visual.colorHex}
                          radius={lineRadius}
                          opacity={lineOpacity}
                        />
                      ))}
                      {(visual.points ?? []).map((p, i) => (
                        <PointMarker
                          key={`p${i}`}
                          p={p}
                          color={visual.colorHex}
                          radius={markerRadius}
                          opacity={lineOpacity}
                        />
                      ))}
                      <RegionMesh visual={visual} opacity={focused ? 0.45 : 0.22} />
                      {anchor ? (
                        <Html position={anchor} center zIndexRange={[40, 0]}>
                          <div
                            style={{
                              whiteSpace: "nowrap",
                              fontSize: 12,
                              fontWeight: focused ? 700 : 500,
                              color: focused ? "#1f2937" : "#6b7280",
                              background: "rgba(255,255,255,0.92)",
                              border: `1.5px solid ${visual.colorHex}`,
                              borderRadius: 4,
                              padding: "1px 6px",
                              pointerEvents: "none",
                            }}
                          >
                            {visual.label}
                            {visual.valueText ? ` ${visual.valueText}` : ""}
                          </div>
                        </Html>
                      ) : null}
                    </group>
                  );
                })}
              </group>
            )}
            <OrbitControls
              makeDefault
              enableDamping
              mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN }}
            />
            <VisualFocus box={focusBox} />
          </Canvas>
        )}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
        {visuals.map((visual) => {
          const focused = visual.dimensionFullName === selectedKey;
          return (
            <button
              key={visual.dimensionFullName}
              type="button"
              onClick={() => onSelect(visual.dimensionFullName)}
              title={`${visual.dimensionFullName}${visual.featureName ? `（特征 ${visual.featureName}）` : ""}${visual.error ? `；${visual.error}` : ""}`}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "3px 8px",
                borderRadius: 4,
                fontSize: 12,
                border: focused ? `1.5px solid ${visual.colorHex}` : "1px solid #e5e6eb",
                background: "#fff",
                cursor: "pointer",
                boxShadow: focused ? `0 0 0 2px ${visual.colorHex}33` : "none",
              }}
            >
              <span style={{ width: 10, height: 10, borderRadius: 2, background: visual.colorHex, display: "inline-block" }} />
              {visual.label}
              {visual.valueText ? ` = ${visual.valueText}` : ""}
              {visual.error ? "（无几何，仅列出）" : ""}
            </button>
          );
        })}
      </div>
      <small>左拖旋转 · 中键/右拖平移 · 滚轮缩放 · 单击图例或模型上的标注聚焦对应尺寸</small>
    </figure>
  );
}
