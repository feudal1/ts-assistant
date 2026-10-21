import {hintChipStyle,cardStyle,msgStyle,treePanelStyle,treeTabRowStyle,treeTabBtnStyle,treeListStyle,treeItemStyle,treeItemSelectedStyle,treeItemNameStyle,treeItemTypeStyle,codePreStyle,miniBtnStyle,miniPrimaryBtnStyle,sketchBarGroupStyle,sketchBarGroupLabelStyle,sketchBarPanelStyle} from "./feudal3dPanelStyles";
import Feudal3dNativePartEditor from "./Feudal3dNativePartEditor";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { Feudal3dEngine, type Feudal3dFeatureInfo, type Feudal3dState, type Feudal3dTool } from "./feudal3dEngine";

import { Feudal3dGamepadMenuOverlay, Feudal3dGamepadRadialOverlay, registerFeudal3dGamepadBack, registerFeudal3dGamepadMenu, setFeudal3dGamepadMenuStatus, toggleFeudal3dGamepadLtMenu, type Feudal3dGamepadMenuAction } from "./feudal3dGamepad";
import { buildInSolidWorks, defaultSwDocumentPath } from "./feudal3dSwBuild";
import Feudal3dHarnessReference from "./Feudal3dHarnessReference";
import Feudal3dLogView from "./Feudal3dLogView";
import Feudal3dDrawingPanel from "./Feudal3dDrawingPanel";
import Feudal3dStepPreview from "./Feudal3dStepPreview";
import Feudal3dRegionScreenshot from "./Feudal3dRegionScreenshot";
import Feudal3dAssembly, { type AssemblySnapshot, type Feudal3dPartHandoff } from "./Feudal3dAssembly";
import { Feudal3dStandaloneView } from "./endfield/Feudal3dStandaloneView";
import { clearFeudal3dMeshHandoff, FEUDAL3D_EDIT_EVENT, peekFeudal3dMesh, takeFeudal3dEdit, type Feudal3dEditRequest } from "./endfield/showInFeudal3d";
import { getFeudal3dLog, subscribeFeudal3dLog, appendFeudal3dLog, copyFeudal3dText, feudal3dPartNameOf } from "./feudal3dLog";
import { FEUDAL3D_VIEW_EVENT, setAgentPageState, type Feudal3dView } from "./agentPageApi";
import { FEUDAL3D_DEMO_DOCUMENT, feudal3dAssemblyOpenApiUrl, loadLastFeudal3dDocument, saveLastFeudal3dDocument } from "./feudal3dDocument";
import { onDocChanged } from "./docBus";
import { sheetKFactor } from "./feudal3dSheet";
import {
  Feudal3dReferencePanel,
  MODEL_REF_SITES,
  initialModelRefSiteId,
  openRefSitePopup,
} from "./Feudal3dReferencePanel";
import Feudal3dDailyPracticePanel from "./Feudal3dDailyPracticePanel";
import {
  buildFeudal3dClipboardProject,
  copyFeudal3dModelText,
  encodeFeudal3dClipboard,
  feudal3dClipboardFileStem,
  parseFeudal3dClipboard,
  projectForClipboard,
  readFeudal3dClipboardText,
  shrinkImageDataUrl,
  thumbnailFromProject,
  type Feudal3dClipboardProject,
} from "./feudal3dClipboard";
import { savePastedFeudal3dProject, setFeudal3dProjectFilePath } from "./feudal3dProjectFile";

/**
 * Feudal3D：自研三维建模页（面向平板触摸操作）。
 * 建模流程：点选面（或「上视」原点基准面）→ 面上画草图（自由绘制 / 矩形 / 圆形 / 六角形）→ 拉伸成体。
 * 矩形/圆形自动生成尺寸标注与放置位置标注（距面左下角），点击标注可直接改数值/位置。
 * 选中侧面可进入倒圆角：点选平行于拉伸方向的边线，设半径生成圆角（可撤销）。
 * 测量：点选两个平面，显示沿法向的垂直距离（须平行）。
 * 特征编辑：单击实体面只选中（底栏给删除/透明操作）；双击实体面进入草图；修改特征草图走特征树点选。
 * 草图模式左上角「更多」旁有「退出草图」键（Esc 同效）。
 * 名称在编辑面板里改；删除在选中面的底栏里（圆角在树面板删）。
 * 左侧特征树：树形视图（一行一个特征，悬停看详情）+ AI 可读的代码视图。
 * 日志：建模操作与「生成到 SolidWorks」结果单独一页，左上「日志」按钮打开。
 * 右侧竖排视图按钮：适应窗口（保持视角，把模型整体适配到视口）。
 */

const initialState: Feudal3dState = {
  mode: "select",
  workspace: "solid",
  partName: "",
  ortho: true,
  thickness: 2,
  kFactor: 0.5,
  bendAngle: 90,
  flangeLength: 40,
  innerRadius: 2,
  sheetFlat: false,
  hasSheetBase: false,
  hasSelection: false,
  sketchPoints: 0,
  tool: "free",
  primKind: "none",
  depth: 20,
  dir: 1,
  tubeWall: 4,
  sprocketTeeth: 11,
  solidCount: 0,
  solidSizes: [],
  filletRadius: 1,
  edgeFilletPicked: false,
  features: [],
  featureVersion: 0,
  selectedFeatureId: null,
  patternPick: false,
  selectedPlaneName: null,
  message: "",
  messageSeq: 0,
  sketchIntent: "",
  sketchLocked: false,
  pendingSketch: false,
  pendingDepth: null,
  sketchSelCount: 0,
  sketchLineSelCount: 0,
  measureCount: 0,
  measureDistance: null,
  moveMode: false,
  moveSnapHasBase: false,
  moveSnapActive: false,
  moveSnapLabel: "",
  selectedGhost: false,
  ghostCount: 0,
};

/** 外层横排：左建模区 + 右侧参考面板（懒石网），面板关闭时与原来单栏一致 */
const pageRowStyle: CSSProperties = {
  display: "flex",
  flex: 1,
  minHeight: 0,
  width: "100%",
  overflow: "hidden",
};

const pageStyle: CSSProperties = {
  position: "relative",
  flex: 1,
  minHeight: 0,
  minWidth: 0,
  overflow: "hidden",
  background: "#f2f4f8",
};

const hostStyle: CSSProperties = {
  position: "absolute",
  inset: 0,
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

/** 「更多」下拉底样式；实际 top/left 用 fixed 避开页面 overflow:hidden 裁切 */
const topMoreMenuStyle: CSSProperties = {
  position: "fixed",
  zIndex: 1200,
  display: "flex",
  flexDirection: "column",
  gap: 4,
  minWidth: 176,
  width: "max-content",
  maxWidth: "min(240px, calc(100vw - 24px))",
  padding: 8,
  background: "#fff",
  border: "1px solid #d9dfe8",
  borderRadius: 10,
  boxShadow: "0 8px 24px rgba(31,41,55,0.14)",
  boxSizing: "border-box",
  overflow: "visible",
};
const topMoreItemStyle: CSSProperties = {
  ...miniBtnStyle,
  display: "block",
  width: "100%",
  boxSizing: "border-box",
  textAlign: "left",
};
const topMoreItemPrimaryStyle: CSSProperties = {
  ...miniPrimaryBtnStyle,
  display: "block",
  width: "100%",
  boxSizing: "border-box",
  textAlign: "left",
};
const menuSectionStyle: CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  color: "#86909c",
  padding: "6px 4px 0",
};
/** 「更多」菜单里的二级子菜单组（缩进 + 左竖线） */
const moreSubGroupStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  padding: "2px 0 4px 8px",
  borderLeft: "2px solid #e5e7eb",
  margin: "0 0 2px 4px",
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
  onFlange?: (patch: { length?: number; angleDeg?: number; radius?: number; reverse?: boolean }) => void;
  onSheetFeature?: (patch: {radius?:number;diameter?:number;count?:number;spacing?:number;direction?:number[];seedFeatureId?:number}) => void;
  onFit?: () => void;
  onPickPatternSeed?: () => void;
  features?: Feudal3dFeatureInfo[];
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
          {isBox ? "基体" : featureTypeLabel(f)}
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

      <div style={editHintStyle}>{f.sheetFeature ? (f.sheetFeature.suppressed ? '原件中已压缩，当前不生成几何' : '橙色显示该特征对应区域；点模型对应面也可选中修改') : '点击 3D 模型上的橙色尺寸标注即可直接修改数值'}</div>
      <button type="button" style={{ ...treeTabBtnStyle(false), fontSize: 11, alignSelf: "flex-start" }} title="把视图对准该特征" onClick={props.onFit}>特征居中</button>
      {f.sheetFeature && !f.sheetFeature.suppressed ? <>
        {f.type==='fillet' ? <label>圆角半径 <input type="number" min={0.2} max={9.5} step={0.1} value={f.sheetFeature.radius} onChange={e=>props.onSheetFeature?.({radius:Number(e.target.value)})}/> mm</label> : null}
        {f.type==='cut' ? <div style={editHintStyle}>贯穿板厚 · {f.sheetFeature.holes?.length ?? 0} 个轮廓{f.sheetFeature.diameter!=null ? <label> · 孔径 <input type="number" min={0.2} max={19} step={0.1} value={f.sheetFeature.diameter} onChange={e=>props.onSheetFeature?.({diameter:Number(e.target.value)})}/> mm</label> : null}</div> : null}
        {f.type==='linearPattern' && f.sheetFeature.pattern ? <>
          <div style={editRowStyle}>
            <label>数量 <input style={{width:55}} type="number" min={1} max={100} step={1} value={f.sheetFeature.pattern.count} onChange={e=>props.onSheetFeature?.({count:Number(e.target.value)})}/></label>
            <label>间距 <input style={{width:75}} type="number" min={0.1} step={0.01} value={f.sheetFeature.pattern.spacing} onChange={e=>props.onSheetFeature?.({spacing:Number(e.target.value)})}/> mm</label>
          </div>
          <div style={editRowStyle}>
            <span style={editLabelStyle}>方向</span>
            {([
              [[-1, 0], "X-"],
              [[1, 0], "X+"],
              [[0, -1], "Y-"],
              [[0, 1], "Y+"],
            ] as const).map(([dir, label]) => (
              <button
                key={label}
                type="button"
                style={segBtnStyle(f.sheetFeature!.pattern!.direction[0] === dir[0] && f.sheetFeature!.pattern!.direction[1] === dir[1])}
                onClick={() => props.onSheetFeature?.({ direction: [...dir] })}
              >
                {label}
              </button>
            ))}
          </div>
          <div style={editHintStyle}>阵列对象（点选特征或模型面）</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {(props.features ?? []).filter((c) => (c.type === "edgeFlange" || c.type === "cut") && !c.sheetFeature?.suppressed).map((c) => {
              const p = f.sheetFeature!.pattern!;
              const selected = c.type === "cut"
                ? c.sheetFeature?.holes?.some((h) => h.regionId === p.seedRegionId && h.index === p.seedHoleIndex)
                : (c.sheetFeature?.regions?.[0] ?? c.id) === p.seedRegionId && p.seedHoleIndex == null;
              return (
                <button key={c.id} type="button" style={segBtnStyle(!!selected)} title={`阵列 ${c.name}`} onClick={() => props.onSheetFeature?.({seedFeatureId: c.id})}>{c.name}</button>
              );
            })}
            <button type="button" style={treeTabBtnStyle(false)} onClick={props.onPickPatternSeed}>点选对象</button>
          </div>
        </> : null}
      </> : null}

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

      {f.type === "edgeFlange" && f.sheetFlange ? (
        <>
          <div style={editHintStyle}>宿主：{f.sheetFlange.parentName}</div>
          <label><input type="checkbox" checked={!!f.sheetFlange.reverse} onChange={(e) => props.onFlange?.({ reverse: e.target.checked })} />反向</label>
          <div style={editRowStyle}>
            <span style={editLabelStyle}>长度</span>
            <input
              type="number"
              style={{ ...depthInputStyle, width: 64 }}
              value={f.sheetFlange.length}
              min={1}
              step={1}
              onChange={(e) => props.onFlange?.({ length: Number(e.target.value) })}
            />
            <span style={editLabelStyle}>折弯°</span>
            <input
              type="number"
              style={{ ...depthInputStyle, width: 64 }}
              value={f.sheetFlange.angleDeg}
              min={1}
              max={179}
              step={1}
              onChange={(e) => props.onFlange?.({ angleDeg: Number(e.target.value) })}
            />
            <span style={editLabelStyle}>内半径</span>
            <input
              type="number"
              style={{ ...depthInputStyle, width: 64 }}
              value={f.sheetFlange.radius}
              min={0.2}
              step={0.5}
              onChange={(e) => props.onFlange?.({ radius: Number(e.target.value) })}
            />
          </div>
        </>
      ) : null}

      {f.type === "fillet" && !f.sheetFeature ? (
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
function featureSummary(f: Feudal3dFeatureInfo): string {
  if(f.sheetFeature?.suppressed)return '原件中已压缩';
  if(f.type==='cutExtrude')return `切除 · 深 ${f.extrude?.depth ?? "?"} mm${f.sketchOn?` · 画于 ${f.sketchOn.host}`:''}`;
  if(f.type==='cut')return `切除 · ${f.sheetFeature?.holes?.length ?? 0} 个轮廓${f.sheetFeature?.diameter!=null?` · ⌀${f.sheetFeature.diameter}`:''}`;
  if(f.type==='linearPattern')return `线性阵列 · ${f.sheetFeature?.pattern?.count} 件 · 间距 ${f.sheetFeature?.pattern?.spacing} mm`;
  if (f.type === "fillet") return `倒圆角 r=${f.radius} · 宿主 ${f.hostName}`;
  if (f.type === "baseFlange") {
    const s = f.sketch;
    const t = f.thickness ?? f.extrude?.depth;
    if (s?.kind === "rect") return `基体法兰 ${s.width} × ${s.height} · t=${t}`;
    return `基体法兰 板厚 ${t ?? ""}`;
  }
  if (f.type === "edgeFlange" && f.sheetFlange) {
    return `边线法兰 L=${f.sheetFlange.length} · ${f.sheetFlange.angleDeg}° · R=${f.sheetFlange.radius}`;
  }
  if (f.type === "box") {
    return f.size ? `基体长方体 ${f.size.join(" × ")}` : "基体";
  }
  const parts: string[] = [];
  const s = f.sketch;
  if (s?.kind === "rect") parts.push(`矩形草图 ${s.width} × ${s.height}`);
  else if (s?.kind === "tube") parts.push(`方管草图 ${s.width} × ${s.height} · 壁厚 ${s.wall}`);
  else if (s?.kind === "circle") parts.push(`圆形草图 ⌀${s.diameter}`);
  else if (s?.kind === "hex") parts.push(`六角形草图 对边 ${s.acrossFlats}`);
  else if (s?.kind === "sprocket") parts.push(`链轮草图 ${s.teeth}齿 ⌀${s.tipDia}`);
  else if (s?.kind === "polygon") parts.push(`多边形草图 ${s.points.length} 点`);
  if (s && f.sketchOn) parts.push(`画于 ${f.sketchOn.host}`);
  if (f.extrude) parts.push(`拉伸 ${f.extrude.depth} ${f.extrude.direction}`);
  return parts.join(" · ");
}

function featureTypeLabel(f:Feudal3dFeatureInfo):string {
  if(f.sheetFeature?.suppressed)return '已压缩';
  return ({box:'基体',extrude:'拉伸',fillet:'圆角',baseFlange:'基体法兰',edgeFlange:'边线法兰',cut:'切除',linearPattern:'线性阵列',cutExtrude:'切除'})[f.type];
}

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




type SketchEngOps = {
  mirrorSketch: (line: "horizontal" | "vertical") => void;
  patternSketchLinear: (axis: "x" | "y", count: number, spacing: number) => void;
  patternSketchCircular: (count: number, around: "origin" | "center") => void;
} | null;

type SketchXformKind = "mirror" | "linear" | "circular";


/** 草图 LT/菜单栏「变换」：镜像与阵列始终登记，几何不足时 disabled 而非整组隐藏 */
function sketchTransformMenuActions(
  eng: () => {
    mirrorSketch: (line: "horizontal" | "vertical") => void;
    patternSketchLinear: (axis: "x" | "y", count: number, spacing: number) => void;
    patternSketchCircular: (count: number, around: "origin" | "center") => void;
  } | null,
  disabled = false,
): Feudal3dGamepadMenuAction[] {
  return [
    { id: "mirror-lr", label: "镜像左右", group: "镜像", disabled, run: () => eng()?.mirrorSketch("vertical") },
    { id: "mirror-ud", label: "镜像上下", group: "镜像", disabled, run: () => eng()?.mirrorSketch("horizontal") },
    { id: "pattern-x", label: "阵列 X", group: "线性阵列", disabled, run: () => eng()?.patternSketchLinear("x", 3, 40) },
    { id: "pattern-y", label: "阵列 Y", group: "线性阵列", disabled, run: () => eng()?.patternSketchLinear("y", 3, 40) },
    { id: "ring-origin", label: "绕原点阵列", group: "环形阵列", disabled, run: () => eng()?.patternSketchCircular(4, "origin") },
    { id: "ring-center", label: "绕中心阵列", group: "环形阵列", disabled, run: () => eng()?.patternSketchCircular(4, "center") },
  ];
}


/** L3 入口：镜像 / 线性阵列 / 环形阵列各自折叠，一次只展开一组 */
function SketchTransformEntries({
  active,
  onSelect,
}: {
  active: SketchXformKind | null;
  onSelect: (next: SketchXformKind | null) => void;
}) {
  const chip = (kind: SketchXformKind, label: string) => {
    const open = active === kind;
    return (
      <button
        key={kind}
        type="button"
        style={open ? miniPrimaryBtnStyle : miniBtnStyle}
        title={`${label}（展开轴/数量后应用）`}
        aria-expanded={open}
        onClick={() => onSelect(open ? null : kind)}
      >
        {label} {open ? "▴" : "▾"}
      </button>
    );
  };
  return (
    <div style={sketchBarGroupStyle} role="group" aria-label="变换">
      <span style={sketchBarGroupLabelStyle}>变换</span>
      {chip("mirror", "镜像")}
      {chip("linear", "线性阵列")}
      {chip("circular", "环形阵列")}
    </div>
  );
}

/** 仅渲染当前展开的那一组变换控件（避免三组参数同时铺开） */
function SketchXformPanel({ eng, kind }: { eng: SketchEngOps; kind: SketchXformKind }) {
  const [line, setLine] = useState<"horizontal" | "vertical">("vertical");
  const [axis, setAxis] = useState<"x" | "y">("x");
  const [count, setCount] = useState(3);
  const [spacing, setSpacing] = useState(40);
  const [ring, setRing] = useState(4);
  const [around, setAround] = useState<"origin" | "center">("origin");
  if (kind === "mirror") {
    return (
      <div style={sketchBarGroupStyle} role="group" aria-label="镜像选项">
        <button type="button" style={segBtnStyle(line === "vertical")} onClick={() => setLine("vertical")}>左右</button>
        <button type="button" style={segBtnStyle(line === "horizontal")} onClick={() => setLine("horizontal")}>上下</button>
        <button type="button" style={miniPrimaryBtnStyle} title="左右关于草图 X=0，上下关于 Y=0。轮廓压在轴上时改为贴着外边界镜像" onClick={() => eng?.mirrorSketch(line)}>应用镜像</button>
      </div>
    );
  }
  if (kind === "linear") {
    return (
      <div style={sketchBarGroupStyle} role="group" aria-label="线性阵列选项">
        <button type="button" style={segBtnStyle(axis === "x")} onClick={() => setAxis("x")}>X</button>
        <button type="button" style={segBtnStyle(axis === "y")} onClick={() => setAxis("y")}>Y</button>
        <input type="number" style={{ ...depthInputStyle, width: 52 }} min={2} max={40} step={1} value={count} aria-label="线性阵列数量" onChange={(e) => setCount(Number(e.target.value))} />
        <input type="number" style={{ ...depthInputStyle, width: 64 }} step={1} value={spacing} aria-label="线性阵列间距" onChange={(e) => setSpacing(Number(e.target.value))} />
        <button type="button" style={miniPrimaryBtnStyle} title="数量含原轮廓，间距为相邻间距（mm）" onClick={() => eng?.patternSketchLinear(axis, count, spacing)}>应用阵列</button>
      </div>
    );
  }
  return (
    <div style={sketchBarGroupStyle} role="group" aria-label="环形阵列选项">
      <input type="number" style={{ ...depthInputStyle, width: 52 }} min={2} max={36} step={1} value={ring} aria-label="环形阵列数量" onChange={(e) => setRing(Number(e.target.value))} />
      <button type="button" style={segBtnStyle(around === "origin")} onClick={() => setAround("origin")}>绕原点</button>
      <button type="button" style={segBtnStyle(around === "center")} onClick={() => setAround("center")}>绕中心</button>
      <button type="button" style={miniPrimaryBtnStyle} title="数量含原轮廓，绕草图原点或轮廓中心均布" onClick={() => eng?.patternSketchCircular(ring, around)}>应用环形</button>
    </div>
  );
}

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

const numPadStyle: CSSProperties = {
  position: "absolute",
  bottom: "calc(100% + 8px)",
  right: 0,
  display: "grid",
  gridTemplateColumns: "repeat(4, 44px)",
  gap: 5,
  padding: 6,
  borderRadius: 10,
  border: "1px solid #d97706",
  background: "rgba(255,251,235,0.97)",
  boxShadow: "0 4px 14px rgba(0,0,0,0.18)",
  zIndex: 60,
  userSelect: "none",
};

const numPadKeyStyle = (kind?: "ok" | "cancel"): CSSProperties => ({
  height: 36,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: 7,
  fontSize: 14,
  fontWeight: 600,
  cursor: "pointer",
  touchAction: "manipulation",
  ...(kind === "ok"
    ? { background: "#d97706", color: "#fff" }
    : kind === "cancel"
      ? { background: "#e5e7eb", color: "#374151" }
      : { background: "#fff", color: "#1f2937", border: "1px solid #e5e7eb" }),
});

/** 底栏数字输入框 + 虚拟数字键盘：触屏不弹系统键盘，输入即触发 onInput（引擎实时重建预览） */
function KeypadNumberInput(props: {
  value: number;
  onInput: (v: number) => void;
  style?: CSSProperties;
  ariaLabel?: string;
  title?: string;
}) {
  const [txt, setTxt] = useState<string | null>(null);
  const [padOpen, setPadOpen] = useState(false);
  const freshRef = useRef(true);
  const openValueRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const shown = txt ?? String(Math.round(props.value * 10) / 10);
  const apply = (t: string) => {
    setTxt(t);
    const v = parseFloat(t);
    if (Number.isFinite(v)) props.onInput(v);
  };
  const close = () => {
    setPadOpen(false);
    setTxt(null);
    // 一并失焦：否则输入框仍持有焦点，再点它不触发 onFocus、键盘弹不出来
    inputRef.current?.blur();
  };
  const press = (k: string) => {
    const cur = txt ?? String(Math.round(props.value * 10) / 10);
    if (freshRef.current && (/\d/.test(k) || k === ".")) {
      freshRef.current = false;
      apply(k === "." ? "0." : k);
      return;
    }
    freshRef.current = false;
    if (/\d/.test(k)) {
      apply(cur === "" || cur === "0" ? k : cur === "-0" ? "-" + k : cur + k);
    } else if (k === "⌫") {
      apply(cur.slice(0, -1));
    } else if (k === "C") {
      apply("");
    } else if (k === ".") {
      if (!cur.includes(".")) apply(cur === "" ? "0." : cur === "-" ? "-0." : cur + ".");
    } else if (k === "±") {
      if (cur !== "" && cur !== "0") apply(cur.startsWith("-") ? cur.slice(1) : "-" + cur);
    }
  };
  return (
    <span style={{ position: "relative", display: "inline-flex" }}>
      <input
        ref={inputRef}
        type="text"
        inputMode="none"
        style={props.style}
        aria-label={props.ariaLabel}
        title={props.title}
        value={shown}
        onFocus={() => {
          freshRef.current = true;
          openValueRef.current = props.value;
          setPadOpen(true);
        }}
        onChange={(e) => {
          // 物理键盘输入过滤：只留数字、一个小数点、开头一个负号
          const raw = e.target.value;
          let v = raw.replace(/[^\d.-]/g, "");
          const dot = v.indexOf(".");
          if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, "");
          const neg = v.startsWith("-");
          v = (neg ? "-" : "") + v.slice(neg ? 1 : 0).replace(/-/g, "");
          if (v !== raw) e.target.value = v;
          apply(v);
        }}
        onBlur={close}
      />
      {padOpen ? (
        <div style={numPadStyle} onPointerDown={(e) => e.preventDefault()}>
          {["789⌫", "456C", "123.", "±0"].map((row, i) => (
            <div key={i} style={{ display: "contents" }}>
              {[...row].map((k) => (
                <div
                  key={k}
                  style={numPadKeyStyle()}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    press(k);
                  }}
                  onPointerUp={(e) => e.stopPropagation()}
                  onContextMenu={(e) => e.preventDefault()}
                >
                  {k}
                </div>
              ))}
              {i === 3 ? (
                <>
                  <div
                    style={numPadKeyStyle("cancel")}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      props.onInput(openValueRef.current);
                      close();
                    }}
                    onPointerUp={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.preventDefault()}
                  >
                    取消
                  </div>
                  <div
                    style={numPadKeyStyle("ok")}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      close();
                    }}
                    onPointerUp={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.preventDefault()}
                  >
                    确定
                  </div>
                </>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </span>
  );
}

function modeHint(st: Feudal3dState): string {
  if (st.moveMode) return "移动模式：按住零件拖动平移，视角保持不变；空白处拖动平移视图，滚轮缩放；Esc 退出";
  if (st.mode === "sketch" && st.tool === "move") {
    if (st.moveSnapActive) return `移动：吸附到${st.moveSnapLabel || "目标点"}（紫点=原点，粉点=参考点，绿点=当前吸附）`;
    if (st.moveSnapHasBase) return "移动：拖参考点到目标；靠近原点或其它顶点会吸附；Esc 取消参考点；手柄准星+A 确认";
    return "移动：先点参考顶点，再拖到目标；原点(0,0)始终可吸附；手柄准星+A 选点";
  }
  if (st.mode === "baseFlange") return "基体法兰：板厚即钣金厚度，确认后生成薄板";
  if (st.mode === "edgeFlange") {
    return st.edgeFilletPicked
      ? "已选边：设法兰长度、折弯角、内半径后确认"
      : "点钣金面上靠近目标边线的位置即可（自动吸附最近边线）";
  }
  if (st.patternPick) return "点选要阵列的法兰或切除，也可直接点模型上的对应面";
  if (st.workspace === "sheet" && st.mode === "select" && st.selectedPlaneName) {
    return `已选中 ${st.selectedPlaneName}：用左侧「创建 → 草图」画封闭轮廓，再按板厚生成基体法兰`;
  }
  if (st.workspace === "sheet" && st.mode === "select" && !st.hasSheetBase) {
    return "钣金：用左侧「创建 → 草图」画封闭轮廓，完成后再生成基体法兰";
  }
  if (st.workspace === "sheet" && st.mode === "select") {
    return st.selectedFeatureId != null
      ? "已选中特征：可改参数，「特征居中」对准该区域；点面也会选中对应特征"
      : "点面即可修改对应特征；用左侧「创建」添加草图、钣金法兰或线性阵列";
  }
  if (st.mode === "select" && st.selectedPlaneName) {
    return `已选中 ${st.selectedPlaneName}：点底栏「草图」或双击进入草图，模型为空也能开始建模`;
  }
  if (st.mode === "select" && st.solidCount === 0) {
    return "模型已空：点「上视」基准面画草图重新开始，或用「重置模型」恢复基座";
  }
  if (st.mode === "select" && st.selectedFeatureId != null) {
    return "已选中特征（橙色高亮）：点击 3D 模型上的橙色尺寸标注直接修改数值；拉伸方向在左侧面板";
  }
  if (st.mode === "measure") {
    if (st.measureCount < 2) return "测量：点选两个平面，显示沿法向的垂直距离；点空白退出";
    return st.measureDistance == null
      ? "两个面不平行，无法测垂直距离；再点一个面重新开始，或点空白退出"
      : `垂直距离 ${st.measureDistance.toFixed(1)} mm；再点一个面重新开始，或点空白退出`;
  }
  if (st.mode === "edgeFillet") {
    return st.edgeFilletPicked
      ? "已选边线（橙色）：调整圆角半径看绿色预览，点「确认倒圆角」生效"
      : "倒圆角：点选一条亮蓝色边线（只支持平行于拉伸方向的侧边）";
  }
  if (st.mode === "sketch") {
    if (st.sketchIntent === "edit") {
      return "修改草图：点选线条后可删除或镜像/阵列；拖框选顶点平移。点左上角「退出草图」退出。";
    }
    if (st.tool === "rect") {
      return "矩形：按住拖出矩形。手柄：右摇杆移动笔尖，A 定一角，再按 A 定对角，B 取消";
    }
    if (st.tool === "circle") {
      return "圆形：按住从圆心拖出半径。手柄：A 定圆心，右摇杆拉半径，再按 A 确定";
    }
    if (st.tool === "tube") {
      return "方管：按住拖出外框截面，菜单里调壁厚，拉伸即成空心管；生成即带内外圆角（内角默认 R1，外角 = R内 + 壁厚），可在倒圆角面板修改";
    }
    if (st.tool === "hex") {
      return "六角形：按住从中心拖出外接半径，松开自动生成对边距离与中心位置标注（点击标注可改数值/位置）";
    }
    if (st.tool === "sprocket") {
      return "链轮：按住从中心拖出齿顶圆半径；菜单里改齿数。拉伸后齿顶两侧倒角，不是方棱柱";
    }
    return "草图：拖动绘制（任意封闭形状都认，不限于圆/矩形），或用矩形/圆。手柄进入草图后右摇杆是笔尖，A 落点；靠近起点再按 A 闭合。";
  }
  if (st.mode === "extrude") {
    return "拉伸预览：调整深度与方向，确认后生成实体；点击尺寸标注可直接修改数值";
  }
  if (st.mode === "select" && st.pendingSketch) {
    return "已留草图（紫色）：按住中心手柄上下拖 = 拉伸/切除；点「清除草图」删掉，点原面可回草图继续改";
  }
  return st.hasSelection
    ? "已选中面（橙色高亮）：点底栏「草图」或双击进草图；也可透明化、删除该特征"
    : "单击选中面/特征，双击平面进草图；草图中点左上角「退出草图」或按 Esc 退出";
}

export default function Feudal3dPage() {
  const [captureAssembly, setCaptureAssembly] = useState(false);
  const [assemblyOpen, setAssemblyOpen] = useState(false);
  const [standaloneMesh, setStandaloneMesh] = useState(() => peekFeudal3dMesh());
  const [recentOnAssembly, setRecentOnAssembly] = useState(false);
  const [clipNote, setClipNote] = useState("");
  const liveProjectRef = useRef<AssemblySnapshot | null>(null);
  const [assemblyIncoming, setAssemblyIncoming] = useState<unknown>(null);
  const [nativePart,setNativePart]=useState<Feudal3dPartHandoff|null>(null);
  const [pendingPart, setPendingPart] = useState<Feudal3dPartHandoff | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<Feudal3dEngine | null>(null);
  const [st, setSt] = useState<Feudal3dState>(initialState);
  const [sketchXform, setSketchXform] = useState<SketchXformKind | null>(null);
  /** 特征树默认收起，入口在「更多」菜单 */
  const [treeOpen, setTreeOpen] = useState(false);
  const [treeTab, setTreeTab] = useState<"tree" | "code">("tree");
  /** 长说明默认隐藏，在「更多 → 操作说明」里展开 */
  const [hintOpen, setHintOpen] = useState(false);
  /** 顶栏低频入口：复刻SW/装配/最近/工程图/截图/日志 */
  const [topMoreOpen, setTopMoreOpen] = useState(false);
  const [topMorePos, setTopMorePos] = useState<{ top: number; left: number } | null>(null);
  const topMoreRef = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);
  const [nameCopied, setNameCopied] = useState(false);
  const [swBusy, setSwBusy] = useState(false);
  const [swResult, setSwResult] = useState<{ ok: boolean; text: string; detail?: string } | null>(
    null,
  );
  const [swPath, setSwPath] = useState(() => defaultSwDocumentPath());
  const [showLog, setShowLog] = useState(false);
  const [showDrawing, setShowDrawing] = useState(false);
  const [showStep, setShowStep] = useState(false);
  const [shotActive, setShotActive] = useState(false);
  /** 右侧模型参考面板（懒石网可内嵌，其它站右半屏打开） */
  const [refPanelOpen, setRefPanelOpen] = useState(false);
  const [refSiteId, setRefSiteId] = useState(initialModelRefSiteId);
  /** 「更多」菜单里展开的二级子菜单（编辑/创建/导出/参考站点）；整个菜单收起时复位 */
  const [moreSub, setMoreSub] = useState<null | "edit" | "create" | "export" | "sites">(null);
  /** 右侧每日练习面板（参考图 + 分步计时） */
  const [practiceOpen, setPracticeOpen] = useState(false);
  useEffect(() => {
    if (!topMoreOpen) setMoreSub(null);
  }, [topMoreOpen]);
  const sheetMode = st.workspace === "sheet";
  useEffect(() => {
    setSketchXform(null);
  }, [st.mode, st.sketchIntent]);
  useEffect(() => {
    // 进草图时收起长说明，避免挡画面；引擎短消息仍显示
    setHintOpen(false);
  }, [st.mode, st.sketchIntent, st.tool]);
  useEffect(() => {
    if (!topMoreOpen) {
      setTopMorePos(null);
      return;
    }
    const place = () => {
      const el = topMoreRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const menuWidth = 176;
      const pad = 8;
      let left = rect.left;
      if (left + menuWidth > window.innerWidth - pad) {
        left = Math.max(pad, rect.right - menuWidth);
      }
      if (left < pad) left = pad;
      setTopMorePos({ top: rect.bottom + 4, left });
    };
    place();
    let armed = false;
    const arm = window.setTimeout(() => { armed = true; }, 120);
    const onDoc = (event: PointerEvent) => {
      if (!armed) return;
      if (topMoreRef.current && event.target instanceof Node && topMoreRef.current.contains(event.target)) return;
      setTopMoreOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTopMoreOpen(false);
    };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(arm);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [topMoreOpen]);

  // F9：展开/收起特征树（同 SolidWorks 设计树快捷键）
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "F9") return;
      const el = event.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      event.preventDefault();
      setTreeOpen((open) => !open);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Ctrl+Z：撤销最近一次特征操作。装配弹窗有自己的 Ctrl+Z，native 零件编辑器用自身撤销历史，都不在这接管
  useEffect(() => {
    if (assemblyOpen || nativePart) return;
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.metaKey || event.repeat || event.key.toLowerCase() !== "z") return;
      const el = event.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      event.preventDefault();
      eng()?.undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [assemblyOpen, nativePart]);
  const logRecords = useSyncExternalStore(subscribeFeudal3dLog, getFeudal3dLog);

  const hydratedRef = useRef(false);
  /** 挂载时若只拿到 localStorage 旧快照，跳过随后的首次自动保存，防止把旧文档回写覆盖服务器 */
  const suppressNextAutosaveRef = useRef(false);


  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const engine = new Feudal3dEngine(host, setSt);
    engineRef.current = engine;
    let cancelled = false;
    void (async () => {
      try {
        const wantDemo = new URLSearchParams(window.location.search).get("demoSheet") === "1";
        if (wantDemo) {
          engine.loadSheetDemo();
        } else {
          const last = await loadLastFeudal3dDocument();
          if (cancelled) return;
          if (last) {
            if (!last.fromServer) suppressNextAutosaveRef.current = true;
            engine.applyDocument(last.doc);
          }
          // 挂载即回存仅限「刚从服务器读到」的文档；localStorage 旧快照不回存，避免覆盖服务端新版本
          if (last?.fromServer) {
            const snap = engine.exportDocument();
            if (snap.sheet || snap.solid) void saveLastFeudal3dDocument(snap);
          }
        }
      } catch {
        /* ignore */
      } finally {
        if (!cancelled) hydratedRef.current = true;
      }
    })();
    return () => {
      cancelled = true;
      hydratedRef.current = false;
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!hydratedRef.current) return;
    const engine = engineRef.current;
    if (!engine) return;
    const timer = window.setTimeout(() => {
      if (suppressNextAutosaveRef.current) {
        suppressNextAutosaveRef.current = false;
        return;
      }
      const doc = engine.exportDocument();
      if (doc.sheet || doc.solid) {
        void saveLastFeudal3dDocument(doc).then((result) => {
          if (result.stale && result.doc) {
            suppressNextAutosaveRef.current = true;
            engineRef.current?.applyDocument(result.doc);
          }
        });
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [st.featureVersion, st.workspace, st.thickness, st.kFactor, st.bendAngle, st.flangeLength, st.innerRadius, st.sheetFlat]);

  useEffect(() => {
    const view: Feudal3dView = assemblyOpen
      ? captureAssembly
        ? "capture"
        : "assembly"
      : sheetMode
        ? "sheet"
        : "model";
    setAgentPageState(window.__pageState?.tab ?? "feudal3d", nativePart ? "part" : view);
    const onView = (event: Event) => {
      const next = (event as CustomEvent).detail as Feudal3dView;
      if (next === "model") {
        setAssemblyOpen(false);
        setNativePart(null);
        setCaptureAssembly(false);
        engineRef.current?.setWorkspace("solid");
      } else if (next === "sheet") {
        setAssemblyOpen(false);
        setNativePart(null);
        setCaptureAssembly(false);
        engineRef.current?.setWorkspace("sheet");
      } else if (next === "assembly") {
        setCaptureAssembly(false);
        setNativePart(null);
        setAssemblyOpen(true);
      } else if (next === "capture") {
        setNativePart(null);
        setCaptureAssembly(true);
        setAssemblyOpen(true);
      }
    };
    window.addEventListener(FEUDAL3D_VIEW_EVENT, onView);
    return () => window.removeEventListener(FEUDAL3D_VIEW_EVENT, onView);
  }, [assemblyOpen, captureAssembly, nativePart, sheetMode]);

  const eng = () => engineRef.current;

  useEffect(() => {
    const apply = (req: Feudal3dEditRequest) => {
      clearFeudal3dMeshHandoff();
      setStandaloneMesh(null);
      setFeudal3dProjectFilePath(req.path);
      setCaptureAssembly(false);
      setRecentOnAssembly(false);
      setAssemblyIncoming(req.snapshot);
      const part = req.part as Feudal3dPartHandoff | undefined;
      if (!part) {
        setNativePart(null);
        setPendingPart(null);
        setAssemblyOpen(true);
        return;
      }
      const handoffName = feudal3dPartNameOf(part.name);
      if (part.sheet && engineRef.current) {
        setNativePart(null);
        setPendingPart(null);
        setAssemblyOpen(false);
        engineRef.current.applyDocument({
          ...FEUDAL3D_DEMO_DOCUMENT,
          savedAt: Date.now(),
          workspace: "sheet",
          partName: handoffName,
          thickness: part.sheet.thickness,
          kFactor: part.sheet.kFactor,
          dir: part.sheet.dir,
          sheet: part.sheet,
        }, `已载入钣金零件：${part.name}`);
        return;
      }
      if (part.nativeBodies?.length) {
        engineRef.current?.setWorkspace("solid");
        engineRef.current?.setPartName(handoffName);
        setPendingPart(null);
        setNativePart(part);
        setAssemblyOpen(false);
        return;
      }
      setNativePart(null);
      setPendingPart(null);
      setAssemblyOpen(true);
    };
    const consume = () => {
      const req = takeFeudal3dEdit();
      if (req) apply(req);
    };
    consume();
    window.addEventListener(FEUDAL3D_EDIT_EVENT, consume);
    return () => window.removeEventListener(FEUDAL3D_EDIT_EVENT, consume);
  }, []);

  // ZCode 等外部工具「打开装配项目」：server 收 POST 快照，这里轮询弹出并切到装配页打开
  useEffect(() => {
    return onDocChanged((id) => {
      if (id !== "feudal3d_last") return;
      void loadLastFeudal3dDocument().then((last) => {
        if (!last?.fromServer) return;
        suppressNextAutosaveRef.current = true;
        engineRef.current?.applyDocument(last.doc);
      });
    });
  }, []);

  useEffect(() => {
    let alive = true;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(feudal3dAssemblyOpenApiUrl());
        const data = (await res.json()) as { command?: string; snapshot?: unknown; requestId?: string };
        if (!alive || data?.command !== "openAssemblyProject" || !data.snapshot) return;
        const seenKey = "feudal3d-open-request-seen";
        if (data.requestId) {
          if (sessionStorage.getItem(seenKey) === data.requestId) return;
          sessionStorage.setItem(seenKey, data.requestId);
        }
        // A pushed project replaces the part editor's in-memory snapshot too.
        // Otherwise returning from assembly can redisplay/save the old mesh.
        setNativePart(null);
        setPendingPart(null);
        setCaptureAssembly(false);
        setAssemblyOpen(true);
        setAssemblyIncoming(data.snapshot);
      } catch {
        /* server 未启动时静默 */
      }
    }, 2000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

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
  // 选中面所属的可编辑宿主特征（box/extrude），供底部删除特征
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

  /** 复制当前零件名（装配页反向建模带过来的名字，去掉 -N 实例号） */
  const copyPartName = async () => {
    const name = st.partName;
    if (!name) return;
    const ok = await copyFeudal3dText(name);
    setNameCopied(ok);
    if (ok) window.setTimeout(() => setNameCopied(false), 1500);
    appendFeudal3dLog(ok ? "ok" : "error", ok ? `已复制零件名：${name}` : "复制零件名失败", name);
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

  useEffect(() => {
    if (assemblyOpen) return;
    return registerFeudal3dGamepadBack(() => {
      if (showStep) { setShowStep(false); return true; }
      if (showDrawing) { setShowDrawing(false); return true; }
      if (showLog) { setShowLog(false); return true; }
      if (shotActive) { setShotActive(false); return true; }
      if (practiceOpen) { setPracticeOpen(false); return true; }
      if (refPanelOpen) { setRefPanelOpen(false); return true; }
      if (topMoreOpen) { setTopMoreOpen(false); return true; }
      return false;
    });
  }, [assemblyOpen, showStep, showDrawing, showLog, shotActive, practiceOpen, refPanelOpen, topMoreOpen]);

  useEffect(() => {
    if (assemblyOpen || nativePart) return;
    const eng = () => engineRef.current;
    const actions: Feudal3dGamepadMenuAction[] = [];
    if (st.mode === "sketch") {
      if (st.sketchIntent === "edit") {
        const canMoveEdit = st.sketchPoints > 0 || st.sketchSelCount > 0 || st.sketchLineSelCount > 0;
        actions.push(
          {
            id: "sketch-move",
            label: st.tool === "move" ? "· 移动" : "移动",
            group: "编辑",
            disabled: !canMoveEdit,
            run: () => eng()?.setTool("move"),
          },
          {
            id: "del-lines",
            label: "删除所选线条",
            group: "编辑",
            disabled: !st.sketchLineSelCount,
            run: () => eng()?.deleteSelectedSketchLines(),
          },
          ...sketchTransformMenuActions(eng),
          { id: "confirm-edit", label: "确认修改", group: "完成", run: () => eng()?.confirmSketchEdit() },
          { id: "exit-sketch", label: "退出草图", group: "编辑", run: () => eng()?.cancelSketch() },
        );
        setFeudal3dGamepadMenuStatus(`已选 ${st.sketchSelCount} 点` + (st.sketchLineSelCount ? ` · ${st.sketchLineSelCount} 条线` : ""));
      } else {
        const toolLabels: Record<string, string> = {
          free: "自由绘制",
          polyline: "多段线",
          rect: "矩形",
          circle: "圆形",
          sprocket: "链轮",
          hex: "六角形",
          tube: "方管",
          move: "移动",
        };
        const tools: [Feudal3dTool, string][] = [
          ["free", "自由绘制"],
          ["polyline", "多段线"],
          ["rect", "矩形"],
          ["circle", "圆形"],
          ["sprocket", "链轮"],
          ["hex", "六角形"],
        ];
        if (!sheetMode) tools.push(["tube", "方管"]);
        for (const [tool, label] of tools) {
          actions.push({
            id: `tool-${tool}`,
            label: st.tool === tool ? `· ${label}` : label,
            group: "绘制",
            run: () => eng()?.setTool(tool),
          });
        }
        if (st.tool === "tube") {
          actions.push(
            { id: "tube-wall-dec", label: `壁厚 −（${Math.round(st.tubeWall * 10) / 10}）`, group: "参数", run: () => eng()?.setTubeWall(st.tubeWall - 1) },
            { id: "tube-wall-inc", label: "壁厚 ＋", group: "参数", run: () => eng()?.setTubeWall(st.tubeWall + 1) },
          );
        }
        if (st.tool === "sprocket") {
          actions.push(
            { id: "sprocket-dec", label: `齿数 −（${st.sprocketTeeth}）`, group: "参数", run: () => eng()?.setSprocketTeeth(st.sprocketTeeth - 1) },
            { id: "sprocket-inc", label: "齿数 ＋", group: "参数", run: () => eng()?.setSprocketTeeth(st.sprocketTeeth + 1) },
          );
        }
        actions.push(
          {
            id: "finish",
            label: st.sketchLocked ? "已固定" : "完成轮廓",
            group: "完成",
            disabled: st.sketchLocked || st.sketchPoints < 3,
            run: () => eng()?.finishSketch(),
          },
          {
            id: "extrude",
            label: sheetMode ? "基体法兰" : "拉伸",
            group: "完成",
            disabled: st.sketchPoints < 3,
            run: () => eng()?.beginExtrudeFromSketch(),
          },
          { id: "exit-sketch", label: "退出草图", group: "完成", run: () => eng()?.cancelSketch() },
          { id: "clear", label: "清空重画", group: "编辑", run: () => eng()?.clearSketch() },
          {
            id: "del-lines",
            label: "删除所选线条",
            group: "编辑",
            disabled: !st.sketchLineSelCount,
            run: () => eng()?.deleteSelectedSketchLines(),
          },
          {
            id: "sketch-move",
            label: st.tool === "move" ? "· 移动" : "移动",
            group: "编辑",
            disabled: st.sketchPoints < 1,
            run: () => eng()?.setTool("move"),
          },
        );
        // 变换分类始终出现；轮廓不足 3 点时芯片禁用（不隐藏整组）
        actions.push(...sketchTransformMenuActions(eng, st.sketchPoints < 3));
        const toolName = toolLabels[st.tool] ?? st.tool;
        if (st.tool === "free") {
          setFeudal3dGamepadMenuStatus(
            `轮廓顶点：${st.sketchPoints}${st.sketchPoints < 3 ? "（至少 3 个）" : ""}`,
          );
        } else if (st.tool === "move") {
          const snapBit = st.moveSnapActive
            ? ` · 吸附${st.moveSnapLabel || "中"}`
            : st.moveSnapHasBase
              ? " · 拖到目标（原点可吸）"
              : " · 先点参考点";
          setFeudal3dGamepadMenuStatus(
            (st.sketchLineSelCount || st.sketchSelCount
              ? `移动 · 已选 ${st.sketchSelCount} 点` + (st.sketchLineSelCount ? ` · ${st.sketchLineSelCount} 条线` : "")
              : "移动") + snapBit,
          );
        } else if (st.tool === "tube") {
          setFeudal3dGamepadMenuStatus(`${toolName} · 壁厚 ${Math.round(st.tubeWall * 10) / 10}`);
        } else if (st.tool === "sprocket") {
          setFeudal3dGamepadMenuStatus(`${toolName} · 齿数 ${st.sprocketTeeth}`);
        } else {
          setFeudal3dGamepadMenuStatus(toolName);
        }
      }
    } else if (st.mode === "extrude" || st.mode === "baseFlange") {
      actions.push(
        { id: "depth-dec", label: `深度 −（${Math.round(st.depth * 10) / 10}）`, group: "完成", run: () => eng()?.setDepth(st.depth - 5) },
        { id: "depth-inc", label: "深度 ＋", group: "完成", run: () => eng()?.setDepth(st.depth + 5) },
        { id: "dir-out", label: st.dir === 1 ? "· 向外" : "向外", group: "完成", run: () => eng()?.setDir(1) },
        { id: "dir-in", label: st.dir === -1 ? "· 向内" : "向内", group: "完成", run: () => eng()?.setDir(-1) },
        { id: "back-sketch", label: "返回草图", group: "完成", run: () => eng()?.backToSketch() },
        {
          id: "confirm-solid",
          label: st.mode === "baseFlange" ? "生成基体法兰" : "生成实体",
          group: "完成",
          run: () => (st.mode === "baseFlange" ? eng()?.confirmBaseFlange() : eng()?.confirmExtrude()),
        },
      );
      if (st.primKind === "tube" && st.mode === "extrude") {
        actions.push(
          { id: "tube-wall-dec", label: `壁厚 −（${Math.round(st.tubeWall * 10) / 10}）`, group: "参数", run: () => eng()?.setTubeWall(st.tubeWall - 1) },
          { id: "tube-wall-inc", label: "壁厚 ＋", group: "参数", run: () => eng()?.setTubeWall(st.tubeWall + 1) },
        );
      }
      actions.push(...sketchTransformMenuActions(eng));
      setFeudal3dGamepadMenuStatus(st.mode === "baseFlange" ? "基体法兰" : "拉伸");
    } else if (st.mode === "edgeFlange") {
      actions.push(
        { id: "flange-len-dec", label: `长度 −（${Math.round(st.flangeLength * 10) / 10}）`, group: "完成", run: () => eng()?.setFlangeLength(st.flangeLength - 1) },
        { id: "flange-len-inc", label: "长度 ＋", group: "完成", run: () => eng()?.setFlangeLength(st.flangeLength + 1) },
        { id: "flange-ang-dec", label: `折弯 −（${Math.round(st.bendAngle)}°）`, group: "完成", run: () => eng()?.setBendAngle(st.bendAngle - 5) },
        { id: "flange-ang-inc", label: "折弯 ＋", group: "完成", run: () => eng()?.setBendAngle(st.bendAngle + 5) },
        { id: "flange-r-dec", label: `内半径 −（${Math.round(st.innerRadius * 10) / 10}）`, group: "完成", run: () => eng()?.setInnerRadius(st.innerRadius - 0.5) },
        { id: "flange-r-inc", label: "内半径 ＋", group: "完成", run: () => eng()?.setInnerRadius(st.innerRadius + 0.5) },
        { id: "flange-rev", label: st.flangeReverse ? "· 反向" : "反向", group: "完成", run: () => eng()?.setFlangeReverse(!st.flangeReverse) },
        { id: "flange-cancel", label: "取消法兰", group: "完成", run: () => eng()?.exitEdgeFlange() },
        { id: "flange-ok", label: "确认法兰", group: "完成", disabled: !st.edgeFilletPicked, run: () => eng()?.confirmEdgeFlange() },
      );
      setFeudal3dGamepadMenuStatus(st.edgeFilletPicked ? "已选边线" : "边线法兰");
    } else if (st.mode === "edgeFillet") {
      actions.push(
        { id: "fillet-dec", label: `半径 −（${Math.round(st.filletRadius * 10) / 10}）`, group: "完成", run: () => eng()?.setFilletRadius(st.filletRadius - 1) },
        { id: "fillet-inc", label: "半径 ＋", group: "完成", run: () => eng()?.setFilletRadius(st.filletRadius + 1) },
        { id: "fillet-cancel", label: "取消倒圆角", group: "完成", run: () => eng()?.exitEdgeFillet() },
        { id: "fillet-ok", label: "确认倒圆角", group: "完成", disabled: !st.edgeFilletPicked, run: () => eng()?.confirmEdgeFillet() },
      );
      setFeudal3dGamepadMenuStatus(st.edgeFilletPicked ? "已选边线" : "倒圆角");
    } else if (st.mode === "measure") {
      actions.push({ id: "measure-done", label: "完成测量", group: "完成", run: () => eng()?.exitMeasure() });
      setFeudal3dGamepadMenuStatus(st.measureCount === 0 ? "测量：点第一个面" : st.measureCount === 1 ? "测量：再点一个面" : "测量");
    } else {
      setFeudal3dGamepadMenuStatus("");
    }
    actions.push(
      { id: "ws-sheet", label: sheetMode ? "· 钣金" : "切换到钣金", group: "创建", run: () => {
        if (sheetMode) return;
        if (st.solidCount > 0 && !window.confirm("进入钣金会清空当前实体模型，继续？")) return;
        eng()?.setWorkspace("sheet");
      } },
      { id: "ws-solid", label: sheetMode ? "切换到实体" : "· 实体", group: "创建", run: () => {
        if (!sheetMode) return;
        if (st.hasSheetBase && !window.confirm("返回实体会清空当前钣金件，继续？")) return;
        eng()?.setWorkspace("solid");
      } },
      { id: "hint", label: hintOpen ? "收起说明" : "操作说明", group: "文件", run: () => setHintOpen((v) => !v) },
    );
    if (st.mode === "select" || st.mode === "sketch") {
      actions.push(
        { id: "begin-sketch", label: "新建草图", group: "创建", run: () => eng()?.beginCreateSketch() },
        { id: "begin-measure", label: "测量", group: "创建", run: () => eng()?.enterMeasure() },
      );
      if (sheetMode) {
        actions.push(
          { id: "edge-flange", label: "钣金法兰", group: "创建", disabled: !st.hasSheetBase || st.sheetFlat, run: () => eng()?.enterEdgeFlange() },
          { id: "sheet-pattern", label: "线性阵列", group: "创建", disabled: !st.hasSheetBase, run: () => eng()?.beginCreatePattern() },
        );
      } else {
        actions.push({ id: "fillet", label: "倒圆角", group: "创建", disabled: !st.hasSelection, run: () => eng()?.enterEdgeFillet() });
      }
    }
    if (st.mode === "select") {
      if (sheetMode) {
        actions.push(
          { id: "thick-dec", label: `板厚 −（${st.thickness}）`, group: "创建", run: () => eng()?.setSheetThickness(st.thickness - 0.5) },
          { id: "thick-inc", label: "板厚 ＋", group: "创建", run: () => eng()?.setSheetThickness(st.thickness + 0.5) },
          { id: "sheet-flat", label: st.sheetFlat ? "取消展开" : "展开", group: "创建", run: () => eng()?.setSheetFlat(!st.sheetFlat) },
        );
      } else {
        actions.push({ id: "gen-sw", label: swBusy ? "生成中…" : "生成 SW", group: "文件", disabled: swBusy, run: () => { void generateInSolidWorks(); } });
      }
      actions.push(
        { id: "undo", label: "撤销", group: "编辑", run: () => eng()?.undo() },
        { id: "reset", label: sheetMode ? "清空钣金" : "重置模型", group: "编辑", run: () => eng()?.resetAll() },
      );
      if (st.selectedPlaneName || st.hasSelection) {
        actions.push({ id: "clear-sel", label: "取消选择", group: "编辑", run: () => eng()?.clearSelection() });
      }
      if (st.hasSelection) {
        actions.push({ id: "sketch-on-face", label: "草图", group: "创建", run: () => eng()?.enterSketch() });
      }
      if (st.pendingSketch) {
        actions.push({ id: "pending-clear", label: "清除保留草图", group: "编辑", run: () => eng()?.clearPendingSketch() });
      }
      if (faceFeatureId != null) {
        actions.push({ id: "del-face-feat", label: "删除特征", group: "特征", run: () => deleteFaceFeature(faceFeatureId) });
      }
      actions.push(
        { id: "tree", label: treeOpen ? "收起特征树" : "展开特征树", group: "特征", run: () => setTreeOpen((open) => !open) },
        { id: "tree-tab", label: treeTab === "code" ? "特征树·树形" : "特征树·代码", group: "特征", run: () => setTreeTab((tab) => (tab === "code" ? "tree" : "code")) },
        { id: "tree-copy", label: "复制特征代码", group: "特征", disabled: treeTab !== "code", run: () => { void copyFeatureCode(); } },
      );
      for (const feature of st.features) {
        actions.push({
          id: `feat-${feature.id}`,
          label: st.selectedFeatureId === feature.id ? `· ${feature.name}` : feature.name,
          group: "特征",
          run: () => eng()?.selectFeature(feature.id),
        });
      }
      if (selFeat) {
        actions.push(
          { id: "feat-fit", label: "特征居中", group: "特征", run: () => eng()?.fitFeature(selFeat.id) },
          { id: "feat-close", label: "关闭特征编辑", group: "特征", run: () => eng()?.clearFeatureSelection() },
          { id: "feat-del", label: `删除 ${selFeat.name}`, group: "特征", run: () => eng()?.deleteFeature(selFeat.id) },
        );
        if (selFeat.type === "extrude") {
          actions.push(
            { id: "feat-out", label: "拉伸向外", group: "特征", run: () => eng()?.setExtrudeDir(selFeat.id, 1) },
            { id: "feat-in", label: "拉伸向内", group: "特征", run: () => eng()?.setExtrudeDir(selFeat.id, -1) },
          );
        }
        const pattern = selFeat.sheetFeature?.pattern;
        if (selFeat.type === "linearPattern" && pattern) {
          const dirs = [[[-1, 0], "X-"], [[1, 0], "X+"], [[0, -1], "Y-"], [[0, 1], "Y+"]] as const;
          for (const [dir, label] of dirs) {
            actions.push({
              id: `pat-${label}`,
              label: pattern.direction[0] === dir[0] && pattern.direction[1] === dir[1] ? `· 阵列${label}` : `阵列${label}`,
              group: "特征",
              run: () => eng()?.updateSheetFeature(selFeat.id, { direction: [...dir] }),
            });
          }
          actions.push(
            { id: "pat-count-dec", label: `阵列数量 −（${pattern.count}）`, group: "特征", run: () => eng()?.updateSheetFeature(selFeat.id, { count: pattern.count - 1 }) },
            { id: "pat-count-inc", label: "阵列数量 ＋", group: "特征", run: () => eng()?.updateSheetFeature(selFeat.id, { count: pattern.count + 1 }) },
            { id: "pat-gap-dec", label: `阵列间距 −（${pattern.spacing}）`, group: "特征", run: () => eng()?.updateSheetFeature(selFeat.id, { spacing: Math.max(0.1, pattern.spacing - 1) }) },
            { id: "pat-gap-inc", label: "阵列间距 ＋", group: "特征", run: () => eng()?.updateSheetFeature(selFeat.id, { spacing: pattern.spacing + 1 }) },
            { id: "pat-pick", label: "点选阵列对象", group: "特征", run: () => eng()?.beginPatternSeedPick(selFeat.id) },
          );
          for (const candidate of st.features) {
            if ((candidate.type !== "edgeFlange" && candidate.type !== "cut") || candidate.sheetFeature?.suppressed) continue;
            actions.push({
              id: `pat-seed-${candidate.id}`,
              label: `阵列对象 ${candidate.name}`,
              group: "特征",
              run: () => eng()?.updateSheetFeature(selFeat.id, { seedFeatureId: candidate.id }),
            });
          }
        }
        if (selFeat.type === "fillet" && selFeat.sheetFeature && !selFeat.sheetFeature.suppressed) {
          const radius = selFeat.sheetFeature.radius ?? 1;
          actions.push(
            { id: "sheet-fillet-dec", label: `圆角 −（${radius}）`, group: "特征", run: () => eng()?.updateSheetFeature(selFeat.id, { radius: radius - 0.1 }) },
            { id: "sheet-fillet-inc", label: "圆角 ＋", group: "特征", run: () => eng()?.updateSheetFeature(selFeat.id, { radius: radius + 0.1 }) },
          );
        }
        if (selFeat.type === "cut" && selFeat.sheetFeature?.diameter != null) {
          const diameter = selFeat.sheetFeature.diameter;
          actions.push(
            { id: "hole-dec", label: `孔径 −（${diameter}）`, group: "特征", run: () => eng()?.updateSheetFeature(selFeat.id, { diameter: diameter - 0.1 }) },
            { id: "hole-inc", label: "孔径 ＋", group: "特征", run: () => eng()?.updateSheetFeature(selFeat.id, { diameter: diameter + 0.1 }) },
          );
        }
        if (selFeat.type === "edgeFlange" && selFeat.sheetFlange) {
          const flange = selFeat.sheetFlange;
          actions.push(
            { id: "edit-len-dec", label: `法兰长度 −（${flange.length}）`, group: "特征", run: () => eng()?.updateEdgeFlange(selFeat.id, { length: flange.length - 1 }) },
            { id: "edit-len-inc", label: "法兰长度 ＋", group: "特征", run: () => eng()?.updateEdgeFlange(selFeat.id, { length: flange.length + 1 }) },
            { id: "edit-ang-dec", label: `法兰折弯 −（${flange.angleDeg}°）`, group: "特征", run: () => eng()?.updateEdgeFlange(selFeat.id, { angleDeg: flange.angleDeg - 5 }) },
            { id: "edit-ang-inc", label: "法兰折弯 ＋", group: "特征", run: () => eng()?.updateEdgeFlange(selFeat.id, { angleDeg: flange.angleDeg + 5 }) },
            { id: "edit-r-dec", label: `法兰内半径 −（${flange.radius}）`, group: "特征", run: () => eng()?.updateEdgeFlange(selFeat.id, { radius: flange.radius - 0.5 }) },
            { id: "edit-r-inc", label: "法兰内半径 ＋", group: "特征", run: () => eng()?.updateEdgeFlange(selFeat.id, { radius: flange.radius + 0.5 }) },
            { id: "edit-rev", label: flange.reverse ? "· 法兰反向" : "法兰反向", group: "特征", run: () => eng()?.updateEdgeFlange(selFeat.id, { reverse: !flange.reverse }) },
          );
        }
      }
    }
    actions.push(
      { id: "fit", label: "适应窗口", group: "视图", run: () => eng()?.fitView() },
      { id: "proj", label: st.ortho ? "切换到透视" : "切换到正交", group: "视图", run: () => eng()?.setOrtho(!st.ortho) },
      { id: "move", label: st.moveMode ? "退出移动" : "移动模式", group: "视图", run: () => eng()?.setMoveMode(!st.moveMode) },
      {
        id: "ghost",
        label: st.selectedGhost ? "取消透明" : "透明所选",
        group: "视图",
        disabled: !st.hasSelection && st.selectedFeatureId == null,
        run: () => eng()?.toggleSelectedGhost(),
      },
      { id: "ghost-clear", label: "恢复全部实体", group: "视图", disabled: st.ghostCount === 0, run: () => eng()?.clearGhost() },
      { id: "ref-import", label: "导入参考模型", group: "文件", run: () => window.dispatchEvent(new Event("feudal3d-reference-import")) },
      { id: "export-3mf", label: "导出 3MF", group: "文件", disabled: st.solidCount === 0, run: () => eng()?.download3mf() },
      { id: "export-stl", label: "导出 STL", group: "文件", disabled: st.solidCount === 0, run: () => eng()?.downloadStl() },
      { id: "more-sw", label: "复刻当前 SW", group: "文件", run: () => { setTopMoreOpen(false); setCaptureAssembly(true); setAssemblyOpen(true); } },
      { id: "more-asm", label: "装配", group: "文件", run: () => { setTopMoreOpen(false); setCaptureAssembly(false); setAssemblyOpen(true); } },
      { id: "more-recent", label: "最近项目", group: "文件", run: () => { setTopMoreOpen(false); setCaptureAssembly(false); setRecentOnAssembly(true); setAssemblyOpen(true); } },
      { id: "more-copy", label: "复制模型", group: "文件", run: () => { void copyModel(); } },
      { id: "more-paste", label: "粘贴模型", group: "文件", run: () => { void pasteModel(); } },
      { id: "more-step", label: showStep ? "关闭 STEP 预览" : "STEP 预览", group: "文件", run: () => { setTopMoreOpen(false); setShowStep((open) => !open); } },
      { id: "more-draw", label: showDrawing ? "关闭工程图" : "工程图", group: "文件", run: () => { setTopMoreOpen(false); setShowDrawing((open) => !open); } },
      { id: "more-shot", label: "框选截图", group: "文件", run: () => { setTopMoreOpen(false); setShotActive(true); } },
      { id: "more-practice", label: practiceOpen ? "关闭每日练习" : "每日练习", group: "文件", run: () => { setTopMoreOpen(false); setPracticeOpen((open) => { if (!open) setRefPanelOpen(false); return !open; }); } },
      { id: "more-log", label: showLog ? "关闭日志" : "日志", group: "文件", run: () => { setTopMoreOpen(false); setShowLog((open) => !open); } },
      { id: "more-ref-close", label: "关闭参考面板", group: "文件", disabled: !refPanelOpen, run: () => setRefPanelOpen(false) },
    );
    if (st.partName) {
      actions.push({ id: "copy-name", label: nameCopied ? "已复制零件名" : "复制零件名", group: "文件", run: () => { void copyPartName(); } });
    }
    for (const site of MODEL_REF_SITES) {
      actions.push({
        id: `ref-${site.id}`,
        label: refPanelOpen && refSiteId === site.id ? `· ${site.label}` : site.label,
        group: "文件",
        run: () => {
          setRefSiteId(site.id);
          try { window.localStorage.setItem("feudal3d.modelRef.siteId", site.id); } catch { /* ignore */ }
          setPracticeOpen(false);
          setRefPanelOpen(true);
          setTopMoreOpen(false);
          if (site.embed === "external") openRefSitePopup(site.url, `feudal3d-ref-${site.id}`);
        },
      });
    }
    return registerFeudal3dGamepadMenu("part", actions);
  }, [
    assemblyOpen,
    nativePart,
    sheetMode,
    st.mode,
    st.sketchIntent,
    st.tool,
    st.ortho,
    st.moveMode,
    st.hasSelection,
    st.selectedFeatureId,
    st.selectedGhost,
    st.ghostCount,
    st.solidCount,
    st.sketchPoints,
    st.sketchSelCount,
    st.sketchLineSelCount,
    st.moveSnapHasBase,
    st.moveSnapActive,
    st.moveSnapLabel,
    st.sketchLocked,
    st.pendingSketch,
    st.tubeWall,
    st.sprocketTeeth,
    st.depth,
    st.dir,
    st.primKind,
    st.flangeLength,
    st.bendAngle,
    st.innerRadius,
    st.flangeReverse,
    st.edgeFilletPicked,
    st.filletRadius,
    st.measureCount,
    st.thickness,
    st.sheetFlat,
    st.hasSheetBase,
    st.selectedPlaneName,
    st.features,
    st.featureVersion,
    treeOpen,
    treeTab,
    hintOpen,
    swBusy,
    showStep,
    showDrawing,
    showLog,
    practiceOpen,
    refPanelOpen,
    refSiteId,
    nameCopied,
    faceFeatureId,
    selFeat,
  ]);

  const copyModel = async () => {
    setTopMoreOpen(false);
    const engine = engineRef.current;
    let project: Feudal3dClipboardProject | null = null;
    let thumb = "";
    if (assemblyOpen && liveProjectRef.current) {
      project = projectForClipboard(liveProjectRef.current as unknown as Feudal3dClipboardProject);
    } else if (nativePart?.nativeBodies?.length) {
      project = buildFeudal3dClipboardProject({
        name: nativePart.name,
        nativeBodies: nativePart.nativeBodies,
        features: nativePart.features,
      });
      thumb = engine?.clipboardThumbnail() ?? "";
    } else if (engine) {
      project = buildFeudal3dClipboardProject(engine.clipboardModel());
      thumb = engine.clipboardThumbnail();
    }
    if (!project || (!project.components.length && !Object.keys(project.parts).length)) {
      setClipNote("没有可复制的模型");
      return;
    }
    if (thumb) thumb = await shrinkImageDataUrl(thumb);
    if (!thumb) thumb = thumbnailFromProject(project);
    const text = encodeFeudal3dClipboard(project, thumb);
    const how = await copyFeudal3dModelText(text, `${feudal3dClipboardFileStem(project.name)}.f3d.json`);
    const note = how === "clipboard"
      ? `已复制模型「${project.name}」，可在另一台 Feudal3D 粘贴`
      : how === "download"
        ? `剪贴板不可用，已下载「${project.name}」模型文件`
        : "复制模型失败";
    setClipNote(note);
    appendFeudal3dLog(how === "failed" ? "error" : "ok", note);
  };

  const pasteModel = async () => {
    setTopMoreOpen(false);
    const text = await readFeudal3dClipboardText();
    const parsed = text ? parseFeudal3dClipboard(text) : null;
    if (!parsed) {
      setClipNote("剪贴板里不是 Feudal3D 模型");
      appendFeudal3dLog("error", "粘贴模型失败", "剪贴板不是 feudal3dClipboard v1");
      return;
    }
    const thumb = parsed.thumb || thumbnailFromProject(parsed.project);
    try {
      const saved = await savePastedFeudal3dProject(parsed.project, parsed.project.name || "未命名零件", thumb);
      setClipNote(saved.message);
      appendFeudal3dLog("ok", saved.message);
      setNativePart(null);
      setPendingPart(null);
      setCaptureAssembly(false);
      setRecentOnAssembly(false);
      setAssemblyIncoming(parsed.project);
      setAssemblyOpen(true);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setClipNote(`粘贴失败：${message}`);
      appendFeudal3dLog("error", "粘贴模型失败", message);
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
    <div style={pageRowStyle} id="feudal3d-page-row">
    <div className="feudal3d-page" style={pageStyle}>
      {standaloneMesh ? (
        <Feudal3dStandaloneView
          handoff={standaloneMesh}
          onClose={() => {
            clearFeudal3dMeshHandoff();
            setStandaloneMesh(null);
          }}
        />
      ) : null}
      {assemblyOpen && (
        <Feudal3dAssembly
          captureOnOpen={captureAssembly}
          incomingSnapshot={assemblyIncoming}
          onIncomingConsumed={() => setAssemblyIncoming(null)}
          initialRecentOpen={recentOnAssembly}
          onLiveSnapshot={(snap) => { liveProjectRef.current = snap; }}
          onCopyModel={() => { void copyModel(); }}
          onPasteModel={() => { void pasteModel(); }}
          onClose={() => { setRecentOnAssembly(false); setAssemblyOpen(false); }}
          onOpenPart={(part) => {
            setAssemblyOpen(false);
            const handoffName = feudal3dPartNameOf(part.name);
            if (part.sheet && engineRef.current) {
              // 钣金件：直接进钣金工作区，按采集的定义装载（基体法兰 + 边线法兰树）
              engineRef.current.applyDocument({
                ...FEUDAL3D_DEMO_DOCUMENT,
                savedAt: Date.now(),
                workspace: "sheet",
                partName: handoffName,
                thickness: part.sheet.thickness,
                kFactor: part.sheet.kFactor,
                dir: part.sheet.dir,
                sheet: part.sheet,
              }, `已载入钣金零件：${part.name}`);
              return;
            }
            engineRef.current?.setWorkspace("solid");
            engineRef.current?.setPartName(handoffName);
            if(part.nativeBodies)setNativePart(part);else setPendingPart(part);
          }}
        />
      )}
      <div ref={hostRef} style={hostStyle} />
      {!assemblyOpen && <Feudal3dGamepadMenuOverlay />}
      {!assemblyOpen && <Feudal3dGamepadRadialOverlay />}

      {nativePart&&engineRef.current&&<Feudal3dNativePartEditor engineMessage={st.message} mode={st.mode} tool={st.tool} sprocketTeeth={st.sprocketTeeth} moveMode={st.moveMode} hasSelection={st.hasSelection||st.selectedFeatureId!=null} selectedGhost={st.selectedGhost} ghostCount={st.ghostCount} solidSizes={st.solidSizes} part={nativePart} engine={engineRef.current} onClose={()=>{setNativePart(null);setCaptureAssembly(false);setAssemblyOpen(true);}}/>}
      {!nativePart&&<>
      {/* 左上：状态提示 + 特征树 */}
      <div style={hintChipStyle}>
        <div style={{ ...cardStyle, maxWidth: "min(420px, calc(100vw - 24px))", overflow: "visible" }}>
          {hintOpen ? <div style={{ marginTop: 4, color: "#4b5563" }}>{modeHint(st)}</div> : null}
          {st.message ? <div style={msgStyle}>{st.message}</div> : null}
          {clipNote ? <div style={msgStyle}>{clipNote}</div> : null}
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <div ref={topMoreRef} style={{ position: "relative", display: "inline-flex", flexShrink: 0, overflow: "visible" }}>
              <button
                type="button"
                style={topMoreOpen ? miniPrimaryBtnStyle : miniBtnStyle}
                title="更多：说明 / 编辑 / 创建 / 导出 / 特征树 / 复刻SW / 装配 / 最近项目 / 工程图 / 日志"
                aria-haspopup="menu"
                aria-expanded={topMoreOpen}
                onClick={() => setTopMoreOpen((v) => !v)}
              >
                更多{topMoreOpen ? "▴" : "▾"}
              </button>
              {st.mode === "sketch" ? (
                <button
                  type="button"
                  style={miniBtnStyle}
                  title="退出草图，回到选择模式（Esc 同效；未确认的绘制/修改不生效）"
                  onClick={() => eng()?.cancelSketch()}
                >
                  退出草图
                </button>
              ) : null}
              {topMoreOpen && topMorePos ? (
                <div role="menu" style={{ ...topMoreMenuStyle, top: topMorePos.top, left: topMorePos.left, maxHeight: `calc(100dvh - ${topMorePos.top + 8}px)`, overflowY: "auto" }}>
                  <div style={menuSectionStyle}>建模</div>
                  {st.mode === "select" || st.mode === "sketch" ? (
                    <button type="button" role="menuitem" style={topMoreItemPrimaryStyle} title="在所选面或上视基准面上新建草图" onClick={() => { setTopMoreOpen(false); eng()?.beginCreateSketch(); }}>草图</button>
                  ) : null}
                  {st.mode === "select" && !sheetMode ? (
                    <button type="button" role="menuitem" style={topMoreItemPrimaryStyle} title="在 SolidWorks 里新建零件，按特征树生成相同模型并保存；结果记入日志" disabled={swBusy} onClick={() => { setTopMoreOpen(false); void generateInSolidWorks(); }}>{swBusy ? "生成中…" : "生成SW"}</button>
                  ) : null}
                  <div style={menuSectionStyle}>工作区</div>
                  <div role="group" aria-label="工作区切换" style={{ display: "flex", gap: 4, padding: "0 0 2px" }}>
                    <button type="button" role="menuitem" style={sheetMode ? topMoreItemPrimaryStyle : topMoreItemStyle} title="钣金：基体法兰 + 边线折弯" onClick={() => {
                      if (sheetMode) return;
                      if (st.solidCount > 0 && !window.confirm("进入钣金会清空当前实体模型，继续？")) return;
                      setTopMoreOpen(false);
                      eng()?.setWorkspace("sheet");
                    }}>{sheetMode ? "钣金 ✓" : "钣金"}</button>
                    <button type="button" role="menuitem" style={!sheetMode ? topMoreItemPrimaryStyle : topMoreItemStyle} title="实体拉伸建模" onClick={() => {
                      if (!sheetMode) return;
                      if (st.hasSheetBase && !window.confirm("返回实体会清空当前钣金件，继续？")) return;
                      setTopMoreOpen(false);
                      eng()?.setWorkspace("solid");
                    }}>{!sheetMode ? "实体 ✓" : "实体"}</button>
                  </div>
                  {sheetMode ? (
                    <div role="group" aria-label="钣金参数" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", padding: "2px 0" }}>
                      <span style={editLabelStyle}>板厚</span>
                      <input type="number" style={{ ...depthInputStyle, width: 56 }} value={st.thickness} min={0.5} step={0.5} onChange={(e) => eng()?.setSheetThickness(Number(e.target.value))} />
                      <span style={editLabelStyle} title="展开按 Type4 外尺寸减扣除；K 仅用于非 90°。内 R≤5 用 0.35，超过 5mm 用 0.5">K {sheetKFactor(st.innerRadius)}</span>
                      <button type="button" style={segBtnStyle(st.sheetFlat)} title="按 K 因子把折弯展开到草图面" onClick={() => eng()?.setSheetFlat(!st.sheetFlat)}>展开</button>
                    </div>
                  ) : null}
                  {st.mode === "select" && !sheetMode ? (
                    <div role="group" aria-label="SolidWorks 保存路径" style={{ display: "flex", padding: "2px 0" }}>
                      <input
                        type="text"
                        style={{ ...swPathInputStyle, minWidth: 140, fontSize: 11 }}
                        title="新零件保存路径（.sldprt，已存在会被拒绝以防覆盖）"
                        value={swPath}
                        onChange={(e) => setSwPath(e.target.value)}
                        placeholder="C:\my_data\feudal3d_models\F3D-xxxx.sldprt"
                      />
                    </div>
                  ) : null}
                  <div style={{ height: 1, background: "#e5eaf1", margin: "2px 0" }} />
                  <button type="button" role="menuitem" style={hintOpen ? topMoreItemPrimaryStyle : topMoreItemStyle} title="展开/收起随模式变化的操作说明" onClick={() => { setTopMoreOpen(false); setHintOpen((v) => !v); }}>{hintOpen ? "说明 ✓" : "操作说明"}</button>
                  <button type="button" role="menuitem" style={moreSub === "edit" ? topMoreItemPrimaryStyle : topMoreItemStyle} aria-expanded={moreSub === "edit"} onClick={() => setMoreSub(moreSub === "edit" ? null : "edit")}>编辑{moreSub === "edit" ? "▴" : "▸"}</button>
                  {moreSub === "edit" ? (
                    <div role="group" aria-label="编辑" style={moreSubGroupStyle}>
                      <button type="button" role="menuitem" style={topMoreItemStyle} title="撤销最近一次操作" onClick={() => { setTopMoreOpen(false); eng()?.undo(); }}>撤销</button>
                      {st.mode === "sketch" ? (
                        <button type="button" role="menuitem" style={topMoreItemStyle} title="删除草图里选中的线条（Delete；矩形/圆整图删除，自由折线按段删除）" disabled={!st.sketchLineSelCount} onClick={() => { setTopMoreOpen(false); eng()?.deleteSelectedSketchLines(); }}>删除所选线条</button>
                      ) : null}
                      <button type="button" role="menuitem" style={topMoreItemStyle} title={sheetMode ? "清空钣金" : "删除全部实体，只留基座"} onClick={() => { setTopMoreOpen(false); eng()?.resetAll(); }}>重置</button>
                    </div>
                  ) : null}
                  <button type="button" role="menuitem" style={moreSub === "create" ? topMoreItemPrimaryStyle : topMoreItemStyle} aria-expanded={moreSub === "create"} onClick={() => setMoreSub(moreSub === "create" ? null : "create")}>创建{moreSub === "create" ? "▴" : "▸"}</button>
                  {moreSub === "create" ? (
                    <div role="group" aria-label="创建" style={moreSubGroupStyle}>
                      <button type="button" role="menuitem" style={topMoreItemStyle} title="在所选面或上视基准面上新建草图" onClick={() => { setTopMoreOpen(false); eng()?.beginCreateSketch(); }}>草图</button>
                      {sheetMode ? (
                        <>
                          <button type="button" role="menuitem" style={st.hasSheetBase ? topMoreItemPrimaryStyle : topMoreItemStyle} title="在钣金边上创建边线法兰" disabled={!st.hasSheetBase || st.sheetFlat} onClick={() => { setTopMoreOpen(false); eng()?.enterEdgeFlange(); }}>钣金法兰</button>
                          <button type="button" role="menuitem" style={st.hasSheetBase ? topMoreItemPrimaryStyle : topMoreItemStyle} title="先选法兰或切除，或点此后再点选对象" disabled={!st.hasSheetBase} onClick={() => { setTopMoreOpen(false); eng()?.beginCreatePattern(); }}>线性阵列</button>
                        </>
                      ) : (
                        <button type="button" role="menuitem" style={topMoreItemStyle} title="点选侧边倒圆角" disabled={!st.hasSelection} onClick={() => { setTopMoreOpen(false); eng()?.enterEdgeFillet(); }}>倒圆角</button>
                      )}
                      <button type="button" role="menuitem" style={topMoreItemStyle} title="点选两个平面，测量垂直距离" onClick={() => { setTopMoreOpen(false); eng()?.enterMeasure(); }}>测量</button>
                    </div>
                  ) : null}
                  <button type="button" role="menuitem" style={moreSub === "export" ? topMoreItemPrimaryStyle : topMoreItemStyle} aria-expanded={moreSub === "export"} onClick={() => setMoreSub(moreSub === "export" ? null : "export")}>导出{moreSub === "export" ? "▴" : "▸"}</button>
                  {moreSub === "export" ? (
                    <div role="group" aria-label="导出" style={moreSubGroupStyle}>
                      <button type="button" role="menuitem" style={topMoreItemStyle} title="把当前模型导出为 .3mf（毫米，Z 朝上），可直接用切片软件打开" disabled={st.solidCount === 0} onClick={() => { setTopMoreOpen(false); eng()?.download3mf(); }}>导出 3MF</button>
                      <button type="button" role="menuitem" style={topMoreItemStyle} title="导出 STL（毫米，Z 朝上）。一个实体直接下 .stl；多个实体打成 zip，每个实体一个文件" disabled={st.solidCount === 0} onClick={() => { setTopMoreOpen(false); eng()?.downloadStl(); }}>导出 STL</button>
                    </div>
                  ) : null}
                  <button type="button" role="menuitem" style={treeOpen ? topMoreItemPrimaryStyle : topMoreItemStyle} title="展开/收起特征树（快捷键 F9）" onClick={() => { setTopMoreOpen(false); setTreeOpen((v) => !v); }}>特征树（{st.features.length}）</button>
                  <button type="button" role="menuitem" style={topMoreItemStyle} title="打开草图工具/视图菜单栏（适应窗口/正交/移动/透明/绘制工具/导入参考模型都在里面；手柄可用 LT）" onClick={() => { setTopMoreOpen(false); toggleFeudal3dGamepadLtMenu(); }}>草图菜单 / 工具</button>
                  <div style={{ height: 1, background: "#e5eaf1", margin: "2px 0" }} />
                  <div style={menuSectionStyle}>项目</div>
                  <button type="button" role="menuitem" style={topMoreItemPrimaryStyle} onClick={() => { setTopMoreOpen(false); setCaptureAssembly(true); setAssemblyOpen(true); }}>复刻当前 SW</button>
                  <button type="button" role="menuitem" style={topMoreItemStyle} onClick={() => { setTopMoreOpen(false); setCaptureAssembly(false); setAssemblyOpen(true); }}>装配</button>
                  <button type="button" role="menuitem" style={topMoreItemStyle} title="打开最近打开过的 Feudal3D 项目" onClick={() => { setTopMoreOpen(false); setCaptureAssembly(false); setRecentOnAssembly(true); setAssemblyOpen(true); }}>最近项目</button>
                  <button type="button" role="menuitem" style={topMoreItemStyle} title="把当前零件或已打开的项目复制到剪贴板，公网和本地可以互相粘贴" onClick={() => { void copyModel(); }}>复制模型</button>
                  <button type="button" role="menuitem" style={topMoreItemStyle} title="从剪贴板读入另一台 Feudal3D 复制的模型，保存进最近项目并打开" onClick={() => { void pasteModel(); }}>粘贴模型</button>
                  <div style={menuSectionStyle}>出图</div>
                  <button type="button" role="menuitem" style={topMoreItemStyle} title="打开 STEP/STP 文件预览（本地 OpenCascade 解析，首次使用才加载内核）" onClick={() => { setTopMoreOpen(false); setShowStep(true); }}>STEP 预览</button>
                  <button type="button" role="menuitem" style={topMoreItemStyle} title="按当前模型出 A4 工程图（四视图 + 钣金下料展开），可下载 SVG/PNG" onClick={() => { setTopMoreOpen(false); setShowDrawing(true); }}>工程图</button>
                  <div style={{ display: "grid", width: "100%" }} onClick={() => setTopMoreOpen(false)}>
                    <Feudal3dRegionScreenshot partName={!assemblyOpen ? st.partName || undefined : undefined} buttonStyle={topMoreItemStyle} />
                  </div>
                  <div style={menuSectionStyle}>参考</div>
                  <button
                    type="button"
                    role="menuitem"
                    style={refPanelOpen || moreSub === "sites" ? topMoreItemPrimaryStyle : topMoreItemStyle}
                    title="机械模型/图纸参考站：懒石网可内嵌，其它站在右半屏打开"
                    aria-expanded={moreSub === "sites"}
                    onClick={() => setMoreSub(moreSub === "sites" ? null : "sites")}
                  >
                    模型参考站点{moreSub === "sites" ? "▴" : "▾"}
                  </button>
                  {moreSub === "sites" ? (
                    <div role="group" aria-label="模型参考站点列表" style={moreSubGroupStyle}>
                      {refPanelOpen ? (
                        <button
                          type="button"
                          role="menuitem"
                          style={topMoreItemStyle}
                          title="关闭右侧参考面板"
                          onClick={() => { setTopMoreOpen(false); setRefPanelOpen(false); }}
                        >
                          关闭参考面板
                        </button>
                      ) : null}
                      {MODEL_REF_SITES.map((site) => {
                        const active = refPanelOpen && refSiteId === site.id;
                        return (
                          <button
                            key={site.id}
                            type="button"
                            role="menuitem"
                            style={active ? topMoreItemPrimaryStyle : topMoreItemStyle}
                            title={site.tip || site.url}
                            onClick={() => {
                              setRefSiteId(site.id);
                              try { window.localStorage.setItem("feudal3d.modelRef.siteId", site.id); } catch { /* ignore */ }
                              setPracticeOpen(false);
                              setRefPanelOpen(true);
                              setTopMoreOpen(false);
                              if (site.embed === "external") {
                                openRefSitePopup(site.url, `feudal3d-ref-${site.id}`);
                              }
                            }}
                          >
                            {site.label}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    style={practiceOpen ? topMoreItemPrimaryStyle : topMoreItemStyle}
                    title="每日练习：右侧参考图 + 分步计时，对照图纸手动建模"
                    onClick={() => {
                      setTopMoreOpen(false);
                      setPracticeOpen((v) => {
                        const next = !v;
                        if (next) setRefPanelOpen(false);
                        return next;
                      });
                    }}
                  >
                    每日练习{practiceOpen ? " ✓" : ""}
                  </button>
                  <button type="button" role="menuitem" style={topMoreItemStyle} title="建模操作与生成到 SolidWorks 的结果日志" onClick={() => { setTopMoreOpen(false); setShowLog(true); }}>日志{logRecords.length > 0 ? ` ${logRecords.length}` : ""}</button>
                  {st.partName ? (
                    <button type="button" role="menuitem" style={topMoreItemStyle} title={`复制当前零件名：${st.partName}`} onClick={() => void copyPartName()}>{nameCopied ? "已复制 ✓" : "复制零件名"}</button>
                  ) : null}
                </div>
              ) : null}
            </div>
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
                      title={`${featureSummary(f)}\nbbox [${f.bbox.min.join(", ")}] → [${f.bbox.max.join(", ")}]\n视图里单击编辑、双击进草图；此处点选特征可改尺寸`}
                      onClick={() => eng()?.selectFeature(f.id)}
                    >
                      <span style={treeItemNameStyle}>{f.name}</span>
                      <span style={treeItemTypeStyle}>
                        {featureTypeLabel(f)}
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
                features={st.features}
                onRename={(name) => eng()?.renameFeature(selFeat.id, name)}
                onDir={(dir) => eng()?.setExtrudeDir(selFeat.id, dir)}
                onFlange={(patch) => eng()?.updateEdgeFlange(selFeat.id, patch)}
                onSheetFeature={(patch) => eng()?.updateSheetFeature(selFeat.id, patch)}
                onFit={() => eng()?.fitFeature(selFeat.id)}
                onPickPatternSeed={() => eng()?.beginPatternSeedPick(selFeat.id)}
                onDelete={() => eng()?.deleteFeature(selFeat.id)}
                onClose={() => eng()?.clearFeatureSelection()}
              />
            ) : null}
          </div>
        ) : null}
      </div>

      {/* 右侧悬浮工具条已并入左上角「更多 → 草图菜单 / 工具」 */}

      </>}
      {/* 底部：随模式变化的操作面板 */}
      {st.mode === "select" && (st.hasSelection || st.selectedPlaneName || st.pendingSketch) ? (
        <div style={bottomBarStyle}>
          {st.selectedPlaneName ? (
            <>
              <span>
                已选中 <b>{st.selectedPlaneName}</b>
              </span>
              <button
                type="button"
                style={primaryBtnStyle}
                title="在这个基准面上画草图"
                onClick={() => eng()?.enterSketch()}
              >
                草图
              </button>
              <button type="button" style={btnStyle} onClick={() => eng()?.clearSelection()}>
                取消选择
              </button>
            </>
          ) : (
            <>
              <span>{st.selectedSurface==="cylinder"?"已选中圆柱面":st.selectedSurface==="curved"?"已选中曲面":"已选中一个面"}</span>
              {st.hasSelection ? (
                <button
                  type="button"
                  style={primaryBtnStyle}
                  title="在这个面上画草图；画完退出草图不清空，可拖中心手柄拉伸/切除"
                  onClick={() => eng()?.enterSketch()}
                >
                  草图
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
              {st.hasSelection ? (
                <button
                  type="button"
                  style={st.selectedGhost ? primaryBtnStyle : btnStyle}
                  title={st.selectedGhost ? "恢复这个实体" : "把这个实体画成半透明，方便看被挡住的结构"}
                  onClick={() => eng()?.toggleSelectedGhost()}
                >
                  {st.selectedGhost ? "取消透明" : "透明"}
                </button>
              ) : null}
              {st.hasSelection ? (
                <button type="button" style={btnStyle} onClick={() => eng()?.clearSelection()}>
                  取消选择
                </button>
              ) : null}
            </>
          )}
          {st.pendingSketch ? (
            <>
              <span style={{ color: "#7c3aed", fontWeight: 600 }}>
                {st.pendingDepth != null
                  ? st.pendingDepth >= 0
                    ? `拉伸 ${st.pendingDepth} mm…`
                    : `切除 ${Math.abs(st.pendingDepth)} mm…`
                  : "已留草图：拖紫色中心手柄上下拉伸（往下拖=切除）"}
              </span>
              <button
                type="button"
                style={btnStyle}
                title="清掉保留的草图（模型上紫色线条）"
                onClick={() => eng()?.clearPendingSketch()}
              >
                清除草图
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {/* 草图模式不显示底栏：工具/状态在右侧「菜单」或 LT 打开的草图菜单栏里 */}

      {st.mode === "extrude" || st.mode === "baseFlange" ? (
        <div style={bottomBarStyle}>
          <span>{st.mode === "baseFlange" ? "板厚" : "拉伸深度"}</span>
          <button
            type="button"
            style={{ ...btnStyle, padding: "7px 12px" }}
            title="深度 -5"
            onClick={() => eng()?.setDepth(st.depth - 5)}
          >
            −
          </button>
          <KeypadNumberInput
            style={depthInputStyle}
            ariaLabel="拉伸深度"
            title="拉伸深度"
            value={Math.round(st.depth * 10) / 10}
            onInput={(v) => eng()?.setDepth(v)}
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
          {st.primKind === "tube" && st.mode === "extrude" ? (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={editLabelStyle}>壁厚</span>
              <KeypadNumberInput
                style={{ ...depthInputStyle, width: 60 }}
                ariaLabel="壁厚"
                title="壁厚"
                value={Math.round(st.tubeWall * 10) / 10}
                onInput={(v) => eng()?.setTubeWall(v)}
              />
            </div>
          ) : null}
          <button type="button" style={btnStyle} onClick={() => eng()?.backToSketch()}>
            返回草图
          </button>
          <SketchTransformEntries active={sketchXform} onSelect={setSketchXform} />
          <button
            type="button"
            style={primaryBtnStyle}
            onClick={() => (st.mode === "baseFlange" ? eng()?.confirmBaseFlange() : eng()?.confirmExtrude())}
          >
            {st.mode === "baseFlange" ? "生成基体法兰" : "生成实体"}
          </button>
          {sketchXform ? (
            <div style={{ ...sketchBarPanelStyle, flex: "1 1 100%", width: "100%" }}>
              <SketchXformPanel eng={eng() ?? null} kind={sketchXform} />
            </div>
          ) : null}
        </div>
      ) : null}

      {st.mode === "edgeFlange" ? (
        <div style={bottomBarStyle}>
          <span>{st.edgeFilletPicked ? "已选边线" : "点击面上靠近目标边的位置（自动吸附）"}</span>
          <span style={editLabelStyle}>长度</span>
          <input type="number" style={{ ...depthInputStyle, width: 64 }} value={st.flangeLength} min={1} step={1} onChange={(e) => eng()?.setFlangeLength(Number(e.target.value))} />
          <span style={editLabelStyle}>折弯°</span>
          <input type="number" style={{ ...depthInputStyle, width: 56 }} value={st.bendAngle} min={1} max={179} step={5} onChange={(e) => eng()?.setBendAngle(Number(e.target.value))} />
          <label><input type="checkbox" checked={!!st.flangeReverse} onChange={(e) => eng()?.setFlangeReverse(e.target.checked)} />反向</label>
          <span style={editLabelStyle}>内半径</span>
          <input type="number" style={{ ...depthInputStyle, width: 56 }} value={st.innerRadius} min={0.2} step={0.5} onChange={(e) => eng()?.setInnerRadius(Number(e.target.value))} />
          <button type="button" style={btnStyle} onClick={() => eng()?.exitEdgeFlange()}>取消</button>
          <button
            type="button"
            style={st.edgeFilletPicked ? primaryBtnStyle : { ...primaryBtnStyle, ...disabledBtnStyle }}
            disabled={!st.edgeFilletPicked}
            onClick={() => eng()?.confirmEdgeFlange()}
          >
            确认法兰
          </button>
        </div>
      ) : null}

      {st.mode === "measure" ? (
        <div style={bottomBarStyle}>
          <span>
            {st.measureCount === 0
              ? "点选第一个平面"
              : st.measureCount === 1
                ? "已选 1 个面，再点选第二个平面"
                : st.measureDistance == null
                  ? "两个面不平行"
                  : `垂直距离 ${st.measureDistance.toFixed(1)} mm`}
          </span>
          <button type="button" style={btnStyle} onClick={() => eng()?.exitMeasure()}>
            完成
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
      {showDrawing && engineRef.current ? (
        <Feudal3dDrawingPanel engine={engineRef.current} onClose={() => setShowDrawing(false)} />
      ) : null}
      {showLog ? <Feudal3dLogView onClose={() => setShowLog(false)} /> : null}
      {showStep ? <Feudal3dStepPreview onClose={() => setShowStep(false)} /> : null}
      {!nativePart && shotActive ? (
        <Feudal3dRegionScreenshot
          partName={st.partName || undefined}
          autoStart
          onClosed={() => setShotActive(false)}
        />
      ) : null}
      <Feudal3dHarnessReference />
    </div>
    {refPanelOpen ? <Feudal3dReferencePanel siteId={refSiteId} onSiteIdChange={setRefSiteId} onClose={() => setRefPanelOpen(false)} /> : null}
    {practiceOpen ? (
      <Feudal3dDailyPracticePanel
        featureVersion={st.featureVersion}
        features={st.features}
        onClose={() => setPracticeOpen(false)}
      />
    ) : null}
    </div>
  );
}
