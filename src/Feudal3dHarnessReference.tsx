import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ChangeEvent, DragEvent } from "react";
import Feudal3dReferenceModelView from "./Feudal3dReferenceModelView";
import { registerFeudal3dGamepadBack, registerFeudal3dReferenceSession, registerFeudal3dReferenceToggle } from "./feudal3dGamepad";
import { disposeReferenceObject, objectFromModelFile, renderReferenceThumb } from "./feudal3dReferenceModel";
import { FEUDAL3D_REFERENCE_EVENT, FEUDAL3D_REFERENCE_MODEL_EVENT, pullFeudal3dReference, pullFeudal3dReferenceModel, type Feudal3dReference } from "./feudal3dReference";
import type * as THREE from "three";

type LocalModel = { name: string; root: THREE.Object3D; thumbUrl: string };

/**
 * 右上角参考。图由 harness 推送；模型由本地导入（STEP / STL / GLB）。
 * 三杠键打开。模型打开后左摇杆旋转、右摇杆平移、LB/RB 缩放，B 或再按三杠关闭。
 */
export default function Feudal3dHarnessReference() {
  const [ref, setRef] = useState<Feudal3dReference | null>(null);
  const [model, setModel] = useState<LocalModel | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);
  const modelRef = useRef<LocalModel | null>(null);
  modelRef.current = model;

  useEffect(() => {
    void pullFeudal3dReference().catch((err) => console.warn("[Feudal3D 参考图]", err));
  }, []);

  useEffect(() => {
    const onRef = (event: Event) => {
      const next = ((event as CustomEvent).detail ?? null) as Feudal3dReference | null;
      setRef(next);
      if (!next && !modelRef.current) setOpen(false);
    };
    window.addEventListener(FEUDAL3D_REFERENCE_EVENT, onRef);
    return () => window.removeEventListener(FEUDAL3D_REFERENCE_EVENT, onRef);
  }, []);

  useEffect(() => () => {
    if (modelRef.current) disposeReferenceObject(modelRef.current.root);
  }, []);

  const has = Boolean(ref) || Boolean(model);

  useEffect(() => {
    return registerFeudal3dReferenceToggle(() => {
      if (!has) return false;
      setOpen((value) => !value);
      return true;
    });
  }, [has]);

  useEffect(() => {
    if (!open) return;
    return registerFeudal3dGamepadBack(() => {
      setOpen(false);
      return true;
    });
  }, [open]);

  useEffect(() => {
    if (!open || model) return;
    return registerFeudal3dReferenceSession(() => {});
  }, [open, model]);

  const takeFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const root = await objectFromModelFile(file);
      const thumbUrl = renderReferenceThumb(root);
      const next = { name: file.name, root, thumbUrl };
      setModel((prev) => {
        if (prev) disposeReferenceObject(prev.root);
        return next;
      });
      setOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const takeFileRef = useRef(takeFile);
  takeFileRef.current = takeFile;

  useEffect(() => {
    const onModel = (event: Event) => {
      const detail = ((event as CustomEvent).detail ?? null) as { name?: string; url?: string } | null;
      const url = detail?.url;
      const name = detail?.name;
      if (!url || !name) return;
      void (async () => {
        const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
        if (!res.ok) throw new Error(`模型下载失败 HTTP ${res.status}`);
        const blob = await res.blob();
        await takeFileRef.current(new File([blob], name));
      })().catch((err) => {
        setError(err instanceof Error ? err.message : String(err));
        setBusy(false);
      });
    };
    window.addEventListener(FEUDAL3D_REFERENCE_MODEL_EVENT, onModel);
    void pullFeudal3dReferenceModel().catch((err) => console.warn("[Feudal3D 参考模型]", err));
    return () => window.removeEventListener(FEUDAL3D_REFERENCE_MODEL_EVENT, onModel);
  }, []);

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    void takeFile(file);
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    void takeFile(event.dataTransfer.files?.[0]);
  };

  const clearModel = () => {
    setModel((prev) => {
      if (prev) disposeReferenceObject(prev.root);
      return null;
    });
    if (!ref) setOpen(false);
  };

  const showingModel = open && model;
  const showingImage = open && !model && ref;

  return (
    <>
      <div style={cornerStyle} onDragOver={(event) => event.preventDefault()} onDrop={onDrop}>
        {model ? (
          <button type="button" style={thumbButtonStyle} title="查看参考模型（手柄三杠 / Start，打开后左摇杆旋转）" onClick={() => setOpen(true)}>
            <img src={model.thumbUrl} alt={model.name} style={thumbImageStyle} />
            <span style={thumbLabelStyle}>{model.name}</span>
          </button>
        ) : ref ? (
          <button type="button" style={thumbButtonStyle} title="查看参考图（手柄三杠 / Start）" onClick={() => setOpen(true)}>
            <img src={ref.imageUrl} alt={ref.title || "参考图"} style={thumbImageStyle} />
            <span style={thumbLabelStyle}>{ref.title || "参考"}</span>
          </button>
        ) : null}
        <input ref={fileRef} type="file" accept=".step,.stp,.stl,.glb,.gltf" style={{ display: "none" }} onChange={onFile} />
        <button type="button" style={importBtnStyle} disabled={busy} title="把 STEP / STL / GLB 放到右上角，打开后用手柄旋转" onClick={() => fileRef.current?.click()}>
          {busy ? "正在读入…" : "导入模型"}
        </button>
        {error ? <div style={errorStyle}>{error}</div> : null}
      </div>
      {showingModel ? (
        <div role="dialog" aria-label="参考模型" style={backdropStyle}>
          <div style={sheetStyle}>
            <Feudal3dReferenceModelView object={model.root} />
            <div style={captionStyle}>
              <strong>{model.name}</strong>
              <span style={{ color: "#86909c" }}>左摇杆旋转 · 右摇杆平移 · LB/RB 缩放</span>
              <span style={{ marginLeft: "auto", color: "#86909c" }}>三杠或 B 关闭</span>
              <button type="button" style={closeBtnStyle} onClick={clearModel}>清除</button>
              <button type="button" style={closeBtnStyle} onClick={() => setOpen(false)}>关闭</button>
            </div>
          </div>
        </div>
      ) : null}
      {showingImage && ref ? (
        <div role="dialog" aria-label="参考图" style={backdropStyle} onClick={() => setOpen(false)}>
          <div style={sheetStyle} onClick={(event) => event.stopPropagation()}>
            <img src={ref.imageUrl} alt={ref.title || "参考图"} style={fullImageStyle} />
            <div style={captionStyle}>
              <strong>{ref.title || "参考图"}</strong>
              {ref.note ? <span style={{ color: "#4e5969" }}>{ref.note}</span> : null}
              {ref.sourceUrl ? (
                <a href={ref.sourceUrl} target="_blank" rel="noreferrer" style={{ color: "#2563eb" }}>来源</a>
              ) : null}
              <span style={{ marginLeft: "auto", color: "#86909c" }}>三杠或 B 关闭</span>
              <button type="button" style={closeBtnStyle} onClick={() => setOpen(false)}>关闭</button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

const cornerStyle: CSSProperties = {
  position: "absolute",
  top: 12,
  right: 12,
  zIndex: 80,
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-end",
  gap: 6,
  maxWidth: 168,
};

const thumbButtonStyle: CSSProperties = {
  width: 148,
  padding: 0,
  border: "1px solid #d9dfe8",
  borderRadius: 10,
  overflow: "hidden",
  background: "#fff",
  boxShadow: "0 8px 24px #0f172a33",
  cursor: "pointer",
  display: "flex",
  flexDirection: "column",
};

const thumbImageStyle: CSSProperties = {
  width: "100%",
  height: 108,
  objectFit: "contain",
  background: "#f8fafc",
  display: "block",
};

const thumbLabelStyle: CSSProperties = {
  padding: "4px 8px 6px",
  font: "12px system-ui,sans-serif",
  color: "#1d2129",
  textAlign: "left",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

const importBtnStyle: CSSProperties = {
  border: "1px solid #d9dfe8",
  background: "#fff",
  borderRadius: 8,
  padding: "4px 10px",
  font: "12px system-ui,sans-serif",
  color: "#1d2129",
  cursor: "pointer",
  boxShadow: "0 4px 14px #0f172a22",
};

const errorStyle: CSSProperties = {
  maxWidth: 168,
  padding: "4px 8px",
  borderRadius: 8,
  background: "#fff",
  color: "#b91c1c",
  font: "12px system-ui,sans-serif",
  boxShadow: "0 4px 14px #0f172a22",
};

const backdropStyle: CSSProperties = {
  position: "absolute",
  inset: 0,
  zIndex: 90,
  background: "#0f172a88",
  display: "grid",
  placeItems: "center",
  padding: 16,
};

const sheetStyle: CSSProperties = {
  width: "min(920px, 100%)",
  height: "min(760px, 100%)",
  maxHeight: "100%",
  background: "#fff",
  borderRadius: 12,
  overflow: "hidden",
  display: "flex",
  flexDirection: "column",
  boxShadow: "0 16px 48px #0f172a55",
};

const fullImageStyle: CSSProperties = {
  width: "100%",
  maxHeight: "min(78vh, 820px)",
  objectFit: "contain",
  background: "#f8fafc",
  display: "block",
};

const captionStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  padding: "8px 12px",
  font: "13px system-ui,sans-serif",
  color: "#1d2129",
  flexShrink: 0,
};

const closeBtnStyle: CSSProperties = {
  border: "1px solid #d9dfe8",
  background: "#fff",
  borderRadius: 6,
  padding: "4px 10px",
  cursor: "pointer",
};
