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
};

const ANNOTATED_COLORS = [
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

export { BACKGROUND_COLOR };

function parsePoint3(raw: unknown): Point3 | null {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  const z = Number(raw[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [x, y, z];
}

function parsePoints(raw: unknown): Point3[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((p) => parsePoint3(p)).filter((p): p is Point3 => p != null);
}

function componentDisplayLabel(name: string, path: string): string {
  const n = name.trim();
  if (n) return n;
  const file = path.trim().split(/[/\\]/).pop() ?? "";
  return file.replace(/\.sldprt$/i, "") || path || "零件";
}

/** 从 SW 采样的整装配体点云 + 标注零件高亮 */
export function buildAssemblyMatePointCloudLayers(
  components: AssemblyComponentPointCloudRow[],
): MatePointCloudLayer[] {
  const layers: MatePointCloudLayer[] = [];
  let colorIdx = 0;

  const backgroundPoints: Point3[] = [];
  for (const comp of components) {
    const pts = parsePoints(comp.points);
    if (pts.length === 0) continue;
    if (comp.isAnnotated) {
      layers.push({
        label: componentDisplayLabel(comp.componentName, comp.componentPath),
        points: pts,
        color: ANNOTATED_COLORS[colorIdx % ANNOTATED_COLORS.length],
      });
      colorIdx += 1;
    } else {
      backgroundPoints.push(...pts);
    }
  }

  if (backgroundPoints.length > 0) {
    layers.unshift({
      label: "未标注零件",
      points: backgroundPoints,
      color: BACKGROUND_COLOR,
      muted: true,
    });
  }

  return layers;
}

/** 无 SW 采样时的回退：仅显示标注配合实体点云 */
export function collectMateEntityPointCloudLayers(mates: RegisteredMateRow[]): MatePointCloudLayer[] {
  const layers: MatePointCloudLayer[] = [];
  let colorIdx = 0;

  for (const mate of mates) {
    const mateLabel = mate.mateName.trim() || mate.mateType.trim() || "配合";
    mate.entities.forEach((ent, entIdx) => {
      const points = parsePoints(ent.points);
      if (points.length === 0) return;

      const comp = ent.componentName.trim() || `实体${entIdx + 1}`;
      layers.push({
        label: `${mateLabel} · ${comp}`,
        points,
        color: ANNOTATED_COLORS[colorIdx % ANNOTATED_COLORS.length],
      });
      colorIdx += 1;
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

/** 斜投影：装配坐标 mm → 画布像素 */
function projectPoint(p: Point3): [number, number] {
  const [x, y, z] = p;
  return [x + z * 0.42, y - z * 0.28];
}

function fitProjectedPoints(
  layers: MatePointCloudLayer[],
  width: number,
  height: number,
  pad: number,
): { toScreen: (p: Point3) => [number, number]; boundsLabel: string } {
  const projected: [number, number][] = [];
  for (const layer of layers) {
    for (const p of layer.points) {
      projected.push(projectPoint(p));
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [px, py] of projected) {
    minX = Math.min(minX, px);
    minY = Math.min(minY, py);
    maxX = Math.max(maxX, px);
    maxY = Math.max(maxY, py);
  }

  const spanX = Math.max(maxX - minX, 1e-6);
  const spanY = Math.max(maxY - minY, 1e-6);
  const innerW = Math.max(width - pad * 2, 1);
  const innerH = Math.max(height - pad * 2, 1);
  const scale = Math.min(innerW / spanX, innerH / spanY);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const toScreen = (p: Point3): [number, number] => {
    const [px, py] = projectPoint(p);
    return [width / 2 + (px - cx) * scale, height / 2 + (py - cy) * scale];
  };

  const boundsLabel = `X ${minX.toFixed(1)}~${maxX.toFixed(1)} · Y ${minY.toFixed(1)}~${maxY.toFixed(1)} mm（斜投影）`;
  return { toScreen, boundsLabel };
}

export function renderMatePointCloudPreviewCanvas(
  mates: RegisteredMateRow[],
  assemblyComponents?: AssemblyComponentPointCloudRow[] | null,
  width = 720,
  height = 440,
): HTMLCanvasElement | null {
  const layers = collectMatePointCloudLayers(mates, assemblyComponents);
  if (layers.length === 0) return null;

  const hasFullAssembly = (assemblyComponents?.length ?? 0) > 0;
  const legendLayers = layers.filter((l) => !l.muted);
  const pad = 36;
  const headerH = 28;
  const legendH = Math.min(Math.max(legendLayers.length, 1), 10) * 16 + 16;
  const plotH = height - headerH - legendH;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#fafafa";
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(pad, headerH + 8, width - pad * 2, plotH - 16);
  ctx.strokeStyle = "#e5e7eb";
  ctx.lineWidth = 1;
  ctx.strokeRect(pad, headerH + 8, width - pad * 2, plotH - 16);

  const { toScreen, boundsLabel } = fitProjectedPoints(layers, width, plotH, pad + 8);

  for (const layer of layers) {
    ctx.fillStyle = layer.color;
    const r = layer.muted ? 1.8 : layer.points.length <= 48 ? 3.2 : 2.5;
    ctx.globalAlpha = layer.muted ? 0.55 : 0.92;
    for (const p of layer.points) {
      const [sx, sy] = toScreen(p);
      const drawY = headerH + 8 + sy;
      if (drawY < headerH || drawY > headerH + plotH) continue;
      ctx.beginPath();
      ctx.arc(sx, drawY, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  const titleFont =
    '600 13px system-ui, "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif';
  const bodyFont =
    '12px system-ui, "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif';

  ctx.fillStyle = "#111827";
  ctx.font = titleFont;
  ctx.fillText(
    hasFullAssembly
      ? "装配体点云预览（灰=未标注 · 彩色=已标注零件）"
      : "配合点云预览（装配坐标 · 毫米）",
    pad,
    20,
  );

  ctx.fillStyle = "#6b7280";
  ctx.font = bodyFont;
  ctx.fillText(boundsLabel, pad, height - legendH + 4);

  let ly = height - legendH + 22;
  if (hasFullAssembly && layers.some((l) => l.muted)) {
    ctx.fillStyle = BACKGROUND_COLOR;
    ctx.fillRect(pad, ly - 9, 10, 10);
    ctx.fillStyle = "#374151";
    ctx.fillText(`未标注零件（${layers.find((l) => l.muted)?.points.length ?? 0} 点）`, pad + 16, ly);
    ly += 16;
  }

  for (const layer of legendLayers.slice(0, 9)) {
    ctx.fillStyle = layer.color;
    ctx.fillRect(pad, ly - 9, 10, 10);
    ctx.fillStyle = "#374151";
    ctx.fillText(`${layer.label}（${layer.points.length} 点）`, pad + 16, ly);
    ly += 16;
  }
  if (legendLayers.length > 9) {
    ctx.fillStyle = "#9ca3af";
    ctx.fillText(`… 另有 ${legendLayers.length - 9} 个已标注零件未列入图例`, pad + 16, ly);
  }

  return canvas;
}

export function renderMatePointCloudPreviewDataUrl(
  mates: RegisteredMateRow[],
  assemblyComponents?: AssemblyComponentPointCloudRow[] | null,
): string | null {
  const canvas = renderMatePointCloudPreviewCanvas(mates, assemblyComponents);
  if (!canvas) return null;
  return canvas.toDataURL("image/png");
}
