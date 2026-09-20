import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { buildSheetGeometry, sheetSpecToSheetPart } from '../src/feudal3dSheet.ts';
const name = '右滚筒支撑架1050';
const api = 'http://127.0.0.1:8787';
const {document: doc} = await (await fetch(`${api}/api/feudal3d-document`)).json();
assert.equal(doc.partName, name, 'Refuse to replace another active part');
const spec = structuredClone(doc.sheet);
assert.equal(spec.flanges.length, 4);
// STEP reference: upper planar strips y=30..40.25, z=34.5..37.25.
for (const id of [4, 5]) {
  const f = spec.flanges.find((f: any) => f.id === id);
  assert.equal(f.parentId, id - 2);
  Object.assign(f, { angleDeg: 90, length: 10.25, radius: 2, reverse: false });
}
const {geometry, edges} = buildSheetGeometry(sheetSpecToSheetPart(spec));
geometry.computeBoundingBox();
const box = geometry.boundingBox!;
assert.ok(Math.abs(box.max.z - 37.25) < 0.001);
assert.ok(Math.abs(box.min.z + 2.75) < 0.001);
assert.ok(Math.abs(box.min.y + 45) < 0.001 && Math.abs(box.max.y - 45) < 0.001);
for (const id of [4,5]) {
  const edge = edges.find(e => e.regionId === id && e.edgeIndex === 2)!;
  assert.ok(edge);
  assert.ok(Math.abs(Math.abs(edge.a.y) - 30) < 0.001);
  assert.ok(Math.abs(edge.a.z - 37.25) < 0.001);
}
const projectPath = 'C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json';
const project = JSON.parse(readFileSync(projectPath,'utf8'));
const keys = Object.keys(project.parts).filter(k => k.split('|')[0].replaceAll('\\','/').split('/').at(-1) === `${name}.SLDPRT`);
assert.equal(keys.length, 1);
const key = keys[0];
assert.ok(project.parts[key].sheet);
const otherParts = JSON.stringify(Object.fromEntries(Object.entries(project.parts).filter(([k]) => k !== key)));
const stamp = Date.now();
copyFileSync(projectPath, `${projectPath}.bak-right-support-${stamp}`);
writeFileSync(`C:/my_data/feudal3d_projects/${name}.before-${stamp}.json`,JSON.stringify(doc,null,2));
project.parts[key].sheet = {...project.parts[key].sheet, flanges: spec.flanges};
assert.equal(JSON.stringify(Object.fromEntries(Object.entries(project.parts).filter(([k]) => k !== key))),otherParts);
writeFileSync(projectPath,JSON.stringify(project));
doc.sheet = spec;
doc.savedAt = Date.now();
writeFileSync(`C:/my_data/feudal3d_projects/${name}.f3d.json`,JSON.stringify(doc,null,2));
for (const [route,body,method] of [
  ['/api/feudal3d-document',{document:doc},'PUT'],
  ['/api/feudal3d-view',{command:'reloadLast'},'POST'],
] as const) {
  const response = await fetch(api+route,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.ok(response.ok);
  console.log(route,await response.text());
}
console.log('Verified: 90-degree returns, 10.25 mm straight length, lip y=±30 / z=37.25; other parts unchanged.');
