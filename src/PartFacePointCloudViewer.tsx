import { OrbitControls } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { colorForCategoryIndex, parsePoints, type Point3 } from "./mateAnnotationPointCloudVisual";
import type { PartFaceCloudRow } from "./partFaceAnnotationTypes";

const SELECTED_COLOR = "#f59e0b";
const BODY_COLOR = "#94a3b8";
const EDGE_OUTER_COLOR = "#111827";
const EDGE_HOLE_COLOR = "#64748b";
const CAMERA_DIR: Point3 = [0.55, 0.42, 0.72];
const CLICK_MOVE_PX = 6;
const FACE_PALETTE = [
  "#3b82f6",
  "#f97316",
  "#22c55e",
  "#a855f7",
  "#ef4444",
  "#06b6d4",
  "#eab308",
  "#ec4899",
  "#14b8a6",
  "#8b5cf6",
  "#84cc16",
  "#f43f5e",
  "#0ea5e9",
  "#d946ef",
  "#65a30d",
  "#fb7185",
];

export function faceKey(face: PartFaceCloudRow): string {
  return `${face.bodyName}\0${face.faceIndex}`;
}

export function displayName(face: PartFaceCloudRow): string {
  return face.faceLabel.trim() || face.predictedFaceLabel?.trim() || `面 ${face.faceIndex}`;
}

function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function colorForFace(face: PartFaceCloudRow): string {
  const custom = (face.colorHex ?? "").trim();
  if (custom) return custom.startsWith("#") ? custom : `#${custom}`;
  const labeled = face.faceLabel.trim();
  if (labeled) return colorForCategoryIndex(hashString(labeled));
  const predicted = face.predictedFaceLabel?.trim() ?? "";
  if (predicted) return colorForCategoryIndex(hashString(predicted));
  return FACE_PALETTE[Math.abs(face.faceIndex) % FACE_PALETTE.length];
}

type Bounds = { cx: number; cy: number; cz: number; radius: number };

type Guard = { x: number; y: number } | null;
type GuardRef = { current: Guard };

function collectFacePoints(face: PartFaceCloudRow): Point3[] {
  const out: Point3[] = [];
  const push = (raw?: number[][]) => {
    for (const p of parsePoints(raw)) out.push(p);
  };
  push(face.meshVertices);
  if (face.loops) {
    for (const loop of face.loops) push(loop.points);
  }
  push(face.points);
  return out;
}

function computeBounds(faces: PartFaceCloudRow[]): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  // 面片件的外形常比配合面大数十倍，必须一起参与取景，否则看不到配合面在零件上的位置。
  for (const face of faces) {
    for (const p of collectFacePoints(face)) {
      minX = Math.min(minX, p[0]);
      minY = Math.min(minY, p[1]);
      minZ = Math.min(minZ, p[2]);
      maxX = Math.max(maxX, p[0]);
      maxY = Math.max(maxY, p[1]);
      maxZ = Math.max(maxZ, p[2]);
    }
  }
  if (!Number.isFinite(minX)) return null;
  return {
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    cz: (minZ + maxZ) / 2,
    radius: Math.max(Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2, 1e-4),
  };
}

type FaceTriangles = { verts: Point3[]; indices: number[] };

function faceTriangles(face: PartFaceCloudRow): FaceTriangles | null {
  const verts = parsePoints(face.meshVertices);
  if (verts.length < 3) return null;
  const raw = face.meshIndices ?? [];
  const indices: number[] = [];
  if (raw.length >= 3) {
    for (let i = 0; i + 2 < raw.length; i += 3) {
      if (verts[raw[i]] && verts[raw[i + 1]] && verts[raw[i + 2]]) {
        indices.push(raw[i], raw[i + 1], raw[i + 2]);
      }
    }
  } else {
    for (let i = 0; i + 2 < verts.length; i += 3) indices.push(i, i + 1, i + 2);
  }
  return indices.length > 0 ? { verts, indices } : null;
}

/** 多个面的三角网格合并成一件实体底模；面之间顶点不共享，法线只面内平滑（圆柱光滑、棱边硬）。 */
function mergeFaceGeometry(rows: PartFaceCloudRow[]): THREE.BufferGeometry | null {
  const positions: number[] = [];
  const indices: number[] = [];
  let offset = 0;
  for (const face of rows) {
    const tris = faceTriangles(face);
    if (!tris) continue;
    for (const p of tris.verts) positions.push(p[0], p[1], p[2]);
    for (const idx of tris.indices) indices.push(idx + offset);
    offset += tris.verts.length;
  }
  if (indices.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

function loopSegments(rows: PartFaceCloudRow[], outer: boolean): THREE.BufferGeometry | null {
  const positions: number[] = [];
  for (const face of rows) {
    for (const loop of face.loops ?? []) {
      if ((loop.isOuter !== false) !== outer) continue;
      const pts = parsePoints(loop.points);
      for (let i = 0; i + 1 < pts.length; i++) {
        positions.push(pts[i][0], pts[i][1], pts[i][2], pts[i + 1][0], pts[i + 1][1], pts[i + 1][2]);
      }
      if (pts.length > 2) {
        const last = pts[pts.length - 1];
        const first = pts[0];
        positions.push(last[0], last[1], last[2], first[0], first[1], first[2]);
      }
    }
  }
  if (positions.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return g;
}

function faceLoopSegments(face: PartFaceCloudRow): THREE.BufferGeometry | null {
  const positions: number[] = [];
  for (const loop of face.loops ?? []) {
    const pts = parsePoints(loop.points);
    for (let i = 0; i + 1 < pts.length; i++) {
      positions.push(pts[i][0], pts[i][1], pts[i][2], pts[i + 1][0], pts[i + 1][1], pts[i + 1][2]);
    }
    if (pts.length > 2) {
      const last = pts[pts.length - 1];
      const first = pts[0];
      positions.push(last[0], last[1], last[2], first[0], first[1], first[2]);
    }
  }
  if (positions.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return g;
}

function cameraPoseFor(bounds: Bounds): { position: [number, number, number]; near: number; far: number } {
  const len = Math.hypot(CAMERA_DIR[0], CAMERA_DIR[1], CAMERA_DIR[2]) || 1;
  const dir = new THREE.Vector3(CAMERA_DIR[0] / len, CAMERA_DIR[1] / len, CAMERA_DIR[2] / len);
  const dist = (bounds.radius / Math.sin((38 / 2) * (Math.PI / 180))) * 1.22;
  return {
    position: [bounds.cx + dir.x * dist, bounds.cy + dir.y * dist, bounds.cz + dir.z * dist],
    near: Math.max(bounds.radius / 400, 0.002),
    far: dist + bounds.radius * 40,
  };
}

type OrbitLike = { target: THREE.Vector3; update: () => void };

/** 相机取景：整个零件（含面片底图）都在视野内。换零件或重置视角时重新取景，标注前后不乱跳。 */
function CameraRig({ sig, bounds, resetKey }: { sig: string; bounds: Bounds; resetKey: number }) {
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
  }, [sig, resetKey, controls, camera, bounds]);
  return null;
}

/** 无网格面的拾取半径：按零件尺寸比例换算成世界单位。 */
function PointsThreshold({ value }: { value: number }) {
  const raycaster = useThree((s) => s.raycaster);
  useEffect(() => {
    raycaster.params.Points = { threshold: value };
  }, [raycaster, value]);
  return null;
}

type GuardedEvent = { clientX: number; clientY: number; nativeEvent: MouseEvent; stopPropagation: () => void };

function useGuardedSelect(guardRef: GuardRef, onSelect: (key: string) => void, key: string) {
  return useCallback(
    (e: GuardedEvent) => {
      e.stopPropagation();
      const g = guardRef.current;
      if (!g) return;
      // 拖拽旋转结束的 click 不当作选面，和旧 canvas 版的 6px 判别一致。
      if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > CLICK_MOVE_PX) return;
      onSelect(key);
    },
    [guardRef, key, onSelect],
  );
}

const FaceOverlay = memo(function FaceOverlay({
  face,
  sig,
  selected,
  hovered,
  guardRef,
  onSelect,
  onHover,
}: {
  face: PartFaceCloudRow;
  sig: string;
  selected: boolean;
  hovered: boolean;
  guardRef: GuardRef;
  onSelect: (key: string) => void;
  onHover: (key: string | null) => void;
}) {
  const key = faceKey(face);
  const onClick = useGuardedSelect(guardRef, onSelect, key);
  const geometry = useMemo(() => {
    const tris = faceTriangles(face);
    if (!tris) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(tris.verts.flat(), 3));
    g.setIndex(tris.indices);
    g.computeVertexNormals();
    return g;
    // 几何只取决于采样数据，标注名称变化时复用，避免每次保存重建全部网格。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  useEffect(() => () => geometry?.dispose(), [geometry]);
  if (!geometry) return null;
  const labeled = !!face.faceLabel.trim();
  return (
    <mesh
      geometry={geometry}
      renderOrder={selected ? 3 : 2}
      onClick={onClick}
      onPointerOver={(e) => {
        e.stopPropagation();
        onHover(key);
      }}
      onPointerOut={() => onHover(null)}
    >
      <meshStandardMaterial
        color={selected || hovered ? SELECTED_COLOR : colorForFace(face)}
        transparent
        opacity={selected ? 0.95 : hovered ? 0.78 : labeled ? 0.55 : 0.4}
        depthWrite={false}
        side={THREE.DoubleSide}
        polygonOffset
        polygonOffsetFactor={-2}
        polygonOffsetUnits={-2}
      />
    </mesh>
  );
});

const FacePoints = memo(function FacePoints({
  face,
  sig,
  selected,
  guardRef,
  onSelect,
}: {
  face: PartFaceCloudRow;
  sig: string;
  selected: boolean;
  guardRef: GuardRef;
  onSelect: (key: string) => void;
}) {
  const key = faceKey(face);
  const onClick = useGuardedSelect(guardRef, onSelect, key);
  const geometry = useMemo(() => {
    const pts = parsePoints(face.points);
    if (pts.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts.flat(), 3));
    return g;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  useEffect(() => () => geometry?.dispose(), [geometry]);
  if (!geometry) return null;
  return (
    <points geometry={geometry} renderOrder={2} onClick={onClick}>
      <pointsMaterial
        color={selected ? SELECTED_COLOR : colorForFace(face)}
        size={5}
        sizeAttenuation={false}
        transparent
        opacity={0.85}
        depthWrite={false}
      />
    </points>
  );
});

function useGeomSignature(faces: PartFaceCloudRow[]): string {
  return useMemo(
    () =>
      faces
        .map(
          (f) =>
            `${faceKey(f)}#${f.meshVertices?.length ?? 0}#${f.meshIndices?.length ?? 0}#${
              f.loops?.length ?? 0
            }#${f.points?.length ?? 0}`,
        )
        .join("|"),
    [faces],
  );
}

function useDisposableGeometry(
  build: () => THREE.BufferGeometry | null,
  sig: string,
): THREE.BufferGeometry | null {
  const geometry = useMemo(build, [sig]);
  useEffect(() => () => geometry?.dispose(), [geometry]);
  return geometry;
}

export default function PartFacePointCloudViewer({
  faces,
  selectedKey,
  onSelect,
}: {
  faces: PartFaceCloudRow[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const guardRef = useRef<Guard>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);

  const geomSig = useGeomSignature(faces);
  const facesRef = useRef(faces);
  facesRef.current = faces;

  const bounds = useMemo(() => computeBounds(facesRef.current), [geomSig]);

  const bodyGeometry = useDisposableGeometry(
    () => mergeFaceGeometry(facesRef.current.filter((f) => f.isBackground !== true)),
    geomSig,
  );
  const outerEdges = useDisposableGeometry(() => loopSegments(facesRef.current, true), geomSig);
  const holeEdges = useDisposableGeometry(() => loopSegments(facesRef.current, false), geomSig);

  const bgGroups = useMemo(() => {
    const byColor = new Map<string, PartFaceCloudRow[]>();
    for (const face of facesRef.current) {
      if (face.isBackground !== true || !faceTriangles(face)) continue;
      const color = (face.colorHex ?? "").trim() || BODY_COLOR;
      const rows = byColor.get(color) ?? [];
      rows.push(face);
      byColor.set(color, rows);
    }
    return [...byColor.entries()].map(([color, rows]) => ({
      color,
      geometry: mergeFaceGeometry(rows),
    }));
  }, [geomSig]);
  useEffect(
    () => () => {
      for (const g of bgGroups) g.geometry?.dispose();
    },
    [bgGroups],
  );

  const selectedFace = useMemo(
    () => faces.find((f) => !f.isBackground && faceKey(f) === selectedKey) ?? null,
    [faces, selectedKey],
  );
  const selectedLoops = useDisposableGeometry(
    () => (selectedFace ? faceLoopSegments(selectedFace) : null),
    `${geomSig}\0${selectedKey ?? ""}`,
  );

  const meshlessFaces = useMemo(
    () =>
      faces.filter(
        (f) =>
          f.isBackground !== true
          && !faceTriangles(f)
          && parsePoints(f.points).length > 0,
      ),
    [faces],
  );

  const labeledNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const face of faces) {
      const name = face.faceLabel.trim() || face.predictedFaceLabel?.trim();
      if (!name) continue;
      if (!names.has(name)) names.set(name, colorForFace(face));
    }
    return [...names.entries()];
  }, [faces]);

  if (!bounds) {
    return <div className="mate-annotation-preview-empty">当前零件没有可显示的面几何。</div>;
  }

  const initialPose = cameraPoseFor(bounds);
  const rigSig = `${geomSig}\0${faces[0]?.partPath ?? ""}`;

  return (
    <div className="mate-annotation-viewer">
      <div className="mate-annotation-viewer-toolbar">
        <span>实体着色 · 彩色=各面 · 悬停高亮 · 单击选面 · 左拖旋转 · 中键/右拖平移 · 滚轮缩放 · 双击复位</span>
        <button type="button" className="part-drawing-btn" onClick={() => setResetKey((k) => k + 1)}>
          重置视角
        </button>
      </div>
      <div
        ref={wrapRef}
        className="mate-annotation-viewer-wrap part-face-viewer-wrap"
        style={{ cursor: hoveredKey ? "pointer" : "grab" }}
        onPointerDownCapture={(e) => {
          guardRef.current = { x: e.clientX, y: e.clientY };
        }}
        onDoubleClick={() => setResetKey((k) => k + 1)}
      >
        <Canvas
          camera={{
            position: initialPose.position,
            fov: 38,
            near: initialPose.near,
            far: initialPose.far,
          }}
          dpr={[1, 2]}
          gl={{ antialias: true }}
        >
          <color attach="background" args={["#f8fafc"]} />
          <hemisphereLight intensity={1.4} groundColor="#cbd5e1" />
          <directionalLight position={[3, 4, 5]} intensity={2.2} />
          {bodyGeometry ? (
            <mesh geometry={bodyGeometry} renderOrder={0}>
              <meshStandardMaterial color={BODY_COLOR} roughness={0.72} metalness={0.04} />
            </mesh>
          ) : null}
          {bgGroups.map(
            (g) =>
              g.geometry ? (
                <mesh key={`bg-${g.color}`} geometry={g.geometry} renderOrder={1}>
                  <meshStandardMaterial
                    color={g.color}
                    transparent
                    opacity={0.3}
                    depthWrite={false}
                    side={THREE.DoubleSide}
                  />
                </mesh>
              ) : null,
          )}
          {outerEdges ? (
            <lineSegments geometry={outerEdges} renderOrder={1}>
              <lineBasicMaterial
                color={EDGE_OUTER_COLOR}
                transparent
                opacity={0.9}
                polygonOffset
                polygonOffsetFactor={-1}
                polygonOffsetUnits={-4}
              />
            </lineSegments>
          ) : null}
          {holeEdges ? (
            <lineSegments geometry={holeEdges} renderOrder={1}>
              <lineBasicMaterial
                color={EDGE_HOLE_COLOR}
                transparent
                opacity={0.8}
                polygonOffset
                polygonOffsetFactor={-1}
                polygonOffsetUnits={-4}
              />
            </lineSegments>
          ) : null}
          {faces.map((face) => {
            if (face.isBackground === true || !faceTriangles(face)) return null;
            const key = faceKey(face);
            return (
              <FaceOverlay
                key={key}
                face={face}
                sig={geomSig}
                selected={key === selectedKey}
                hovered={key === hoveredKey}
                guardRef={guardRef}
                onSelect={onSelect}
                onHover={setHoveredKey}
              />
            );
          })}
          {meshlessFaces.map((face) => {
            const key = faceKey(face);
            return (
              <FacePoints
                key={key}
                face={face}
                sig={geomSig}
                selected={key === selectedKey}
                guardRef={guardRef}
                onSelect={onSelect}
              />
            );
          })}
          {selectedLoops ? (
            <lineSegments geometry={selectedLoops} renderOrder={4}>
              <lineBasicMaterial color={SELECTED_COLOR} transparent />
            </lineSegments>
          ) : null}
          <PointsThreshold value={bounds.radius * 0.012} />
          <OrbitControls
            makeDefault
            enableDamping
            // 默认中键是缩放；中键拖动平移更顺手（右键仍平移）
            mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN }}
          />
          <CameraRig sig={rigSig} bounds={bounds} resetKey={resetKey} />
        </Canvas>
      </div>
      <ul className="mate-annotation-viewer-legend">
        <li>
          <span className="mate-annotation-legend-swatch" style={{ background: FACE_PALETTE[0] }} />
          未标注面（按索引上色）
        </li>
        <li>
          <span className="mate-annotation-legend-swatch" style={{ background: SELECTED_COLOR }} />
          当前选中
        </li>
        {labeledNames.slice(0, 8).map(([name, color]) => (
          <li key={name}>
            <span className="mate-annotation-legend-swatch" style={{ background: color }} />
            {name}
          </li>
        ))}
      </ul>
    </div>
  );
}

