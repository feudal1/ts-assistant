/** 同源多页签的列表文档：Web Lock 内按 id 合并后再写，并广播变更 */

import { notifyDocChanged } from "./docBus";
import { mergeById } from "./docMerge";
import { withWebLock } from "./webLock";

const baselines = new Map<string, Map<string, string>>();

function stable(item: { id: string }): string {
  return JSON.stringify(item);
}

export function setListBaseline<T extends { id: string }>(docId: string, items: T[]): void {
  const map = new Map<string, string>();
  for (const item of items) map.set(item.id, stable(item));
  baselines.set(docId, map);
}

/** 相对上次同步基线：内容变了的 id，以及基线里有、本地已删的 id */
export function dirtyAndDeleted<T extends { id: string }>(
  docId: string,
  local: T[],
): { dirty: Set<string>; deleted: Set<string> } {
  const base = baselines.get(docId);
  const dirty = new Set<string>();
  const deleted = new Set<string>();
  if (!base) {
    for (const item of local) dirty.add(item.id);
    return { dirty, deleted };
  }
  const localIds = new Set<string>();
  for (const item of local) {
    localIds.add(item.id);
    if (base.get(item.id) !== stable(item)) dirty.add(item.id);
  }
  for (const id of base.keys()) {
    if (!localIds.has(id)) deleted.add(id);
  }
  return { dirty, deleted };
}

export async function mergeWriteIdList<T extends { id: string }>(opts: {
  docId: string;
  local: T[];
  read: () => Promise<T[]>;
  write: (merged: T[]) => Promise<void>;
}): Promise<T[]> {
  return withWebLock(`doc:${opts.docId}`, async () => {
    const { dirty, deleted } = dirtyAndDeleted(opts.docId, opts.local);
    let remote: T[] = [];
    try {
      remote = await opts.read();
    } catch {
      remote = [];
    }
    const merged = mergeById(opts.local, remote, dirty).filter((item) => !deleted.has(item.id));
    await opts.write(merged);
    setListBaseline(opts.docId, merged);
    notifyDocChanged(opts.docId);
    return merged;
  });
}
