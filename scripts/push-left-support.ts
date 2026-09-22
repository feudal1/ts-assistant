import {readFileSync, writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const name='左滚筒支撑架1050';
const projectPath='C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json';
const project=JSON.parse(readFileSync(projectPath,'utf8'));
const key=Object.keys(project.parts).find(k=>k.split('|')[0].replaceAll('\\','/').split('/').at(-1)===name+'.SLDPRT')!;
assert.ok(key);
const sheet=project.parts[key].sheet;
assert.equal(sheet.flanges.length,14,'2 主法兰 + 2 返回边 + 10 边耳');
assert.equal(sheet.holes.length,10);
// 单件文档（钣金编辑页用，与右件同构）
const doc={v:1,savedAt:Date.now(),workspace:'sheet',partName:name,thickness:sheet.thickness,kFactor:sheet.kFactor,bendAngle:90,flangeLength:30.5,innerRadius:2,sheetFlat:false,dir:sheet.dir,sheet};
writeFileSync(`C:/my_data/feudal3d_projects/${name}.f3d.json`,JSON.stringify(doc,null,2));
console.log('standalone doc written');
// 推送整工程快照进应用（装配页 IndexedDB 以此更新）
const res=await fetch('http://127.0.0.1:5173/api/feudal3d-assembly-open',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({snapshot:project})});
console.log('assembly-open push:',res.status,(await res.text()).slice(0,200));
