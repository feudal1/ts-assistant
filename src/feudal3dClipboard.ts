import type { Feudal3dSheetSpec } from "./feudal3dSheet";
import type { NativeBody } from "./feudal3dNative";
import { copyFeudal3dText } from "./feudal3dLog";

/** 公网和本地共用的剪贴板信封。版本不对或不是这份结构就不当模型。 */
export const FEUDAL3D_CLIPBOARD_VERSION = 1;

export type Feudal3dClipboardPart = {
  name: string;
  nativeBodies?: NativeBody[];
  sheet?: Feudal3dSheetSpec | null;
  features?: unknown;
};

export type Feudal3dClipboardProject = {
  format: "feudal3d-assembly-2";
  name: string;
  sourcePath: string;
  configuration: string;
  capturedAt: string;
  components: unknown[];
  mates: unknown[];
  warnings: string[];
  parts: Record<string, unknown>;
};

const IDENTITY_SI = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];

export function feudal3dClipboardFileStem(name: string): string {
  const stem = name.replace(/[\\/:*?"<>|]/g, "_").replace(/\.f3d\.json$/i, "").trim().slice(0, 80);
  return stem || "未命名零件";
}

/** 当前零件包成和磁盘 .f3d.json 一样的项目，另一边粘贴后能按最近项目打开再编辑。 */
export function buildFeudal3dClipboardProject(part: Feudal3dClipboardPart): Feudal3dClipboardProject {
  const stem = feudal3dClipboardFileStem(part.name);
  const path = `feudal3d:${stem}`;
  const id = `${stem}-1`;
  const row: Record<string, unknown> = {};
  if (part.nativeBodies?.length) row.nativeBodies = part.nativeBodies;
  if (part.sheet) row.sheet = part.sheet;
  if (part.features != null) row.featureTree = part.features;
  return {
    format: "feudal3d-assembly-2",
    name: stem,
    sourcePath: "feudal3d://clipboard",
    configuration: "默认",
    capturedAt: new Date().toISOString(),
    components: [{
      id,
      parentId: "",
      name: id,
      path,
      configuration: "默认",
      assembly: false,
      suppressed: false,
      hidden: false,
      fixed: true,
      transformSI: IDENTITY_SI.slice(),
    }],
    mates: [],
    warnings: [],
    parts: { [`${path}|默认`]: row },
  };
}

/** 已打开的装配项目原样带走；缩略图不进剪贴板，避免把大图再传一遍。 */
export function projectForClipboard(project: Feudal3dClipboardProject): Feudal3dClipboardProject {
  const copy = JSON.parse(JSON.stringify(project)) as Feudal3dClipboardProject & { thumbnail?: unknown; thumbnailFile?: unknown };
  delete copy.thumbnail;
  delete copy.thumbnailFile;
  return copy;
}

export function encodeFeudal3dClipboard(project: Feudal3dClipboardProject, thumb?: string): string {
  const envelope: { feudal3dClipboard: 1; project: Feudal3dClipboardProject; thumb?: string } = {
    feudal3dClipboard: FEUDAL3D_CLIPBOARD_VERSION,
    project,
  };
  if (thumb && thumb.startsWith("data:image/")) envelope.thumb = thumb;
  return JSON.stringify(envelope);
}

export function parseFeudal3dClipboard(text: string): { project: Feudal3dClipboardProject; thumb?: string } | null {
  const raw = text.trim();
  if (!raw.startsWith("{")) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const env = data as { feudal3dClipboard?: unknown; project?: unknown; thumb?: unknown };
  if (env.feudal3dClipboard !== FEUDAL3D_CLIPBOARD_VERSION) return null;
  const project = env.project;
  if (!project || typeof project !== "object" || Array.isArray(project)) return null;
  const p = project as Feudal3dClipboardProject;
  if (p.format !== "feudal3d-assembly-2" || typeof p.parts !== "object" || p.parts == null || Array.isArray(p.parts)) return null;
  if (!Array.isArray(p.components) || !Array.isArray(p.mates)) return null;
  const thumb = typeof env.thumb === "string" && env.thumb.startsWith("data:image/") ? env.thumb : undefined;
  return { project: p, thumb };
}

export async function copyFeudal3dModelText(text: string, downloadName: string): Promise<"clipboard" | "download" | "failed"> {
  if (await copyFeudal3dText(text)) return "clipboard";
  try {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadName.endsWith(".json") ? downloadName : `${downloadName}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return "download";
  } catch {
    return "failed";
  }
}

export async function readFeudal3dClipboardText(): Promise<string> {
  try {
    const text = await navigator.clipboard.readText();
    if (text) return text;
  } catch {
    /* 权限被拒时改用手动粘贴 */
  }
  const typed = window.prompt("读不到剪贴板。把复制出来的模型文本粘到这里（整段 JSON）：");
  return typed ?? "";
}

/** 把零件网格投到最大的两个轴上，画一张小图，给最近项目用。没有画布时返回空。 */
export function thumbnailFromProject(project: Feudal3dClipboardProject): string {
  if (typeof document === "undefined") return "";
  const positions: number[] = [];
  const indices: number[] = [];
  for (const row of Object.values(project.parts)) {
    if (!row || typeof row !== "object") continue;
    const bodies = (row as { nativeBodies?: NativeBody[] }).nativeBodies;
    if (!Array.isArray(bodies)) continue;
    for (const body of bodies) {
      const evalPos = body.evaluated?.positions;
      const evalIdx = body.evaluated?.indices;
      const pos = evalPos?.length ? evalPos : body.type === "importedBody" ? body.positions : null;
      const idx = evalIdx?.length ? evalIdx : body.type === "importedBody" ? body.indices : null;
      if (!pos?.length || !idx?.length) continue;
      const base = positions.length / 3;
      for (const n of pos) positions.push(n);
      for (const n of idx) indices.push(base + n);
    }
  }
  if (positions.length < 9 || indices.length < 3) return "";
  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i + a];
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
    }
  }
  const ext = [0, 1, 2].map((a) => max[a] - min[a]);
  const axes = [0, 1, 2].sort((a, b) => ext[b] - ext[a]);
  const u = axes[0];
  const v = axes[1];
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 120;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  ctx.fillStyle = "#eef2f7";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const pad = 8;
  const du = ext[u] || 1;
  const dv = ext[v] || 1;
  const scale = Math.min((canvas.width - pad * 2) / du, (canvas.height - pad * 2) / dv);
  const ox = (canvas.width - du * scale) / 2;
  const oy = (canvas.height - dv * scale) / 2;
  const pt = (i: number) => {
    const x = ox + (positions[i * 3 + u] - min[u]) * scale;
    const y = canvas.height - (oy + (positions[i * 3 + v] - min[v]) * scale);
    return [x, y];
  };
  ctx.beginPath();
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = pt(indices[t]);
    const b = pt(indices[t + 1]);
    const c = pt(indices[t + 2]);
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.lineTo(c[0], c[1]);
    ctx.closePath();
  }
  ctx.fillStyle = "#8aa4c8";
  ctx.strokeStyle = "#334155";
  ctx.lineWidth = 0.6;
  ctx.fill();
  ctx.stroke();
  return canvas.toDataURL("image/png");
}

export async function shrinkImageDataUrl(dataUrl: string, maxW = 160, maxH = 120): Promise<string> {
  if (!dataUrl.startsWith("data:image/") || typeof document === "undefined") return "";
  const img = new Image();
  const loaded = await new Promise<boolean>((resolve) => {
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = dataUrl;
  });
  if (!loaded || !img.width || !img.height) return dataUrl;
  const scale = Math.min(maxW / img.width, maxH / img.height, 1);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}
