import { app, BrowserWindow, ipcMain, dialog, shell, screen, Tray, Menu, nativeImage } from "electron";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const ROOT_TAB_IDS = [
  "chat",
  "workflow",
  "workflowHall",
  "partDrawing",
  "mateAnnotation",
  "topologyRegistry",
  "partVersionTree",
  "knowledgeGraph",
  "todoTask",
  "agentMemoryGraph",
  "imageVector",
  "orders",
  "swCommands",
  "pythonCommands",
  "caxaCommands",
  "pluginLog"
];
const ROOT_TAB_LABELS = {
  chat: "AI 对话",
  workflow: "流程管理",
  workflowHall: "流程大厅",
  partDrawing: "零件出图状态",
  mateAnnotation: "配合模板",
  topologyRegistry: "拓扑零件库",
  partVersionTree: "零件版本树",
  knowledgeGraph: "设计笔记图谱",
  todoTask: "待做任务",
  agentMemoryGraph: "Agent 记忆图谱",
  imageVector: "图片向量库",
  orders: "订单管理",
  swCommands: "SW 命令",
  pythonCommands: "Python 命令",
  caxaCommands: "CAXA 命令",
  pluginLog: "插件日志"
};
function isRootTab(value) {
  return ROOT_TAB_IDS.includes(value);
}
const __dirname$1 = path.dirname(fileURLToPath(import.meta.url));
process.env.APP_ROOT = path.join(__dirname$1, "..");
const RENDERER_DIST = path.join(process.env.APP_ROOT, "dist");
const VITE_DEV_SERVER_URL = process.env["VITE_DEV_SERVER_URL"];
const TRAY_FALLBACK_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
let mainWindow = null;
let tray = null;
let isQuitting = false;
function resolveTrayIcon() {
  const root = process.env.APP_ROOT ?? path.join(__dirname$1, "..");
  const icoCandidates = [
    path.join(root, "public", "favicon.ico"),
    path.join(root, "dist", "favicon.ico")
  ];
  const svgCandidates = process.platform === "win32" ? [] : [
    path.join(root, "public", "favicon.svg"),
    path.join(root, "dist", "favicon.svg")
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
    }
  }
  return nativeImage.createFromBuffer(Buffer.from(TRAY_FALLBACK_PNG_BASE64, "base64"));
}
function resolveWindowIconPath() {
  const root = process.env.APP_ROOT ?? path.join(__dirname$1, "..");
  const candidates = [
    path.join(root, "public", "favicon.ico"),
    path.join(root, "dist", "favicon.ico")
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      return p;
    }
  }
  return void 0;
}
function showMainWindow() {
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
function hideToTray() {
  const win = mainWindow;
  if (!win || win.isDestroyed()) {
    return;
  }
  win.hide();
  win.setSkipTaskbar(true);
}
function setupTray() {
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
        }
      }
    ])
  );
}
function destroyTray() {
  if (tray) {
    tray.destroy();
    tray = null;
  }
}
function resolveSafePath(requested) {
  const resolved = path.resolve(requested);
  return resolved;
}
async function ensureParentDir(filePath) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
}
const APP_CACHE_SUBDIR = "app-cache";
function appCacheFilePath(key) {
  const safe = key.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180) || "key";
  return path.join(app.getPath("userData"), APP_CACHE_SUBDIR, `${safe}.json`);
}
function attachWindowToTray(win) {
  win.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      hideToTray();
    }
  });
  if (process.platform !== "darwin") {
    win.on("minimize", () => {
      hideToTray();
    });
  }
}
function loadRendererInto(win, query) {
  if (VITE_DEV_SERVER_URL) {
    const u = new URL(VITE_DEV_SERVER_URL);
    for (const [k, v] of Object.entries(query)) {
      u.searchParams.set(k, v);
    }
    void win.loadURL(u.toString());
  } else {
    const indexPath = path.join(RENDERER_DIST, "index.html");
    const fileHref = pathToFileURL(indexPath).href;
    const u = new URL(fileHref);
    for (const [k, v] of Object.entries(query)) {
      u.searchParams.set(k, String(v));
    }
    void win.loadURL(u.toString());
  }
}
function createWindow() {
  const iconPath = resolveWindowIconPath();
  const win = new BrowserWindow({
    ...iconPath ? { icon: iconPath } : {},
    width: 580,
    height: 800,
    /** 主窗口始终在其他窗口之上（便于与 SolidWorks 等并排对照） */
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname$1, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  mainWindow = win;
  setupTray();
  attachWindowToTray(win);
  loadRendererInto(win, {});
  return win;
}
function openDetachedWindow(initialTab) {
  if (!isRootTab(initialTab)) {
    return;
  }
  const iconPath = resolveWindowIconPath();
  const win = new BrowserWindow({
    ...iconPath ? { icon: iconPath } : {},
    width: 640,
    height: 820,
    alwaysOnTop: true,
    title: `${ROOT_TAB_LABELS[initialTab]} · 工作项目助手`,
    webPreferences: {
      preload: path.join(__dirname$1, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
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
ipcMain.handle("fs:readText", async (_e, filePath) => {
  const p = resolveSafePath(String(filePath));
  return await fs.readFile(p, "utf8");
});
ipcMain.handle("fs:writeText", async (_e, filePath, content) => {
  const p = resolveSafePath(String(filePath));
  await ensureParentDir(p);
  await fs.writeFile(p, String(content), "utf8");
});
ipcMain.handle("fs:writeBinary", async (_e, filePath, base64) => {
  const p = resolveSafePath(String(filePath));
  await ensureParentDir(p);
  await fs.writeFile(p, Buffer.from(String(base64), "base64"));
});
const INVALID_WIN_DIR_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;
function sanitizeFsDirBaseMain(raw) {
  let s = String(raw ?? "").replace(INVALID_WIN_DIR_CHARS, "_").replace(/[. ]+$/g, "").trim();
  if (!s) s = "未命名";
  if (s.length > 180) s = s.slice(0, 180).trim() || "未命名";
  return s;
}
async function pathEntryKind(fullPath) {
  try {
    const st = await fs.stat(fullPath);
    return st.isDirectory() ? "dir" : "file";
  } catch (e) {
    if (e.code === "ENOENT") return "missing";
    throw e;
  }
}
function normPathKey(p) {
  return path.normalize(String(p)).replace(/\\/g, "/").toLowerCase();
}
ipcMain.handle(
  "fs:mkdirUniqueChild",
  async (_e, parentDir, baseName) => {
    const parent = resolveSafePath(String(parentDir ?? ""));
    const safe = sanitizeFsDirBaseMain(String(baseName ?? ""));
    try {
      await fs.mkdir(parent, { recursive: true });
    } catch (e) {
      return {
        ok: false,
        error: `无法创建或访问父目录：${e instanceof Error ? e.message : String(e)}`
      };
    }
    for (let counter = 0; counter < 500; counter++) {
      const label = counter === 0 ? safe : `${safe} (${counter + 1})`;
      const candidate = path.join(parent, label);
      const kind = await pathEntryKind(candidate);
      if (kind === "missing") {
        try {
          await fs.mkdir(candidate, { recursive: true });
          return { ok: true, path: candidate };
        } catch (e) {
          return {
            ok: false,
            error: `创建文件夹失败：${e instanceof Error ? e.message : String(e)}`
          };
        }
      }
      if (kind === "file") {
        continue;
      }
    }
    return { ok: false, error: "无法生成唯一文件夹名（重试次数过多）" };
  }
);
ipcMain.handle("path:join", (_e, segments) => {
  const arr = Array.isArray(segments) ? segments : [];
  if (!arr.length) return "";
  return path.join(...arr.map((x) => String(x ?? "")));
});
ipcMain.handle(
  "fs:renameOrderDirectory",
  async (_e, oldPathRaw, newOrderNameRaw) => {
    const oldPath = resolveSafePath(String(oldPathRaw ?? ""));
    const safeBase = sanitizeFsDirBaseMain(String(newOrderNameRaw ?? ""));
    let st;
    try {
      st = await fs.stat(oldPath);
    } catch {
      return { ok: false, error: "原订单文件夹不存在或无法访问" };
    }
    if (!st.isDirectory()) {
      return { ok: false, error: "原路径不是文件夹" };
    }
    const parent = path.dirname(oldPath);
    const normalizedOldKey = normPathKey(oldPath);
    for (let counter = 0; counter < 500; counter++) {
      const label = counter === 0 ? safeBase : `${safeBase} (${counter + 1})`;
      const candidate = path.join(parent, label);
      if (normPathKey(candidate) === normalizedOldKey) {
        return { ok: true, path: oldPath };
      }
      const kind = await pathEntryKind(candidate);
      if (kind === "missing") {
        try {
          await fs.rename(oldPath, candidate);
          return { ok: true, path: candidate };
        } catch (e) {
          return {
            ok: false,
            error: `重命名失败：${e instanceof Error ? e.message : String(e)}`
          };
        }
      }
      if (kind === "file") {
        continue;
      }
    }
    return { ok: false, error: "目标文件夹名均被占用，无法重命名" };
  }
);
ipcMain.handle("dialog:openFile", async (_e, options) => {
  const res = await dialog.showOpenDialog({
    properties: ["openFile"],
    ...options
  });
  if (res.canceled || !res.filePaths[0]) return null;
  return res.filePaths[0];
});
ipcMain.handle("dialog:openFiles", async (_e, options) => {
  const res = await dialog.showOpenDialog({
    properties: ["openFile", "multiSelections"],
    ...options
  });
  if (res.canceled) return [];
  return res.filePaths;
});
ipcMain.handle("dialog:openDirectory", async (_e, options) => {
  const res = await dialog.showOpenDialog({
    properties: ["openDirectory"],
    ...options
  });
  if (res.canceled || !res.filePaths[0]) return null;
  return res.filePaths[0];
});
ipcMain.handle("dialog:saveFile", async (_e, options) => {
  const res = await dialog.showSaveDialog(
    options
  );
  if (res.canceled || !res.filePath) return null;
  return res.filePath;
});
ipcMain.handle("app:getPath", (_e, name) => {
  return app.getPath(name);
});
ipcMain.handle("shell:openPath", async (_e, targetPath) => {
  const err = await shell.openPath(resolveSafePath(String(targetPath)));
  return err || null;
});
ipcMain.handle("shell:showItemInFolder", (_e, fullPath) => {
  shell.showItemInFolder(resolveSafePath(String(fullPath)));
});
ipcMain.handle("app-cache:read", async (_e, key) => {
  const filePath = appCacheFilePath(String(key));
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") {
      return null;
    }
    throw e;
  }
});
ipcMain.handle("app-cache:write", async (_e, key, content) => {
  const filePath = appCacheFilePath(String(key));
  await ensureParentDir(filePath);
  await fs.writeFile(filePath, String(content), "utf8");
});
ipcMain.handle("app-cache:remove", async (_e, key) => {
  const filePath = appCacheFilePath(String(key));
  try {
    await fs.unlink(filePath);
  } catch (e) {
    if (e.code !== "ENOENT") {
      throw e;
    }
  }
});
const WORKFLOW_ORDER_IMAGES_SUBDIR = path.join(
  APP_CACHE_SUBDIR,
  "workflow-order-images"
);
function workflowOrderImagesDir() {
  return path.join(app.getPath("userData"), WORKFLOW_ORDER_IMAGES_SUBDIR);
}
function workflowMimeToExt(mime) {
  const m = String(mime).toLowerCase();
  if (m === "image/jpeg" || m === "image/jpg") return "jpg";
  if (m === "image/png") return "png";
  if (m === "image/gif") return "gif";
  if (m === "image/webp") return "webp";
  if (m === "image/bmp") return "bmp";
  return "img";
}
function workflowExtToMime(ext) {
  const e = ext.toLowerCase();
  if (e === "jpg" || e === "jpeg") return "image/jpeg";
  if (e === "png") return "image/png";
  if (e === "gif") return "image/gif";
  if (e === "webp") return "image/webp";
  if (e === "bmp") return "image/bmp";
  return "application/octet-stream";
}
async function resolveWorkflowImagePath(idRaw) {
  const id = String(idRaw).replace(/^disk:/, "").trim();
  if (!/^woi_[a-f0-9-]+$/i.test(id)) {
    return null;
  }
  const dir = workflowOrderImagesDir();
  let entries;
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
  async (_e, base64, mimeType) => {
    const id = `woi_${randomUUID()}`;
    const ext = workflowMimeToExt(String(mimeType ?? "image/png"));
    const dir = workflowOrderImagesDir();
    await fs.mkdir(dir, { recursive: true });
    const filePath = path.join(dir, `${id}.${ext}`);
    await fs.writeFile(filePath, Buffer.from(String(base64 ?? ""), "base64"));
    return id;
  }
);
ipcMain.handle("workflow-order-image:delete", async (_e, idRaw) => {
  const p = await resolveWorkflowImagePath(String(idRaw ?? ""));
  if (!p) return;
  try {
    await fs.unlink(p);
  } catch (e) {
    if (e.code !== "ENOENT") {
      throw e;
    }
  }
});
ipcMain.handle("workflow-order-image:read", async (_e, idRaw) => {
  const p = await resolveWorkflowImagePath(String(idRaw ?? ""));
  if (!p) return null;
  const buf = await fs.readFile(p);
  const ext = path.extname(p).replace(/^\./, "");
  return {
    mime: workflowExtToMime(ext),
    base64: buf.toString("base64")
  };
});
ipcMain.handle("workflow-order-image:openFullscreen", async (_e, idRaw) => {
  const absPath = await resolveWorkflowImagePath(String(idRaw ?? ""));
  if (!absPath) return;
  const fileUrl = pathToFileURL(absPath).href;
  const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>图片预览</title><style>html,body{margin:0;width:100%;height:100%;overflow:auto;background:#0a0a0a;display:flex;align-items:center;justify-content:center;box-sizing:border-box;}img{max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain;}</style></head><body><img src="${fileUrl.replace(/"/g, "&quot;")}" alt=""/></body></html>`;
  const tmpHtml = path.join(
    app.getPath("temp"),
    `wf-img-view-${Date.now()}.html`
  );
  await fs.writeFile(tmpHtml, html, "utf8");
  const iconPath = resolveWindowIconPath();
  const { width: sw, height: sh } = screen.getPrimaryDisplay().workAreaSize;
  const bw = Math.min(Math.floor(sw * 0.92), 1680);
  const bh = Math.min(Math.floor(sh * 0.88), 1240);
  const win = new BrowserWindow({
    ...iconPath ? { icon: iconPath } : {},
    width: bw,
    height: bh,
    center: true,
    backgroundColor: "#0a0a0a",
    autoHideMenuBar: true,
    show: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.loadFile(tmpHtml);
  win.on("closed", () => {
    void fs.unlink(tmpHtml).catch(() => {
    });
  });
});
function swPluginBridgePostUrl() {
  const raw = String(process.env.SW_PLUGIN_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8789").replace(/\/$/, "");
  return `${base}/`;
}
function swPluginHttpBase() {
  return swPluginBridgePostUrl().replace(/\/$/, "");
}
ipcMain.handle("window:openDetached", (_e, tab) => {
  openDetachedWindow(String(tab ?? ""));
});
ipcMain.handle("sw-toolbar:drain", async () => {
  if (process.platform !== "win32") {
    return [];
  }
  const url = `${swPluginHttpBase()}/api/sw-command-drain`;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 15e3);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: ac.signal
    });
    if (!res.ok) {
      return [];
    }
    const data = await res.json();
    return Array.isArray(data.names) ? data.names.map((x) => String(x)) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(t);
  }
});
function ptoolsBridgePostUrl() {
  const raw = String(process.env.PTOOLS_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8790").replace(/\/$/, "");
  return `${base}/`;
}
function caxaPluginBridgePostUrl() {
  const raw = String(process.env.CAXA_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8791").replace(/\/$/, "");
  return `${base}/`;
}
ipcMain.handle("caxa-bridge:request", async (_e, body) => {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "CAXA 命令桥接仅在 Windows 上可用。"
    };
  }
  const url = caxaPluginBridgePostUrl();
  const payload = JSON.stringify(body ?? {});
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 12e4);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(payload, "utf8"))
      },
      body: payload,
      signal: ac.signal
    });
    const data = await res.json();
    if (!res.ok) {
      const msg = typeof data.message === "string" && data.message ? data.message : `HTTP ${res.status}`;
      return { success: false, message: msg };
    }
    return data;
  } catch (e) {
    const target = caxaPluginBridgePostUrl();
    const msg = e instanceof Error ? e.name === "AbortError" ? `CAXA 命令桥接超时（${target}）：请确认 CAXA 已启动且已 CRXLOAD mycaxa.crx，并在 CAXA 命令行执行 BridgeStatus。` : `无法连接 ${target}：${e.message}。请 CRXLOAD 最新 mycaxa.crx；若改端口请设 CAXA_BRIDGE_URL。` : String(e);
    return { success: false, message: msg };
  } finally {
    clearTimeout(t);
  }
});
ipcMain.handle("ptools-bridge:request", async (_e, body) => {
  const url = ptoolsBridgePostUrl();
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 6e5);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: ac.signal
    });
    const data = await res.json();
    if (!res.ok) {
      const msg = typeof data.message === "string" && data.message ? data.message : `HTTP ${res.status}`;
      return { success: false, message: msg };
    }
    return data;
  } catch (e) {
    const msg = e instanceof Error ? e.name === "AbortError" ? "ptools 命令桥接超时：请确认已运行 python -m ptools.command_bridge_server。" : e.message : String(e);
    return { success: false, message: msg };
  } finally {
    clearTimeout(t);
  }
});
ipcMain.handle("sw-bridge:request", async (_e, body) => {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "SolidWorks 命令桥接仅在 Windows 上可用。"
    };
  }
  const url = swPluginBridgePostUrl();
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 12e4);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: ac.signal
    });
    const data = await res.json();
    if (!res.ok) {
      const msg = typeof data.message === "string" && data.message ? data.message : `HTTP ${res.status}`;
      return { success: false, message: msg };
    }
    return data;
  } catch (e) {
    const msg = e instanceof Error ? e.name === "AbortError" ? "SolidWorks 命令桥接超时：请确认 SolidWorks 已启动且本仓库插件已加载。" : e.message : String(e);
    return { success: false, message: msg };
  } finally {
    clearTimeout(t);
  }
});
