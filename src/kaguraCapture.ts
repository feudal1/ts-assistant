/**
 * 抓取神楽大戦内嵌区（跨域 iframe 不可读 DOM/canvas）。
 * 路径：getDisplayMedia（合成器级，含跨域内容）+ CropTarget/矩形裁剪。
 * 需安全上下文（HTTPS / localhost）。组网 HTTP 下由页面 postMessage 给 ifree PWA 外壳代抓。
 */

export const KAGURA_CAPTURE_MSG = "feudal-kagura-capture";

export type KaguraCaptureRequest = {
  source: typeof KAGURA_CAPTURE_MSG;
  type: "request";
  requestId: string;
  /** 游戏 iframe 相对视口的矩形（CSS px），外壳可用来二次裁剪 */
  rect?: { left: number; top: number; width: number; height: number };
};

export type KaguraCaptureResult = {
  source: typeof KAGURA_CAPTURE_MSG;
  type: "result";
  requestId: string;
  ok: boolean;
  dataUrl?: string;
  error?: string;
};

type DisplayMediaOptions = DisplayMediaStreamOptions & {
  preferCurrentTab?: boolean;
  selfBrowserSurface?: "include" | "exclude";
  surfaceSwitching?: "include" | "exclude";
  systemAudio?: "include" | "exclude";
};

type CropTargetCtor = { fromElement(el: Element): Promise<unknown> };

function cropTargetApi(): CropTargetCtor | undefined {
  return (globalThis as { CropTarget?: CropTargetCtor }).CropTarget;
}

async function waitVideoFrame(video: HTMLVideoElement): Promise<void> {
  if (video.requestVideoFrameCallback) {
    await new Promise<void>((resolve) => {
      video.requestVideoFrameCallback(() => resolve());
    });
    return;
  }
  await new Promise<void>((resolve) => {
    if (video.readyState >= 2) {
      resolve();
      return;
    }
    video.onloadeddata = () => resolve();
  });
  await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
}

function stopStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const t of stream.getTracks()) {
    try {
      t.stop();
    } catch {
      /* ignore */
    }
  }
}

/**
 * 抓取 `element` 可见区域为 PNG data URL。
 * 优先 CropTarget；否则按元素 getBoundingClientRect 从当前标签页画面裁剪。
 */
export async function captureElementPng(element: HTMLElement): Promise<string> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error("当前浏览器不支持屏幕捕获");
  }
  if (!window.isSecureContext) {
    throw new Error("INSECURE_CONTEXT");
  }

  const opts: DisplayMediaOptions = {
    video: { frameRate: 15 },
    audio: false,
    preferCurrentTab: true,
    selfBrowserSurface: "include",
    surfaceSwitching: "exclude",
    systemAudio: "exclude",
  };

  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia(opts);
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error("未获得视频轨");

    let croppedWithTarget = false;
    const CropTarget = cropTargetApi();
    if (CropTarget && "cropTo" in track && typeof (track as { cropTo?: unknown }).cropTo === "function") {
      try {
        const target = await CropTarget.fromElement(element);
        await (track as { cropTo: (t: unknown) => Promise<void> }).cropTo(target);
        croppedWithTarget = true;
      } catch {
        /* 继续用整页再裁剪 */
      }
    }

    const video = document.createElement("video");
    video.playsInline = true;
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    await waitVideoFrame(video);

    const vw = Math.max(1, video.videoWidth);
    const vh = Math.max(1, video.videoHeight);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("无法创建画布");

    if (croppedWithTarget) {
      canvas.width = vw;
      canvas.height = vh;
      ctx.drawImage(video, 0, 0);
    } else {
      const rect = element.getBoundingClientRect();
      const scaleX = vw / Math.max(1, window.innerWidth);
      const scaleY = vh / Math.max(1, window.innerHeight);
      const sx = Math.max(0, Math.round(rect.left * scaleX));
      const sy = Math.max(0, Math.round(rect.top * scaleY));
      const sw = Math.max(1, Math.round(rect.width * scaleX));
      const sh = Math.max(1, Math.round(rect.height * scaleY));
      canvas.width = sw;
      canvas.height = sh;
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
    }

    const dataUrl = canvas.toDataURL("image/png");
    if (!dataUrl || dataUrl.length < 32) throw new Error("截图为空");
    return dataUrl;
  } finally {
    stopStream(stream);
  }
}

/** 仅抓当前标签（外壳用）：可选按 CSS 矩形裁剪 */
export async function captureCurrentTabPng(cropCss?: {
  left: number;
  top: number;
  width: number;
  height: number;
}): Promise<string> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error("当前浏览器不支持屏幕捕获");
  }
  if (!window.isSecureContext) {
    throw new Error("INSECURE_CONTEXT");
  }

  const opts: DisplayMediaOptions = {
    video: { frameRate: 15 },
    audio: false,
    preferCurrentTab: true,
    selfBrowserSurface: "include",
    surfaceSwitching: "exclude",
    systemAudio: "exclude",
  };

  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia(opts);
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error("未获得视频轨");

    const video = document.createElement("video");
    video.playsInline = true;
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    await waitVideoFrame(video);

    const vw = Math.max(1, video.videoWidth);
    const vh = Math.max(1, video.videoHeight);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("无法创建画布");

    if (cropCss && cropCss.width > 1 && cropCss.height > 1) {
      const scaleX = vw / Math.max(1, window.innerWidth);
      const scaleY = vh / Math.max(1, window.innerHeight);
      const sx = Math.max(0, Math.round(cropCss.left * scaleX));
      const sy = Math.max(0, Math.round(cropCss.top * scaleY));
      const sw = Math.max(1, Math.round(cropCss.width * scaleX));
      const sh = Math.max(1, Math.round(cropCss.height * scaleY));
      canvas.width = sw;
      canvas.height = sh;
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
    } else {
      canvas.width = vw;
      canvas.height = vh;
      ctx.drawImage(video, 0, 0);
    }

    return canvas.toDataURL("image/png");
  } finally {
    stopStream(stream);
  }
}

export function downloadDataUrl(dataUrl: string, filename: string): void {
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** 向父页（ifree HTTPS 外壳）请求代抓；超时或失败抛错 */
export function requestParentCapture(rect?: KaguraCaptureRequest["rect"], timeoutMs = 25_000): Promise<string> {
  if (window.parent === window) {
    return Promise.reject(new Error("NO_PARENT"));
  }
  const requestId = `kagura-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const msg: KaguraCaptureRequest = {
    source: KAGURA_CAPTURE_MSG,
    type: "request",
    requestId,
    rect,
  };

  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener("message", onMsg);
      reject(new Error("父页未响应代抓（请硬刷新 https://feudal.ifree.page/kagura/ 或等外壳更新后再试）"));
    }, timeoutMs);

    function onMsg(ev: MessageEvent) {
      const data = ev.data as KaguraCaptureResult | undefined;
      if (!data || data.source !== KAGURA_CAPTURE_MSG || data.type !== "result" || data.requestId !== requestId) {
        return;
      }
      window.clearTimeout(timer);
      window.removeEventListener("message", onMsg);
      if (data.ok && data.dataUrl) resolve(data.dataUrl);
      else reject(new Error(data.error || "父页代抓失败"));
    }

    window.addEventListener("message", onMsg);
    window.parent.postMessage(msg, "*");
  });
}
