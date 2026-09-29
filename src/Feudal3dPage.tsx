import {hintChipStyle,cardStyle,titleStyle,modeBadgeStyle,msgStyle,treePanelStyle,treeTabRowStyle,treeTabBtnStyle,treeListStyle,treeItemStyle,treeItemSelectedStyle,treeItemNameStyle,treeItemTypeStyle,codePreStyle,miniBtnStyle,miniPrimaryBtnStyle,sketchBarStackStyle,sketchBarRowStyle,sketchBarGroupStyle,sketchBarGroupLabelStyle,sketchBarSepStyle,sketchBarPanelStyle} from "./feudal3dPanelStyles";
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
import { Feudal3dGamepadMenuOverlay, Feudal3dGamepadRadialOverlay, registerFeudal3dGamepadMenu, setFeudal3dGamepadMenuStatus, toggleFeudal3dGamepadLtMenu, useFeudal3dGamepadRadial, type Feudal3dGamepadMenuAction } from "./feudal3dGamepad";
import { buildInSolidWorks, defaultSwDocumentPath } from "./feudal3dSwBuild";
import Feudal3dLogView from "./Feudal3dLogView";
import Feudal3dDrawingPanel from "./Feudal3dDrawingPanel";
import Feudal3dStepPreview from "./Feudal3dStepPreview";
import Feudal3dRegionScreenshot from "./Feudal3dRegionScreenshot";
import Feudal3dAssembly, { type Feudal3dPartHandoff } from "./Feudal3dAssembly";
import { getFeudal3dLog, subscribeFeudal3dLog, appendFeudal3dLog, copyFeudal3dText, feudal3dPartNameOf } from "./feudal3dLog";
import { FEUDAL3D_VIEW_EVENT, setAgentPageState, type Feudal3dView } from "./agentPageApi";
import { FEUDAL3D_DEMO_DOCUMENT, feudal3dAssemblyOpenApiUrl, loadLastFeudal3dDocument, saveLastFeudal3dDocument } from "./feudal3dDocument";
import { onDocChanged } from "./docBus";
import { sheetKFactor } from "./feudal3dSheet";

/**
 * Feudal3D：自研三维建模页（面向平板触摸操作）。
 * 建模流程：点选面（或「上视」原点基准面）→ 面上画草图（自由绘制 / 矩形 / 圆形 / 六角形）→ 拉伸成体。
 * 矩形/圆形自动生成尺寸标注与放置位置标注（距面左下角），点击标注可直接改数值/位置。
 * 选中侧面可进入倒圆角：点选平行于拉伸方向的边线，设半径生成圆角（可撤销）。
 * 测量：点选两个平面，显示沿法向的垂直距离（须平行）。
 * 特征编辑：单击实体面编辑该特征（3D 上显示尺寸，点标注改数值）；双击实体面进入草图。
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
  sketchSelCount: 0,
  sketchLineSelCount: 0,
  measureCount: 0,
  measureDistance: null,
  moveMode: false,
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
  return ({box:'基体',extrude:'拉伸',fillet:'圆角',baseFlange:'基体法兰',edgeFlange:'边线法兰',cut:'切除',linearPattern:'线性阵列'})[f.type];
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




type SketchEngOps = {
  mirrorSketch: (line: "horizontal" | "vertical") => void;
  patternSketchLinear: (axis: "x" | "y", count: number, spacing: number) => void;
  patternSketchCircular: (count: number, around: "origin" | "center") => void;
} | null;

/** L3：镜像 / 线性阵列 / 环形阵列（仅在展开时占用空间） */
function SketchArrayBar({ eng }: { eng: SketchEngOps }) {
  const [line, setLine] = useState<"horizontal" | "vertical">("vertical");
  const [axis, setAxis] = useState<"x" | "y">("x");
  const [count, setCount] = useState(3);
  const [spacing, setSpacing] = useState(40);
  const [ring, setRing] = useState(4);
  const [around, setAround] = useState<"origin" | "center">("origin");
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
      <div style={sketchBarGroupStyle}>
        <span style={sketchBarGroupLabelStyle}>镜像</span>
        <button type="button" style={segBtnStyle(line === "vertical")} onClick={() => setLine("vertical")}>左右</button>
        <button type="button" style={segBtnStyle(line === "horizontal")} onClick={() => setLine("horizontal")}>上下</button>
        <button type="button" style={miniPrimaryBtnStyle} title="左右关于草图 X=0，上下关于 Y=0。轮廓压在轴上时改为贴着外边界镜像" onClick={() => eng?.mirrorSketch(line)}>镜像</button>
      </div>
      <span style={sketchBarSepStyle} />
      <div style={sketchBarGroupStyle}>
        <span style={sketchBarGroupLabelStyle}>线性阵列</span>
        <button type="button" style={segBtnStyle(axis === "x")} onClick={() => setAxis("x")}>X</button>
        <button type="button" style={segBtnStyle(axis === "y")} onClick={() => setAxis("y")}>Y</button>
        <input type="number" style={{ ...depthInputStyle, width: 52 }} min={2} max={40} step={1} value={count} aria-label="线性阵列数量" onChange={(e) => setCount(Number(e.target.value))} />
        <input type="number" style={{ ...depthInputStyle, width: 64 }} step={1} value={spacing} aria-label="线性阵列间距" onChange={(e) => setSpacing(Number(e.target.value))} />
        <button type="button" style={miniPrimaryBtnStyle} title="数量含原轮廓，间距为相邻间距（mm）" onClick={() => eng?.patternSketchLinear(axis, count, spacing)}>阵列</button>
      </div>
      <span style={sketchBarSepStyle} />
      <div style={sketchBarGroupStyle}>
        <span style={sketchBarGroupLabelStyle}>环形</span>
        <input type="number" style={{ ...depthInputStyle, width: 52 }} min={2} max={36} step={1} value={ring} aria-label="环形阵列数量" onChange={(e) => setRing(Number(e.target.value))} />
        <button type="button" style={segBtnStyle(around === "origin")} onClick={() => setAround("origin")}>绕原点</button>
        <button type="button" style={segBtnStyle(around === "center")} onClick={() => setAround("center")}>绕中心</button>
        <button type="button" style={miniPrimaryBtnStyle} title="数量含原轮廓，绕草图原点或轮廓中心均布" onClick={() => eng?.patternSketchCircular(ring, around)}>环形阵列</button>
      </div>
    </div>
  );
}

/** 次要「镜像/阵列」折叠入口：默认收起，减少草图底栏噪音 */
function SketchTransformToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      style={open ? miniPrimaryBtnStyle : miniBtnStyle}
      title="镜像、线性阵列、环形阵列（次要变换）"
      aria-expanded={open}
      onClick={onToggle}
    >
      镜像/阵列 {open ? "▴" : "▾"}
    </button>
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

/** 顶栏二级菜单：低频入口收进「更多」，点按钮外部任意处关闭 */
function TopMoreMenu({ items }: { items: { label: string; title?: string; onClick: () => void }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <span style={{ position: "relative", display: "inline-flex" }}>
      <button type="button" style={open ? miniPrimaryBtnStyle : miniBtnStyle} onClick={() => setOpen((v) => !v)}>
        更多 {open ? "▲" : "▼"}
      </button>
      {open ? (
        <>
          <div style={{ position: "fixed", inset: 0, zIndex: 60 }} onPointerDown={() => setOpen(false)} />
          <div
            style={{
              position: "absolute", top: "calc(100% + 4px)", right: 0, zIndex: 61,
              background: "#fff", border: "1px solid #d9dfe8", borderRadius: 10,
              boxShadow: "0 4px 16px rgba(31,41,55,0.16)", padding: 6,
              display: "flex", flexDirection: "column", gap: 4, minWidth: 170,
            }}
          >
            {items.map((it) => (
              <button
                key={it.label}
                type="button"
                style={{ ...miniBtnStyle, textAlign: "left" }}
                title={it.title}
                onClick={() => { setOpen(false); it.onClick(); }}
              >
                {it.label}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </span>
  );
}
function IconFit() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M4 4h6v2H6v4H4V4zm10 0h6v6h-2V6h-4V4zM4 14h2v4h4v2H4v-6zm16 0v6h-6v-2h4v-4h2z" />
      <rect x="10.2" y="10.2" width="3.6" height="3.6" />
    </svg>
  );
}

function IconMove() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M11 3h2v4.2l1.8-1.8 1.4 1.4L12 11 7.8 6.8l1.4-1.4L11 7.2V3zm0 18v-4.2l-1.8 1.8-1.4-1.4L12 13l4.2 4.2-1.4 1.4L13 16.8V21h-2zM3 11h4.2L5.4 9.2l1.4-1.4L11 12l-4.2 4.2-1.4-1.4L7.2 13H3v-2zm18 0v2h-4.2l1.8 1.8-1.4 1.4L13 12l4.2-4.2 1.4 1.4L16.8 11H21z" />
    </svg>
  );
}

function IconOrtho() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 2.8l8.2 4.6v9.2L12 21.2l-8.2-4.6V7.4L12 2.8zm0 2.3L6.4 8.2l5.6 3.1 5.6-3.1L12 5.1zM5.8 10v5.9l5.2 2.9v-5.9L5.8 10zm12.4 0l-5.2 2.9v5.9l5.2-2.9V10z" />
    </svg>
  );
}

function modeHint(st: Feudal3dState): string {
  if (st.moveMode) return "移动模式：按住零件拖动平移，视角保持不变；空白处拖动平移视图，滚轮缩放；Esc 退出";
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
    return `已选中 ${st.selectedPlaneName}：直接进入草图拉伸，模型为空也能开始建模`;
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
      return "修改草图：点选线条后可删除或镜像/阵列；拖框选顶点平移。点空白退出。";
    }
    if (st.tool === "rect") {
      return "矩形：在面上按住拖动画出矩形，松开自动生成宽/高与距面左下角位置标注（点击标注可改数值/位置）";
    }
    if (st.tool === "circle") {
      return "圆形：按住从圆心拖出半径，松开自动生成直径与圆心距面左下角位置标注（点击标注可改数值/位置）";
    }
    if (st.tool === "tube") {
      return "方管：按住拖出外框截面，底栏设壁厚，拉伸即成空心管；生成即带内外圆角（内角默认 R1，外角 = R内 + 壁厚），可在倒圆角面板修改";
    }
    if (st.tool === "hex") {
      return "六角形：按住从中心拖出外接半径，松开自动生成对边距离与中心位置标注（点击标注可改数值/位置）";
    }
    if (st.tool === "sprocket") {
      return "链轮：按住从中心拖出齿顶圆半径；底栏改齿数。拉伸后齿顶两侧倒角，不是方棱柱";
    }
    return "草图模式：拖动绘制，或用矩形/圆等工具。点选线条后可删除、镜像或阵列；未选中时镜像和阵列作用于整张草图。";
  }
  if (st.mode === "extrude") {
    return "拉伸预览：调整深度与方向，确认后生成实体；点击尺寸标注可直接修改数值";
  }
  return st.hasSelection
    ? "已选中面（橙色高亮）：可进入草图、倒圆角，或直接删除该特征；尺寸标注可点改"
    : "单击实体编辑特征，双击平面进草图；编辑或草图中点空白处退出";
}

export default function Feudal3dPage() {
  const [captureAssembly, setCaptureAssembly] = useState(false);
  const [assemblyOpen, setAssemblyOpen] = useState(false);
  const [recentOnAssembly, setRecentOnAssembly] = useState(false);
  const [assemblyIncoming, setAssemblyIncoming] = useState<unknown>(null);
  const [nativePart,setNativePart]=useState<Feudal3dPartHandoff|null>(null);
  const [pendingPart, setPendingPart] = useState<Feudal3dPartHandoff | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<Feudal3dEngine | null>(null);
  const [st, setSt] = useState<Feudal3dState>(initialState);
  const [nudgeX, setNudgeX] = useState(0);
  const [nudgeY, setNudgeY] = useState(0);
  const [sketchXformOpen, setSketchXformOpen] = useState(false);
  const [treeOpen, setTreeOpen] = useState(true);
  const [treeTab, setTreeTab] = useState<"tree" | "code">("tree");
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
  const sheetMode = st.workspace === "sheet";
  const ltMenu = useFeudal3dGamepadRadial();
  useEffect(() => {
    setSketchXformOpen(false);
  }, [st.mode, st.sketchIntent]);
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
            if (snap.sheet) void saveLastFeudal3dDocument(snap);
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
      if (doc.sheet) {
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
    const eng = () => engineRef.current;
    const actions: Feudal3dGamepadMenuAction[] = [];
    if (st.mode === "sketch") {
      if (st.sketchIntent === "edit") {
        actions.push(
          {
            id: "del-lines",
            label: "删除所选线条",
            group: "编辑",
            disabled: !st.sketchLineSelCount,
            run: () => eng()?.deleteSelectedSketchLines(),
          },
          { id: "mirror-lr", label: "镜像左右", group: "镜像", run: () => eng()?.mirrorSketch("vertical") },
          { id: "mirror-ud", label: "镜像上下", group: "镜像", run: () => eng()?.mirrorSketch("horizontal") },
          { id: "pattern-x", label: "阵列 X", group: "线性阵列", run: () => eng()?.patternSketchLinear("x", 3, 40) },
          { id: "pattern-y", label: "阵列 Y", group: "线性阵列", run: () => eng()?.patternSketchLinear("y", 3, 40) },
          { id: "ring-origin", label: "绕原点阵列", group: "环形", run: () => eng()?.patternSketchCircular(4, "origin") },
          { id: "ring-center", label: "绕中心阵列", group: "环形", run: () => eng()?.patternSketchCircular(4, "center") },
          { id: "confirm-edit", label: "确认修改", group: "完成", run: () => eng()?.confirmSketchEdit() },
          { id: "exit-sketch", label: "退出草图", group: "编辑", run: () => eng()?.cancelSketch() },
        );
        setFeudal3dGamepadMenuStatus(`已选 ${st.sketchSelCount} 点` + (st.sketchLineSelCount ? ` · ${st.sketchLineSelCount} 条线` : ""));
      } else {
        const tools: [Feudal3dTool, string][] = [
          ["free", "自由绘制"],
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
          { id: "clear", label: "清空重画", group: "编辑", run: () => eng()?.clearSketch() },
          {
            id: "del-lines",
            label: "删除所选线条",
            group: "编辑",
            disabled: !st.sketchLineSelCount,
            run: () => eng()?.deleteSelectedSketchLines(),
          },
          { id: "exit-sketch", label: "退出草图", group: "编辑", run: () => eng()?.cancelSketch() },
          { id: "mirror-lr", label: "镜像左右", group: "镜像", run: () => eng()?.mirrorSketch("vertical") },
          { id: "mirror-ud", label: "镜像上下", group: "镜像", run: () => eng()?.mirrorSketch("horizontal") },
          { id: "pattern-x", label: "阵列 X", group: "线性阵列", run: () => eng()?.patternSketchLinear("x", 3, 40) },
          { id: "pattern-y", label: "阵列 Y", group: "线性阵列", run: () => eng()?.patternSketchLinear("y", 3, 40) },
          { id: "ring-origin", label: "绕原点阵列", group: "环形", run: () => eng()?.patternSketchCircular(4, "origin") },
          { id: "ring-center", label: "绕中心阵列", group: "环形", run: () => eng()?.patternSketchCircular(4, "center") },
        );
        setFeudal3dGamepadMenuStatus(
          st.tool === "free"
            ? `轮廓顶点：${st.sketchPoints}${st.sketchPoints < 3 ? "（至少 3 个）" : ""}`
            : "",
        );
      }
    } else {
      actions.push(
        { id: "fit", label: "适应窗口", group: "视图", run: () => eng()?.fitView() },
        { id: "proj", label: st.ortho ? "切换到透视" : "切换到正交", group: "视图", run: () => eng()?.setOrtho(!st.ortho) },
        { id: "move", label: st.moveMode ? "退出移动" : "移动模式", group: "视图", run: () => eng()?.setMoveMode(!st.moveMode) },
      );
      if (!nativePart) {
        actions.push({ id: "tree", label: treeOpen ? "收起特征树" : "展开特征树", group: "视图", run: () => setTreeOpen((open) => !open) });
      }
      setFeudal3dGamepadMenuStatus("");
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
    st.sketchPoints,
    st.sketchSelCount,
    st.sketchLineSelCount,
    st.sketchLocked,
    treeOpen,
  ]);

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
    <div className="feudal3d-page" style={pageStyle}>
      {assemblyOpen && (
        <Feudal3dAssembly
          captureOnOpen={captureAssembly}
          incomingSnapshot={assemblyIncoming}
          onIncomingConsumed={() => setAssemblyIncoming(null)}
          initialRecentOpen={recentOnAssembly}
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

      {nativePart&&engineRef.current&&<Feudal3dNativePartEditor engineMessage={st.message} mode={st.mode} tool={st.tool} sprocketTeeth={st.sprocketTeeth} moveMode={st.moveMode} part={nativePart} engine={engineRef.current} onClose={()=>{setNativePart(null);setCaptureAssembly(false);setAssemblyOpen(true);}}/>}
      {!nativePart&&<>
      {/* 左上：状态提示 + 特征树 */}
      <div style={hintChipStyle}>
        <div style={cardStyle}>
          <div style={titleStyle}>
            Feudal3D
            <button type="button" style={sheetMode ? miniPrimaryBtnStyle : miniBtnStyle} title="钣金：基体法兰 + 边线折弯" onClick={() => {
              if (sheetMode) return;
              if (st.solidCount > 0 && !window.confirm("进入钣金会清空当前实体模型，继续？")) return;
              eng()?.setWorkspace("sheet");
            }}>钣金</button>
            <button type="button" style={!sheetMode ? miniPrimaryBtnStyle : miniBtnStyle} title="实体拉伸建模" onClick={() => {
              if (!sheetMode) return;
              if (st.hasSheetBase && !window.confirm("返回实体会清空当前钣金件，继续？")) return;
              eng()?.setWorkspace("solid");
            }}>实体</button>
            <button type="button" style={miniPrimaryBtnStyle} title="采集当前 SolidWorks 装配，反向生成 Feudal3D 工程" onClick={() => { setCaptureAssembly(true); setAssemblyOpen(true); }}>复刻SW模型</button>
            <button type="button" style={miniBtnStyle} onClick={() => { setCaptureAssembly(false); setAssemblyOpen(true); }}>装配</button>
            <button type="button" style={miniBtnStyle} title="打开最近打开过的 Feudal3D 项目" onClick={() => { setCaptureAssembly(false); setRecentOnAssembly(true); setAssemblyOpen(true); }}>最近项目</button>
            <span style={{ flex: 1 }} />
            <TopMoreMenu
              items={[
                { label: "STEP 预览", title: "打开 STEP/STP 文件预览（本地 OpenCascade 解析，首次使用才加载内核）", onClick: () => setShowStep(true) },
                { label: "工程图", title: "按当前模型出 A4 工程图（四视图 + 钣金下料展开），可下载 SVG/PNG", onClick: () => setShowDrawing(true) },
                { label: "框选截图 / 标记", title: "框选模型区域截图并标记识别零件名", onClick: () => setShotActive(true) },
                { label: `日志${logRecords.length > 0 ? ` ${logRecords.length}` : ""}`, title: "建模操作与生成到 SolidWorks 的结果日志", onClick: () => setShowLog(true) },
                ...(st.partName
                  ? [{
                      label: nameCopied ? "已复制 ✓" : "复制零件名",
                      title: `复制当前零件名：${st.partName}`,
                      onClick: () => void copyPartName(),
                    }]
                  : []),
              ]}
            />
          </div>
          <div style={{ marginTop: 4, color: "#4b5563", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={modeBadgeStyle(st.mode)}>
              {st.mode === "select"
                ? (sheetMode ? "钣金" : "选择面")
                : st.mode === "sketch"
                  ? (st.sketchIntent === "edit" ? "修改草图" : "新建草图")
                  : st.mode === "extrude"
                    ? "拉伸"
                    : st.mode === "baseFlange"
                      ? "基体法兰"
                      : st.mode === "edgeFlange"
                        ? "边线法兰"
                        : st.mode === "measure"
                          ? "测量"
                          : "倒圆角"}
            </span>
            <span style={{ fontWeight: 400, color: "#6b7280" }}>实体 ×{st.solidCount}</span>
            {st.partName ? (
              <span
                title={`当前零件：${st.partName}`}
                style={{ fontWeight: 400, color: "#6b7280", maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              >
                📄 {st.partName}
              </span>
            ) : null}
            <span>{modeHint(st)}</span>
          </div>
          {st.message ? <div style={msgStyle}>{st.message}</div> : null}
          {st.mode === "select" ? (
            <>
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginTop: 8 }}>
                {sheetMode ? (
                  <>
                    <span style={editLabelStyle}>板厚</span>
                    <input type="number" style={{ ...depthInputStyle, width: 56 }} value={st.thickness} min={0.5} step={0.5} onChange={(e) => eng()?.setSheetThickness(Number(e.target.value))} />
                    <span style={editLabelStyle} title="展开按 Type4 外尺寸减扣除；K 仅用于非 90°。内 R≤5 用 0.35，超过 5mm 用 0.5">K {sheetKFactor(st.innerRadius)}</span>
                    <button type="button" style={segBtnStyle(st.sheetFlat)} title="按 K 因子把折弯展开到草图面" onClick={() => eng()?.setSheetFlat(!st.sheetFlat)}>展开</button>
                  </>
                ) : (
                  <>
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
                  </>
                )}
                <button
                  type="button"
                  style={miniBtnStyle}
                  title="撤销最近一次操作"
                  onClick={() => eng()?.undo()}
                >
                  撤销
                </button>
                <button
                  type="button"
                  style={miniBtnStyle}
                  title={sheetMode ? "清空钣金" : "删除全部实体，只留基座"}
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

        {st.mode === "select" || st.mode === "sketch" ? (
          <div style={treePanelStyle}>
            <div style={treeTabRowStyle}>
              <span style={{ fontWeight: 700, fontSize: 13 }}>创建</span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              <button type="button" style={miniPrimaryBtnStyle} title="在所选面或上视基准面上新建草图" onClick={() => eng()?.beginCreateSketch()}>草图</button>
              {sheetMode ? (
                <>
                  <button type="button" style={st.hasSheetBase ? miniPrimaryBtnStyle : miniBtnStyle} title="在钣金边上创建边线法兰" disabled={!st.hasSheetBase || st.sheetFlat} onClick={() => eng()?.enterEdgeFlange()}>钣金法兰</button>
                  <button type="button" style={st.hasSheetBase ? miniPrimaryBtnStyle : miniBtnStyle} title="先选法兰或切除，或点此后再点选对象" disabled={!st.hasSheetBase} onClick={() => eng()?.beginCreatePattern()}>线性阵列</button>
                </>
              ) : (
                <button type="button" style={miniBtnStyle} title="点选侧边倒圆角" disabled={!st.hasSelection} onClick={() => eng()?.enterEdgeFillet()}>倒圆角</button>
              )}
              <button type="button" style={miniBtnStyle} title="点选两个平面，测量垂直距离" disabled={st.mode !== "select"} onClick={() => eng()?.enterMeasure()}>测量</button>
            </div>
          </div>
        ) : null}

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

      {/* 右侧：菜单 / 适应窗口 / 正交-透视 */}
      <div style={toolbarStyle}>
        <button
          type="button"
          style={toolBtnBase}
          title="打开菜单栏（草图时为完整草图工具；手柄可用 LT）"
          onClick={() => toggleFeudal3dGamepadLtMenu()}
        >
          <span style={{ fontSize: 16, fontWeight: 700, lineHeight: 1 }}>菜单</span>
          <span style={toolBtnLabelStyle}>菜单</span>
        </button>
        <button type="button" style={toolBtnBase} title="适应窗口" onClick={() => eng()?.fitView()}>
          <IconFit />
          <span style={toolBtnLabelStyle}>适应窗口</span>
        </button>
        <button
          type="button"
          style={{ ...toolBtnBase, ...(st.ortho ? { borderColor: "#2563eb", background: "#eaf1fe", color: "#1d4ed8" } : {}) }}
          title={st.ortho ? "当前正交投影，点击切换透视" : "当前透视投影，点击切换正交（实体建模会自动切回正交）"}
          onClick={() => eng()?.setOrtho(!st.ortho)}
        >
          <IconOrtho />
          <span style={toolBtnLabelStyle}>{st.ortho ? "正交" : "透视"}</span>
        </button>
        <button
          type="button"
          style={{ ...toolBtnBase, ...(st.moveMode ? { borderColor: "#2563eb", background: "#eaf1fe", color: "#1d4ed8" } : {}) }}
          title={st.moveMode ? "移动模式：拖动零件，视角不变。再点或按 Esc 退出" : "移动模式：按住零件拖动即可移动，不旋转、不切到正对视角"}
          onClick={() => eng()?.setMoveMode(!st.moveMode)}
        >
          <IconMove />
          <span style={toolBtnLabelStyle}>{st.moveMode ? "退出" : "移动"}</span>
        </button>
      </div>

      </>}
      {/* 底部：随模式变化的操作面板 */}
      {st.mode === "select" && (st.hasSelection || st.selectedPlaneName) ? (
        <div style={bottomBarStyle}>
          {st.selectedPlaneName ? (
            <>
              <span>
                已选中 <b>{st.selectedPlaneName}</b>
              </span>
              <button type="button" style={btnStyle} onClick={() => eng()?.clearSelection()}>
                取消选择
              </button>
            </>
          ) : (
            <>
              <span>{st.selectedSurface==="cylinder"?"已选中圆柱面":st.selectedSurface==="curved"?"已选中曲面":"已选中一个面"}</span>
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

      {st.mode === "sketch" && st.sketchIntent === "edit" && !ltMenu.open ? (
        <div style={sketchBarStackStyle}>
          <div style={sketchBarRowStyle}>
            <span style={{ fontWeight: 700 }}>修改草图</span>
            <button
              type="button"
              style={miniPrimaryBtnStyle}
              title="打开草图菜单栏（手柄可用 LT）"
              onClick={() => toggleFeudal3dGamepadLtMenu()}
            >
              菜单
            </button>
            <span style={{ fontSize: 12, color: "#6b7280" }}>已选 {st.sketchSelCount} 点{st.sketchLineSelCount ? ` · ${st.sketchLineSelCount} 条线` : ""} · 点选线条可删，拖框多选，拖顶点平移</span>
          </div>
          <div style={sketchBarRowStyle}>
            <div style={sketchBarGroupStyle} role="group" aria-label="平移">
              <span style={sketchBarGroupLabelStyle}>平移</span>
              <span style={editLabelStyle}>X</span>
              <input type="number" style={{ ...depthInputStyle, width: 64 }} value={nudgeX} step={1} onChange={(e) => setNudgeX(Number(e.target.value))} aria-label="平移 X" />
              <span style={editLabelStyle}>Y</span>
              <input type="number" style={{ ...depthInputStyle, width: 64 }} value={nudgeY} step={1} onChange={(e) => setNudgeY(Number(e.target.value))} aria-label="平移 Y" />
              <button type="button" style={miniPrimaryBtnStyle} onClick={() => { eng()?.nudgeSketch(nudgeX, nudgeY); }}>平移</button>
            </div>
            <span style={sketchBarSepStyle} />
            <div style={sketchBarGroupStyle} role="group" aria-label="编辑">
              <span style={sketchBarGroupLabelStyle}>编辑</span>
              <button
                type="button"
                style={st.sketchLineSelCount ? primaryBtnStyle : { ...btnStyle, ...disabledBtnStyle }}
                disabled={!st.sketchLineSelCount}
                onClick={() => eng()?.deleteSelectedSketchLines()}
              >
                删除所选线条
              </button>
            </div>
            <span style={sketchBarSepStyle} />
            <SketchTransformToggle open={sketchXformOpen} onToggle={() => setSketchXformOpen((v) => !v)} />
            <span style={sketchBarSepStyle} />
            <div style={sketchBarGroupStyle}>
              <button type="button" style={primaryBtnStyle} onClick={() => eng()?.confirmSketchEdit()}>确认修改</button>
              <button type="button" style={btnStyle} onClick={() => eng()?.cancelSketch()}>退出</button>
            </div>
          </div>
          {sketchXformOpen ? (
            <div style={sketchBarPanelStyle}>
              <SketchArrayBar eng={eng() ?? null} />
            </div>
          ) : null}
        </div>
      ) : null}

      {st.mode === "sketch" && st.sketchIntent !== "edit" && !ltMenu.open ? (
        <div style={sketchBarStackStyle}>
          {/* L1 绘制工具：始终可见 */}
          <div style={sketchBarRowStyle}>
            <span style={{ fontWeight: 700 }}>{st.sketchLocked ? "草图已固定（2D）" : "新建草图"}</span>
            <button
              type="button"
              style={miniPrimaryBtnStyle}
              title="打开草图菜单栏（手柄可用 LT）"
              onClick={() => toggleFeudal3dGamepadLtMenu()}
            >
              菜单
            </button>
            <span style={sketchBarSepStyle} />
            <div style={sketchBarGroupStyle} role="toolbar" aria-label="绘制工具">
              <span style={sketchBarGroupLabelStyle}>绘制</span>
              {(
                (
                  [
                    ["free", "自由绘制"],
                    ["rect", "矩形"],
                    ["circle", "圆形"],
                    ["sprocket", "链轮"],
                    ["hex", "六角形"],
                    ...(sheetMode ? [] : [["tube", "方管"]]),
                  ] as [Feudal3dTool, string][]
                )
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
              <div style={sketchBarGroupStyle}>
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
            {st.tool === "sprocket" ? (
              <div style={sketchBarGroupStyle}>
                <span style={editLabelStyle}>齿数</span>
                <button type="button" style={{ ...btnStyle, padding: "5px 10px" }} title="齿数 -1" onClick={() => eng()?.setSprocketTeeth(st.sprocketTeeth - 1)}>−</button>
                <input type="number" style={{ ...depthInputStyle, width: 60 }} value={st.sprocketTeeth} min={6} max={120} step={1} onChange={(e) => eng()?.setSprocketTeeth(Number(e.target.value))} />
                <button type="button" style={{ ...btnStyle, padding: "5px 10px" }} title="齿数 +1" onClick={() => eng()?.setSprocketTeeth(st.sprocketTeeth + 1)}>＋</button>
                <span style={{ fontSize: 12, color: "#6b7280" }}>08B · 齿顶倒角</span>
              </div>
            ) : null}
            {st.tool === "free" ? (
              <span style={{ fontSize: 12, color: "#6b7280" }}>
                轮廓顶点：{st.sketchPoints}
                {st.sketchPoints < 3 ? "（至少 3 个）" : ""}
              </span>
            ) : null}
          </div>
          {/* L1 主操作 + L2 编辑 / 变换入口 */}
          <div style={sketchBarRowStyle}>
            <div style={sketchBarGroupStyle} role="group" aria-label="完成">
              <span style={sketchBarGroupLabelStyle}>完成</span>
              <button
                type="button"
                style={
                  st.sketchLocked || st.sketchPoints < 3
                    ? { ...btnStyle, ...disabledBtnStyle }
                    : primaryBtnStyle
                }
                disabled={st.sketchLocked || st.sketchPoints < 3}
                onClick={() => eng()?.finishSketch()}
              >
                {st.sketchLocked ? "已固定" : "完成轮廓"}
              </button>
              <button
                type="button"
                style={
                  st.sketchPoints < 3
                    ? { ...primaryBtnStyle, ...disabledBtnStyle }
                    : primaryBtnStyle
                }
                disabled={st.sketchPoints < 3}
                onClick={() => eng()?.beginExtrudeFromSketch()}
              >
                {sheetMode ? "基体法兰" : "拉伸"}
              </button>
            </div>
            <span style={sketchBarSepStyle} />
            <div style={sketchBarGroupStyle} role="group" aria-label="编辑">
              <span style={sketchBarGroupLabelStyle}>编辑</span>
              <button type="button" style={btnStyle} onClick={() => eng()?.clearSketch()}>
                清空重画
              </button>
              <button
                type="button"
                style={st.sketchLineSelCount ? primaryBtnStyle : { ...btnStyle, ...disabledBtnStyle }}
                disabled={!st.sketchLineSelCount}
                onClick={() => eng()?.deleteSelectedSketchLines()}
              >
                删除所选线条
              </button>
            </div>
            <span style={sketchBarSepStyle} />
            <SketchTransformToggle open={sketchXformOpen} onToggle={() => setSketchXformOpen((v) => !v)} />
            <span style={sketchBarSepStyle} />
            <button type="button" style={btnStyle} onClick={() => eng()?.cancelSketch()}>
              退出草图
            </button>
          </div>
          {/* L3 变换面板：默认折叠 */}
          {sketchXformOpen ? (
            <div style={sketchBarPanelStyle}>
              <SketchArrayBar eng={eng() ?? null} />
            </div>
          ) : null}
        </div>
      ) : null}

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
          {st.primKind === "tube" && st.mode === "extrude" ? (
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
          <SketchTransformToggle open={sketchXformOpen} onToggle={() => setSketchXformOpen((v) => !v)} />
          <button
            type="button"
            style={primaryBtnStyle}
            onClick={() => (st.mode === "baseFlange" ? eng()?.confirmBaseFlange() : eng()?.confirmExtrude())}
          >
            {st.mode === "baseFlange" ? "生成基体法兰" : "生成实体"}
          </button>
          {sketchXformOpen ? (
            <div style={{ ...sketchBarPanelStyle, flex: "1 1 100%", width: "100%" }}>
              <SketchArrayBar eng={eng() ?? null} />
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
    </div>
  );
}
