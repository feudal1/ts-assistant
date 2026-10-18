import { useEffect, useMemo, useState } from "react";
import { registerFeudal3dGamepadMenu } from "./feudal3dGamepad";
import { miniBtnStyle } from "./feudal3dPanelStyles";
import { getChatProxyDefaultOrigin } from "./chatProxyUrl";
import { loadFeudal3dProjectPicks, type Feudal3dProjectPick } from "./feudal3dProjectFile";

function formatWhen(ms: number): string {
  if (!ms) return "";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function Feudal3dRecentProjectsDialog({
  busy,
  onClose,
  onOpen,
}: {
  busy: boolean;
  onClose: () => void;
  onOpen: (path: string) => void;
}) {
  const [rows, setRows] = useState<Feudal3dProjectPick[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    let alive = true;
    void loadFeudal3dProjectPicks()
      .then((list) => { if (alive) setRows(list); })
      .catch((e) => { if (alive) { setRows([]); setError(String(e)); } });
    return () => { alive = false; };
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = rows ?? [];
    if (!q) return list;
    return list.filter((row) => row.name.toLowerCase().includes(q) || row.path.toLowerCase().includes(q));
  }, [rows, query]);

  useEffect(() => registerFeudal3dGamepadMenu("recent", [
    { id: "close", label: "关闭最近项目", group: "面板", run: onClose },
    ...shown.map((row) => ({
      id: row.path,
      label: row.name,
      group: "面板" as const,
      disabled: busy || !row.exists,
      run: () => onOpen(row.path),
    })),
  ], { overlay: true }), [shown, busy, onClose, onOpen]);

  return (
    <div
      role="dialog"
      aria-label="最近项目"
      style={{ position: "absolute", inset: 0, zIndex: 40, background: "rgba(15,23,42,.35)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: 24 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div style={{ width: "min(720px, 100%)", maxHeight: "min(70vh, 640px)", display: "flex", flexDirection: "column", background: "#fff", borderRadius: 12, boxShadow: "0 16px 48px rgba(15,23,42,.22)", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 14px", borderBottom: "1px solid #e5e7eb" }}>
          <strong style={{ fontSize: 14 }}>最近项目</strong>
          <input
            autoFocus
            placeholder="按名称或路径筛选"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ flex: 1, font: "inherit", fontSize: 12, padding: "5px 8px", borderRadius: 6, border: "1px solid #c9d2de" }}
          />
          <button type="button" style={miniBtnStyle} onClick={onClose}>关闭</button>
        </div>
        <div style={{ overflow: "auto", padding: 8 }}>
          {rows === null ? <div style={{ padding: 12, fontSize: 13, color: "#64748b" }}>正在读取最近打开的项目…</div> : null}
          {error ? <div style={{ padding: 12, fontSize: 13, color: "#b91c1c" }}>{error}</div> : null}
          {rows && !shown.length ? <div style={{ padding: 12, fontSize: 13, color: "#64748b" }}>{query ? "没有匹配的项目" : "还没有记录。打开或保存一次项目后，不论文件在哪个文件夹，都会出现在这里。"}</div> : null}
          {shown.map((row) => {
            const when = row.openedAt ? `打开于 ${formatWhen(row.openedAt)}` : row.mtimeMs ? `修改于 ${formatWhen(row.mtimeMs)}` : "";
            const side = row.path.replace(/\.f3d\.json$/i, ".thumb.png");
            const thumb = row.thumbDataUrl || `${getChatProxyDefaultOrigin()}/api/chat-artifact?path=${encodeURIComponent(side)}`;
            return (
              <button
                key={row.path}
                type="button"
                disabled={busy || !row.exists}
                title={row.exists ? row.path : `${row.path}（文件已不在磁盘上）`}
                onClick={() => onOpen(row.path)}
                style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 10, width: "100%", textAlign: "left", padding: "8px 10px", marginBottom: 4, borderRadius: 8, border: "1px solid #e5e7eb", background: row.exists ? "#fff" : "#f8fafc", cursor: row.exists && !busy ? "pointer" : "default", font: "inherit" }}
              >
                <img src={thumb} alt="" width={48} height={36} style={{ width: 48, height: 36, objectFit: "contain", flexShrink: 0, borderRadius: 4, background: "#f1f5f9" }} onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
                <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 2, minWidth: 0, flex: 1 }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: row.exists ? "#111827" : "#94a3b8" }}>{row.name}</span>
                  <span style={{ fontSize: 11, color: "#64748b", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.path}</span>
                  <span style={{ fontSize: 11, color: "#94a3b8" }}>{row.exists ? when : "文件不存在"}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
