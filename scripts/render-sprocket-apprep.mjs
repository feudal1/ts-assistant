import pkg from 'electron';
const { app, BrowserWindow } = pkg;
import fs from 'node:fs';
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 540, height: 540, show: false, webPreferences: { offscreen: true, sandbox: false, contextIsolation: true, preload: 'C:/code/code/my_typescript/scripts/render-sprocket-apprep-preload.cjs' } });
  await win.loadURL('about:blank');
  const mesh = JSON.parse(fs.readFileSync(process.argv[2] ?? 'C:/code/code/_tmp_sw_test/sprocket-f3d-mesh.json', 'utf8'));
  const pngs = await win.webContents.executeJavaScript(`window.renderAppReplica(${JSON.stringify(mesh)})`);
  const names = process.argv[3] ? [process.argv[3] + '-iso', process.argv[3] + '-front'] : ['apprep-iso', 'apprep-front'];
  pngs.forEach((p, i) => fs.writeFileSync(`C:/code/code/_tmp_sw_test/${names[i]}.png`, Buffer.from(p, 'base64')));
  console.log('rendered', names.join(', '));
  app.exit(0);
}).catch(e => { console.error(e); app.exit(1); });
