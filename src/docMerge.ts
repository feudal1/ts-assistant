/** 共享文档合并器（纯函数）：按 id union，本会话改动过的 id 本地优先 */

export type TodoItem = { id: string; [k: string]: unknown };
export type GraphCachePayload = {
  version?: number;
  rev?: number;
  updatedAt?: number;
  nodes?: unknown[];
  edges?: unknown[];
  [k: string]: unknown;
};

/**
 * 按 id 合并两份列表：只在 local / 只在 remote 的都保留；
 * 两边都有的，localDirty 里的取 local，否则取 remote（后写者的服务端为准）。
 */
export function mergeById<T extends { id: string }>(local: T[], remote: T[], localDirty: ReadonlySet<string>): T[] {
  const remoteById = new Map(remote.map((r) => [r.id, r]));
  const out: T[] = [];
  const seen = new Set<string>();
  for (const item of local) {
    seen.add(item.id);
    const remoteItem = remoteById.get(item.id);
    if (!remoteItem) {
      out.push(item); // 本地新增
    } else {
      out.push(localDirty.has(item.id) ? item : remoteItem);
    }
  }
  for (const item of remote) {
    if (!seen.has(item.id)) out.push(item); // 远端新增
  }
  return out;
}

/** todo 列表载荷合并 */
export function mergeTodoPayloads(
  local: { tasks?: TodoItem[] } & Record<string, unknown>,
  remote: { tasks?: TodoItem[] } & Record<string, unknown>,
  localDirty: ReadonlySet<string>,
): Record<string, unknown> {
  return { ...remote, ...local, tasks: mergeById(local.tasks ?? [], remote.tasks ?? [], localDirty) };
}

/** extra-part 列表载荷合并（items 键） */
export function mergeExtraPayloads(
  local: { items?: TodoItem[] } & Record<string, unknown>,
  remote: { items?: TodoItem[] } & Record<string, unknown>,
  localDirty: ReadonlySet<string>,
): Record<string, unknown> {
  return { ...remote, ...local, items: mergeById(local.items ?? [], remote.items ?? [], localDirty) };
}

/** 对话消息：远端顺序为准，只在本地的消息追加保留（刚发送、尚未进远端的） */
export function mergeChatMessageLists<T extends { id: string; createdAt: number }>(
  incoming: T[],
  local: T[],
): T[] {
  if (incoming.length === 0 && local.length > 0) return local;
  const incomingIds = new Set(incoming.map((m) => m.id));
  const localOnly = local.filter((m) => !incomingIds.has(m.id));
  return [...incoming, ...localOnly].sort((a, b) => a.createdAt - b.createdAt);
}

/** 设计图谱：画布按 id union，dirty 里的画布用本地 */
export function mergeCanvasPayloads<T extends { id: string }>(
  local: { canvases?: T[] } & Record<string, unknown>,
  remote: { canvases?: T[] } & Record<string, unknown>,
  localDirty: ReadonlySet<string>,
): { canvases: T[] } & Record<string, unknown> {
  return {
    ...remote,
    ...local,
    canvases: mergeById(local.canvases ?? [], remote.canvases ?? [], localDirty),
    updatedAt: Date.now(),
  };
}

/** graph 缓存载荷：nodes / edges 各按自身 id（name）union 合并 */
export function mergeGraphPayloads(
  local: GraphCachePayload,
  remote: GraphCachePayload,
  localDirtyNodeNames: ReadonlySet<string>,
  localDirtyEdgeNames: ReadonlySet<string>,
): GraphCachePayload {
  type Named = { name?: string; id?: string };
  const key = (x: unknown): string => {
    const n = x as Named;
    return typeof n.name === "string" ? n.name : typeof n.id === "string" ? n.id : "";
  };
  const mergeNamed = <T>(l: T[] | undefined, r: T[] | undefined, dirty: ReadonlySet<string>): T[] | undefined => {
    if (!l?.length) return r;
    if (!r?.length) return l;
    const rByKey = new Map(r.map((x) => [key(x), x]));
    const out: T[] = [];
    const seen = new Set<string>();
    for (const item of l) {
      const k = key(item);
      seen.add(k);
      const ri = rByKey.get(k);
      out.push(ri && !dirty.has(k) ? ri : item);
    }
    for (const item of r) {
      const k = key(item);
      if (!seen.has(k)) out.push(item);
    }
    return out;
  };
  return {
    ...remote,
    ...local,
    nodes: mergeNamed(local.nodes, remote.nodes, localDirtyNodeNames),
    edges: mergeNamed(local.edges, remote.edges, localDirtyEdgeNames),
    updatedAt: Math.max(local.updatedAt ?? 0, remote.updatedAt ?? 0) || Date.now(),
  };
}
