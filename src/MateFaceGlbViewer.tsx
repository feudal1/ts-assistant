import { OrbitControls } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { PartFaceCloudRow } from "./partFaceAnnotationTypes";
import { getElectronApi } from "./electronApi";

function faceKey(face: PartFaceCloudRow): string {
  return `${face.bodyName}\0${face.faceIndex}`;
}

function fileUrl(path: string): string {
  return `file:///${encodeURI(path.trim().replace(/\\/g, "/"))}`;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function urlPathToFileSystemPath(u: URL): string {
  let p = decodeURIComponent(u.pathname);
  if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
  return p;
}

let dracoLoaderPromise: Promise<DRACOLoader> | null = null;

/** SolidWorks 2025 XR 导出默认带 Draco；解码器随应用打包，不能依赖外网。 */
function getDracoLoader(): Promise<DRACOLoader> {
  dracoLoaderPromise ??= (async () => {
    const base = new URL("draco/", window.location.href).href;
    if (window.location.protocol !== "file:") {
      const loader = new DRACOLoader();
      loader.setDecoderPath(base);
      return loader;
    }
    // file:// 下 fetch 无法读取本地解码器文件，改经 IPC 读盘后用 blob: URL。
    const api = getElectronApi();
    if (!api?.readBinaryFile) throw new Error("打包模式缺少 readBinaryFile，无法加载 Draco 解码器");
    const [wrapper, wasm] = await Promise.all([
      api.readBinaryFile(urlPathToFileSystemPath(new URL("draco_wasm_wrapper.js", base))),
      api.readBinaryFile(urlPathToFileSystemPath(new URL("draco_decoder.wasm", base))),
    ]);
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => {
      if (url.endsWith("draco_wasm_wrapper.js")) {
        return URL.createObjectURL(new Blob([base64ToBytes(wrapper)], { type: "text/javascript" }));
      }
      if (url.endsWith("draco_decoder.wasm")) {
        return URL.createObjectURL(new Blob([base64ToBytes(wasm)], { type: "application/wasm" }));
      }
      return url;
    });
    const loader = new DRACOLoader(manager);
    loader.setDecoderPath("");
    return loader;
  })();
  return dracoLoaderPromise;
}

function GlbModel({ scene, onOverlayMatrix }: { scene: THREE.Group; onOverlayMatrix: (m: THREE.Matrix4) => void }) {
  const model = useMemo(() => scene.clone(true), [scene]);
  useEffect(() => {
    model.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.material = new THREE.MeshStandardMaterial({ color: "#94a3b8", roughness: 0.72, metalness: 0.04 });
      node.castShadow = false;
      node.receiveShadow = true;
    });
    // XR 导出的 GLB 节点常带装配位姿矩阵（如 z 平移 9.1）；配合面顶点是
    // 网格局部坐标，必须乘同一矩阵才与模型对齐。
    model.updateMatrixWorld(true);
    let found: THREE.Matrix4 | null = null;
    model.traverse((node) => {
      if (!found && (node as THREE.Mesh).isMesh) found = node.matrixWorld.clone();
    });
    onOverlayMatrix(found ?? new THREE.Matrix4());
  }, [model, onOverlayMatrix]);
  return <primitive object={model} />;
}

function MateSurface({
  face,
  highlighted,
  selected,
  onSelect,
}: {
  face: PartFaceCloudRow;
  highlighted: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const geometry = useMemo(() => {
    const verts = face.meshVertices ?? [];
    const indices = face.meshIndices ?? [];
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(verts.flat(), 3));
    if (indices.length >= 3) g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  }, [face.meshIndices, face.meshVertices]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  if (!face.meshVertices?.length || (face.meshIndices?.length ?? 0) < 3) return null;
  const active = highlighted || selected;
  return (
    <mesh geometry={geometry} renderOrder={active ? 3 : 2} onClick={(e) => { e.stopPropagation(); onSelect(); }}>
      <meshStandardMaterial
        color={active ? "#f59e0b" : face.colorHex || "#2563eb"}
        transparent
        opacity={active ? 0.95 : 0.5}
        /* 高亮面穿透渲染：相切面等窄条可能被零件自身完全遮住，核对时必须任何角度可见 */
        depthTest={active ? false : true}
        depthWrite={false}
        side={THREE.DoubleSide}
        polygonOffset
        polygonOffsetFactor={-2}
        polygonOffsetUnits={-2}
      />
    </mesh>
  );
}

function CameraResetOnLoad() {
  const { invalidate } = useThree();
  useEffect(() => invalidate(), [invalidate]);
  return null;
}

type OrbitLike = { target: THREE.Vector3; update: () => void };

/** 相机对焦到当前配合面（世界坐标包围盒）：小面（如相切接触条）不放大就看不见。 */
function FaceFocus({ box }: { box: THREE.Box3 | null }) {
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
    const dist = (radius / Math.sin(fov / 2)) * 1.35;
    camera.position.copy(center).addScaledVector(dir, dist);
    camera.lookAt(center);
    controls.target.copy(center);
    controls.update();
    invalidate();
  }, [box, camera, controls, invalidate]);
  return null;
}

export default function MateFaceGlbViewer({
  title,
  glbPath,
  faces,
  primaryKey,
  selectedKey,
  onSelect,
}: {
  title: string;
  glbPath: string;
  faces: PartFaceCloudRow[];
  /** 本预览对应的配合面（琥珀高亮），其余面以自身颜色半透明作上下文 */
  primaryKey?: string | null;
  selectedKey: string | null;
  onSelect: (key: string) => void;
}) {
  const [source, setSource] = useState("");
  const [scene, setScene] = useState<THREE.Group | null>(null);
  const [dracoLoader, setDracoLoader] = useState<DRACOLoader | null>(null);
  const [loadError, setLoadError] = useState("");
  const [overlayMatrix, setOverlayMatrix] = useState<THREE.Matrix4 | null>(null);
  useEffect(() => {
    let disposed = false;
    setScene(null);
    setDracoLoader(null);
    setLoadError("");
    const api = getElectronApi();
    const glbReady: Promise<string> = api?.readBinaryFile
      ? api.readBinaryFile(glbPath).then((base64) => `data:model/gltf-binary;base64,${base64}`)
      : Promise.resolve(fileUrl(glbPath));
    void Promise.all([glbReady, getDracoLoader()])
      .then(([src, loader]) => {
        if (!disposed) {
          setSource(src);
          setDracoLoader(loader);
        }
      })
      .catch((err: unknown) => {
        if (!disposed) setLoadError(err instanceof Error ? err.message : "GLB 文件读取失败");
      });
    return () => { disposed = true; };
  }, [glbPath]);

  useEffect(() => {
    if (!source || !dracoLoader) return;
    let disposed = false;
    const loader = new GLTFLoader();
    loader.setDRACOLoader(dracoLoader);
    loader.load(
      source,
      (gltf) => { if (!disposed) setScene(gltf.scene); },
      undefined,
      (err: unknown) => {
        if (!disposed) {
          setLoadError(err instanceof Error ? err.message : typeof err === "string" ? err : "GLB 解析失败");
        }
      },
    );
    return () => { disposed = true; };
  }, [source, dracoLoader]);

  // 对焦几何：当前高亮的配合面。面可能极小（如相切接触条只有几个三角形），
  // 相机必须放大到面包围盒，否则整件视图里看不见。包围盒要变换到 GLB 世界坐标。
  const focusFace = useMemo(
    () => faces.find((face) => faceKey(face) === primaryKey) ?? faces[0],
    [faces, primaryKey],
  );
  const focusGeometry = useMemo(() => {
    const verts = focusFace?.meshVertices ?? [];
    if (verts.length < 3) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(verts.flat(), 3));
    const indices = focusFace?.meshIndices ?? [];
    if (indices.length >= 3) g.setIndex(indices);
    g.computeBoundingBox();
    return g;
  }, [focusFace]);
  useEffect(() => () => focusGeometry?.dispose(), [focusGeometry]);
  const focusBox = useMemo(() => {
    const raw = focusGeometry?.boundingBox;
    if (!raw) return null;
    const box = raw.clone();
    if (overlayMatrix) box.applyMatrix4(overlayMatrix);
    return box;
  }, [focusGeometry, overlayMatrix]);
  return (
    <figure style={{ margin: 0 }}>
      <figcaption style={{ marginBottom: 6, fontWeight: 700 }}>{title} · {faces.length} 个配合面</figcaption>
      <div className="mate-annotation-viewer-wrap part-face-viewer-wrap" style={{ height: 460 }}>
        {loadError ? <p className="mate-annotation-preview-empty">GLB 加载失败：{loadError}</p> : !scene ? <p className="mate-annotation-preview-empty">正在加载 GLB…</p> : <Canvas camera={{ position: [0.22, 0.18, 0.28], fov: 38, near: 0.001, far: 100 }} dpr={[1, 2]} gl={{ antialias: true }}>
          <color attach="background" args={["#f8fafc"]} />
          <hemisphereLight intensity={1.4} groundColor="#cbd5e1" />
          <directionalLight position={[3, 4, 5]} intensity={2.2} />
          <GlbModel scene={scene} onOverlayMatrix={setOverlayMatrix} />
          {overlayMatrix && (
            <group matrixAutoUpdate={false} matrix={overlayMatrix}>
              {faces.map((face) => {
                const key = faceKey(face);
                return (
                  <MateSurface
                    key={key}
                    face={face}
                    highlighted={key === primaryKey}
                    selected={key === selectedKey}
                    onSelect={() => onSelect(key)}
                  />
                );
              })}
            </group>
          )}
          <OrbitControls makeDefault enableDamping />
          <FaceFocus box={focusBox} />
          <CameraResetOnLoad />
        </Canvas>}
      </div>
      <small>左拖旋转 · 右拖平移 · 滚轮缩放 · 单击彩色面核对 ID</small>
    </figure>
  );
}
