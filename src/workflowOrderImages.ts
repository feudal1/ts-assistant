import { getElectronApi, isElectron } from "./electronApi";

/** 附图引用：`data:…` 内联（浏览器或旧数据），或 `disk:woi_<uuid>`（Electron 落盘至 AppData） */
export type WorkflowOrderImageRef = string;

const blobUrlByDiskId = new Map<string, string>();

export function diskIdFromRef(ref: WorkflowOrderImageRef): string | null {
  if (!ref.startsWith("disk:")) return null;
  const id = ref.slice(5).trim();
  return /^woi_[a-f0-9-]+$/i.test(id) ? id : null;
}

export function parseDataUrlParts(dataUrl: string): { mime: string; base64: string } {
  const m = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl.trim());
  if (!m) {
    throw new Error("无效的 data URL");
  }
  return { mime: m[1], base64: m[2] };
}

/** Electron：写入 userData/app-cache/workflow-order-images，返回 disk:woi_…；否则原样返回 data URL */
export async function persistWorkflowOrderImage(
  dataUrl: string,
): Promise<WorkflowOrderImageRef> {
  const api = getElectronApi();
  if (!api?.writeWorkflowOrderImage) {
    return dataUrl;
  }
  try {
    const { mime, base64 } = parseDataUrlParts(dataUrl);
    const id = await api.writeWorkflowOrderImage(base64, mime);
    return `disk:${id}`;
  } catch {
    return dataUrl;
  }
}

export async function persistWorkflowOrderImagesFromFiles(
  files: ReadonlyArray<File>,
): Promise<WorkflowOrderImageRef[]> {
  const { fileToDataUrl } = await import("./clipboardImage");
  const out: WorkflowOrderImageRef[] = [];
  for (const f of files) {
    const dataUrl = await fileToDataUrl(f);
    out.push(await persistWorkflowOrderImage(dataUrl));
  }
  return out;
}

/** 用于 <img src={…}>：磁盘引用解析为 blob URL（带缓存）；内联直接返回 */
export async function resolveWorkflowImageDisplayUrl(
  ref: WorkflowOrderImageRef,
): Promise<string> {
  if (!ref.startsWith("disk:")) {
    return ref;
  }
  const id = diskIdFromRef(ref);
  if (!id) return ref;
  const cached = blobUrlByDiskId.get(id);
  if (cached) return cached;
  const api = getElectronApi();
  if (!api?.readWorkflowOrderImage) {
    return ref;
  }
  const payload = await api.readWorkflowOrderImage(id);
  if (!payload) {
    return ref;
  }
  const bin = Uint8Array.from(atob(payload.base64), (c) => c.charCodeAt(0));
  const blob = new Blob([bin], { type: payload.mime });
  const url = URL.createObjectURL(blob);
  blobUrlByDiskId.set(id, url);
  return url;
}

/** 发给 LLM API 的 data URL（含 disk 引用读回 base64） */
export async function resolveWorkflowImageDataUrl(
  ref: WorkflowOrderImageRef,
): Promise<string> {
  if (ref.startsWith("data:")) return ref;
  const id = diskIdFromRef(ref);
  if (!id) return ref;
  const api = getElectronApi();
  if (!api?.readWorkflowOrderImage) return ref;
  const payload = await api.readWorkflowOrderImage(id);
  if (!payload) return ref;
  return `data:${payload.mime};base64,${payload.base64}`;
}

export function revokeWorkflowImageBlobUrl(ref: WorkflowOrderImageRef): void {
  const id = diskIdFromRef(ref);
  if (!id) return;
  const url = blobUrlByDiskId.get(id);
  if (url) {
    URL.revokeObjectURL(url);
    blobUrlByDiskId.delete(id);
  }
}

export async function deleteWorkflowOrderImageFile(ref: WorkflowOrderImageRef): Promise<void> {
  revokeWorkflowImageBlobUrl(ref);
  const id = diskIdFromRef(ref);
  if (!id) return;
  const api = getElectronApi();
  if (api) await api.deleteWorkflowOrderImage(id);
}

/** 将缓存中的 data URL 批量迁到磁盘（减小 JSON 体积、避免进 git） */
export async function migrateInlineWorkflowImagesToDisk(
  orderImages: WorkflowOrderImageRef[],
): Promise<WorkflowOrderImageRef[]> {
  if (!isElectron() || !getElectronApi()?.writeWorkflowOrderImage) {
    return orderImages;
  }
  const next: WorkflowOrderImageRef[] = [];
  let changed = false;
  for (const ref of orderImages) {
    if (ref.startsWith("data:")) {
      try {
        const persisted = await persistWorkflowOrderImage(ref);
        next.push(persisted);
        if (persisted.startsWith("disk:")) changed = true;
      } catch {
        next.push(ref);
      }
    } else {
      next.push(ref);
    }
  }
  return changed ? next : orderImages;
}

export function openImagePreviewWindow(imageSrc: string): void {
  const w = window.open("", "_blank", "noopener,noreferrer");
  if (!w) return;
  const safeSrc = JSON.stringify(imageSrc);
  w.document.write(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>图片预览</title><style>html,body{margin:0;height:100%;background:#0a0a0a;display:flex;align-items:center;justify-content:center;}img{max-width:100vw;max-height:100vh;object-fit:contain;}</style></head><body><img id="p" alt=""/></body><script>
var s=${safeSrc};
document.getElementById("p").src=s;
document.body.addEventListener("dblclick",function(){try{document.documentElement.requestFullscreen();}catch(e){}});
</script></html>`);
  w.document.close();
}
