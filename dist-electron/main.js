import { app as c, BrowserWindow as g, ipcMain as r, dialog as p, shell as E, Tray as O, Menu as I, nativeImage as S } from "electron";
import { existsSync as b } from "node:fs";
import d from "node:fs/promises";
import i from "node:path";
import { fileURLToPath as F } from "node:url";
const u = i.dirname(F(import.meta.url));
process.env.APP_ROOT = i.join(u, "..");
const k = i.join(process.env.APP_ROOT, "dist"), _ = process.env.VITE_DEV_SERVER_URL, B = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
let m = null, l = null, y = !1;
function W() {
  const e = process.env.APP_ROOT ?? i.join(u, ".."), t = [
    i.join(e, "public", "favicon.ico"),
    i.join(e, "dist", "favicon.ico")
  ], n = process.platform === "win32" ? [] : [
    i.join(e, "public", "favicon.svg"),
    i.join(e, "dist", "favicon.svg")
  ];
  for (const o of [...t, ...n])
    if (b(o))
      try {
        let a = S.createFromPath(o);
        if (a.isEmpty())
          continue;
        if (process.platform === "win32") {
          const { width: s, height: f } = a.getSize();
          (s > 32 || f > 32) && (a = a.resize({ width: 16, height: 16 }));
        }
        return a;
      } catch {
      }
  return S.createFromBuffer(Buffer.from(B, "base64"));
}
function R() {
  const e = process.env.APP_ROOT ?? i.join(u, ".."), t = [
    i.join(e, "public", "favicon.ico"),
    i.join(e, "dist", "favicon.ico")
  ];
  for (const n of t)
    if (b(n))
      return n;
}
function w() {
  const e = m;
  !e || e.isDestroyed() || (e.show(), e.setSkipTaskbar(!1), e.isMinimized() && e.restore(), e.focus());
}
function T() {
  const e = m;
  !e || e.isDestroyed() || (e.hide(), e.setSkipTaskbar(!0));
}
function C() {
  if (l)
    return;
  const e = W();
  l = new O(e), l.setToolTip(c.name || "应用"), l.on("click", () => {
    w();
  }), l.setContextMenu(
    I.buildFromTemplate([
      { label: "显示主窗口", click: () => w() },
      { type: "separator" },
      {
        label: "退出",
        click: () => {
          y = !0, c.quit();
        }
      }
    ])
  );
}
function U() {
  l && (l.destroy(), l = null);
}
function h(e) {
  return i.resolve(e);
}
async function A(e) {
  await d.mkdir(i.dirname(e), { recursive: !0 });
}
const N = "app-cache";
function P(e) {
  const t = e.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180) || "key";
  return i.join(c.getPath("userData"), N, `${t}.json`);
}
function x(e) {
  e.on("close", (t) => {
    y || (t.preventDefault(), T());
  }), process.platform !== "darwin" && e.on("minimize", () => {
    T();
  });
}
const L = /* @__PURE__ */ new Set(["swCommands"]);
function D(e, t) {
  if (_) {
    const n = new URL(_);
    for (const [o, a] of Object.entries(t))
      n.searchParams.set(o, a);
    e.loadURL(n.toString());
  } else
    e.loadFile(i.join(k, "index.html"), { query: t });
}
function v() {
  const e = R(), t = new g({
    ...e ? { icon: e } : {},
    width: 580,
    height: 800,
    /** 主窗口始终在其他窗口之上（便于与 SolidWorks 等并排对照） */
    alwaysOnTop: !0,
    webPreferences: {
      preload: i.join(u, "preload.cjs"),
      contextIsolation: !0,
      nodeIntegration: !1,
      sandbox: !1
    }
  });
  return m = t, C(), x(t), D(t, {}), t;
}
function V(e) {
  if (!L.has(e))
    return;
  const t = R(), n = new g({
    ...t ? { icon: t } : {},
    width: 640,
    height: 820,
    alwaysOnTop: !0,
    title: "SW 命令",
    webPreferences: {
      preload: i.join(u, "preload.cjs"),
      contextIsolation: !0,
      nodeIntegration: !1,
      sandbox: !1
    }
  });
  D(n, { initialTab: e, detached: "1" });
}
c.whenReady().then(() => {
  v(), c.on("activate", () => {
    g.getAllWindows().length === 0 ? v() : w();
  });
});
c.on("window-all-closed", () => {
  process.platform !== "darwin" && c.quit();
});
c.on("before-quit", () => {
  y = !0;
});
c.on("will-quit", () => {
  U();
});
r.handle("fs:readText", async (e, t) => {
  const n = h(String(t));
  return await d.readFile(n, "utf8");
});
r.handle("fs:writeText", async (e, t, n) => {
  const o = h(String(t));
  await A(o), await d.writeFile(o, String(n), "utf8");
});
r.handle("fs:writeBinary", async (e, t, n) => {
  const o = h(String(t));
  await A(o), await d.writeFile(o, Buffer.from(String(n), "base64"));
});
r.handle("dialog:openFile", async (e, t) => {
  const n = await p.showOpenDialog({
    properties: ["openFile"],
    ...t
  });
  return n.canceled || !n.filePaths[0] ? null : n.filePaths[0];
});
r.handle("dialog:openFiles", async (e, t) => {
  const n = await p.showOpenDialog({
    properties: ["openFile", "multiSelections"],
    ...t
  });
  return n.canceled ? [] : n.filePaths;
});
r.handle("dialog:openDirectory", async (e, t) => {
  const n = await p.showOpenDialog({
    properties: ["openDirectory"],
    ...t
  });
  return n.canceled || !n.filePaths[0] ? null : n.filePaths[0];
});
r.handle("dialog:saveFile", async (e, t) => {
  const n = await p.showSaveDialog(
    t
  );
  return n.canceled || !n.filePath ? null : n.filePath;
});
r.handle("app:getPath", (e, t) => c.getPath(t));
r.handle("shell:openPath", async (e, t) => await E.openPath(h(String(t))) || null);
r.handle("shell:showItemInFolder", (e, t) => {
  E.showItemInFolder(h(String(t)));
});
r.handle("app-cache:read", async (e, t) => {
  const n = P(String(t));
  try {
    return await d.readFile(n, "utf8");
  } catch (o) {
    if (o.code === "ENOENT")
      return null;
    throw o;
  }
});
r.handle("app-cache:write", async (e, t, n) => {
  const o = P(String(t));
  await A(o), await d.writeFile(o, String(n), "utf8");
});
r.handle("app-cache:remove", async (e, t) => {
  const n = P(String(t));
  try {
    await d.unlink(n);
  } catch (o) {
    if (o.code !== "ENOENT")
      throw o;
  }
});
function j() {
  return `${(String(process.env.SW_PLUGIN_BRIDGE_URL ?? "").trim() || "http://127.0.0.1:8789").replace(/\/$/, "")}/`;
}
function $() {
  return j().replace(/\/$/, "");
}
r.handle("window:openDetached", (e, t) => {
  V(String(t ?? ""));
});
r.handle("sw-toolbar:drain", async () => {
  if (process.platform !== "win32")
    return [];
  const e = `${$()}/api/sw-command-drain`, t = new AbortController(), n = setTimeout(() => t.abort(), 15e3);
  try {
    const o = await fetch(e, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: t.signal
    });
    if (!o.ok)
      return [];
    const a = await o.json();
    return Array.isArray(a.names) ? a.names.map((s) => String(s)) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(n);
  }
});
r.handle("sw-bridge:request", async (e, t) => {
  if (process.platform !== "win32")
    return {
      success: !1,
      message: "SolidWorks 命令桥接仅在 Windows 上可用。"
    };
  const n = j(), o = new AbortController(), a = setTimeout(() => o.abort(), 12e4);
  try {
    const s = await fetch(n, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(t ?? {}),
      signal: o.signal
    }), f = await s.json();
    return s.ok ? f : { success: !1, message: typeof f.message == "string" && f.message ? f.message : `HTTP ${s.status}` };
  } catch (s) {
    return { success: !1, message: s instanceof Error ? s.name === "AbortError" ? "SolidWorks 命令桥接超时：请确认 SolidWorks 已启动且本仓库插件已加载。" : s.message : String(s) };
  } finally {
    clearTimeout(a);
  }
});
