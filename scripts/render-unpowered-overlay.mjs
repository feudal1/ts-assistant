import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
const root = 'C:/code/code/_tmp_sw_test/sheet-probe/';
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1600, height: 860, show: false, webPreferences: { offscreen: true, sandbox: false, contextIsolation: true, preload: 'C:/code/code/my_typescript/scripts/render-unpowered-overlay-preload.cjs' } });
  await win.loadURL('about:blank');
  const sw = JSON.parse(fs.readFileSync(root + '无动力滚筒支撑板-sw-mesh.json', 'utf8'));
  const f3d = JSON.parse(fs.readFileSync(root + '无动力滚筒支撑板-f3d-mesh.json', 'utf8'));
  const png = await win.webContents.executeJavaScript(`window.renderOverlay(${JSON.stringify(sw)}, ${JSON.stringify(f3d)})`);
  fs.writeFileSync(root + 'overlay-check.png', Buffer.from(png, 'base64'));
  app.exit(0);
}).catch(e => { console.error(e); app.exit(1); });
