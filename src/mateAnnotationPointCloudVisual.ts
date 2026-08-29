import type {
  AssemblyComponentPointCloudRow,
  RegisteredMateRow,
} from "./mateAnnotationTypes";

export type Point3 = [number, number, number];

export type MatePointCloudLayer = {
  label: string;
  points: Point3[];
  color: string;
  /** 背景层用较小点半径 */
  muted?: boolean;
  /** 已绑定功能构件但无配合记录：白点 */
  registeredOnly?: boolean;
  /** 每个零件的点云数组（用于绘制独立包围盒） */
  componentPoints?: Point3[][];
  /** 三角网格：画成带边框的面（配合面核对） */
  meshVertices?: Point3[];
  meshIndices?: number[];
  loops?: Array<{ isOuter?: boolean; points: Point3[] }>;
};

export const ANNOTATED_COLORS = [
  "#2563eb",
  "#ea580c",
  "#16a34a",
  "#9333ea",
  "#dc2626",
  "#0891b2",
  "#ca8a04",
  "#db2777",
];

const BACKGROUND_COLOR = "#94a3b8";
const REGISTERED_ONLY_COLOR = "#2563eb";
const REGISTERED_ONLY_STROKE = "#1e40af";

export { BACKGROUND_COLOR, REGISTERED_ONLY_COLOR, REGISTERED_ONLY_STROKE };

function parsePoint3(raw: unknown): Point3 | null {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  const z = Number(raw[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [x, y, z];
}

export function parsePoints(raw: unknown): Point3[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((p) => parsePoint3(p)).filter((p): p is Point3 => p != null);
}

export function componentDisplayLabel(name: string, path: string): string {
  const n = name.trim();
  if (n) return n;
  const file = path.trim().split(/[/\\]/).pop() ?? "";
  return file.replace(/\.sldprt$/i, "") || path || "零件";
}

export function colorForCategoryIndex(idx: number): string {
  return ANNOTATED_COLORS[idx % ANNOTATED_COLORS.length];
}

export function resolveComponentCategory(
  comp: AssemblyComponentPointCloudRow,
): string {
  const type = (comp.partCategoryType ?? "").trim();
  if (type) return type;
  return componentDisplayLabel(comp.componentName, comp.componentPath);
}

type CategoryLayerAcc = {
  label: string;
  points: Point3[];
  color: string;
  componentPoints: Point3[][];
};

function upsertCategoryLayer(
  map: Map<string, CategoryLayerAcc>,
  order: string[],
  category: string,
  points: Point3[],
  colorIdx: { value: number },
): void {
  let entry = map.get(category);
  if (!entry) {
    entry = {
      label: category,
      points: [],
      color: colorForCategoryIndex(colorIdx.value),
      componentPoints: [],
    };
    map.set(category, entry);
    order.push(category);
    colorIdx.value += 1;
  }
  entry.points.push(...points);
  entry.componentPoints.push(points);
}

/** 从 SW 采样的整装配体点云 + 标注零件高亮（同功能构件类型同色） */
export function buildAssemblyMatePointCloudLayers(
  components: AssemblyComponentPointCloudRow[],
): MatePointCloudLayer[] {
  const layers: MatePointCloudLayer[] = [];
  const categoryMap = new Map<string, CategoryLayerAcc>();
  const categoryOrder: string[] = [];
  const colorIdx = { value: 0 };

  const unregisteredComponents: Point3[][] = [];
  for (const comp of components) {
    const pts = parsePoints(comp.points);
    if (pts.length === 0) continue;
    if (comp.isAnnotated) {
      upsertCategoryLayer(
        categoryMap,
        categoryOrder,
        resolveComponentCategory(comp),
        pts,
        colorIdx,
      );
    } else if (comp.topologyRegistered) {
      // 已入库零件按功能构件类型分类着色
      upsertCategoryLayer(
        categoryMap,
        categoryOrder,
        resolveComponentCategory(comp),
        pts,
        colorIdx,
      );
    } else {
      unregisteredComponents.push(pts);
    }
  }

  for (const key of categoryOrder) {
    const entry = categoryMap.get(key);
    if (!entry || entry.points.length === 0) continue;
    layers.push({
      label: entry.label,
      points: entry.points,
      color: entry.color,
      componentPoints: entry.componentPoints,
    });
  }

  if (unregisteredComponents.length > 0) {
    // 合并所有未入库零件的点用于显示
    const allUnregisteredPoints: Point3[] = [];
    for (const pts of unregisteredComponents) {
      allUnregisteredPoints.push(...pts);
    }
    layers.unshift({
      label: "未入库零件",
      points: allUnregisteredPoints,
      color: BACKGROUND_COLOR,
      muted: true,
      componentPoints: unregisteredComponents,
    });
  }

  return layers;
}

/** 无 SW 采样时的回退：仅显示标注配合实体点云（同功能构件类型同色） */
export function collectMateEntityPointCloudLayers(mates: RegisteredMateRow[]): MatePointCloudLayer[] {
  const layers: MatePointCloudLayer[] = [];
  const categoryMap = new Map<string, CategoryLayerAcc>();
  const categoryOrder: string[] = [];
  const colorIdx = { value: 0 };

  for (const mate of mates) {
    const mateLabel = mate.mateName.trim() || mate.mateType.trim() || "配合";
    mate.entities.forEach((ent, entIdx) => {
      const points = parsePoints(ent.points);
      if (points.length === 0) return;

      const type = (ent.partCategoryType ?? "").trim();
      const comp = ent.componentName.trim() || `实体${entIdx + 1}`;
      const category = type || `${mateLabel} · ${comp}`;
      upsertCategoryLayer(categoryMap, categoryOrder, category, points, colorIdx);
    });
  }

  for (const key of categoryOrder) {
    const entry = categoryMap.get(key);
    if (!entry || entry.points.length === 0) continue;
    layers.push({
      label: entry.label,
      points: entry.points,
      color: entry.color,
    });
  }

  return layers;
}

export function collectMatePointCloudLayers(
  mates: RegisteredMateRow[],
  assemblyComponents?: AssemblyComponentPointCloudRow[] | null,
): MatePointCloudLayer[] {
  if (assemblyComponents && assemblyComponents.length > 0) {
    return buildAssemblyMatePointCloudLayers(assemblyComponents);
  }
  return collectMateEntityPointCloudLayers(mates);
}
