import { getChatProxyDefaultOrigin } from "./chatProxyUrl";
import type { SheetFlangeSpec } from "./feudal3dSheet";
import type { SheetHistoryFeature } from './feudal3dSheetFeatures';

/** 上次打开的 Feudal3D 模型（钣金轮廓 + 法兰树），落盘 C:\my_data\feudal3d_last.json */
export type Feudal3dDocument = {
  v: 1;
  savedAt: number;
  workspace: "solid" | "sheet";
  /** 当前零件名（装配页反向建模带过来，供「复制零件名」用，可缺省） */
  partName?: string;
  thickness: number;
  kFactor: number;
  bendAngle: number;
  flangeLength: number;
  innerRadius: number;
  sheetFlat: boolean;
  dir: 1 | -1;
  sheet: null | {
    history?: SheetHistoryFeature[];
    holes?: number[][][];
    contour: number[][];
    plane: { origin: number[]; x: number[]; y: number[]; n: number[] };
    dir: 1 | -1;
    thickness: number;
    kFactor: number;
    flanges: SheetFlangeSpec[];
  };
};

export const FEUDAL3D_LAST_LS_KEY = "feudal3d-last-document";

export const FEUDAL3D_DEMO_DOCUMENT: Feudal3dDocument = {
  v: 1,
  savedAt: 0,
  workspace: "sheet",
  thickness: 2,
  kFactor: 0.5,
  bendAngle: 90,
  flangeLength: 30,
  innerRadius: 2,
  sheetFlat: false,
  dir: 1,
  sheet: {
    contour: [
      [-40, -25],
      [40, -25],
      [40, 25],
      [-40, 25],
    ],
    plane: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 0, -1], n: [0, 1, 0] },
    dir: 1,
    thickness: 2,
    kFactor: 0.5,
    flanges: [
      { id: 2, name: "边线法兰1", parentId: 0, edgeIndex: 1, length: 30, angleDeg: 90, radius: 2 },
    ],
  },
};

export function isFeudal3dDocument(raw: unknown): raw is Feudal3dDocument {
  if (!raw || typeof raw !== "object") return false;
  const d = raw as Feudal3dDocument;
  return d.v === 1 && (d.workspace === "sheet" || d.workspace === "solid");
}

function documentApiUrl(): string {
  return `${getChatProxyDefaultOrigin()}/api/feudal3d-document`;
}

/** ZCode 等外部工具「打开装配项目」接口：POST 快照进来，GET 由 Feudal3D 页轮询弹出 */
export function feudal3dAssemblyOpenApiUrl(): string {
  return `${getChatProxyDefaultOrigin()}/api/feudal3d-assembly-open`;
}

export async function loadLastFeudal3dDocument(): Promise<{ doc: Feudal3dDocument; fromServer: boolean } | null> {
  try {
    const res = await fetch(documentApiUrl());
    const data = (await res.json()) as { document?: unknown };
    if (isFeudal3dDocument(data.document)) return { doc: data.document, fromServer: true };
  } catch {
    /* 离线时退回 localStorage */
  }
  try {
    const raw = window.localStorage.getItem(FEUDAL3D_LAST_LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    // localStorage 可能是旧快照：只用于显示，调用方不得回存服务器（否则会覆盖服务端新文档）
    return isFeudal3dDocument(parsed) ? { doc: parsed, fromServer: false } : null;
  } catch {
    return null;
  }
}

export async function saveLastFeudal3dDocument(doc: Feudal3dDocument): Promise<void> {
  const payload: Feudal3dDocument = { ...doc, v: 1, savedAt: Date.now() };
  try {
    window.localStorage.setItem(FEUDAL3D_LAST_LS_KEY, JSON.stringify(payload));
  } catch {
    /* quota */
  }
  try {
    await fetch(documentApiUrl(), {
      method: "PUT",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ document: payload }),
    });
  } catch {
    /* 本机文件写失败时仍有 localStorage */
  }
}
