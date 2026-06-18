import {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  screen,
  shell,
  Tray,
  Menu,
  nativeImage,
} from "electron";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import initSqlJs from "sql.js";
import ExcelJS from "exceljs";
import { ROOT_TAB_LABELS, isRootTab } from "../src/rootTabs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

process.env.APP_ROOT = path.join(__dirname, "..");

const PART_DRAWING_DIMENSION_DEFAULT_DB = "E:\\my_data\\part_drawing_dimensions.db";
const ASSEMBLY_REFRESH_RECORD_DEFAULT_DB = "E:\\my_data\\assembly_refresh_records.db";

let sqlJsInitPromise: ReturnType<typeof initSqlJs> | null = null;

async function loadSqlJs() {
  if (!sqlJsInitPromise) {
    const root = process.env.APP_ROOT ?? path.join(__dirname, "..");
    const wasmPath = path.join(root, "node_modules", "sql.js", "dist", "sql-wasm.wasm");
    sqlJsInitPromise = initSqlJs({ locateFile: () => wasmPath });
  }
  return sqlJsInitPromise;
}

type SqlJsModule = Awaited<ReturnType<typeof loadSqlJs>>;
type SqlJsDatabase = InstanceType<SqlJsModule["Database"]>;

function partDrawingDbColumnExists(db: SqlJsDatabase, columnName: string): boolean {
  const safeName = columnName.replace(/'/g, "''");
  const result = db.exec(
    `SELECT COUNT(*) FROM pragma_table_info('part_drawing_dimensions') WHERE name='${safeName}'`,
  );
  const count = result[0]?.values[0]?.[0];
  return Number(count) > 0;
}

function ensurePartDrawingDimensionSchema(db: SqlJsDatabase): boolean {
  let modified = false;
  if (!partDrawingDbColumnExists(db, "assembly_path")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN assembly_path TEXT");
    modified = true;
  }
  return modified;
}

async function openPartDrawingDimensionDb(dbPath: string): Promise<SqlJsDatabase> {
  const SQL = await loadSqlJs();
  const buffer = await fs.readFile(dbPath);
  const db = new SQL.Database(buffer);
  if (ensurePartDrawingDimensionSchema(db)) {
    await fs.writeFile(dbPath, Buffer.from(db.export()));
  }
  return db;
}

function buildPartDrawingRecentSelectCols(hasAssemblyPath: boolean): string {
  const cols = [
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
    "quantity",
  ];
  if (hasAssemblyPath) {
    cols.push("assembly_path");
  }
  return cols.join(", ");
}

function buildPartDrawingRecentSearchWhere(hasAssemblyPath: boolean, pat: string): string {
  const clauses = [
    `part_name LIKE '${pat}' COLLATE NOCASE`,
    `file_path LIKE '${pat}' COLLATE NOCASE`,
    `category LIKE '${pat}' COLLATE NOCASE`,
    `spec_dimension LIKE '${pat}' COLLATE NOCASE`,
    `unfolded_dimension LIKE '${pat}' COLLATE NOCASE`,
    `source LIKE '${pat}' COLLATE NOCASE`,
  ];
  if (hasAssemblyPath) {
    clauses.push(`assembly_path LIKE '${pat}' COLLATE NOCASE`);
  }
  return `WHERE ${clauses.join(" OR ")}`;
}

const RENDERER_DIST = path.join(process.env.APP_ROOT, "dist");
const VITE_DEV_SERVER_URL = process.env["VITE_DEV_SERVER_URL"];

/** 未找到 favicon 时的托盘占位图（Electron 会缩放） */
const TRAY_FALLBACK_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;

function resolveTrayIcon(): Electron.NativeImage {
  const root = process.env.APP_ROOT ?? path.join(__dirname, "..");
  /** 与窗口图标一致；此前漏掉 public/*.ico，开发态无 dist 时会误用 SVG → Win 上常为空白 */
  const icoCandidates = [
    path.join(root, "public", "favicon.ico"),
    path.join(root, "dist", "favicon.ico"),
  ];
  /** Windows 托盘：nativeImage 对 SVG 往往无效，勿作为回退 */
  const svgCandidates =
    process.platform === "win32"
      ? []
      : [
          path.join(root, "public", "favicon.svg"),
          path.join(root, "dist", "favicon.svg"),
        ];

  for (const p of [...icoCandidates, ...svgCandidates]) {
    if (!existsSync(p)) {
      continue;
    }
    try {
      let img = nativeImage.createFromPath(p);
      if (img.isEmpty()) {
        continue;
      }
      if (process.platform === "win32") {
        const { width, height } = img.getSize();
        if (width > 32 || height > 32) {
          img = img.resize({ width: 16, height: 16 });
        }
      }
      return img;
    } catch {
      // try next
    }
  }
  return nativeImage.createFromBuffer(Buffer.from(TRAY_FALLBACK_PNG_BASE64, "base64"));
}

/** 窗口/任务栏图标（file:// 加载时页面内 favicon 依赖相对路径；此处保证壳程序图标可见） */
function resolveWindowIconPath(): string | undefined {
  const root = process.env.APP_ROOT ?? path.join(__dirname, "..");
  const candidates = [
    path.join(root, "public", "favicon.ico"),
    path.join(root, "dist", "favicon.ico"),
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      return p;
    }
  }
  return undefined;
}

function showMainWindow(): void {
  const win = mainWindow;
  if (!win || win.isDestroyed()) {
    return;
  }
  win.show();
  win.setSkipTaskbar(false);
  if (win.isMinimized()) {
    win.restore();
  }
  win.focus();
}

function hideToTray(): void {
  const win = mainWindow;
  if (!win || win.isDestroyed()) {
    return;
  }
  win.hide();
  win.setSkipTaskbar(true);
}

function setupTray(): void {
  if (tray) {
    return;
  }
  const icon = resolveTrayIcon();
  tray = new Tray(icon);
  tray.setToolTip(app.name || "应用");
  tray.on("click", () => {
    showMainWindow();
  });
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "显示主窗口", click: () => showMainWindow() },
      { type: "separator" },
      {
        label: "退出",
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
}

function destroyTray(): void {
  if (tray) {
    tray.destroy();
    tray = null;
  }
}

function resolveSafePath(requested: string): string {
  const resolved = path.resolve(requested);
  return resolved;
}

async function ensureParentDir(filePath: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
}

const APP_CACHE_SUBDIR = "app-cache";

function appCacheFilePath(key: string): string {
  const safe = key.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180) || "key";
  return path.join(app.getPath("userData"), APP_CACHE_SUBDIR, `${safe}.json`);
}

function attachWindowToTray(win: BrowserWindow): void {
  win.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      hideToTray();
    }
  });

  /** Windows / Linux：点击最小化时隐藏到托盘（不在任务栏占位） */
  if (process.platform !== "darwin") {
    win.on("minimize", () => {
      hideToTray();
    });
  }
}

function loadRendererInto(
  win: BrowserWindow,
  query: Record<string, string>,
): void {
  if (VITE_DEV_SERVER_URL) {
    const u = new URL(VITE_DEV_SERVER_URL);
    for (const [k, v] of Object.entries(query)) {
      u.searchParams.set(k, v);
    }
    void win.loadURL(u.toString());
  } else {
    /**
     * Windows 上 `loadFile(..., { query })` 曾有加载失败 / URL 异常报告；
     * 用 file URL + loadURL 显式拼 search，保证附属窗口能拿到 initialTab / detached。
     */
    const indexPath = path.join(RENDERER_DIST, "index.html");
    const fileHref = pathToFileURL(indexPath).href;
    const u = new URL(fileHref);
    for (const [k, v] of Object.entries(query)) {
      u.searchParams.set(k, String(v));
    }
    void win.loadURL(u.toString());
  }
}

function createWindow(): BrowserWindow {
  const iconPath = resolveWindowIconPath();
  const win = new BrowserWindow({
    ...(iconPath ? { icon: iconPath } : {}),
    width: 580,
    height: 800,
    /** 主窗口始终在其他窗口之上（便于与 SolidWorks 等并排对照） */
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow = win;
  setupTray();
  attachWindowToTray(win);

  loadRendererInto(win, {});

  return win;
}

/** 附属窗口：不挂托盘、关闭即销毁（任意主导航页） */
function openDetachedWindow(initialTab: string): void {
  if (!isRootTab(initialTab)) {
    return;
  }
  const iconPath = resolveWindowIconPath();
  const win = new BrowserWindow({
    ...(iconPath ? { icon: iconPath } : {}),
    width: 640,
    height: 820,
    alwaysOnTop: true,
    title: `${ROOT_TAB_LABELS[initialTab]} · 工作项目助手`,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  loadRendererInto(win, { initialTab, detached: "1" });
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    } else {
      showMainWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  isQuitting = true;
});

app.on("will-quit", () => {
  destroyTray();
});

ipcMain.handle("fs:readText", async (_e, filePath: string) => {
  const p = resolveSafePath(String(filePath));
  return await fs.readFile(p, "utf8");
});

ipcMain.handle("fs:writeText", async (_e, filePath: string, content: string) => {
  const p = resolveSafePath(String(filePath));
  await ensureParentDir(p);
  await fs.writeFile(p, String(content), "utf8");
});

ipcMain.handle("fs:writeBinary", async (_e, filePath: string, base64: string) => {
  const p = resolveSafePath(String(filePath));
  await ensureParentDir(p);
  await fs.writeFile(p, Buffer.from(String(base64), "base64"));
});

const INVALID_WIN_DIR_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;

function sanitizeFsDirBaseMain(raw: string): string {
  let s = String(raw ?? "")
    .replace(INVALID_WIN_DIR_CHARS, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  if (!s) s = "未命名";
  if (s.length > 180) s = s.slice(0, 180).trim() || "未命名";
  return s;
}

async function pathEntryKind(fullPath: string): Promise<"missing" | "dir" | "file"> {
  try {
    const st = await fs.stat(fullPath);
    return st.isDirectory() ? "dir" : "file";
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw e;
  }
}

function normPathKey(p: string): string {
  return path.normalize(String(p)).replace(/\\/g, "/").toLowerCase();
}

ipcMain.handle(
  "fs:mkdirUniqueChild",
  async (_e, parentDir: unknown, baseName: unknown) => {
    const parent = resolveSafePath(String(parentDir ?? ""));
    const safe = sanitizeFsDirBaseMain(String(baseName ?? ""));
    try {
      await fs.mkdir(parent, { recursive: true });
    } catch (e) {
      return {
        ok: false as const,
        error: `无法创建或访问父目录：${e instanceof Error ? e.message : String(e)}`,
      };
    }
    for (let counter = 0; counter < 500; counter++) {
      const label = counter === 0 ? safe : `${safe} (${counter + 1})`;
      const candidate = path.join(parent, label);
      const kind = await pathEntryKind(candidate);
      if (kind === "missing") {
        try {
          await fs.mkdir(candidate, { recursive: true });
          return { ok: true as const, path: candidate };
        } catch (e) {
          return {
            ok: false as const,
            error: `创建文件夹失败：${e instanceof Error ? e.message : String(e)}`,
          };
        }
      }
      if (kind === "file") {
        continue;
      }
    }
    return { ok: false as const, error: "无法生成唯一文件夹名（重试次数过多）" };
  },
);

ipcMain.handle("path:join", (_e, segments: unknown) => {
  const arr = Array.isArray(segments) ? segments : [];
  if (!arr.length) return "";
  return path.join(...arr.map((x) => String(x ?? "")));
});

ipcMain.handle(
  "fs:renameOrderDirectory",
  async (_e, oldPathRaw: unknown, newOrderNameRaw: unknown) => {
    const oldPath = resolveSafePath(String(oldPathRaw ?? ""));
    const safeBase = sanitizeFsDirBaseMain(String(newOrderNameRaw ?? ""));
    let st;
    try {
      st = await fs.stat(oldPath);
    } catch {
      return { ok: false as const, error: "原订单文件夹不存在或无法访问" };
    }
    if (!st.isDirectory()) {
      return { ok: false as const, error: "原路径不是文件夹" };
    }
    const parent = path.dirname(oldPath);
    const normalizedOldKey = normPathKey(oldPath);

    for (let counter = 0; counter < 500; counter++) {
      const label = counter === 0 ? safeBase : `${safeBase} (${counter + 1})`;
      const candidate = path.join(parent, label);
      if (normPathKey(candidate) === normalizedOldKey) {
        return { ok: true as const, path: oldPath };
      }
      const kind = await pathEntryKind(candidate);
      if (kind === "missing") {
        try {
          await fs.rename(oldPath, candidate);
          return { ok: true as const, path: candidate };
        } catch (e) {
          return {
            ok: false as const,
            error: `重命名失败：${e instanceof Error ? e.message : String(e)}`,
          };
        }
      }
      if (kind === "file") {
        continue;
      }
    }
    return { ok: false as const, error: "目标文件夹名均被占用，无法重命名" };
  },
);

ipcMain.handle("dialog:openFile", async (_e, options: object) => {
  const res = await dialog.showOpenDialog({
    properties: ["openFile"],
    ...(options as Electron.OpenDialogOptions),
  });
  if (res.canceled || !res.filePaths[0]) return null;
  return res.filePaths[0];
});

ipcMain.handle("dialog:openFiles", async (_e, options: object) => {
  const res = await dialog.showOpenDialog({
    properties: ["openFile", "multiSelections"],
    ...(options as Electron.OpenDialogOptions),
  });
  if (res.canceled) return [];
  return res.filePaths;
});

ipcMain.handle("dialog:openDirectory", async (_e, options: object) => {
  const res = await dialog.showOpenDialog({
    properties: ["openDirectory"],
    ...(options as Electron.OpenDialogOptions),
  });
  if (res.canceled || !res.filePaths[0]) return null;
  return res.filePaths[0];
});

ipcMain.handle("dialog:saveFile", async (_e, options: object) => {
  const res = await dialog.showSaveDialog(
    options as Electron.SaveDialogOptions,
  );
  if (res.canceled || !res.filePath) return null;
  return res.filePath;
});

ipcMain.handle("app:getPath", (_e, name: Parameters<typeof app.getPath>[0]) => {
  return app.getPath(name);
});

ipcMain.handle("shell:openPath", async (_e, targetPath: string) => {
  const err = await shell.openPath(resolveSafePath(String(targetPath)));
  return err || null;
});

ipcMain.handle("shell:showItemInFolder", (_e, fullPath: string) => {
  shell.showItemInFolder(resolveSafePath(String(fullPath)));
});

ipcMain.handle("app-cache:read", async (_e, key: string) => {
  const filePath = appCacheFilePath(String(key));
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw e;
  }
});

ipcMain.handle("app-cache:write", async (_e, key: string, content: string) => {
  const filePath = appCacheFilePath(String(key));
  await ensureParentDir(filePath);
  await fs.writeFile(filePath, String(content), "utf8");
});

ipcMain.handle("app-cache:remove", async (_e, key: string) => {
  const filePath = appCacheFilePath(String(key));
  try {
    await fs.unlink(filePath);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      throw e;
    }
  }
});

type PartDrawingDimensionQueryPayload = {
  dbPath?: string;
  search?: string;
  limit?: number;
};

ipcMain.handle(
  "part-drawing-dimensions:query",
  async (_e, payload: PartDrawingDimensionQueryPayload) => {
    const dbPath = resolveSafePath(String(payload?.dbPath ?? PART_DRAWING_DIMENSION_DEFAULT_DB));
    const search = String(payload?.search ?? "").trim();
    const limit = Math.min(Math.max(Number(payload?.limit ?? 500) || 500, 1), 5000);

    if (!existsSync(dbPath)) {
      return {
        success: true,
        message: "数据库文件尚不存在（请先生成工程图）",
        dbPath,
        rows: [] as unknown[],
      };
    }

    try {
      const db = await openPartDrawingDimensionDb(dbPath);
      try {
        const hasAssemblyPath = partDrawingDbColumnExists(db, "assembly_path");
        const selectCols = buildPartDrawingRecentSelectCols(hasAssemblyPath);

        const mapRow = (values: unknown[]) => {
          const byName: Record<string, unknown> = {};
          const names = selectCols.split(",").map((s) => s.trim());
          names.forEach((name, idx) => {
            byName[name] = values[idx];
          });
          return {
            id: Number(byName.id),
            partName: String(byName.part_name ?? ""),
            filePath: String(byName.file_path ?? ""),
            drwPath: byName.drw_path == null ? "" : String(byName.drw_path),
            category: String(byName.category ?? ""),
            specDimension: String(byName.spec_dimension ?? ""),
            unfoldedDimension: String(byName.unfolded_dimension ?? ""),
            surfaceArea:
              byName.surface_area == null || byName.surface_area === ""
                ? null
                : Number(byName.surface_area),
            source: String(byName.source ?? ""),
            createdAt: String(byName.created_at ?? ""),
            quantity:
              byName.quantity == null || byName.quantity === ""
                ? 1
                : Math.max(1, Math.floor(Number(byName.quantity) || 1)),
            assemblyPath:
              byName.assembly_path == null ? "" : String(byName.assembly_path),
          };
        };

        let rows: Array<Record<string, unknown>> = [];
        if (!search) {
          const sql = `SELECT ${selectCols}
            FROM part_drawing_dimensions
            ORDER BY created_at DESC, id DESC
            LIMIT ${limit}`;
          const result = db.exec(sql);
          if (result.length > 0 && result[0].values.length > 0) {
            rows = result[0].values.map((v) => mapRow(v as unknown[]));
          }
        } else {
          const pat = `%${search.replace(/'/g, "''")}%`;
          const sql = `SELECT ${selectCols}
            FROM part_drawing_dimensions
            ${buildPartDrawingRecentSearchWhere(hasAssemblyPath, pat)}
            ORDER BY created_at DESC, id DESC
            LIMIT ${limit}`;
          const result = db.exec(sql);
          if (result.length > 0 && result[0].values.length > 0) {
            rows = result[0].values.map((v) => mapRow(v as unknown[]));
          }
        }

        return {
          success: true,
          message: rows.length > 0 ? `共 ${rows.length} 条` : "尚无出图尺寸记录",
          dbPath,
          rows,
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
        rows: [] as unknown[],
      };
    }
  },
);

type PartDrawingDimensionExportPayload = {
  excelPath?: string;
  dbPath?: string;
  search?: string;
  limit?: number;
};

type PartDrawingDimensionDbRowForExport = {
  partName: string;
  quantity: number;
  specDimension: string;
  unfoldedDimension: string;
  surfaceArea: string;
  category: string;
  createdAt: string;
  source: string;
  assemblyPath: string;
  thumbnail: Buffer | null;
};

async function loadPartDrawingDimensionExportRows(
  dbPath: string,
  search: string,
  limit: number,
): Promise<PartDrawingDimensionDbRowForExport[]> {
  const db = await openPartDrawingDimensionDb(dbPath);
  try {
    const hasAssemblyPath = partDrawingDbColumnExists(db, "assembly_path");
    const selectCols = [
      "part_name",
      "quantity",
      "spec_dimension",
      "unfolded_dimension",
      "surface_area",
      "category",
      "created_at",
      "source",
      ...(hasAssemblyPath ? ["assembly_path"] : []),
      "thumbnail_png",
    ].join(", ");
    let sql: string;
    if (!search) {
      sql = `SELECT ${selectCols}
        FROM part_drawing_dimensions
        ORDER BY created_at DESC, id DESC
        LIMIT ${limit}`;
    } else {
      const pat = `%${search.replace(/'/g, "''")}%`;
      sql = `SELECT ${selectCols}
        FROM part_drawing_dimensions
        ${buildPartDrawingRecentSearchWhere(hasAssemblyPath, pat)}
        ORDER BY created_at DESC, id DESC
        LIMIT ${limit}`;
    }
    const result = db.exec(sql);
    if (!result.length || !result[0].values.length) {
      return [];
    }
    const colNames = selectCols.split(",").map((s) => s.trim());
    return result[0].values.map((values) => {
      const byName: Record<string, unknown> = {};
      colNames.forEach((name, idx) => {
        byName[name] = values[idx];
      });
      const thumbRaw = byName.thumbnail_png;
      let thumbnail: Buffer | null = null;
      if (thumbRaw instanceof Uint8Array && thumbRaw.length > 0) {
        thumbnail = Buffer.from(thumbRaw);
      } else if (Buffer.isBuffer(thumbRaw) && thumbRaw.length > 0) {
        thumbnail = thumbRaw;
      }
      return {
        partName: String(byName.part_name ?? ""),
        quantity: Math.max(1, Math.floor(Number(byName.quantity) || 1)),
        specDimension: String(byName.spec_dimension ?? ""),
        unfoldedDimension: String(byName.unfolded_dimension ?? ""),
        surfaceArea:
          byName.surface_area == null || byName.surface_area === ""
            ? ""
            : String(byName.surface_area),
        category: String(byName.category ?? ""),
        createdAt: String(byName.created_at ?? ""),
        source: String(byName.source ?? ""),
        assemblyPath: String(byName.assembly_path ?? ""),
        thumbnail,
      };
    });
  } finally {
    db.close();
  }
}

ipcMain.handle(
  "part-drawing-dimensions:export-excel",
  async (_e, payload: PartDrawingDimensionExportPayload) => {
    let excelPath = resolveSafePath(String(payload?.excelPath ?? "").trim());
    if (!excelPath) {
      return { success: false, message: "excelPath 不能为空" };
    }
    if (!excelPath.toLowerCase().endsWith(".xlsx")) {
      excelPath = `${excelPath}.xlsx`;
    }

    const dbPath = resolveSafePath(String(payload?.dbPath ?? PART_DRAWING_DIMENSION_DEFAULT_DB));
    const search = String(payload?.search ?? "").trim();
    const limit = Math.min(Math.max(Number(payload?.limit ?? 5000) || 5000, 1), 5000);

    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在（请先生成工程图）" };
    }

    try {
      const rows = await loadPartDrawingDimensionExportRows(dbPath, search, limit);
      if (rows.length === 0) {
        return { success: false, message: "没有可导出的出图尺寸记录" };
      }

      await ensureParentDir(excelPath);
      const wb = new ExcelJS();
      const ws = wb.addWorksheet("出图尺寸BOM");
      ws.columns = [
        { header: "缩略图", key: "thumb", width: 14 },
        { header: "零件号", key: "partName", width: 36 },
        { header: "数量", key: "quantity", width: 8 },
        { header: "规格尺寸", key: "specDimension", width: 16 },
        { header: "展开尺寸", key: "unfoldedDimension", width: 16 },
        { header: "表面积", key: "surfaceArea", width: 10 },
        { header: "类别", key: "category", width: 12 },
        { header: "出图时间", key: "createdAt", width: 20 },
        { header: "来源", key: "source", width: 12 },
        { header: "装配体", key: "assemblyPath", width: 48 },
      ];
      const headerRow = ws.getRow(1);
      headerRow.alignment = { vertical: "middle", horizontal: "center" };
      headerRow.font = { bold: true };

      let embedded = 0;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const excelRowNumber = i + 2;
        ws.addRow({
          thumb: "",
          partName: row.partName,
          quantity: row.quantity,
          specDimension: row.specDimension,
          unfoldedDimension: row.unfoldedDimension,
          surfaceArea: row.surfaceArea,
          category: row.category,
          createdAt: row.createdAt,
          source: row.source,
          assemblyPath: row.assemblyPath,
        });
        const dataRow = ws.getRow(excelRowNumber);
        dataRow.height = 56;
        dataRow.alignment = { vertical: "middle", horizontal: "center" };

        if (row.thumbnail && row.thumbnail.length > 0) {
          try {
            const imageId = wb.addImage({
              buffer: row.thumbnail,
              extension: "png",
            });
            ws.addImage(imageId, {
              tl: { col: 0, row: excelRowNumber - 1 },
              ext: { width: 88, height: 66 },
            });
            embedded++;
          } catch {
            // 单行缩略图失败不影响整表
          }
        }
      }

      await wb.xlsx.writeFile(excelPath);
      return {
        success: true,
        message: `已导出 BOM Excel（${rows.length} 行，${embedded} 张缩略图）`,
        excelPath,
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
      };
    }
  },
);

type AssemblyRefreshRecordDbRowForExport = {
  assemblyName: string;
  assemblyPath: string;
  firstRefreshedAt: string;
  thumbnail: Buffer | null;
};

async function loadAssemblyRefreshRecordExportRows(
  dbPath: string,
  search: string,
  limit: number,
): Promise<AssemblyRefreshRecordDbRowForExport[]> {
  const SQL = await loadSqlJs();
  const buffer = await fs.readFile(dbPath);
  const db = new SQL.Database(buffer);
  try {
    const selectCols = "assembly_name, assembly_path, first_refreshed_at, thumbnail_png";
    let sql: string;
    if (!search) {
      sql = `SELECT ${selectCols}
        FROM assembly_refresh_records
        ORDER BY first_refreshed_at DESC, id DESC
        LIMIT ${limit}`;
    } else {
      const pat = `%${search.replace(/'/g, "''")}%`;
      sql = `SELECT ${selectCols}
        FROM assembly_refresh_records
        WHERE assembly_name LIKE '${pat}' COLLATE NOCASE
           OR assembly_path LIKE '${pat}' COLLATE NOCASE
        ORDER BY first_refreshed_at DESC, id DESC
        LIMIT ${limit}`;
    }
    const result = db.exec(sql);
    if (!result.length || !result[0]?.values?.length) {
      return [];
    }
    const { columns, values } = result[0];
    const idx = (name: string): number => columns.indexOf(name);
    return values.map((row) => {
      const thumbVal = row[idx("thumbnail_png")];
      let thumbnail: Buffer | null = null;
      if (thumbVal instanceof Uint8Array) {
        thumbnail = Buffer.from(thumbVal);
      } else if (Array.isArray(thumbVal)) {
        thumbnail = Buffer.from(thumbVal as number[]);
      }
      return {
        assemblyName: String(row[idx("assembly_name")] ?? ""),
        assemblyPath: String(row[idx("assembly_path")] ?? ""),
        firstRefreshedAt: String(row[idx("first_refreshed_at")] ?? ""),
        thumbnail,
      };
    });
  } finally {
    db.close();
  }
}

ipcMain.handle(
  "assembly-refresh-records:export-excel",
  async (
    _e,
    payload: {
      excelPath?: string;
      dbPath?: string;
      search?: string;
      limit?: number;
    },
  ) => {
    let excelPath = resolveSafePath(String(payload?.excelPath ?? "").trim());
    if (!excelPath) {
      return { success: false, message: "excelPath 不能为空" };
    }
    if (!excelPath.toLowerCase().endsWith(".xlsx")) {
      excelPath = `${excelPath}.xlsx`;
    }

    const dbPath = resolveSafePath(
      String(payload?.dbPath ?? ASSEMBLY_REFRESH_RECORD_DEFAULT_DB),
    );
    const search = String(payload?.search ?? "").trim();
    const limit = Math.min(Math.max(Number(payload?.limit ?? 5000) || 5000, 1), 5000);

    if (!existsSync(dbPath)) {
      return { success: false, message: "尚无装配体刷新记录（请先对装配体执行「刷新模型」）" };
    }

    try {
      const rows = await loadAssemblyRefreshRecordExportRows(dbPath, search, limit);
      if (rows.length === 0) {
        return { success: false, message: "没有可导出的装配体刷新记录" };
      }

      await ensureParentDir(excelPath);
      const wb = new ExcelJS();
      const ws = wb.addWorksheet("装配体刷新记录");
      ws.columns = [
        { header: "缩略图", key: "thumb", width: 14 },
        { header: "装配体名称", key: "assemblyName", width: 28 },
        { header: "装配体路径", key: "assemblyPath", width: 56 },
        { header: "首次刷新时间", key: "firstRefreshedAt", width: 20 },
      ];
      const headerRow = ws.getRow(1);
      headerRow.alignment = { vertical: "middle", horizontal: "center" };
      headerRow.font = { bold: true };

      let embedded = 0;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]!;
        const excelRowNumber = i + 2;
        ws.addRow({
          thumb: "",
          assemblyName: row.assemblyName,
          assemblyPath: row.assemblyPath,
          firstRefreshedAt: row.firstRefreshedAt,
        });
        const dataRow = ws.getRow(excelRowNumber);
        dataRow.height = 56;
        dataRow.alignment = { vertical: "middle", horizontal: "center" };

        if (row.thumbnail && row.thumbnail.length > 0) {
          try {
            const imageId = wb.addImage({
              buffer: row.thumbnail,
              extension: "png",
            });
            ws.addImage(imageId, {
              tl: { col: 0, row: excelRowNumber - 1 },
              ext: { width: 88, height: 66 },
            });
            embedded++;
          } catch {
            // 单行缩略图失败不影响整表
          }
        }
      }

      await wb.xlsx.writeFile(excelPath);
      return {
        success: true,
        message: `已导出装配体刷新记录 Excel（${rows.length} 行，${embedded} 张缩略图）`,
        excelPath,
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
      };
    }
  },
);

type PartDrawingDimensionUpdateQuantityPayload = {
  id?: number;
  quantity?: number;
  dbPath?: string;
};

type SqlJsDatabase = {
  run: (sql: string, params?: unknown[]) => void;
  export: () => Uint8Array;
  getRowsModified: () => number;
  close: () => void;
};

async function persistSqliteDatabase(db: SqlJsDatabase, dbPath: string) {
  const data = db.export();
  await fs.writeFile(dbPath, Buffer.from(data));
}

ipcMain.handle(
  "part-drawing-dimensions:update-quantity",
  async (_e, payload: PartDrawingDimensionUpdateQuantityPayload) => {
    const dbPath = resolveSafePath(String(payload?.dbPath ?? PART_DRAWING_DIMENSION_DEFAULT_DB));
    const id = Math.floor(Number(payload?.id) || 0);
    const quantity = Math.max(1, Math.floor(Number(payload?.quantity) || 1));

    if (id <= 0) {
      return { success: false, message: "记录 id 无效" };
    }
    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在" };
    }

    try {
      const SQL = await loadSqlJs();
      const buffer = await fs.readFile(dbPath);
      const db = new SQL.Database(buffer) as unknown as SqlJsDatabase;
      try {
        db.run(
          "UPDATE part_drawing_dimensions SET quantity = ? WHERE id = ?",
          [quantity, id],
        );
        const changed = db.getRowsModified();
        if (changed <= 0) {
          return { success: false, message: `未找到 id=${id} 的出图尺寸记录` };
        }
        await persistSqliteDatabase(db, dbPath);
        return { success: true, message: `已更新 #${id} 数量为 ${quantity}` };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
      };
    }
  },
);

const WORKFLOW_ORDER_IMAGES_SUBDIR = path.join(
  APP_CACHE_SUBDIR,
  "workflow-order-images",
);

function workflowOrderImagesDir(): string {
  return path.join(app.getPath("userData"), WORKFLOW_ORDER_IMAGES_SUBDIR);
}

function workflowMimeToExt(mime: string): string {
  const m = String(mime).toLowerCase();
  if (m === "image/jpeg" || m === "image/jpg") return "jpg";
  if (m === "image/png") return "png";
  if (m === "image/gif") return "gif";
  if (m === "image/webp") return "webp";
  if (m === "image/bmp") return "bmp";
  return "img";
}

function workflowExtToMime(ext: string): string {
  const e = ext.toLowerCase();
  if (e === "jpg" || e === "jpeg") return "image/jpeg";
  if (e === "png") return "image/png";
  if (e === "gif") return "image/gif";
  if (e === "webp") return "image/webp";
  if (e === "bmp") return "image/bmp";
  return "application/octet-stream";
}

async function resolveWorkflowImagePath(idRaw: string): Promise<string | null> {
  const id = String(idRaw)
    .replace(/^disk:/, "")
    .trim();
  if (!/^woi_[a-f0-9-]+$/i.test(id)) {
    return null;
  }
  const dir = workflowOrderImagesDir();
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return null;
  }
  const hit = entries.find((f) => f === id || f.startsWith(`${id}.`));
  return hit ? path.join(dir, hit) : null;
}

ipcMain.handle(
  "workflow-order-image:write",
  async (_e, base64: unknown, mimeType: unknown) => {
    const id = `woi_${randomUUID()}`;
    const ext = workflowMimeToExt(String(mimeType ?? "image/png"));
    const dir = workflowOrderImagesDir();
    await fs.mkdir(dir, { recursive: true });
    const filePath = path.join(dir, `${id}.${ext}`);
    await fs.writeFile(filePath, Buffer.from(String(base64 ?? ""), "base64"));
    return id;
  },
);

ipcMain.handle("workflow-order-image:delete", async (_e, idRaw: unknown) => {
  const p = await resolveWorkflowImagePath(String(idRaw ?? ""));
  if (!p) return;
  try {
    await fs.unlink(p);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      throw e;
    }
  }
});

ipcMain.handle("workflow-order-image:read", async (_e, idRaw: unknown) => {
  const p = await resolveWorkflowImagePath(String(idRaw ?? ""));
  if (!p) return null;
  const buf = await fs.readFile(p);
  const ext = path.extname(p).replace(/^\./, "");
  return {
    mime: workflowExtToMime(ext),
    base64: buf.toString("base64"),
  };
});

ipcMain.handle("workflow-order-image:openFullscreen", async (_e, idRaw: unknown) => {
  const absPath = await resolveWorkflowImagePath(String(idRaw ?? ""));
  if (!absPath) return;
  const fileUrl = pathToFileURL(absPath).href;
  const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>图片预览</title><style>html,body{margin:0;width:100%;height:100%;overflow:auto;background:#0a0a0a;display:flex;align-items:center;justify-content:center;box-sizing:border-box;}img{max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain;}</style></head><body><img src="${fileUrl.replace(/"/g, "&quot;")}" alt=""/></body></html>`;
  const tmpHtml = path.join(
    app.getPath("temp"),
    `wf-img-view-${Date.now()}.html`,
  );
  await fs.writeFile(tmpHtml, html, "utf8");
  const iconPath = resolveWindowIconPath();
  const { width: sw, height: sh } = screen.getPrimaryDisplay().workAreaSize;
  const bw = Math.min(Math.floor(sw * 0.92), 1680);
  const bh = Math.min(Math.floor(sh * 0.88), 1240);
  const win = new BrowserWindow({
    ...(iconPath ? { icon: iconPath } : {}),
    width: bw,
    height: bh,
    center: true,
    backgroundColor: "#0a0a0a",
    autoHideMenuBar: true,
    show: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(tmpHtml);
  win.on("closed", () => {
    void fs.unlink(tmpHtml).catch(() => {});
  });
});

/** 与插件 CommandBridgeHttpServer、chat-proxy 转发一致（环境变量 SW_PLUGIN_BRIDGE_URL） */
function swPluginBridgePostUrl(): string {
  const raw = String(process.env.SW_PLUGIN_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8789").replace(/\/$/, "");
  return `${base}/`;
}

function swPluginHttpBase(): string {
  return swPluginBridgePostUrl().replace(/\/$/, "");
}

ipcMain.handle("window:openDetached", (_e, tab: unknown) => {
  openDetachedWindow(String(tab ?? ""));
});

ipcMain.handle("sw-toolbar:drain", async () => {
  if (process.platform !== "win32") {
    return [];
  }
  const url = `${swPluginHttpBase()}/api/sw-command-drain`;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 15_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: ac.signal,
    });
    if (!res.ok) {
      return [];
    }
    const data = (await res.json()) as { names?: unknown };
    return Array.isArray(data.names) ? data.names.map((x) => String(x)) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(t);
  }
});

function ptoolsBridgePostUrl(): string {
  const raw = String(process.env.PTOOLS_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8790").replace(/\/$/, "");
  return `${base}/`;
}

function caxaPluginBridgePostUrl(): string {
  const raw = String(process.env.CAXA_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8791").replace(/\/$/, "");
  return `${base}/`;
}

ipcMain.handle("caxa-bridge:request", async (_e, body: unknown) => {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "CAXA 命令桥接仅在 Windows 上可用。",
    };
  }
  const url = caxaPluginBridgePostUrl();
  const payload = JSON.stringify(body ?? {});
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 120_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(payload, "utf8")),
      },
      body: payload,
      signal: ac.signal,
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      const msg =
        typeof data.message === "string" && data.message
          ? data.message
          : `HTTP ${res.status}`;
      return { success: false, message: msg };
    }
    return data;
  } catch (e) {
    const target = caxaPluginBridgePostUrl();
    const msg =
      e instanceof Error
        ? e.name === "AbortError"
          ? `CAXA 命令桥接超时（${target}）：请确认 CAXA 已启动且已 CRXLOAD mycaxa.crx，并在 CAXA 命令行执行 BridgeStatus。`
          : `无法连接 ${target}：${e.message}。请 CRXLOAD 最新 mycaxa.crx；若改端口请设 CAXA_BRIDGE_URL。`
        : String(e);
    return { success: false, message: msg };
  } finally {
    clearTimeout(t);
  }
});

ipcMain.handle("ptools-bridge:request", async (_e, body: unknown) => {
  const url = ptoolsBridgePostUrl();
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 600_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: ac.signal,
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      const msg =
        typeof data.message === "string" && data.message
          ? data.message
          : `HTTP ${res.status}`;
      return { success: false, message: msg };
    }
    return data;
  } catch (e) {
    const msg =
      e instanceof Error
        ? e.name === "AbortError"
          ? "ptools 命令桥接超时：请确认已运行 python -m ptools.command_bridge_server。"
          : e.message
        : String(e);
    return { success: false, message: msg };
  } finally {
    clearTimeout(t);
  }
});

ipcMain.handle("sw-bridge:request", async (_e, body: unknown) => {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "SolidWorks 命令桥接仅在 Windows 上可用。",
    };
  }
  const url = swPluginBridgePostUrl();
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 120_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: ac.signal,
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      const msg =
        typeof data.message === "string" && data.message
          ? data.message
          : `HTTP ${res.status}`;
      return { success: false, message: msg };
    }
    return data;
  } catch (e) {
    const msg =
      e instanceof Error
        ? e.name === "AbortError"
          ? "SolidWorks 命令桥接超时：请确认 SolidWorks 已启动且本仓库插件已加载。"
          : e.message
        : String(e);
    return { success: false, message: msg };
  } finally {
    clearTimeout(t);
  }
});
