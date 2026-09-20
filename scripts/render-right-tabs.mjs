import {app,BrowserWindow} from 'electron';
import fs from 'node:fs';
const root='C:/code/code/_tmp_sw_test/sheet-probe/';
app.whenReady().then(async()=>{
const win=new BrowserWindow({width:1400,height:700,show:false,webPreferences:{offscreen:true,sandbox:false,contextIsolation:true,preload:'C:/code/code/my_typescript/scripts/render-right-tabs-preload.cjs'}});
await win.loadURL('about:blank');
const meshes=['right-support-reference-mesh.json','right-support-completed-mesh.json'].map(f=>JSON.parse(fs.readFileSync(root+f,'utf8')));
const png=await win.webContents.executeJavaScript(`window.renderTabs(${JSON.stringify(meshes)})`);
fs.writeFileSync(root+'right-tabs-comparison.png',Buffer.from(png,'base64'));
app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
