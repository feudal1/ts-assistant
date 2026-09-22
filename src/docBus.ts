/** 跨窗口文档变更广播：BroadcastChannel 为主，localStorage storage 事件兜底 */

const CHANNEL = "app-doc-bus";
const FALLBACK_PREFIX = "app-doc-bus:";
const FALLBACK_TTL_MS = 3000;

type DocChanged = (docId: string) => void;

const listeners = new Set<DocChanged>();
let channel: BroadcastChannel | null = null;
let fallbackTimer: number | null = null;

function dispatch(docId: string): void {
  for (const cb of listeners) {
    try {
      cb(docId);
    } catch {
      /* 单个监听器出错不影响其它 */
    }
  }
}

function ensureChannel(): void {
  if (channel || typeof BroadcastChannel === "undefined") return;
  try {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (e) => {
      if (typeof e.data?.docId === "string") dispatch(e.data.docId);
    };
  } catch {
    channel = null;
  }
  if (!channel) {
    window.addEventListener("storage", (e) => {
      if (!e.key || !e.key.startsWith(FALLBACK_PREFIX)) return;
      const raw = e.newValue;
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as { docId?: string; at?: number };
        if (parsed.docId && Date.now() - (parsed.at ?? 0) < FALLBACK_TTL_MS) dispatch(parsed.docId);
      } catch {
        /* ignore */
      }
    });
  }
}

export function notifyDocChanged(docId: string): void {
  ensureChannel();
  if (channel) {
    try {
      channel.postMessage({ docId });
      return;
    } catch {
      /* 落到 storage 兜底 */
    }
  }
  try {
    localStorage.setItem(`${FALLBACK_PREFIX}${docId}`, JSON.stringify({ docId, at: Date.now() }));
    if (fallbackTimer != null) window.clearTimeout(fallbackTimer);
    fallbackTimer = window.setTimeout(() => {
      try {
        localStorage.removeItem(`${FALLBACK_PREFIX}${docId}`);
      } catch {
        /* ignore */
      }
      fallbackTimer = null;
    }, FALLBACK_TTL_MS);
  } catch {
    /* ignore */
  }
}

/** 订阅其它窗口的变更通知；返回退订函数。本窗口的 notify 不会回调自己。 */
export function onDocChanged(cb: DocChanged): () => void {
  ensureChannel();
  listeners.add(cb);
  return () => listeners.delete(cb);
}
