import type {CSSProperties} from "react";
import type {Feudal3dState} from "./feudal3dEngine";
export const hintChipStyle: CSSProperties = {
  position: "absolute",
  left: 12,
  top: 12,
  maxWidth: "min(560px, calc(100% - 90px))",
  display: "flex",
  flexDirection: "column",
  gap: 6,
  pointerEvents: "none",
};
export const cardStyle: CSSProperties = {
  pointerEvents: "auto",
  background: "rgba(255,255,255,0.92)",
  border: "1px solid #d9dfe8",
  borderRadius: 10,
  padding: "8px 12px",
  boxShadow: "0 2px 10px rgba(31,41,55,0.08)",
  fontSize: 13,
  color: "#303133",
};
export const titleStyle: CSSProperties = {
  fontWeight: 700,
  fontSize: 14,
  display: "flex",
  alignItems: "center",
  gap: 8,
};
export const modeBadgeStyle = (mode: Feudal3dState["mode"]): CSSProperties => ({
  fontSize: 12,
  fontWeight: 600,
  padding: "1px 8px",
  borderRadius: 999,
  color: "#fff",
  background:
    mode === "sketch"
      ? "#1d4ed8"
      : mode === "extrude" || mode === "baseFlange"
        ? "#059669"
        : mode === "edgeFillet" || mode === "edgeFlange"
          ? "#7c3aed"
          : mode === "measure"
            ? "#0d9488"
            : "#64748b",
});
export const msgStyle: CSSProperties = {
  color: "#b45309",
  fontWeight: 600,
};
export const treePanelStyle: CSSProperties = {
  pointerEvents: "auto",
  background: "rgba(255,255,255,0.94)",
  border: "1px solid #d9dfe8",
  borderRadius: 10,
  padding: "8px 10px",
  boxShadow: "0 2px 10px rgba(31,41,55,0.08)",
  fontSize: 13,
  color: "#303133",
  width: 320,
  maxWidth: "100%",
  display: "flex",
  flexDirection: "column",
  gap: 6,
  maxHeight: "min(46vh, 420px)",
};
export const treeTabRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
};
export const treeTabBtnStyle = (active: boolean): CSSProperties => ({
  padding: "3px 10px",
  borderRadius: 6,
  border: "1px solid " + (active ? "#2563eb" : "#c9d2de"),
  background: active ? "#2563eb" : "#fff",
  color: active ? "#fff" : "#303133",
  font: "inherit",
  fontSize: 12,
  cursor: "pointer",
});
export const treeListStyle: CSSProperties = {
  overflowY: "auto",
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  gap: 4,
};
export const treeItemStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  textAlign: "left",
  padding: "4px 8px",
  borderRadius: 6,
  border: "1px solid #e5eaf1",
  background: "#fff",
  color: "#303133",
  font: "inherit",
  cursor: "pointer",
  width: "100%",
};
export const treeItemSelectedStyle: CSSProperties = {
  ...treeItemStyle,
  borderColor: "#2563eb",
  background: "#e8f0fe",
};
export const treeItemNameStyle: CSSProperties = {
  fontWeight: 600,
  fontSize: 12.5,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};
export const treeItemTypeStyle: CSSProperties = {
  marginLeft: "auto",
  flexShrink: 0,
  fontSize: 10.5,
  color: "#909399",
};
export const codePreStyle: CSSProperties = {
  margin: 0,
  padding: "6px 8px",
  background: "#0f172a",
  color: "#e2e8f0",
  borderRadius: 8,
  fontSize: 11,
  lineHeight: 1.5,
  fontFamily: "Consolas, Menlo, monospace",
  overflow: "auto",
  minHeight: 0,
  flex: 1,
  whiteSpace: "pre",
};
export const miniBtnStyle: CSSProperties = {
  padding: "5px 10px",
  borderRadius: 7,
  border: "1px solid #c9d2de",
  background: "#fff",
  color: "#303133",
  font: "inherit",
  fontSize: 12,
  cursor: "pointer",
  whiteSpace: "nowrap",
};
export const miniPrimaryBtnStyle: CSSProperties = {
  ...miniBtnStyle,
  background: "#2563eb",
  borderColor: "#2563eb",
  color: "#fff",
  fontWeight: 600,
};
export const miniDangerBtnStyle: CSSProperties = {
  ...miniBtnStyle,
  borderColor: "#dc2626",
  color: "#dc2626",
};

/** 草图底栏：纵向分层（L1 绘制+完成 / L2 编辑 / L3 变换入口） */
export const sketchBarStackStyle: CSSProperties = {
  position: "absolute",
  left: "50%",
  bottom: 14,
  transform: "translateX(-50%)",
  maxWidth: "min(96%, 880px)",
  display: "flex",
  flexDirection: "column",
  alignItems: "stretch",
  gap: 8,
  background: "rgba(255,255,255,0.95)",
  border: "1px solid #d9dfe8",
  borderRadius: 12,
  padding: "10px 14px",
  boxShadow: "0 2px 12px rgba(31,41,55,0.12)",
  fontSize: 13,
  zIndex: 5,
};
export const sketchBarRowStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 8,
  justifyContent: "center",
};
export const sketchBarGroupStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 6,
};
export const sketchBarGroupLabelStyle: CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  color: "#6b7280",
  whiteSpace: "nowrap",
};
export const sketchBarSepStyle: CSSProperties = {
  width: 1,
  alignSelf: "stretch",
  minHeight: 22,
  background: "#e5eaf1",
  flexShrink: 0,
};
export const sketchBarPanelStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 6,
  alignItems: "center",
  padding: "8px 10px",
  borderRadius: 8,
  background: "#f8fafc",
  border: "1px solid #e5eaf1",
};
