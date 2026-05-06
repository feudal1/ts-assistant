import { readAppCache, writeAppCache } from "./appLocalCache";

export const AGENT_MEMORY_STORAGE_KEY = "agent-memory-graph-v1";

/** 与画布卡片最小尺寸一致，便于自动摆放新节点 */
export const CARD_W = 140;
export const CARD_H = 96;

export type AgentMemoryNode = {
  id: string;
  title: string;
  content: string;
  tags: string[];
  x: number;
  y: number;
};

export type AgentMemoryEdge = {
  id: string;
  source: string;
  target: string;
  label?: string;
};

export type AgentMemoryStoreV1 = {
  version: 1;
  nodes: AgentMemoryNode[];
  edges: AgentMemoryEdge[];
};

/** 模型或代码块中给出的增量记忆（标题关联边） */
export type AgentMemoryBundle = {
  nodes?: Array<{ title: string; content?: string; tags?: string[] }>;
  edges?: Array<{ fromTitle: string; toTitle: string; label?: string }>;
};

export const AGENT_MEMORY_STORE_CHANGED_EVENT = "agent-memory-store-changed";

export function notifyAgentMemoryStoreChanged(): void {
  window.dispatchEvent(new CustomEvent(AGENT_MEMORY_STORE_CHANGED_EVENT));
}

export function newMemoryNodeId(): string {
  return `mem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeEdgeEnds(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export function edgeKey(sourceId: string, targetId: string): string {
  const [lo, hi] = normalizeEdgeEnds(sourceId, targetId);
  return `${lo}@@${hi}`;
}

export function parseCommaSeparatedTags(raw: string): string[] {
  return raw
    .split(/[,，;；\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function layoutPosition(nodeCount: number): { x: number; y: number } {
  const col = nodeCount % 5;
  const row = Math.floor(nodeCount / 5);
  return { x: 32 + col * 148, y: 32 + row * 108 };
}

function nodeTitleKey(title: string): string {
  return title.trim().toLowerCase();
}

function tryParseBundleJson(json: string): AgentMemoryBundle | null {
  try {
    const o = JSON.parse(json) as unknown;
    if (!o || typeof o !== "object") {
      return null;
    }
    const obj = o as Record<string, unknown>;
    const nodes = Array.isArray(obj.nodes) ? obj.nodes : undefined;
    const edges = Array.isArray(obj.edges) ? obj.edges : undefined;
    if (!nodes?.length && !edges?.length) {
      return null;
    }
    return { nodes, edges } as AgentMemoryBundle;
  } catch {
    return null;
  }
}

export function mergeBundles(
  ...parts: (AgentMemoryBundle | null | undefined)[]
): AgentMemoryBundle | null {
  const nodes: NonNullable<AgentMemoryBundle["nodes"]> = [];
  const edges: NonNullable<AgentMemoryBundle["edges"]> = [];
  for (const p of parts) {
    if (!p) {
      continue;
    }
    if (p.nodes?.length) {
      nodes.push(...p.nodes);
    }
    if (p.edges?.length) {
      edges.push(...p.edges);
    }
  }
  if (!nodes.length && !edges.length) {
    return null;
  }
  return { nodes, edges };
}

/** 从对话接口 JSON 里读取 agentMemory 字段（若后端直接返回结构化记忆） */
export function parseAgentMemoryFromApiPayload(data: Record<string, unknown>): AgentMemoryBundle | null {
  const m = data.agentMemory;
  if (!m || typeof m !== "object") {
    return null;
  }
  const obj = m as Record<string, unknown>;
  const nodes = Array.isArray(obj.nodes) ? obj.nodes : undefined;
  const edges = Array.isArray(obj.edges) ? obj.edges : undefined;
  if (!nodes?.length && !edges?.length) {
    return null;
  }
  return { nodes, edges } as AgentMemoryBundle;
}

/**
 * 从助手正文去掉记忆代码块，并解析其中 JSON。
 * 支持 ```agent-memory ... ``` 与 <<<AGENT_MEMORY>>> ... <<<END_AGENT_MEMORY>>>
 */
export function stripMemoryMarkersFromAssistantText(text: string): {
  displayText: string;
  bundle: AgentMemoryBundle | null;
} {
  const chunks: string[] = [];
  let t = text;
  t = t.replace(/```agent-memory\s*\n?([\s\S]*?)```/gi, (_, inner: string) => {
    chunks.push(String(inner).trim());
    return "";
  });
  t = t.replace(/<<<AGENT_MEMORY>>>\s*([\s\S]*?)<<<END_AGENT_MEMORY>>>/gi, (_, inner: string) => {
    chunks.push(String(inner).trim());
    return "";
  });
  const bundles = chunks.map((c) => tryParseBundleJson(c)).filter(Boolean) as AgentMemoryBundle[];
  const bundle = mergeBundles(...bundles);
  const displayText = t.replace(/\n{3,}/g, "\n\n").trim();
  return { displayText, bundle };
}

export async function loadAgentMemoryStore(): Promise<AgentMemoryStoreV1> {
  const raw = await readAppCache(AGENT_MEMORY_STORAGE_KEY);
  if (!raw) {
    return { version: 1, nodes: [], edges: [] };
  }
  try {
    const data = JSON.parse(raw) as AgentMemoryStoreV1;
    if (data.version === 1 && Array.isArray(data.nodes)) {
      return {
        version: 1,
        nodes: data.nodes,
        edges: Array.isArray(data.edges) ? data.edges : [],
      };
    }
  } catch {
    /* ignore */
  }
  return { version: 1, nodes: [], edges: [] };
}

export async function saveAgentMemoryStore(store: AgentMemoryStoreV1): Promise<void> {
  await writeAppCache(AGENT_MEMORY_STORAGE_KEY, JSON.stringify(store));
}

/** 处理对话接口返回：服务端完整 store 优先覆盖本地，否则合并增量 bundle */
export async function persistAssistantMemoryResult(reply: {
  memoryBundle: AgentMemoryBundle | null;
  memoryStoreReplace: AgentMemoryStoreV1 | null;
}): Promise<void> {
  if (reply.memoryStoreReplace) {
    await saveAgentMemoryStore(reply.memoryStoreReplace);
    notifyAgentMemoryStoreChanged();
    return;
  }
  if (reply.memoryBundle) {
    const store = await loadAgentMemoryStore();
    const next = mergeBundleIntoStore(store, reply.memoryBundle);
    await saveAgentMemoryStore(next);
    notifyAgentMemoryStoreChanged();
  }
}

/** 将对话中提取的记忆合并进图谱（按标题去重合并正文与标签） */
export function mergeBundleIntoStore(
  store: AgentMemoryStoreV1,
  bundle: AgentMemoryBundle | null | undefined,
): AgentMemoryStoreV1 {
  if (!bundle || (!bundle.nodes?.length && !bundle.edges?.length)) {
    return store;
  }

  let nodes = [...store.nodes];
  let edges = [...store.edges];

  const titleToId = new Map<string, string>();
  for (const n of nodes) {
    titleToId.set(nodeTitleKey(n.title), n.id);
  }

  for (const raw of bundle.nodes ?? []) {
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    if (!title) {
      continue;
    }
    const content = typeof raw.content === "string" ? raw.content.trim() : "";
    const tags = Array.isArray(raw.tags)
      ? raw.tags.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean)
      : [];
    const key = nodeTitleKey(title);
    const existingId = titleToId.get(key);
    if (existingId) {
      nodes = nodes.map((n) => {
        if (n.id !== existingId) {
          return n;
        }
        const mergedTags = [...new Set([...n.tags, ...tags])];
        let mergedContent = n.content;
        if (content) {
          if (!mergedContent) {
            mergedContent = content;
          } else if (!mergedContent.includes(content)) {
            mergedContent = `${mergedContent}\n\n---\n\n${content}`;
          }
        }
        return { ...n, content: mergedContent, tags: mergedTags };
      });
    } else {
      const id = newMemoryNodeId();
      const pos = layoutPosition(nodes.length);
      nodes.push({
        id,
        title,
        content,
        tags,
        x: pos.x,
        y: pos.y,
      });
      titleToId.set(key, id);
    }
  }

  const idByTitle = new Map<string, string>();
  for (const n of nodes) {
    idByTitle.set(nodeTitleKey(n.title), n.id);
  }

  for (const e of bundle.edges ?? []) {
    const ft = typeof e.fromTitle === "string" ? e.fromTitle.trim() : "";
    const tt = typeof e.toTitle === "string" ? e.toTitle.trim() : "";
    if (!ft || !tt || ft === tt) {
      continue;
    }
    const sid = idByTitle.get(nodeTitleKey(ft));
    const tid = idByTitle.get(nodeTitleKey(tt));
    if (!sid || !tid) {
      continue;
    }
    const id = edgeKey(sid, tid);
    if (edges.some((ex) => ex.id === id)) {
      continue;
    }
    const [lo, hi] = normalizeEdgeEnds(sid, tid);
    const label = typeof e.label === "string" && e.label.trim() ? e.label.trim() : undefined;
    edges.push({ id, source: lo, target: hi, label });
  }

  return { version: 1, nodes, edges };
}
