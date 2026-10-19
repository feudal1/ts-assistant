import { getChatProxyDefaultOrigin } from "./chatProxyUrl";

/** Harness 经 /api/feudal3d-reference 推来的临摹图。页面只显示，不负责找图。 */
export const FEUDAL3D_REFERENCE_EVENT = "feudal3d-reference";
export const FEUDAL3D_REFERENCE_MODEL_EVENT = "feudal3d-reference-model";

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

export async function pullFeudal3dReferenceModel(): Promise<void> {
  const origin = getChatProxyDefaultOrigin();
  const res = await fetch(`${origin}/api/feudal3d-reference/model`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`参考模型接口 HTTP ${res.status}`);
  const data = (await res.json()) as { empty?: boolean; name?: string; url?: string };
  if (data.empty || !data.name || !data.url) return;
  const url = data.url.startsWith("http") ? data.url : `${origin}${data.url}`;
  window.dispatchEvent(new CustomEvent(FEUDAL3D_REFERENCE_MODEL_EVENT, { detail: { name: data.name, url } }));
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
