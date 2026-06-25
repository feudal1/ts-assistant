import {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  Tray,
  Menu,
  nativeImage,
} from "electron";
import { existsSync } from "node:fs";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import ExcelJS from "exceljs";
import { ROOT_TAB_LABELS, isRootTab, type RootTab } from "../src/rootTabs";
import { SHELL_COMMAND_ROWS } from "../src/shellCommandRegistry";
import type { ShellRunResult } from "../src/electronApiTypes";
import { parseBomExcelMatrix, parsedRowsToWorkflowItems } from "../src/bomExcelImport";
import {
  BOM_WORKFLOW_DEFAULT_DB,
  coerceProductionStatus,
  defaultProductionStatus,
  finalProductionStatus,
  migrateLegacyIsProduced,
  sortBomWorkflowItems,
  shouldAppendProductionStatusLog,
  type BomWorkflowExport,
  type BomWorkflowItem,
  type BomWorkflowStatusLogEntry,
} from "../src/bomWorkflowTypes";
import {
  isOrderScopedAbsolutePath,
  isOrderScopedPartPaths,
  resolveOrderFolderForPartPaths,
  resolveOrderFolderFromAbsolutePath,
} from "../src/orderFolderUtils";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const execFileAsync = promisify(execFile);

process.env.APP_ROOT = path.join(__dirname, "..");

const PART_DRAWING_DIMENSION_DEFAULT_DB = "E:\\my_data\\part_drawing_dimensions.db";
const ASSEMBLY_REFRESH_RECORD_DEFAULT_DB = "E:\\my_data\\assembly_refresh_records.db";
const TODO_TASKS_DEFAULT_DB = "E:\\my_data\\todo_tasks.db";
const TOPOLOGY_LABELS_DEFAULT_DB = "E:\\my_data\\topology_labels.db";
/** 与 asm2bom 一致：铁 7.85 g/cm³，不锈钢 7.93 g/cm³ → kg/mm³ */
const SHEET_METAL_CARBON_DENSITY_KG_PER_MM3 = 7.85 / 1_000_000;
const SHEET_METAL_STAINLESS_DENSITY_KG_PER_MM3 = 7.93 / 1_000_000;

function formatSheetMetalMassKgDisplay(options: {
  quantity: number;
  thicknessMm: number | null;
  surfaceArea: number | null;
  isStainless: boolean;
}): string {
  const quantity = Math.max(1, Math.floor(options.quantity || 1));
  const thicknessMm = options.thicknessMm ?? 0;
  const surfaceArea = options.surfaceArea ?? 0;
  if (quantity <= 0 || thicknessMm <= 0 || surfaceArea <= 0) {
    return "";
  }
  const density = options.isStainless
    ? SHEET_METAL_STAINLESS_DENSITY_KG_PER_MM3
    : SHEET_METAL_CARBON_DENSITY_KG_PER_MM3;
  const totalKg = quantity * thicknessMm * surfaceArea * density;
  return totalKg > 0 ? totalKg.toFixed(2) : "";
}

let sqlJsInitPromise: Promise<Awaited<ReturnType<typeof loadSqlJsModule>>> | null = null;

async function loadSqlJsModule() {
  const initSqlJs = require("sql.js") as typeof import("sql.js").default;
  const root = process.env.APP_ROOT ?? path.join(__dirname, "..");
  const wasmPath = path.join(root, "node_modules", "sql.js", "dist", "sql-wasm.wasm");
  return initSqlJs({ locateFile: () => wasmPath });
}

async function loadSqlJs() {
  if (!sqlJsInitPromise) {
    sqlJsInitPromise = loadSqlJsModule();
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

function partDrawingDbIndexExists(db: SqlJsDatabase, indexName: string): boolean {
  const safeName = indexName.replace(/'/g, "''");
  const result = db.exec(
    `SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='${safeName}'`,
  );
  const count = result[0]?.values[0]?.[0];
  return Number(count) > 0;
}

function dedupePartDrawingDimensionsByFilePath(db: SqlJsDatabase): boolean {
  const before = db.exec("SELECT COUNT(*) FROM part_drawing_dimensions");
  const countBefore = Number(before[0]?.values[0]?.[0] ?? 0);
  db.run(`
    DELETE FROM part_drawing_dimensions
    WHERE id NOT IN (
      SELECT MAX(id) FROM part_drawing_dimensions GROUP BY file_path
    )`);
  const after = db.exec("SELECT COUNT(*) FROM part_drawing_dimensions");
  const countAfter = Number(after[0]?.values[0]?.[0] ?? 0);
  return countAfter < countBefore;
}

function ensurePartDrawingDimensionSchema(db: SqlJsDatabase): boolean {
  let modified = false;
  if (!partDrawingDbColumnExists(db, "assembly_path")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN assembly_path TEXT");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "thickness_mm")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN thickness_mm REAL");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "is_stainless")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN is_stainless INTEGER NOT NULL DEFAULT 0");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "material_display")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN material_display TEXT");
    modified = true;
  }
  const removed = dedupePartDrawingDimensionsByFilePath(db);
  if (removed) {
    modified = true;
  }
  if (!partDrawingDbIndexExists(db, "idx_pdd_file_path_unique")) {
    db.run(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_pdd_file_path_unique ON part_drawing_dimensions(file_path)",
    );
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

function buildPartDrawingRecentSelectCols(
  hasAssemblyPath: boolean,
  hasThicknessCols: boolean,
  hasMaterialDisplayCol: boolean,
): string {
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
  if (hasThicknessCols) {
    cols.push("thickness_mm", "is_stainless");
  }
  if (hasMaterialDisplayCol) {
    cols.push("material_display");
  }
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
    `material_display LIKE '${pat}' COLLATE NOCASE`,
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

const DETACHED_WINDOW_DEFAULT = { width: 640, height: 820 };
const DETACHED_WINDOW_SIZE: Partial<Record<RootTab, { width: number; height: number }>> = {
  todoTask: { width: 960, height: 820 },
  yesterdayReview: { width: 920, height: 860 },
};

/** 附属窗口：不挂托盘、关闭即销毁（任意主导航页） */
function openDetachedWindow(
  initialTab: string,
  extraQuery: Record<string, string> = {},
): void {
  if (!isRootTab(initialTab)) {
    return;
  }
  const iconPath = resolveWindowIconPath();
  const size = DETACHED_WINDOW_SIZE[initialTab] ?? DETACHED_WINDOW_DEFAULT;
  const win = new BrowserWindow({
    ...(iconPath ? { icon: iconPath } : {}),
    width: size.width,
    height: size.height,
    alwaysOnTop: true,
    title: `${ROOT_TAB_LABELS[initialTab]} · 工作项目助手`,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  loadRendererInto(win, { initialTab, detached: "1", ...extraQuery });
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

const STARTUP_SHORTCUT_NAME = "工作项目助手.lnk";

function resolveWindowsStartupDir(): string | null {
  if (process.platform !== "win32") {
    return null;
  }
  const appData = process.env.APPDATA;
  if (!appData) {
    return null;
  }
  return path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "Startup");
}

function resolveBootStartScriptPath(): string {
  const root = process.env.APP_ROOT ?? path.join(__dirname, "..");
  return path.join(root, "boot-start.ps1");
}

function resolveStartupShortcutPath(): string | null {
  const dir = resolveWindowsStartupDir();
  if (!dir) {
    return null;
  }
  return path.join(dir, STARTUP_SHORTCUT_NAME);
}

function shouldUseWindowsStartupScript(): boolean {
  return process.platform === "win32" && existsSync(resolveBootStartScriptPath());
}

function readOpenAtLoginSettings(): {
  enabled: boolean;
  via?: "startupShortcut" | "loginItem";
  startupShortcutPath?: string | null;
} {
  const shortcutPath = resolveStartupShortcutPath();
  if (shouldUseWindowsStartupScript() && shortcutPath && existsSync(shortcutPath)) {
    return { enabled: true, via: "startupShortcut", startupShortcutPath: shortcutPath };
  }
  const login = app.getLoginItemSettings();
  return {
    enabled: login.openAtLogin,
    via: login.openAtLogin ? "loginItem" : undefined,
    startupShortcutPath:
      shortcutPath && existsSync(shortcutPath) ? shortcutPath : null,
  };
}

async function setWindowsStartupShortcut(enabled: boolean): Promise<void> {
  const shortcutPath = resolveStartupShortcutPath();
  const bootScript = resolveBootStartScriptPath();
  if (!shortcutPath) {
    throw new Error("无法解析 Windows 启动文件夹。");
  }
  if (!existsSync(bootScript)) {
    throw new Error(`缺少启动脚本：${bootScript}`);
  }
  if (!enabled) {
    if (existsSync(shortcutPath)) {
      await fs.unlink(shortcutPath);
    }
    return;
  }

  const workDir = path.dirname(bootScript);
  const psScript = `
$boot = @'
${bootScript}
'@
$work = @'
${workDir}
'@
$lnk = @'
${shortcutPath}
'@
$WshShell = New-Object -ComObject WScript.Shell
$sc = $WshShell.CreateShortcut($lnk)
$sc.TargetPath = "$env:SystemRoot\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
$sc.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -File \`"$boot\`""
$sc.WorkingDirectory = $work
$sc.Description = "工作项目助手开机启动"
$sc.Save()
`.trim();

  await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript],
    { windowsHide: true },
  );
}

async function applyOpenAtLogin(enabled: boolean): Promise<ReturnType<typeof readOpenAtLoginSettings>> {
  if (shouldUseWindowsStartupScript()) {
    await setWindowsStartupShortcut(enabled);
    app.setLoginItemSettings({ openAtLogin: false });
  } else {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: process.execPath,
      args: enabled ? process.argv.slice(1).filter((arg) => arg !== "--updated") : [],
    });
  }
  return readOpenAtLoginSettings();
}

ipcMain.handle("app:getOpenAtLogin", () => readOpenAtLoginSettings());

ipcMain.handle("app:setOpenAtLogin", async (_e, enabled: unknown) => {
  if (typeof enabled !== "boolean") {
    throw new Error("enabled 须为 boolean");
  }
  return applyOpenAtLogin(enabled);
});

ipcMain.handle("shell:openPath", async (_e, targetPath: string) => {
  const err = await shell.openPath(resolveSafePath(String(targetPath)));
  return err || null;
});

ipcMain.handle("shell:showItemInFolder", (_e, fullPath: string) => {
  shell.showItemInFolder(resolveSafePath(String(fullPath)));
});

function resolveRepoRoot(): string {
  const appRoot = process.env.APP_ROOT ?? path.join(__dirname, "..");
  return path.resolve(appRoot, "..");
}

function joinOutput(stdout: string | Buffer | undefined, stderr: string | Buffer | undefined): string {
  const parts = [stdout, stderr]
    .map((chunk) => (chunk == null ? "" : String(chunk)).trim())
    .filter(Boolean);
  return parts.join("\n");
}

async function runPowerShellScript(
  repoRoot: string,
  scriptRelativePath: string,
  extraArgs: string[] = [],
  successMessage: string,
): Promise<ShellRunResult> {
  const scriptPath = path.join(repoRoot, scriptRelativePath);
  try {
    const { stdout, stderr } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptPath,
        ...extraArgs,
      ],
      {
        cwd: repoRoot,
        maxBuffer: 20 * 1024 * 1024,
        windowsHide: true,
      },
    );
    return {
      success: true,
      message: successMessage,
      output: joinOutput(stdout, stderr) || undefined,
    };
  } catch (e) {
    const err = e as NodeJS.ErrnoException & {
      stdout?: string | Buffer;
      stderr?: string | Buffer;
      code?: number | string;
    };
    return {
      success: false,
      message: err.message || "PowerShell 脚本执行失败",
      output: joinOutput(err.stdout, err.stderr) || undefined,
      exitCode: typeof err.code === "number" ? err.code : undefined,
    };
  }
}

async function runGitCommitAndPush(repoRoot: string): Promise<ShellRunResult> {
  const ps =
    "git add -A; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; git commit -m a; git push; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }";
  try {
    const { stdout, stderr } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-Command", ps],
      {
        cwd: repoRoot,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
      },
    );
    return {
      success: true,
      message: "git add / commit / push 已完成",
      output: joinOutput(stdout, stderr) || undefined,
    };
  } catch (e) {
    const err = e as NodeJS.ErrnoException & {
      stdout?: string | Buffer;
      stderr?: string | Buffer;
      code?: number | string;
    };
    return {
      success: false,
      message: err.message || "git 命令失败",
      output: joinOutput(err.stdout, err.stderr) || undefined,
      exitCode: typeof err.code === "number" ? err.code : undefined,
    };
  }
}

async function runLcaJupyterNotebook(repoRoot: string): Promise<ShellRunResult> {
  const lcaDir = path.join(repoRoot, "otherpeople_code", "langchain-academy-main");
  const python = path.join(lcaDir, "lc-academy-env", "Scripts", "python.exe");
  if (!existsSync(python)) {
    return {
      success: false,
      message: `虚拟环境 Python 不存在：${python}\n请在 ${lcaDir} 下创建 lc-academy-env 并安装 notebook（pip install notebook）。`,
    };
  }
  if (!existsSync(lcaDir)) {
    return {
      success: false,
      message: `LangChain Academy 目录不存在：${lcaDir}`,
    };
  }

  const child = spawn(
    "cmd.exe",
    ["/c", "start", "LCA Jupyter", "cmd", "/k", python, "-m", "notebook"],
    {
      cwd: lcaDir,
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    },
  );
  child.unref();

  return {
    success: true,
    message: "已在新的终端窗口启动 Jupyter Notebook。",
    detached: true,
  };
}

async function runShellCommandById(commandId: string): Promise<ShellRunResult> {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "Shell 快捷命令当前仅在 Windows 上可用。",
    };
  }

  const known = SHELL_COMMAND_ROWS.find((row) => row.id === commandId);
  if (!known) {
    return {
      success: false,
      message: `未知命令：${commandId}`,
    };
  }

  const repoRoot = resolveRepoRoot();
  switch (commandId) {
    case "sw-plugin-hot-reload":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/reload-sw-plugin.ps1",
        [],
        "SW 插件编译并热重载已完成",
      );
    case "sw-plugin-hot-reload-skip-build":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/reload-sw-plugin.ps1",
        ["-SkipBuild"],
        "SW 插件热重载（SkipBuild）已完成",
      );
    case "sw-plugin-bridge-reload":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/sw-bridge-reload-plugin.ps1",
        [],
        "桥接触发 reload_plugin 已完成",
      );
    case "git-commit-push":
      return runGitCommitAndPush(repoRoot);
    case "lca-jupyter-notebook":
      return runLcaJupyterNotebook(repoRoot);
    default:
      return {
        success: false,
        message: `命令尚未实现：${commandId}`,
      };
  }
}

ipcMain.handle("shell:runCommand", async (_e, body: unknown) => {
  const commandId =
    typeof body === "object" &&
    body !== null &&
    "commandId" in body &&
    typeof (body as { commandId?: unknown }).commandId === "string"
      ? (body as { commandId: string }).commandId.trim()
      : "";
  if (!commandId) {
    return { success: false, message: "缺少 commandId" } satisfies ShellRunResult;
  }
  return runShellCommandById(commandId);
});

async function copyFilesToClipboardWin(filePaths: string[]): Promise<void> {
  const safePaths = filePaths
    .map((p) => resolveSafePath(String(p).trim()))
    .filter((p) => p.length > 0 && existsSync(p));
  if (safePaths.length === 0) {
    throw new Error("文件不存在或路径无效");
  }

  const addLines = safePaths
    .map((p) => {
      const esc = p.replace(/'/g, "''");
      return `$coll.Add('${esc}')`;
    })
    .join("\n");
  const ps = [
    "Add-Type -AssemblyName System.Windows.Forms",
    "$coll = New-Object System.Collections.Specialized.StringCollection",
    addLines,
    "[System.Windows.Forms.Clipboard]::SetFileDropList($coll)",
  ].join("\n");

  await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-STA", "-Command", ps],
    { windowsHide: true },
  );
}

ipcMain.handle("shell:copyFilesToClipboard", async (_e, filePaths: unknown) => {
  const list = Array.isArray(filePaths)
    ? filePaths.map((p) => String(p ?? "").trim()).filter(Boolean)
    : [];
  if (list.length === 0) {
    return { ok: false as const, error: "未指定文件" };
  }
  try {
    if (process.platform === "win32") {
      await copyFilesToClipboardWin(list);
      return { ok: true as const };
    }
    return { ok: false as const, error: "当前平台不支持复制文件到剪贴板" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false as const, error: msg };
  }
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
        const hasThicknessCols = partDrawingDbColumnExists(db, "thickness_mm");
        const hasMaterialDisplayCol = partDrawingDbColumnExists(db, "material_display");
        const selectCols = buildPartDrawingRecentSelectCols(
          hasAssemblyPath,
          hasThicknessCols,
          hasMaterialDisplayCol,
        );

        const mapRow = (values: unknown[]) => {
          const byName: Record<string, unknown> = {};
          const names = selectCols.split(",").map((s) => s.trim());
          names.forEach((name, idx) => {
            byName[name] = values[idx];
          });
          const quantity =
            byName.quantity == null || byName.quantity === ""
              ? 1
              : Math.max(1, Math.floor(Number(byName.quantity) || 1));
          const surfaceArea =
            byName.surface_area == null || byName.surface_area === ""
              ? null
              : Number(byName.surface_area);
          const thicknessMm =
            byName.thickness_mm == null || byName.thickness_mm === ""
              ? null
              : Number(byName.thickness_mm);
          const isStainless = Number(byName.is_stainless ?? 0) !== 0;
          const materialDisplay =
            byName.material_display == null ? "" : String(byName.material_display);
          return {
            id: Number(byName.id),
            partName: String(byName.part_name ?? ""),
            filePath: String(byName.file_path ?? ""),
            drwPath: byName.drw_path == null ? "" : String(byName.drw_path),
            category: String(byName.category ?? ""),
            specDimension: String(byName.spec_dimension ?? ""),
            unfoldedDimension: String(byName.unfolded_dimension ?? ""),
            surfaceArea,
            thicknessMm: thicknessMm != null && Number.isFinite(thicknessMm) && thicknessMm > 0
              ? thicknessMm
              : null,
            isStainless,
            materialDisplay,
            massKg: formatSheetMetalMassKgDisplay({
              quantity,
              thicknessMm: thicknessMm != null && Number.isFinite(thicknessMm) ? thicknessMm : null,
              surfaceArea: surfaceArea != null && Number.isFinite(surfaceArea) ? surfaceArea : null,
              isStainless,
            }),
            source: String(byName.source ?? ""),
            createdAt: String(byName.created_at ?? ""),
            quantity,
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
  massKg: string;
  materialDisplay: string;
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
    const hasThicknessCols = partDrawingDbColumnExists(db, "thickness_mm");
    const hasMaterialDisplayCol = partDrawingDbColumnExists(db, "material_display");
    const selectCols = [
      "part_name",
      "quantity",
      "unfolded_dimension",
      "surface_area",
      ...(hasThicknessCols ? ["thickness_mm", "is_stainless"] : []),
      ...(hasMaterialDisplayCol ? ["material_display"] : []),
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
      const quantity = Math.max(1, Math.floor(Number(byName.quantity) || 1));
      const surfaceAreaNum =
        byName.surface_area == null || byName.surface_area === ""
          ? null
          : Number(byName.surface_area);
      const thicknessMm =
        byName.thickness_mm == null || byName.thickness_mm === ""
          ? null
          : Number(byName.thickness_mm);
      const isStainless = Number(byName.is_stainless ?? 0) !== 0;
      return {
        partName: String(byName.part_name ?? ""),
        quantity,
        massKg: formatSheetMetalMassKgDisplay({
          quantity,
          thicknessMm:
            thicknessMm != null && Number.isFinite(thicknessMm) && thicknessMm > 0
              ? thicknessMm
              : null,
          surfaceArea:
            surfaceAreaNum != null && Number.isFinite(surfaceAreaNum) && surfaceAreaNum > 0
              ? surfaceAreaNum
              : null,
          isStainless,
        }),
        materialDisplay: hasMaterialDisplayCol && byName.material_display != null
          ? String(byName.material_display)
          : "",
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
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("出图尺寸BOM");
      ws.columns = [
        { header: "缩略图", key: "thumb", width: 14 },
        { header: "零件号", key: "partName", width: 36 },
        { header: "数量", key: "quantity", width: 8 },
        { header: "质量(kg)", key: "massKg", width: 10 },
        { header: "材质", key: "materialDisplay", width: 12 },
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
          massKg: row.massKg,
          materialDisplay: row.materialDisplay,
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
      const wb = new ExcelJS.Workbook();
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

function excelCellToDisplayText(value: unknown): string {
  if (value == null) {
    return "";
  }
  if (value instanceof Date) {
    return value.toLocaleString("zh-CN", { hour12: false });
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) => {
          if (part && typeof part === "object" && "text" in part) {
            return String((part as { text?: unknown }).text ?? "");
          }
          return "";
        })
        .join("");
    }
    if (typeof obj.text === "string") {
      return obj.text;
    }
    if ("result" in obj && obj.result != null) {
      return excelCellToDisplayText(obj.result);
    }
    if (typeof obj.formula === "string") {
      return obj.formula;
    }
  }
  return String(value);
}

ipcMain.handle(
  "excel:read-preview",
  async (
    _e,
    payload: {
      filePath?: string;
      maxRows?: number;
    },
  ) => {
    const filePath = resolveSafePath(String(payload?.filePath ?? "").trim());
    if (!filePath) {
      return { success: false, message: "filePath 不能为空" };
    }
    if (!existsSync(filePath)) {
      return { success: false, message: "Excel 文件不存在" };
    }
    const lower = filePath.toLowerCase();
    if (!lower.endsWith(".xlsx") && !lower.endsWith(".xlsm")) {
      return { success: false, message: "仅支持 .xlsx / .xlsm 文件" };
    }

    const maxRows = Math.min(Math.max(Number(payload?.maxRows ?? 200) || 200, 1), 2000);

    try {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(filePath);
      const ws = wb.worksheets[0];
      if (!ws) {
        return { success: false, message: "Excel 中没有工作表" };
      }

      const matrix: string[][] = [];
      ws.eachRow({ includeEmpty: true }, (row) => {
        const cells: string[] = [];
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          while (cells.length < colNumber - 1) {
            cells.push("");
          }
          cells[colNumber - 1] = excelCellToDisplayText(cell.value);
        });
        matrix.push(cells);
      });

      while (matrix.length > 0 && matrix[matrix.length - 1]!.every((cell) => !cell.trim())) {
        matrix.pop();
      }

      if (matrix.length === 0) {
        return {
          success: true,
          message: "工作表为空",
          sheetName: ws.name,
          headers: [],
          rows: [],
          totalRows: 0,
          truncated: false,
        };
      }

      const colCount = matrix.reduce((max, row) => Math.max(max, row.length), 0);
      const normalized = matrix.map((row) => {
        const next = [...row];
        while (next.length < colCount) {
          next.push("");
        }
        return next;
      });

      const headers = normalized[0] ?? [];
      const dataRows = normalized.slice(1);
      const totalRows = dataRows.length;
      const truncated = totalRows > maxRows;
      const rows = truncated ? dataRows.slice(0, maxRows) : dataRows;

      return {
        success: true,
        message: truncated
          ? `已读取 ${maxRows} / ${totalRows} 行（仅预览前 ${maxRows} 行）`
          : `已读取 ${totalRows} 行`,
        sheetName: ws.name,
        headers,
        rows,
        totalRows,
        truncated,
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

function normalizeDbPath(dbPathRaw: string | undefined, fallback: string): string {
  const p = String(dbPathRaw ?? "").trim();
  return p ? resolveSafePath(p) : fallback;
}

function bomWorkflowColumnExists(db: SqlJsDatabase, columnName: string): boolean {
  const safeName = columnName.replace(/'/g, "''");
  const result = db.exec(
    `SELECT COUNT(*) FROM pragma_table_info('bom_export_items') WHERE name='${safeName}'`,
  );
  return Number(result[0]?.values[0]?.[0] ?? 0) > 0;
}

function ensureBomWorkflowSchema(db: SqlJsDatabase) {
  db.run(`
    CREATE TABLE IF NOT EXISTS bom_exports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assembly_path TEXT NOT NULL,
      export_type TEXT NOT NULL,
      excel_path TEXT NOT NULL,
      assembly_display_name TEXT,
      exported_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE(assembly_path, export_type)
    );
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_be_excel_path ON bom_exports(excel_path);`);
  db.run(`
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
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_bei_export_id ON bom_export_items(export_id);`);
  db.run(`
    CREATE TABLE IF NOT EXISTS bom_export_item_status_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      export_id INTEGER NOT NULL,
      part_name TEXT NOT NULL,
      category_group TEXT NOT NULL,
      production_status TEXT NOT NULL,
      changed_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `);
  db.run(
    `CREATE INDEX IF NOT EXISTS idx_beisl_export_part ON bom_export_item_status_log(export_id, part_name, category_group);`,
  );

  if (!bomWorkflowColumnExists(db, "production_status")) {
    db.run(`ALTER TABLE bom_export_items ADD COLUMN production_status TEXT NOT NULL DEFAULT '未提交'`);
  }

  if (bomWorkflowColumnExists(db, "is_produced")) {
    const legacy = db.exec(
      `SELECT id, category_group, is_produced, production_status FROM bom_export_items`,
    );
    if (legacy.length && legacy[0].values.length) {
      for (const row of legacy[0].values) {
        const v = row as unknown[];
        const id = Number(v[0] ?? 0);
        const categoryGroup = String(v[1] ?? "");
        const isProduced = Number(v[2] ?? 0) !== 0;
        const current = String(v[3] ?? "").trim();
        if (!id || (current && current !== defaultProductionStatus(categoryGroup))) {
          continue;
        }
        const next = migrateLegacyIsProduced(categoryGroup, isProduced);
        db.run(`UPDATE bom_export_items SET production_status = ? WHERE id = ?`, [next, id]);
      }
    }
  }
}

async function openBomWorkflowDb(dbPath: string): Promise<SqlJsDatabase> {
  const SQL = await loadSqlJs();
  let db: SqlJsDatabase;
  if (existsSync(dbPath)) {
    const buffer = await fs.readFile(dbPath);
    db = new SQL.Database(buffer) as unknown as SqlJsDatabase;
  } else {
    const dir = path.dirname(dbPath);
    await fs.mkdir(dir, { recursive: true });
    db = new SQL.Database() as unknown as SqlJsDatabase;
  }
  ensureBomWorkflowSchema(db);
  return db;
}

function bomItemKey(partName: string, categoryGroup: string): string {
  return `${partName.trim().toLowerCase()}\0${categoryGroup.trim().toLowerCase()}`;
}

function appendProductionStatusLog(
  db: SqlJsDatabase,
  exportId: number,
  partName: string,
  categoryGroup: string,
  productionStatus: string,
): BomWorkflowStatusLogEntry | null {
  const status = coerceProductionStatus(categoryGroup, productionStatus);
  db.run(
    `INSERT INTO bom_export_item_status_log
      (export_id, part_name, category_group, production_status, changed_at)
     VALUES (?, ?, ?, ?, datetime('now','localtime'))`,
    [exportId, partName, categoryGroup, status],
  );
  const result = db.exec(`SELECT last_insert_rowid()`);
  const logId = Number(result[0]?.values[0]?.[0] ?? 0);
  const timeResult = db.exec(
    `SELECT changed_at FROM bom_export_item_status_log WHERE id = ${Math.floor(logId)} LIMIT 1`,
  );
  const changedAt = String(timeResult[0]?.values[0]?.[0] ?? "");
  return logId > 0
    ? { id: logId, productionStatus: status, changedAt }
    : null;
}

function loadStatusHistoryMap(
  db: SqlJsDatabase,
  exportId: number,
): Map<string, BomWorkflowStatusLogEntry[]> {
  const map = new Map<string, BomWorkflowStatusLogEntry[]>();
  const result = db.exec(
    `SELECT id, part_name, category_group, production_status, changed_at
     FROM bom_export_item_status_log
     WHERE export_id = ${Math.floor(exportId)}
     ORDER BY id DESC`,
  );
  if (!result.length) {
    return map;
  }
  for (const row of result[0].values) {
    const v = row as unknown[];
    const partName = String(v[1] ?? "");
    const categoryGroup = String(v[2] ?? "");
    const key = bomItemKey(partName, categoryGroup);
    const entry: BomWorkflowStatusLogEntry = {
      id: Number(v[0] ?? 0),
      productionStatus: String(v[3] ?? ""),
      changedAt: String(v[4] ?? ""),
    };
    const list = map.get(key) ?? [];
    list.push(entry);
    map.set(key, list);
  }
  return map;
}

function readBomItemById(
  db: SqlJsDatabase,
  itemId: number,
): {
  exportId: number;
  partName: string;
  categoryGroup: string;
  productionStatus: string;
} | null {
  const hasLegacy = bomWorkflowColumnExists(db, "is_produced");
  const selectCols = hasLegacy
    ? "export_id, part_name, category_group, production_status, is_produced"
    : "export_id, part_name, category_group, production_status";
  const result = db.exec(
    `SELECT ${selectCols} FROM bom_export_items WHERE id = ${Math.floor(itemId)} LIMIT 1`,
  );
  if (!result.length || !result[0].values.length) {
    return null;
  }
  const v = result[0].values[0] as unknown[];
  const categoryGroup = String(v[2] ?? "");
  const rowRecord: Record<string, unknown> = { production_status: v[3] };
  if (hasLegacy) {
    rowRecord.is_produced = v[4];
  }
  return {
    exportId: Number(v[0] ?? 0),
    partName: String(v[1] ?? ""),
    categoryGroup,
    productionStatus: readBomItemProductionStatus(rowRecord, categoryGroup),
  };
}

function readBomItemProductionStatus(row: Record<string, unknown>, categoryGroup: string): string {
  const fromColumn = String(row.production_status ?? "").trim();
  if (fromColumn) {
    return coerceProductionStatus(categoryGroup, fromColumn);
  }
  if ("is_produced" in row) {
    return migrateLegacyIsProduced(categoryGroup, Number(row.is_produced ?? 0) !== 0);
  }
  return defaultProductionStatus(categoryGroup);
}

function readBomExportByExcelPath(db: SqlJsDatabase, excelPath: string): BomWorkflowExport | null {
  const result = db.exec(
    `SELECT id, assembly_path, export_type, excel_path, assembly_display_name, exported_at
     FROM bom_exports
     WHERE lower(excel_path) = lower('${excelPath.replace(/'/g, "''")}')
     LIMIT 1`,
  );
  if (!result.length || !result[0]?.values.length) {
    return null;
  }
  const v = result[0].values[0] as unknown[];
  return {
    id: Number(v[0] ?? 0),
    assemblyPath: String(v[1] ?? ""),
    exportType: String(v[2] ?? ""),
    excelPath: String(v[3] ?? ""),
    assemblyDisplayName: String(v[4] ?? ""),
    exportedAt: String(v[5] ?? ""),
  };
}

function readBomItemsByExportId(db: SqlJsDatabase, exportId: number): BomWorkflowItem[] {
  const hasLegacy = bomWorkflowColumnExists(db, "is_produced");
  const selectCols = hasLegacy
    ? "id, export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status, is_produced"
    : "id, export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status";
  const result = db.exec(
    `SELECT ${selectCols}
     FROM bom_export_items
     WHERE export_id = ${Math.floor(exportId)}`,
  );
  if (!result.length) {
    return [];
  }
  const cols = result[0].columns;
  const historyMap = loadStatusHistoryMap(db, exportId);
  const items = result[0].values.map((row) => {
    const v = row as unknown[];
    const get = (name: string) => {
      const idx = cols.indexOf(name);
      return idx >= 0 ? v[idx] : "";
    };
    const categoryGroup = String(get("category_group") ?? "");
    const partName = String(get("part_name") ?? "");
    const rowRecord: Record<string, unknown> = {
      production_status: get("production_status"),
    };
    if (hasLegacy) {
      rowRecord.is_produced = get("is_produced");
    }
    return {
      id: Number(get("id") ?? 0),
      exportId: Number(get("export_id") ?? 0),
      rowIndex: Number(get("row_index") ?? 0),
      partName,
      quantity: Number(get("quantity") ?? 1) || 1,
      dimension: String(get("dimension") ?? ""),
      categoryGroup,
      paintStatus: String(get("paint_status") ?? ""),
      paintColor: String(get("paint_color") ?? ""),
      productionStatus: readBomItemProductionStatus(rowRecord, categoryGroup),
      statusHistory: historyMap.get(bomItemKey(partName, categoryGroup)) ?? [],
    };
  });
  return sortBomWorkflowItems(items);
}

function loadProductionStatuses(db: SqlJsDatabase, exportId: number): Map<string, string> {
  const map = new Map<string, string>();
  const hasLegacy = bomWorkflowColumnExists(db, "is_produced");
  const selectCols = hasLegacy
    ? "part_name, category_group, production_status, is_produced"
    : "part_name, category_group, production_status";
  const result = db.exec(
    `SELECT ${selectCols} FROM bom_export_items WHERE export_id = ${Math.floor(exportId)}`,
  );
  if (!result.length) {
    return map;
  }
  const cols = result[0].columns;
  for (const row of result[0].values) {
    const v = row as unknown[];
    const get = (name: string) => {
      const idx = cols.indexOf(name);
      return idx >= 0 ? v[idx] : "";
    };
    const partName = String(get("part_name") ?? "");
    const categoryGroup = String(get("category_group") ?? "");
    const rowRecord: Record<string, unknown> = {
      production_status: get("production_status"),
    };
    if (hasLegacy) {
      rowRecord.is_produced = get("is_produced");
    }
    map.set(bomItemKey(partName, categoryGroup), readBomItemProductionStatus(rowRecord, categoryGroup));
  }
  return map;
}

async function readExcelMatrixFromFile(filePath: string): Promise<string[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const ws = wb.worksheets[0];
  if (!ws) {
    return [];
  }
  const matrix: string[][] = [];
  ws.eachRow({ includeEmpty: true }, (row) => {
    const cells: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      while (cells.length < colNumber - 1) {
        cells.push("");
      }
      cells[colNumber - 1] = excelCellToDisplayText(cell.value);
    });
    matrix.push(cells);
  });
  while (matrix.length > 0 && matrix[matrix.length - 1]!.every((cell) => !cell.trim())) {
    matrix.pop();
  }
  return matrix;
}

function upsertBomExportHeader(
  db: SqlJsDatabase,
  assemblyPath: string,
  exportType: string,
  excelPath: string,
  assemblyDisplayName: string,
): number {
  db.run(
    `INSERT INTO bom_exports (assembly_path, export_type, excel_path, assembly_display_name, exported_at)
     VALUES (?, ?, ?, ?, datetime('now','localtime'))
     ON CONFLICT(assembly_path, export_type) DO UPDATE SET
       excel_path = excluded.excel_path,
       assembly_display_name = excluded.assembly_display_name,
       exported_at = excluded.exported_at`,
    [assemblyPath, exportType, excelPath, assemblyDisplayName],
  );
  const result = db.exec(
    `SELECT id FROM bom_exports
     WHERE lower(assembly_path) = lower('${assemblyPath.replace(/'/g, "''")}')
       AND lower(export_type) = lower('${exportType.replace(/'/g, "''")}')
     LIMIT 1`,
  );
  const id = result[0]?.values[0]?.[0];
  return Number(id ?? 0);
}

ipcMain.handle(
  "bom-workflow:query-by-excel",
  async (
    _e,
    payload: {
      excelPath?: string;
      dbPath?: string;
    },
  ) => {
    const excelPath = resolveSafePath(String(payload?.excelPath ?? "").trim());
    const dbPath = normalizeDbPath(payload?.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    if (!excelPath) {
      return { success: false, message: "excelPath 不能为空" };
    }
    if (!existsSync(dbPath)) {
      return {
        success: true,
        message: "数据库尚不存在，预览时将尝试从 Excel 导入",
        dbPath,
        export: null,
        items: [],
      };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const exp = readBomExportByExcelPath(db, excelPath);
        if (!exp) {
          return {
            success: true,
            message: "数据库中尚无该 Excel 对应记录",
            dbPath,
            export: null,
            items: [],
          };
        }
        const items = readBomItemsByExportId(db, exp.id);
        return {
          success: true,
          message: items.length > 0 ? `共 ${items.length} 条零件` : "尚无零件明细",
          dbPath,
          export: exp,
          items,
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
        export: null,
        items: [],
      };
    }
  },
);

ipcMain.handle(
  "bom-workflow:sync-from-excel",
  async (
    _e,
    payload: {
      excelPath?: string;
      assemblyPath?: string;
      exportType?: string;
      assemblyDisplayName?: string;
      dbPath?: string;
    },
  ) => {
    const excelPath = resolveSafePath(String(payload?.excelPath ?? "").trim());
    const assemblyPath = resolveSafePath(String(payload?.assemblyPath ?? "").trim());
    const exportType = String(payload?.exportType ?? "").trim();
    const dbPath = normalizeDbPath(payload?.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    if (!excelPath || !existsSync(excelPath)) {
      return { success: false, message: "Excel 文件不存在" };
    }
    if (!assemblyPath || !exportType) {
      return { success: false, message: "assemblyPath 与 exportType 不能为空" };
    }
    try {
      const matrix = await readExcelMatrixFromFile(excelPath);
      const parsed = parseBomExcelMatrix(matrix, exportType);
      if (parsed.rows.length === 0) {
        return { success: false, message: "未能从 Excel 解析出 BOM 零件行" };
      }
      const db = await openBomWorkflowDb(dbPath);
      try {
        const existing = readBomExportByExcelPath(db, excelPath);
        const preserved = existing ? loadProductionStatuses(db, existing.id) : new Map<string, string>();
        const exportId = upsertBomExportHeader(
          db,
          assemblyPath,
          exportType,
          excelPath,
          String(payload?.assemblyDisplayName ?? parsed.assemblyDisplayName ?? "").trim(),
        );
        db.run(`DELETE FROM bom_export_items WHERE export_id = ?`, [exportId]);
        const items = sortBomWorkflowItems(
          parsedRowsToWorkflowItems(exportId, parsed.rows, preserved),
        );
        for (let i = 0; i < items.length; i++) {
          const item = items[i]!;
          db.run(
            `INSERT INTO bom_export_items
              (export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              exportId,
              i,
              item.partName,
              item.quantity,
              item.dimension,
              item.categoryGroup,
              item.paintStatus,
              item.paintColor,
              coerceProductionStatus(item.categoryGroup, item.productionStatus),
            ],
          );
        }
        await persistSqliteDatabase(db, dbPath);
        const exp = readBomExportByExcelPath(db, excelPath);
        const savedItems = readBomItemsByExportId(db, exportId);
        return {
          success: true,
          message: `已从 Excel 导入 ${savedItems.length} 条零件`,
          dbPath,
          export: exp,
          items: savedItems,
        };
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

ipcMain.handle(
  "bom-workflow:update-production-status",
  async (
    _e,
    payload: {
      itemId?: number;
      productionStatus?: string;
      categoryGroup?: string;
      dbPath?: string;
    },
  ) => {
    const itemId = Math.floor(Number(payload?.itemId) || 0);
    const categoryGroup = String(payload?.categoryGroup ?? "").trim();
    const productionStatus = coerceProductionStatus(
      categoryGroup,
      String(payload?.productionStatus ?? ""),
    );
    const dbPath = normalizeDbPath(payload?.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    if (itemId <= 0) {
      return { success: false, message: "itemId 无效" };
    }
    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在" };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const current = readBomItemById(db, itemId);
        if (!current) {
          return { success: false, message: `未找到 id=${itemId} 的零件记录` };
        }
        if (current.productionStatus === productionStatus) {
          return {
            success: true,
            message: `生产状态已是「${productionStatus}」`,
            logEntry: null,
          };
        }
        db.run(`UPDATE bom_export_items SET production_status = ? WHERE id = ?`, [
          productionStatus,
          itemId,
        ]);
        let logEntry: BomWorkflowStatusLogEntry | null = null;
        if (
          shouldAppendProductionStatusLog(current.productionStatus, productionStatus)
        ) {
          logEntry = appendProductionStatusLog(
            db,
            current.exportId,
            current.partName,
            current.categoryGroup,
            productionStatus,
          );
        }
        await persistSqliteDatabase(db, dbPath);
        return {
          success: true,
          message: `生产状态已更新为「${productionStatus}」`,
          changed: 1,
          logEntry,
        };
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

ipcMain.handle(
  "bom-workflow:mark-category-status",
  async (
    _e,
    payload: {
      exportId?: number;
      categoryGroup?: string;
      productionStatus?: string;
      dbPath?: string;
    },
  ) => {
    const exportId = Math.floor(Number(payload?.exportId) || 0);
    const categoryGroup = String(payload?.categoryGroup ?? "").trim();
    const productionStatus = coerceProductionStatus(
      categoryGroup,
      String(payload?.productionStatus ?? finalProductionStatus(categoryGroup)),
    );
    const dbPath = normalizeDbPath(payload?.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    if (exportId <= 0) {
      return { success: false, message: "exportId 无效" };
    }
    if (!categoryGroup) {
      return { success: false, message: "categoryGroup 不能为空" };
    }
    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在" };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const beforeItems = readBomItemsByExportId(db, exportId).filter(
          (x) => x.categoryGroup === categoryGroup,
        );
        db.run(
          `UPDATE bom_export_items SET production_status = ? WHERE export_id = ? AND category_group = ?`,
          [productionStatus, exportId, categoryGroup],
        );
        let changed = 0;
        for (const item of beforeItems) {
          if (item.productionStatus === productionStatus) {
            continue;
          }
          if (shouldAppendProductionStatusLog(item.productionStatus, productionStatus)) {
            appendProductionStatusLog(
              db,
              exportId,
              item.partName,
              item.categoryGroup,
              productionStatus,
            );
          }
          changed++;
        }
        await persistSqliteDatabase(db, dbPath);
        return {
          success: true,
          message: `已将 ${changed} 条「${categoryGroup}」更新为「${productionStatus}」`,
          changed,
        };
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

/** 与插件 CommandBridgeHttpServer、chat-proxy 转发一致（环境变量 SW_PLUGIN_BRIDGE_URL） */
function swPluginBridgePostUrl(): string {
  const raw = String(process.env.SW_PLUGIN_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8789").replace(/\/$/, "");
  return `${base}/`;
}

function swPluginHttpBase(): string {
  return swPluginBridgePostUrl().replace(/\/$/, "");
}

function localDateKeyFromDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function yesterdayDateKey(now = new Date()): string {
  const d = new Date(now);
  d.setDate(d.getDate() - 1);
  return localDateKeyFromDate(d);
}

function todayDateKey(now = new Date()): string {
  return localDateKeyFromDate(now);
}

function buildReviewPeriodLabel(reviewDate: string, includeToday: boolean): string {
  const today = todayDateKey();
  if (includeToday && reviewDate !== today) {
    return `${reviewDate} ～ ${today}`;
  }
  return reviewDate;
}

function buildSqlDateRangeWhere(
  column: string,
  reviewDate: string,
  includeToday: boolean,
  useLocaltime = false,
): string {
  const safeStart = reviewDate.replace(/'/g, "''");
  const today = todayDateKey();
  const endDate = includeToday ? today : reviewDate;
  const safeEnd = endDate.replace(/'/g, "''");
  const col = useLocaltime ? `date(${column}, 'localtime')` : `date(${column})`;
  if (reviewDate === endDate) {
    return `${col} = date('${safeStart}')`;
  }
  return `${col} >= date('${safeStart}') AND ${col} <= date('${safeEnd}')`;
}

function dayRangeMs(dateKey: string): { startMs: number; endMs: number } {
  const parts = dateKey.split("-").map((x) => Number(x));
  const y = parts[0] ?? 1970;
  const m = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  const start = new Date(y, m - 1, day, 0, 0, 0, 0);
  const end = new Date(y, m - 1, day + 1, 0, 0, 0, 0);
  return { startMs: start.getTime(), endMs: end.getTime() };
}

/** 待做任务纳入复盘的窗口：含截止日共 N 个自然日 */
const YESTERDAY_REVIEW_TODO_PENDING_DAYS = 5;

function dateKeyOffset(dateKey: string, deltaDays: number): string {
  const { startMs } = dayRangeMs(dateKey);
  const d = new Date(startMs);
  d.setDate(d.getDate() + deltaDays);
  return localDateKeyFromDate(d);
}

async function openTodoTasksDb(dbPath: string): Promise<SqlJsDatabase> {
  const SQL = await loadSqlJs();
  await ensureParentDir(dbPath);
  let db: SqlJsDatabase;
  if (existsSync(dbPath)) {
    const buffer = await fs.readFile(dbPath);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }
  db.run(`
    CREATE TABLE IF NOT EXISTS todo_tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      image_data_url TEXT,
      completed INTEGER NOT NULL DEFAULT 0,
      created_at_ms INTEGER NOT NULL,
      completed_at_ms INTEGER,
      updated_at_ms INTEGER NOT NULL
    )`);
  db.run(
    "CREATE INDEX IF NOT EXISTS idx_todo_created_at_ms ON todo_tasks(created_at_ms)",
  );
  return db;
}

type TodoTaskRowPayload = {
  id: string;
  title: string;
  note: string;
  imageDataUrl?: string;
  completed: boolean;
  createdAt: number;
  completedAt?: number;
};

function mapTodoTaskDbRow(values: unknown[]): TodoTaskRowPayload {
  return {
    id: String(values[0] ?? ""),
    title: String(values[1] ?? ""),
    note: String(values[2] ?? ""),
    imageDataUrl:
      values[3] == null || values[3] === "" ? undefined : String(values[3]),
    completed: Number(values[4] ?? 0) !== 0,
    createdAt: Number(values[5] ?? 0),
    completedAt:
      values[6] == null || values[6] === "" ? undefined : Number(values[6]),
  };
}

function listTodoTasksFromDb(db: SqlJsDatabase): TodoTaskRowPayload[] {
  const result = db.exec(`
    SELECT id, title, note, image_data_url, completed, created_at_ms, completed_at_ms
    FROM todo_tasks
    ORDER BY completed ASC, created_at_ms DESC`);
  if (!result.length || !result[0].values.length) {
    return [];
  }
  return result[0].values.map((row) => mapTodoTaskDbRow(row as unknown[]));
}

function replaceTodoTasksInDb(db: SqlJsDatabase, tasks: TodoTaskRowPayload[]): void {
  db.run("DELETE FROM todo_tasks");
  const now = Date.now();
  for (const task of tasks) {
    const id = String(task.id ?? "").replace(/'/g, "''");
    if (!id) continue;
    const title = String(task.title ?? "").replace(/'/g, "''");
    const note = String(task.note ?? "").replace(/'/g, "''");
    const image =
      task.imageDataUrl && task.imageDataUrl.length > 0
        ? `'${String(task.imageDataUrl).replace(/'/g, "''")}'`
        : "NULL";
    const completed = task.completed ? 1 : 0;
    const createdAt = Math.floor(Number(task.createdAt) || now);
    const completedAt =
      task.completedAt != null && Number.isFinite(task.completedAt)
        ? String(Math.floor(Number(task.completedAt)))
        : "NULL";
    const updatedAt = now;
    db.run(`
      INSERT INTO todo_tasks (
        id, title, note, image_data_url, completed, created_at_ms, completed_at_ms, updated_at_ms
      ) VALUES (
        '${id}', '${title}', '${note}', ${image}, ${completed}, ${createdAt}, ${completedAt}, ${updatedAt}
      )`);
  }
}

async function openTopologyLabelsDb(dbPath: string): Promise<SqlJsDatabase | null> {
  if (!existsSync(dbPath)) {
    return null;
  }
  const SQL = await loadSqlJs();
  const buffer = await fs.readFile(dbPath);
  return new SQL.Database(buffer);
}

ipcMain.handle("todo-tasks:list", async (_e, payload: { dbPath?: string }) => {
  const dbPath = resolveSafePath(String(payload?.dbPath ?? TODO_TASKS_DEFAULT_DB));
  try {
    const db = await openTodoTasksDb(dbPath);
    try {
      const tasks = listTodoTasksFromDb(db);
      return { success: true, message: `共 ${tasks.length} 项`, dbPath, tasks };
    } finally {
      db.close();
    }
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      dbPath,
      tasks: [] as TodoTaskRowPayload[],
    };
  }
});

ipcMain.handle(
  "todo-tasks:save-all",
  async (_e, payload: { dbPath?: string; tasks?: unknown }) => {
    const dbPath = resolveSafePath(String(payload?.dbPath ?? TODO_TASKS_DEFAULT_DB));
    const rawTasks = Array.isArray(payload?.tasks) ? payload.tasks : [];
    const tasks: TodoTaskRowPayload[] = rawTasks
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        const t = item as Record<string, unknown>;
        const id = typeof t.id === "string" ? t.id.trim() : "";
        const title = typeof t.title === "string" ? t.title.trim() : "";
        if (!id || !title) return null;
        return {
          id,
          title,
          note: typeof t.note === "string" ? t.note : "",
          imageDataUrl:
            typeof t.imageDataUrl === "string" && t.imageDataUrl.length > 0
              ? t.imageDataUrl
              : undefined,
          completed: Boolean(t.completed),
          createdAt:
            typeof t.createdAt === "number" && Number.isFinite(t.createdAt)
              ? t.createdAt
              : Date.now(),
          completedAt:
            typeof t.completedAt === "number" && Number.isFinite(t.completedAt)
              ? t.completedAt
              : undefined,
        };
      })
      .filter((t): t is TodoTaskRowPayload => t != null);

    try {
      const db = await openTodoTasksDb(dbPath);
      try {
        replaceTodoTasksInDb(db, tasks);
        await persistSqliteDatabase(db, dbPath);
        return { success: true, message: `已保存 ${tasks.length} 项`, dbPath };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
      };
    }
  },
);

ipcMain.handle(
  "yesterday-review:collect",
  async (
    _e,
    payload: {
      dateKey?: string;
      includeToday?: boolean;
      todoDbPath?: string;
      partDrawingDbPath?: string;
      topologyDbPath?: string;
      bomWorkflowDbPath?: string;
    },
  ) => {
    const includeToday = payload?.includeToday !== false;
    const reviewDate = String(payload?.dateKey ?? yesterdayDateKey()).trim();
    const throughDate = includeToday ? todayDateKey() : reviewDate;
    const reviewPeriodLabel = buildReviewPeriodLabel(reviewDate, includeToday);
    const todoEndMs = dayRangeMs(throughDate).endMs;
    const todoWindowStartDate = dateKeyOffset(
      throughDate,
      -(YESTERDAY_REVIEW_TODO_PENDING_DAYS - 1),
    );
    const todoWindowStartMs = dayRangeMs(todoWindowStartDate).startMs;
    const todoDbPath = resolveSafePath(String(payload?.todoDbPath ?? TODO_TASKS_DEFAULT_DB));
    const partDrawingDbPath = resolveSafePath(
      String(payload?.partDrawingDbPath ?? PART_DRAWING_DIMENSION_DEFAULT_DB),
    );
    const topologyDbPath = resolveSafePath(
      String(payload?.topologyDbPath ?? TOPOLOGY_LABELS_DEFAULT_DB),
    );
    const bomWorkflowDbPath = resolveSafePath(
      String(payload?.bomWorkflowDbPath ?? BOM_WORKFLOW_DEFAULT_DB),
    );

    const newPartDrawingRows: Array<Record<string, unknown>> = [];
    const newTopologyParts: Array<Record<string, unknown>> = [];
    const newTodoTasks: TodoTaskRowPayload[] = [];
    const newWorkflowStatusChanges: Array<Record<string, unknown>> = [];

    try {
      if (existsSync(partDrawingDbPath)) {
        const db = await openPartDrawingDimensionDb(partDrawingDbPath);
        try {
          const hasAssemblyPath = partDrawingDbColumnExists(db, "assembly_path");
          const selectCols = buildPartDrawingRecentSelectCols(
            hasAssemblyPath,
            partDrawingDbColumnExists(db, "thickness_mm"),
            partDrawingDbColumnExists(db, "material_display"),
          );
          const sql = `SELECT ${selectCols}
            FROM part_drawing_dimensions
            WHERE ${buildSqlDateRangeWhere("created_at", reviewDate, includeToday)}
            ORDER BY created_at DESC, id DESC
            LIMIT 500`;
          const result = db.exec(sql);
          if (result.length > 0 && result[0].values.length > 0) {
            for (const values of result[0].values) {
              const byName: Record<string, unknown> = {};
              const names = selectCols.split(",").map((s) => s.trim());
              names.forEach((name, idx) => {
                byName[name] = (values as unknown[])[idx];
              });
              const filePath = String(byName.file_path ?? "");
              const assemblyPath =
                byName.assembly_path == null ? "" : String(byName.assembly_path);
              if (!isOrderScopedPartPaths(filePath, assemblyPath)) {
                continue;
              }
              const orderFolder = resolveOrderFolderForPartPaths(filePath, assemblyPath);
              if (!orderFolder) {
                continue;
              }
              newPartDrawingRows.push({
                partName: String(byName.part_name ?? ""),
                filePath,
                orderFolder,
                category: String(byName.category ?? ""),
                specDimension: String(byName.spec_dimension ?? ""),
                source: String(byName.source ?? ""),
                createdAt: String(byName.created_at ?? ""),
              });
            }
          }
        } finally {
          db.close();
        }
      }

      const topologyDb = await openTopologyLabelsDb(topologyDbPath);
      if (topologyDb) {
        try {
          const sql = `SELECT part_name, file_path, datetime(created_at, 'localtime') AS created_at
            FROM parts
            WHERE ${buildSqlDateRangeWhere("created_at", reviewDate, includeToday, true)}
            ORDER BY datetime(created_at, 'localtime') DESC, id DESC
            LIMIT 500`;
          const result = topologyDb.exec(sql);
          if (result.length > 0 && result[0].values.length > 0) {
            for (const values of result[0].values) {
              const row = values as unknown[];
              const filePath = String(row[1] ?? "");
              if (!isOrderScopedAbsolutePath(filePath)) {
                continue;
              }
              const orderFolder = resolveOrderFolderFromAbsolutePath(filePath);
              if (!orderFolder) {
                continue;
              }
              newTopologyParts.push({
                partName: String(row[0] ?? ""),
                filePath,
                orderFolder,
                createdAt: String(row[2] ?? ""),
              });
            }
          }
        } finally {
          topologyDb.close();
        }
      }

      const todoDb = await openTodoTasksDb(todoDbPath);
      try {
        const allTasks = listTodoTasksFromDb(todoDb);
        for (const task of allTasks) {
          if (
            !task.completed &&
            task.createdAt >= todoWindowStartMs &&
            task.createdAt < todoEndMs
          ) {
            newTodoTasks.push(task);
          }
        }
      } finally {
        todoDb.close();
      }

      if (existsSync(bomWorkflowDbPath)) {
        const db = await openBomWorkflowDb(bomWorkflowDbPath);
        try {
          const sql = `SELECT e.excel_path, l.part_name, l.category_group, l.production_status, l.changed_at
            FROM bom_export_item_status_log l
            INNER JOIN bom_exports e ON e.id = l.export_id
            WHERE ${buildSqlDateRangeWhere("l.changed_at", reviewDate, includeToday)}
            ORDER BY l.changed_at DESC, l.id DESC
            LIMIT 500`;
          const result = db.exec(sql);
          if (result.length > 0 && result[0].values.length > 0) {
            for (const values of result[0].values) {
              const row = values as unknown[];
              const excelPath = String(row[0] ?? "").trim();
              const orderFolder = excelPath ? path.dirname(excelPath) : "";
              if (!orderFolder || !isOrderScopedAbsolutePath(orderFolder)) {
                continue;
              }
              newWorkflowStatusChanges.push({
                orderFolder,
                partName: String(row[1] ?? ""),
                categoryGroup: String(row[2] ?? ""),
                productionStatus: String(row[3] ?? ""),
                changedAt: String(row[4] ?? ""),
              });
            }
          }
        } finally {
          db.close();
        }
      }

      return {
        success: true,
        message: "ok",
        reviewDate,
        throughDate,
        reviewPeriodLabel,
        includeToday,
        newPartDrawingRows,
        newTopologyParts,
        newTodoTasks,
        newWorkflowStatusChanges,
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        reviewDate,
        throughDate,
        reviewPeriodLabel,
        includeToday,
        newPartDrawingRows,
        newTopologyParts,
        newTodoTasks,
        newWorkflowStatusChanges,
      };
    }
  },
);

ipcMain.handle("window:openDetached", (_e, payload: unknown) => {
  if (typeof payload === "string") {
    openDetachedWindow(payload);
    return;
  }
  const o =
    payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const tab = String(o.tab ?? "");
  const extraQuery: Record<string, string> = {};
  if (o.autoReview === true || o.autoReview === "1") {
    extraQuery.autoReview = "1";
  }
  openDetachedWindow(tab, extraQuery);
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

function cadPluginBridgePostUrl(): string {
  const raw = String(process.env.CAD_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8792").replace(/\/$/, "");
  return `${base}/`;
}

type EnsureBridgeModule = typeof import("../server/ensurePluginBridge.mjs");
let ensureBridgeMod: EnsureBridgeModule | null = null;

async function loadEnsureBridgeModule(): Promise<EnsureBridgeModule> {
  if (!ensureBridgeMod) {
    const modUrl = pathToFileURL(
      path.join(path.dirname(fileURLToPath(import.meta.url)), "../server/ensurePluginBridge.mjs"),
    ).href;
    ensureBridgeMod = await import(modUrl);
  }
  return ensureBridgeMod;
}

/** 避免每次 IPC 都 ping 8789（点选出图状态行会双倍 HTTP 往返） */
let swBridgeEnsureOkUntilMs = 0;
const SW_BRIDGE_ENSURE_TTL_MS = 30_000;

async function ensureSwBridgeForIpc(): Promise<{ ok: boolean; message?: string }> {
  if (process.platform !== "win32") return { ok: true };
  const now = Date.now();
  if (swBridgeEnsureOkUntilMs > now) {
    return { ok: true };
  }
  const mod = await loadEnsureBridgeModule();
  const result = await mod.ensureSwBridge({
    bridgeUrl: swPluginBridgePostUrl().replace(/\/$/, ""),
  });
  if (result.ok) {
    swBridgeEnsureOkUntilMs = now + SW_BRIDGE_ENSURE_TTL_MS;
  } else {
    swBridgeEnsureOkUntilMs = now + 2_000;
  }
  return result;
}

async function ensureCadBridgeForIpc(): Promise<{ ok: boolean; message?: string }> {
  if (process.platform !== "win32") return { ok: true };
  const mod = await loadEnsureBridgeModule();
  return mod.ensureCadBridge({
    bridgeUrl: cadPluginBridgePostUrl().replace(/\/$/, ""),
  });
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

ipcMain.handle("cad-bridge:request", async (_e, body: unknown) => {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "CAD 命令桥接仅在 Windows 上可用。",
    };
  }
  const ensured = await ensureCadBridgeForIpc();
  if (!ensured.ok) {
    return {
      success: false,
      message: ensured.message || "AutoCAD 桥不可用",
    };
  }
  const url = cadPluginBridgePostUrl();
  const payload = JSON.stringify(body ?? {});
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 180_000);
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
    const target = cadPluginBridgePostUrl();
    const msg =
      e instanceof Error
        ? e.name === "AbortError"
          ? `CAD 命令桥接超时（${target}）：请确认 AutoCAD 已启动且已 NETLOAD cad_plugin。`
          : `无法连接 ${target}：${e.message}。请 NETLOAD cad_plugin；若改端口请设 CAD_BRIDGE_URL。`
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

async function postSwPluginBridge(body: unknown): Promise<Record<string, unknown>> {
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
    swBridgeEnsureOkUntilMs = Date.now() + SW_BRIDGE_ENSURE_TTL_MS;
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
}

ipcMain.handle("sw-bridge:request", async (_e, body: unknown) => {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "SolidWorks 命令桥接仅在 Windows 上可用。",
    };
  }
  const now = Date.now();
  if (swBridgeEnsureOkUntilMs > now) {
    return postSwPluginBridge(body);
  }
  let data = await postSwPluginBridge(body);
  if (data.success !== false || !isSwBridgeConnectionError(data.message)) {
    return data;
  }
  const ensured = await ensureSwBridgeForIpc();
  if (!ensured.ok) {
    return {
      success: false,
      message: ensured.message || data.message || "SolidWorks 桥不可用",
    };
  }
  return postSwPluginBridge(body);
});

function isSwBridgeConnectionError(message: unknown): boolean {
  if (typeof message !== "string" || !message.trim()) return true;
  const m = message.toLowerCase();
  return (
    m.includes("econnrefused") ||
    m.includes("fetch failed") ||
    m.includes("network") ||
    m.includes("connect") ||
    m.includes("socket") ||
    m.includes("桥接超时")
  );
}
