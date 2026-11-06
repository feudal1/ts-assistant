import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
// INDEX.md 2026-10-28 起不在仓库（「移除 Electron」提交顺带删了，静态 ?raw 导入会炸掉整个生产构建）：
// glob 取不到就空表，分类走 inferCategory 的关键词兜底；文件以后恢复会自动生效
const indexMdRaw = Object.values(
  import.meta.glob<string>("../相关文档/设计笔记/INDEX.md", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)[0];

type AssetKind = "txt" | "png";

type AssetNode = {
  id: string;
  title: string;
  kind: AssetKind;
  content: string;
  modifiedAt?: number;
};

type CreateMode = null | "txt" | "png" | "sketch" | "folder";

const DESIGN_NOTE_ID_PREFIX = "../相关文档/设计笔记/";

export const DESIGN_NOTE_CATEGORIES = [
  "出图与标注",
  "焊接与钣金",
  "孔位与安装",
  "装配与干涉",
  "传动与气缸",
  "轴系与轴承",
  "紧固与锁固",
  "采购与订单",
  "尺寸与外观",
  "SolidWorks操作",
  "流程与规范",
  "其他",
] as const;

export type DesignNoteCategory = (typeof DESIGN_NOTE_CATEGORIES)[number];

const CATEGORY_KEYWORDS: { category: DesignNoteCategory; keys: string[] }[] = [
  { category: "出图与标注", keys: ["出图", "标注", "工程图", "打标", "下料", "视图", "直径符号", "攻牙", "排版", "透视", "比例"] },
  { category: "焊接与钣金", keys: ["焊接", "钣金", "折弯", "焊", "镀", "冷轧", "热轧", "酸洗"] },
  { category: "孔位与安装", keys: ["孔", "安装", "拉铆", "挂板", "法兰", "定心", "让位"] },
  { category: "装配与干涉", keys: ["装配", "干涉", "刮到", "对称", "间距", "护罩", "护板"] },
  { category: "传动与气缸", keys: ["气缸", "带轮", "同步轮", "链条", "链轮", "滚筒", "伺服", "导轨", "齿轮", "电磁阀"] },
  { category: "轴系与轴承", keys: ["轴承", "轴", "卡簧", "键槽"] },
  { category: "紧固与锁固", keys: ["锁", "螺母", "螺栓", "内六角", "紧固"] },
  { category: "采购与订单", keys: ["采购", "买", "订单", "型号", "漏买"] },
  { category: "尺寸与外观", keys: ["尺寸", "外观", "粗糙度", "偏差", "宽度", "长度"] },
  { category: "SolidWorks操作", keys: ["solidworks", "镜像", "配合", "隐藏", "块", "引用", "装配体"] },
  { category: "流程与规范", keys: ["流程", "规范", "检查", "下达生产", "workflow"] },
];

function getDesignNotesFsApiUrl() {
  const g = import.meta.env.VITE_GRAPH_API_URL?.trim() ?? "";
  if (g) return g.replace(/\/api\/graph\/?$/i, "/api/design-notes");
  const c = import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";
  if (c) return c.replace(/\/api\/chat\/?$/i, "/api/design-notes");
  return "/api/design-notes";
}

function normalizeTitle(pathStr: string) {
  const rel = pathStr.includes(DESIGN_NOTE_ID_PREFIX)
    ? pathStr.slice(DESIGN_NOTE_ID_PREFIX.length)
    : (pathStr.split(/[/\\]/).pop() ?? pathStr);
  const dot = rel.lastIndexOf(".");
  const withoutExt = dot > 0 ? rel.slice(0, dot) : rel;
  return withoutExt.replace(/\\/g, "/");
}

function folderOfTitle(title: string): string | null {
  const slash = title.lastIndexOf("/");
  if (slash <= 0) return null;
  return title.slice(0, slash);
}

function baseNameOfTitle(title: string): string {
  const slash = title.lastIndexOf("/");
  return slash >= 0 ? title.slice(slash + 1) : title;
}

function parseIndexCategoryMap(raw: string): Map<string, DesignNoteCategory> {
  const map = new Map<string, DesignNoteCategory>();
  let current: DesignNoteCategory | null = null;
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith("## ")) {
      const name = line.slice(3).replace(/（\d+）\s*$/, "").trim();
      current = (DESIGN_NOTE_CATEGORIES as readonly string[]).includes(name)
        ? (name as DesignNoteCategory)
        : "其他";
      continue;
    }
    if (!current || !line.startsWith("- ")) continue;
    let item = line.slice(2).trim();
    if (item.startsWith("**")) {
      const end = item.indexOf("**", 2);
      item = end > 2 ? item.slice(2, end).trim() : item;
    }
    if (item) map.set(item, current);
  }
  return map;
}

const INDEX_CATEGORY_MAP = parseIndexCategoryMap((indexMdRaw ?? "").replace(/^\uFEFF/, ""));

function inferCategory(title: string): DesignNoteCategory {
  const folder = folderOfTitle(title);
  if (folder) {
    const first = folder.split("/")[0] ?? folder;
    if ((DESIGN_NOTE_CATEGORIES as readonly string[]).includes(first)) {
      return first as DesignNoteCategory;
    }
  }
  const base = baseNameOfTitle(title);
  const fromIndex = INDEX_CATEGORY_MAP.get(base) ?? INDEX_CATEGORY_MAP.get(title);
  if (fromIndex) return fromIndex;
  const lower = title.toLowerCase();
  for (const row of CATEGORY_KEYWORDS) {
    if (row.keys.some((k) => lower.includes(k.toLowerCase()))) return row.category;
  }
  return "其他";
}

function compareNewest(a: AssetNode, b: AssetNode) {
  const ta = a.modifiedAt ?? 0;
  const tb = b.modifiedAt ?? 0;
  if (tb !== ta) return tb - ta;
  return a.title.localeCompare(b.title, "zh-CN");
}

function sanitizeBasename(raw: string) {
  return raw
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function assetUrl(apiBase: string, id: string) {
  return `${apiBase}/asset?id=${encodeURIComponent(id)}`;
}

type SketchPoint = { x: number; y: number };
type SketchStroke = { points: SketchPoint[]; color: string; width: number };

function smoothPoints(points: SketchPoint[]): SketchPoint[] {
  if (points.length < 3) return points;
  const out: SketchPoint[] = [points[0]];
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1];
    const cur = points[i];
    const next = points[i + 1];
    out.push({
      x: (prev.x + cur.x * 2 + next.x) / 4,
      y: (prev.y + cur.y * 2 + next.y) / 4,
    });
  }
  out.push(points[points.length - 1]);
  return out;
}

function drawCleanStroke(ctx: CanvasRenderingContext2D, stroke: SketchStroke) {
  const pts = smoothPoints(stroke.points);
  if (pts.length === 0) return;
  ctx.beginPath();
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.miterLimit = 2;
  if (pts.length === 1) {
    ctx.arc(pts[0].x, pts[0].y, stroke.width / 2, 0, Math.PI * 2);
    ctx.fillStyle = stroke.color;
    ctx.fill();
    return;
  }
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i += 1) {
    const midX = (pts[i].x + pts[i + 1].x) / 2;
    const midY = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
  }
  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  ctx.quadraticCurveTo(prev.x, prev.y, last.x, last.y);
  ctx.stroke();
}

function MiniSketchPad({
  onExport,
  onCancel,
}: {
  onExport: (dataUrl: string) => void;
  onCancel: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<SketchStroke[]>([]);
  const draftRef = useRef<SketchStroke | null>(null);
  const drawingRef = useRef(false);
  const [color] = useState("#1a1a1a");
  const [width] = useState(2.5);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = 640;
    const h = 360;
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    for (const s of strokesRef.current) drawCleanStroke(ctx, s);
    if (draftRef.current) drawCleanStroke(ctx, draftRef.current);
  }, []);

  useEffect(() => {
    redraw();
  }, [redraw]);

  const localPoint = (event: ReactPointerEvent<HTMLCanvasElement>): SketchPoint => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  return (
    <div className="design-notes-sketch">
      <canvas
        ref={canvasRef}
        className="design-notes-sketch-canvas"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch {
            /* ignore */
          }
          drawingRef.current = true;
          draftRef.current = { points: [localPoint(event)], color, width };
          redraw();
        }}
        onPointerMove={(event) => {
          if (!drawingRef.current || !draftRef.current) return;
          const point = localPoint(event);
          const last = draftRef.current.points[draftRef.current.points.length - 1];
          if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= 1.5) {
            draftRef.current.points.push(point);
            redraw();
          }
        }}
        onPointerUp={() => {
          if (!drawingRef.current) return;
          drawingRef.current = false;
          const draft = draftRef.current;
          draftRef.current = null;
          if (draft && draft.points.length === 1) {
            const p = draft.points[0];
            draft.points.push({ x: p.x + 0.4, y: p.y + 0.4 });
          }
          if (draft && draft.points.length >= 2) {
            draft.points = smoothPoints(draft.points);
            strokesRef.current = [...strokesRef.current, draft];
          }
          redraw();
        }}
      />
      <div className="design-notes-sketch-actions">
        <button
          type="button"
          onClick={() => {
            strokesRef.current = [];
            draftRef.current = null;
            redraw();
          }}
        >
          清空
        </button>
        <button type="button" onClick={onCancel}>
          取消
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            const exportCanvas = document.createElement("canvas");
            exportCanvas.width = 640;
            exportCanvas.height = 360;
            const ctx = exportCanvas.getContext("2d");
            if (!ctx) return;
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, 640, 360);
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            for (const s of strokesRef.current) drawCleanStroke(ctx, s);
            onExport(exportCanvas.toDataURL("image/png"));
          }}
        >
          保存为图片笔记
        </button>
      </div>
    </div>
  );
}

export default function DesignNotesPage() {
  const apiBase = useMemo(() => getDesignNotesFsApiUrl(), []);
  const [assets, setAssets] = useState<AssetNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("加载中…");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<DesignNoteCategory | "全部">("全部");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [createMode, setCreateMode] = useState<CreateMode>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [draftCategory, setDraftCategory] = useState<DesignNoteCategory>("其他");
  const [draftOverwrite, setDraftOverwrite] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${apiBase}/list`);
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        items?: AssetNode[];
        error?: string;
      };
      if (!res.ok || !data.ok || !Array.isArray(data.items)) {
        throw new Error(data.error ?? `加载失败（HTTP ${res.status}）`);
      }
      const next = data.items
        .filter((item) => item && (item.kind === "txt" || item.kind === "png"))
        .map((item) => ({
          id: item.id,
          title: item.title || normalizeTitle(item.id),
          kind: item.kind,
          content: typeof item.content === "string" ? item.content : "",
          modifiedAt: item.modifiedAt,
        }))
        .sort(compareNewest);
      setAssets(next);
      setStatus(`共 ${next.length} 条`);
      setSelectedId((prev) => (prev && next.some((n) => n.id === prev) ? prev : next[0]?.id ?? null));
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const enriched = useMemo(
    () =>
      assets.map((asset) => ({
        ...asset,
        category: inferCategory(asset.title),
        baseName: baseNameOfTitle(asset.title),
      })),
    [assets],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enriched.filter((item) => {
      if (category !== "全部" && item.category !== category) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.baseName.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.kind === "txt" && item.content.toLowerCase().includes(q))
      );
    });
  }, [enriched, query, category]);

  const selected = useMemo(
    () => enriched.find((item) => item.id === selectedId) ?? null,
    [enriched, selectedId],
  );

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of enriched) {
      counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
    }
    return counts;
  }, [enriched]);

  async function postJson(path: string, body: Record<string, unknown>) {
    const res = await fetch(`${apiBase}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      exists?: boolean;
      ok?: boolean;
      id?: string;
      newId?: string;
      relativePath?: string;
    };
    return { res, data };
  }

  async function handleRename() {
    if (!selected) return;
    const next = window.prompt("新文件名（可不带后缀）", selected.baseName);
    if (next == null) return;
    const base = sanitizeBasename(next.replace(/\.(txt|png)$/i, ""));
    if (!base) {
      window.alert("文件名无效");
      return;
    }
    setBusy(true);
    try {
      const { res, data } = await postJson("/rename", { id: selected.id, newBaseName: base });
      if (!res.ok) throw new Error(data.error ?? `重命名失败（HTTP ${res.status}）`);
      setSelectedId(data.newId ?? selected.id);
      await refresh();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!selected) return;
    if (!window.confirm(`删除「${selected.title}」？此操作不可恢复。`)) return;
    setBusy(true);
    try {
      const { res, data } = await postJson("/delete", { id: selected.id });
      if (!res.ok) throw new Error(data.error ?? `删除失败（HTTP ${res.status}）`);
      setSelectedId(null);
      await refresh();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function ensureCategoryFolder(cat: DesignNoteCategory) {
    if (cat === "其他") return "";
    const { res, data } = await postJson("/mkdir", { relativeDir: cat });
    if (!res.ok) throw new Error(data.error ?? `创建分类失败（HTTP ${res.status}）`);
    return cat;
  }

  async function saveTxtNote() {
    const base = sanitizeBasename(draftTitle.replace(/\.txt$/i, ""));
    if (!base) {
      window.alert("请输入标题");
      return;
    }
    setBusy(true);
    try {
      const subDir = await ensureCategoryFolder(draftCategory);
      let { res, data } = await postJson("/save-txt", {
        baseName: base,
        content: draftContent,
        subDir: subDir || undefined,
        overwrite: draftOverwrite,
      });
      if (res.status === 409 && data.exists && !draftOverwrite) {
        const ok = window.confirm(`「${base}.txt」已存在，是否覆盖？`);
        if (!ok) return;
        ({ res, data } = await postJson("/save-txt", {
          baseName: base,
          content: draftContent,
          subDir: subDir || undefined,
          overwrite: true,
        }));
      }
      if (!res.ok) throw new Error(data.error ?? `保存失败（HTTP ${res.status}）`);
      setCreateMode(null);
      setDraftTitle("");
      setDraftContent("");
      setSelectedId(data.id ?? null);
      await refresh();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function savePngFromBase64(b64: string, suggestedName: string) {
    const base = sanitizeBasename(suggestedName.replace(/\.png$/i, "")) || `手绘-${Date.now()}`;
    setBusy(true);
    try {
      const subDir = await ensureCategoryFolder(draftCategory);
      const raw = b64.includes(",") ? (b64.split(",").pop() ?? "") : b64;
      let { res, data } = await postJson("/save-png", {
        baseName: base,
        pngBase64: raw,
        subDir: subDir || undefined,
        overwrite: draftOverwrite,
      });
      if (res.status === 409 && data.exists && !draftOverwrite) {
        const ok = window.confirm(`「${base}.png」已存在，是否覆盖？`);
        if (!ok) return;
        ({ res, data } = await postJson("/save-png", {
          baseName: base,
          pngBase64: raw,
          subDir: subDir || undefined,
          overwrite: true,
        }));
      }
      if (!res.ok) throw new Error(data.error ?? `保存失败（HTTP ${res.status}）`);
      setCreateMode(null);
      setDraftTitle("");
      setSelectedId(data.id ?? null);
      await refresh();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadFile(file: File) {
    const isPng = /\.png$/i.test(file.name) || file.type === "image/png";
    if (!isPng) {
      window.alert("目前仅支持 PNG 图片");
      return;
    }
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]!);
    const b64 = btoa(binary);
    const name = sanitizeBasename(draftTitle) || sanitizeBasename(file.name.replace(/\.png$/i, ""));
    setDraftTitle(name);
    await savePngFromBase64(b64, name);
  }

  async function handleCreateFolder() {
    const name = sanitizeBasename(draftTitle);
    if (!name) {
      window.alert("请输入分类/文件夹名");
      return;
    }
    setBusy(true);
    try {
      const { res, data } = await postJson("/mkdir", { relativeDir: name });
      if (!res.ok) throw new Error(data.error ?? `创建失败（HTTP ${res.status}）`);
      setCreateMode(null);
      setDraftTitle("");
      setStatus(`已创建分类文件夹：${data.relativePath ?? name}`);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="design-notes-shell">
      <aside className="design-notes-side">
        <div className="design-notes-side-head">
          <h2>设计笔记</h2>
          <button type="button" className="primary" disabled={busy} onClick={() => void refresh()}>
            刷新
          </button>
        </div>
        <p className="toolbar-muted">{loading ? "加载中…" : status}</p>
        <input
          className="design-notes-search"
          type="search"
          placeholder="搜索标题或正文"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="design-notes-cat-scroll">
          <button
            type="button"
            className={
              category === "全部"
                ? "design-notes-cat design-notes-cat--active"
                : "design-notes-cat"
            }
            onClick={() => setCategory("全部")}
          >
            全部（{enriched.length}）
          </button>
          {DESIGN_NOTE_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              className={
                category === cat
                  ? "design-notes-cat design-notes-cat--active"
                  : "design-notes-cat"
              }
              onClick={() => setCategory(cat)}
            >
              {cat}（{categoryCounts.get(cat) ?? 0}）
            </button>
          ))}
        </div>
        <div className="design-notes-actions">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setCreateMode("txt");
              setDraftTitle("");
              setDraftContent("");
              setDraftCategory(category === "全部" ? "其他" : category);
              setDraftOverwrite(false);
            }}
          >
            新建文字
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setCreateMode("png");
              setDraftTitle("");
              setDraftCategory(category === "全部" ? "其他" : category);
              setDraftOverwrite(false);
            }}
          >
            上传图片
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setCreateMode("sketch");
              setDraftTitle(`手绘-${new Date().toISOString().slice(0, 10)}`);
              setDraftCategory(category === "全部" ? "其他" : category);
              setDraftOverwrite(false);
            }}
          >
            手绘笔记
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setCreateMode("folder");
              setDraftTitle(category === "全部" ? "" : category);
            }}
          >
            建分类夹
          </button>
        </div>
        <ul className="design-notes-list">
          {filtered.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={
                  item.id === selectedId
                    ? "design-notes-item design-notes-item--active"
                    : "design-notes-item"
                }
                onClick={() => setSelectedId(item.id)}
              >
                <span className="design-notes-item-meta">
                  <span className="design-notes-item-kind">{item.kind === "png" ? "图" : "文"}</span>
                  <span className="design-notes-item-cat">{item.category}</span>
                </span>
                <span className="design-notes-item-title">{item.baseName}</span>
              </button>
            </li>
          ))}
        </ul>
        {!loading && filtered.length === 0 ? (
          <p className="toolbar-muted">没有匹配的笔记</p>
        ) : null}
      </aside>

      <section className="design-notes-detail">
        {createMode ? (
          <div className="design-notes-create">
            <h3>
              {createMode === "txt"
                ? "新建文字笔记"
                : createMode === "png"
                  ? "上传图片笔记"
                  : createMode === "sketch"
                    ? "手绘图片笔记"
                    : "新建分类文件夹"}
            </h3>
            {createMode !== "folder" ? (
              <label className="design-notes-field">
                <span>分类</span>
                <select
                  value={draftCategory}
                  onChange={(event) => setDraftCategory(event.target.value as DesignNoteCategory)}
                >
                  {DESIGN_NOTE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="design-notes-field">
              <span>{createMode === "folder" ? "文件夹名" : "标题 / 文件名"}</span>
              <input
                value={draftTitle}
                onChange={(event) => setDraftTitle(event.target.value)}
                placeholder={createMode === "folder" ? "如：焊接与钣金" : "笔记标题"}
              />
            </label>
            {createMode === "txt" ? (
              <label className="design-notes-field">
                <span>正文</span>
                <textarea
                  value={draftContent}
                  onChange={(event) => setDraftContent(event.target.value)}
                  placeholder="写下这条设计备忘…"
                  rows={12}
                />
              </label>
            ) : null}
            {createMode === "png" ? (
              <div className="design-notes-field">
                <span>选择 PNG</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,.png"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void handleUploadFile(file);
                  }}
                />
              </div>
            ) : null}
            {createMode === "sketch" ? (
              <MiniSketchPad
                onCancel={() => setCreateMode(null)}
                onExport={(dataUrl) => {
                  void savePngFromBase64(dataUrl, draftTitle || `手绘-${Date.now()}`);
                }}
              />
            ) : null}
            {createMode !== "sketch" && createMode !== "png" ? (
              <div className="design-notes-create-actions">
                {createMode !== "folder" ? (
                  <label className="design-notes-check">
                    <input
                      type="checkbox"
                      checked={draftOverwrite}
                      onChange={(event) => setDraftOverwrite(event.target.checked)}
                    />
                    允许覆盖同名文件
                  </label>
                ) : null}
                <button type="button" onClick={() => setCreateMode(null)}>
                  取消
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => {
                    if (createMode === "txt") void saveTxtNote();
                    else if (createMode === "folder") void handleCreateFolder();
                  }}
                >
                  保存
                </button>
              </div>
            ) : createMode === "png" ? (
              <div className="design-notes-create-actions">
                <button type="button" onClick={() => setCreateMode(null)}>
                  取消
                </button>
              </div>
            ) : null}
          </div>
        ) : selected ? (
          <>
            <div className="design-notes-detail-head">
              <div>
                <h3>{selected.baseName}</h3>
                <p className="toolbar-muted">
                  {selected.category} · {selected.kind === "png" ? "图片" : "文字"}
                  {selected.modifiedAt
                    ? ` · ${new Date(selected.modifiedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}`
                    : ""}
                </p>
              </div>
              <div className="design-notes-detail-actions">
                <button type="button" disabled={busy} onClick={() => void handleRename()}>
                  重命名
                </button>
                <button type="button" className="design-notes-danger" disabled={busy} onClick={() => void handleDelete()}>
                  删除
                </button>
              </div>
            </div>
            {selected.kind === "txt" ? (
              <pre className="design-notes-text">{selected.content || "（空文件）"}</pre>
            ) : (
              <div className="design-notes-image-wrap">
                <img
                  className="design-notes-image"
                  src={assetUrl(apiBase, selected.id)}
                  alt={selected.baseName}
                />
              </div>
            )}
          </>
        ) : (
          <div className="design-notes-empty">
            <p>选择左侧一条笔记，或新建文字 / 图片笔记。</p>
          </div>
        )}
      </section>
    </div>
  );
}
