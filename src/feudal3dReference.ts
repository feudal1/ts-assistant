import { getChatProxyDefaultOrigin } from "./chatProxyUrl";
import { readAppCache, removeAppCache, writeAppCache } from "./appLocalCache";

/** Harness 经 /api/feudal3d-reference 推来的临摹图。页面只显示，不负责找图。 */
export const FEUDAL3D_REFERENCE_EVENT = "feudal3d-reference";
export const FEUDAL3D_REFERENCE_MODEL_EVENT = "feudal3d-reference-model";

/** 事件明细：url = 现场下载；bytes = 恢复缓存直接给字节；restore = 启动恢复，别自动弹大窗。 */
export type Feudal3dReferenceModelDetail = {
  name?: string;
  url?: string;
  bytes?: ArrayBuffer;
  restore?: boolean;
};

const MODEL_CACHE_KEY = "feudal3d-reference-model-cache-v1";
const MEASURES_CACHE_KEY = "feudal3d-reference-measures-cache-v1";

/** 参考模型上保存的测量（可序列化形态）。dia 用 meshIndex+faceId 记面，pair 另存两端的面引用（引线吸附用）。 */
export type StoredReferenceMeasure =
  | { kind: "dia"; meshIndex: number; faceId: number; text: string; anchor: number[] }
  | {
      kind: "pair";
      text: string;
      anchor: number[];
      line: [number[], number[]] | null;
      faceRefs?: { meshIndex: number; faceId: number }[];
    };

/** 测量值存档：跟参考模型一样先推服务端（随模型存档，导入新模型自动作废），不行再退本地。 */
export async function saveReferenceModelMeasures(modelName: string, measures: StoredReferenceMeasure[]): Promise<void> {
  try {
    const origin = getChatProxyDefaultOrigin();
    const res = await fetch(`${origin}/api/feudal3d-reference/model/measures`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ measures }),
    });
    if (res.ok) {
      await removeAppCache(MEASURES_CACHE_KEY).catch(() => undefined);
      return;
    }
  } catch {
    /* 没有服务端时走本地 */
  }
  try {
    await writeAppCache(MEASURES_CACHE_KEY, JSON.stringify({ modelName, measures, updatedAt: Date.now() }));
  } catch {
    /* 本地配额不够就只能靠内存 */
  }
}

/** 恢复测量值：服务端有就拉（服务端只存当前模型的一份），没有再按模型名对本地缓存。 */
export async function loadReferenceModelMeasures(modelName: string): Promise<StoredReferenceMeasure[] | null> {
  try {
    const origin = getChatProxyDefaultOrigin();
    const res = await fetch(`${origin}/api/feudal3d-reference/model/measures`, { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const data = (await res.json()) as { empty?: boolean; measures?: StoredReferenceMeasure[] };
      if (Array.isArray(data.measures)) return data.measures;
    }
  } catch {
    /* 服务端不可用时看本地 */
  }
  try {
    const raw = await readAppCache(MEASURES_CACHE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { modelName?: string; measures?: StoredReferenceMeasure[] };
    if (saved?.modelName !== modelName || !Array.isArray(saved.measures)) return null;
    return saved.measures;
  } catch {
    return null;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * 导入的参考模型存档：优先推给 chat-proxy 落盘（/api/feudal3d-reference/model，多端共享），
 * 没有服务端（纯网页预览）时退本地 appCache。两条路都失败就只留在内存。
 */
export async function saveReferenceModelCache(name: string, bytes: ArrayBuffer): Promise<void> {
  try {
    const origin = getChatProxyDefaultOrigin();
    const res = await fetch(`${origin}/api/feudal3d-reference/model?name=${encodeURIComponent(name)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: bytes,
    });
    if (res.ok) {
      await removeAppCache(MODEL_CACHE_KEY).catch(() => undefined);
      return;
    }
  } catch {
    /* 走本地兜底 */
  }
  try {
    await writeAppCache(MODEL_CACHE_KEY, JSON.stringify({
      name,
      data: bytesToBase64(new Uint8Array(bytes)),
      updatedAt: Date.now(),
    }));
  } catch {
    /* 超出本地存储配额就只能靠内存 */
  }
}

export type Feudal3dReference = {
  id: string;
  title: string;
  note: string;
  sourceUrl: string;
  imageUrl: string;
  updatedAt: number;
};

export function publishFeudal3dReference(detail: Feudal3dReference | null): void {
  window.dispatchEvent(new CustomEvent(FEUDAL3D_REFERENCE_EVENT, { detail }));
}

/** 启动恢复：服务端有存档就拉，没有（或连不上）再看本地 appCache；restore 标记避免自动弹大窗。 */
export async function pullFeudal3dReferenceModel(): Promise<void> {
  const origin = getChatProxyDefaultOrigin();
  try {
    const res = await fetch(`${origin}/api/feudal3d-reference/model`, { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const data = (await res.json()) as { empty?: boolean; name?: string; url?: string };
      if (!data.empty && data.name && data.url) {
        const url = data.url.startsWith("http") ? data.url : `${origin}${data.url}`;
        window.dispatchEvent(new CustomEvent(FEUDAL3D_REFERENCE_MODEL_EVENT, {
          detail: { name: data.name, url, restore: true } satisfies Feudal3dReferenceModelDetail,
        }));
        return;
      }
    }
  } catch {
    /* 服务端不可用时看本地缓存 */
  }
  try {
    const raw = await readAppCache(MODEL_CACHE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as { name?: string; data?: string };
    if (!saved?.name || !saved?.data) return;
    const bytes = base64ToBytes(saved.data);
    window.dispatchEvent(new CustomEvent(FEUDAL3D_REFERENCE_MODEL_EVENT, {
      detail: { name: saved.name, bytes: bytes.buffer as ArrayBuffer, restore: true } satisfies Feudal3dReferenceModelDetail,
    }));
  } catch {
    /* 本地缓存损坏就当没有 */
  }
}

export async function pullFeudal3dReference(): Promise<void> {
  const origin = getChatProxyDefaultOrigin();
  const res = await fetch(`${origin}/api/feudal3d-reference`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`参考图接口 HTTP ${res.status}`);
  const data = (await res.json()) as {
    empty?: boolean;
    id?: string;
    title?: string;
    note?: string;
    sourceUrl?: string;
    imageUrl?: string;
    updatedAt?: number;
  };
  if (data.empty || !data.id || !data.imageUrl) {
    publishFeudal3dReference(null);
    return;
  }
  const imageUrl = data.imageUrl.startsWith("http") ? data.imageUrl : `${origin}${data.imageUrl}`;
  publishFeudal3dReference({
    id: data.id,
    title: data.title || "",
    note: data.note || "",
    sourceUrl: data.sourceUrl || "",
    imageUrl,
    updatedAt: data.updatedAt || 0,
  });
}
