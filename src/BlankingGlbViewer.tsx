import { OrbitControls } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { loadGlbScene } from "./glbLoader";

const SELECTED_COLOR = "#f59e0b";
const HOVER_COLOR = "#fbbf24";
const BODY_COLOR = "#9aa5b1";
const UNMATCHED_COLOR = "#7d8590";
const CAMERA_DIR: [number, number, number] = [0.55, 0.42, 0.72];
const CLICK_MOVE_PX = 6;

export type BlankingViewerRow = {
  key: string;
  partName: string;
  partType: string;
  quantity: number;
  prepQuantity: number;
};

type MeshEntry = {
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  /** 命中的 BOM 行 key；null = 未匹配（深灰，不可选） */
  rowKey: string | null;
  label: string;
};

type SceneMapping = {
  scene: THREE.Group;
  entries: MeshEntry[];
  entryByUuid: Map<string, MeshEntry>;
  matchedCount: number;
  bounds: { cx: number; cy: number; cz: number; radius: number } | null;
};

function normalizeName(name: string): string {
  return name.trim().replace(/\.(sldprt|sldasm)$/i, "").toLocaleLowerCase();
}

/** 去掉实例序号后缀（如 滚筒08a-1-双塔-17 → 滚筒08a-1-双塔），装配体 GLB 节点与 BOM 行口径可能不同 */
function baseName(name: string): string {
  return normalizeName(name).replace(/-\d+$/, "");
}

/** 同一 base 可能对应多个实例行（-21/-22 …），按名字排序保证映射稳定 */
function pickBaseRow(rows: string[]): string {
  return [...rows].sort((a, b) => a.localeCompare(b))[0] ?? "";
}

/**
 * 把 SolidWorks 装配体 GLB（场景根=空壳 current + 整机节点；整机子节点=组件实例，带 -N 后缀）
 * 的每个 mesh 映射回 BOM 行。BOM 行名是文档名（不带实例后缀），所以去后缀的 base 匹配是主力；
 * 下料关心的是具体零件文档，叶子零件名优先于顶层组件名。
 * mesh 替换成独立材质以便逐件改色；事件统一挂在场景 primitive 上冒泡（mesh 不能重复挂载）。
 */
function buildSceneMapping(scene: THREE.Group, rows: BlankingViewerRow[]): SceneMapping {
  const byExact = new Map<string, string[]>();
  const byBase = new Map<string, string[]>();
  for (const row of rows) {
    const exact = normalizeName(row.partName);
    if (exact) byExact.set(exact, [...(byExact.get(exact) ?? []), row.key]);
    const base = baseName(row.partName);
    if (base) byBase.set(base, [...(byBase.get(base) ?? []), row.key]);
  }

  const hasMeshDeep = (object: THREE.Object3D): boolean => {
    let found = false;
    object.traverse((n) => {
      if (n instanceof THREE.Mesh) found = true;
    });
    return found;
  };

  // 下钻到整机根：跳过空壳/单链节点（current、整机名等），停在含多个几何子树的分叉层
  let asmRoot: THREE.Object3D = scene;
  for (;;) {
    const candidates = asmRoot.children.filter(hasMeshDeep);
    if (candidates.length !== 1) break;
    const only = candidates[0];
    if (only instanceof THREE.Mesh) break;
    asmRoot = only;
    if (asmRoot.children.filter(hasMeshDeep).length > 1) break;
  }

  const entries: MeshEntry[] = [];
  const matchRowKey = (...names: Array<string | undefined>): string | null => {
    for (const name of names) {
      if (!name) continue;
      const exact = byExact.get(normalizeName(name));
      if (exact && exact.length > 0) return exact[0];
    }
    for (const name of names) {
      if (!name) continue;
      const bucket = byBase.get(baseName(name));
      if (bucket && bucket.length > 0) return pickBaseRow(bucket);
    }
    return null;
  };

  // chain: 自整机根到当前节点之名（不含 mesh 自身）；匹配顺序=叶子名最优先，其次沿祖先链由近及远
  const visit = (node: THREE.Object3D, chain: string[]) => {
    for (const child of node.children) {
      const name = child.name?.trim() || undefined;
      if (child instanceof THREE.Mesh) {
        const rowKey = matchRowKey(name, ...[...chain].reverse());
        const material = new THREE.MeshStandardMaterial({
          color: BODY_COLOR,
          roughness: 0.72,
          metalness: 0.04,
        });
        // 原材质不再被引用（GLTF 材质可能多件共享，重复 dispose 无害），避免重载时泄漏
        const old = child.material;
        if (old && !Array.isArray(old)) old.dispose();
        child.material = material;
        entries.push({
          mesh: child,
          material,
          rowKey,
          label: name ?? chain[chain.length - 1] ?? "未命名组件",
        });
      } else {
        visit(child, name ? [...chain, name] : chain);
      }
    }
  };
  for (const top of asmRoot.children) {
    const topName = top.name?.trim() || undefined;
    visit(top, topName ? [topName] : []);
  }

  const box = new THREE.Box3().setFromObject(scene);
  let bounds: SceneMapping["bounds"] = null;
  if (Number.isFinite(box.min.x)) {
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    bounds = {
      cx: sphere.center.x,
      cy: sphere.center.y,
      cz: sphere.center.z,
      radius: Math.max(sphere.radius, 1e-4),
    };
  }
  return {
    scene,
    entries,
    entryByUuid: new Map(entries.map((entry) => [entry.mesh.uuid, entry])),
    matchedCount: entries.filter((entry) => entry.rowKey).length,
    bounds,
  };
}

function cameraPoseFor(bounds: NonNullable<SceneMapping["bounds"]>): {
  position: [number, number, number];
  near: number;
  far: number;
} {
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

function CameraRig({
  sig,
  bounds,
  resetKey,
}: {
  sig: string;
  bounds: NonNullable<SceneMapping["bounds"]>;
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
  }, [sig, resetKey, controls, camera, bounds]);
  return null;
}

type R3fObjectEvent = {
  object: THREE.Object3D;
  stopPropagation: () => void;
};

export default function BlankingGlbViewer({
  glbPath,
  rows,
  selectedKeys,
  onToggleRowKey,
  onHoverRowKey,
}: {
  glbPath: string;
  rows: BlankingViewerRow[];
  selectedKeys: Set<string>;
  onToggleRowKey: (rowKey: string) => void;
  onHoverRowKey?: (rowKey: string | null) => void;
}) {
  const [loadError, setLoadError] = useState("");
  const [mapping, setMapping] = useState<SceneMapping | null>(null);
  const [hovered, setHovered] = useState<MeshEntry | null>(null);
  const [resetKey, setResetKey] = useState(0);
  /** pointerdown 与最新位置；单击拾取要求位移 ≤ CLICK_MOVE_PX，排除拖拽旋转 */
  const downRef = useRef<{ x: number; y: number } | null>(null);
  const lastRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let disposed = false;
    setMapping(null);
    setHovered(null);
    setLoadError("");
    loadGlbScene(glbPath)
      .then((scene) => {
        if (disposed) return;
        setMapping(buildSceneMapping(scene, rows));
      })
      .catch((err: unknown) => {
        if (!disposed) setLoadError(err instanceof Error ? err.message : "GLB 加载失败");
      });
    return () => {
      disposed = true;
    };
    // 行名集合只影响映射结果，加载完成时取当次值即可；行内勾选变化不重建几何
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [glbPath]);

  // 卸载/换 GLB 时释放替换材质
  useEffect(() => {
    const map = mapping;
    return () => {
      if (!map) return;
      map.scene.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          (node.material as THREE.Material | undefined)?.dispose?.();
        }
      });
    };
  }, [mapping]);

  // 选中/悬停状态 → 颜色（每个 mesh 独立材质，改色即选中反馈）
  useEffect(() => {
    if (!mapping) return;
    for (const entry of mapping.entries) {
      const selected = !!entry.rowKey && selectedKeys.has(entry.rowKey);
      const isHover = hovered?.mesh === entry.mesh;
      if (selected) {
        entry.material.color.set(SELECTED_COLOR);
        entry.material.emissive.set("#b45309");
        entry.material.emissiveIntensity = 0.28;
      } else if (isHover && entry.rowKey) {
        entry.material.color.set(HOVER_COLOR);
        entry.material.emissive.set("#000000");
        entry.material.emissiveIntensity = 0;
      } else {
        entry.material.color.set(entry.rowKey ? BODY_COLOR : UNMATCHED_COLOR);
        entry.material.emissive.set("#000000");
        entry.material.emissiveIntensity = 0;
      }
    }
  }, [mapping, selectedKeys, hovered]);

  const handleSceneClick = useCallback(
    (e: R3fObjectEvent) => {
      e.stopPropagation();
      const entry = mapping?.entryByUuid.get(e.object.uuid);
      if (!entry?.rowKey) return;
      const down = downRef.current;
      const last = lastRef.current;
      if (down && last && Math.hypot(last.x - down.x, last.y - down.y) > CLICK_MOVE_PX) return;
      onToggleRowKey(entry.rowKey);
    },
    [mapping, onToggleRowKey],
  );

  const handleSceneMove = useCallback(
    (e: R3fObjectEvent) => {
      e.stopPropagation();
      const entry = mapping?.entryByUuid.get(e.object.uuid) ?? null;
      setHovered((previous) => (previous?.mesh === entry?.mesh && previous !== null ? previous : entry));
    },
    [mapping],
  );

  const handleSceneOut = useCallback(() => setHovered(null), []);

  const hoverRowKey = hovered?.rowKey ?? null;
  useEffect(() => {
    onHoverRowKey?.(hoverRowKey);
  }, [hoverRowKey, onHoverRowKey]);

  const rowByKey = useMemo(() => new Map(rows.map((row) => [row.key, row])), [rows]);
  const initialPose = mapping?.bounds ? cameraPoseFor(mapping.bounds) : null;
  const hoveredRow = hoverRowKey ? rowByKey.get(hoverRowKey) : undefined;

  return (
    <div className="mate-annotation-viewer">
      <div className="mate-annotation-viewer-toolbar">
        <span>
          单击零件＝勾选/取消下料（选中变橙）· 左拖旋转 · 中键/右拖平移 · 滚轮缩放 · 双击复位
          {mapping ? ` · 已匹配 ${mapping.matchedCount}/${mapping.entries.length} 个几何件` : ""}
        </span>
        <button type="button" className="part-drawing-btn" onClick={() => setResetKey((k) => k + 1)}>
          重置视角
        </button>
      </div>
      <div
        className="mate-annotation-viewer-wrap part-face-viewer-wrap blanking-glb-wrap"
        style={{ cursor: hovered ? "pointer" : "grab" }}
        onPointerDownCapture={(e) => {
          downRef.current = { x: e.clientX, y: e.clientY };
          lastRef.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerMoveCapture={(e) => {
          lastRef.current = { x: e.clientX, y: e.clientY };
        }}
        onDoubleClick={() => setResetKey((k) => k + 1)}
        onPointerLeave={() => setHovered(null)}
      >
        {loadError ? (
          <p className="mate-annotation-preview-empty">GLB 加载失败：{loadError}</p>
        ) : !mapping || !initialPose || !mapping.bounds ? (
          <p className="mate-annotation-preview-empty">正在加载整机 GLB…</p>
        ) : (
          <Canvas
            camera={{ position: initialPose.position, fov: 38, near: initialPose.near, far: initialPose.far }}
            dpr={[1, 2]}
            gl={{ antialias: true }}
          >
            <color attach="background" args={["#f8fafc"]} />
            <hemisphereLight intensity={1.4} groundColor="#cbd5e1" />
            <directionalLight position={[3, 4, 5]} intensity={2.2} />
            <primitive
              object={mapping.scene}
              onClick={handleSceneClick}
              onPointerMove={handleSceneMove}
              onPointerOut={handleSceneOut}
            />
            <OrbitControls
              makeDefault
              enableDamping
              // 默认中键是缩放；下料选件时中键拖动平移更顺手（右键仍平移）
              mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN }}
            />
            <CameraRig sig={glbPath} bounds={mapping.bounds} resetKey={resetKey} />
          </Canvas>
        )}
        {hoveredRow ? (
          <div className="blanking-glb-hover-tip">
            {hoveredRow.partName}（{hoveredRow.partType} · BOM {hoveredRow.quantity || "—"} · 备料 {hoveredRow.prepQuantity}）
            {hovered?.rowKey ? null : " · 未匹配 BOM 行"}
          </div>
        ) : null}
      </div>
      <ul className="mate-annotation-viewer-legend mate-annotation-viewer-legend-row">
        <li>
          <span className="mate-annotation-legend-swatch" style={{ background: SELECTED_COLOR }} />
          已选下料
        </li>
        <li>
          <span className="mate-annotation-legend-swatch" style={{ background: BODY_COLOR }} />
          未选
        </li>
        <li>
          <span className="mate-annotation-legend-swatch" style={{ background: UNMATCHED_COLOR }} />
          未匹配 BOM 行
        </li>
      </ul>
    </div>
  );
}
