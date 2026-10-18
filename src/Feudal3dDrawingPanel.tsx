import { useEffect, useState, type CSSProperties } from "react";
import { registerFeudal3dGamepadMenu, type Feudal3dGamepadMenuAction } from "./feudal3dGamepad";
import type { Feudal3dEngine } from "./feudal3dEngine";
import { buildFeudal3dDrawing, type Feudal3dDrawingDoc } from "./feudal3dDrawing";
import { appendFeudal3dLog } from "./feudal3dLog";
import { getFeudal3dProjectFilePath, writeAndOpenFeudal3dDxfs } from "./feudal3dProjectFile";
import { miniBtnStyle, miniPrimaryBtnStyle } from "./feudal3dPanelStyles";

/**
 * 工程图面板：把当前钣金件/实体按 newdrw 口径出 A4 工程图（四视图 + 下料展开），
 * 浏览器里直接预览 SVG，可下载 SVG/PNG；DXF 写到当前 .f3d.json 同目录并用系统程序打开。
 */

const overlayStyle: CSSProperties = {
  position: "absolute",
  inset: 0,
  zIndex: 40,
  background: "rgba(15,23,42,.55)",
  display: "flex",
  alignItems: "stretch",
  justifyContent: "center",
  padding: 16,
};

const panelStyle: CSSProperties = {
  background: "#f7f9fc",
  borderRadius: 12,
  width: "min(1180px, 100%)",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
  boxShadow: "0 18px 50px rgba(0,0,0,.35)",
};

const headerStyle: CSSProperties = {
  display: "flex",
  gap: 8,
  alignItems: "center",
  flexWrap: "wrap",
  padding: "10px 14px",
  borderBottom: "1px solid #e5eaf1",
  background: "#fff",
};

const bodyStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflow: "auto",
  padding: 14,
  display: "flex",
  flexDirection: "column",
  gap: 16,
};

const inputStyle: CSSProperties = {
  padding: "5px 8px",
  borderRadius: 8,
  border: "1px solid #c9d2de",
  font: "12px Consolas, Menlo, monospace",
  color: "#303133",
};

const labelStyle: CSSProperties = { fontSize: 12, color: "#4b5563" };

function download(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** SVG → PNG：6 px/mm（约 570 DPI 不必要，1782×1260 够看够打印草稿） */
async function svgToPngBlob(svg: string): Promise<Blob> {
  const img = new Image();
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await new Promise<void>((res, rej) => {
    img.onload = () => res();
    img.onerror = () => rej(new Error("SVG 渲染失败"));
  });
  const k = 6;
  const canvas = document.createElement("canvas");
  canvas.width = 297 * k;
  canvas.height = 210 * k;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas 不可用");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return await new Promise<Blob>((res, rej) =>
    canvas.toBlob((b) => (b ? res(b) : rej(new Error("PNG 编码失败"))), "image/png"),
  );
}

export default function Feudal3dDrawingPanel({ engine, onClose }: { engine: Feudal3dEngine; onClose: () => void }) {
  const [source] = useState(() => engine.getDrawingSource());
  const [name, setName] = useState(source?.name ?? "Feudal3D 零件");
  const [material, setMaterial] = useState("不锈钢");
  const [quantity, setQuantity] = useState(1);
  const [doc, setDoc] = useState<Feudal3dDrawingDoc | null>(null);
  const [error, setError] = useState("");
  const [dxfDir, setDxfDir] = useState(() => {
    const p = getFeudal3dProjectFilePath();
    return p ? p.replace(/[/\\][^/\\]+$/, "") : "";
  });

  const baseName = (name || "feudal3d").replace(/[\\/:*?"<>|]/g, "_");

  async function exportOpen(result: Feudal3dDrawingDoc, openSheetName?: string) {
    const files = result.sheets
      .filter((s) => s.dxf)
      .map((s) => ({ fileName: `${baseName}-${s.name}.dxf`, content: s.dxf! }));
    if (!files.length) return;
    const openName = openSheetName ? `${baseName}-${openSheetName}.dxf` : files[0].fileName;
    const { dir, paths } = await writeAndOpenFeudal3dDxfs(files, openName, name);
    setDxfDir(dir);
    appendFeudal3dLog("ok", "已写出并打开 DXF", `${paths.join("\n")}\n目录 ${dir}`);
  }

  function build() {
    if (!source || !source.meshes.length) {
      setError("当前没有可出图的模型：先画一个钣金件或实体再来出图。");
      return;
    }
    try {
      const result = buildFeudal3dDrawing({
        name,
        material,
        quantity,
        sheetPart: source.sheetPart,
        meshes: source.meshes,
      });
      setDoc(result);
      setError("");
      appendFeudal3dLog("ok", "工程图已生成", `${name || "Feudal3D 零件"} · ${result.sheets.length} 张 A4 · 比例 ${result.scaleText}`);
    } catch (e) {
      setError(`出图失败：${String(e)}`);
    }
  }

  useEffect(() => {
    build();
    // 只在打开时自动出一次；名称/材质改完点「重新出图」
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const actions: Feudal3dGamepadMenuAction[] = [
      { id: "rebuild", label: "重新出图", group: "面板", run: () => build() },
      { id: "qty-dec", label: `数量 −（${quantity}）`, group: "面板", run: () => setQuantity((n) => Math.max(1, n - 1)) },
      { id: "qty-inc", label: "数量 ＋", group: "面板", run: () => setQuantity((n) => n + 1) },
      { id: "close", label: "关闭工程图", group: "面板", run: onClose },
    ];
    for (const sheet of doc?.sheets ?? []) {
      actions.push(
        { id: `svg-${sheet.name}`, label: `${sheet.name} SVG`, group: "面板", run: () => download(`${baseName}-${sheet.name}.svg`, new Blob([sheet.svg], { type: "image/svg+xml" })) },
        { id: `png-${sheet.name}`, label: `${sheet.name} PNG`, group: "面板", run: () => { void svgToPngBlob(sheet.svg).then((b) => download(`${baseName}-${sheet.name}.png`, b), (e) => setError(`PNG 导出失败：${String(e)}`)); } },
      );
      if (sheet.dxf) {
        actions.push(
          { id: `open-${sheet.name}`, label: `打开 ${sheet.name}`, group: "面板", disabled: !doc, run: () => { if (doc) void exportOpen(doc, sheet.name).catch((e) => setError(String(e))); } },
          { id: `dxf-${sheet.name}`, label: `${sheet.name} DXF`, group: "面板", run: () => download(`${baseName}-${sheet.name}.dxf`, new Blob([sheet.dxf!], { type: "application/dxf" })) },
        );
      }
    }
    return registerFeudal3dGamepadMenu("drawing", actions, { overlay: true });
  }, [doc, quantity, name, material, onClose]);

  return (
    <div style={overlayStyle} onClick={onClose}>
      <style>{`.f3d-drawing-sheet svg{width:100%;height:auto;display:block;background:#fff;box-shadow:0 2px 10px rgba(15,23,42,.12);border-radius:4px}`}</style>
      <div style={panelStyle} onClick={(e) => e.stopPropagation()}>
        <div style={headerStyle}>
          <span style={{ fontWeight: 700, fontSize: 14 }}>工程图（A4）</span>
          {dxfDir ? (
            <span style={{ ...labelStyle, maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={dxfDir}>
              DXF → {dxfDir}
            </span>
          ) : (
            <span style={labelStyle}>点「打开」才写出 DXF 并启动 AutoCAD</span>
          )}
          <span style={labelStyle}>名称</span>
          <input style={{ ...inputStyle, width: 150 }} value={name} onChange={(e) => setName(e.target.value)} />
          <span style={labelStyle}>材质</span>
          <input style={{ ...inputStyle, width: 90 }} value={material} onChange={(e) => setMaterial(e.target.value)} />
          <span style={labelStyle}>数量</span>
          <input
            style={{ ...inputStyle, width: 56 }}
            type="number"
            min={1}
            step={1}
            value={quantity}
            onChange={(e) => setQuantity(Math.max(1, Math.round(Number(e.target.value) || 1)))}
          />
          <button type="button" style={miniPrimaryBtnStyle} onClick={build}>
            重新出图
          </button>
          {doc?.sheets.map((sheet, i) => (
            <span key={sheet.name} style={{ display: "flex", gap: 4 }}>
              <button
                type="button"
                style={miniBtnStyle}
                onClick={() => download(`${baseName}-${sheet.name}.svg`, new Blob([sheet.svg], { type: "image/svg+xml" }))}
              >
                {i === 0 ? "下载" : ""} {sheet.name} SVG
              </button>
              <button
                type="button"
                style={miniBtnStyle}
                onClick={() =>
                  void svgToPngBlob(sheet.svg).then(
                    (b) => download(`${baseName}-${sheet.name}.png`, b),
                    (e) => setError(`PNG 导出失败：${String(e)}`),
                  )
                }
              >
                PNG
              </button>
              {sheet.dxf && (
                <>
                  <button
                    type="button"
                    style={miniPrimaryBtnStyle}
                    title="写到当前 f3d 同一文件夹并用 AutoCAD 打开"
                    onClick={() => {
                      if (!doc) return;
                      void exportOpen(doc, sheet.name).catch((e) => setError(String(e)));
                    }}
                  >
                    打开
                  </button>
                  <button
                    type="button"
                    style={miniBtnStyle}
                    onClick={() => download(`${baseName}-${sheet.name}.dxf`, new Blob([sheet.dxf!], { type: "application/dxf" }))}
                  >
                    DXF
                  </button>
                </>
              )}
            </span>
          ))}
          <span style={{ flex: 1 }} />
          <button type="button" style={miniBtnStyle} onClick={onClose}>
            关闭
          </button>
        </div>
        <div style={bodyStyle}>
          {error ? <div style={{ color: "#b91c1c", fontWeight: 600 }}>{error}</div> : null}
          {!source || !source.meshes.length ? (
            <div style={{ color: "#6b7280" }}>当前没有可出图的模型：先画一个钣金件或实体再来出图。</div>
          ) : null}
          {doc?.sheets.map((sheet) => (
            <div key={sheet.name} className="f3d-drawing-sheet">
              <div style={{ ...labelStyle, margin: "0 0 6px 2px", fontWeight: 600 }}>
                {sheet.name} · 比例 {doc.scaleText}
              </div>
              <div dangerouslySetInnerHTML={{ __html: sheet.svg }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
