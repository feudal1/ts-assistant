import { useEffect, useState } from "react";
import type { CSSProperties } from "react";

type LegendItem = {
  key: string;
  label: string;
  note: string;
  color: string;
  vertices: number;
  faces: number;
};

type HairPhysicsMeta = {
  mesh?: string;
  object?: string;
  vertexCount?: number;
  faceCount?: number;
  legend?: LegendItem[];
  views?: string[];
  notes?: string[];
};

const viewNames: Record<string, string> = {
  front: "正视",
  back: "背视",
  side: "侧视",
  iso: "斜视",
};

const card: CSSProperties = {
  background: "#1e1e26",
  border: "1px solid #333",
  borderRadius: 10,
  padding: 16,
  marginBottom: 20,
};

export default function ModHairPhysicsMonitor() {
  const [meta, setMeta] = useState<HairPhysicsMeta | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let stopped = false;
    fetch("/modref/hair_physics_assignments.json", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json() as HairPhysicsMeta;
      })
      .then((json) => {
        if (!stopped) setMeta(json);
      })
      .catch((err) => {
        if (!stopped) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      stopped = true;
    };
  }, []);

  const views = meta?.views?.length ? meta.views : ["front", "back", "side", "iso"];
  const legend = meta?.legend || [];

  return (
    <div style={card}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>头发物理分配（当前 mesh 真实权重）</h3>
        <span style={{ color: "#888", fontSize: 13 }}>静态渲染 · 不用开游戏</span>
      </div>
      <div style={{ color: "#999", fontSize: 12, margin: "8px 0 12px" }}>
        颜色按导出 mesh 的主导权重骨计算。重点看灰白 Head 刚性区、橙/青色侧发链、红/蓝主发链、紫/绿色末端继承区之间有没有突然断层。
      </div>

      {error && <div style={{ color: "#ff7777" }}>读取失败：{error}</div>}
      {!error && (
        <>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
            {views.map((view) => (
              <div key={view}>
                <div style={{ color: "#bbb", fontSize: 13, textAlign: "center", marginBottom: 5 }}>{viewNames[view] || view}</div>
                <img
                  src={`/modref/hair_physics_${view}.png`}
                  alt={`头发物理分配 ${viewNames[view] || view}`}
                  style={{ width: 250, borderRadius: 8, border: "1px solid #444", display: "block", background: "#111" }}
                />
              </div>
            ))}
          </div>

          <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13 }}>
            <tbody>
              {legend.map((item) => (
                <tr key={item.key} style={{ borderBottom: "1px solid #2a2a32" }}>
                  <td style={{ padding: "6px 8px", whiteSpace: "nowrap", fontFamily: "Consolas,monospace", color: "#9cdcfe" }}>
                    <span style={{ display: "inline-block", width: 12, height: 12, borderRadius: 3, background: item.color, marginRight: 7, verticalAlign: "middle" }} />
                    {item.label}
                  </td>
                  <td style={{ padding: "6px 8px", color: "#ffd700", whiteSpace: "nowrap" }}>{item.vertices}v</td>
                  <td style={{ padding: "6px 8px", color: "#aaa" }}>{item.note}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div style={{ color: "#777", fontSize: 12, marginTop: 10, lineHeight: 1.6 }}>
            {(meta?.notes || []).map((note) => <div key={note}>· {note}</div>)}
            {meta?.vertexCount ? <div>· 统计：{meta.vertexCount} 个头发顶点 / {meta.faceCount} 个面。</div> : null}
          </div>
        </>
      )}
    </div>
  );
}
