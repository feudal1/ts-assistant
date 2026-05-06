/**
 * 与 src/agentMemoryGraphStore.ts 对齐的纯函数，供 chat-proxy 侧持久化 Agent 记忆图谱。
 */

function layoutPosition(nodeCount) {
  const col = nodeCount % 5;
  const row = Math.floor(nodeCount / 5);
  return { x: 32 + col * 148, y: 32 + row * 108 };
}

function nodeTitleKey(title) {
  return String(title).trim().toLowerCase();
}

export function newMemoryNodeId() {
  return `mem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeEdgeEnds(a, b) {
  return a < b ? [a, b] : [b, a];
}

export function edgeKey(sourceId, targetId) {
  const [lo, hi] = normalizeEdgeEnds(sourceId, targetId);
  return `${lo}@@${hi}`;
}

function tryParseBundleJson(json) {
  try {
    const o = JSON.parse(json);
    if (!o || typeof o !== "object") {
      return null;
    }
    const nodes = Array.isArray(o.nodes) ? o.nodes : undefined;
    const edges = Array.isArray(o.edges) ? o.edges : undefined;
    if (!(nodes?.length || edges?.length)) {
      return null;
    }
    return { nodes, edges };
  } catch {
    return null;
  }
}

export function mergeBundles(...parts) {
  const nodes = [];
  const edges = [];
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

/**
 * 从助手正文去掉记忆代码块，并解析其中 JSON。
 */
export function stripMemoryMarkersFromAssistantText(text) {
  const chunks = [];
  let t = String(text);
  t = t.replace(/```agent-memory\s*\n?([\s\S]*?)```/gi, (_, inner) => {
    chunks.push(String(inner).trim());
    return "";
  });
  t = t.replace(/<<<AGENT_MEMORY>>>\s*([\s\S]*?)<<<END_AGENT_MEMORY>>>/gi, (_, inner) => {
    chunks.push(String(inner).trim());
    return "";
  });
  const bundles = chunks.map((c) => tryParseBundleJson(c)).filter(Boolean);
  const bundle = mergeBundles(...bundles);
  const displayText = t.replace(/\n{3,}/g, "\n\n").trim();
  return { displayText, bundle };
}

export function mergeBundleIntoStore(store, bundle) {
  if (!bundle || (!(bundle.nodes?.length) && !(bundle.edges?.length))) {
    return store;
  }

  let nodes = [...store.nodes];
  let edges = [...store.edges];

  const titleToId = new Map();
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
      ? raw.tags.filter((x) => typeof x === "string").map((x) => x.trim()).filter(Boolean)
      : [];
    const key = nodeTitleKey(title);
    const existingId = titleToId.get(key);
    if (existingId) {
      nodes = nodes.map((n) => {
        if (n.id !== existingId) {
          return n;
        }
        const mergedTags = [...new Set([...(n.tags ?? []), ...tags])];
        let mergedContent = n.content ?? "";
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

  const idByTitle = new Map();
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

/**
 * 按节点 id 与/或标题（忽略大小写）删除节点及其关联边；同一节点只移除一次。
 * @returns {{ store: { version: number, nodes: unknown[], edges: unknown[] }, removed: { id: string, title: string }[] }}
 */
export function deleteNodesByIdsAndTitles(store, ids, titles) {
  const idSet = new Set(
    (Array.isArray(ids) ? ids : [])
      .filter((x) => typeof x === "string")
      .map((x) => x.trim())
      .filter(Boolean),
  );
  const titleKeys = new Set(
    (Array.isArray(titles) ? titles : [])
      .filter((x) => typeof x === "string")
      .map((t) => nodeTitleKey(t)),
  );
  if (!idSet.size && !titleKeys.size) {
    return { store, removed: [] };
  }
  const idsToRemove = new Set();
  const removed = [];
  for (const n of store.nodes) {
    if (idSet.has(n.id) || titleKeys.has(nodeTitleKey(n.title))) {
      idsToRemove.add(n.id);
      removed.push({ id: n.id, title: n.title });
    }
  }
  const nodes = store.nodes.filter((n) => !idsToRemove.has(n.id));
  const edges = store.edges.filter(
    (e) => !idsToRemove.has(e.source) && !idsToRemove.has(e.target),
  );
  return { store: { version: 1, nodes, edges }, removed };
}

/** 按标题（忽略大小写）删除节点及其关联边 */
export function deleteNodesByTitles(store, titles) {
  const { store: next } = deleteNodesByIdsAndTitles(store, [], titles);
  return next;
}

export function normalizeAgentMemoryStore(raw) {
  if (!raw || typeof raw !== "object") {
    return { version: 1, nodes: [], edges: [] };
  }
  if (raw.version !== 1 || !Array.isArray(raw.nodes)) {
    return { version: 1, nodes: [], edges: [] };
  }
  return {
    version: 1,
    nodes: raw.nodes,
    edges: Array.isArray(raw.edges) ? raw.edges : [],
  };
}
