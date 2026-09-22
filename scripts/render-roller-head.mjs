import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1800, height: 1040, show: false, webPreferences: { offscreen: true, sandbox: false, contextIsolation: true, preload: 'C:/code/code/my_typescript/scripts/render-roller-head-preload.cjs' } });
  await win.loadURL('about:blank');
  const mesh = JSON.parse(fs.readFileSync('C:/code/code/_tmp_sw_test/roller328-f3d-mesh.json', 'utf8'));
  const png = await win.webContents.executeJavaScript(`window.renderRollerHead(${JSON.stringify(mesh)})`);
  fs.writeFileSync('C:/code/code/_tmp_sw_test/roller328-f3d-preview.png', Buffer.from(png, 'base64'));
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
