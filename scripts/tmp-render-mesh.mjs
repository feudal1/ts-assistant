// 零件面网格离屏渲染：npx electron scripts/tmp-render-mesh.mjs <facesJson> <outPng> [bodyName关键字]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain } from "electron";

const [inJson, outPng, bodyKw = ""] = process.argv.slice(2);
const WIDTH = 1500, HEIGHT = 1100;
const scriptDir = path.dirname(fileURLToPath(import.meta.url));

app.whenReady().then(async () => {
  const data = JSON.parse(fs.readFileSync(inJson, "utf8"));
  const bodies = new Map();
  for (const row of data.rows ?? []) {
    if (!row.meshVertices?.length || !row.meshIndices?.length) continue;
    const bn = row.bodyFullName || row.bodyName || "?";
    if (bodyKw && !bn.includes(bodyKw)) continue;
    if (!bodies.has(bn)) bodies.set(bn, []);
    bodies.get(bn).push(row);
  }
  const payload = [...bodies.entries()].map(([bn, rows], bi) => {
    const pos = [], idx = [], base = new Map();
    rows.forEach((r, ri) => {
      const remap = r.meshVertices.map((_, vi) => {
        const key = `${bi}:${ri}:${vi}`;
        if (!base.has(key)) { base.set(key, pos.length / 3); pos.push(...r.meshVertices[vi]); }
        return base.get(key);
      });
      for (let k = 0; k + 2 < r.meshIndices.length; k += 3) idx.push(remap[r.meshIndices[k]], remap[r.meshIndices[k + 1]], remap[r.meshIndices[k + 2]]);
    });
    return { name: bn, pos, idx, color: [0.72, 0.77, 0.83] };
  });
  for (const b of payload) {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < b.pos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], b.pos[i + k]); mx[k] = Math.max(mx[k], b.pos[i + k]); }
    console.log(b.name, "verts", b.pos.length / 3, "tris", b.idx.length / 3, "bbox", b.pos.length ? mx.map((v, k) => (v - mn[k]).toFixed(1)).join("x") : "-");
  }
  // 包围盒（米）+ 相机参数在页面内算
  const win = new BrowserWindow({ width: WIDTH, height: HEIGHT, show: false, webPreferences: { offscreen: true, nodeIntegration: false, contextIsolation: true, sandbox: false, preload: path.join(scriptDir, "tmp-render-preload.cjs") } });
  win.webContents.on("console-message", (e, level, msg) => console.log("[renderer]", msg));
  await win.loadURL("about:blank");
  const png = await win.webContents.executeJavaScript(`render(${JSON.stringify(payload)})`, true);
  fs.writeFileSync(outPng, Buffer.from(png, "base64"));
  console.log("saved", outPng);
  app.exit(0);
}).catch(e => { console.error(e); app.exit(1); });
ipcMain.handle("noop", () => {});
