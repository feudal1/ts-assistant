import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { Feudal3dEngine, type Feudal3dFeatureInfo, type Feudal3dState, type Feudal3dTool } from "./feudal3dEngine";
import { buildInSolidWorks, defaultSwDocumentPath } from "./feudal3dSwBuild";
import Feudal3dLogView from "./Feudal3dLogView";
import Feudal3dExactWorkspace from "./Feudal3dExactWorkspace";
import Feudal3dAssembly, { type Feudal3dPartHandoff } from "./Feudal3dAssembly";
import { getFeudal3dLog, subscribeFeudal3dLog } from "./feudal3dLog";

/**
 * Feudal3D：自研三维建模页（面向平板触摸操作）。
 * 建模流程：点选面（或「上视」原点基准面）→ 面上画草图（自由绘制 / 矩形 / 圆形）→ 拉伸成体。
 * 矩形/圆形自动生成尺寸标注与放置位置标注（距面左下角），点击标注可直接改数值/位置。
 * 选中侧面可进入倒圆角：点选平行于拉伸方向的边线，设半径生成圆角（可撤销）。
 * 特征编辑：点特征树条目（或选中面后点「编辑特征」）选中特征，3D 模型上直接显示该特征的
 * 尺寸标注，点击标注改数值；名称在编辑面板里改；删除在选中面的底栏里（圆角在树面板删）。
 * 左侧特征树：树形视图（一行一个特征，悬停看详情）+ AI 可读的代码视图。
 * 日志：建模操作与「生成到 SolidWorks」结果单独一页，左上「日志」按钮打开。
 * 右侧竖排视图按钮：适应窗口（保持视角，把模型整体适配到视口）。
 */

const initialState: Feudal3dState = {
  mode: "select",
  hasSelection: false,
  sketchPoints: 0,
  tool: "free",
  primKind: "none",
  depth: 20,
  dir: 1,
  tubeWall: 4,
  solidCount: 0,
  filletRadius: 1,
  edgeFilletPicked: false,
  features: [],
  featureVersion: 0,
  selectedFeatureId: null,
  selectedPlaneName: null,
  message: "",
  messageSeq: 0,
};

const pageStyle: CSSProperties = {
  position: "relative",
  flex: 1,
  minHeight: 0,
  width: "100%",
  overflow: "hidden",
  background: "#f2f4f8",
};

const hostStyle: CSSProperties = {
  position: "absolute",
  inset: 0,
};

const hintChipStyle: CSSProperties = {
  position: "absolute",
  left: 12,
  top: 12,
  maxWidth: "min(560px, calc(100% - 90px))",
  display: "flex",
  flexDirection: "column",
  gap: 6,
  pointerEvents: "none",
};

const cardStyle: CSSProperties = {
  pointerEvents: "auto",
  background: "rgba(255,255,255,0.92)",
  border: "1px solid #d9dfe8",
  borderRadius: 10,
  padding: "8px 12px",
  boxShadow: "0 2px 10px rgba(31,41,55,0.08)",
  fontSize: 13,
  color: "#303133",
};

const titleStyle: CSSProperties = {
  fontWeight: 700,
  fontSize: 14,
  display: "flex",
  alignItems: "center",
  gap: 8,
};

const modeBadgeStyle = (mode: Feudal3dState["mode"]): CSSProperties => ({
  fontSize: 12,
  fontWeight: 600,
  padding: "1px 8px",
  borderRadius: 999,
  color: "#fff",
  background:
    mode === "sketch"
      ? "#1d4ed8"
      : mode === "extrude"
        ? "#059669"
        : mode === "edgeFillet"
          ? "#7c3aed"
          : "#64748b",
});

const msgStyle: CSSProperties = {
  color: "#b45309",
  fontWeight: 600,
};

const swResultStyle = (ok: boolean): CSSProperties => ({
  color: ok ? "#15803d" : "#b91c1c",
  fontWeight: 600,
  wordBreak: "break-all",
});

const swPathInputStyle: CSSProperties = {
  flex: 1,
  minWidth: 160,
  padding: "6px 8px",
  borderRadius: 8,
  border: "1px solid #c9d2de",
  font: "12px Consolas, Menlo, monospace",
  color: "#303133",
};

const treePanelStyle: CSSProperties = {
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

const treeTabRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
};

const treeTabBtnStyle = (active: boolean): CSSProperties => ({
  padding: "3px 10px",
  borderRadius: 6,
  border: "1px solid " + (active ? "#2563eb" : "#c9d2de"),
  background: active ? "#2563eb" : "#fff",
  color: active ? "#fff" : "#303133",
  font: "inherit",
  fontSize: 12,
  cursor: "pointer",
});

const treeListStyle: CSSProperties = {
  overflowY: "auto",
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  gap: 4,
};

const treeItemStyle: CSSProperties = {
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

const treeItemSelectedStyle: CSSProperties = {
  ...treeItemStyle,
  borderColor: "#2563eb",
  background: "#e8f0fe",
};

const treeItemNameStyle: CSSProperties = {
  fontWeight: 600,
  fontSize: 12.5,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const treeItemTypeStyle: CSSProperties = {
  marginLeft: "auto",
  flexShrink: 0,
  fontSize: 10.5,
  color: "#909399",
};

const codePreStyle: CSSProperties = {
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

// —— 特征参数编辑面板 ——

const editPanelStyle: CSSProperties = {
  borderTop: "1px solid #e5eaf1",
  paddingTop: 6,
  display: "flex",
  flexDirection: "column",
  gap: 6,
};

const editRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  flexWrap: "wrap",
};

const editLabelStyle: CSSProperties = {
  fontSize: 11,
  color: "#6b7280",
};

const editHintStyle: CSSProperties = {
  fontSize: 11,
  color: "#909399",
};

const panelTitleStyle: CSSProperties = {
  fontWeight: 700,
  fontSize: 13,
  display: "flex",
  alignItems: "center",
  gap: 8,
};

const renameInputStyle: CSSProperties = {
  flex: 1,
  minWidth: 100,
  padding: "4px 8px",
  borderRadius: 7,
  border: "1px solid #c9d2de",
  font: "inherit",
  fontSize: 12,
  color: "#303133",
};

/** 选中特征的操作面板：重命名 + 数值直接标在 3D 模型上（点橙色标注改值）；删除在选中面的底栏里 */
function FeatureEditPanel(props: {
  feat: Feudal3dFeatureInfo;
  onRename: (name: string) => void;
  onDir: (dir: 1 | -1) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const f = props.feat;
  const isBox = f.type === "box";
  const [nameDraft, setNameDraft] = useState(f.name);
  return (
    <div style={editPanelStyle}>
      <div style={panelTitleStyle}>
        编辑 {f.name}
        <span style={{ fontWeight: 400, color: "#909399" }}>
          {isBox ? "基体" : f.type === "fillet" ? "圆角" : "拉伸"}
        </span>
        <button
          type="button"
          style={{ ...treeTabBtnStyle(false), fontSize: 11 }}
          title="取消选中该特征"
          onClick={props.onClose}
        >
          关闭
        </button>
      </div>

      <div style={editRowStyle}>
        <span style={editLabelStyle}>名称</span>
        <input
          type="text"
          style={renameInputStyle}
          value={nameDraft}
          title="修改特征名（同步更新特征树 / 代码视图 / 导出 SolidWorks）"
          onChange={(e) => setNameDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") props.onRename(nameDraft);
          }}
        />
        <button
          type="button"
          style={{ ...treeTabBtnStyle(false), fontSize: 11 }}
          title="应用新名称"
          onClick={() => props.onRename(nameDraft)}
        >
          改名
        </button>
      </div>

      <div style={editHintStyle}>点击 3D 模型上的橙色尺寸标注即可直接修改数值</div>

      {f.type === "extrude" ? (
        <div style={editRowStyle}>
          <span style={editLabelStyle}>拉伸方向</span>
          <button
            type="button"
            style={segBtnStyle(f.extrude?.direction !== "向内")}
            title="沿草图面法线向外拉伸"
            onClick={() => props.onDir(1)}
          >
            向外
          </button>
          <button
            type="button"
            style={segBtnStyle(f.extrude?.direction === "向内")}
            title="向草图面内侧拉伸"
            onClick={() => props.onDir(-1)}
          >
            向内
          </button>
        </div>
      ) : null}

      {f.type === "fillet" ? (
        <>
          <div style={editHintStyle}>宿主：{f.hostName}</div>
          <div style={editRowStyle}>
            <button
              type="button"
              style={delBtnStyle}
              title="删除该圆角"
              onClick={() => {
                if (!window.confirm(`删除 ${f.name}？宿主几何将按剩余圆角重建。`)) return;
                props.onDelete();
              }}
            >
              删除圆角
            </button>
            <span style={editHintStyle}>删除后宿主几何按剩余圆角重建</span>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** 特征树条目的摘要文字 */
function featureSummary(f: Feudal3dFeatureInfo): string {  if (f.type === "fillet") return `倒圆角 r=${f.radius} · 宿主 ${f.hostName}`;
  if (f.type === "box") {
    return f.size ? `基体长方体 ${f.size.join(" × ")}` : "基体";
  }
  const parts: string[] = [];
  const s = f.sketch;
  if (s?.kind === "rect") parts.push(`矩形草图 ${s.width} × ${s.height}`);
  else if (s?.kind === "tube") parts.push(`方管草图 ${s.width} × ${s.height} · 壁厚 ${s.wall}`);
  else if (s?.kind === "circle") parts.push(`圆形草图 ⌀${s.diameter}`);
  else if (s?.kind === "polygon") parts.push(`多边形草图 ${s.points.length} 点`);
  if (s && f.sketchOn) parts.push(`画于 ${f.sketchOn.host}`);
  if (f.extrude) parts.push(`拉伸 ${f.extrude.depth} ${f.extrude.direction}`);
  return parts.join(" · ");
}

const toolbarStyle: CSSProperties = {
  position: "absolute",
  right: 12,
  top: "50%",
  transform: "translateY(-50%)",
  display: "flex",
  flexDirection: "column",
  gap: 8,
  zIndex: 5,
};

const toolBtnBase: CSSProperties = {
  width: 48,
  height: 48,
  borderRadius: 10,
  border: "1px solid #c9d2de",
  background: "rgba(255,255,255,0.95)",
  color: "#303133",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 1,
  padding: 0,
  font: "inherit",
  cursor: "pointer",
  boxShadow: "0 1px 6px rgba(31,41,55,0.12)",
  touchAction: "none",
  userSelect: "none",
  WebkitUserSelect: "none",
};

const toolBtnLabelStyle: CSSProperties = {
  fontSize: 10,
  lineHeight: 1.1,
};

const bottomBarStyle: CSSProperties = {
  position: "absolute",
  left: "50%",
  bottom: 14,
  transform: "translateX(-50%)",
  maxWidth: "min(94%, 780px)",
  display: "flex",
  alignItems: "center",
  gap: 10,
  flexWrap: "wrap",
  justifyContent: "center",
  background: "rgba(255,255,255,0.95)",
  border: "1px solid #d9dfe8",
  borderRadius: 12,
  padding: "10px 14px",
  boxShadow: "0 2px 12px rgba(31,41,55,0.12)",
  fontSize: 13,
  zIndex: 5,
};

const btnStyle: CSSProperties = {
  padding: "8px 16px",
  borderRadius: 8,
  border: "1px solid #c9d2de",
  background: "#fff",
  color: "#303133",
  font: "inherit",
  fontSize: 13,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const delBtnStyle: CSSProperties = {
  ...btnStyle,
  padding: "5px 12px",
  borderColor: "#dc2626",
  color: "#dc2626",
  fontWeight: 600,
};

const primaryBtnStyle: CSSProperties = {
  ...btnStyle,
  background: "#2563eb",
  borderColor: "#2563eb",
  color: "#fff",
  fontWeight: 600,
};

const disabledBtnStyle: CSSProperties = {
  opacity: 0.5,
  cursor: "not-allowed",
};

/** 顶部卡片的精简小按钮：路径行 / 日志入口 */
const miniBtnStyle: CSSProperties = {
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

const miniPrimaryBtnStyle: CSSProperties = {
  ...miniBtnStyle,
  background: "#2563eb",
  borderColor: "#2563eb",
  color: "#fff",
  fontWeight: 600,
};

const depthInputStyle: CSSProperties = {
  width: 72,
  padding: "7px 8px",
  borderRadius: 8,
  border: "1px solid #c9d2de",
  font: "inherit",
  fontSize: 13,
  textAlign: "right",
};

const segBtnStyle = (active: boolean): CSSProperties => ({
  ...btnStyle,
  padding: "7px 12px",
  ...(active ? { background: "#2563eb", borderColor: "#2563eb", color: "#fff", fontWeight: 600 } : null),
});

function IconFit() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M4 4h6v2H6v4H4V4zm10 0h6v6h-2V6h-4V4zM4 14h2v4h4v2H4v-6zm16 0v6h-6v-2h4v-4h2z" />
      <rect x="10.2" y="10.2" width="3.6" height="3.6" />
    </svg>
  );
}

function modeHint(st: Feudal3dState): string {
  if (st.mode === "select" && st.selectedPlaneName) {
    return `已选中 ${st.selectedPlaneName}：直接进入草图拉伸，模型为空也能开始建模`;
  }
  if (st.mode === "select" && st.solidCount === 0) {
    return "模型已空：点「上视」基准面画草图重新开始，或用「重置模型」恢复基座";
  }
  if (st.mode === "select" && st.selectedFeatureId != null) {
    return "已选中特征（橙色高亮）：点击 3D 模型上的橙色尺寸标注直接修改数值；拉伸方向在左侧面板";
  }
  if (st.mode === "edgeFillet") {
    return st.edgeFilletPicked
      ? "已选边线（橙色）：调整圆角半径看绿色预览，点「确认倒圆角」生效"
      : "倒圆角：点选一条亮蓝色边线（只支持平行于拉伸方向的侧边）";
  }
  if (st.mode === "sketch") {
    if (st.tool === "rect") {
      return "矩形：在面上按住拖动画出矩形，松开自动生成宽/高与距面左下角位置标注（点击标注可改数值/位置）";
    }
    if (st.tool === "circle") {
      return "圆形：按住从圆心拖出半径，松开自动生成直径与圆心距面左下角位置标注（点击标注可改数值/位置）";
    }
    if (st.tool === "tube") {
      return "方管：按住拖出外框截面，底栏设壁厚，拉伸即成空心管；生成即带内外圆角（内角默认 R1，外角 = R内 + 壁厚），可在倒圆角面板修改";
    }
    return "草图模式：在所选面上拖动一笔画出轮廓，或点按逐个添加角点（点在起点附近自动闭合）";
  }
  if (st.mode === "extrude") {
    return "拉伸预览：调整深度与方向，确认后生成实体；点击尺寸标注可直接修改数值";
  }
  return st.hasSelection
    ? "已选中面（橙色高亮）：可进入草图、倒圆角、编辑特征，或直接删除该特征"
    : "点按选择一个面 → 画草图 → 拉伸；「上视」为草图基准面，点特征树条目可选中特征改尺寸";
}

export default function Feudal3dPage() {
  const [exactOpen, setExactOpen] = useState(false);
  const [assemblyOpen, setAssemblyOpen] = useState(false);
  const [pendingPart, setPendingPart] = useState<Feudal3dPartHandoff | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<Feudal3dEngine | null>(null);
  const [st, setSt] = useState<Feudal3dState>(initialState);
  const [treeOpen, setTreeOpen] = useState(true);
  const [treeTab, setTreeTab] = useState<"tree" | "code">("tree");
  const [copied, setCopied] = useState(false);
  const [swBusy, setSwBusy] = useState(false);
  const [swResult, setSwResult] = useState<{ ok: boolean; text: string; detail?: string } | null>(
    null,
  );
  const [swPath, setSwPath] = useState(() => defaultSwDocumentPath());
  const [showLog, setShowLog] = useState(false);
  const logRecords = useSyncExternalStore(subscribeFeudal3dLog, getFeudal3dLog);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const engine = new Feudal3dEngine(host, setSt);
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const eng = () => engineRef.current;

  // 装配页反向建模的零件 → 载入特征树，保存路径预填为零件名
  useEffect(() => {
    if (!pendingPart) return;
    const engine = engineRef.current;
    if (!engine) return;
    engine.loadFeatures(pendingPart.features);
    const stamp = defaultSwDocumentPath().match(/F3D-(\d+-\d+)/)?.[1] ?? "";
    const safeName = pendingPart.name.replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 40) || "零件";
    setSwPath(`C:\\my_data\\feudal3d_models\\F3D-${safeName}-${stamp}.sldprt`);
    setPendingPart(null);
  }, [pendingPart]);

  // 当前选中待编辑的特征（随特征树快照刷新，删除后自动消失）
  const selFeat =
    st.selectedFeatureId != null
      ? (st.features.find((f) => f.id === st.selectedFeatureId) ?? null)
      : null;
  // 选中面所属的可编辑宿主特征（box/extrude），供底部「编辑特征」按钮
  const faceFeatureId = st.hasSelection ? (eng()?.featureIdOfSelectedFace() ?? null) : null;

  // 代码视图：特征树变化或切到代码页时重新生成
  const featureCode = useMemo(
    () => (treeTab === "code" ? (engineRef.current?.getFeatureTreeCode() ?? "") : ""),
    [treeTab, st.featureVersion],
  );

  const copyFeatureCode = async () => {
    const text = engineRef.current?.getFeatureTreeCode() ?? "";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  /** 把当前特征树发到 SolidWorks：新建零件 → 基准面+草图+拉伸 → 保存并核对包围盒 */
  const generateInSolidWorks = async () => {
    if (swBusy) return;
    setSwBusy(true);
    setSwResult({ ok: true, text: "正在生成…" });
    try {
      const msg = await buildInSolidWorks(st.features, swPath.trim());
      setSwResult({ ok: true, text: `✓ ${msg.text}`, detail: msg.detail });
    } catch (err) {
      setSwResult({ ok: false, text: `✕ ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setSwBusy(false);
    }
  };

  /** 底栏删除：删除所选面归属的特征（box/extrude），带确认 */
  const deleteFaceFeature = (fid: number) => {
    const feat = st.features.find((f) => f.id === fid);
    if (!feat) return;
    const isLastSolid = st.features.filter((f) => f.type !== "fillet").length <= 1;
    const msg = isLastSolid
      ? `删除 ${feat.name}？模型将没有任何实体，之后可在上视基准面上重新画草图，或用「重置模型」恢复基座。`
      : `删除 ${feat.name}？其上的圆角特征将一并删除。`;
    if (!window.confirm(msg)) return;
    eng()?.deleteFeature(fid);
  };

  return (
    <div style={pageStyle}>
      {exactOpen && <Feudal3dExactWorkspace onClose={() => setExactOpen(false)} />}
      {assemblyOpen && (
        <Feudal3dAssembly
          onClose={() => setAssemblyOpen(false)}
          onOpenPart={(part) => {
            setAssemblyOpen(false);
            setPendingPart(part);
          }}
        />
      )}
      <div ref={hostRef} style={hostStyle} />

      {/* 左上：状态提示 + 特征树 */}
      <div style={hintChipStyle}>
        <div style={cardStyle}>
          <div style={titleStyle}>
            Feudal3D
            <button type="button" style={miniBtnStyle} onClick={() => setExactOpen(true)}>精确实体编辑</button>
            <button type="button" style={miniBtnStyle} onClick={() => setAssemblyOpen(true)}>装配</button>
            <span style={modeBadgeStyle(st.mode)}>
              {st.mode === "select"
                ? "选择面"
                : st.mode === "sketch"
                  ? "草图"
                  : st.mode === "extrude"
                    ? "拉伸"
                    : "倒圆角"}
            </span>
            <span style={{ fontWeight: 400, color: "#6b7280" }}>实体 ×{st.solidCount}</span>
            <span style={{ flex: 1 }} />
            <button
              type="button"
              style={miniBtnStyle}
              title="建模操作与生成到 SolidWorks 的结果日志"
              onClick={() => setShowLog(true)}
            >
              日志{logRecords.length > 0 ? ` ${logRecords.length}` : ""}
            </button>
          </div>
          <div style={{ marginTop: 4, color: "#4b5563" }}>{modeHint(st)}</div>
          {st.message ? <div style={msgStyle}>{st.message}</div> : null}
          {st.mode === "select" ? (
            <>
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginTop: 8 }}>
                <input
                  type="text"
                  style={{ ...swPathInputStyle, minWidth: 140, fontSize: 11 }}
                  title="新零件保存路径（.sldprt，已存在会被拒绝以防覆盖）"
                  value={swPath}
                  onChange={(e) => setSwPath(e.target.value)}
                  placeholder="C:\my_data\feudal3d_models\F3D-xxxx.sldprt"
                />
                <button
                  type="button"
                  style={miniPrimaryBtnStyle}
                  disabled={swBusy}
                  title="在 SolidWorks 里新建零件，按特征树生成相同模型并保存；结果记入日志"
                  onClick={() => void generateInSolidWorks()}
                >
                  {swBusy ? "生成中…" : "生成SW"}
                </button>
                <button
                  type="button"
                  style={miniBtnStyle}
                  title="撤销最近一次拉伸"
                  onClick={() => eng()?.undo()}
                >
                  撤销
                </button>
                <button
                  type="button"
                  style={miniBtnStyle}
                  title="删除全部实体，只留基座"
                  onClick={() => eng()?.resetAll()}
                >
                  重置
                </button>
              </div>
              {swResult ? (
                <div
                  style={{ ...swResultStyle(swResult.ok), marginTop: 6, cursor: "pointer", fontWeight: 500 }}
                  title={`${swResult.detail ?? swResult.text}\n点击打开日志看详情`}
                  onClick={() => setShowLog(true)}
                >
                  {swResult.ok ? "✓ " : "✕ "}
                  {swResult.text}
                  <span style={{ color: "#909399", fontWeight: 400 }}> · 详情</span>
                </div>
              ) : null}
            </>
          ) : null}
        </div>

        {treeOpen ? (
          <div style={treePanelStyle}>
            <div style={treeTabRowStyle}>
              <span style={{ fontWeight: 700, fontSize: 13 }}>特征树</span>
              <button
                type="button"
                style={treeTabBtnStyle(treeTab === "tree")}
                onClick={() => setTreeTab("tree")}
              >
                树形
              </button>
              <button
                type="button"
                style={treeTabBtnStyle(treeTab === "code")}
                title="结构化代码（带 3D 包围盒坐标），方便 AI 阅读"
                onClick={() => setTreeTab("code")}
              >
                代码
              </button>
              <span style={{ flex: 1 }} />
              {treeTab === "code" ? (
                <button
                  type="button"
                  style={{ ...treeTabBtnStyle(false), fontSize: 11 }}
                  onClick={() => void copyFeatureCode()}
                >
                  {copied ? "已复制 ✓" : "复制"}
                </button>
              ) : null}
              <button
                type="button"
                style={{ ...treeTabBtnStyle(false), fontSize: 11 }}
                title="收起特征树"
                onClick={() => setTreeOpen(false)}
              >
                收起
              </button>
            </div>

            {treeTab === "tree" ? (
              <div style={treeListStyle}>
                {st.features.length === 0 ? (
                  <div style={{ fontSize: 12, color: "#909399", padding: "4px 2px" }}>
                    暂无特征（拉伸后会出现在这里）
                  </div>
                ) : null}
                {st.features.map((f) => {
                  const selected = st.selectedFeatureId === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      style={selected ? treeItemSelectedStyle : treeItemStyle}
                      title={`${featureSummary(f)}\nbbox [${f.bbox.min.join(", ")}] → [${f.bbox.max.join(", ")}]\n点击选中特征：3D 模型上标出尺寸，点标注可直接改值`}
                      onClick={() => eng()?.selectFeature(f.id)}
                    >
                      <span style={treeItemNameStyle}>{f.name}</span>
                      <span style={treeItemTypeStyle}>
                        {f.type === "box" ? "基体" : f.type === "fillet" ? "圆角" : "拉伸"}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <pre style={codePreStyle}>{featureCode || "// 暂无特征"}</pre>
            )}

            {selFeat && treeTab === "tree" ? (
              <FeatureEditPanel
                key={selFeat.id}
                feat={selFeat}
                onRename={(name) => eng()?.renameFeature(selFeat.id, name)}
                onDir={(dir) => eng()?.setExtrudeDir(selFeat.id, dir)}
                onDelete={() => eng()?.deleteFeature(selFeat.id)}
                onClose={() => eng()?.clearFeatureSelection()}
              />
            ) : null}
          </div>
        ) : (
          <div style={{ pointerEvents: "auto" }}>
            <button
              type="button"
              style={btnStyle}
              title="展开特征树"
              onClick={() => setTreeOpen(true)}
            >
              特征树（{st.features.length}）
            </button>
          </div>
        )}
      </div>

      {/* 右侧：适应窗口 */}
      <div style={toolbarStyle}>
        <button type="button" style={toolBtnBase} title="适应窗口" onClick={() => eng()?.fitView()}>
          <IconFit />
          <span style={toolBtnLabelStyle}>适应窗口</span>
        </button>
      </div>

      {/* 底部：随模式变化的操作面板 */}
      {st.mode === "select" && (st.hasSelection || st.selectedPlaneName) ? (
        <div style={bottomBarStyle}>
          {st.selectedPlaneName ? (
            <>
              <span>
                已选中 <b>{st.selectedPlaneName}</b>
              </span>
              <button type="button" style={primaryBtnStyle} onClick={() => eng()?.enterSketch()}>
                进入草图
              </button>
              <button type="button" style={btnStyle} onClick={() => eng()?.clearSelection()}>
                取消选择
              </button>
            </>
          ) : (
            <>
              <span>已选中一个面</span>
              <button type="button" style={primaryBtnStyle} onClick={() => eng()?.enterSketch()}>
                进入草图
              </button>
              <button
                type="button"
                style={btnStyle}
                title="点选这个面上一条平行于拉伸方向的边线，设半径倒圆角"
                onClick={() => eng()?.enterEdgeFillet()}
              >
                倒圆角
              </button>
              {faceFeatureId != null ? (
                <button
                  type="button"
                  style={btnStyle}
                  title="选中该面所属特征：3D 模型上标出尺寸，点标注改值"
                  onClick={() => eng()?.selectFeature(faceFeatureId)}
                >
                  编辑特征
                </button>
              ) : null}
              {faceFeatureId != null ? (
                <button
                  type="button"
                  style={delBtnStyle}
                  title="删除这个面所属的特征（其上的圆角一并删除）"
                  onClick={() => deleteFaceFeature(faceFeatureId)}
                >
                  删除特征
                </button>
              ) : null}
              <button type="button" style={btnStyle} onClick={() => eng()?.clearSelection()}>
                取消选择
              </button>
            </>
          )}
        </div>
      ) : null}

      {st.mode === "sketch" ? (
        <div style={bottomBarStyle}>
          <div style={{ display: "flex", gap: 6 }}>
            {(
              [
                ["free", "自由绘制"],
                ["rect", "矩形"],
                ["circle", "圆形"],
                ["tube", "方管"],
              ] as [Feudal3dTool, string][]
            ).map(([tool, label]) => (
              <button
                key={tool}
                type="button"
                style={segBtnStyle(st.tool === tool)}
                onClick={() => eng()?.setTool(tool)}
              >
                {label}
              </button>
            ))}
          </div>
          {st.tool === "tube" ? (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={editLabelStyle}>壁厚</span>
              <button
                type="button"
                style={{ ...btnStyle, padding: "5px 10px" }}
                title="壁厚 -1"
                onClick={() => eng()?.setTubeWall(st.tubeWall - 1)}
              >
                −
              </button>
              <input
                type="number"
                style={{ ...depthInputStyle, width: 60 }}
                value={Math.round(st.tubeWall * 10) / 10}
                min={0.5}
                step={1}
                onChange={(e) => eng()?.setTubeWall(Number(e.target.value))}
              />
              <button
                type="button"
                style={{ ...btnStyle, padding: "5px 10px" }}
                title="壁厚 +1"
                onClick={() => eng()?.setTubeWall(st.tubeWall + 1)}
              >
                ＋
              </button>
            </div>
          ) : null}
          {st.tool === "free" ? (
            <span>
              轮廓顶点：{st.sketchPoints}
              {st.sketchPoints < 3 ? "（至少 3 个）" : ""}
            </span>
          ) : null}
          <button
            type="button"
            style={
              st.sketchPoints < 3
                ? { ...primaryBtnStyle, ...disabledBtnStyle }
                : primaryBtnStyle
            }
            disabled={st.sketchPoints < 3}
            onClick={() => eng()?.finishSketch()}
          >
            完成轮廓
          </button>
          <button type="button" style={btnStyle} onClick={() => eng()?.clearSketch()}>
            清空重画
          </button>
          <button type="button" style={btnStyle} onClick={() => eng()?.cancelSketch()}>
            退出草图
          </button>
        </div>
      ) : null}

      {st.mode === "extrude" ? (
        <div style={bottomBarStyle}>
          <span>拉伸深度</span>
          <button
            type="button"
            style={{ ...btnStyle, padding: "7px 12px" }}
            title="深度 -5"
            onClick={() => eng()?.setDepth(st.depth - 5)}
          >
            −
          </button>
          <input
            type="number"
            style={depthInputStyle}
            value={Math.round(st.depth * 10) / 10}
            min={0.5}
            step={1}
            onChange={(e) => eng()?.setDepth(Number(e.target.value))}
          />
          <button
            type="button"
            style={{ ...btnStyle, padding: "7px 12px" }}
            title="深度 +5"
            onClick={() => eng()?.setDepth(st.depth + 5)}
          >
            ＋
          </button>
          <input
            type="range"
            style={{ width: 150 }}
            min={1}
            max={200}
            step={1}
            value={Math.min(200, st.depth)}
            onChange={(e) => eng()?.setDepth(Number(e.target.value))}
          />
          <button
            type="button"
            style={segBtnStyle(st.dir === 1)}
            title="沿面法线向外拉伸"
            onClick={() => eng()?.setDir(1)}
          >
            向外
          </button>
          <button
            type="button"
            style={segBtnStyle(st.dir === -1)}
            title="向面内侧拉伸"
            onClick={() => eng()?.setDir(-1)}
          >
            向内
          </button>
          {st.primKind === "tube" ? (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={editLabelStyle}>壁厚</span>
              <input
                type="number"
                style={{ ...depthInputStyle, width: 60 }}
                value={Math.round(st.tubeWall * 10) / 10}
                min={0.5}
                step={1}
                onChange={(e) => eng()?.setTubeWall(Number(e.target.value))}
              />
            </div>
          ) : null}
          <button type="button" style={btnStyle} onClick={() => eng()?.backToSketch()}>
            返回草图
          </button>
          <button type="button" style={primaryBtnStyle} onClick={() => eng()?.confirmExtrude()}>
            生成实体
          </button>
        </div>
      ) : null}

      {st.mode === "edgeFillet" ? (
        <div style={bottomBarStyle}>
          <span>{st.edgeFilletPicked ? "已选边线" : "点选一条亮蓝色边线"}</span>
          <span>半径</span>
          <button
            type="button"
            style={{ ...btnStyle, padding: "7px 12px" }}
            title="半径 -1"
            onClick={() => eng()?.setFilletRadius(st.filletRadius - 1)}
          >
            −
          </button>
          <input
            type="number"
            style={depthInputStyle}
            value={Math.round(st.filletRadius * 10) / 10}
            min={0.2}
            step={1}
            onChange={(e) => eng()?.setFilletRadius(Number(e.target.value))}
          />
          <button
            type="button"
            style={{ ...btnStyle, padding: "7px 12px" }}
            title="半径 +1"
            onClick={() => eng()?.setFilletRadius(st.filletRadius + 1)}
          >
            ＋
          </button>
          <button type="button" style={btnStyle} onClick={() => eng()?.exitEdgeFillet()}>
            取消
          </button>
          <button
            type="button"
            style={st.edgeFilletPicked ? primaryBtnStyle : { ...primaryBtnStyle, ...disabledBtnStyle }}
            disabled={!st.edgeFilletPicked}
            onClick={() => eng()?.confirmEdgeFillet()}
          >
            确认倒圆角
          </button>
        </div>
      ) : null}

      {/* 日志页：按钮打开，全页覆盖建模视图 */}
      {showLog ? <Feudal3dLogView onClose={() => setShowLog(false)} /> : null}
    </div>
  );
}
