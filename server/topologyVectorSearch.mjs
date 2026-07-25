// 服务端拓扑/喷漆零件名称检索（读本机 SQLite）
// 由 chat-proxy 处理 action=vector_search；中文名用字面 Jaccard/包含，不用 embedding 余弦

import { selectLocalVectorRows } from "./localVectorDbProxy.mjs";

const ROW_CACHE_TTL_MS = 60000;

const tableCache = new Map(); // table -> { ts, rows }

/** 与 C# NormalizeEmbeddingText 对齐：去掉数字、ASCII 字母、标点符号 */
function normalizeEmbeddingText(text) {
  if (!text || typeof text !== "string") return "";
  const normalized = [...text]
    .filter((c) => {
      if (/\s/.test(c)) return true;
      if (/[0-9]/.test(c)) return false;
      if (/[A-Za-z]/.test(c)) return false;
      // 标点/符号（粗对齐 .NET IsPunctuation/IsSymbol）
      if (/[\p{P}\p{S}]/u.test(c)) return false;
      return true;
    })
    .join("")
    .trim();
  return normalized || text.trim();
}

/** 与 C# PaintedPartVectorDatabase.LiteralNameSimilarity 对齐：Jaccard + 连续子串长度比 */
function literalNameSimilarity(a, b) {
  if (!a || !b) return 0;
  const x = String(a).trim();
  const y = String(b).trim();
  if (!x || !y) return 0;
  if (x.toLowerCase() === y.toLowerCase()) return 1;

  const setA = new Set([...x].filter((c) => !/\s/.test(c)));
  const setB = new Set([...y].filter((c) => !/\s/.test(c)));
  if (setA.size === 0 || setB.size === 0) return 0;

  let inter = 0;
  for (const c of setA) {
    if (setB.has(c)) inter++;
  }
  const xl = x.toLowerCase();
  const yl = y.toLowerCase();
  const isSub = xl.includes(yl) || yl.includes(xl);
  if (inter === 0 && !isSub) return 0;

  const union = setA.size + setB.size - inter;
  let score = union > 0 ? inter / union : 0;
  if (isSub) {
    const lenRatio = Math.min(x.length, y.length) / Math.max(x.length, y.length);
    score = Math.max(score, lenRatio);
  }
  return score;
}

async function fetchRows(table, refresh) {
  const now = Date.now();
  const cached = tableCache.get(table);
  if (!refresh && cached && now - cached.ts < ROW_CACHE_TTL_MS) {
    return cached.rows;
  }
  const rawRows = await selectLocalVectorRows(table, [
    "document_name",
    "file_path",
    "doc_type",
    "label_category",
    "label_value",
    "embed_text",
    "embedding_json",
  ]);
  const rows = (rawRows || []).map((r) => ({
    document_name: r.document_name ?? "",
    file_path: r.file_path ?? "",
    doc_type: r.doc_type ?? "",
    label_category: r.label_category ?? "",
    label_value: r.label_value ?? "",
    embed_text: r.embed_text ?? "",
  }));
  if (rows.length > 0) {
    tableCache.set(table, { ts: now, rows });
  } else {
    tableCache.delete(table);
  }
  return rows;
}

/** 标注写入后清除行缓存，保证随后的 vector_search 能读到新数据。 */
export function invalidateTopologyVectorTableCache(table) {
  if (!table) {
    tableCache.clear();
    return;
  }
  tableCache.delete(table);
}

export async function handleTopologyVectorSearch(body) {
  const start = Date.now();
  try {
    const table = body.table;
    const query = body.query;
    let topK = Number(body.topK ?? 5);
    if (!Number.isFinite(topK) || topK < 1) topK = 5;
    if (!table || typeof table !== "string") {
      return { status: 400, text: JSON.stringify({ error: "缺少 table" }) };
    }
    if (!query || typeof query !== "string") {
      return { status: 400, text: JSON.stringify({ error: "缺少 query" }) };
    }
    const rows = await fetchRows(table, body.refresh);
    const docType = body.docType ?? "";
    const normalizedQuery = normalizeEmbeddingText(query);
    const filtered = rows
      .filter((r) => !docType || r.doc_type === docType)
      .map((r) => {
        const raw = (r.embed_text && String(r.embed_text).trim()) || r.document_name;
        const candidate = normalizeEmbeddingText(raw);
        return {
          document_name: r.document_name,
          file_path: r.file_path,
          doc_type: r.doc_type,
          label_category: r.label_category,
          label_value: r.label_value,
          embed_text: r.embed_text,
          score: literalNameSimilarity(normalizedQuery, candidate),
        };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score || String(a.document_name).localeCompare(String(b.document_name)))
      .slice(0, topK);
    const durationMs = Date.now() - start;
    return {
      status: 200,
      text: JSON.stringify({
        rows: filtered,
        debug: {
          table,
          query,
          topK,
          rowCount: rows.length,
          filteredCount: filtered.length,
          durationMs,
          local: true,
          mode: "literal_jaccard",
        },
      }),
    };
  } catch (err) {
    console.error("[vector_search] error", err);
    return {
      status: 500,
      text: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
    };
  }
}
