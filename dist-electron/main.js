import { app as M, BrowserWindow as k, ipcMain as h, dialog as be, shell as At, Tray as Sn, Menu as En, screen as Dt, nativeImage as ut } from "electron";
import { existsSync as b, mkdirSync as bn, watch as yn } from "node:fs";
import { execFile as Tn, spawn as xn } from "node:child_process";
import { promisify as An } from "node:util";
import y from "node:fs/promises";
import w from "node:path";
import { fileURLToPath as Nt, pathToFileURL as Ct } from "node:url";
import { createRequire as Dn } from "node:module";
import ye from "exceljs";
const Nn = [
  "chat",
  "workflowHall",
  "assemblyBom",
  "partDrawing",
  "partDrawingDimensions",
  "mateAnnotation",
  "topologyRegistry",
  "dimensionChange",
  "partVersionTree",
  "knowledgeGraph",
  "todoTask",
  "yesterdayReview",
  "imageVector",
  "orders",
  "swCommands",
  "pythonCommands",
  "shellCommands",
  "caxaCommands",
  "cadCommands",
  "pluginLog",
  "about"
], Pt = {
  chat: "AI 对话",
  workflowHall: "流程大厅",
  assemblyBom: "装配体 BOM",
  partDrawing: "零件出图状态",
  partDrawingDimensions: "出图尺寸记录",
  mateAnnotation: "配合模板",
  topologyRegistry: "拓扑零件库",
  dimensionChange: "尺寸变更规则",
  partVersionTree: "零件版本树",
  knowledgeGraph: "设计笔记图谱",
  todoTask: "待做任务",
  yesterdayReview: "昨日复盘",
  imageVector: "图片向量库",
  orders: "订单管理",
  swCommands: "SW 命令",
  pythonCommands: "Python 命令",
  shellCommands: "Shell 命令",
  caxaCommands: "CAXA 命令",
  cadCommands: "CAD 命令",
  pluginLog: "插件日志",
  about: "关于"
};
function le(t) {
  return Nn.includes(t);
}
const Cn = [
  {
    id: "sw-plugin-hot-reload",
    label: "SW插件: 编译并热重载",
    description: "dotnet build sw_plugin → deploy core slot → Loader 热重载（不经 VS Code 调试器）",
    kind: "oneshot",
    launchConfig: "SW插件: 编译并热重载"
  },
  {
    id: "sw-plugin-hot-reload-skip-build",
    label: "SW插件: 热重载（deploy staging，不编译）",
    description: "从 hotreload_staging 部署 slot 并触发 reload（已有编译产物时使用）",
    kind: "oneshot",
    launchConfig: "SW插件: 热重载（deploy staging，不编译）"
  },
  {
    id: "sw-plugin-bridge-reload",
    label: "SW插件: 桥接触发 reload_plugin",
    description: "HTTP 8789 reload_plugin；桥不可达时写 reload.request 由 Loader 拾取",
    kind: "oneshot",
    launchConfig: "SW插件: 桥接触发 reload_plugin"
  },
  {
    id: "launch-solidworks",
    label: "打开 SolidWorks",
    description: "启动 SLDWORKS.exe（如已运行则直接返回 PID）",
    kind: "oneshot",
    launchConfig: "打开 SolidWorks"
  },
  {
    id: "launch-autocad",
    label: "打开 AutoCAD",
    description: "启动 acad.exe（如已运行则直接返回 PID）",
    kind: "oneshot",
    launchConfig: "打开 AutoCAD"
  },
  {
    id: "launch-caxa",
    label: "打开 CAXA",
    description: "启动 CDRAFT_M.exe 并等待命令桥就绪（如已运行则直接返回）",
    kind: "oneshot",
    launchConfig: "打开 CAXA"
  },
  {
    id: "compile-sw-plugin",
    label: "编译 SW 插件",
    description: "dotnet build csharp_sw/sw_plugin/sw_plugin.csproj -c Debug（输出到 hotreload_staging，PostBuild 自动部署+热重载）",
    kind: "oneshot",
    launchConfig: "编译 SW 插件"
  },
  {
    id: "compile-cad-plugin",
    label: "编译 CAD 插件",
    description: "dotnet build csharp_cad/cad_plugin/cad_plugin.csproj -c Debug",
    kind: "oneshot",
    launchConfig: "编译 CAD 插件"
  },
  {
    id: "compile-caxa-plugin",
    label: "编译 CAXA 插件",
    description: "msbuild mycaxa/ObjectCRX_Samples/mycaxa/mycaxa.vcxproj -p:Configuration=Debug-VS2022 -p:Platform=x64",
    kind: "oneshot",
    launchConfig: "编译 CAXA 插件"
  },
  {
    id: "git-commit-push",
    label: "Git: commit a & push",
    description: "git add -A → git commit -m a → git push（工作区根目录，与 launch.json 一致）",
    kind: "oneshot",
    launchConfig: "Git: commit a & push"
  },
  {
    id: "lca-jupyter-notebook",
    label: "LCA: Jupyter Notebook",
    description: "在 otherpeople_code/langchain-academy-main/lc-academy-env 虚拟环境中启动 python -m notebook",
    kind: "detached",
    launchConfig: "LCA: Jupyter Notebook"
  }
], q = "E:\\my_data\\bom_workflow.db", Lt = "未提交", Pn = [
  "未提交",
  "已下料折弯",
  "已喷漆入库"
], lt = ["未提交", "已提交", "已入库"], Ln = [
  "未提交",
  "已提交",
  "已焊接",
  "已喷漆入库"
];
function Rt(t, e, n) {
  const s = (t ?? "").trim(), r = (e ?? "").trim();
  return !(!r || s === r || !s && r === Lt);
}
const dt = [
  "钣金",
  "方管",
  "机加",
  "外购",
  "喷漆",
  "装配体",
  "组合件",
  "其他"
];
function mt(t) {
  const e = (t ?? "").trim(), n = dt.findIndex(
    (s) => s.toLowerCase() === e.toLowerCase()
  );
  return n >= 0 ? n : dt.length;
}
function Ot(t) {
  const e = (t ?? "").trim();
  return e === "钣金" ? Pn : e === "方管" ? Ln : lt;
}
function de(t) {
  return Lt;
}
function It(t) {
  const e = (t ?? "").trim();
  return e === "钣金" || e === "方管" ? "已喷漆入库" : "已入库";
}
function te(t, e) {
  const n = (e ?? "").trim(), s = Ot(t);
  return n && s.includes(n) ? n : de();
}
function ft(t, e) {
  const n = Ot(t), s = n.indexOf(te(t, e));
  return s >= 0 ? s : n.length;
}
function Mt(t, e) {
  return e ? It(t) : de();
}
function kt(t) {
  return [...t].sort((e, n) => {
    const s = mt(e.categoryGroup) - mt(n.categoryGroup);
    if (s !== 0) return s;
    const r = ft(e.categoryGroup, e.productionStatus) - ft(n.categoryGroup, n.productionStatus);
    return r !== 0 ? r : e.partName.localeCompare(n.partName, "zh-CN");
  });
}
function Rn(t, e) {
  const n = (t ?? "").trim();
  if (n)
    return n.includes("钣金") ? "钣金" : n.includes("管件") || n.includes("方管") ? "方管" : n.includes("机加") ? "机加" : n.includes("外购") ? "外购" : n.includes("组合") || n.includes("装配") ? "装配体" : n;
  const s = (e ?? "").trim();
  return s === "喷漆" || s === "装配体层级表" ? "喷漆" : s.includes("钣金") ? "钣金" : s.includes("管件") || s.includes("方管") ? "方管" : s.includes("机加") ? "机加" : "其他";
}
function _e(t) {
  return (t ?? "").trim().replace(/\s+/g, "");
}
function $t(t) {
  const e = _e(t);
  return e === "零件号" || e === "零件名称" || e === "零件名";
}
function On(t) {
  for (let e = 0; e < Math.min(t.length, 8); e++)
    if ((t[e] ?? []).some((s) => $t(s)))
      return e;
  return 0;
}
function J(t, e) {
  for (let n = 0; n < t.length; n++) {
    const s = _e(t[n] ?? "");
    for (const r of e)
      if (s === _e(r) || s.includes(_e(r)))
        return n;
  }
  return -1;
}
function ht(t) {
  const e = Math.floor(Number(String(t ?? "").trim()));
  return Number.isFinite(e) && e > 0 ? e : 1;
}
function B(t, e) {
  return e < 0 ? "" : String(t[e] ?? "").trim();
}
function In(t, e) {
  if (t.length === 0)
    return { assemblyDisplayName: "", headerRowIndex: -1, rows: [] };
  const n = On(t), s = t[n] ?? [], r = J(s, ["零件号", "零件名称", "零件名"]), o = J(s, ["数量", "总数"]), i = J(s, ["尺寸", "规格尺寸", "展开尺寸"]), a = J(s, ["类别", "生产类型"]), c = J(s, ["喷漆/非喷漆", "喷漆状态"]), u = J(s, ["喷漆颜色", "颜色"]);
  let g = "";
  if (n > 0) {
    const l = t[n - 1] ?? [];
    g = B(l, 0) || l.find((p) => p.trim()) || "";
  }
  const m = [];
  for (let l = n + 1; l < t.length; l++) {
    const p = t[l] ?? [];
    if (p.every((_) => !String(_ ?? "").trim()))
      continue;
    const S = r >= 0 ? B(p, r) : B(p, 1) || B(p, 0);
    !S || $t(S) || m.push({
      partName: S,
      quantity: o >= 0 ? ht(B(p, o)) : ht(B(p, 2)),
      dimension: i >= 0 ? B(p, i) : "",
      categoryGroup: Rn(
        a >= 0 ? B(p, a) : "",
        e
      ),
      paintStatus: c >= 0 ? B(p, c) : "",
      paintColor: u >= 0 ? B(p, u) : ""
    });
  }
  return { assemblyDisplayName: g, headerRowIndex: n, rows: m };
}
function Mn(t, e, n) {
  return e.map((s, r) => {
    const o = `${s.partName.trim().toLowerCase()}\0${s.categoryGroup.trim().toLowerCase()}`, i = n.get(o);
    return {
      id: 0,
      exportId: t,
      rowIndex: r,
      partName: s.partName,
      quantity: s.quantity,
      dimension: s.dimension,
      categoryGroup: s.categoryGroup,
      paintStatus: s.paintStatus,
      paintColor: s.paintColor,
      productionStatus: i ?? de(s.categoryGroup),
      statusHistory: []
    };
  });
}
const vt = ["订单", "散件", "打包机"];
function kn(t) {
  const e = String(t ?? "");
  return vt.some((n) => e === n || e.includes(n));
}
function ie(t) {
  const e = String(t ?? "").trim();
  return e ? vt.some((n) => e.includes(n)) : !1;
}
function Re(t) {
  const e = String(t ?? "").trim();
  if (!ie(e)) return null;
  const n = e.includes("\\") ? "\\" : "/", s = e.replace(/[/\\]+$/, "").split(/[/\\]/).filter(Boolean);
  if (!s.length) return null;
  for (let r = 0; r < s.length; r++)
    if (kn(s[r]))
      return r + 1 < s.length ? s.slice(0, r + 2).join(n) : s.slice(0, r + 1).join(n);
  return null;
}
function $n(t, e) {
  return Re(t) ?? (e ? Re(e) : null);
}
function vn(t, e) {
  return ie(t) || ie(e ?? "");
}
const gt = "SolidWorksAddinStudy", Oe = "part_drawing_status_latest.json";
function Bn(t) {
  const e = (t ?? "").trim().replace(/[/\\]+$/, "");
  return e ? `${e}\\${gt}\\${Oe}` : `${gt}\\${Oe}`;
}
const U = w.dirname(Nt(import.meta.url)), Fn = Dn(import.meta.url), H = An(Tn);
process.env.APP_ROOT = w.join(U, "..");
const ne = "E:\\my_data\\part_drawing_dimensions.db", Un = "E:\\my_data\\painted_parts_vector.db", Bt = "E:\\my_data\\assembly_refresh_records.db", ve = "E:\\my_data\\todo_tasks.db", Wn = "E:\\my_data\\topology_labels.db", jn = 7.85 / 1e6, Gn = 7.93 / 1e6;
function Ft(t) {
  const e = Math.max(1, Math.floor(t.quantity || 1)), n = t.thicknessMm ?? 0, s = t.surfaceArea ?? 0;
  if (e <= 0 || n <= 0 || s <= 0)
    return "";
  const r = t.isStainless ? Gn : jn, o = e * n * s * r;
  return o > 0 ? o.toFixed(2) : "";
}
function pt(t) {
  const e = String(t.paintColor ?? "").trim();
  return e || (t.isPainted ? "喷漆" : "");
}
function Hn(t) {
  const e = w.basename(t.trim()), n = e.lastIndexOf(".");
  return n > 0 ? e.slice(0, n) : e;
}
async function Ut() {
  const t = Un;
  if (!b(t))
    return /* @__PURE__ */ new Set();
  try {
    const e = await X(), n = readFileSync(t), s = new e.Database(n);
    try {
      const r = s.exec("SELECT document_name FROM painted_parts"), o = /* @__PURE__ */ new Set();
      if (r.length > 0)
        for (const i of r[0].values) {
          const a = String(i[0] ?? "").trim();
          a && o.add(a.toLowerCase());
        }
      return o;
    } finally {
      s.close();
    }
  } catch {
    return /* @__PURE__ */ new Set();
  }
}
function Wt(t, e) {
  if (e.size !== 0)
    for (const n of t) {
      if (n.isPainted)
        continue;
      const s = (n.partPath || n.partName || "").trim();
      if (!s)
        continue;
      const r = Hn(s).toLowerCase();
      r && e.has(r) && (n.isPainted = !0);
    }
}
let Ne = null;
async function qn() {
  const t = Fn("sql.js"), e = process.env.APP_ROOT ?? w.join(U, ".."), n = w.join(e, "node_modules", "sql.js", "dist", "sql-wasm.wasm");
  return t({ locateFile: () => n });
}
async function X() {
  return Ne || (Ne = qn()), Ne;
}
function T(t, e) {
  var o, i;
  const n = e.replace(/'/g, "''"), r = (i = (o = t.exec(
    `SELECT COUNT(*) FROM pragma_table_info('part_drawing_dimensions') WHERE name='${n}'`
  )[0]) == null ? void 0 : o.values[0]) == null ? void 0 : i[0];
  return Number(r) > 0;
}
function Xn(t, e) {
  var o, i;
  const n = e.replace(/'/g, "''"), r = (i = (o = t.exec(
    `SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='${n}'`
  )[0]) == null ? void 0 : o.values[0]) == null ? void 0 : i[0];
  return Number(r) > 0;
}
function Kn(t) {
  var o, i, a, c;
  const e = t.exec("SELECT COUNT(*) FROM part_drawing_dimensions"), n = Number(((i = (o = e[0]) == null ? void 0 : o.values[0]) == null ? void 0 : i[0]) ?? 0);
  t.run(`
    DELETE FROM part_drawing_dimensions
    WHERE id NOT IN (
      SELECT MAX(id) FROM part_drawing_dimensions GROUP BY file_path
    )`);
  const s = t.exec("SELECT COUNT(*) FROM part_drawing_dimensions");
  return Number(((c = (a = s[0]) == null ? void 0 : a.values[0]) == null ? void 0 : c[0]) ?? 0) < n;
}
function zn(t) {
  let e = !1;
  return T(t, "assembly_path") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN assembly_path TEXT"), e = !0), T(t, "thickness_mm") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN thickness_mm REAL"), e = !0), T(t, "is_stainless") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN is_stainless INTEGER NOT NULL DEFAULT 0"), e = !0), T(t, "material_display") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN material_display TEXT"), e = !0), T(t, "is_cut") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN is_cut INTEGER NOT NULL DEFAULT 0"), e = !0), T(t, "part_path") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN part_path TEXT"), e = !0), T(t, "paint_color") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN paint_color TEXT"), e = !0), T(t, "is_painted") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN is_painted INTEGER NOT NULL DEFAULT 0"), e = !0), T(t, "part_path") && (t.run(`
      UPDATE part_drawing_dimensions
      SET part_path = file_path
      WHERE (part_path IS NULL OR part_path = '')
        AND lower(file_path) LIKE '%.sldprt'`), e = !0), Kn(t) && (e = !0), Xn(t, "idx_pdd_file_path_unique") || (t.run(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_pdd_file_path_unique ON part_drawing_dimensions(file_path)"
  ), e = !0), e;
}
async function me(t) {
  const e = await X(), n = await y.readFile(t), s = new e.Database(n);
  return zn(s) && await y.writeFile(t, Buffer.from(s.export())), s;
}
function jt(t, e, n, s, r = !1, o = !1) {
  const i = [
    "id",
    "part_name",
    "file_path",
    "drw_path",
    "category",
    "spec_dimension",
    "unfolded_dimension",
    "surface_area",
    "source",
    "created_at",
    "quantity"
  ];
  return r && i.push("part_path"), e && i.push("thickness_mm", "is_stainless"), n && i.push("material_display"), t && i.push("assembly_path"), s && i.push("is_cut"), o && i.push("paint_color", "is_painted"), i.push(
    "(CASE WHEN thumbnail_png IS NOT NULL AND length(thumbnail_png) > 0 THEN 1 ELSE 0 END) AS has_thumbnail"
  ), i.join(", ");
}
function Gt(t, e, n = !1, s = !1) {
  const r = [
    `part_name LIKE '${e}' COLLATE NOCASE`,
    `file_path LIKE '${e}' COLLATE NOCASE`,
    `category LIKE '${e}' COLLATE NOCASE`,
    `spec_dimension LIKE '${e}' COLLATE NOCASE`,
    `unfolded_dimension LIKE '${e}' COLLATE NOCASE`,
    `source LIKE '${e}' COLLATE NOCASE`,
    `material_display LIKE '${e}' COLLATE NOCASE`
  ];
  return n && r.push(`part_path LIKE '${e}' COLLATE NOCASE`), t && r.push(`assembly_path LIKE '${e}' COLLATE NOCASE`), s && r.push(`paint_color LIKE '${e}' COLLATE NOCASE`), `WHERE ${r.join(" OR ")}`;
}
const Yn = w.join(process.env.APP_ROOT, "dist"), _t = process.env.VITE_DEV_SERVER_URL, Jn = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
let Te = null, W = null, Be = !1;
function Vn() {
  const t = process.env.APP_ROOT ?? w.join(U, ".."), e = [
    w.join(t, "public", "favicon.ico"),
    w.join(t, "dist", "favicon.ico")
  ], n = process.platform === "win32" ? [] : [
    w.join(t, "public", "favicon.svg"),
    w.join(t, "dist", "favicon.svg")
  ];
  for (const s of [...e, ...n])
    if (b(s))
      try {
        let r = ut.createFromPath(s);
        if (r.isEmpty())
          continue;
        if (process.platform === "win32") {
          const { width: o, height: i } = r.getSize();
          (o > 32 || i > 32) && (r = r.resize({ width: 16, height: 16 }));
        }
        return r;
      } catch {
      }
  return ut.createFromBuffer(Buffer.from(Jn, "base64"));
}
function Fe() {
  const t = process.env.APP_ROOT ?? w.join(U, ".."), e = [
    w.join(t, "public", "favicon.ico"),
    w.join(t, "dist", "favicon.ico")
  ];
  for (const n of e)
    if (b(n))
      return n;
}
function Ie() {
  const t = Te;
  !t || t.isDestroyed() || (t.show(), t.setSkipTaskbar(!1), t.isMinimized() && t.restore(), t.focus(), t.webContents.focus());
}
function wt() {
  const t = Te;
  !t || t.isDestroyed() || (t.hide(), t.setSkipTaskbar(!0));
}
function Qn() {
  if (W)
    return;
  const t = Vn();
  W = new Sn(t), W.setToolTip(M.name || "应用"), W.on("click", () => {
    Ie();
  }), W.setContextMenu(
    En.buildFromTemplate([
      { label: "显示主窗口", click: () => Ie() },
      { type: "separator" },
      {
        label: "退出",
        click: () => {
          Be = !0, M.quit();
        }
      }
    ])
  );
}
function Zn() {
  W && (W.destroy(), W = null);
}
function E(t) {
  return w.resolve(t);
}
async function F(t) {
  await y.mkdir(w.dirname(t), { recursive: !0 });
}
const es = "app-cache";
function K(t) {
  const e = t.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180) || "key";
  return w.join(M.getPath("userData"), es, `${e}.json`);
}
function ts(t) {
  t.on("close", (e) => {
    Be || (e.preventDefault(), wt());
  }), process.platform !== "darwin" && t.on("minimize", () => {
    wt();
  });
}
function Ue(t, e) {
  if (_t) {
    const n = new URL(_t);
    for (const [s, r] of Object.entries(e))
      n.searchParams.set(s, r);
    t.loadURL(n.toString());
  } else {
    const n = w.join(Yn, "index.html"), s = Ct(n).href, r = new URL(s);
    for (const [o, i] of Object.entries(e))
      r.searchParams.set(o, String(i));
    t.loadURL(r.toString());
  }
}
function We(t) {
  t.on("focus", () => {
    !t.isDestroyed() && t.isFocused() && t.webContents.focus();
  });
}
function fe(t) {
  const e = k.fromWebContents(t.sender);
  !e || e.isDestroyed() || !e.isFocused() || t.sender.focus();
}
function St() {
  const t = Fe(), e = new k({
    ...t ? { icon: t } : {},
    width: 580,
    height: 800,
    webPreferences: {
      preload: w.join(U, "preload.cjs"),
      contextIsolation: !0,
      nodeIntegration: !1,
      sandbox: !1
    }
  });
  return Te = e, Qn(), ts(e), We(e), Ue(e, {}), e;
}
const je = { width: 640, height: 820 }, Ge = {
  todoTask: { width: 960, height: 820 },
  yesterdayReview: { width: 920, height: 860 }
}, C = 56, Ht = "detached_windows.v1", Z = /* @__PURE__ */ new Map(), Q = /* @__PURE__ */ new Map(), He = /* @__PURE__ */ new Map(), v = /* @__PURE__ */ new Map();
let Me = !0;
function qt(t) {
  return `detached_orb_position.v1.${t}`;
}
async function ns(t) {
  try {
    const e = await y.readFile(K(qt(t)), "utf8"), n = JSON.parse(e), s = Number(n.x), r = Number(n.y);
    if (Number.isFinite(s) && Number.isFinite(r))
      return { x: Math.round(s), y: Math.round(r) };
  } catch {
  }
  return null;
}
function ss(t, e) {
  (async () => {
    try {
      const n = K(qt(t));
      await F(n), await y.writeFile(
        n,
        JSON.stringify({ x: Math.round(e.x), y: Math.round(e.y) }),
        "utf8"
      );
    } catch {
    }
  })();
}
function qe(t, e) {
  const n = e ?? t.getBounds(), s = { x: Math.round(n.x), y: Math.round(n.y) };
  Q.set(t.id, s);
  const r = v.get(t.id);
  r && ss(r.initialTab, s);
}
function rs(t) {
  if (!t || typeof t != "object")
    return null;
  const e = t, n = Number(e.x), s = Number(e.y);
  return !Number.isFinite(n) || !Number.isFinite(s) ? null : { x: Math.round(n), y: Math.round(s) };
}
function Xt(t) {
  return t === "popup" || t === "float" ? t : void 0;
}
function os(t, e, n) {
  return n ?? (t.autoReview === "1" ? "popup" : "float");
}
function is(t) {
  if (!t || typeof t != "object")
    return;
  const e = t, n = {};
  return (e.autoReview === !0 || e.autoReview === "1") && (n.autoReview = "1"), Object.keys(n).length > 0 ? n : void 0;
}
function as() {
  const t = [];
  for (const [e, n] of v) {
    if (n.mode !== "float")
      continue;
    const s = k.fromId(e);
    if (!s || s.isDestroyed())
      continue;
    const r = s.getBounds(), i = ae(Z.get(e)) ?? {
      x: r.x,
      y: r.y,
      width: n.defaultWidth,
      height: n.defaultHeight
    }, a = Q.get(e) ?? { x: r.x, y: r.y }, c = Object.keys(n.extraQuery).length > 0 ? n.extraQuery : void 0;
    t.push({
      tab: n.initialTab,
      orbCollapsed: !0,
      expandedBounds: i,
      mode: "float",
      orbBounds: a,
      ...c ? { extraQuery: c } : {}
    });
  }
  return t;
}
function j() {
  Me && (async () => {
    try {
      const t = K(Ht);
      await F(t), await y.writeFile(
        t,
        JSON.stringify({ version: 1, windows: as() }),
        "utf8"
      );
    } catch {
    }
  })();
}
async function cs() {
  try {
    const t = await y.readFile(K(Ht), "utf8"), e = JSON.parse(t);
    if (e.version !== 1 || !Array.isArray(e.windows))
      return [];
    const n = [];
    for (const s of e.windows) {
      if (!s || typeof s != "object")
        continue;
      const r = s, o = typeof r.tab == "string" ? r.tab : "";
      if (!le(o))
        continue;
      const i = ae(r.expandedBounds);
      if (!i)
        continue;
      const a = rs(r.orbBounds) ?? void 0, c = is(r.extraQuery), u = Xt(r.mode);
      n.push({
        tab: o,
        orbCollapsed: r.orbCollapsed === !0,
        expandedBounds: i,
        ...u ? { mode: u } : {},
        ...a ? { orbBounds: a } : {},
        ...c ? { extraQuery: c } : {}
      });
    }
    return n;
  } catch {
    return [];
  }
}
async function us() {
  Me = !1;
  try {
    const t = await cs();
    for (const e of t)
      e.mode !== "popup" && Vt(e.tab, e.extraQuery ?? {}, {
        orbBounds: e.orbBounds,
        expandedBounds: e.expandedBounds
      });
  } finally {
    Me = !0, j();
  }
}
function Xe(t) {
  const e = v.get(t.id);
  if (!e || e.mode !== "popup")
    return;
  const n = t.getBounds();
  if (n.width <= C || n.height <= C)
    return;
  const s = {
    x: n.x,
    y: n.y,
    width: n.width,
    height: n.height
  };
  Z.set(t.id, s), He.set(e.initialTab, s);
}
function Kt(t) {
  const e = () => {
    if (t.isDestroyed())
      return;
    const n = v.get(t.id);
    if (n) {
      if (n.mode === "float") {
        qe(t), j();
        return;
      }
      Xe(t), j();
    }
  };
  t.on("moved", e), t.on("resized", e);
}
function ls(t) {
  if (process.platform !== "win32" && process.platform !== "darwin")
    return;
  const e = C, n = e / 2, s = [];
  for (let r = 0; r < e; r += 1) {
    const o = r + 0.5 - n, i = Math.sqrt(Math.max(0, n * n - o * o)), a = Math.ceil(i * 2), c = Math.floor(n - i);
    a > 0 && s.push({ x: c, y: r, width: a, height: 1 });
  }
  t.setShape(s);
}
function ae(t) {
  if (!t || typeof t != "object")
    return null;
  const e = t, n = {
    x: Number(e.x),
    y: Number(e.y),
    width: Number(e.width),
    height: Number(e.height)
  };
  return !Number.isFinite(n.x) || !Number.isFinite(n.y) || !Number.isFinite(n.width) || !Number.isFinite(n.height) || n.width <= C || n.height <= C ? null : n;
}
function Et(t, e) {
  t.setMinimumSize(C, C), t.setMaximumSize(C, C), t.setResizable(!1), t.setBounds(
    {
      x: e.x,
      y: e.y,
      width: C,
      height: C
    },
    !1
  ), qe(t, e), ls(t);
}
function Se(t, e) {
  for (const [n, s] of v) {
    if (s.initialTab !== t || e && s.mode !== e)
      continue;
    const r = k.fromId(n);
    if (r && !r.isDestroyed())
      return r;
  }
  return null;
}
function zt(t) {
  var s;
  const e = Se(t, "float"), n = Se(t, "popup");
  return !e && !n ? { open: !1 } : {
    open: !!e,
    orbCollapsed: !!e,
    popupOpen: !!n,
    visible: (s = e ?? n) == null ? void 0 : s.isVisible()
  };
}
function he(t) {
  const e = { tab: t, ...zt(t) };
  for (const n of k.getAllWindows())
    n.isDestroyed() || n.webContents.send("detached-window:status-changed", e);
}
const ds = "part-drawing-status:cache-updated";
let pe = null;
function ms() {
  for (const t of k.getAllWindows())
    t.isDestroyed() || t.webContents.send(ds);
}
function fs() {
  pe && clearTimeout(pe), pe = setTimeout(() => {
    pe = null, ms();
  }, 150);
}
function hs() {
  try {
    const t = Bn(M.getPath("appData")), e = w.dirname(t), n = Oe.toLowerCase();
    if (!b(e))
      try {
        bn(e, { recursive: !0 });
      } catch {
        return;
      }
    yn(e, (r, o) => {
      o && String(o).toLowerCase() === n && (r !== "change" && r !== "rename" || fs());
    }).on("error", (r) => {
      console.warn("[part-drawing-status] fs.watch 错误", r);
    });
  } catch (t) {
    console.warn("[part-drawing-status] 监听落盘 JSON 失败", t);
  }
}
function Yt(t) {
  t.isMinimized() && t.restore(), t.show(), t.focus();
  const e = v.get(t.id);
  e && he(e.initialTab);
}
function gs(t) {
  for (const [e, n] of v) {
    if (n.initialTab !== t)
      continue;
    const s = k.fromId(e);
    s && !s.isDestroyed() && s.close();
  }
}
function Jt(t, e) {
  t.on("close", () => {
    t.isDestroyed() || Xe(t);
  }), t.on("closed", () => {
    Z.delete(t.id), Q.delete(t.id), v.delete(t.id), j(), he(e);
  });
}
function ps(t, e) {
  const n = ae(e);
  if (n)
    return n;
  const s = ae(He.get(t));
  if (s)
    return s;
  const r = Ge[t] ?? je;
  return { width: r.width, height: r.height };
}
function Vt(t, e = {}, n) {
  const s = Se(t, "float");
  if (s) {
    Yt(s);
    return;
  }
  const r = Fe(), o = Ge[t] ?? je, i = Pt[t], a = (n == null ? void 0 : n.orbBounds) ?? null, c = a ?? { x: 0, y: 0 }, u = new k({
    ...r ? { icon: r } : {},
    x: c.x,
    y: c.y,
    width: C,
    height: C,
    minWidth: C,
    minHeight: C,
    maxWidth: C,
    maxHeight: C,
    resizable: !1,
    frame: !1,
    transparent: !0,
    backgroundColor: "#00000000",
    hasShadow: !1,
    alwaysOnTop: !0,
    skipTaskbar: !0,
    title: i,
    show: !1,
    webPreferences: {
      preload: w.join(U, "preload.cjs"),
      contextIsolation: !0,
      nodeIntegration: !1,
      sandbox: !1
    }
  });
  n != null && n.expandedBounds ? Z.set(u.id, n.expandedBounds) : Z.set(u.id, {
    x: c.x,
    y: c.y,
    width: o.width,
    height: o.height
  }), v.set(u.id, {
    initialTab: t,
    defaultWidth: o.width,
    defaultHeight: o.height,
    extraQuery: e,
    orbCollapsed: !0,
    mode: "float"
  }), a ? Q.set(u.id, a) : ns(t).then((g) => {
    g && !u.isDestroyed() && (Q.set(u.id, g), Et(u, g));
  }), Kt(u), Jt(u, t), We(u), u.once("ready-to-show", () => {
    const g = Q.get(u.id) ?? a ?? (() => {
      const m = Dt.getPrimaryDisplay(), { width: l, height: p } = m.workAreaSize, { x: S, y: _ } = m.workArea;
      return {
        x: Math.round(S + l - C - 24),
        y: Math.round(_ + p - C - 24)
      };
    })();
    Et(u, g), u.show(), j(), he(t);
  }), Ue(u, {
    initialTab: t,
    detached: "1",
    windowMode: "float",
    ...e
  });
}
function Ke(t, e = {}) {
  const n = Se(t, "popup");
  if (n) {
    Yt(n);
    return;
  }
  const s = Fe(), r = Ge[t] ?? je, o = Pt[t], i = ps(t), a = new k({
    ...s ? { icon: s } : {},
    ...i,
    minWidth: 320,
    minHeight: 240,
    frame: !0,
    alwaysOnTop: !0,
    skipTaskbar: !0,
    title: o,
    show: !1,
    webPreferences: {
      preload: w.join(U, "preload.cjs"),
      contextIsolation: !0,
      nodeIntegration: !1,
      sandbox: !1
    }
  });
  v.set(a.id, {
    initialTab: t,
    defaultWidth: r.width,
    defaultHeight: r.height,
    extraQuery: e,
    orbCollapsed: !1,
    mode: "popup"
  }), He.set(t, i), Z.set(a.id, i), Kt(a), Jt(a, t), We(a), a.once("ready-to-show", () => {
    Xe(a), a.show(), j(), he(t);
  }), Ue(a, {
    initialTab: t,
    detached: "1",
    windowMode: "popup",
    ...e
  });
}
function bt(t, e = {}, n, s) {
  if (!le(t))
    return;
  if (os(e, n, s == null ? void 0 : s.mode) === "popup") {
    Ke(t, e);
    return;
  }
  Vt(t, e);
}
M.whenReady().then(async () => {
  hs(), await Ps(), St(), await us(), M.on("activate", () => {
    k.getAllWindows().length === 0 ? St() : Ie();
  });
}).catch((t) => {
  console.error("[electron] app.whenReady 失败", t);
});
M.on("window-all-closed", () => {
  process.platform !== "darwin" && M.quit();
});
M.on("before-quit", () => {
  Be = !0, j();
});
M.on("will-quit", () => {
  Zn(), ln();
});
h.handle("fs:readText", async (t, e) => {
  const n = E(String(e));
  return await y.readFile(n, "utf8");
});
h.handle("fs:writeText", async (t, e, n) => {
  const s = E(String(e));
  await F(s), await y.writeFile(s, String(n), "utf8");
});
h.handle("fs:writeBinary", async (t, e, n) => {
  const s = E(String(e));
  await F(s), await y.writeFile(s, Buffer.from(String(n), "base64"));
});
h.handle(
  "fs:copyFile",
  async (t, e) => {
    const n = E(String((e == null ? void 0 : e.sourcePath) ?? "").trim()), s = E(String((e == null ? void 0 : e.destPath) ?? "").trim());
    if (!n || !s)
      return { success: !1, message: "sourcePath 与 destPath 不能为空" };
    try {
      await y.access(n);
    } catch {
      return { success: !1, message: `源文件不存在：${n}` };
    }
    return await F(s), await y.copyFile(n, s), { success: !0, message: "已复制", destPath: s };
  }
);
const _s = /[<>:"/\\|?*\u0000-\u001f]/g;
function Qt(t) {
  let e = String(t ?? "").replace(_s, "_").replace(/[. ]+$/g, "").trim();
  return e || (e = "未命名"), e.length > 180 && (e = e.slice(0, 180).trim() || "未命名"), e;
}
async function Zt(t) {
  try {
    return (await y.stat(t)).isDirectory() ? "dir" : "file";
  } catch (e) {
    if (e.code === "ENOENT") return "missing";
    throw e;
  }
}
function yt(t) {
  return w.normalize(String(t)).replace(/\\/g, "/").toLowerCase();
}
h.handle(
  "fs:mkdirUniqueChild",
  async (t, e, n) => {
    const s = E(String(e ?? "")), r = Qt(String(n ?? ""));
    try {
      await y.mkdir(s, { recursive: !0 });
    } catch (o) {
      return {
        ok: !1,
        error: `无法创建或访问父目录：${o instanceof Error ? o.message : String(o)}`
      };
    }
    for (let o = 0; o < 500; o++) {
      const i = o === 0 ? r : `${r} (${o + 1})`, a = w.join(s, i), c = await Zt(a);
      if (c === "missing")
        try {
          return await y.mkdir(a, { recursive: !0 }), { ok: !0, path: a };
        } catch (u) {
          return {
            ok: !1,
            error: `创建文件夹失败：${u instanceof Error ? u.message : String(u)}`
          };
        }
    }
    return { ok: !1, error: "无法生成唯一文件夹名（重试次数过多）" };
  }
);
h.handle("path:join", (t, e) => {
  const n = Array.isArray(e) ? e : [];
  return n.length ? w.join(...n.map((s) => String(s ?? ""))) : "";
});
h.handle(
  "fs:renameOrderDirectory",
  async (t, e, n) => {
    const s = E(String(e ?? "")), r = Qt(String(n ?? ""));
    let o;
    try {
      o = await y.stat(s);
    } catch {
      return { ok: !1, error: "原订单文件夹不存在或无法访问" };
    }
    if (!o.isDirectory())
      return { ok: !1, error: "原路径不是文件夹" };
    const i = w.dirname(s), a = yt(s);
    for (let c = 0; c < 500; c++) {
      const u = c === 0 ? r : `${r} (${c + 1})`, g = w.join(i, u);
      if (yt(g) === a)
        return { ok: !0, path: s };
      const m = await Zt(g);
      if (m === "missing")
        try {
          return await y.rename(s, g), { ok: !0, path: g };
        } catch (l) {
          return {
            ok: !1,
            error: `重命名失败：${l instanceof Error ? l.message : String(l)}`
          };
        }
    }
    return { ok: !1, error: "目标文件夹名均被占用，无法重命名" };
  }
);
h.handle("dialog:openFile", async (t, e) => {
  const n = await be.showOpenDialog({
    properties: ["openFile"],
    ...e
  });
  return fe(t), n.canceled || !n.filePaths[0] ? null : n.filePaths[0];
});
h.handle("dialog:openFiles", async (t, e) => {
  const n = await be.showOpenDialog({
    properties: ["openFile", "multiSelections"],
    ...e
  });
  return fe(t), n.canceled ? [] : n.filePaths;
});
h.handle("dialog:openDirectory", async (t, e) => {
  const n = await be.showOpenDialog({
    properties: ["openDirectory"],
    ...e
  });
  return fe(t), n.canceled || !n.filePaths[0] ? null : n.filePaths[0];
});
h.handle("dialog:saveFile", async (t, e) => {
  const n = await be.showSaveDialog(
    e
  );
  return fe(t), n.canceled || !n.filePath ? null : n.filePath;
});
h.handle("app:getPath", (t, e) => M.getPath(e));
const ws = "工作项目助手.lnk";
function Ss() {
  if (process.platform !== "win32")
    return null;
  const t = process.env.APPDATA;
  return t ? w.join(t, "Microsoft", "Windows", "Start Menu", "Programs", "Startup") : null;
}
function en() {
  const t = process.env.APP_ROOT ?? w.join(U, "..");
  return w.join(t, "boot-start.ps1");
}
function tn() {
  const t = Ss();
  return t ? w.join(t, ws) : null;
}
function nn() {
  return process.platform === "win32" && b(en());
}
function sn() {
  const t = tn();
  if (nn() && t && b(t))
    return { enabled: !0, via: "startupShortcut", startupShortcutPath: t };
  const e = M.getLoginItemSettings();
  return {
    enabled: e.openAtLogin,
    via: e.openAtLogin ? "loginItem" : void 0,
    startupShortcutPath: t && b(t) ? t : null
  };
}
async function Es(t) {
  const e = tn(), n = en();
  if (!e)
    throw new Error("无法解析 Windows 启动文件夹。");
  if (!b(n))
    throw new Error(`缺少启动脚本：${n}`);
  if (!t) {
    b(e) && await y.unlink(e);
    return;
  }
  const s = w.dirname(n), r = `
$boot = @'
${n}
'@
$work = @'
${s}
'@
$lnk = @'
${e}
'@
$WshShell = New-Object -ComObject WScript.Shell
$sc = $WshShell.CreateShortcut($lnk)
$sc.TargetPath = "$env:SystemRoot\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
$sc.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -File \`"$boot\`""
$sc.WorkingDirectory = $work
$sc.Description = "工作项目助手开机启动"
$sc.Save()
`.trim();
  await H(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", r],
    { windowsHide: !0 }
  );
}
async function bs(t) {
  return nn() ? (await Es(t), M.setLoginItemSettings({ openAtLogin: !1 })) : M.setLoginItemSettings({
    openAtLogin: t,
    path: process.execPath,
    args: t ? process.argv.slice(1).filter((e) => e !== "--updated") : []
  }), sn();
}
h.handle("app:getOpenAtLogin", () => sn());
h.handle("app:setOpenAtLogin", async (t, e) => {
  if (typeof e != "boolean")
    throw new Error("enabled 须为 boolean");
  return bs(e);
});
h.handle("shell:openPath", async (t, e) => await At.openPath(E(String(e))) || null);
h.handle("shell:showItemInFolder", (t, e) => {
  At.showItemInFolder(E(String(e)));
});
function xe() {
  const t = process.env.APP_ROOT ?? w.join(U, "..");
  return w.resolve(t, "..");
}
function G(t, e) {
  return [t, e].map((s) => (s == null ? "" : String(s)).trim()).filter(Boolean).join(`
`);
}
async function V(t, e, n = [], s) {
  const r = w.join(t, e);
  try {
    const { stdout: o, stderr: i } = await H(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        r,
        ...n
      ],
      {
        cwd: t,
        maxBuffer: 20971520,
        windowsHide: !0
      }
    );
    return {
      success: !0,
      message: s,
      output: G(o, i) || void 0
    };
  } catch (o) {
    const i = o;
    return {
      success: !1,
      message: i.message || "PowerShell 脚本执行失败",
      output: G(i.stdout, i.stderr) || void 0,
      exitCode: typeof i.code == "number" ? i.code : void 0
    };
  }
}
async function ze(t) {
  const e = "git add -A; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; git commit -m a; git push; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }";
  try {
    const { stdout: n, stderr: s } = await H(
      "powershell.exe",
      ["-NoProfile", "-Command", e],
      {
        cwd: t,
        maxBuffer: 10485760,
        windowsHide: !0
      }
    );
    return {
      success: !0,
      message: "git add / commit / push 已完成",
      output: G(n, s) || void 0
    };
  } catch (n) {
    const s = n;
    return {
      success: !1,
      message: s.message || "git 命令失败",
      output: G(s.stdout, s.stderr) || void 0,
      exitCode: typeof s.code == "number" ? s.code : void 0
    };
  }
}
const we = {
  enabled: !0,
  hour: 5,
  minute: 30
}, rn = 20, ys = "git-push-schedule.json", x = {
  config: { ...we },
  history: [],
  running: !1,
  timer: null
};
function on() {
  return w.join(M.getPath("userData"), ys);
}
function an(t, e) {
  const n = typeof t == "number" ? t : Number(t);
  return Number.isFinite(n) ? Math.max(0, Math.min(23, Math.floor(n))) : e;
}
function cn(t, e) {
  const n = typeof t == "number" ? t : Number(t);
  return Number.isFinite(n) ? Math.max(0, Math.min(59, Math.floor(n))) : e;
}
function Ts(t) {
  const e = t && typeof t == "object" ? t : {};
  return {
    enabled: typeof e.enabled == "boolean" ? e.enabled : we.enabled,
    hour: an(e.hour, we.hour),
    minute: cn(
      e.minute,
      we.minute
    )
  };
}
function xs(t) {
  if (!Array.isArray(t)) return [];
  const e = [];
  for (const n of t) {
    if (!n || typeof n != "object") continue;
    const s = n;
    typeof s.timestamp != "number" || !Number.isFinite(s.timestamp) || typeof s.message == "string" && e.push({
      timestamp: s.timestamp,
      success: s.success === !0,
      message: s.message,
      scheduled: s.scheduled === !0,
      output: typeof s.output == "string" ? s.output : void 0
    });
  }
  return e.slice(0, rn);
}
async function As() {
  try {
    const t = on(), e = await y.readFile(t, "utf8"), n = JSON.parse(e);
    x.config = Ts(n.config), x.history = xs(
      n.history
    );
  } catch {
  }
}
async function Ye() {
  const t = on();
  await F(t);
  const e = {
    config: x.config,
    history: x.history
  };
  await y.writeFile(t, JSON.stringify(e, null, 2), "utf8");
}
function un(t, e = Date.now()) {
  if (!t.enabled) return null;
  const n = new Date(e), s = new Date(n);
  return s.setHours(t.hour, t.minute, 0, 0), s.getTime() <= n.getTime() && s.setDate(s.getDate() + 1), s.getTime();
}
function Je() {
  const t = x.config;
  return {
    config: { ...t },
    running: x.running,
    history: [...x.history],
    nextRunAt: un(t),
    repoRoot: xe()
  };
}
function ce() {
  const t = Je();
  for (const e of k.getAllWindows())
    e.isDestroyed() || e.webContents.send("git-push-schedule:changed", t);
}
function ln() {
  x.timer && (clearTimeout(x.timer), x.timer = null);
}
function Ve() {
  ln();
  const t = un(x.config);
  if (!t) return;
  const e = Math.max(1e3, t - Date.now());
  x.timer = setTimeout(() => {
    x.timer = null, Ds();
  }, e);
}
function dn(t) {
  return x.history = [t, ...x.history].slice(
    0,
    rn
  ), x.history;
}
async function Ds() {
  if (x.running) return;
  x.running = !0, ce();
  const t = xe(), e = Date.now();
  let n;
  try {
    n = await ze(t);
  } catch (s) {
    n = { success: !1, message: s instanceof Error ? s.message : String(s) };
  }
  dn({
    timestamp: e,
    success: n.success,
    message: n.message,
    scheduled: !0,
    output: n.output
  });
  try {
    await Ye();
  } catch {
  }
  x.running = !1, ce(), Ve();
}
async function Ns() {
  if (x.running)
    return {
      success: !1,
      message: "已有 git push 正在执行，请稍候。"
    };
  x.running = !0, ce();
  const t = xe(), e = Date.now();
  let n;
  try {
    n = await ze(t);
  } catch (s) {
    n = { success: !1, message: s instanceof Error ? s.message : String(s) };
  }
  dn({
    timestamp: e,
    success: n.success,
    message: n.message,
    scheduled: !1,
    output: n.output
  });
  try {
    await Ye();
  } catch {
  }
  return x.running = !1, ce(), n;
}
async function Cs(t) {
  const e = t && typeof t == "object" ? t : {}, n = x.config, s = {
    enabled: typeof e.enabled == "boolean" ? e.enabled : e.enabled === void 0 ? n.enabled : !!e.enabled,
    hour: e.hour === void 0 ? n.hour : an(e.hour, n.hour),
    minute: e.minute === void 0 ? n.minute : cn(e.minute, n.minute)
  };
  x.config = s;
  try {
    await Ye();
  } catch {
  }
  Ve();
  const r = Je();
  return ce(), r;
}
async function Ps() {
  await As(), x.config.enabled && Ve();
}
async function Tt(t, e) {
  try {
    const { stdout: n, stderr: s } = await H(
      "dotnet",
      ["build", t, "-c", "Debug"],
      {
        cwd: w.dirname(t),
        maxBuffer: 31457280,
        windowsHide: !0
      }
    );
    return {
      success: !0,
      message: e,
      output: G(n, s) || void 0
    };
  } catch (n) {
    const s = n;
    return {
      success: !1,
      message: s.message || "dotnet build 失败",
      output: G(s.stdout, s.stderr) || void 0,
      exitCode: typeof s.code == "number" ? s.code : void 0
    };
  }
}
async function Ls(t, e, n, s) {
  var i;
  const r = "C:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe";
  let o = "";
  try {
    if (b(r)) {
      const { stdout: a } = await H(r, [
        "-latest",
        "-requires",
        "Microsoft.Component.MSBuild",
        "-find",
        "MSBuild\\**\\Bin\\MSBuild.exe"
      ]);
      o = ((i = a.trim().split(/\r?\n/)[0]) == null ? void 0 : i.trim()) ?? "";
    }
  } catch {
  }
  (!o || !b(o)) && (o = "msbuild");
  try {
    const a = [t, `-p:Configuration=${e}`, `-p:Platform=${n}`], { stdout: c, stderr: u } = await H(o, a, {
      cwd: w.dirname(t),
      maxBuffer: 30 * 1024 * 1024,
      windowsHide: !0
    });
    return {
      success: !0,
      message: s,
      output: G(c, u) || void 0
    };
  } catch (a) {
    const c = a;
    return {
      success: !1,
      message: c.message || "msbuild 编译失败",
      output: G(c.stdout, c.stderr) || void 0,
      exitCode: typeof c.code == "number" ? c.code : void 0
    };
  }
}
async function Rs(t) {
  const e = w.join(t, "otherpeople_code", "langchain-academy-main"), n = w.join(e, "lc-academy-env", "Scripts", "python.exe");
  return b(n) ? b(e) ? (xn(
    "cmd.exe",
    ["/c", "start", "LCA Jupyter", "cmd", "/k", n, "-m", "notebook"],
    {
      cwd: e,
      detached: !0,
      stdio: "ignore",
      windowsHide: !1
    }
  ).unref(), {
    success: !0,
    message: "已在新的终端窗口启动 Jupyter Notebook。",
    detached: !0
  }) : {
    success: !1,
    message: `LangChain Academy 目录不存在：${e}`
  } : {
    success: !1,
    message: `虚拟环境 Python 不存在：${n}
请在 ${e} 下创建 lc-academy-env 并安装 notebook（pip install notebook）。`
  };
}
async function Os(t) {
  if (process.platform !== "win32")
    return {
      success: !1,
      message: "Shell 快捷命令当前仅在 Windows 上可用。"
    };
  if (!Cn.find((s) => s.id === t))
    return {
      success: !1,
      message: `未知命令：${t}`
    };
  const n = xe();
  switch (t) {
    case "sw-plugin-hot-reload":
      return V(
        n,
        ".vscode/scripts/reload-sw-plugin.ps1",
        [],
        "SW 插件编译并热重载已完成"
      );
    case "sw-plugin-hot-reload-skip-build":
      return V(
        n,
        ".vscode/scripts/reload-sw-plugin.ps1",
        ["-SkipBuild"],
        "SW 插件热重载（SkipBuild）已完成"
      );
    case "sw-plugin-bridge-reload":
      return V(
        n,
        ".vscode/scripts/sw-bridge-reload-plugin.ps1",
        [],
        "桥接触发 reload_plugin 已完成"
      );
    case "launch-solidworks":
      return V(
        n,
        ".vscode/scripts/launch-solidworks.ps1",
        [],
        "SolidWorks 已启动"
      );
    case "launch-autocad":
      return V(
        n,
        ".vscode/scripts/launch-autocad.ps1",
        [],
        "AutoCAD 已启动"
      );
    case "launch-caxa":
      return V(
        n,
        ".vscode/scripts/launch-caxa.ps1",
        [],
        "CAXA 已启动"
      );
    case "compile-sw-plugin":
      return Tt(
        w.join(n, "csharp_sw", "sw_plugin", "sw_plugin.csproj"),
        "SW 插件编译完成"
      );
    case "compile-cad-plugin":
      return Tt(
        w.join(n, "csharp_cad", "cad_plugin", "cad_plugin.csproj"),
        "CAD 插件编译完成"
      );
    case "compile-caxa-plugin":
      return Ls(
        w.join(n, "my_caxa", "ObjectCRX_Samples", "mycaxa", "mycaxa.vcxproj"),
        "Debug-VS2022",
        "x64",
        "CAXA 插件编译完成"
      );
    case "git-commit-push":
      return ze(n);
    case "lca-jupyter-notebook":
      return Rs(n);
    default:
      return {
        success: !1,
        message: `命令尚未实现：${t}`
      };
  }
}
h.handle("shell:runCommand", async (t, e) => {
  const n = typeof e == "object" && e !== null && "commandId" in e && typeof e.commandId == "string" ? e.commandId.trim() : "";
  return n ? Os(n) : { success: !1, message: "缺少 commandId" };
});
async function Is(t) {
  const e = t.map((r) => E(String(r).trim())).filter((r) => r.length > 0 && b(r));
  if (e.length === 0)
    throw new Error("文件不存在或路径无效");
  const s = [
    "Add-Type -AssemblyName System.Windows.Forms",
    "$coll = New-Object System.Collections.Specialized.StringCollection",
    e.map((r) => `$coll.Add('${r.replace(/'/g, "''")}')`).join(`
`),
    "[System.Windows.Forms.Clipboard]::SetFileDropList($coll)"
  ].join(`
`);
  await H(
    "powershell.exe",
    ["-NoProfile", "-STA", "-Command", s],
    { windowsHide: !0 }
  );
}
h.handle("shell:copyFilesToClipboard", async (t, e) => {
  const n = Array.isArray(e) ? e.map((s) => String(s ?? "").trim()).filter(Boolean) : [];
  if (n.length === 0)
    return { ok: !1, error: "未指定文件" };
  try {
    return process.platform === "win32" ? (await Is(n), { ok: !0 }) : { ok: !1, error: "当前平台不支持复制文件到剪贴板" };
  } catch (s) {
    return { ok: !1, error: s instanceof Error ? s.message : String(s) };
  }
});
h.handle("app-cache:read", async (t, e) => {
  const n = K(String(e));
  try {
    return await y.readFile(n, "utf8");
  } catch (s) {
    if (s.code === "ENOENT")
      return null;
    throw s;
  }
});
h.handle("app-cache:write", async (t, e, n) => {
  const s = K(String(e));
  await F(s), await y.writeFile(s, String(n), "utf8");
});
h.handle("app-cache:remove", async (t, e) => {
  const n = K(String(e));
  try {
    await y.unlink(n);
  } catch (s) {
    if (s.code !== "ENOENT")
      throw s;
  }
});
h.handle(
  "part-drawing-dimensions:query",
  async (t, e) => {
    const n = E(String((e == null ? void 0 : e.dbPath) ?? ne)), s = String((e == null ? void 0 : e.search) ?? "").trim(), r = Math.min(Math.max(Number((e == null ? void 0 : e.limit) ?? 500) || 500, 1), 5e3);
    if (!b(n))
      return {
        success: !0,
        message: "数据库文件尚不存在（请先生成工程图）",
        dbPath: n,
        rows: []
      };
    try {
      const o = await me(n);
      try {
        const i = T(o, "assembly_path"), a = T(o, "thickness_mm"), c = T(o, "material_display"), u = T(o, "is_cut"), g = T(o, "part_path"), m = T(o, "paint_color"), l = jt(
          i,
          a,
          c,
          u,
          g,
          m
        ), p = (d) => {
          const f = {};
          l.split(",").map((Y) => Y.trim()).forEach((Y, Ae) => {
            f[Y] = d[Ae];
          });
          const A = f.quantity == null || f.quantity === "" ? 1 : Math.max(1, Math.floor(Number(f.quantity) || 1)), D = f.surface_area == null || f.surface_area === "" ? null : Number(f.surface_area), N = f.thickness_mm == null || f.thickness_mm === "" ? null : Number(f.thickness_mm), O = Number(f.is_stainless ?? 0) !== 0, L = Number(f.is_cut ?? 0) !== 0, I = Number(f.has_thumbnail ?? 0) !== 0, $ = m && Number(f.is_painted ?? 0) !== 0, R = m && f.paint_color != null ? String(f.paint_color) : "", ge = f.material_display == null ? "" : String(f.material_display);
          return {
            id: Number(f.id),
            partName: String(f.part_name ?? ""),
            filePath: String(f.file_path ?? ""),
            partPath: f.part_path == null ? "" : String(f.part_path),
            drwPath: f.drw_path == null ? "" : String(f.drw_path),
            category: String(f.category ?? ""),
            specDimension: String(f.spec_dimension ?? ""),
            unfoldedDimension: String(f.unfolded_dimension ?? ""),
            surfaceArea: D,
            thicknessMm: N != null && Number.isFinite(N) && N > 0 ? N : null,
            isStainless: O,
            materialDisplay: ge,
            massKg: Ft({
              quantity: A,
              thicknessMm: N != null && Number.isFinite(N) ? N : null,
              surfaceArea: D != null && Number.isFinite(D) ? D : null,
              isStainless: O
            }),
            source: String(f.source ?? ""),
            createdAt: String(f.created_at ?? ""),
            quantity: A,
            isCut: L,
            hasThumbnail: I,
            isPainted: $,
            paintColor: R,
            assemblyPath: f.assembly_path == null ? "" : String(f.assembly_path)
          };
        };
        let S = [];
        if (s) {
          const d = `%${s.replace(/'/g, "''")}%`, f = `SELECT ${l}
            FROM part_drawing_dimensions
            ${Gt(i, d, g, m)}
            ORDER BY created_at DESC, id DESC
            LIMIT ${r}`, P = o.exec(f);
          P.length > 0 && P[0].values.length > 0 && (S = P[0].values.map((A) => p(A)));
        } else {
          const d = `SELECT ${l}
            FROM part_drawing_dimensions
            ORDER BY created_at DESC, id DESC
            LIMIT ${r}`, f = o.exec(d);
          f.length > 0 && f[0].values.length > 0 && (S = f[0].values.map((P) => p(P)));
        }
        const _ = await Ut();
        return Wt(S, _), {
          success: !0,
          message: S.length > 0 ? `共 ${S.length} 条` : "尚无出图尺寸记录",
          dbPath: n,
          rows: S
        };
      } finally {
        o.close();
      }
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o),
        dbPath: n,
        rows: []
      };
    }
  }
);
async function Ms(t, e, n) {
  const s = await me(t);
  try {
    const r = T(s, "assembly_path"), o = T(s, "thickness_mm"), i = T(s, "material_display"), a = T(s, "part_path"), c = T(s, "paint_color"), u = [
      "part_name",
      "quantity",
      "unfolded_dimension",
      "surface_area",
      ...o ? ["thickness_mm", "is_stainless"] : [],
      ...i ? ["material_display"] : [],
      ...c ? ["paint_color", "is_painted"] : [],
      ...a ? ["part_path"] : [],
      "category",
      "created_at",
      "source",
      ...r ? ["assembly_path"] : [],
      "thumbnail_png"
    ].join(", ");
    let g;
    if (!e)
      g = `SELECT ${u}
        FROM part_drawing_dimensions
        ORDER BY created_at DESC, id DESC
        LIMIT ${n}`;
    else {
      const _ = `%${e.replace(/'/g, "''")}%`;
      g = `SELECT ${u}
        FROM part_drawing_dimensions
        ${Gt(r, _, a, c)}
        ORDER BY created_at DESC, id DESC
        LIMIT ${n}`;
    }
    const m = s.exec(g);
    if (!m.length || !m[0].values.length)
      return [];
    const l = u.split(",").map((_) => _.trim()), p = m[0].values.map((_) => {
      const d = {};
      l.forEach((R, ge) => {
        d[R] = _[ge];
      });
      const f = d.thumbnail_png;
      let P = null;
      f instanceof Uint8Array && f.length > 0 ? P = Buffer.from(f) : Buffer.isBuffer(f) && f.length > 0 && (P = f);
      const A = Math.max(1, Math.floor(Number(d.quantity) || 1)), D = d.surface_area == null || d.surface_area === "" ? null : Number(d.surface_area), N = d.thickness_mm == null || d.thickness_mm === "" ? null : Number(d.thickness_mm), O = Number(d.is_stainless ?? 0) !== 0, L = c && Number(d.is_painted ?? 0) !== 0, I = c && d.paint_color != null ? String(d.paint_color) : "", $ = {
        partName: String(d.part_name ?? ""),
        partPath: a && d.part_path != null ? String(d.part_path) : "",
        quantity: A,
        massKg: Ft({
          quantity: A,
          thicknessMm: N != null && Number.isFinite(N) && N > 0 ? N : null,
          surfaceArea: D != null && Number.isFinite(D) && D > 0 ? D : null,
          isStainless: O
        }),
        materialDisplay: i && d.material_display != null ? String(d.material_display) : "",
        paintDisplay: "",
        isPainted: L,
        paintColor: I,
        unfoldedDimension: String(d.unfolded_dimension ?? ""),
        surfaceArea: d.surface_area == null || d.surface_area === "" ? "" : String(d.surface_area),
        category: String(d.category ?? ""),
        createdAt: String(d.created_at ?? ""),
        source: String(d.source ?? ""),
        assemblyPath: String(d.assembly_path ?? ""),
        thumbnail: P
      };
      return $.paintDisplay = pt($), $;
    }), S = await Ut();
    Wt(p, S);
    for (const _ of p)
      _.paintDisplay = pt(_);
    return p.map(({ partName: _, quantity: d, massKg: f, materialDisplay: P, paintDisplay: A, unfoldedDimension: D, surfaceArea: N, category: O, createdAt: L, source: I, assemblyPath: $, thumbnail: R }) => ({
      partName: _,
      quantity: d,
      massKg: f,
      materialDisplay: P,
      paintDisplay: A,
      unfoldedDimension: D,
      surfaceArea: N,
      category: O,
      createdAt: L,
      source: I,
      assemblyPath: $,
      thumbnail: R
    }));
  } finally {
    s.close();
  }
}
h.handle(
  "part-drawing-dimensions:export-excel",
  async (t, e) => {
    let n = E(String((e == null ? void 0 : e.excelPath) ?? "").trim());
    if (!n)
      return { success: !1, message: "excelPath 不能为空" };
    n.toLowerCase().endsWith(".xlsx") || (n = `${n}.xlsx`);
    const s = E(String((e == null ? void 0 : e.dbPath) ?? ne)), r = String((e == null ? void 0 : e.search) ?? "").trim(), o = Math.min(Math.max(Number((e == null ? void 0 : e.limit) ?? 5e3) || 5e3, 1), 5e3);
    if (!b(s))
      return { success: !1, message: "数据库文件尚不存在（请先生成工程图）" };
    try {
      const i = await Ms(s, r, o);
      if (i.length === 0)
        return { success: !1, message: "没有可导出的出图尺寸记录" };
      await F(n);
      const a = new ye.Workbook(), c = a.addWorksheet("出图尺寸BOM");
      c.columns = [
        { header: "缩略图", key: "thumb", width: 14 },
        { header: "零件号", key: "partName", width: 36 },
        { header: "数量", key: "quantity", width: 8 },
        { header: "质量(kg)", key: "massKg", width: 10 },
        { header: "材质", key: "materialDisplay", width: 12 },
        { header: "喷漆颜色", key: "paintDisplay", width: 12 },
        { header: "展开尺寸", key: "unfoldedDimension", width: 16 },
        { header: "表面积", key: "surfaceArea", width: 10 },
        { header: "类别", key: "category", width: 12 },
        { header: "出图时间", key: "createdAt", width: 20 },
        { header: "来源", key: "source", width: 12 },
        { header: "装配体", key: "assemblyPath", width: 48 }
      ];
      const u = c.getRow(1);
      u.alignment = { vertical: "middle", horizontal: "center" }, u.font = { bold: !0 };
      let g = 0;
      for (let m = 0; m < i.length; m++) {
        const l = i[m], p = m + 2;
        c.addRow({
          thumb: "",
          partName: l.partName,
          quantity: l.quantity,
          massKg: l.massKg,
          materialDisplay: l.materialDisplay,
          paintDisplay: l.paintDisplay,
          unfoldedDimension: l.unfoldedDimension,
          surfaceArea: l.surfaceArea,
          category: l.category,
          createdAt: l.createdAt,
          source: l.source,
          assemblyPath: l.assemblyPath
        });
        const S = c.getRow(p);
        if (S.height = 56, S.alignment = { vertical: "middle", horizontal: "center" }, l.thumbnail && l.thumbnail.length > 0)
          try {
            const _ = a.addImage({
              buffer: l.thumbnail,
              extension: "png"
            });
            c.addImage(_, {
              tl: { col: 0, row: p - 1 },
              ext: { width: 88, height: 66 }
            }), g++;
          } catch {
          }
      }
      return await a.xlsx.writeFile(n), {
        success: !0,
        message: `已导出 BOM Excel（${i.length} 行，${g} 张缩略图）`,
        excelPath: n
      };
    } catch (i) {
      return {
        success: !1,
        message: i instanceof Error ? i.message : String(i)
      };
    }
  }
);
async function mn(t, e, n) {
  var i, a;
  const s = await X(), r = await y.readFile(t), o = new s.Database(r);
  try {
    const c = "assembly_name, assembly_path, first_refreshed_at, thumbnail_png";
    let u;
    if (!e)
      u = `SELECT ${c}
        FROM assembly_refresh_records
        ORDER BY first_refreshed_at DESC, id DESC
        LIMIT ${n}`;
    else {
      const S = `%${e.replace(/'/g, "''")}%`;
      u = `SELECT ${c}
        FROM assembly_refresh_records
        WHERE assembly_name LIKE '${S}' COLLATE NOCASE
           OR assembly_path LIKE '${S}' COLLATE NOCASE
        ORDER BY first_refreshed_at DESC, id DESC
        LIMIT ${n}`;
    }
    const g = o.exec(u);
    if (!g.length || !((a = (i = g[0]) == null ? void 0 : i.values) != null && a.length))
      return [];
    const { columns: m, values: l } = g[0], p = (S) => m.indexOf(S);
    return l.map((S) => {
      const _ = S[p("thumbnail_png")];
      let d = null;
      return (_ instanceof Uint8Array || Array.isArray(_)) && (d = Buffer.from(_)), {
        assemblyName: String(S[p("assembly_name")] ?? ""),
        assemblyPath: String(S[p("assembly_path")] ?? ""),
        firstRefreshedAt: String(S[p("first_refreshed_at")] ?? ""),
        thumbnail: d
      };
    });
  } finally {
    o.close();
  }
}
h.handle(
  "assembly-refresh-records:query",
  async (t, e) => {
    const n = E(
      String((e == null ? void 0 : e.dbPath) ?? Bt).trim()
    ), s = String((e == null ? void 0 : e.search) ?? "").trim(), r = Math.min(Math.max(Number((e == null ? void 0 : e.limit) ?? 500) || 500, 1), 5e3);
    try {
      if (!b(n))
        return {
          success: !0,
          message: "尚无装配体刷新记录（请先对装配体执行「刷新模型」）",
          dbPath: n,
          rows: []
        };
      const i = (await mn(n, s, r)).map((a) => ({
        assemblyName: a.assemblyName,
        assemblyPath: a.assemblyPath,
        firstRefreshedAt: a.firstRefreshedAt,
        ...a.thumbnail && a.thumbnail.length > 0 ? { thumbnailBase64: a.thumbnail.toString("base64") } : {}
      }));
      return {
        success: !0,
        message: i.length > 0 ? `共 ${i.length} 条` : "暂无记录",
        dbPath: n,
        rows: i
      };
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o),
        dbPath: n,
        rows: []
      };
    }
  }
);
h.handle(
  "assembly-refresh-records:export-excel",
  async (t, e) => {
    let n = E(String((e == null ? void 0 : e.excelPath) ?? "").trim());
    if (!n)
      return { success: !1, message: "excelPath 不能为空" };
    n.toLowerCase().endsWith(".xlsx") || (n = `${n}.xlsx`);
    const s = E(
      String((e == null ? void 0 : e.dbPath) ?? Bt)
    ), r = String((e == null ? void 0 : e.search) ?? "").trim(), o = Math.min(Math.max(Number((e == null ? void 0 : e.limit) ?? 5e3) || 5e3, 1), 5e3);
    if (!b(s))
      return { success: !1, message: "尚无装配体刷新记录（请先对装配体执行「刷新模型」）" };
    try {
      const i = await mn(s, r, o);
      if (i.length === 0)
        return { success: !1, message: "没有可导出的装配体刷新记录" };
      await F(n);
      const a = new ye.Workbook(), c = a.addWorksheet("装配体刷新记录");
      c.columns = [
        { header: "缩略图", key: "thumb", width: 14 },
        { header: "装配体名称", key: "assemblyName", width: 28 },
        { header: "装配体路径", key: "assemblyPath", width: 56 },
        { header: "首次刷新时间", key: "firstRefreshedAt", width: 20 }
      ];
      const u = c.getRow(1);
      u.alignment = { vertical: "middle", horizontal: "center" }, u.font = { bold: !0 };
      let g = 0;
      for (let m = 0; m < i.length; m++) {
        const l = i[m], p = m + 2;
        c.addRow({
          thumb: "",
          assemblyName: l.assemblyName,
          assemblyPath: l.assemblyPath,
          firstRefreshedAt: l.firstRefreshedAt
        });
        const S = c.getRow(p);
        if (S.height = 56, S.alignment = { vertical: "middle", horizontal: "center" }, l.thumbnail && l.thumbnail.length > 0)
          try {
            const _ = a.addImage({
              buffer: l.thumbnail,
              extension: "png"
            });
            c.addImage(_, {
              tl: { col: 0, row: p - 1 },
              ext: { width: 88, height: 66 }
            }), g++;
          } catch {
          }
      }
      return await a.xlsx.writeFile(n), {
        success: !0,
        message: `已导出装配体刷新记录 Excel（${i.length} 行，${g} 张缩略图）`,
        excelPath: n
      };
    } catch (i) {
      return {
        success: !1,
        message: i instanceof Error ? i.message : String(i)
      };
    }
  }
);
function Qe(t) {
  if (t == null)
    return "";
  if (t instanceof Date)
    return t.toLocaleString("zh-CN", { hour12: !1 });
  if (typeof t == "object") {
    const e = t;
    if (Array.isArray(e.richText))
      return e.richText.map((n) => n && typeof n == "object" && "text" in n ? String(n.text ?? "") : "").join("");
    if (typeof e.text == "string")
      return e.text;
    if ("result" in e && e.result != null)
      return Qe(e.result);
    if (typeof e.formula == "string")
      return e.formula;
  }
  return String(t);
}
h.handle(
  "excel:read-preview",
  async (t, e) => {
    const n = E(String((e == null ? void 0 : e.filePath) ?? "").trim());
    if (!n)
      return { success: !1, message: "filePath 不能为空" };
    if (!b(n))
      return { success: !1, message: "Excel 文件不存在" };
    const s = n.toLowerCase();
    if (!s.endsWith(".xlsx") && !s.endsWith(".xlsm"))
      return { success: !1, message: "仅支持 .xlsx / .xlsm 文件" };
    const r = Math.min(Math.max(Number((e == null ? void 0 : e.maxRows) ?? 200) || 200, 1), 2e3);
    try {
      const o = new ye.Workbook();
      await o.xlsx.readFile(n);
      const i = o.worksheets[0];
      if (!i)
        return { success: !1, message: "Excel 中没有工作表" };
      const a = [];
      for (i.eachRow({ includeEmpty: !0 }, (_) => {
        const d = [];
        _.eachCell({ includeEmpty: !0 }, (f, P) => {
          for (; d.length < P - 1; )
            d.push("");
          d[P - 1] = Qe(f.value);
        }), a.push(d);
      }); a.length > 0 && a[a.length - 1].every((_) => !_.trim()); )
        a.pop();
      if (a.length === 0)
        return {
          success: !0,
          message: "工作表为空",
          sheetName: i.name,
          headers: [],
          rows: [],
          totalRows: 0,
          truncated: !1
        };
      const c = a.reduce((_, d) => Math.max(_, d.length), 0), u = a.map((_) => {
        const d = [..._];
        for (; d.length < c; )
          d.push("");
        return d;
      }), g = u[0] ?? [], m = u.slice(1), l = m.length, p = l > r, S = p ? m.slice(0, r) : m;
      return {
        success: !0,
        message: p ? `已读取 ${r} / ${l} 行（仅预览前 ${r} 行）` : `已读取 ${l} 行`,
        sheetName: i.name,
        headers: g,
        rows: S,
        totalRows: l,
        truncated: p
      };
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o)
      };
    }
  }
);
async function se(t, e) {
  const n = t.export();
  await y.writeFile(e, Buffer.from(n));
}
h.handle(
  "part-drawing-dimensions:update-quantity",
  async (t, e) => {
    const n = E(String((e == null ? void 0 : e.dbPath) ?? ne)), s = Math.floor(Number(e == null ? void 0 : e.id) || 0), r = Math.max(1, Math.floor(Number(e == null ? void 0 : e.quantity) || 1));
    if (s <= 0)
      return { success: !1, message: "记录 id 无效" };
    if (!b(n))
      return { success: !1, message: "数据库文件尚不存在" };
    try {
      const o = await X(), i = await y.readFile(n), a = new o.Database(i);
      try {
        return a.run(
          "UPDATE part_drawing_dimensions SET quantity = ? WHERE id = ?",
          [r, s]
        ), a.getRowsModified() <= 0 ? { success: !1, message: `未找到 id=${s} 的出图尺寸记录` } : (await se(a, n), { success: !0, message: `已更新 #${s} 数量为 ${r}` });
      } finally {
        a.close();
      }
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o)
      };
    }
  }
);
h.handle(
  "part-drawing-dimensions:update-is-cut",
  async (t, e) => {
    const n = E(String((e == null ? void 0 : e.dbPath) ?? ne)), s = Math.floor(Number(e == null ? void 0 : e.id) || 0), r = (e == null ? void 0 : e.isCut) === !0;
    if (s <= 0)
      return { success: !1, message: "记录 id 无效" };
    if (!b(n))
      return { success: !1, message: "数据库文件尚不存在" };
    try {
      const o = await me(n);
      try {
        return o.run(
          "UPDATE part_drawing_dimensions SET is_cut = ? WHERE id = ?",
          [r ? 1 : 0, s]
        ), o.getRowsModified() <= 0 ? { success: !1, message: `未找到 id=${s} 的出图尺寸记录` } : (await se(o, n), { success: !0, message: `已更新 #${s} 是否已切割为 ${r ? "是" : "否"}` });
      } finally {
        o.close();
      }
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o)
      };
    }
  }
);
h.handle(
  "part-drawing-dimensions:thumbnail",
  async (t, e) => {
    var r, o;
    const n = E(String((e == null ? void 0 : e.dbPath) ?? ne)), s = Math.floor(Number(e == null ? void 0 : e.id) || 0);
    if (s <= 0)
      return { success: !1, message: "记录 id 无效" };
    if (!b(n))
      return { success: !1, message: "数据库文件尚不存在" };
    try {
      const i = await me(n);
      try {
        const c = (o = (r = i.exec(
          `SELECT thumbnail_png FROM part_drawing_dimensions WHERE id = ${s} AND thumbnail_png IS NOT NULL LIMIT 1`
        )[0]) == null ? void 0 : r.values[0]) == null ? void 0 : o[0];
        if (!c)
          return { success: !1, message: `id=${s} 无缩略图` };
        const u = (c instanceof Uint8Array, Buffer.from(c));
        return u.length === 0 ? { success: !1, message: `id=${s} 无缩略图` } : {
          success: !0,
          message: "ok",
          base64: u.toString("base64")
        };
      } finally {
        i.close();
      }
    } catch (i) {
      return {
        success: !1,
        message: i instanceof Error ? i.message : String(i)
      };
    }
  }
);
function re(t, e) {
  const n = String(t ?? "").trim();
  return n ? E(n) : e;
}
function ue(t, e) {
  var r, o;
  const n = e.replace(/'/g, "''"), s = t.exec(
    `SELECT COUNT(*) FROM pragma_table_info('bom_export_items') WHERE name='${n}'`
  );
  return Number(((o = (r = s[0]) == null ? void 0 : r.values[0]) == null ? void 0 : o[0]) ?? 0) > 0;
}
function ks(t) {
  if (t.run(`
    CREATE TABLE IF NOT EXISTS bom_exports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assembly_path TEXT NOT NULL,
      export_type TEXT NOT NULL,
      excel_path TEXT NOT NULL,
      assembly_display_name TEXT,
      exported_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE(assembly_path, export_type)
    );
  `), t.run("CREATE INDEX IF NOT EXISTS idx_be_excel_path ON bom_exports(excel_path);"), t.run(`
    CREATE TABLE IF NOT EXISTS bom_export_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      export_id INTEGER NOT NULL,
      row_index INTEGER NOT NULL,
      part_name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      dimension TEXT,
      category_group TEXT NOT NULL DEFAULT '',
      paint_status TEXT,
      paint_color TEXT,
      production_status TEXT NOT NULL DEFAULT '未提交',
      UNIQUE(export_id, row_index)
    );
  `), t.run("CREATE INDEX IF NOT EXISTS idx_bei_export_id ON bom_export_items(export_id);"), t.run(`
    CREATE TABLE IF NOT EXISTS bom_export_item_status_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      export_id INTEGER NOT NULL,
      part_name TEXT NOT NULL,
      category_group TEXT NOT NULL,
      production_status TEXT NOT NULL,
      changed_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `), t.run(
    "CREATE INDEX IF NOT EXISTS idx_beisl_export_part ON bom_export_item_status_log(export_id, part_name, category_group);"
  ), t.run(`
    CREATE TABLE IF NOT EXISTS bom_export_item_children (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      export_id INTEGER NOT NULL,
      parent_part_name TEXT NOT NULL,
      row_index INTEGER NOT NULL DEFAULT 0,
      part_name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      dimension TEXT,
      category_group TEXT NOT NULL DEFAULT '',
      paint_status TEXT,
      paint_color TEXT,
      FOREIGN KEY(export_id) REFERENCES bom_exports(id) ON DELETE CASCADE
    );
  `), t.run(
    "CREATE INDEX IF NOT EXISTS idx_beic_export_parent ON bom_export_item_children(export_id, parent_part_name);"
  ), ue(t, "production_status") || t.run("ALTER TABLE bom_export_items ADD COLUMN production_status TEXT NOT NULL DEFAULT '未提交'"), ue(t, "is_produced")) {
    const e = t.exec(
      "SELECT id, category_group, is_produced, production_status FROM bom_export_items"
    );
    if (e.length && e[0].values.length)
      for (const n of e[0].values) {
        const s = n, r = Number(s[0] ?? 0), o = String(s[1] ?? ""), i = Number(s[2] ?? 0) !== 0, a = String(s[3] ?? "").trim();
        if (!r || a && a !== de())
          continue;
        const c = Mt(o, i);
        t.run("UPDATE bom_export_items SET production_status = ? WHERE id = ?", [c, r]);
      }
  }
}
async function z(t) {
  const e = await X();
  let n;
  if (b(t)) {
    const s = await y.readFile(t);
    n = new e.Database(s);
  } else {
    const s = w.dirname(t);
    await y.mkdir(s, { recursive: !0 }), n = new e.Database();
  }
  return ks(n), n;
}
function Ze(t, e) {
  return `${t.trim().toLowerCase()}\0${e.trim().toLowerCase()}`;
}
function fn(t, e, n, s, r) {
  var g, m, l, p;
  const o = te(s, r);
  t.run(
    `INSERT INTO bom_export_item_status_log
      (export_id, part_name, category_group, production_status, changed_at)
     VALUES (?, ?, ?, ?, datetime('now','localtime'))`,
    [e, n, s, o]
  );
  const i = t.exec("SELECT last_insert_rowid()"), a = Number(((m = (g = i[0]) == null ? void 0 : g.values[0]) == null ? void 0 : m[0]) ?? 0), c = t.exec(
    `SELECT changed_at FROM bom_export_item_status_log WHERE id = ${Math.floor(a)} LIMIT 1`
  ), u = String(((p = (l = c[0]) == null ? void 0 : l.values[0]) == null ? void 0 : p[0]) ?? "");
  return a > 0 ? { id: a, productionStatus: o, changedAt: u } : null;
}
function $s(t, e) {
  const n = /* @__PURE__ */ new Map(), s = t.exec(
    `SELECT id, part_name, category_group, production_status, changed_at
     FROM bom_export_item_status_log
     WHERE export_id = ${Math.floor(e)}
     ORDER BY id DESC`
  );
  if (!s.length)
    return n;
  for (const r of s[0].values) {
    const o = r, i = String(o[1] ?? ""), a = String(o[2] ?? ""), c = Ze(i, a), u = {
      id: Number(o[0] ?? 0),
      productionStatus: String(o[3] ?? ""),
      changedAt: String(o[4] ?? "")
    }, g = n.get(c) ?? [];
    g.push(u), n.set(c, g);
  }
  return n;
}
function vs(t, e) {
  const n = ue(t, "is_produced"), s = n ? "export_id, part_name, category_group, production_status, is_produced" : "export_id, part_name, category_group, production_status", r = t.exec(
    `SELECT ${s} FROM bom_export_items WHERE id = ${Math.floor(e)} LIMIT 1`
  );
  if (!r.length || !r[0].values.length)
    return null;
  const o = r[0].values[0], i = String(o[2] ?? ""), a = { production_status: o[3] };
  return n && (a.is_produced = o[4]), {
    exportId: Number(o[0] ?? 0),
    partName: String(o[1] ?? ""),
    categoryGroup: i,
    productionStatus: et(a, i)
  };
}
function et(t, e) {
  const n = String(t.production_status ?? "").trim();
  return n ? te(e, n) : "is_produced" in t ? Mt(e, Number(t.is_produced ?? 0) !== 0) : de();
}
function Ee(t, e) {
  var r;
  const n = t.exec(
    `SELECT id, assembly_path, export_type, excel_path, assembly_display_name, exported_at
     FROM bom_exports
     WHERE lower(excel_path) = lower('${e.replace(/'/g, "''")}')
     LIMIT 1`
  );
  if (!n.length || !((r = n[0]) != null && r.values.length))
    return null;
  const s = n[0].values[0];
  return {
    id: Number(s[0] ?? 0),
    assemblyPath: String(s[1] ?? ""),
    exportType: String(s[2] ?? ""),
    excelPath: String(s[3] ?? ""),
    assemblyDisplayName: String(s[4] ?? ""),
    exportedAt: String(s[5] ?? "")
  };
}
function hn(t, e, n) {
  var a;
  const s = e.replace(/'/g, "''"), r = n.replace(/'/g, "''"), o = t.exec(
    `SELECT id, assembly_path, export_type, excel_path, assembly_display_name, exported_at
     FROM bom_exports
     WHERE lower(assembly_path) = lower('${s}')
       AND export_type = '${r}'
     LIMIT 1`
  );
  if (!o.length || !((a = o[0]) != null && a.values.length))
    return null;
  const i = o[0].values[0];
  return {
    id: Number(i[0] ?? 0),
    assemblyPath: String(i[1] ?? ""),
    exportType: String(i[2] ?? ""),
    excelPath: String(i[3] ?? ""),
    assemblyDisplayName: String(i[4] ?? ""),
    exportedAt: String(i[5] ?? "")
  };
}
function Bs(t, e) {
  const n = /* @__PURE__ */ new Map(), s = t.exec(
    `SELECT parent_part_name, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color
     FROM bom_export_item_children
     WHERE export_id = ${Math.floor(e)}
     ORDER BY parent_part_name, row_index`
  );
  if (!s.length)
    return n;
  const r = s[0].columns;
  for (const o of s[0].values) {
    const i = o, a = (m) => {
      const l = r.indexOf(m);
      return l >= 0 ? i[l] : "";
    }, c = String(a("parent_part_name") ?? ""), u = {
      partName: String(a("part_name") ?? ""),
      quantity: Number(a("quantity") ?? 1) || 1,
      dimension: String(a("dimension") ?? ""),
      categoryGroup: String(a("category_group") ?? ""),
      paintStatus: String(a("paint_status") ?? ""),
      paintColor: String(a("paint_color") ?? "")
    }, g = n.get(c) ?? [];
    g.push(u), n.set(c, g);
  }
  return n;
}
function ee(t, e) {
  const n = ue(t, "is_produced"), s = n ? "id, export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status, is_produced" : "id, export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status", r = t.exec(
    `SELECT ${s}
     FROM bom_export_items
     WHERE export_id = ${Math.floor(e)}`
  );
  if (!r.length)
    return [];
  const o = r[0].columns, i = $s(t, e), a = Bs(t, e), c = r[0].values.map((u) => {
    const g = u, m = (d) => {
      const f = o.indexOf(d);
      return f >= 0 ? g[f] : "";
    }, l = String(m("category_group") ?? ""), p = String(m("part_name") ?? ""), S = {
      production_status: m("production_status")
    };
    n && (S.is_produced = m("is_produced"));
    const _ = a.get(p) ?? [];
    return {
      id: Number(m("id") ?? 0),
      exportId: Number(m("export_id") ?? 0),
      rowIndex: Number(m("row_index") ?? 0),
      partName: p,
      quantity: Number(m("quantity") ?? 1) || 1,
      dimension: String(m("dimension") ?? ""),
      categoryGroup: l,
      paintStatus: String(m("paint_status") ?? ""),
      paintColor: String(m("paint_color") ?? ""),
      productionStatus: et(S, l),
      statusHistory: i.get(Ze(p, l)) ?? [],
      children: _.length > 0 ? _ : void 0,
      childCount: _.length > 0 ? _.length : void 0
    };
  });
  return kt(c);
}
function Fs(t, e) {
  const n = /* @__PURE__ */ new Map(), s = ue(t, "is_produced"), r = s ? "part_name, category_group, production_status, is_produced" : "part_name, category_group, production_status", o = t.exec(
    `SELECT ${r} FROM bom_export_items WHERE export_id = ${Math.floor(e)}`
  );
  if (!o.length)
    return n;
  const i = o[0].columns;
  for (const a of o[0].values) {
    const c = a, u = (p) => {
      const S = i.indexOf(p);
      return S >= 0 ? c[S] : "";
    }, g = String(u("part_name") ?? ""), m = String(u("category_group") ?? ""), l = {
      production_status: u("production_status")
    };
    s && (l.is_produced = u("is_produced")), n.set(Ze(g, m), et(l, m));
  }
  return n;
}
async function Us(t) {
  const e = new ye.Workbook();
  await e.xlsx.readFile(t);
  const n = e.worksheets[0];
  if (!n)
    return [];
  const s = [];
  for (n.eachRow({ includeEmpty: !0 }, (r) => {
    const o = [];
    r.eachCell({ includeEmpty: !0 }, (i, a) => {
      for (; o.length < a - 1; )
        o.push("");
      o[a - 1] = Qe(i.value);
    }), s.push(o);
  }); s.length > 0 && s[s.length - 1].every((r) => !r.trim()); )
    s.pop();
  return s;
}
function Ws(t, e, n, s, r) {
  var a, c;
  t.run(
    `INSERT INTO bom_exports (assembly_path, export_type, excel_path, assembly_display_name, exported_at)
     VALUES (?, ?, ?, ?, datetime('now','localtime'))
     ON CONFLICT(assembly_path, export_type) DO UPDATE SET
       excel_path = excluded.excel_path,
       assembly_display_name = excluded.assembly_display_name,
       exported_at = excluded.exported_at`,
    [e, n, s, r]
  );
  const i = (c = (a = t.exec(
    `SELECT id FROM bom_exports
     WHERE lower(assembly_path) = lower('${e.replace(/'/g, "''")}')
       AND lower(export_type) = lower('${n.replace(/'/g, "''")}')
     LIMIT 1`
  )[0]) == null ? void 0 : a.values[0]) == null ? void 0 : c[0];
  return Number(i ?? 0);
}
h.handle(
  "bom-workflow:query-by-excel",
  async (t, e) => {
    const n = E(String((e == null ? void 0 : e.excelPath) ?? "").trim()), s = re(e == null ? void 0 : e.dbPath, q);
    if (!n)
      return { success: !1, message: "excelPath 不能为空" };
    if (!b(s))
      return {
        success: !0,
        message: "数据库尚不存在，预览时将尝试从 Excel 导入",
        dbPath: s,
        export: null,
        items: []
      };
    try {
      const r = await z(s);
      try {
        const o = Ee(r, n);
        if (!o)
          return {
            success: !0,
            message: "数据库中尚无该 Excel 对应记录",
            dbPath: s,
            export: null,
            items: []
          };
        const i = ee(r, o.id);
        return {
          success: !0,
          message: i.length > 0 ? `共 ${i.length} 条零件` : "尚无零件明细",
          dbPath: s,
          export: o,
          items: i
        };
      } finally {
        r.close();
      }
    } catch (r) {
      return {
        success: !1,
        message: r instanceof Error ? r.message : String(r),
        dbPath: s,
        export: null,
        items: []
      };
    }
  }
);
h.handle(
  "bom-workflow:query-by-assembly",
  async (t, e) => {
    const n = E(String((e == null ? void 0 : e.assemblyPath) ?? "").trim()), s = String((e == null ? void 0 : e.exportType) ?? "喷漆").trim() || "喷漆", r = re(e == null ? void 0 : e.dbPath, q);
    if (!n)
      return { success: !1, message: "assemblyPath 不能为空" };
    if (!b(r))
      return {
        success: !0,
        message: "数据库尚不存在",
        dbPath: r,
        export: null,
        items: []
      };
    try {
      const o = await z(r);
      try {
        const i = hn(o, n, s);
        if (!i)
          return {
            success: !0,
            message: "数据库中尚无该装配体的喷漆 BOM 记录",
            dbPath: r,
            export: null,
            items: []
          };
        const a = ee(o, i.id);
        return {
          success: !0,
          message: a.length > 0 ? `共 ${a.length} 条零件` : "尚无零件明细",
          dbPath: r,
          export: i,
          items: a
        };
      } finally {
        o.close();
      }
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o),
        dbPath: r,
        export: null,
        items: []
      };
    }
  }
);
const js = ["喷漆单位零件BOM", "喷漆", "装配体层级表"];
function Gs(t, e, n, s) {
  for (const o of s) {
    const i = hn(t, e, o);
    if (!i)
      continue;
    const a = ee(t, i.id);
    if (a.length > 0)
      return { export: i, items: a };
  }
  const r = /* @__PURE__ */ new Set();
  for (const o of n) {
    const i = o.trim().toLowerCase();
    if (!i || r.has(i))
      continue;
    r.add(i);
    const a = Ee(t, o);
    if (!a)
      continue;
    const c = ee(t, a.id);
    if (c.length > 0)
      return { export: a, items: c };
  }
  return null;
}
h.handle(
  "bom-workflow:query-detail",
  async (t, e) => {
    const n = E(String((e == null ? void 0 : e.assemblyPath) ?? "").trim()), s = re(e == null ? void 0 : e.dbPath, q), r = (Array.isArray(e == null ? void 0 : e.excelPaths) ? e.excelPaths : []).map((i) => E(String(i ?? "").trim())).filter(Boolean), o = (Array.isArray(e == null ? void 0 : e.exportTypes) && e.exportTypes.length > 0 ? e.exportTypes : [...js]).map((i) => String(i ?? "").trim()).filter(Boolean);
    if (!n && r.length === 0)
      return { success: !1, message: "assemblyPath 或 excelPaths 不能为空" };
    if (!b(s))
      return {
        success: !0,
        message: "数据库尚不存在",
        dbPath: s,
        export: null,
        items: []
      };
    try {
      const i = await z(s);
      try {
        const a = Gs(i, n, r, o);
        return a ? {
          success: !0,
          message: `共 ${a.items.length} 条 BOM 明细`,
          dbPath: s,
          export: a.export,
          items: a.items
        } : {
          success: !0,
          message: "数据库中尚无该装配体的 BOM 明细",
          dbPath: s,
          export: null,
          items: []
        };
      } finally {
        i.close();
      }
    } catch (i) {
      return {
        success: !1,
        message: i instanceof Error ? i.message : String(i),
        dbPath: s,
        export: null,
        items: []
      };
    }
  }
);
h.handle(
  "bom-workflow:sync-from-excel",
  async (t, e) => {
    const n = E(String((e == null ? void 0 : e.excelPath) ?? "").trim()), s = E(String((e == null ? void 0 : e.assemblyPath) ?? "").trim()), r = String((e == null ? void 0 : e.exportType) ?? "").trim(), o = re(e == null ? void 0 : e.dbPath, q);
    if (!n || !b(n))
      return { success: !1, message: "Excel 文件不存在" };
    if (!s || !r)
      return { success: !1, message: "assemblyPath 与 exportType 不能为空" };
    try {
      const i = await Us(n), a = In(i, r);
      if (a.rows.length === 0)
        return { success: !1, message: "未能从 Excel 解析出 BOM 零件行" };
      const c = await z(o);
      try {
        const u = Ee(c, n), g = u ? Fs(c, u.id) : /* @__PURE__ */ new Map(), m = Ws(
          c,
          s,
          r,
          n,
          String((e == null ? void 0 : e.assemblyDisplayName) ?? a.assemblyDisplayName ?? "").trim()
        );
        c.run("DELETE FROM bom_export_items WHERE export_id = ?", [m]);
        const l = kt(
          Mn(m, a.rows, g)
        );
        for (let _ = 0; _ < l.length; _++) {
          const d = l[_];
          c.run(
            `INSERT INTO bom_export_items
              (export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              m,
              _,
              d.partName,
              d.quantity,
              d.dimension,
              d.categoryGroup,
              d.paintStatus,
              d.paintColor,
              te(d.categoryGroup, d.productionStatus)
            ]
          );
        }
        await se(c, o);
        const p = Ee(c, n), S = ee(c, m);
        return {
          success: !0,
          message: `已从 Excel 导入 ${S.length} 条零件`,
          dbPath: o,
          export: p,
          items: S
        };
      } finally {
        c.close();
      }
    } catch (i) {
      return {
        success: !1,
        message: i instanceof Error ? i.message : String(i)
      };
    }
  }
);
h.handle(
  "bom-workflow:update-production-status",
  async (t, e) => {
    const n = Math.floor(Number(e == null ? void 0 : e.itemId) || 0), s = String((e == null ? void 0 : e.categoryGroup) ?? "").trim(), r = te(
      s,
      String((e == null ? void 0 : e.productionStatus) ?? "")
    ), o = re(e == null ? void 0 : e.dbPath, q);
    if (n <= 0)
      return { success: !1, message: "itemId 无效" };
    if (!b(o))
      return { success: !1, message: "数据库文件尚不存在" };
    try {
      const i = await z(o);
      try {
        const a = vs(i, n);
        if (!a)
          return { success: !1, message: `未找到 id=${n} 的零件记录` };
        if (a.productionStatus === r)
          return {
            success: !0,
            message: `生产状态已是「${r}」`,
            logEntry: null
          };
        i.run("UPDATE bom_export_items SET production_status = ? WHERE id = ?", [
          r,
          n
        ]);
        let c = null;
        return Rt(a.productionStatus, r) && (c = fn(
          i,
          a.exportId,
          a.partName,
          a.categoryGroup,
          r
        )), await se(i, o), {
          success: !0,
          message: `生产状态已更新为「${r}」`,
          changed: 1,
          logEntry: c
        };
      } finally {
        i.close();
      }
    } catch (i) {
      return {
        success: !1,
        message: i instanceof Error ? i.message : String(i)
      };
    }
  }
);
h.handle(
  "bom-workflow:mark-category-status",
  async (t, e) => {
    const n = Math.floor(Number(e == null ? void 0 : e.exportId) || 0), s = String((e == null ? void 0 : e.categoryGroup) ?? "").trim(), r = te(
      s,
      String((e == null ? void 0 : e.productionStatus) ?? It(s))
    ), o = re(e == null ? void 0 : e.dbPath, q);
    if (n <= 0)
      return { success: !1, message: "exportId 无效" };
    if (!s)
      return { success: !1, message: "categoryGroup 不能为空" };
    if (!b(o))
      return { success: !1, message: "数据库文件尚不存在" };
    try {
      const i = await z(o);
      try {
        const a = ee(i, n).filter(
          (u) => u.categoryGroup === s
        );
        i.run(
          "UPDATE bom_export_items SET production_status = ? WHERE export_id = ? AND category_group = ?",
          [r, n, s]
        );
        let c = 0;
        for (const u of a)
          u.productionStatus !== r && (Rt(u.productionStatus, r) && fn(
            i,
            n,
            u.partName,
            u.categoryGroup,
            r
          ), c++);
        return await se(i, o), {
          success: !0,
          message: `已将 ${c} 条「${s}」更新为「${r}」`,
          changed: c
        };
      } finally {
        i.close();
      }
    } catch (i) {
      return {
        success: !1,
        message: i instanceof Error ? i.message : String(i)
      };
    }
  }
);
function tt() {
  return `${(String(process.env.SW_PLUGIN_BRIDGE_URL ?? "").trim() || "http://127.0.0.1:8789").replace(/\/$/, "")}/`;
}
function Hs() {
  return tt().replace(/\/$/, "");
}
function nt(t) {
  const e = t.getFullYear(), n = String(t.getMonth() + 1).padStart(2, "0"), s = String(t.getDate()).padStart(2, "0");
  return `${e}-${n}-${s}`;
}
function qs(t = /* @__PURE__ */ new Date()) {
  const e = new Date(t);
  return e.setDate(e.getDate() - 1), nt(e);
}
function st(t = /* @__PURE__ */ new Date()) {
  return nt(t);
}
function Xs(t, e) {
  const n = st();
  return e && t !== n ? `${t} ～ ${n}` : t;
}
function Ce(t, e, n, s = !1) {
  const r = e.replace(/'/g, "''"), o = st(), i = n ? o : e, a = i.replace(/'/g, "''"), c = s ? `date(${t}, 'localtime')` : `date(${t})`;
  return e === i ? `${c} = date('${r}')` : `${c} >= date('${r}') AND ${c} <= date('${a}')`;
}
function ke(t) {
  const e = t.split("-").map((a) => Number(a)), n = e[0] ?? 1970, s = e[1] ?? 1, r = e[2] ?? 1, o = new Date(n, s - 1, r, 0, 0, 0, 0), i = new Date(n, s - 1, r + 1, 0, 0, 0, 0);
  return { startMs: o.getTime(), endMs: i.getTime() };
}
function Ks(t, e) {
  const { startMs: n } = ke(t), s = new Date(n);
  return s.setDate(s.getDate() + e), nt(s);
}
async function rt(t) {
  const e = await X();
  await F(t);
  let n;
  if (b(t)) {
    const s = await y.readFile(t);
    n = new e.Database(s);
  } else
    n = new e.Database();
  return n.run(`
    CREATE TABLE IF NOT EXISTS todo_tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      image_data_url TEXT,
      completed INTEGER NOT NULL DEFAULT 0,
      created_at_ms INTEGER NOT NULL,
      completed_at_ms INTEGER,
      updated_at_ms INTEGER NOT NULL
    )`), n.run(
    "CREATE INDEX IF NOT EXISTS idx_todo_created_at_ms ON todo_tasks(created_at_ms)"
  ), n;
}
function zs(t) {
  return {
    id: String(t[0] ?? ""),
    title: String(t[1] ?? ""),
    note: String(t[2] ?? ""),
    imageDataUrl: t[3] == null || t[3] === "" ? void 0 : String(t[3]),
    completed: Number(t[4] ?? 0) !== 0,
    createdAt: Number(t[5] ?? 0),
    completedAt: t[6] == null || t[6] === "" ? void 0 : Number(t[6])
  };
}
function gn(t) {
  const e = t.exec(`
    SELECT id, title, note, image_data_url, completed, created_at_ms, completed_at_ms
    FROM todo_tasks
    ORDER BY completed ASC, created_at_ms DESC`);
  return !e.length || !e[0].values.length ? [] : e[0].values.map((n) => zs(n));
}
function Ys(t, e) {
  t.run("DELETE FROM todo_tasks");
  const n = Date.now();
  for (const s of e) {
    const r = String(s.id ?? "").replace(/'/g, "''");
    if (!r) continue;
    const o = String(s.title ?? "").replace(/'/g, "''"), i = String(s.note ?? "").replace(/'/g, "''"), a = s.imageDataUrl && s.imageDataUrl.length > 0 ? `'${String(s.imageDataUrl).replace(/'/g, "''")}'` : "NULL", c = s.completed ? 1 : 0, u = Math.floor(Number(s.createdAt) || n), g = s.completedAt != null && Number.isFinite(s.completedAt) ? String(Math.floor(Number(s.completedAt))) : "NULL", m = n;
    t.run(`
      INSERT INTO todo_tasks (
        id, title, note, image_data_url, completed, created_at_ms, completed_at_ms, updated_at_ms
      ) VALUES (
        '${r}', '${o}', '${i}', ${a}, ${c}, ${u}, ${g}, ${m}
      )`);
  }
}
async function Js(t) {
  if (!b(t))
    return null;
  const e = await X(), n = await y.readFile(t);
  return new e.Database(n);
}
h.handle("todo-tasks:list", async (t, e) => {
  const n = E(String((e == null ? void 0 : e.dbPath) ?? ve));
  try {
    const s = await rt(n);
    try {
      const r = gn(s);
      return { success: !0, message: `共 ${r.length} 项`, dbPath: n, tasks: r };
    } finally {
      s.close();
    }
  } catch (s) {
    return {
      success: !1,
      message: s instanceof Error ? s.message : String(s),
      dbPath: n,
      tasks: []
    };
  }
});
h.handle(
  "todo-tasks:save-all",
  async (t, e) => {
    const n = E(String((e == null ? void 0 : e.dbPath) ?? ve)), r = (Array.isArray(e == null ? void 0 : e.tasks) ? e.tasks : []).map((o) => {
      if (!o || typeof o != "object") return null;
      const i = o, a = typeof i.id == "string" ? i.id.trim() : "", c = typeof i.title == "string" ? i.title.trim() : "";
      return !a || !c ? null : {
        id: a,
        title: c,
        note: typeof i.note == "string" ? i.note : "",
        imageDataUrl: typeof i.imageDataUrl == "string" && i.imageDataUrl.length > 0 ? i.imageDataUrl : void 0,
        completed: !!i.completed,
        createdAt: typeof i.createdAt == "number" && Number.isFinite(i.createdAt) ? i.createdAt : Date.now(),
        completedAt: typeof i.completedAt == "number" && Number.isFinite(i.completedAt) ? i.completedAt : void 0
      };
    }).filter((o) => o != null);
    try {
      const o = await rt(n);
      try {
        return Ys(o, r), await se(o, n), { success: !0, message: `已保存 ${r.length} 项`, dbPath: n };
      } finally {
        o.close();
      }
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o),
        dbPath: n
      };
    }
  }
);
h.handle(
  "yesterday-review:collect",
  async (t, e) => {
    const n = (e == null ? void 0 : e.includeToday) !== !1, s = String((e == null ? void 0 : e.dateKey) ?? qs()).trim(), r = n ? st() : s, o = Xs(s, n), i = ke(r).endMs, a = Ks(
      r,
      -4
    ), c = ke(a).startMs, u = E(String((e == null ? void 0 : e.todoDbPath) ?? ve)), g = E(
      String((e == null ? void 0 : e.partDrawingDbPath) ?? ne)
    ), m = E(
      String((e == null ? void 0 : e.topologyDbPath) ?? Wn)
    ), l = E(
      String((e == null ? void 0 : e.bomWorkflowDbPath) ?? q)
    ), p = [], S = [], _ = [], d = [];
    try {
      if (b(g)) {
        const A = await me(g);
        try {
          const D = T(A, "assembly_path"), N = T(A, "part_path"), O = jt(
            D,
            T(A, "thickness_mm"),
            T(A, "material_display"),
            T(A, "is_cut"),
            N
          ), L = `SELECT ${O}
            FROM part_drawing_dimensions
            WHERE ${Ce("created_at", s, n)}
            ORDER BY created_at DESC, id DESC
            LIMIT 500`, I = A.exec(L);
          if (I.length > 0 && I[0].values.length > 0)
            for (const $ of I[0].values) {
              const R = {};
              O.split(",").map((De) => De.trim()).forEach((De, wn) => {
                R[De] = $[wn];
              });
              const Y = String(R.file_path ?? ""), Ae = R.part_path == null ? "" : String(R.part_path), it = R.assembly_path == null ? "" : String(R.assembly_path), at = Ae || Y;
              if (!vn(at, it))
                continue;
              const ct = $n(at, it);
              ct && p.push({
                partName: String(R.part_name ?? ""),
                filePath: Y,
                orderFolder: ct,
                category: String(R.category ?? ""),
                specDimension: String(R.spec_dimension ?? ""),
                source: String(R.source ?? ""),
                createdAt: String(R.created_at ?? "")
              });
            }
        } finally {
          A.close();
        }
      }
      const f = await Js(m);
      if (f)
        try {
          const A = `SELECT part_name, file_path, datetime(created_at, 'localtime') AS created_at
            FROM parts
            WHERE ${Ce("created_at", s, n, !0)}
            ORDER BY datetime(created_at, 'localtime') DESC, id DESC
            LIMIT 500`, D = f.exec(A);
          if (D.length > 0 && D[0].values.length > 0)
            for (const N of D[0].values) {
              const O = N, L = String(O[1] ?? "");
              if (!ie(L))
                continue;
              const I = Re(L);
              I && S.push({
                partName: String(O[0] ?? ""),
                filePath: L,
                orderFolder: I,
                createdAt: String(O[2] ?? "")
              });
            }
        } finally {
          f.close();
        }
      const P = await rt(u);
      try {
        const A = gn(P);
        for (const D of A)
          !D.completed && D.createdAt >= c && D.createdAt < i && _.push(D);
      } finally {
        P.close();
      }
      if (b(l)) {
        const A = await z(l);
        try {
          const D = `SELECT e.excel_path, l.part_name, l.category_group, l.production_status, l.changed_at
            FROM bom_export_item_status_log l
            INNER JOIN bom_exports e ON e.id = l.export_id
            WHERE ${Ce("l.changed_at", s, n)}
            ORDER BY l.changed_at DESC, l.id DESC
            LIMIT 500`, N = A.exec(D);
          if (N.length > 0 && N[0].values.length > 0)
            for (const O of N[0].values) {
              const L = O, I = String(L[0] ?? "").trim(), $ = I ? w.dirname(I) : "";
              !$ || !ie($) || d.push({
                orderFolder: $,
                partName: String(L[1] ?? ""),
                categoryGroup: String(L[2] ?? ""),
                productionStatus: String(L[3] ?? ""),
                changedAt: String(L[4] ?? "")
              });
            }
        } finally {
          A.close();
        }
      }
      return {
        success: !0,
        message: "ok",
        reviewDate: s,
        throughDate: r,
        reviewPeriodLabel: o,
        includeToday: n,
        newPartDrawingRows: p,
        newTopologyParts: S,
        newTodoTasks: _,
        newWorkflowStatusChanges: d
      };
    } catch (f) {
      return {
        success: !1,
        message: f instanceof Error ? f.message : String(f),
        reviewDate: s,
        throughDate: r,
        reviewPeriodLabel: o,
        includeToday: n,
        newPartDrawingRows: p,
        newTopologyParts: S,
        newTodoTasks: _,
        newWorkflowStatusChanges: d
      };
    }
  }
);
h.handle("window:focusRenderer", (t) => {
  fe(t);
});
h.handle("window:adjustWidth", (t, e) => {
  const n = Te;
  if (!n || n.isDestroyed() || n.isMaximized()) return;
  const s = Number(e);
  if (!Number.isFinite(s) || s === 0) return;
  const r = n.getBounds(), i = Dt.getDisplayMatching(r).workAreaSize.width;
  let a = r.width + Math.round(s);
  a > i && (a = i), a < 200 && (a = 200), n.setBounds({
    x: r.x,
    y: r.y,
    width: a,
    height: r.height
  });
});
h.handle("window:openDetached", (t, e) => {
  if (typeof e == "string") {
    bt(e);
    return;
  }
  const n = e && typeof e == "object" ? e : {}, s = String(n.tab ?? ""), r = {};
  (n.autoReview === !0 || n.autoReview === "1") && (r.autoReview = "1");
  const o = Xt(n.mode);
  bt(s, r, void 0, o ? { mode: o } : void 0);
});
h.handle("window:openDetachedPopup", (t, e) => {
  const n = e && typeof e == "object" ? e : {}, s = String(n.tab ?? "");
  if (!le(s))
    return;
  const r = {};
  (n.autoReview === !0 || n.autoReview === "1") && (r.autoReview = "1"), Ke(s, r);
});
h.handle("window:setDetachedOrbMode", (t, e) => {
  const n = k.fromWebContents(t.sender);
  if (!n)
    return null;
  const s = v.get(n.id);
  return (s == null ? void 0 : s.mode) === "float" && Ke(s.initialTab, s.extraQuery), n.getBounds();
});
h.handle("window:getDetachedBounds", (t) => {
  const e = k.fromWebContents(t.sender);
  if (!e)
    return null;
  const n = e.getBounds();
  return ae(n) ?? n;
});
h.handle("window:moveDetachedBy", (t, e, n) => {
  const s = k.fromWebContents(t.sender);
  if (!s)
    return;
  const r = Number(e), o = Number(n);
  if (!Number.isFinite(r) || !Number.isFinite(o) || r === 0 && o === 0)
    return;
  const i = s.getBounds(), a = {
    x: Math.round(i.x + r),
    y: Math.round(i.y + o),
    width: i.width,
    height: i.height
  };
  s.setBounds(a);
  const c = v.get(s.id);
  (c == null ? void 0 : c.mode) === "float" && (qe(s, a), j());
});
h.handle("window:getDetachedStatus", (t, e) => {
  const n = String(e ?? "").trim();
  return le(n) ? zt(n) : { open: !1 };
});
h.handle("window:closeDetached", (t, e) => {
  const n = String(e ?? "").trim();
  le(n) && gs(n);
});
h.handle("window:closeCurrentDetached", (t) => {
  const e = k.fromWebContents(t.sender);
  if (!e || e.isDestroyed())
    return;
  const n = v.get(e.id);
  e.close(), n && he(n.initialTab);
});
h.handle("sw-toolbar:drain", async () => {
  if (process.platform !== "win32")
    return [];
  const t = `${Hs()}/api/sw-command-drain`, e = new AbortController(), n = setTimeout(() => e.abort(), 15e3);
  try {
    const s = await fetch(t, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: e.signal
    });
    if (!s.ok)
      return [];
    const r = await s.json();
    return Array.isArray(r.names) ? r.names.map((o) => String(o)) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(n);
  }
});
function pn() {
  return `${(String(process.env.PTOOLS_BRIDGE_URL ?? "").trim() || "http://127.0.0.1:8790").replace(/\/$/, "")}/`;
}
function xt() {
  return `${(String(process.env.CAXA_BRIDGE_URL ?? "").trim() || "http://127.0.0.1:8791").replace(/\/$/, "")}/`;
}
function $e() {
  return `${(String(process.env.CAD_BRIDGE_URL ?? "").trim() || "http://127.0.0.1:8792").replace(/\/$/, "")}/`;
}
let Pe = null;
async function ot() {
  return Pe || (Pe = await import(Ct(
    w.join(w.dirname(Nt(import.meta.url)), "../server/ensurePluginBridge.mjs")
  ).href)), Pe;
}
let oe = 0;
const _n = 3e4;
async function Vs() {
  if (process.platform !== "win32") return { ok: !0 };
  const t = Date.now();
  if (oe > t)
    return { ok: !0 };
  const n = await (await ot()).ensureSwBridge({
    bridgeUrl: tt().replace(/\/$/, "")
  });
  return n.ok ? oe = t + _n : oe = t + 2e3, n;
}
async function Qs() {
  return process.platform !== "win32" ? { ok: !0 } : (await ot()).ensureCadBridge({
    bridgeUrl: $e().replace(/\/$/, "")
  });
}
h.handle("caxa-bridge:request", async (t, e) => {
  if (process.platform !== "win32")
    return {
      success: !1,
      message: "CAXA 命令桥接仅在 Windows 上可用。"
    };
  const n = xt(), s = JSON.stringify(e ?? {}), r = new AbortController(), o = setTimeout(() => r.abort(), 12e4);
  try {
    const i = await fetch(n, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(s, "utf8"))
      },
      body: s,
      signal: r.signal
    }), a = await i.json();
    return i.ok ? a : { success: !1, message: typeof a.message == "string" && a.message ? a.message : `HTTP ${i.status}` };
  } catch (i) {
    const a = xt();
    return { success: !1, message: i instanceof Error ? i.name === "AbortError" ? `CAXA 命令桥接超时（${a}）：请确认 CAXA 已启动且已 CRXLOAD mycaxa.crx，并在 CAXA 命令行执行 BridgeStatus。` : `无法连接 ${a}：${i.message}。请 CRXLOAD 最新 mycaxa.crx；若改端口请设 CAXA_BRIDGE_URL。` : String(i) };
  } finally {
    clearTimeout(o);
  }
});
h.handle("cad-bridge:request", async (t, e) => {
  if (process.platform !== "win32")
    return {
      success: !1,
      message: "CAD 命令桥接仅在 Windows 上可用。"
    };
  const n = await Qs();
  if (!n.ok)
    return {
      success: !1,
      message: n.message || "AutoCAD 桥不可用"
    };
  const s = $e(), r = JSON.stringify(e ?? {}), o = new AbortController(), i = setTimeout(() => o.abort(), 18e4);
  try {
    const a = await fetch(s, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(r, "utf8"))
      },
      body: r,
      signal: o.signal
    }), c = await a.json();
    return a.ok ? c : { success: !1, message: typeof c.message == "string" && c.message ? c.message : `HTTP ${a.status}` };
  } catch (a) {
    const c = $e();
    return { success: !1, message: a instanceof Error ? a.name === "AbortError" ? `CAD 命令桥接超时（${c}）：请确认 AutoCAD 已启动且已 NETLOAD cad_plugin。` : `无法连接 ${c}：${a.message}。请 NETLOAD cad_plugin；若改端口请设 CAD_BRIDGE_URL。` : String(a) };
  } finally {
    clearTimeout(i);
  }
});
h.handle("ptools-bridge:request", async (t, e) => {
  const n = pn(), s = new AbortController(), r = setTimeout(() => s.abort(), 6e5);
  try {
    const o = await fetch(n, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(e ?? {}),
      signal: s.signal
    }), i = await o.json();
    return o.ok ? i : { success: !1, message: typeof i.message == "string" && i.message ? i.message : `HTTP ${o.status}` };
  } catch (o) {
    return { success: !1, message: o instanceof Error ? o.name === "AbortError" ? "ptools 命令桥接超时：请确认已运行 python -m ptools.command_bridge_server。" : o.message : String(o) };
  } finally {
    clearTimeout(r);
  }
});
h.handle("ptools-bridge:start", async () => {
  if (process.platform !== "win32")
    return {
      success: !1,
      message: "ptools 命令桥启动当前仅在 Windows 上可用。"
    };
  const e = await (await ot()).ensurePtoolsBridge({
    bridgeUrl: pn().replace(/\/$/, "")
  });
  return e.ok ? {
    success: !0,
    message: e.launched ? "ptools 命令桥已启动并就绪（8790）。" : "ptools 命令桥已在运行。"
  } : {
    success: !1,
    message: e.message || "ptools 命令桥启动失败。请确认 my_python/.venv 已创建（setup_venv.ps1）。"
  };
});
h.handle(
  "git-push-schedule:get-status",
  () => Je()
);
h.handle(
  "git-push-schedule:set-config",
  async (t, e) => Cs(e)
);
h.handle(
  "git-push-schedule:trigger-now",
  async () => Ns()
);
async function Le(t) {
  const e = tt(), n = new AbortController(), s = setTimeout(() => n.abort(), 12e4);
  try {
    const r = await fetch(e, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(t ?? {}),
      signal: n.signal
    }), o = await r.json();
    return r.ok ? (oe = Date.now() + _n, o) : { success: !1, message: typeof o.message == "string" && o.message ? o.message : `HTTP ${r.status}` };
  } catch (r) {
    return { success: !1, message: r instanceof Error ? r.name === "AbortError" ? "SolidWorks 命令桥接超时：请确认 SolidWorks 已启动且本仓库插件已加载。" : r.message : String(r) };
  } finally {
    clearTimeout(s);
  }
}
h.handle("sw-bridge:request", async (t, e) => {
  if (process.platform !== "win32")
    return {
      success: !1,
      message: "SolidWorks 命令桥接仅在 Windows 上可用。"
    };
  const n = Date.now();
  if (oe > n)
    return Le(e);
  let s = await Le(e);
  if (s.success !== !1 || !Zs(s.message))
    return s;
  const r = await Vs();
  return r.ok ? Le(e) : {
    success: !1,
    message: r.message || s.message || "SolidWorks 桥不可用"
  };
});
function Zs(t) {
  if (typeof t != "string" || !t.trim()) return !0;
  const e = t.toLowerCase();
  return e.includes("econnrefused") || e.includes("fetch failed") || e.includes("network") || e.includes("connect") || e.includes("socket") || e.includes("桥接超时");
}
