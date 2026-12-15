import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Canvas, type ThreeEvent } from "@react-three/fiber";
import { GizmoHelper, GizmoViewport, Grid, OrbitControls, TransformControls } from "@react-three/drei";
import * as THREE from "three";
import { STLExporter } from "three-stdlib";
import { readScopedLocal, writeScopedLocal } from "./instanceScope";

/**
 * 机械组合建模：用基础零件拼装装配体。
 * 零件位置单位为毫米，Y 轴向上，地面网格在 y=0 平面。
 */

type Vec3 = [number, number, number];

type PartType = "box" | "cylinder" | "sphere" | "cone" | "torus" | "gear" | "shaft" | "washer" | "bracket";
type NodeKind = "part" | "group";
type TransformMode = "translate" | "rotate" | "scale";

interface SceneNode {
  id: string;
  kind: NodeKind;
  /** 只有 part 节点有类型；group 节点为 undefined。 */
  type?: PartType;
  name: string;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  parentId: string | null;
}

interface SceneFile {
  kind: string;
  version: number;
  nodes: SceneNode[];
}

const STORAGE_KEY = "mech-assembly-scene-v1";
const SCENE_KIND = "mech-assembly.scene";
const ROTATION_SNAP_DEG = 15;

const PART_ORDER: PartType[] = ["box", "cylinder", "sphere", "cone", "torus", "gear", "shaft", "washer", "bracket"];

const PART_META: Record<PartType, { label: string; color: string }> = {
  box: { label: "方块", color: "#8ea3b9" },
  cylinder: { label: "圆柱", color: "#93a8bd" },
  sphere: { label: "球", color: "#8aa6c4" },
  cone: { label: "圆锥", color: "#9aacbd" },
  torus: { label: "圆环", color: "#b5a06a" },
  gear: { label: "齿轮", color: "#c2a65c" },
  shaft: { label: "轴", color: "#b3bfca" },
  washer: { label: "垫片", color: "#b5a06a" },
  bracket: { label: "L 型支架", color: "#8b9bab" },
};

const TAU = Math.PI * 2;

function makeGearGeometry(): THREE.BufferGeometry {
  const teeth = 14;
  const rootR = 13;
  const tipR = 17;
  const bore = 5.5;
  const thickness = 7;
  const shape = new THREE.Shape();
  const step = TAU / teeth;
  for (let i = 0; i < teeth; i += 1) {
    const a = i * step;
    const points: Array<[number, number]> = [
      [Math.cos(a) * rootR, Math.sin(a) * rootR],
      [Math.cos(a + step * 0.18) * tipR, Math.sin(a + step * 0.18) * tipR],
      [Math.cos(a + step * 0.36) * tipR, Math.sin(a + step * 0.36) * tipR],
      [Math.cos(a + step * 0.5) * rootR, Math.sin(a + step * 0.5) * rootR],
    ];
    points.forEach(([x, y], index) => {
      if (i === 0 && index === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    });
  }
  shape.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, bore, 0, TAU, true);
  shape.holes.push(hole);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 24,
  });
  geometry.translate(0, 0, -thickness / 2);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

function makeRingGeometry(outer: number, inner: number, thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, 0, TAU, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, inner, 0, TAU, true);
  shape.holes.push(hole);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 40,
  });
  geometry.translate(0, 0, -thickness / 2);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

function makeBracketGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(30, 0);
  shape.lineTo(30, 5);
  shape.lineTo(5, 5);
  shape.lineTo(5, 25);
  shape.lineTo(0, 25);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 18,
    bevelEnabled: false,
  });
  geometry.center();
  return geometry;
}

function makePartGeometry(type: PartType): THREE.BufferGeometry {
  switch (type) {
    case "box":
      return new THREE.BoxGeometry(26, 26, 26);
    case "cylinder":
      return new THREE.CylinderGeometry(13, 13, 26, 36);
    case "sphere":
      return new THREE.SphereGeometry(15, 26, 16);
    case "cone":
      return new THREE.ConeGeometry(13, 26, 36);
    case "torus": {
      const geometry = new THREE.TorusGeometry(15, 4.5, 14, 32);
      geometry.rotateX(Math.PI / 2);
      return geometry;
    }
    case "gear":
      return makeGearGeometry();
    case "shaft":
      return new THREE.CylinderGeometry(4, 4, 64, 24);
    case "washer":
      return makeRingGeometry(10, 5, 2.6);
    case "bracket":
      return makeBracketGeometry();
  }
}

const geometryCache = new Map<PartType, THREE.BufferGeometry>();

function partGeometry(type: PartType): THREE.BufferGeometry {
  let geometry = geometryCache.get(type);
  if (!geometry) {
    geometry = makePartGeometry(type);
    geometry.computeBoundingBox();
    geometryCache.set(type, geometry);
  }
  return geometry;
}

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function roundVec(values: Vec3, digits = 3): Vec3 {
  return [round(values[0], digits), round(values[1], digits), round(values[2], digits)];
}

function formatNumber(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

function isVec3(value: unknown): value is Vec3 {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((item) => typeof item === "number" && Number.isFinite(item))
  );
}

function baseName(kind: NodeKind, type?: PartType): string {
  return kind === "part" && type ? PART_META[type].label : "装配组";
}

function uniqueName(used: Set<string>, kind: NodeKind, type?: PartType): string {
  const label = baseName(kind, type);
  let index = 1;
  while (used.has(`${label} ${index}`)) index += 1;
  const name = `${label} ${index}`;
  used.add(name);
  return name;
}

function sanitizeNodes(raw: unknown): SceneNode[] | null {
  if (!Array.isArray(raw)) return null;
  const nodes: SceneNode[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const kind: NodeKind | null = record.kind === "group" ? "group" : record.kind === "part" ? "part" : null;
    if (!kind) continue;
    const id = typeof record.id === "string" && record.id.length > 0 ? record.id : newId();
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const type: PartType | undefined =
      kind === "part"
        ? typeof record.type === "string" && record.type in PART_META
          ? (record.type as PartType)
          : "box"
        : undefined;
    nodes.push({
      id,
      kind,
      type,
      name:
        typeof record.name === "string" && record.name.trim().length > 0
          ? record.name
          : baseName(kind, type),
      position: isVec3(record.position) ? [...record.position] : [0, 0, 0],
      rotation: isVec3(record.rotation) ? [...record.rotation] : [0, 0, 0],
      scale: isVec3(record.scale)
        ? [
            record.scale[0] === 0 ? 1 : record.scale[0],
            record.scale[1] === 0 ? 1 : record.scale[1],
            record.scale[2] === 0 ? 1 : record.scale[2],
          ]
        : [1, 1, 1],
      parentId: typeof record.parentId === "string" && record.parentId.length > 0 ? record.parentId : null,
    });
  }
  // 清理指向不存在父节点的引用与父链环
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) {
    if (node.parentId && !byId.has(node.parentId)) node.parentId = null;
  }
  for (const node of nodes) {
    const visited = new Set<string>();
    let current: SceneNode | undefined = node;
    while (current && current.parentId) {
      if (visited.has(current.id)) {
        node.parentId = null;
        break;
      }
      visited.add(current.id);
      const parent = byId.get(current.parentId);
      if (!parent) {
        node.parentId = null;
        break;
      }
      current = parent;
    }
  }
  return nodes;
}

function loadNodes(): SceneNode[] {
  try {
    const raw = readScopedLocal(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { nodes?: unknown };
    return sanitizeNodes(parsed?.nodes) ?? [];
  } catch {
    return [];
  }
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function localMatrix(node: SceneNode): THREE.Matrix4 {
  const position = new THREE.Vector3(node.position[0], node.position[1], node.position[2]);
  const rotation = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(node.rotation[0], node.rotation[1], node.rotation[2], "XYZ"),
  );
  const scale = new THREE.Vector3(node.scale[0], node.scale[1], node.scale[2]);
  return new THREE.Matrix4().compose(position, rotation, scale);
}

function decomposeMatrix(matrix: THREE.Matrix4): { position: Vec3; rotation: Vec3; scale: Vec3 } {
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  matrix.decompose(position, quaternion, scale);
  const euler = new THREE.Euler().setFromQuaternion(quaternion, "XYZ");
  return {
    position: roundVec([position.x, position.y, position.z]),
    rotation: roundVec([euler.x, euler.y, euler.z], 5),
    scale: roundVec([scale.x, scale.y, scale.z]),
  };
}

/** 左侧场景树用的递归行渲染数据 */
interface SceneTreeProps {
  childrenByParent: Map<string | null, SceneNode[]>;
  registerObject: (id: string, object: THREE.Object3D | null) => void;
  highlightIds: Set<string>;
  isGizmoBusy: () => boolean;
  onSelect: (id: string, additive: boolean) => void;
  onHoverPart: (hovered: boolean) => void;
}

interface SceneNodeViewProps extends SceneTreeProps {
  node: SceneNode;
}

function SceneNodeView({ node, childrenByParent, highlightIds, registerObject, isGizmoBusy, onSelect, onHoverPart }: SceneNodeViewProps) {
  const part = node.kind === "part" ? node.type ?? "box" : null;
  const highlight = highlightIds.has(node.id);
  const children = childrenByParent.get(node.id) ?? [];
  const setObjectRef = useCallback(
    (object: THREE.Object3D | null) => registerObject(node.id, object),
    [node.id, registerObject],
  );
  return (
    <group
      position={node.position}
      rotation={node.rotation}
      scale={node.scale}
      ref={setObjectRef}
    >
      {part ? (
        <mesh
          geometry={partGeometry(part)}
          onClick={(event: ThreeEvent<MouseEvent>) => {
            if (event.delta > 4 || isGizmoBusy()) return;
            event.stopPropagation();
            const additive = event.nativeEvent.ctrlKey || event.nativeEvent.metaKey || event.nativeEvent.shiftKey;
            onSelect(node.id, additive);
          }}
          onPointerOver={(event: ThreeEvent<PointerEvent>) => {
            event.stopPropagation();
            onHoverPart(true);
          }}
          onPointerOut={() => onHoverPart(false)}
        >
          <meshStandardMaterial
            color={PART_META[part].color}
            metalness={0.35}
            roughness={0.42}
            emissive={highlight ? "#f59e0b" : "#000000"}
            emissiveIntensity={highlight ? 0.55 : 0}
          />
        </mesh>
      ) : null}
      {children.map((child) => (
        <SceneNodeView
          key={child.id}
          node={child}
          childrenByParent={childrenByParent}
          highlightIds={highlightIds}
          registerObject={registerObject}
          isGizmoBusy={isGizmoBusy}
          onSelect={onSelect}
          onHoverPart={onHoverPart}
        />
      ))}
    </group>
  );
}

function NumField({
  value,
  onChange,
  step,
}: {
  value: number;
  onChange: (value: number) => void;
  step: number;
}) {
  const [text, setText] = useState(() => formatNumber(value));
  useEffect(() => {
    setText(formatNumber(value));
  }, [value]);
  const commit = (raw: string) => {
    const parsed = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(parsed)) {
      setText(formatNumber(value));
      return;
    }
    onChange(parsed);
  };
  return (
    <input
      value={text}
      step={step}
      onChange={(event) => setText(event.target.value)}
      onBlur={(event) => commit(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          commit((event.target as HTMLInputElement).value);
          (event.target as HTMLInputElement).blur();
        } else if (event.key === "Escape") {
          setText(formatNumber(value));
        }
      }}
      style={inputStyle}
    />
  );
}

function Vec3Fields({
  label,
  values,
  onChange,
  step = 1,
}: {
  label: string;
  values: Vec3;
  onChange: (values: Vec3) => void;
  step?: number;
}) {
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ fontSize: 12, color: "#4e5969", marginBottom: 4 }}>{label}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6 }}>
        {(["X", "Y", "Z"] as const).map((axis, index) => (
          <label key={axis} style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11, color: "#86909c" }}>
            {axis}
            <NumField
              value={values[index]}
              step={step}
              onChange={(next) => {
                const copy = values.slice() as Vec3;
                copy[index] = next;
                onChange(copy);
              }}
            />
          </label>
        ))}
      </div>
    </div>
  );
}

export default function MechAssemblyPage() {
  const [nodes, setNodes] = useState<SceneNode[]>(() => loadNodes());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [mode, setMode] = useState<TransformMode>("translate");
  const [snap, setSnap] = useState(true);
  const [snapStep, setSnapStep] = useState(5);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedObject, setSelectedObject] = useState<THREE.Object3D | null>(null);

  const objectsRef = useRef(new Map<string, THREE.Object3D>());
  const gizmoBusyRef = useRef(false);
  const gizmoReleaseTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const registerObject = useCallback((id: string, object: THREE.Object3D | null) => {
    if (object) objectsRef.current.set(id, object);
    else objectsRef.current.delete(id);
  }, []);

  const isGizmoBusy = useCallback(() => gizmoBusyRef.current, []);

  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, SceneNode[]>();
    for (const node of nodes) {
      const key = node.parentId ?? null;
      const list = map.get(key);
      if (list) list.push(node);
      else map.set(key, [node]);
    }
    return map;
  }, [nodes]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const highlightIds = useMemo(() => {
    const result = new Set<string>();
    const visit = (id: string) => {
      if (result.has(id)) return;
      result.add(id);
      for (const child of childrenByParent.get(id) ?? []) visit(child.id);
    };
    for (const id of selectedIds) visit(id);
    return result;
  }, [selectedIds, childrenByParent]);

  const selectedNodes = useMemo(
    () => nodes.filter((node) => selectedIds.includes(node.id)),
    [nodes, selectedIds],
  );
  const singleSelectedId = selectedIds.length === 1 ? selectedIds[0] : null;
  const selectedNode = singleSelectedId ? nodes.find((node) => node.id === singleSelectedId) ?? null : null;

  useEffect(() => {
    if (!selectedNode) {
      setSelectedObject(null);
      return undefined;
    }
    // Canvas 内部的 R3F 子树在独立 root 里提交，外层 effect 触发时新对象的 ref 可能还没挂上；
    // 没取到就逐帧重试，直到 TransformControls 能挂到真正的 Object3D 上。
    let cancelled = false;
    let frame = 0;
    const resolveSelectedObject = () => {
      if (cancelled) return;
      const object = objectsRef.current.get(selectedNode.id) ?? null;
      setSelectedObject((previous) => (previous === object ? previous : object));
      if (!object) frame = window.requestAnimationFrame(resolveSelectedObject);
    };
    resolveSelectedObject();
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [selectedNode?.id, nodes.length]);

  useEffect(() => {
    setSaveState("saving");
    const timer = window.setTimeout(() => {
      try {
        const payload: SceneFile = { kind: SCENE_KIND, version: 1, nodes };
        writeScopedLocal(STORAGE_KEY, JSON.stringify(payload));
        setSaveState("saved");
      } catch {
        setSaveState("error");
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [nodes]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(
    () => () => {
      if (gizmoReleaseTimerRef.current != null) window.clearTimeout(gizmoReleaseTimerRef.current);
      document.body.style.cursor = "";
    },
    [],
  );

  const updateNode = (id: string, patch: Partial<Pick<SceneNode, "position" | "rotation" | "scale" | "name">>) => {
    setNodes((previous) => previous.map((node) => (node.id === id ? { ...node, ...patch } : node)));
  };

  const addPart = (type: PartType) => {
    const geometry = partGeometry(type);
    const bounds = geometry.boundingBox;
    const bottom = bounds ? bounds.min.y : -13;
    const rootCount = childrenByParent.get(null)?.length ?? 0;
    const id = newId();
    const used = new Set(nodes.map((node) => node.name));
    const node: SceneNode = {
      id,
      kind: "part",
      type,
      name: uniqueName(used, "part", type),
      position: [((rootCount % 4) - 1.5) * 38, -bottom, Math.floor(rootCount / 4) * 38],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      parentId: null,
    };
    setNodes((previous) => [...previous, node]);
    setSelectedIds([id]);
  };

  const deleteSelected = () => {
    if (selectedIds.length === 0) return;
    setNodes((previous) => {
      const remove = new Set<string>();
      const collect = (id: string) => {
        if (remove.has(id)) return;
        remove.add(id);
        for (const node of previous) {
          if (node.parentId === id) collect(node.id);
        }
      };
      for (const id of selectedIds) collect(id);
      return previous.filter((node) => !remove.has(node.id));
    });
    setSelectedIds([]);
  };

  const duplicateSelected = () => {
    if (selectedIds.length !== 1) return;
    const sourceId = selectedIds[0];
    const source = nodes.find((node) => node.id === sourceId);
    if (!source) return;
    const subtree: SceneNode[] = [];
    const collect = (id: string) => {
      const node = nodes.find((item) => item.id === id);
      if (!node) return;
      subtree.push(node);
      for (const child of nodes) {
        if (child.parentId === id) collect(child.id);
      }
    };
    collect(sourceId);
    const idMap = new Map<string, string>();
    for (const item of subtree) idMap.set(item.id, newId());
    const used = new Set(nodes.map((node) => node.name));
    const clones: SceneNode[] = subtree.map((item) => {
      const cloneId = idMap.get(item.id) as string;
      const isRoot = item.id === sourceId;
      const parentId = item.parentId && idMap.has(item.parentId) ? (idMap.get(item.parentId) as string) : item.parentId;
      const position: Vec3 = isRoot
        ? [round(item.position[0] + 20), item.position[1], round(item.position[2] + 20)]
        : [...item.position];
      return {
        ...item,
        id: cloneId,
        parentId,
        position,
        name: uniqueName(used, item.kind, item.type),
      };
    });
    const cloneRootId = idMap.get(sourceId) as string;
    setNodes([...nodes, ...clones]);
    setSelectedIds([cloneRootId]);
  };

  const groupSelected = () => {
    if (selectedNodes.length < 2) return;
    const parentId = selectedNodes[0].parentId;
    if (!selectedNodes.every((node) => node.parentId === parentId)) {
      setNotice("只能把同一层级的零件打成一组（先解开外层装配组）。");
      return;
    }
    const pivot: Vec3 = [
      round(selectedNodes.reduce((sum, node) => sum + node.position[0], 0) / selectedNodes.length),
      round(selectedNodes.reduce((sum, node) => sum + node.position[1], 0) / selectedNodes.length),
      round(selectedNodes.reduce((sum, node) => sum + node.position[2], 0) / selectedNodes.length),
    ];
    const used = new Set(nodes.map((node) => node.name));
    const group: SceneNode = {
      id: newId(),
      kind: "group",
      name: uniqueName(used, "group"),
      position: pivot,
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      parentId,
    };
    const chosenIds = new Set(selectedNodes.map((node) => node.id));
    const next = nodes.map((node) => {
      if (!chosenIds.has(node.id)) return node;
      return {
        ...node,
        parentId: group.id,
        position: [
          round(node.position[0] - pivot[0]),
          round(node.position[1] - pivot[1]),
          round(node.position[2] - pivot[2]),
        ] as Vec3,
      };
    });
    setNodes([...next, group]);
    setSelectedIds([group.id]);
  };

  const ungroupSelected = () => {
    if (!selectedNode || selectedNode.kind !== "group") return;
    const group = selectedNode;
    const groupMatrix = localMatrix(group);
    const next = nodes
      .filter((node) => node.id !== group.id)
      .map((node) => {
        if (node.parentId !== group.id) return node;
        const world = groupMatrix.clone().multiply(localMatrix(node));
        const transform = decomposeMatrix(world);
        return {
          ...node,
          ...transform,
          parentId: group.parentId,
        };
      });
    setNodes(next);
    setSelectedIds(group.parentId ? [group.parentId] : []);
  };

  const alignAxis = (axis: "x" | "y" | "z") => {
    if (selectedIds.length === 0) return;
    const targetRotation: Vec3 = axis === "x" ? [0, 0, -Math.PI / 2] : axis === "z" ? [Math.PI / 2, 0, 0] : [0, 0, 0];
    const ids = new Set(selectedIds);
    setNodes((previous) =>
      previous.map((node) =>
        ids.has(node.id) ? { ...node, rotation: roundVec(targetRotation, 5) } : node,
      ),
    );
  };

  const dropToGround = () => {
    if (!selectedNode) return;
    if (selectedNode.kind !== "part" || !selectedNode.type) return;
    const bounds = partGeometry(selectedNode.type).boundingBox;
    const bottom = bounds ? bounds.min.y : -13;
    updateNode(selectedNode.id, { position: [selectedNode.position[0], round(-bottom * selectedNode.scale[1]), selectedNode.position[2]] });
  };

  const handleGizmoChange = () => {
    const id = selectedIds[0];
    const object = selectedObject;
    if (!id || !object) return;
    setNodes((previous) =>
      previous.map((node) =>
        node.id === id
          ? {
              ...node,
              position: roundVec([object.position.x, object.position.y, object.position.z]),
              rotation: roundVec([object.rotation.x, object.rotation.y, object.rotation.z], 5),
              scale: roundVec([object.scale.x, object.scale.y, object.scale.z]),
            }
          : node,
      ),
    );
  };

  const handleGizmoDown = () => {
    gizmoBusyRef.current = true;
    if (gizmoReleaseTimerRef.current != null) {
      window.clearTimeout(gizmoReleaseTimerRef.current);
      gizmoReleaseTimerRef.current = null;
    }
  };

  const handleGizmoUp = () => {
    if (gizmoReleaseTimerRef.current != null) window.clearTimeout(gizmoReleaseTimerRef.current);
    gizmoReleaseTimerRef.current = window.setTimeout(() => {
      gizmoBusyRef.current = false;
      gizmoReleaseTimerRef.current = null;
    }, 200);
  };

  const handleSelect = (id: string, additive: boolean) => {
    setSelectedIds((previous) => {
      if (!additive) return [id];
      if (previous.includes(id)) return previous.filter((item) => item !== id);
      return [...previous, id];
    });
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)
      ) {
        return;
      }
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === "d") {
        event.preventDefault();
        duplicateSelected();
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        deleteSelected();
        return;
      }
      if (event.key === "Escape") {
        setSelectedIds([]);
        return;
      }
      const key = event.key.toLowerCase();
      if (!mod && key === "w") setMode("translate");
      else if (!mod && key === "e") setMode("rotate");
      else if (!mod && key === "r") setMode("scale");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const clearScene = () => {
    if (nodes.length === 0) return;
    if (!window.confirm("清空当前场景里的全部零件和装配组？")) return;
    setNodes([]);
    setSelectedIds([]);
  };

  const exportJson = () => {
    const payload: SceneFile = { kind: SCENE_KIND, version: 1, nodes };
    downloadBlob(
      new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
      "mechanical-assembly.json",
    );
  };

  const exportStl = () => {
    if (nodes.length === 0) {
      setNotice("场景是空的，没有可导出的几何体。");
      return;
    }
    const root = new THREE.Group();
    const appendChildren = (parentObject: THREE.Object3D, parentId: string | null) => {
      for (const node of nodes) {
        if (node.parentId !== parentId) continue;
        const object = new THREE.Group();
        object.position.set(node.position[0], node.position[1], node.position[2]);
        object.rotation.set(node.rotation[0], node.rotation[1], node.rotation[2]);
        object.scale.set(node.scale[0], node.scale[1], node.scale[2]);
        if (node.kind === "part" && node.type) {
          object.add(
            new THREE.Mesh(
              partGeometry(node.type),
              new THREE.MeshStandardMaterial({ color: PART_META[node.type].color }),
            ),
          );
        }
        parentObject.add(object);
        appendChildren(object, node.id);
      }
    };
    appendChildren(root, null);
    const data = new STLExporter().parse(root, { binary: true });
    downloadBlob(new Blob([data], { type: "model/stl" }), "mechanical-assembly.stl");
  };

  const openImportPicker = () => fileInputRef.current?.click();

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as { nodes?: unknown };
      const next = sanitizeNodes(parsed?.nodes);
      if (!next) {
        setNotice("这个文件不是可读取的机械装配场景。");
        return;
      }
      setNodes(next);
      setSelectedIds([]);
      setNotice("场景已导入。");
    } catch {
      setNotice("这个文件不是可读取的机械装配场景。");
    }
  };

  const canGroup =
    selectedNodes.length >= 2 && selectedNodes.every((node) => node.parentId === selectedNodes[0].parentId);

  const roots = childrenByParent.get(null) ?? [];

  const renderRows = (parentId: string | null, depth: number): ReactNode[] =>
    (childrenByParent.get(parentId) ?? []).map((node) => (
      <div key={node.id}>
        <button
          type="button"
          className="mech-scene-row"
          onClick={(event) => handleSelect(node.id, event.ctrlKey || event.metaKey || event.shiftKey)}
          style={{
            ...sceneRowStyle,
            paddingLeft: 6 + depth * 14,
            background: selectedSet.has(node.id) ? "#fff3d6" : "transparent",
          }}
          title={node.kind === "group" ? "装配组（点选后可整体移动）" : "零件"}
        >
          <span
            style={{
              width: 10,
              height: 10,
              borderRadius: node.kind === "group" ? 2 : "50%",
              background: node.kind === "part" && node.type ? PART_META[node.type].color : "#4e5969",
              border: node.kind === "group" ? "1px solid #4e5969" : "none",
              flex: "0 0 auto",
            }}
          />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{node.name}</span>
        </button>
        {renderRows(node.id, depth + 1)}
      </div>
    ));

  return (
    <div style={pageStyle}>
      <div style={toolbarStyle}>
        <strong style={{ fontSize: 16, color: "#1d2129" }}>机械组合建模</strong>
        <span className="toolbar-muted" style={{ flex: "1 1 260px" }}>
          点击左侧零件添加；选中后在视口里拖坐标轴移动/旋转/缩放。W 移动 · E 旋转 · R 缩放 · Ctrl+D 复制 · Delete 删除
        </span>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <ToolButton active={mode === "translate"} onClick={() => setMode("translate")}>
            移动
          </ToolButton>
          <ToolButton active={mode === "rotate"} onClick={() => setMode("rotate")}>
            旋转
          </ToolButton>
          <ToolButton active={mode === "scale"} onClick={() => setMode("scale")}>
            缩放
          </ToolButton>
          <span style={separatorStyle} />
          <label style={checkStyle}>
            <input type="checkbox" checked={snap} onChange={(event) => setSnap(event.target.checked)} />
            吸附
          </label>
          <select
            value={snapStep}
            onChange={(event) => setSnapStep(Number(event.target.value))}
            style={selectStyle}
            title="移动吸附步长（mm）"
            disabled={!snap}
          >
            {[1, 5, 10].map((step) => (
              <option key={step} value={step}>
                {step} mm
              </option>
            ))}
          </select>
          <span style={separatorStyle} />
          <ToolButton onClick={openImportPicker}>导入 JSON</ToolButton>
          <ToolButton onClick={exportJson}>导出 JSON</ToolButton>
          <ToolButton onClick={exportStl}>导出 STL</ToolButton>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            style={{ display: "none" }}
            onChange={handleImportFile}
          />
        </div>
        <span style={{ fontSize: 12, color: saveState === "error" ? "#d4380d" : "#86909c", whiteSpace: "nowrap" }}>
          {saveState === "saved" ? "已保存" : saveState === "saving" ? "保存中…" : "未保存"}
        </span>
      </div>
      {notice ? (
        <div style={noticeStyle} role="status">
          {notice}
        </div>
      ) : null}
      <div style={mainStyle}>
        <aside style={{ ...panelStyle, width: 236, flex: "0 0 236px" }}>
          <h3 style={panelTitleStyle}>零件库（点击添加）</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 6 }}>
            {PART_ORDER.map((type) => (
              <button key={type} type="button" className="mech-part-button" onClick={() => addPart(type)} style={partButtonStyle}>
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: 3,
                    background: PART_META[type].color,
                    flex: "0 0 auto",
                  }}
                />
                <span>{PART_META[type].label}</span>
              </button>
            ))}
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 16 }}>
            <h3 style={{ ...panelTitleStyle, margin: 0 }}>场景</h3>
            <button type="button" onClick={clearScene} disabled={nodes.length === 0} style={smallButtonStyle}>
              清空
            </button>
          </div>
          <div style={{ marginTop: 6 }}>{roots.length > 0 ? renderRows(null, 0) : <span className="toolbar-muted">还没有零件，点击上方按钮添加。</span>}</div>
          <div className="toolbar-muted" style={{ marginTop: 12, lineHeight: 1.6, fontSize: 11 }}>
            按住 Ctrl 点击场景列表或视口里的零件可多选，再点「打组」组成装配组；选中装配组后可以整体移动、旋转、缩放。
          </div>
        </aside>
        <div style={viewportStyle}>
          <Canvas
            dpr={[1, 2]}
            gl={{ antialias: true }}
            camera={{ position: [105, 95, 130], fov: 42, near: 1, far: 3000 }}
            onPointerMissed={(event: MouseEvent) => {
              if (gizmoBusyRef.current || event.button !== 0) return;
              setSelectedIds([]);
            }}
          >
            <color attach="background" args={["#eef2f7"]} />
            <hemisphereLight args={["#ffffff", "#aab7c6", 1.5]} />
            <directionalLight position={[90, 150, 110]} intensity={2.4} />
            <directionalLight position={[-110, 70, -90]} intensity={0.8} />
            <Grid
              args={[600, 600]}
              cellSize={10}
              cellThickness={0.6}
              cellColor="#c4cfdb"
              sectionSize={50}
              sectionThickness={0.8}
              sectionColor="#9aabbd"
              fadeDistance={650}
              fadeStrength={1.1}
              position={[0, -0.05, 0]}
            />
            {roots.map((node) => (
              <SceneNodeView
                key={node.id}
                node={node}
                childrenByParent={childrenByParent}
                highlightIds={highlightIds}
                registerObject={registerObject}
                isGizmoBusy={isGizmoBusy}
                onSelect={handleSelect}
                onHoverPart={(hovered) => {
                  document.body.style.cursor = hovered ? "pointer" : "";
                }}
              />
            ))}
            {selectedObject ? (
              <TransformControls
                object={selectedObject}
                mode={mode}
                size={0.85}
                translationSnap={snap ? snapStep : null}
                rotationSnap={snap ? THREE.MathUtils.degToRad(ROTATION_SNAP_DEG) : null}
                scaleSnap={snap ? 0.1 : null}
                onObjectChange={handleGizmoChange}
                onMouseDown={handleGizmoDown}
                onMouseUp={handleGizmoUp}
              />
            ) : null}
            <OrbitControls
              makeDefault
              enableDamping
              dampingFactor={0.12}
              target={[0, 10, 0]}
              minDistance={25}
              maxDistance={700}
              mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }}
            />
            <GizmoHelper alignment="bottom-right" margin={[58, 58]}>
              <GizmoViewport axisColors={["#ef4444", "#22c55e", "#3b82f6"]} labelColor="#ffffff" />
            </GizmoHelper>
          </Canvas>
          <div style={viewHintStyle}>
            左键拖动空白处旋转视角 · 右键拖动平移 · 滚轮缩放
          </div>
        </div>
        <aside style={{ ...panelStyle, width: 276, flex: "0 0 276px" }}>
          <h3 style={panelTitleStyle}>属性</h3>
          {selectedNodes.length === 0 ? (
            <p className="toolbar-muted" style={{ margin: 0, lineHeight: 1.6 }}>
              在场景或左侧列表中点选一个零件，查看并修改它的位置、旋转和缩放。
            </p>
          ) : selectedNodes.length > 1 ? (
            <>
              <p style={{ margin: "0 0 10px", fontSize: 13, color: "#1d2129" }}>已选 {selectedNodes.length} 个对象</p>
              <div style={actionRowStyle}>
                <ToolButton onClick={groupSelected} disabled={!canGroup} title={canGroup ? "把选中的对象组成一个装配组" : "只能把同一层级的对象打组"}>
                  打组
                </ToolButton>
                <ToolButton onClick={deleteSelected}>删除</ToolButton>
                <ToolButton onClick={() => setSelectedIds([])}>取消选择</ToolButton>
              </div>
              <p className="toolbar-muted" style={{ margin: "10px 0 0", lineHeight: 1.6 }}>
                多选时只显示选中数量；打组后会生成一个可整体变换的装配组。
              </p>
            </>
          ) : selectedNode ? (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: selectedNode.kind === "group" ? 2 : "50%",
                    background:
                      selectedNode.kind === "part" && selectedNode.type
                        ? PART_META[selectedNode.type].color
                        : "#4e5969",
                    border: selectedNode.kind === "group" ? "1px solid #1d2129" : "none",
                  }}
                />
                <strong style={{ fontSize: 13, color: "#1d2129" }}>{selectedNode.name}</strong>
                <span className="toolbar-muted" style={{ fontSize: 11 }}>
                  {selectedNode.kind === "group" ? "装配组" : selectedNode.type ? PART_META[selectedNode.type].label : ""}
                </span>
              </div>
              <Vec3Fields
                label="位置（mm）"
                values={selectedNode.position.map((value) => round(value, 3)) as Vec3}
                onChange={(values) => updateNode(selectedNode.id, { position: roundVec(values) })}
              />
              <Vec3Fields
                label="旋转（°）"
                values={selectedNode.rotation.map((value) => round(THREE.MathUtils.radToDeg(value), 2)) as Vec3}
                onChange={(values) =>
                  updateNode(selectedNode.id, {
                    rotation: roundVec(
                      values.map((value) => THREE.MathUtils.degToRad(value)) as Vec3,
                      5,
                    ),
                  })
                }
              />
              <Vec3Fields
                label="缩放"
                values={selectedNode.scale.map((value) => round(value, 3)) as Vec3}
                onChange={(values) =>
                  updateNode(selectedNode.id, {
                    scale: values.map((value) => (Math.abs(value) < 0.01 ? 0.01 : value)) as Vec3,
                  })
                }
                step={0.1}
              />
              <div style={{ marginTop: 12, fontSize: 12, color: "#4e5969" }}>轴向对齐</div>
              <div style={{ ...actionRowStyle, marginTop: 6 }}>
                <ToolButton onClick={() => alignAxis("x")}>X 轴</ToolButton>
                <ToolButton onClick={() => alignAxis("y")}>Y 轴</ToolButton>
                <ToolButton onClick={() => alignAxis("z")}>Z 轴</ToolButton>
              </div>
              <div style={{ ...actionRowStyle, marginTop: 12 }}>
                <ToolButton onClick={duplicateSelected}>复制</ToolButton>
                {selectedNode.kind === "group" ? (
                  <ToolButton onClick={ungroupSelected}>解组</ToolButton>
                ) : (
                  <ToolButton onClick={dropToGround}>贴地</ToolButton>
                )}
                <ToolButton onClick={deleteSelected}>删除</ToolButton>
              </div>
              <p className="toolbar-muted" style={{ margin: "12px 0 0", lineHeight: 1.6, fontSize: 11 }}>
                装配组的位置、旋转、缩放会作用到组内全部零件；选中组内单个零件后也可以单独调整。
              </p>
            </>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

function ToolButton({
  active = false,
  children,
  onClick,
  disabled = false,
  title,
}: {
  active?: boolean;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      style={{
        padding: "5px 10px",
        fontSize: 12,
        border: `1px solid ${active ? "#2f6fed" : "#cfd7e2"}`,
        background: disabled ? "#f2f4f7" : active ? "#2f6fed" : "#ffffff",
        color: disabled ? "#a7b0bc" : active ? "#ffffff" : "#1d2129",
        borderRadius: 6,
        cursor: disabled ? "not-allowed" : "pointer",
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </button>
  );
}

const pageStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  gap: 10,
};

const toolbarStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  flexWrap: "wrap",
  background: "#ffffff",
  borderRadius: 8,
  boxShadow: "0 1px 3px rgba(0, 0, 0, 0.08)",
  padding: "10px 12px",
};

const mainStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: "flex",
  gap: 10,
};

const panelStyle: CSSProperties = {
  background: "#ffffff",
  borderRadius: 8,
  boxShadow: "0 1px 3px rgba(0, 0, 0, 0.08)",
  padding: 12,
  overflowY: "auto",
  overflowX: "hidden",
  minHeight: 0,
};

const panelTitleStyle: CSSProperties = {
  margin: "0 0 8px",
  fontSize: 13,
  color: "#1d2129",
};

const viewportStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  minHeight: 0,
  position: "relative",
  borderRadius: 8,
  overflow: "hidden",
  boxShadow: "0 1px 3px rgba(0, 0, 0, 0.08)",
  background: "#eef2f7",
};

const viewHintStyle: CSSProperties = {
  position: "absolute",
  left: 12,
  bottom: 10,
  padding: "4px 10px",
  borderRadius: 6,
  background: "rgba(255, 255, 255, 0.86)",
  color: "#4e5969",
  fontSize: 11,
  pointerEvents: "none",
};

const noticeStyle: CSSProperties = {
  padding: "8px 12px",
  borderRadius: 6,
  background: "#fff7e6",
  border: "1px solid #ffd591",
  color: "#874d00",
  fontSize: 12,
};

const separatorStyle: CSSProperties = {
  width: 1,
  height: 18,
  background: "#e5e6eb",
  margin: "0 2px",
};

const checkStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  fontSize: 12,
  color: "#4e5969",
};

const selectStyle: CSSProperties = {
  padding: "4px 6px",
  fontSize: 12,
  border: "1px solid #cfd7e2",
  borderRadius: 6,
  background: "#ffffff",
  color: "#1d2129",
};

const inputStyle: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "4px 6px",
  fontSize: 12,
  border: "1px solid #d4dbe5",
  borderRadius: 4,
  color: "#1d2129",
  background: "#ffffff",
};

const actionRowStyle: CSSProperties = {
  display: "flex",
  gap: 6,
  flexWrap: "wrap",
  alignItems: "center",
};

const partButtonStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "7px 8px",
  fontSize: 12,
  border: "1px solid #dfe5ec",
  background: "#f7f9fb",
  color: "#1d2129",
  borderRadius: 6,
  cursor: "pointer",
  textAlign: "left",
};

const sceneRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  width: "100%",
  padding: "5px 6px",
  border: "none",
  borderRadius: 5,
  background: "transparent",
  color: "#1d2129",
  fontSize: 12,
  cursor: "pointer",
  textAlign: "left",
};

const smallButtonStyle: CSSProperties = {
  padding: "3px 8px",
  fontSize: 11,
  border: "1px solid #cfd7e2",
  background: "#ffffff",
  color: "#4e5969",
  borderRadius: 5,
  cursor: "pointer",
};
