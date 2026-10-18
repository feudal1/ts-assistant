/** 项目文件 PUT：带 baseRev，409 时合并后重试。每个窗口自己记最后见到的 rev。 */

import { notifyDocChanged } from "./docBus";

const revs = new Map<string, number>();

export function rememberDocRev(docId: string, rev: unknown): void {
  const n = Number(rev);
  if (Number.isFinite(n)) revs.set(docId, n);
}

export function knownDocRev(docId: string): number | undefined {
  return revs.get(docId);
}

type StaleBody<T> = { reason?: string; rev?: number; current?: T };

/**
 * 写入共享 JSON。未记过 rev 时不带 baseRev（旧语义，服务端放行）。
 * 409 且带 current 时用 merge 后以新 rev 重试，最多 3 次。
 */
export async function putDocCas<T extends Record<string, unknown>>(
  docId: string,
  url: string,
  payload: T,
  merge: (local: T, remote: T) => T,
): Promise<{ rev: number; applied: T }> {
  let current = payload;
  for (let attempt = 0; attempt < 3; attempt++) {
    const baseRev = knownDocRev(docId);
    const body = baseRev === undefined ? current : { ...current, baseRev };
    const res = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: StaleBody<T> = {};
    try {
      parsed = text ? (JSON.parse(text) as StaleBody<T>) : {};
    } catch {
      parsed = {};
    }
    if (res.status === 409 && parsed.reason === "stale" && parsed.current && typeof parsed.current === "object") {
      const remoteRev = parsed.rev ?? (parsed.current as { rev?: number }).rev;
      rememberDocRev(docId, remoteRev);
      current = merge(current, parsed.current);
      continue;
    }
    if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
    rememberDocRev(docId, parsed.rev);
    notifyDocChanged(docId);
    const applied =
      parsed && Array.isArray(parsed.tasks) ? { ...current, tasks: parsed.tasks } : current;
    return { rev: Number(parsed.rev), applied };
  }
  throw new Error("同步冲突，合并重试后仍未写入");
}
