import { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeImage } from "electron";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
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
const DETACHED_WINDOW_TABS = /* @__PURE__ */ new Set(["swCommands"]);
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
  if (!DETACHED_WINDOW_TABS.has(initialTab)) {
    return;
  }
  const iconPath = resolveWindowIconPath();
  const win = new BrowserWindow({
    ...iconPath ? { icon: iconPath } : {},
    width: 640,
    height: 820,
    alwaysOnTop: true,
    title: "SW 命令",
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
