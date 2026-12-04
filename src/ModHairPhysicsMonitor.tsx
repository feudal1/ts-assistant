import { useEffect, useState } from "react";
import type { CSSProperties } from "react";

type LegendItem = {
  key: string;
  label: string;
  note: string;
  color: string;
  vertices: number;
  faces: number;
  avgPhysicsWeight?: number;
};

type HairPhysicsMeta = {
  mesh?: string;
  pmx?: string;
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

const imageStyle: CSSProperties = {
  width: 210,
  borderRadius: 8,
  border: "1px solid #444",
  display: "block",
  background: "#111",
};

async function loadMeta(url: string): Promise<HairPhysicsMeta> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`${url} HTTP ${response.status}`);
  return await response.json() as HairPhysicsMeta;
}

function LegendTable({ legend, physics }: { legend: LegendItem[]; physics?: boolean }) {
  return (
    <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13 }}>
      <tbody>
        {legend.map((item) => (
          <tr key={item.key} style={{ borderBottom: "1px solid #2a2a32" }}>
            <td style={{ padding: "6px 8px", whiteSpace: "nowrap", fontFamily: "Consolas,monospace", color: "#9cdcfe" }}>
              <span style={{ display: "inline-block", width: 12, height: 12, borderRadius: 3, background: item.color, marginRight: 7, verticalAlign: "middle" }} />
              {item.label}
            </td>
            <td style={{ padding: "6px 8px", color: "#ffd700", whiteSpace: "nowrap" }}>
              {item.vertices}v{physics && item.avgPhysicsWeight ? ` / ${Math.round(item.avgPhysicsWeight * 100)}%` : ""}
            </td>
            <td style={{ padding: "6px 8px", color: "#aaa" }}>{item.note}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function ModHairPhysicsMonitor() {
  const [meta, setMeta] = useState<HairPhysicsMeta | null>(null);
  const [originalMeta, setOriginalMeta] = useState<HairPhysicsMeta | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let stopped = false;
    Promise.all([
      loadMeta("/modref/hair_physics_assignments.json"),
      loadMeta("/modref/hair_physics_original.json"),
    ])
      .then(([current, original]) => {
        if (stopped) return;
        setMeta(current);
        setOriginalMeta(original);
      })
      .catch((err) => {
        if (!stopped) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      stopped = true;
    };
  }, []);

  const views = meta?.views?.length ? meta.views : ["front", "back", "side", "iso"];

  return (
    <div style={card}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>头发物理分配（当前 vs 原版 PMX）</h3>
        <span style={{ color: "#888", fontSize: 13 }}>静态渲染 · 不用开游戏</span>
      </div>
      <div style={{ color: "#999", fontSize: 12, margin: "8px 0 12px" }}>
        左列是当前导出 mesh 的主导权重；右列是原版 PMX 物理骨影响范围（物理权重 ≥15% 即上色）。重点对比灰白刚性区和侧发细链范围。
      </div>

      {error && <div style={{ color: "#ff7777" }}>读取失败：{error}</div>}
      {!error && (
        <>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 14 }}>
            {views.map((view) => (
              <div key={view} style={{ border: "1px solid #2d2d36", borderRadius: 8, padding: 8, background: "#191920" }}>
                <div style={{ color: "#bbb", fontSize: 13, textAlign: "center", marginBottom: 6 }}>{viewNames[view] || view}</div>
                <div style={{ display: "flex", gap: 8 }}>
                  <div>
                    <div style={{ color: "#888", fontSize: 12, textAlign: "center", marginBottom: 4 }}>当前</div>
                    <img src={`/modref/hair_physics_${view}.png`} alt={`当前头发物理 ${viewNames[view] || view}`} style={imageStyle} />
                  </div>
                  <div>
                    <div style={{ color: "#888", fontSize: 12, textAlign: "center", marginBottom: 4 }}>原版</div>
                    <img src={`/modref/hair_physics_original_${view}.png`} alt={`原版头发物理 ${viewNames[view] || view}`} style={imageStyle} />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(520px, 1fr))", gap: 14 }}>
            <div>
              <h4 style={{ margin: "4px 0 8px", color: "#ddd" }}>当前 RE mesh 权重</h4>
              <LegendTable legend={meta?.legend || []} />
              <div style={{ color: "#777", fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
                {(meta?.notes || []).map((note) => <div key={note}>· {note}</div>)}
                {meta?.vertexCount ? <div>· 统计：{meta.vertexCount} 个头发顶点 / {meta.faceCount} 个面。</div> : null}
              </div>
            </div>
            <div>
              <h4 style={{ margin: "4px 0 8px", color: "#ddd" }}>原版 PMX 物理范围</h4>
              <LegendTable legend={originalMeta?.legend || []} physics />
              <div style={{ color: "#777", fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
                {(originalMeta?.notes || []).map((note) => <div key={note}>· {note}</div>)}
                {originalMeta?.vertexCount ? <div>· 统计：{originalMeta.vertexCount} 个头发顶点 / {originalMeta.faceCount} 个面。</div> : null}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
