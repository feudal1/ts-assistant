import { jsPDF } from "jspdf";
import { useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  persistMediumShortLabel,
  readAppCache,
  removeAppCache,
  writeAppCache,
} from "./appLocalCache";
import { getElectronApi, isElectron } from "./electronApi";
import { onDocChanged } from "./docBus";
import { putDocCas, rememberDocRev } from "./docCasClient";
import { mergeCanvasPayloads } from "./docMerge";
import { dirtyAndDeleted, setListBaseline } from "./sharedListWrite";

type AssetNode = {
  id: string;
  title: string;
  kind: "txt" | "png";
  content: string;
  url?: string;
  /** 磁盘修改时间（毫秒）；用于素材列表按新到旧排序 */
  modifiedAt?: number;
};

/** 画布上的素材节点：文件素材或指向其它「动作/图表」的引用 */
type BoardMaterialNode =
  | AssetNode
  | {
      id: string;
      title: string;
      kind: "canvas";
      targetCanvasId: string;
    };

type ManualEdge = {
  id: string;
  source: string;
  target: string;
};

type NodeSize = "small" | "medium" | "large";

type CanvasData = {
  id: string;
  name: string;
  placedNodes: Record<string, { x: number; y: number }>;
  /** 子图表节点：点击进入对应动作，可用工具栏「返回上一级」回到来源图表 */
  placedCanvasRefs?: Record<string, { targetCanvasId: string; x: number; y: number }>;
  /** 与本动作绑定的「设计笔记」子文件夹（相对路径，正斜杠）；新建图表时在磁盘创建 */
  designNoteFolderRel?: string;
  manualEdges: ManualEdge[];
  nodeSize: NodeSize;
  groupNames: Record<string, string>;
  /** 画布平移偏移（拖动画布空白处） */
  boardPan?: { x: number; y: number };
  /** 画布缩放（滚轮缩放） */
  boardZoom?: number;
};

type GraphCachePayload = {
  version: 1;
  updatedAt: number;
  activeCanvasId: string;
  selectedId: string | null;
  canvases: CanvasData[];
  /** 每个素材最多可放置到多少个动作（同一动作仍只能放一份）；缺省为 1 */
  assetUseLimits?: Record<string, number>;
};

const STORAGE_KEY = "design-note-canvas-cache-v1";
const LEGACY_CANVAS_LIST_KEY = "design-note-canvas-list-v1";
const LEGACY_EDGE_KEY = "design-note-manual-graph-v1";
const LEGACY_PLACED_KEY = "design-note-placed-nodes-v1";
const STORAGE_SIZE_KEY = "design-note-node-size-v1";
const GRAPH_API_URL = import.meta.env.VITE_GRAPH_API_URL?.trim() ?? "";
const AUTO_SYNC_DEBOUNCE_MS = 1200;
const BOARD_ZOOM_MIN = 0.25;
const BOARD_ZOOM_MAX = 3;
const BOARD_ZOOM_DEFAULT = 1;

function clampBoardZoom(value: number) {
  return Math.min(BOARD_ZOOM_MAX, Math.max(BOARD_ZOOM_MIN, value));
}

function sanitizeBoardZoom(raw: unknown) {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return clampBoardZoom(raw);
  }
  return BOARD_ZOOM_DEFAULT;
}

const RAW_TXT = import.meta.glob("../相关文档/设计笔记/**/*.txt", {
  eager: true,
  query: "?raw",
  import: "default",
}) as Record<string, string>;

const RAW_PNG = import.meta.glob("../相关文档/设计笔记/**/*.png", {
  eager: true,
  import: "default",
}) as Record<string, string>;

const DESIGN_NOTE_ID_PREFIX = "../相关文档/设计笔记/";

/** 素材展示名：子路径 + 主文件名（与注入 AI 的笔记列表规则一致，便于区分子文件夹） */
function normalizeTitle(pathStr: string) {
  const rel = pathStr.includes(DESIGN_NOTE_ID_PREFIX)
    ? pathStr.slice(DESIGN_NOTE_ID_PREFIX.length)
    : (pathStr.split(/[/\\]/).pop() ?? pathStr);
  const dot = rel.lastIndexOf(".");
  const withoutExt = dot > 0 ? rel.slice(0, dot) : rel;
  return withoutExt.replace(/\\/g, "/");
}

/** 素材列表分组标签：根目录文件与其它子文件夹 */
function folderLabelForAssetId(id: string): string {
  if (!id.startsWith(DESIGN_NOTE_ID_PREFIX)) {
    return "其它";
  }
  const rest = id.slice(DESIGN_NOTE_ID_PREFIX.length);
  const slash = rest.lastIndexOf("/");
  if (slash <= 0) {
    return "根目录";
  }
  return rest.slice(0, slash).replace(/\//g, " / ");
}

function sortFolderKeys(a: string, b: string) {
  const score = (k: string) => (k === "根目录" ? 0 : k === "其它" ? 2 : 1);
  const d = score(a) - score(b);
  if (d !== 0) {
    return d;
  }
  return a.localeCompare(b, "zh-CN");
}

function compareAssetsByNewest(a: AssetNode, b: AssetNode) {
  const ta = a.modifiedAt ?? 0;
  const tb = b.modifiedAt ?? 0;
  if (tb !== ta) {
    return tb - ta;
  }
  return a.title.localeCompare(b.title, "zh-CN");
}

/** 仅在素材列表滚动区内滚动，避免带动整页或右侧图谱 */
function scrollAssetListItemIntoView(el: HTMLElement) {
  const scrollRoot = el.closest(".graph-note-assets-scroll");
  if (!(scrollRoot instanceof HTMLElement)) {
    return;
  }
  const rootRect = scrollRoot.getBoundingClientRect();
  const elRect = el.getBoundingClientRect();
  const padding = 8;
  if (elRect.top < rootRect.top + padding) {
    scrollRoot.scrollTop -= rootRect.top + padding - elRect.top;
  } else if (elRect.bottom > rootRect.bottom - padding) {
    scrollRoot.scrollTop += elRect.bottom - (rootRect.bottom - padding);
  }
}

/** 构建时扫描 glob；新建/删除磁盘素材后需重新 build 才能反映，因此配置了代理时会改用 /api/design-notes/list */
function buildStaticAssetNodesFromGlob() {
  const txtNodes: AssetNode[] = Object.entries(RAW_TXT).map(([path, content]) => ({
    id: path,
    title: normalizeTitle(path),
    kind: "txt",
    content,
  }));
  const pngNodes: AssetNode[] = Object.entries(RAW_PNG).map(([path, url]) => ({
    id: path,
    title: normalizeTitle(path),
    kind: "png",
    content: "",
    url,
  }));
  return [...txtNodes, ...pngNodes].sort(compareAssetsByNewest);
}

function buildEdgeId(source: string, target: string) {
  return source < target ? `${source}@@${target}` : `${target}@@${source}`;
}

function remapAssetIdInGraphCachePayload(payload: GraphCachePayload, oldId: string, newId: string) {
  if (payload.selectedId === oldId) {
    payload.selectedId = newId;
  }
  if (payload.assetUseLimits && oldId in payload.assetUseLimits) {
    const v = payload.assetUseLimits[oldId];
    delete payload.assetUseLimits[oldId];
    payload.assetUseLimits[newId] = v;
  }
  for (const c of payload.canvases) {
    if (c.placedNodes && oldId in c.placedNodes) {
      c.placedNodes[newId] = c.placedNodes[oldId];
      delete c.placedNodes[oldId];
    }
    if (Array.isArray(c.manualEdges)) {
      const seen = new Set<string>();
      const next: ManualEdge[] = [];
      for (const e of c.manualEdges) {
        const s = e.source === oldId ? newId : e.source;
        const t = e.target === oldId ? newId : e.target;
        if (s === t) {
          continue;
        }
        const id = buildEdgeId(s, t);
        if (seen.has(id)) {
          continue;
        }
        seen.add(id);
        next.push({ id, source: s, target: t });
      }
      c.manualEdges = next;
    }
    if (c.groupNames && typeof c.groupNames === "object") {
      const nextGn: Record<string, string> = {};
      for (const [k, v] of Object.entries(c.groupNames)) {
        const parts = k.split("||").map((p) => (p === oldId ? newId : p)).filter(Boolean);
        if (parts.length < 2) {
          continue;
        }
        const nk = parts.slice().sort((a, b) => a.localeCompare(b, "zh-CN")).join("||");
        nextGn[nk] = typeof v === "string" ? v : String(v ?? "");
      }
      c.groupNames = nextGn;
    }
  }
}

function removeAssetFromGraphCachePayload(payload: GraphCachePayload, assetId: string) {
  if (payload.selectedId === assetId) {
    payload.selectedId = null;
  }
  if (payload.assetUseLimits && assetId in payload.assetUseLimits) {
    delete payload.assetUseLimits[assetId];
  }
  for (const c of payload.canvases) {
    if (c.placedNodes && assetId in c.placedNodes) {
      delete c.placedNodes[assetId];
    }
    if (Array.isArray(c.manualEdges)) {
      c.manualEdges = c.manualEdges.filter((e) => e.source !== assetId && e.target !== assetId);
    }
    if (c.groupNames && typeof c.groupNames === "object") {
      const nextGn: Record<string, string> = {};
      for (const [k, v] of Object.entries(c.groupNames)) {
        if (k.split("||").includes(assetId)) {
          continue;
        }
        nextGn[k] = v;
      }
      c.groupNames = nextGn;
    }
  }
}

async function patchDesignNoteCacheAfterRename(
  oldId: string,
  newId: string,
): Promise<void> {
  try {
    const raw = await readAppCache(STORAGE_KEY);
    if (!raw) {
      return;
    }
    const parsed = JSON.parse(raw) as GraphCachePayload;
    remapAssetIdInGraphCachePayload(parsed, oldId, newId);
    parsed.updatedAt = Date.now();
    await writeAppCache(STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // ignore
  }
}

async function patchDesignNoteCacheAfterDelete(assetId: string): Promise<void> {
  try {
    const raw = await readAppCache(STORAGE_KEY);
    if (!raw) {
      return;
    }
    const parsed = JSON.parse(raw) as GraphCachePayload;
    removeAssetFromGraphCachePayload(parsed, assetId);
    parsed.updatedAt = Date.now();
    await writeAppCache(STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // ignore
  }
}

const ASSET_USE_LIMIT_MIN = 1;
const ASSET_USE_LIMIT_MAX = 99;

function countAssetPlacements(allCanvases: CanvasData[], assetId: string) {
  return allCanvases.reduce((n, c) => n + (c.placedNodes[assetId] ? 1 : 0), 0);
}

function getAssetUseLimit(limits: Record<string, number>, assetId: string) {
  const v = limits[assetId];
  if (typeof v !== "number" || !Number.isFinite(v)) {
    return ASSET_USE_LIMIT_MIN;
  }
  return Math.min(ASSET_USE_LIMIT_MAX, Math.max(ASSET_USE_LIMIT_MIN, Math.floor(v)));
}

function sanitizeAssetUseLimits(
  raw: unknown,
  nodeIdSet: Set<string>,
): Record<string, number> {
  if (!raw || typeof raw !== "object") {
    return {};
  }
  const next: Record<string, number> = {};
  for (const [id, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!nodeIdSet.has(id) || typeof val !== "number" || !Number.isFinite(val)) {
      continue;
    }
    const n = Math.floor(val);
    if (n >= ASSET_USE_LIMIT_MIN && n <= ASSET_USE_LIMIT_MAX) {
      next[id] = n;
    }
  }
  return next;
}

function isValidEdge(edge: ManualEdge, nodeIdSet: Set<string>) {
  return nodeIdSet.has(edge.source) && nodeIdSet.has(edge.target) && edge.source !== edge.target;
}

function boardNodeIdSetForCanvas(c: CanvasData): Set<string> {
  return new Set([
    ...Object.keys(c.placedNodes ?? {}),
    ...Object.keys(c.placedCanvasRefs ?? {}),
  ]);
}

function sanitizePlacedCanvasRefs(
  raw: unknown,
  canvasIds: Set<string>,
): Record<string, { targetCanvasId: string; x: number; y: number }> {
  if (!raw || typeof raw !== "object") {
    return {};
  }
  const out: Record<string, { targetCanvasId: string; x: number; y: number }> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof k !== "string" || !k.startsWith("cref-")) {
      continue;
    }
    const o = v as Record<string, unknown>;
    const tid = typeof o.targetCanvasId === "string" ? o.targetCanvasId : "";
    if (!canvasIds.has(tid)) {
      continue;
    }
    const x = typeof o.x === "number" && Number.isFinite(o.x) ? o.x : 0;
    const y = typeof o.y === "number" && Number.isFinite(o.y) ? o.y : 0;
    out[k] = { targetCanvasId: tid, x, y };
  }
  return out;
}

function createCanvasRefInstanceId() {
  return `cref-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function normalizeLoadedCanvases(rawCanvases: unknown, assetIdSet: Set<string>): CanvasData[] {
  if (!Array.isArray(rawCanvases)) {
    return [];
  }
  const canvasIds = new Set<string>();
  for (const raw of rawCanvases) {
    if (raw && typeof raw === "object" && typeof (raw as CanvasData).id === "string") {
      canvasIds.add((raw as CanvasData).id);
    }
  }
  const result: CanvasData[] = [];
  for (const raw of rawCanvases) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const item = raw as Partial<CanvasData>;
    if (!item.id || !item.name) {
      continue;
    }
    const placedCanvasRefs = sanitizePlacedCanvasRefs(item.placedCanvasRefs, canvasIds);
    const placedNodes = Object.fromEntries(
      Object.entries(item.placedNodes ?? {}).filter(([id]) => assetIdSet.has(id)),
    ) as Record<string, { x: number; y: number }>;
    const nodeSize =
      item.nodeSize === "small" || item.nodeSize === "medium" || item.nodeSize === "large"
        ? item.nodeSize
        : "medium";
    const groupNames =
      item.groupNames && typeof item.groupNames === "object"
        ? (item.groupNames as Record<string, string>)
        : {};
    const designNoteFolderRel =
      typeof item.designNoteFolderRel === "string" && item.designNoteFolderRel.trim()
        ? item.designNoteFolderRel.trim()
        : undefined;
    const boardPanRaw = item.boardPan;
    const boardPan =
      boardPanRaw &&
      typeof boardPanRaw === "object" &&
      typeof boardPanRaw.x === "number" &&
      typeof boardPanRaw.y === "number" &&
      Number.isFinite(boardPanRaw.x) &&
      Number.isFinite(boardPanRaw.y)
        ? { x: boardPanRaw.x, y: boardPanRaw.y }
        : { x: 0, y: 0 };
    const boardZoom = sanitizeBoardZoom(item.boardZoom);
    const draft: CanvasData = {
      id: item.id,
      name: item.name,
      placedNodes,
      placedCanvasRefs,
      designNoteFolderRel,
      manualEdges: item.manualEdges ?? [],
      nodeSize,
      groupNames,
      boardPan,
      boardZoom,
    };
    const bid = boardNodeIdSetForCanvas(draft);
    const manualEdges = (item.manualEdges ?? []).filter(
      (edge) => bid.has(edge.source) && bid.has(edge.target) && edge.source !== edge.target,
    );
    result.push({ ...draft, manualEdges });
  }
  return result;
}

function createCanvas(name: string): CanvasData {
  return {
    id: `canvas-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    placedNodes: {},
    placedCanvasRefs: {},
    manualEdges: [],
    nodeSize: "medium",
    groupNames: {},
    boardPan: { x: 0, y: 0 },
    boardZoom: BOARD_ZOOM_DEFAULT,
  };
}

type BoardNodeKind = BoardMaterialNode["kind"];

function getBoardNodeBoxDimensions(nodeSize: NodeSize, kind: BoardNodeKind = "txt") {
  if (kind === "png") {
    if (nodeSize === "small") {
      return { width: 40, height: 40 };
    }
    if (nodeSize === "large") {
      return { width: 56, height: 56 };
    }
    return { width: 48, height: 48 };
  }
  if (nodeSize === "small") {
    return { width: 32, height: 32 };
  }
  if (nodeSize === "large") {
    return { width: 48, height: 48 };
  }
  return { width: 40, height: 40 };
}

function getBoardDotDiameterPx(nodeSize: NodeSize) {
  if (nodeSize === "small") {
    return 12;
  }
  if (nodeSize === "large") {
    return 22;
  }
  return 16;
}

function buildGroupKey(nodeIds: string[]) {
  return nodeIds.slice().sort().join("||");
}

function sanitizeFilenameSegment(name: string) {
  return name.replace(/[/\\?%*:|"<>]/g, "_").trim().slice(0, 80);
}

function blobToBase64Raw(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result ?? "");
      const i = s.indexOf(",");
      resolve(i >= 0 ? s.slice(i + 1) : s);
    };
    reader.onerror = () => reject(new Error("读取文件失败"));
    reader.readAsDataURL(blob);
  });
}

function wrapLinesForCanvas(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\n/)) {
    let remaining = para;
    while (remaining.length) {
      let line = "";
      for (const ch of remaining) {
        const next = line + ch;
        if (ctx.measureText(next).width <= maxWidth) {
          line = next;
        } else {
          break;
        }
      }
      if (!line && remaining.length) {
        line = remaining[0] ?? "";
        remaining = remaining.slice(1);
      } else {
        remaining = remaining.slice(line.length);
      }
      lines.push(line);
      if (lines.length > 48) {
        return lines;
      }
    }
  }
  return lines;
}

function buildCompositeScreenshotCanvas(
  shot: HTMLCanvasElement,
  actionName: string,
  imageTitle: string,
  caption: string,
): HTMLCanvasElement {
  const pad = 14;
  const maxShotW = 1280;
  const titleFont =
    '600 14px system-ui, "Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
  const bodyFont =
    '13px system-ui, "Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';

  const scratch = document.createElement("canvas");
  const measure = scratch.getContext("2d")!;
  measure.font = bodyFont;
  const maxTextW = maxShotW;
  const captionLines = caption.trim() ? wrapLinesForCanvas(measure, caption.trim(), maxTextW) : [];

  const lineHeightTitle = 20;
  const lineHeightBody = 19;
  let headerBottom =
    pad + lineHeightTitle * 2 + (captionLines.length ? 8 + captionLines.length * lineHeightBody : 0);

  const iw = shot.width;
  const ih = shot.height;
  const dw = Math.min(maxShotW, iw);
  const dh = (ih / iw) * dw;
  const outW = Math.round(Math.max(dw + pad * 2, 360));
  const outH = Math.round(headerBottom + 12 + dh + pad);

  const out = document.createElement("canvas");
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = "#f4f4f5";
  ctx.fillRect(0, 0, outW, outH);
  ctx.fillStyle = "#111827";
  let y = pad + 14;
  ctx.font = titleFont;
  ctx.fillText(`动作：${actionName}`, pad, y);
  y += lineHeightTitle;
  ctx.fillText(`图片名称：${imageTitle}`, pad, y);
  y += lineHeightTitle;
  if (captionLines.length) {
    ctx.font = bodyFont;
    for (const line of captionLines) {
      ctx.fillText(line, pad, y);
      y += lineHeightBody;
    }
  }
  const imageTop = y + 10;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(pad, imageTop, dw, dh);
  ctx.drawImage(shot, 0, 0, iw, ih, pad, imageTop, dw, dh);
  return out;
}

function cropVideoFrameFromClientRect(
  video: HTMLVideoElement,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): HTMLCanvasElement | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const vr = video.getBoundingClientRect();
  if (!vw || !vh) {
    return null;
  }
  const scaleX = vw / vr.width;
  const scaleY = vh / vr.height;
  const rx0 = Math.min(minX, maxX);
  const ry0 = Math.min(minY, maxY);
  const rx1 = Math.max(minX, maxX);
  const ry1 = Math.max(minY, maxY);
  const ix0 = (rx0 - vr.left) * scaleX;
  const iy0 = (ry0 - vr.top) * scaleY;
  const ix1 = (rx1 - vr.left) * scaleX;
  const iy1 = (ry1 - vr.top) * scaleY;
  const sw = ix1 - ix0;
  const sh = iy1 - iy0;
  if (sw < 2 || sh < 2) {
    return null;
  }
  const sx = Math.max(0, Math.min(vw - 1, ix0));
  const sy = Math.max(0, Math.min(vh - 1, iy0));
  const sww = Math.max(1, Math.min(vw - sx, sw));
  const shh = Math.max(1, Math.min(vh - sy, sh));
  const c = document.createElement("canvas");
  c.width = Math.round(sww);
  c.height = Math.round(shh);
  const ctx = c.getContext("2d")!;
  ctx.drawImage(video, sx, sy, sww, shh, 0, 0, sww, shh);
  return c;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(blob);
  });
}

function inferJsPdfImageFormat(mime: string, fallback: "PNG" | "JPEG" | "WEBP"): "PNG" | "JPEG" | "WEBP" {
  const lower = mime.toLowerCase();
  if (lower.includes("jpeg") || lower.includes("jpg")) {
    return "JPEG";
  }
  if (lower.includes("webp")) {
    return "WEBP";
  }
  if (lower.includes("png")) {
    return "PNG";
  }
  return fallback;
}

function loadImageNaturalSize(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error("图片解码失败"));
    img.src = src;
  });
}

const CAPTION_FONT =
  '10px system-ui, "Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';

function truncateCanvasLine(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (!text) {
    return "";
  }
  if (ctx.measureText(text).width <= maxW) {
    return text;
  }
  const ell = "…";
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = text.slice(0, mid) + ell;
    if (ctx.measureText(candidate).width <= maxW) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return text.slice(0, lo) + ell;
}

function wrapFilenameForCaptionCanvas(
  ctx: CanvasRenderingContext2D,
  fileName: string,
  maxInnerW: number,
  maxLines: number,
): string[] {
  const lines: string[] = [];
  let remaining = fileName;
  for (let lineIdx = 0; lineIdx < maxLines && remaining; lineIdx++) {
    const isLast = lineIdx === maxLines - 1;
    if (isLast) {
      lines.push(truncateCanvasLine(ctx, remaining, maxInnerW));
      break;
    }
    let line = "";
    for (const ch of remaining) {
      const next = line + ch;
      if (ctx.measureText(next).width <= maxInnerW) {
        line = next;
      } else {
        break;
      }
    }
    if (!line) {
      line = remaining[0] ?? "";
      remaining = remaining.slice(1);
    } else {
      remaining = remaining.slice(line.length);
    }
    lines.push(line);
  }
  return lines;
}

/** 用离屏 canvas 生成文件名条（避免 jsPDF 内置字体无法显示中文文件名） */
function renderFilenameCaptionPng(
  fileName: string,
  maxWidthMm: number,
): { dataUrl: string; heightMm: number; widthMm: number } {
  const logicalPxPerMm = 96 / 25.4;
  const maxLogicalW = Math.max(32, maxWidthMm * logicalPxPerMm);
  const fontPx = 10;
  const lineHeight = Math.round(fontPx * 1.45);
  const padX = 3;
  const padY = 2;
  const maxInnerW = Math.max(8, maxLogicalW - padX * 2);

  const scratch = document.createElement("canvas");
  const ctx = scratch.getContext("2d");
  if (!ctx) {
    return {
      dataUrl:
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      heightMm: 1,
      widthMm: Math.min(maxWidthMm, 10),
    };
  }
  ctx.font = CAPTION_FONT;
  const lines = wrapFilenameForCaptionCanvas(ctx, fileName, maxInnerW, 6);

  let maxLineW = 0;
  for (const line of lines) {
    maxLineW = Math.max(maxLineW, ctx.measureText(line).width);
  }
  const contentW = Math.min(maxLogicalW, maxLineW + padX * 2);
  const contentH = Math.max(lineHeight + padY * 2, lines.length * lineHeight + padY * 2);

  const dpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(contentW * dpr));
  canvas.height = Math.max(1, Math.ceil(contentH * dpr));
  const dctx = canvas.getContext("2d")!;
  dctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  dctx.fillStyle = "#1a1a1a";
  dctx.font = CAPTION_FONT;
  lines.forEach((line, i) => {
    dctx.fillText(line, padX, padY + (i + 1) * lineHeight - Math.round(fontPx * 0.2));
  });

  const dataUrl = canvas.toDataURL("image/png");
  const heightMm = (contentH * 25.4) / 96;
  const widthMm = (contentW * 25.4) / 96;
  return { dataUrl, heightMm, widthMm };
}

function getGraphApiUrl() {
  if (GRAPH_API_URL) {
    return GRAPH_API_URL;
  }
  const chatApiUrl = import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";
  if (!chatApiUrl) {
    return "";
  }
  return chatApiUrl.replace(/\/api\/chat$/i, "/api/graph");
}

/** 与 graph/chat 同源代理上的设计笔记文件操作（重命名 / 删除磁盘素材） */
function getDesignNotesFsApiUrl() {
  const g = import.meta.env.VITE_GRAPH_API_URL?.trim() ?? "";
  if (g) {
    return g.replace(/\/api\/graph\/?$/i, "/api/design-notes");
  }
  const c = import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";
  if (c) {
    return c.replace(/\/api\/chat\/?$/i, "/api/design-notes");
  }
  return "";
}

export default function DesignKnowledgeGraphPage() {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const noteItemRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const remoteInitDoneRef = useRef(false);
  const skipRemoteSaveRef = useRef(false);
  const staticNodes = useMemo(() => buildStaticAssetNodesFromGlob(), []);
  const designNotesFsApiUrl = useMemo(() => getDesignNotesFsApiUrl(), []);
  const [remoteAssetNodes, setRemoteAssetNodes] = useState<AssetNode[] | null | undefined>(
    undefined,
  );

  useEffect(() => {
    if (!designNotesFsApiUrl) {
      setRemoteAssetNodes(undefined);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`${designNotesFsApiUrl}/list`);
        const data = (await res.json()) as {
          ok?: boolean;
          items?: Array<{
            id?: string;
            title?: string;
            kind?: string;
            content?: string;
            modifiedAt?: number;
          }>;
        };
        if (!res.ok || !Array.isArray(data.items)) {
          throw new Error("bad list response");
        }
        const mapped: AssetNode[] = data.items.map((item) => {
          const kind = item.kind === "png" ? "png" : "txt";
          const id = String(item.id ?? "");
          return {
            id,
            title: String(item.title ?? ""),
            kind,
            content: kind === "txt" ? String(item.content ?? "") : "",
            url:
              kind === "png"
                ? `${designNotesFsApiUrl}/asset?id=${encodeURIComponent(id)}`
                : undefined,
            modifiedAt:
              typeof item.modifiedAt === "number" && Number.isFinite(item.modifiedAt)
                ? item.modifiedAt
                : undefined,
          };
        });
        if (!cancelled) {
          setRemoteAssetNodes(mapped);
        }
      } catch {
        if (!cancelled) {
          setRemoteAssetNodes(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [designNotesFsApiUrl]);

  const nodes = useMemo(() => {
    if (!designNotesFsApiUrl) {
      return staticNodes;
    }
    if (remoteAssetNodes === undefined || remoteAssetNodes === null) {
      return staticNodes;
    }
    return remoteAssetNodes;
  }, [designNotesFsApiUrl, remoteAssetNodes, staticNodes]);

  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedId((prev) => {
      if (prev != null && nodes.some((n) => n.id === prev)) {
        return prev;
      }
      return nodes[0]?.id ?? null;
    });
  }, [nodes]);
  const [canvases, setCanvases] = useState<CanvasData[]>([]);
  const [activeCanvasId, setActiveCanvasId] = useState<string>("");
  /** 从子图表节点进入下级图表时的上一级动作 id 栈，用于「返回上一级」 */
  const [canvasNavStack, setCanvasNavStack] = useState<string[]>([]);
  const [pendingSourceId, setPendingSourceId] = useState<string | null>(null);
  /** 画布工具：默认浏览；连线 / 删除由工具栏两个按钮切换 */
  const [boardTool, setBoardTool] = useState<"none" | "link" | "delete">("none");
  const [selectedGroupKey, setSelectedGroupKey] = useState<string>("");
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);
  const [canvasDialog, setCanvasDialog] = useState<{ mode: "create" | "rename"; value: string } | null>(null);
  const [draggingNode, setDraggingNode] = useState<{ id: string; offsetX: number; offsetY: number } | null>(null);
  const [panningBoard, setPanningBoard] = useState<{
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
  } | null>(null);
  const boardViewRef = useRef({ pan: { x: 0, y: 0 }, zoom: BOARD_ZOOM_DEFAULT });
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [remoteSyncStatus, setRemoteSyncStatus] = useState("未同步到项目文件");
  const [assetUseLimits, setAssetUseLimits] = useState<Record<string, number>>({});
  const [exportingGroupPdf, setExportingGroupPdf] = useState(false);
  const [assetFileOpDialog, setAssetFileOpDialog] = useState<
    | null
    | { mode: "rename"; id: string; value: string }
    | { mode: "delete"; id: string }
  >(null);
  const [assetFileOpBusy, setAssetFileOpBusy] = useState(false);

  const [f1DialogOpen, setF1DialogOpen] = useState(false);
  const [f1Step, setF1Step] = useState<"form" | "crop">("form");
  const [f1ImageName, setF1ImageName] = useState("");
  const [f1Caption, setF1Caption] = useState("");
  const [f1NewCanvas, setF1NewCanvas] = useState(false);
  const [f1NewCanvasName, setF1NewCanvasName] = useState("");
  const [f1Overwrite, setF1Overwrite] = useState(false);
  const [f1SubFolder, setF1SubFolder] = useState("");
  const [f1Busy, setF1Busy] = useState(false);
  const [f1CropBox, setF1CropBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(
    null,
  );
  const f1DragRef = useRef<{ active: boolean; x0: number; y0: number } | null>(null);
  const f1StreamRef = useRef<MediaStream | null>(null);
  const f1VideoRef = useRef<HTMLVideoElement | null>(null);
  const finalizeF1Ref = useRef<(c: HTMLCanvasElement) => Promise<void>>(async () => {});

  useEffect(() => {
    const nodeIdSet = new Set(nodes.map((item) => item.id));
    let cancelled = false;
    void (async () => {
      try {
        const raw = await readAppCache(STORAGE_KEY);
        if (cancelled) return;
        if (raw) {
          const parsed = JSON.parse(raw) as GraphCachePayload;
          setAssetUseLimits(sanitizeAssetUseLimits(parsed.assetUseLimits, nodeIdSet));
          const safeCanvases = normalizeLoadedCanvases(parsed.canvases ?? [], nodeIdSet);
          if (safeCanvases.length > 0) {
            setCanvases(safeCanvases);
            const cachedActiveId = safeCanvases.some((item) => item.id === parsed.activeCanvasId)
              ? parsed.activeCanvasId
              : safeCanvases[0].id;
            setActiveCanvasId(cachedActiveId);
            setSelectedId(parsed.selectedId ?? null);
            setLastSyncedAt(typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now());
            return;
          }
        }

        const legacyCanvasRaw = await readAppCache(LEGACY_CANVAS_LIST_KEY);
        if (cancelled) return;
        if (legacyCanvasRaw) {
          setAssetUseLimits({});
          const parsed = JSON.parse(legacyCanvasRaw) as CanvasData[];
          const safeCanvases = normalizeLoadedCanvases(parsed, nodeIdSet);
          if (safeCanvases.length > 0) {
            const now = Date.now();
            setCanvases(safeCanvases);
            setActiveCanvasId(safeCanvases[0].id);
            setLastSyncedAt(now);
            void removeAppCache(LEGACY_CANVAS_LIST_KEY);
            return;
          }
        }

        setAssetUseLimits({});
        const legacyEdgesRaw = await readAppCache(LEGACY_EDGE_KEY);
        const legacyPlacedRaw = await readAppCache(LEGACY_PLACED_KEY);
        const legacySizeRaw = await readAppCache(STORAGE_SIZE_KEY);
        if (cancelled) return;
        const legacyEdges = legacyEdgesRaw ? (JSON.parse(legacyEdgesRaw) as ManualEdge[]) : [];
        const legacyPlaced = legacyPlacedRaw
          ? (JSON.parse(legacyPlacedRaw) as Record<string, { x: number; y: number }>)
          : {};
        const first = createCanvas("默认动作");
        first.manualEdges = legacyEdges.filter((item) => isValidEdge(item, nodeIdSet));
        first.placedNodes = Object.fromEntries(
          Object.entries(legacyPlaced).filter(([id]) => nodeIdSet.has(id)),
        ) as Record<string, { x: number; y: number }>;
        first.nodeSize =
          legacySizeRaw === "small" || legacySizeRaw === "medium" || legacySizeRaw === "large"
            ? legacySizeRaw
            : "medium";
        setCanvases([first]);
        setActiveCanvasId(first.id);
        setLastSyncedAt(Date.now());
        if (legacyEdgesRaw || legacyPlacedRaw || legacySizeRaw) {
          void removeAppCache(LEGACY_EDGE_KEY);
          void removeAppCache(LEGACY_PLACED_KEY);
          void removeAppCache(STORAGE_SIZE_KEY);
        }
      } catch {
        if (cancelled) return;
        setAssetUseLimits({});
        const first = createCanvas("默认动作");
        setCanvases([first]);
        setActiveCanvasId(first.id);
        setLastSyncedAt(Date.now());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nodes]);

  useEffect(() => {
    if (canvases.length > 0) {
      const payload: GraphCachePayload = {
        version: 1,
        updatedAt: Date.now(),
        activeCanvasId,
        selectedId,
        canvases,
        assetUseLimits,
      };
      void writeAppCache(STORAGE_KEY, JSON.stringify(payload));
      setLastSyncedAt(payload.updatedAt);
    }
  }, [canvases, activeCanvasId, selectedId, assetUseLimits]);

  const activeCanvas = useMemo(
    () => canvases.find((item) => item.id === activeCanvasId) ?? canvases[0] ?? null,
    [canvases, activeCanvasId],
  );
  const placedNodes = activeCanvas?.placedNodes ?? {};
  const placedCanvasRefs = activeCanvas?.placedCanvasRefs ?? {};
  const manualEdges = activeCanvas?.manualEdges ?? [];

  function boardPosForNode(nodeId: string): { x: number; y: number } | undefined {
    return placedNodes[nodeId] ?? placedCanvasRefs[nodeId];
  }
  const nodeSize = activeCanvas?.nodeSize ?? "medium";
  const boardPan = activeCanvas?.boardPan ?? { x: 0, y: 0 };
  const boardZoom = activeCanvas?.boardZoom ?? BOARD_ZOOM_DEFAULT;
  boardViewRef.current = { pan: boardPan, zoom: boardZoom };
  const groupNames = activeCanvas?.groupNames ?? {};
  const graphApiUrl = getGraphApiUrl();

  const nodeMap = useMemo(() => new Map(nodes.map((item) => [item.id, item])), [nodes]);
  const placedNodeList = useMemo(() => {
    const list: { node: BoardMaterialNode; pos: { x: number; y: number } }[] = [];
    for (const [id, pos] of Object.entries(placedNodes)) {
      const node = nodeMap.get(id);
      if (!node) {
        continue;
      }
      list.push({ node, pos });
    }
    for (const [refId, ref] of Object.entries(placedCanvasRefs)) {
      const target = canvases.find((c) => c.id === ref.targetCanvasId);
      if (!target) {
        continue;
      }
      list.push({
        node: {
          id: refId,
          kind: "canvas",
          title: target.name,
          targetCanvasId: ref.targetCanvasId,
        },
        pos: { x: ref.x, y: ref.y },
      });
    }
    return list;
  }, [placedNodes, placedCanvasRefs, nodeMap, canvases]);

  const groups = useMemo(() => {
    const placedIds = new Set([...Object.keys(placedNodes), ...Object.keys(placedCanvasRefs)]);
    const adjacency = new Map<string, Set<string>>();
    for (const edge of manualEdges) {
      if (!placedIds.has(edge.source) || !placedIds.has(edge.target)) {
        continue;
      }
      if (!adjacency.has(edge.source)) adjacency.set(edge.source, new Set());
      if (!adjacency.has(edge.target)) adjacency.set(edge.target, new Set());
      adjacency.get(edge.source)!.add(edge.target);
      adjacency.get(edge.target)!.add(edge.source);
    }
    const visited = new Set<string>();
    const comps: { key: string; nodeIds: string[]; name: string }[] = [];
    const candidates = Array.from(adjacency.keys()).sort((a, b) => a.localeCompare(b, "zh-CN"));
    for (const start of candidates) {
      if (visited.has(start)) continue;
      const stack = [start];
      const nodeIds: string[] = [];
      visited.add(start);
      while (stack.length) {
        const curr = stack.pop()!;
        nodeIds.push(curr);
        const next = adjacency.get(curr);
        if (!next) continue;
        for (const nid of next) {
          if (!visited.has(nid)) {
            visited.add(nid);
            stack.push(nid);
          }
        }
      }
      if (nodeIds.length > 1) {
        const key = buildGroupKey(nodeIds);
        comps.push({ key, nodeIds: nodeIds.sort((a, b) => a.localeCompare(b, "zh-CN")), name: "" });
      }
    }
    comps.sort((a, b) => a.nodeIds[0].localeCompare(b.nodeIds[0], "zh-CN"));
    return comps.map((item, idx) => ({
      ...item,
      name: (groupNames[item.key] || "").trim() || `分组${idx + 1}`,
    }));
  }, [placedNodes, placedCanvasRefs, manualEdges, groupNames]);

  const nodeGroupMap = useMemo(() => {
    const map = new Map<string, { key: string; name: string }>();
    for (const group of groups) {
      for (const nodeId of group.nodeIds) {
        map.set(nodeId, { key: group.key, name: group.name });
      }
    }
    return map;
  }, [groups]);

  const assetsByFolder = useMemo(() => {
    const m = new Map<string, AssetNode[]>();
    for (const n of nodes) {
      const label = folderLabelForAssetId(n.id);
      if (!m.has(label)) {
        m.set(label, []);
      }
      m.get(label)!.push(n);
    }
    const keys = [...m.keys()].sort(sortFolderKeys);
    return keys.map((folder) => ({
      folder,
      items: m.get(folder)!.sort(compareAssetsByNewest),
    }));
  }, [nodes]);

  useEffect(() => {
    if (!groups.length) {
      if (selectedGroupKey) {
        setSelectedGroupKey("");
      }
      return;
    }
    if (!groups.some((item) => item.key === selectedGroupKey)) {
      setSelectedGroupKey(groups[0].key);
    }
  }, [groups, selectedGroupKey]);

  useEffect(() => {
    if (!selectedId) {
      return;
    }
    const el = noteItemRefs.current[selectedId];
    if (!el) {
      return;
    }
    scrollAssetListItemIntoView(el);
  }, [selectedId]);

  useEffect(() => {
    if (boardTool !== "link") {
      setPendingSourceId(null);
    }
  }, [boardTool]);

  function updateActiveCanvas(updater: (canvas: CanvasData) => CanvasData) {
    if (!activeCanvas) {
      return;
    }
    setCanvases((prev) => prev.map((item) => (item.id === activeCanvas.id ? updater(item) : item)));
  }

  function setPlacedNodes(updater: (prev: Record<string, { x: number; y: number }>) => Record<string, { x: number; y: number }>) {
    updateActiveCanvas((item) => ({ ...item, placedNodes: updater(item.placedNodes) }));
  }

  function setManualEdges(updater: (prev: ManualEdge[]) => ManualEdge[]) {
    updateActiveCanvas((item) => ({ ...item, manualEdges: updater(item.manualEdges) }));
  }

  function setPlacedCanvasRefs(
    updater: (
      prev: Record<string, { targetCanvasId: string; x: number; y: number }>,
    ) => Record<string, { targetCanvasId: string; x: number; y: number }>,
  ) {
    updateActiveCanvas((item) => ({
      ...item,
      placedCanvasRefs: updater(item.placedCanvasRefs ?? {}),
    }));
  }

  function moveBoardNodePosition(nodeId: string, x: number, y: number) {
    updateActiveCanvas((item) => {
      if (item.placedNodes[nodeId]) {
        return {
          ...item,
          placedNodes: { ...item.placedNodes, [nodeId]: { x, y } },
        };
      }
      const ref = item.placedCanvasRefs?.[nodeId];
      if (ref) {
        return {
          ...item,
          placedCanvasRefs: {
            ...(item.placedCanvasRefs ?? {}),
            [nodeId]: { ...ref, x, y },
          },
        };
      }
      return item;
    });
  }

  function enterSubCanvas(targetCanvasId: string) {
    setCanvasNavStack((prev) => [...prev, activeCanvasId]);
    setActiveCanvasId(targetCanvasId);
    setPendingSourceId(null);
    setBoardTool("none");
  }

  function popCanvasNav() {
    setCanvasNavStack((prev) => {
      if (!prev.length) {
        return prev;
      }
      const parentId = prev[prev.length - 1]!;
      setActiveCanvasId(parentId);
      return prev.slice(0, -1);
    });
    setPendingSourceId(null);
    setBoardTool("none");
  }

  function setNodeSize(size: NodeSize) {
    updateActiveCanvas((item) => ({ ...item, nodeSize: size }));
  }

  function createNewCanvas(rawName: string) {
    const name = rawName.trim() || `新动作${canvases.length + 1}`;
    const next = createCanvas(name);
    setCanvases((prev) => [...prev, next]);
    setActiveCanvasId(next.id);
    setCanvasNavStack([]);
    setSelectedId(null);
    setPendingSourceId(null);
    setBoardTool("none");

    let folderSeg = sanitizeFilenameSegment(name);
    if (!folderSeg) {
      folderSeg = `chart_${next.id.replace(/^canvas-/, "").slice(0, 10)}`;
    }
    if (designNotesFsApiUrl) {
      void (async () => {
        try {
          const res = await fetch(`${designNotesFsApiUrl}/mkdir`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ relativeDir: folderSeg }),
          });
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            relativePath?: string;
            error?: string;
          };
          if (!res.ok) {
            return;
          }
          const rel =
            typeof data.relativePath === "string" && data.relativePath.trim()
              ? data.relativePath.trim()
              : folderSeg;
          setCanvases((prev) =>
            prev.map((c) => (c.id === next.id ? { ...c, designNoteFolderRel: rel } : c)),
          );
        } catch {
          // 未启动代理时跳过
        }
      })();
    }
  }

  function renameActiveCanvas(rawName: string) {
    const name = rawName.trim();
    if (!name || !activeCanvas) {
      return;
    }
    updateActiveCanvas((item) => ({ ...item, name }));
  }

  function deleteActiveCanvas() {
    if (!activeCanvas) {
      return;
    }
    const deletedId = activeCanvas.id;
    if (canvases.length <= 1) {
      const fallback = createCanvas("默认动作");
      setCanvases([fallback]);
      setActiveCanvasId(fallback.id);
      setCanvasNavStack([]);
      setSelectedId(null);
      setPendingSourceId(null);
      setBoardTool("none");
      return;
    }
    const currentIndex = canvases.findIndex((item) => item.id === activeCanvas.id);
    const nextCanvas = canvases[currentIndex - 1] ?? canvases[currentIndex + 1] ?? canvases[0];
    setCanvases((prev) =>
      prev
        .filter((item) => item.id !== deletedId)
        .map((c) => {
          const refs = Object.fromEntries(
            Object.entries(c.placedCanvasRefs ?? {}).filter(([, v]) => v.targetCanvasId !== deletedId),
          );
          const edges = (c.manualEdges ?? []).filter(
            (e) => e.source !== deletedId && e.target !== deletedId,
          );
          return { ...c, placedCanvasRefs: refs, manualEdges: edges };
        }),
    );
    setActiveCanvasId(nextCanvas.id);
    setCanvasNavStack((stack) => stack.filter((id) => id !== deletedId));
    setSelectedId(null);
    setPendingSourceId(null);
    setBoardTool("none");
  }

  function openCreateCanvasDialog() {
    setCanvasDialog({ mode: "create", value: `新动作${canvases.length + 1}` });
  }

  function openRenameCanvasDialog() {
    if (!activeCanvas) {
      return;
    }
    setCanvasDialog({ mode: "rename", value: activeCanvas.name });
  }

  function submitCanvasDialog() {
    if (!canvasDialog) {
      return;
    }
    if (canvasDialog.mode === "create") {
      createNewCanvas(canvasDialog.value);
    } else {
      renameActiveCanvas(canvasDialog.value);
    }
    setCanvasDialog(null);
  }

  function clientToBoardPoint(clientX: number, clientY: number) {
    const board = boardRef.current;
    if (!board) {
      return { x: 0, y: 0 };
    }
    const rect = board.getBoundingClientRect();
    const { pan, zoom } = boardViewRef.current;
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom,
    };
  }

  function applyBoardZoomAtClient(clientX: number, clientY: number, nextZoom: number) {
    const board = boardRef.current;
    if (!board) {
      return;
    }
    const rect = board.getBoundingClientRect();
    const cx = clientX - rect.left;
    const cy = clientY - rect.top;
    const { pan, zoom: oldZoom } = boardViewRef.current;
    const clamped = clampBoardZoom(nextZoom);
    if (Math.abs(clamped - oldZoom) < 0.0001) {
      return;
    }
    const bx = (cx - pan.x) / oldZoom;
    const by = (cy - pan.y) / oldZoom;
    updateActiveCanvas((item) => ({
      ...item,
      boardZoom: clamped,
      boardPan: { x: cx - bx * clamped, y: cy - by * clamped },
    }));
  }

  function resetBoardView() {
    updateActiveCanvas((item) => ({
      ...item,
      boardPan: { x: 0, y: 0 },
      boardZoom: BOARD_ZOOM_DEFAULT,
    }));
  }

  function addEdge(sourceId: string, targetId: string) {
    if (!sourceId || !targetId || sourceId === targetId) {
      return;
    }
    const id = buildEdgeId(sourceId, targetId);
    setManualEdges((prev) => {
      if (prev.some((item) => item.id === id)) {
        return prev;
      }
      return [...prev, { id, source: sourceId, target: targetId }];
    });
  }

  function removeEdge(edgeId: string) {
    setManualEdges((prev) => prev.filter((item) => item.id !== edgeId));
  }

  function removePlacedNode(nodeId: string) {
    if (activeCanvas?.placedCanvasRefs?.[nodeId]) {
      setPlacedCanvasRefs((prev) => {
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      setManualEdges((prev) => prev.filter((item) => item.source !== nodeId && item.target !== nodeId));
      if (pendingSourceId === nodeId) {
        setPendingSourceId(null);
      }
      if (selectedId === nodeId) {
        setSelectedId(null);
      }
      return;
    }
    setPlacedNodes((prev) => {
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
    setManualEdges((prev) => prev.filter((item) => item.source !== nodeId && item.target !== nodeId));
    if (pendingSourceId === nodeId) {
      setPendingSourceId(null);
    }
    if (selectedId === nodeId) {
      setSelectedId(null);
    }
  }

  function onDragStart(nodeId: string, event: DragEvent<HTMLLIElement>) {
    event.dataTransfer.setData("text/plain", nodeId);
  }

  function onDropToBoard(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    const raw = event.dataTransfer.getData("text/plain");
    if (raw.startsWith("canvas-ref:")) {
      const targetCanvasId = raw.slice("canvas-ref:".length);
      if (!targetCanvasId || targetCanvasId === activeCanvasId) {
        return;
      }
      if (!canvases.some((c) => c.id === targetCanvasId)) {
        return;
      }
      const refId = createCanvasRefInstanceId();
      const { width: nodeWidth, height: nodeHeight } = getBoardNodeBoxDimensions(nodeSize, "canvas");
      const pt = clientToBoardPoint(event.clientX, event.clientY);
      const x = Math.max(0, pt.x - nodeWidth / 2);
      const y = Math.max(0, pt.y - nodeHeight / 2);
      setPlacedCanvasRefs((prev) => ({ ...prev, [refId]: { targetCanvasId, x, y } }));
      return;
    }
    const nodeId = raw;
    if (!nodeId || !nodeMap.has(nodeId)) {
      return;
    }
    if (placedNodes[nodeId]) {
      return;
    }
    const placedCount = countAssetPlacements(canvases, nodeId);
    const limit = getAssetUseLimit(assetUseLimits, nodeId);
    if (placedCount >= limit) {
      return;
    }
    const asset = nodeMap.get(nodeId);
    const kind = asset?.kind ?? "txt";
    const { width: nodeWidth, height: nodeHeight } = getBoardNodeBoxDimensions(nodeSize, kind);
    const pt = clientToBoardPoint(event.clientX, event.clientY);
    const x = Math.max(0, pt.x - nodeWidth / 2);
    const y = Math.max(0, pt.y - nodeHeight / 2);
    setPlacedNodes((prev) => ({ ...prev, [nodeId]: { x, y } }));
  }

  function onBoardNodeActivate(nodeId: string) {
    const refMeta = activeCanvas?.placedCanvasRefs?.[nodeId];
    if (refMeta) {
      if (boardTool === "delete") {
        removePlacedNode(nodeId);
        return;
      }
      if (boardTool === "link") {
        onNodeLinkClick(nodeId);
        return;
      }
      enterSubCanvas(refMeta.targetCanvasId);
      return;
    }
    if (boardTool === "delete") {
      removePlacedNode(nodeId);
      return;
    }
    if (boardTool === "link") {
      onNodeLinkClick(nodeId);
      return;
    }
    setSelectedId(nodeId);
    const node = nodeMap.get(nodeId);
    if (node?.kind === "png" && node.url) {
      setPreviewImage({ url: node.url, title: node.title });
    }
  }

  function onNodeLinkClick(nodeId: string) {
    setSelectedId(nodeId);
    if (!pendingSourceId) {
      setPendingSourceId(nodeId);
      return;
    }
    if (pendingSourceId === nodeId) {
      setPendingSourceId(null);
      return;
    }
    addEdge(pendingSourceId, nodeId);
    setPendingSourceId(null);
  }

  function clearBoard() {
    updateActiveCanvas((item) => ({
      ...item,
      placedNodes: {},
      placedCanvasRefs: {},
      manualEdges: [],
      groupNames: {},
      boardPan: { x: 0, y: 0 },
      boardZoom: BOARD_ZOOM_DEFAULT,
    }));
    setPendingSourceId(null);
    setBoardTool("none");
    setSelectedGroupKey("");
  }

  function renameSelectedGroup() {
    if (!selectedGroupKey) {
      return;
    }
    const target = groups.find((item) => item.key === selectedGroupKey);
    if (!target) {
      return;
    }
    const nextName = window.prompt("请输入分组名称", target.name);
    if (nextName == null) {
      return;
    }
    const name = nextName.trim();
    if (!name) {
      return;
    }
    updateActiveCanvas((item) => ({
      ...item,
      groupNames: { ...(item.groupNames ?? {}), [selectedGroupKey]: name },
    }));
  }

  async function exportSelectedGroupImagesPdf() {
    if (!selectedGroupKey) {
      return;
    }
    const target = groups.find((item) => item.key === selectedGroupKey);
    if (!target) {
      return;
    }
    const pngNodes = target.nodeIds
      .map((id) => nodeMap.get(id))
      .filter((item): item is AssetNode => !!item && item.kind === "png" && !!item.url);
    if (!pngNodes.length) {
      window.alert("当前分组内没有图片素材（.png）。");
      return;
    }
    setExportingGroupPdf(true);
    try {
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const margin = 8;
      const maxW = pageW - margin * 2;
      const maxH = pageH - margin * 2;
      const captionGapMm = 2;
      let firstPage = true;
      for (const node of pngNodes) {
        const res = await fetch(node.url!);
        if (!res.ok) {
          throw new Error(`「${node.title}」加载失败（HTTP ${res.status}）`);
        }
        const blob = await res.blob();
        const dataUrl = await blobToDataUrl(blob);
        const extFallback: "PNG" | "JPEG" | "WEBP" = /\.jpe?g$/i.test(node.id) ? "JPEG" : /\.webp$/i.test(node.id) ? "WEBP" : "PNG";
        const format = inferJsPdfImageFormat(blob.type || "", extFallback);
        const { width: iw, height: ih } = await loadImageNaturalSize(dataUrl);
        const fileDisplayName = node.id.split(/[/\\]/).pop() ?? `${node.title}.png`;
        const caption = renderFilenameCaptionPng(fileDisplayName, maxW);
        const imageBandH = Math.max(20, maxH - caption.heightMm - captionGapMm);
        if (!firstPage) {
          pdf.addPage();
        }
        firstPage = false;
        const imgAspect = iw / ih;
        let drawW = maxW;
        let drawH = drawW / imgAspect;
        if (drawH > imageBandH) {
          drawH = imageBandH;
          drawW = drawH * imgAspect;
        }
        const x = margin + (maxW - drawW) / 2;
        const y = margin + (imageBandH - drawH) / 2;
        pdf.addImage(dataUrl, format, x, y, drawW, drawH);
        const capW = Math.min(maxW, caption.widthMm);
        const capH = (caption.heightMm * capW) / caption.widthMm;
        const capX = margin + (maxW - capW) / 2;
        const capY = margin + imageBandH + captionGapMm;
        pdf.addImage(caption.dataUrl, "PNG", capX, capY, capW, capH);
      }
      const baseName = sanitizeFilenameSegment(target.name);
      pdf.save(`${baseName || "分组"}-图片.pdf`);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err));
    } finally {
      setExportingGroupPdf(false);
    }
  }

  function onNodePointerDown(nodeId: string, event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) {
      return;
    }
    event.stopPropagation();
    const board = boardRef.current;
    if (!board) {
      return;
    }
    const boardRect = board.getBoundingClientRect();
    const { pan, zoom } = boardViewRef.current;
    const pos = boardPosForNode(nodeId);
    const pointerBoardX = (event.clientX - boardRect.left - pan.x) / zoom;
    const pointerBoardY = (event.clientY - boardRect.top - pan.y) / zoom;
    setDraggingNode({
      id: nodeId,
      offsetX: pointerBoardX - (pos?.x ?? 0),
      offsetY: pointerBoardY - (pos?.y ?? 0),
    });
  }

  function onBoardPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || boardTool !== "none" || draggingNode) {
      return;
    }
    const target = event.target as HTMLElement;
    if (target.closest(".graph-board-node") || target.closest(".graph-edge-remove")) {
      return;
    }
    event.preventDefault();
    setPanningBoard({
      startX: event.clientX,
      startY: event.clientY,
      origPanX: boardViewRef.current.pan.x,
      origPanY: boardViewRef.current.pan.y,
    });
  }

  useEffect(() => {
    if (!panningBoard) {
      return;
    }
    const activePan = panningBoard;
    function onPointerMove(event: PointerEvent) {
      const dx = event.clientX - activePan.startX;
      const dy = event.clientY - activePan.startY;
      updateActiveCanvas((item) => ({
        ...item,
        boardPan: { x: activePan.origPanX + dx, y: activePan.origPanY + dy },
      }));
    }
    function onPointerUp() {
      setPanningBoard(null);
    }
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [panningBoard, activeCanvasId]);

  useEffect(() => {
    if (!draggingNode) {
      return;
    }
    const activeDrag = draggingNode;
    function onPointerMove(event: PointerEvent) {
      const board = boardRef.current;
      if (!board) {
        return;
      }
      const boardRect = board.getBoundingClientRect();
      const { pan, zoom } = boardViewRef.current;
      const x = Math.max(0, (event.clientX - boardRect.left - pan.x) / zoom - activeDrag.offsetX);
      const y = Math.max(0, (event.clientY - boardRect.top - pan.y) / zoom - activeDrag.offsetY);
      moveBoardNodePosition(activeDrag.id, x, y);
    }
    function onPointerUp() {
      setDraggingNode(null);
    }
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [draggingNode, nodeSize, activeCanvasId]);

  useEffect(() => {
    const board = boardRef.current;
    if (!board) {
      return;
    }
    function onWheel(event: WheelEvent) {
      event.preventDefault();
      event.stopPropagation();
      const factor = Math.exp(-event.deltaY * 0.001);
      const { zoom } = boardViewRef.current;
      applyBoardZoomAtClient(event.clientX, event.clientY, zoom * factor);
    }
    board.addEventListener("wheel", onWheel, { passive: false });
    return () => board.removeEventListener("wheel", onWheel);
  }, [activeCanvasId]);

  const boardViewportSize = useMemo(() => {
    const pad = 160;
    const boardEl = boardRef.current;
    let width = boardEl?.clientWidth ?? 960;
    let height = boardEl?.clientHeight ?? 640;
    for (const { pos, node } of placedNodeList) {
      const box = getBoardNodeBoxDimensions(nodeSize, node.kind);
      width = Math.max(width, pos.x + box.width + pad);
      height = Math.max(height, pos.y + box.height + pad);
    }
    return { width, height };
  }, [placedNodeList, nodeSize]);

  function buildCachePayload(): GraphCachePayload {
    return {
      version: 1,
      updatedAt: Date.now(),
      activeCanvasId,
      selectedId,
      canvases,
      assetUseLimits,
    };
  }

  function bumpAssetUseLimit(assetId: string, delta: number) {
    const nodeIdSet = new Set(nodes.map((item) => item.id));
    if (!nodeIdSet.has(assetId)) {
      return;
    }
    const used = countAssetPlacements(canvases, assetId);
    const current = getAssetUseLimit(assetUseLimits, assetId);
    const nextVal = Math.min(
      ASSET_USE_LIMIT_MAX,
      Math.max(ASSET_USE_LIMIT_MIN, Math.max(used, current + delta)),
    );
    setAssetUseLimits((prev) => ({ ...prev, [assetId]: nextVal }));
  }

  async function submitAssetFileRename() {
    if (!assetFileOpDialog || assetFileOpDialog.mode !== "rename" || !designNotesFsApiUrl) {
      return;
    }
    const newBase = sanitizeFilenameSegment(
      assetFileOpDialog.value.replace(/\.(txt|png)$/i, "").trim(),
    );
    if (!newBase) {
      window.alert("请输入有效文件名（可不带 .txt / .png 后缀）。");
      return;
    }
    setAssetFileOpBusy(true);
    try {
      const res = await fetch(`${designNotesFsApiUrl}/rename`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: assetFileOpDialog.id, newBaseName: newBase }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        newId?: string;
        error?: string;
      };
      if (!res.ok) {
        window.alert(data.error ?? `重命名失败（HTTP ${res.status}）`);
        return;
      }
      const newId = data.newId ?? "";
      if (newId) {
        await patchDesignNoteCacheAfterRename(assetFileOpDialog.id, newId);
      }
      setAssetFileOpDialog(null);
      window.location.reload();
    } finally {
      setAssetFileOpBusy(false);
    }
  }

  async function confirmAssetFileDelete() {
    if (!assetFileOpDialog || assetFileOpDialog.mode !== "delete" || !designNotesFsApiUrl) {
      return;
    }
    setAssetFileOpBusy(true);
    try {
      const res = await fetch(`${designNotesFsApiUrl}/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: assetFileOpDialog.id }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok) {
        window.alert(data.error ?? `删除失败（HTTP ${res.status}）`);
        return;
      }
      await patchDesignNoteCacheAfterDelete(assetFileOpDialog.id);
      setAssetFileOpDialog(null);
      window.location.reload();
    } finally {
      setAssetFileOpBusy(false);
    }
  }

  async function saveToProjectFile(options?: { silent?: boolean }) {
    const silent = options?.silent ?? false;
    if (!graphApiUrl) {
      if (!silent) {
        setRemoteSyncStatus("未配置图谱接口地址");
      }
      return;
    }
    try {
      const payload = buildCachePayload();
      const result = await putDocCas("graph", graphApiUrl, payload, (local, remote) => {
        const localCanvases = (local.canvases as CanvasData[] | undefined) ?? [];
        const { dirty, deleted } = dirtyAndDeleted("graph", localCanvases);
        const merged = mergeCanvasPayloads(local, remote, dirty);
        const canvasesMerged = ((merged.canvases as CanvasData[] | undefined) ?? []).filter(
          (canvas) => !deleted.has(canvas.id),
        );
        return { ...merged, canvases: canvasesMerged } as GraphCachePayload;
      });
      const applied = (result.applied.canvases as CanvasData[] | undefined) ?? canvases;
      setListBaseline("graph", applied);
      if (JSON.stringify(applied) !== JSON.stringify(canvases)) {
        skipRemoteSaveRef.current = true;
        setCanvases(applied);
      }
      setRemoteSyncStatus(
        silent
          ? `已自动同步（${new Date().toLocaleTimeString()}）`
          : `已保存到项目文件（${new Date().toLocaleTimeString()}）`,
      );
    } catch (error) {
      if (!silent) {
        setRemoteSyncStatus(`保存失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  async function loadFromProjectFile(options?: { silent?: boolean }) {
    const silent = options?.silent ?? false;
    if (!graphApiUrl) {
      if (!silent) {
        setRemoteSyncStatus("未配置图谱接口地址");
      }
      return;
    }
    try {
      const res = await fetch(graphApiUrl);
      const text = await res.text();
      if (!res.ok) {
        throw new Error(text || `HTTP ${res.status}`);
      }
      const payload = JSON.parse(text) as GraphCachePayload & { rev?: number };
      rememberDocRev("graph", payload.rev);
      const nodeIdSet = new Set(nodes.map((item) => item.id));
      setAssetUseLimits(sanitizeAssetUseLimits(payload.assetUseLimits, nodeIdSet));
      const safeCanvases = normalizeLoadedCanvases(payload.canvases ?? [], nodeIdSet);
      if (!safeCanvases.length) {
        if (!silent) {
          setRemoteSyncStatus("项目文件为空，未导入内容");
        }
        return;
      }
      skipRemoteSaveRef.current = true;
      setCanvases(safeCanvases);
      setActiveCanvasId(
        safeCanvases.some((item) => item.id === payload.activeCanvasId)
          ? payload.activeCanvasId
          : safeCanvases[0].id,
      );
      setSelectedId(payload.selectedId ?? null);
      setListBaseline("graph", safeCanvases);
      setLastSyncedAt(payload.updatedAt ?? Date.now());
      setRemoteSyncStatus(
        silent
          ? `已自动加载项目文件（${new Date().toLocaleTimeString()}）`
          : `已从项目文件加载（${new Date().toLocaleTimeString()}）`,
      );
    } catch (error) {
      if (!silent) {
        setRemoteSyncStatus(`加载失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function initRemoteCache() {
      if (!graphApiUrl) {
        remoteInitDoneRef.current = true;
        return;
      }
      await loadFromProjectFile({ silent: true });
      if (!cancelled) {
        remoteInitDoneRef.current = true;
      }
    }
    void initRemoteCache();
    return () => {
      cancelled = true;
    };
  }, [graphApiUrl]);

  useEffect(() => {
    if (!graphApiUrl) return;
    return onDocChanged((id) => {
      if (id !== "graph") return;
      void loadFromProjectFile({ silent: true });
    });
  }, [graphApiUrl]);

  useEffect(() => {
    if (!graphApiUrl || !canvases.length || !remoteInitDoneRef.current) {
      return;
    }
    if (skipRemoteSaveRef.current) {
      skipRemoteSaveRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void saveToProjectFile({ silent: true });
    }, AUTO_SYNC_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [canvases, activeCanvasId, selectedId, assetUseLimits, graphApiUrl]);

  function stopF1CaptureStream() {
    const s = f1StreamRef.current;
    if (s) {
      for (const t of s.getTracks()) {
        t.stop();
      }
    }
    f1StreamRef.current = null;
    const v = f1VideoRef.current;
    if (v) {
      v.srcObject = null;
    }
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.code !== "F1" && event.key !== "F1") {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (f1Busy || assetFileOpBusy) {
        return;
      }
      if (f1Step === "crop") {
        return;
      }
      if (f1DialogOpen) {
        return;
      }
      const stamp = new Date();
      const suggest = `截图-${stamp.getMonth() + 1}${String(stamp.getDate()).padStart(2, "0")}-${String(
        stamp.getHours(),
      ).padStart(2, "0")}${String(stamp.getMinutes()).padStart(2, "0")}`;
      setF1ImageName(suggest);
      setF1Caption("");
      setF1NewCanvas(false);
      setF1NewCanvasName(suggest);
      setF1Overwrite(false);
      setF1SubFolder(activeCanvas?.designNoteFolderRel ?? "");
      setF1Step("form");
      setF1DialogOpen(true);
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [f1Busy, assetFileOpBusy, f1Step, f1DialogOpen, activeCanvas?.designNoteFolderRel]);

  useEffect(() => {
    if (f1Step !== "crop" || !f1StreamRef.current) {
      return;
    }
    const v = f1VideoRef.current;
    const stream = f1StreamRef.current;
    if (v && stream) {
      v.srcObject = stream;
      void v.play().catch(() => {});
    }
  }, [f1Step]);

  async function finalizeF1Screenshot(cropped: HTMLCanvasElement) {
    const base = sanitizeFilenameSegment(f1ImageName.replace(/\.png$/i, "").trim());
    if (!base) {
      window.alert("请输入有效的图片名称。");
      return;
    }
    const actionLabel = f1NewCanvas
      ? f1NewCanvasName.trim() || base
      : activeCanvas?.name ?? "";
    setF1Busy(true);
    try {
      if (f1NewCanvas) {
        createNewCanvas(f1NewCanvasName.trim() || base);
      }
      const composite = buildCompositeScreenshotCanvas(cropped, actionLabel, base, f1Caption);
      const blob: Blob | null = await new Promise((resolve) =>
        composite.toBlob((b) => resolve(b), "image/png", 0.92),
      );
      if (!blob) {
        window.alert("生成图片失败。");
        return;
      }
      const b64 = await blobToBase64Raw(blob);
      if (designNotesFsApiUrl) {
        let res = await fetch(`${designNotesFsApiUrl}/save-png`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            baseName: base,
            pngBase64: b64,
            overwrite: f1Overwrite,
            subDir: f1SubFolder.trim() || undefined,
          }),
        });
        let data = (await res.json().catch(() => ({}))) as { error?: string; exists?: boolean };
        if (res.status === 409 && data.exists && !f1Overwrite) {
          const ok = window.confirm(`文件「${base}.png」已存在，是否覆盖？`);
          if (!ok) {
            return;
          }
          res = await fetch(`${designNotesFsApiUrl}/save-png`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              baseName: base,
              pngBase64: b64,
              overwrite: true,
              subDir: f1SubFolder.trim() || undefined,
            }),
          });
          data = (await res.json().catch(() => ({}))) as { error?: string };
        }
        if (!res.ok) {
          window.alert(data.error ?? `保存失败（HTTP ${res.status}）`);
          return;
        }
        setF1DialogOpen(false);
        window.location.reload();
        return;
      }
      const api = getElectronApi();
      if (isElectron() && api?.writeBinaryFile) {
        const picked = await api.saveFile({
          title: "保存截图到设计笔记",
          defaultFilename: `${base}.png`,
          filters: [{ name: "PNG 图片", extensions: ["png"] }],
        });
        if (!picked) {
          return;
        }
        await api.writeBinaryFile(picked, b64);
        window.alert(`已保存：\n${picked}`);
        setF1DialogOpen(false);
        window.location.reload();
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${base}.png`;
      a.click();
      URL.revokeObjectURL(url);
      window.alert(
        "当前未连接本地代理，已触发浏览器下载。请将文件放入项目的「相关文档/设计笔记」文件夹后刷新页面。",
      );
      setF1DialogOpen(false);
    } finally {
      setF1Busy(false);
    }
  }

  finalizeF1Ref.current = finalizeF1Screenshot;

  useEffect(() => {
    if (f1Step !== "crop") {
      return;
    }
    function onMove(event: PointerEvent) {
      const d = f1DragRef.current;
      if (!d?.active) {
        return;
      }
      setF1CropBox({ x0: d.x0, y0: d.y0, x1: event.clientX, y1: event.clientY });
    }
    function onUp(event: PointerEvent) {
      const d = f1DragRef.current;
      if (!d?.active) {
        return;
      }
      f1DragRef.current = null;
      const video = f1VideoRef.current;
      const x1 = event.clientX;
      const y1 = event.clientY;
      const box = { x0: d.x0, y0: d.y0, x1, y1 };
      setF1CropBox(box);
      if (!video) {
        stopF1CaptureStream();
        setF1Step("form");
        return;
      }
      const w = Math.abs(box.x1 - box.x0);
      const h = Math.abs(box.y1 - box.y0);
      if (w < 6 || h < 6) {
        window.alert("框选区域过小，请重试。");
        stopF1CaptureStream();
        setF1Step("form");
        setF1CropBox(null);
        return;
      }
      const cropped = cropVideoFrameFromClientRect(video, box.x0, box.y0, box.x1, box.y1);
      stopF1CaptureStream();
      setF1Step("form");
      setF1CropBox(null);
      if (!cropped) {
        window.alert("无法截取画面，请重试。");
        return;
      }
      void finalizeF1Ref.current(cropped);
    }
    function onEsc(event: KeyboardEvent) {
      if (event.key === "Escape") {
        stopF1CaptureStream();
        setF1Step("form");
        setF1CropBox(null);
        f1DragRef.current = null;
      }
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onEsc);
    };
  }, [f1Step]);

  async function startF1ScreenCrop() {
    const base = sanitizeFilenameSegment(f1ImageName.replace(/\.png$/i, "").trim());
    if (!base) {
      window.alert("请先填写图片名称。");
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      window.alert("当前环境不支持屏幕截取（需要 HTTPS 或 localhost，且浏览器允许屏幕共享）。");
      return;
    }
    setF1Busy(true);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      f1StreamRef.current = stream;
      const vt = stream.getVideoTracks()[0];
      if (vt) {
        vt.addEventListener("ended", () => {
          stopF1CaptureStream();
          setF1Step("form");
          setF1CropBox(null);
          f1DragRef.current = null;
        });
      }
      setF1CropBox(null);
      setF1Step("crop");
    } catch {
      window.alert("已取消或未授权屏幕共享。");
    } finally {
      setF1Busy(false);
    }
  }

  function closeF1Dialog() {
    if (f1Busy) {
      return;
    }
    stopF1CaptureStream();
    setF1Step("form");
    setF1CropBox(null);
    f1DragRef.current = null;
    setF1DialogOpen(false);
  }

  if (!activeCanvas) {
    return null;
  }

  return (
    <div className="graph-page-root">
      <div className="graph-shell graph-shell--manual">
      <section className="graph-side-panel">
        <h3>素材列表（按子文件夹分组）</h3>
        {designNotesFsApiUrl ? (
          <p className="toolbar-muted graph-note-fs-hint">
            选中素材后可「重命名本地文件」或「删除本地文件」（同步改磁盘与图谱缓存，完成后会自动刷新页面）。
          </p>
        ) : (
          <p className="toolbar-muted graph-note-fs-hint">
            配置 VITE_GRAPH_API_URL 或 VITE_CHAT_API_URL 并启动本地代理后，可重命名 / 删除「相关文档/设计笔记」下的素材文件。
          </p>
        )}
        <div className="graph-note-assets-scroll">
          {assetsByFolder.map(({ folder, items }) => (
            <div key={folder} className="graph-note-folder-block">
              <div className="graph-note-folder-label">{folder}</div>
              <ul className="graph-note-list">
                {items.map((item) => (
            (() => {
              const placedCount = countAssetPlacements(canvases, item.id);
              const limit = getAssetUseLimit(assetUseLimits, item.id);
              const usedByCurrentCanvas = Boolean(placedNodes[item.id]);
              const usedByOtherCanvas = placedCount > 0 && !usedByCurrentCanvas;
              const quotaFull = placedCount >= limit;
              const canDragFromList = !usedByCurrentCanvas && !quotaFull;
              const isSelected = item.id === selectedId;
              return (
            <li
              key={item.id}
              ref={(el) => {
                noteItemRefs.current[item.id] = el;
              }}
              className={
                quotaFull
                  ? isSelected
                    ? "active graph-note-item--used"
                    : "graph-note-item--used"
                  : isSelected
                    ? "active"
                    : ""
              }
              onClick={() => setSelectedId(item.id)}
              draggable={canDragFromList}
              onDragStart={(event) => {
                if (!canDragFromList) {
                  event.preventDefault();
                  return;
                }
                onDragStart(item.id, event);
              }}
              aria-disabled={!canDragFromList}
            >
              <div className="graph-note-title-row">
                <div className="graph-note-title">
                  [{item.kind.toUpperCase()}] {item.title}
                </div>
                <div
                  className="graph-note-limit-controls"
                  onClick={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                  role="group"
                  aria-label="素材使用次数限额"
                >
                  <span className="toolbar-muted graph-note-limit-label">限额</span>
                  <button
                    type="button"
                    className="graph-note-limit-btn"
                    onClick={() => bumpAssetUseLimit(item.id, -1)}
                    disabled={limit <= Math.max(ASSET_USE_LIMIT_MIN, placedCount)}
                    aria-label="减少可用次数"
                  >
                    −
                  </button>
                  <span className="graph-note-limit-value" title="已用动作数 / 可用总次数">
                    {placedCount}/{limit}
                  </span>
                  <button
                    type="button"
                    className="graph-note-limit-btn"
                    onClick={() => bumpAssetUseLimit(item.id, 1)}
                    disabled={limit >= ASSET_USE_LIMIT_MAX}
                    aria-label="增加可用次数"
                  >
                    +
                  </button>
                </div>
              </div>
              {usedByCurrentCanvas ? <div className="toolbar-muted">已在当前动作使用</div> : null}
              {usedByOtherCanvas ? (
                <div className="toolbar-muted">已在其他动作使用（仍可拖到未使用的动作）</div>
              ) : null}
              {isSelected ? (
                <div className="graph-note-inline-detail">
                  <h4>{item.title}</h4>
                  <div className="toolbar-muted">类型：{item.kind.toUpperCase()}</div>
                  {designNotesFsApiUrl ? (
                    <div className="graph-note-fs-actions">
                      <button
                        type="button"
                        disabled={assetFileOpBusy}
                        onClick={(e) => {
                          e.stopPropagation();
                          setAssetFileOpDialog({ mode: "rename", id: item.id, value: item.title });
                        }}
                      >
                        重命名本地文件
                      </button>
                      <button
                        type="button"
                        disabled={assetFileOpBusy}
                        onClick={(e) => {
                          e.stopPropagation();
                          setAssetFileOpDialog({ mode: "delete", id: item.id });
                        }}
                      >
                        删除本地文件
                      </button>
                    </div>
                  ) : null}
                  {item.kind === "txt" ? (
                    <p>{item.content || "该文本为空。"}</p>
                  ) : item.url ? (
                    <div className="graph-note-png-preview">
                      <p className="toolbar-muted">图片素材：默认仅显示文字，点击下方可预览。</p>
                      <button
                        type="button"
                        className="graph-note-preview-image-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPreviewImage({ url: item.url!, title: item.title });
                        }}
                      >
                        查看图片
                      </button>
                    </div>
                  ) : (
                    <p>图片地址读取失败。</p>
                  )}
                </div>
              ) : null}
            </li>
              );
            })()
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="graph-subchart-block">
          <h4 className="graph-subchart-heading">子图表</h4>
          <p className="toolbar-muted graph-note-fs-hint graph-subchart-hint">
            将其它动作拖到画布显示为菱形节点；浏览模式下点击节点进入该图表，工具栏「返回上一级」可回到来源图表。
          </p>
          <ul className="graph-note-list graph-note-subchart-list">
            {canvases.filter((c) => c.id !== activeCanvasId).length === 0 ? (
              <li className="toolbar-muted graph-subchart-empty">暂无其它动作（请先新建动作）</li>
            ) : (
              canvases
                .filter((c) => c.id !== activeCanvasId)
                .map((c) => (
                  <li
                    key={c.id}
                    className="graph-subchart-item"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", `canvas-ref:${c.id}`);
                    }}
                  >
                    <span className="graph-subchart-icon" aria-hidden>
                      ◇
                    </span>
                    {c.name}
                  </li>
                ))
            )}
          </ul>
        </div>
      </section>

      <section className="graph-canvas-panel">
        <div className="graph-panel-title">
          图表动作（拖入素材生成节点）
          <span className="toolbar-muted">
            动作：{activeCanvas.name}，已放置 {placedNodeList.length} 个节点 / 关系 {manualEdges.length} 条（自动保存）
          </span>
          <span className="toolbar-muted">
            {persistMediumShortLabel()}：
            {lastSyncedAt ? new Date(lastSyncedAt).toLocaleString() : "未同步"}
          </span>
        </div>
        <div className="graph-board-toolbar">
          <select
            value={activeCanvas.id}
            onChange={(e) => {
              setActiveCanvasId(e.target.value);
              setCanvasNavStack([]);
              setPendingSourceId(null);
              setBoardTool("none");
            }}
          >
            {canvases.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={popCanvasNav}
            disabled={!canvasNavStack.length}
            title={
              canvasNavStack.length
                ? "返回到进入当前图表前的上一个动作"
                : "请先从画布上的子图表节点进入其它动作"
            }
          >
            ← 返回上一级
          </button>
          <button type="button" onClick={openCreateCanvasDialog}>
            新建动作
          </button>
          <button type="button" onClick={openRenameCanvasDialog}>
            重命名
          </button>
          <button type="button" onClick={deleteActiveCanvas}>
            删除动作
          </button>
          <button type="button" onClick={clearBoard}>
            清空图表
          </button>
          <select value={nodeSize} onChange={(e) => setNodeSize(e.target.value as NodeSize)}>
            <option value="small">点小</option>
            <option value="medium">点中</option>
            <option value="large">点大</option>
          </select>
          <div className="graph-board-zoom-controls" role="group" aria-label="画布缩放">
            <button
              type="button"
              className="graph-board-zoom-btn"
              aria-label="缩小"
              onClick={() => {
                const board = boardRef.current;
                if (!board) {
                  return;
                }
                const rect = board.getBoundingClientRect();
                applyBoardZoomAtClient(
                  rect.left + rect.width / 2,
                  rect.top + rect.height / 2,
                  boardViewRef.current.zoom / 1.15,
                );
              }}
            >
              −
            </button>
            <span className="graph-board-zoom-label">{Math.round(boardZoom * 100)}%</span>
            <button
              type="button"
              className="graph-board-zoom-btn"
              aria-label="放大"
              onClick={() => {
                const board = boardRef.current;
                if (!board) {
                  return;
                }
                const rect = board.getBoundingClientRect();
                applyBoardZoomAtClient(
                  rect.left + rect.width / 2,
                  rect.top + rect.height / 2,
                  boardViewRef.current.zoom * 1.15,
                );
              }}
            >
              +
            </button>
            <button type="button" className="graph-board-zoom-reset" onClick={resetBoardView}>
              重置视图
            </button>
          </div>
          <button
            type="button"
            className={boardTool === "link" ? "graph-toolbar-tool graph-toolbar-tool--active" : "graph-toolbar-tool"}
            aria-pressed={boardTool === "link"}
            onClick={() => setBoardTool((prev) => (prev === "link" ? "none" : "link"))}
          >
            连线
          </button>
          <button
            type="button"
            className={boardTool === "delete" ? "graph-toolbar-tool graph-toolbar-tool--active" : "graph-toolbar-tool"}
            aria-pressed={boardTool === "delete"}
            onClick={() => setBoardTool((prev) => (prev === "delete" ? "none" : "delete"))}
          >
            删除
          </button>
          <span className="toolbar-muted">
            {boardTool === "delete"
              ? "删除模式：点击节点或连线上的 × 可移除"
              : boardTool === "link"
                ? pendingSourceId
                  ? "连线模式：已选起点，点击另一个点完成连线（再点同一点取消起点）"
                  : "连线模式：点击第一个点再点击第二个点建立连线"
                : "滚轮缩放；拖动画布空白处平移；拖动节点改位置；左侧素材或「子图表」拖到画布"}
          </span>
          <select
            value={selectedGroupKey}
            onChange={(e) => setSelectedGroupKey(e.target.value)}
            disabled={!groups.length}
          >
            {groups.length ? (
              groups.map((group) => (
                <option key={group.key} value={group.key}>
                  {group.name}（{group.nodeIds.length}）
                </option>
              ))
            ) : (
              <option value="">暂无连线分组</option>
            )}
          </select>
          <button type="button" onClick={renameSelectedGroup} disabled={!groups.length || !selectedGroupKey}>
            重命名分组
          </button>
          <button
            type="button"
            onClick={() => void exportSelectedGroupImagesPdf()}
            disabled={!groups.length || !selectedGroupKey || exportingGroupPdf}
          >
            {exportingGroupPdf ? "导出 PDF…" : "组内图片导出 PDF"}
          </button>
          <span className="toolbar-muted">{remoteSyncStatus}</span>
          <span className="toolbar-muted" title="在设计知识图谱页按 F1，截图并保存到「相关文档/设计笔记」">
            F1：截图到设计笔记
          </span>
        </div>
        <div
          ref={boardRef}
          className={`graph-board${panningBoard ? " graph-board--panning" : ""}`}
          onDragOver={(event) => event.preventDefault()}
          onDrop={onDropToBoard}
          onPointerDown={onBoardPointerDown}
          role="region"
          aria-label="知识图谱动作区域"
        >
          <div
            className="graph-board-viewport"
            style={{
              width: boardViewportSize.width,
              height: boardViewportSize.height,
              transform: `translate(${boardPan.x}px, ${boardPan.y}px) scale(${boardZoom})`,
            }}
          >
          <svg
            className="graph-board-lines"
            width={boardViewportSize.width}
            height={boardViewportSize.height}
          >
            {manualEdges.map((edge) => {
              const source = boardPosForNode(edge.source);
              const target = boardPosForNode(edge.target);
              if (!source || !target) {
                return null;
              }
              const sourceNode = placedNodeList.find((item) => item.node.id === edge.source)?.node;
              const targetNode = placedNodeList.find((item) => item.node.id === edge.target)?.node;
              const srcBox = getBoardNodeBoxDimensions(nodeSize, sourceNode?.kind ?? "txt");
              const tgtBox = getBoardNodeBoxDimensions(nodeSize, targetNode?.kind ?? "txt");
              const x1 = source.x + srcBox.width / 2;
              const y1 = source.y + srcBox.height / 2;
              const x2 = target.x + tgtBox.width / 2;
              const y2 = target.y + tgtBox.height / 2;
              return (
                <g key={edge.id}>
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    className="graph-line graph-line--board"
                  />
                </g>
              );
            })}
          </svg>
          {boardTool === "delete"
            ? manualEdges.map((edge) => {
                const source = boardPosForNode(edge.source);
                const target = boardPosForNode(edge.target);
                if (!source || !target) {
                  return null;
                }
                const sourceNode = placedNodeList.find((item) => item.node.id === edge.source)?.node;
                const targetNode = placedNodeList.find((item) => item.node.id === edge.target)?.node;
                const srcBox = getBoardNodeBoxDimensions(nodeSize, sourceNode?.kind ?? "txt");
                const tgtBox = getBoardNodeBoxDimensions(nodeSize, targetNode?.kind ?? "txt");
                const x1 = source.x + srcBox.width / 2;
                const y1 = source.y + srcBox.height / 2;
                const x2 = target.x + tgtBox.width / 2;
                const y2 = target.y + tgtBox.height / 2;
                return (
                  <button
                    key={`remove-${edge.id}`}
                    type="button"
                    className="graph-edge-remove"
                    style={{ left: `${(x1 + x2) / 2 - 9}px`, top: `${(y1 + y2) / 2 - 9}px` }}
                    onClick={() => removeEdge(edge.id)}
                    aria-label="删除连线"
                  >
                    ×
                  </button>
                );
              })
            : null}
          {placedNodeList.map(({ node, pos }) => {
            const { width: boxW, height: boxH } = getBoardNodeBoxDimensions(nodeSize, node.kind);
            const dotPx = getBoardDotDiameterPx(nodeSize);
            const activeNode = node.id === selectedId;
            const pendingNode = boardTool === "link" && pendingSourceId === node.id;
            let nodeClass = `graph-board-node graph-board-node--${nodeSize}`;
            if (node.kind === "canvas") {
              nodeClass += " graph-board-node--chart-link";
            }
            if (node.kind === "png") {
              nodeClass += " graph-board-node--png";
            }
            if (pendingNode) {
              nodeClass += " graph-board-node--pending";
            } else if (activeNode) {
              nodeClass += " graph-board-node--active";
            }
            return (
              <div
                key={node.id}
                className={nodeClass}
                style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
                onClick={() => onBoardNodeActivate(node.id)}
                onPointerDown={(event) => onNodePointerDown(node.id, event)}
                role="button"
                tabIndex={0}
                title={
                  node.kind === "canvas"
                    ? `${node.title}（点击进入该图表）`
                    : node.title
                }
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onBoardNodeActivate(node.id);
                  }
                }}
              >
                <div className="graph-board-node-anchor" style={{ width: `${boxW}px`, height: `${boxH}px` }}>
                  {node.kind === "png" && node.url ? (
                    <img
                      className="graph-board-node-thumb"
                      src={node.url}
                      alt=""
                      draggable={false}
                      loading="lazy"
                    />
                  ) : (
                    <span className="graph-board-dot-wrap" aria-hidden>
                      <span
                        className={
                          node.kind === "canvas"
                            ? "graph-board-dot graph-board-dot--diamond"
                            : "graph-board-dot"
                        }
                        style={{ width: dotPx, height: dotPx }}
                      />
                    </span>
                  )}
                </div>
                <span className="graph-board-node-title">{node.title}</span>
                {nodeGroupMap.get(node.id) ? (
                  <span className="graph-board-node-group">{nodeGroupMap.get(node.id)!.name}</span>
                ) : null}
              </div>
            );
          })}
          {placedNodeList.length === 0 ? (
            <div className="graph-board-empty">把左侧素材拖到这里，开始创建图表节点</div>
          ) : null}
          </div>
        </div>
      </section>
      {previewImage ? (
        <div className="graph-image-modal" onClick={() => setPreviewImage(null)} role="dialog" aria-modal="true">
          <div className="graph-image-modal-inner" onClick={(event) => event.stopPropagation()}>
            <button type="button" className="graph-image-close" onClick={() => setPreviewImage(null)}>
              关闭
            </button>
            <img src={previewImage.url} alt={previewImage.title} />
            <div className="toolbar-muted">{previewImage.title}</div>
          </div>
        </div>
      ) : null}
      {canvasDialog ? (
        <div className="graph-image-modal" onClick={() => setCanvasDialog(null)} role="dialog" aria-modal="true">
          <div className="graph-dialog-panel" onClick={(event) => event.stopPropagation()}>
            <h4>{canvasDialog.mode === "create" ? "新建动作" : "重命名动作"}</h4>
            {canvasDialog.mode === "create" && designNotesFsApiUrl ? (
              <p className="toolbar-muted graph-canvas-dialog-hint">
                将同时在「设计笔记」下创建与名称对应的子文件夹（非法字符会替换为下划线）。
              </p>
            ) : null}
            <input
              type="text"
              value={canvasDialog.value}
              onChange={(event) =>
                setCanvasDialog((prev) => (prev ? { ...prev, value: event.target.value } : prev))
              }
              placeholder={canvasDialog.mode === "create" ? "请输入动作名称" : "请输入新的动作名称"}
              autoFocus
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  submitCanvasDialog();
                }
              }}
            />
            <div className="graph-dialog-actions">
              <button type="button" onClick={() => setCanvasDialog(null)}>
                取消
              </button>
              <button type="button" onClick={submitCanvasDialog}>
                确定
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {assetFileOpDialog?.mode === "rename" ? (
        <div
          className="graph-image-modal"
          onClick={() => !assetFileOpBusy && setAssetFileOpDialog(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="graph-dialog-panel" onClick={(event) => event.stopPropagation()}>
            <h4>重命名本地素材文件</h4>
            <p className="toolbar-muted">
              新文件名（无需写扩展名；将保留原{" "}
              {nodes.find((n) => n.id === assetFileOpDialog.id)?.kind === "png" ? ".png" : ".txt"}）
            </p>
            <input
              type="text"
              value={assetFileOpDialog.value}
              onChange={(event) =>
                setAssetFileOpDialog((prev) =>
                  prev && prev.mode === "rename" ? { ...prev, value: event.target.value } : prev,
                )
              }
              placeholder="新的文件主名"
              autoFocus
              disabled={assetFileOpBusy}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void submitAssetFileRename();
                }
              }}
            />
            <div className="graph-dialog-actions">
              <button type="button" disabled={assetFileOpBusy} onClick={() => setAssetFileOpDialog(null)}>
                取消
              </button>
              <button type="button" disabled={assetFileOpBusy} onClick={() => void submitAssetFileRename()}>
                {assetFileOpBusy ? "处理中…" : "确定"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {assetFileOpDialog?.mode === "delete" ? (
        <div
          className="graph-image-modal"
          onClick={() => !assetFileOpBusy && setAssetFileOpDialog(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="graph-dialog-panel" onClick={(event) => event.stopPropagation()}>
            <h4>删除本地素材文件</h4>
            <p>
              将永久删除磁盘上的该文件，并从所有动作移除对应节点与连线。此操作不可撤销。
            </p>
            <div className="graph-dialog-actions">
              <button type="button" disabled={assetFileOpBusy} onClick={() => setAssetFileOpDialog(null)}>
                取消
              </button>
              <button type="button" disabled={assetFileOpBusy} onClick={() => void confirmAssetFileDelete()}>
                {assetFileOpBusy ? "处理中…" : "确定删除"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {f1DialogOpen && f1Step === "form" ? (
        <div
          className="graph-image-modal"
          onClick={() => !f1Busy && closeF1Dialog()}
          role="dialog"
          aria-modal="true"
        >
          <div className="graph-dialog-panel graph-f1-dialog" onClick={(event) => event.stopPropagation()}>
            <h4>截图到设计笔记（F1）</h4>
            <p className="toolbar-muted">
              先填写图片主文件名，点击「选取屏幕区域」共享屏幕后在画面上拖拽框选。合成图含当前动作名、图片名与说明文字。保存至「相关文档/设计笔记」需已配置并启动本地代理（或桌面版另存为）。
            </p>
            <label className="graph-f1-label">图片名称（不含 .png）</label>
            <input
              type="text"
              value={f1ImageName}
              onChange={(event) => setF1ImageName(event.target.value)}
              disabled={f1Busy}
              placeholder="例如：孔位避让示意"
            />
            <label className="graph-f1-label">说明文字（可选）</label>
            <textarea
              className="graph-f1-textarea"
              value={f1Caption}
              onChange={(event) => setF1Caption(event.target.value)}
              disabled={f1Busy}
              rows={3}
              placeholder="显示在截图上方的补充说明"
            />
            <label className="graph-f1-check">
              <input
                type="checkbox"
                checked={f1NewCanvas}
                onChange={(event) => setF1NewCanvas(event.target.checked)}
                disabled={f1Busy}
              />
              保存前新建动作画布（截图标题栏使用下方名称）
            </label>
            {f1NewCanvas ? (
              <>
                <label className="graph-f1-label">新动作名称</label>
                <input
                  type="text"
                  value={f1NewCanvasName}
                  onChange={(event) => setF1NewCanvasName(event.target.value)}
                  disabled={f1Busy}
                  placeholder="与图表动作下拉中的名称一致便于辨认"
                />
              </>
            ) : null}
            {designNotesFsApiUrl ? (
              <>
                <label className="graph-f1-label">子文件夹（可选）</label>
                <input
                  type="text"
                  value={f1SubFolder}
                  onChange={(event) => setF1SubFolder(event.target.value)}
                  disabled={f1Busy}
                  placeholder="例：检查钣金 或 子项目A/版本2"
                />
                <p className="toolbar-muted graph-f1-subdir-hint">
                  相对「设计笔记」的路径，保存时自动创建；用于把新截图归类到独立文件夹，与左侧分组一致。
                </p>
              </>
            ) : null}
            <label className="graph-f1-check">
              <input
                type="checkbox"
                checked={f1Overwrite}
                onChange={(event) => setF1Overwrite(event.target.checked)}
                disabled={f1Busy}
              />
              允许直接覆盖同名 png（未勾选时冲突会再询问）
            </label>
            <div className="graph-dialog-actions">
              <button type="button" disabled={f1Busy} onClick={closeF1Dialog}>
                取消
              </button>
              <button type="button" disabled={f1Busy} onClick={() => void startF1ScreenCrop()}>
                {f1Busy ? "请稍候…" : "选取屏幕区域"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {f1DialogOpen && f1Step === "crop" ? (
        <div className="graph-screenshot-crop-root" role="presentation">
          <video
            ref={f1VideoRef}
            className="graph-screenshot-crop-video"
            autoPlay
            playsInline
            muted
            onPointerDown={(event) => {
              event.preventDefault();
              try {
                (event.currentTarget as HTMLVideoElement).setPointerCapture(event.pointerId);
              } catch {
                // ignore
              }
              f1DragRef.current = { active: true, x0: event.clientX, y0: event.clientY };
              setF1CropBox({
                x0: event.clientX,
                y0: event.clientY,
                x1: event.clientX,
                y1: event.clientY,
              });
            }}
          />
          {f1CropBox ? (
            <div
              className="graph-screenshot-crop-rect"
              style={{
                left: Math.min(f1CropBox.x0, f1CropBox.x1),
                top: Math.min(f1CropBox.y0, f1CropBox.y1),
                width: Math.abs(f1CropBox.x1 - f1CropBox.x0),
                height: Math.abs(f1CropBox.y1 - f1CropBox.y0),
              }}
            />
          ) : null}
          <div className="graph-screenshot-crop-hint">拖拽框选区域，松开完成截图；Esc 取消</div>
        </div>
      ) : null}
    </div>
    </div>
  );
}
