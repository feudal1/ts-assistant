// 无动力滚筒310总长328：SW 旋转1 + 圆角1 + 两端 M6 孔向导 → f3d 单个 revolve（子午面绕 +X）
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { bodyGeometry } from "../src/feudal3dNative.ts";
import { idleRoller } from "./tmp-overrides.ts";
import * as THREE from "three";

const PROJECT = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";
const KEY = "C:\\工作\\流水线全部打包\\流水线全部打包\\无动力滚筒310总长328.SLDPRT|默认";
const SW_VOLUME = 609587.5636311575;

const body = idleRoller(328, 310);

function volumeOf(g: THREE.BufferGeometry) {
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const idx = g.getIndex();
  let v = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const n = idx ? idx.count : p.count;
  for (let i = 0; i < n; i += 3) {
    const i0 = idx ? idx.getX(i) : i, i1 = idx ? idx.getX(i + 1) : i + 1, i2 = idx ? idx.getX(i + 2) : i + 2;
    a.fromBufferAttribute(p, i0); b.fromBufferAttribute(p, i1); c.fromBufferAttribute(p, i2);
    v += a.dot(b.clone().cross(c)) / 6;
  }
  return v;
}

const g = bodyGeometry(body);
const vol = volumeOf(g);
const bb = g.boundingBox ?? (g.computeBoundingBox(), g.boundingBox!);
const pos = g.getAttribute("position") as THREE.BufferAttribute;
const idx = g.getIndex()!;
const mesh = { pos: Array.from(pos.array), idx: Array.from(idx.array) };
const err = (vol / SW_VOLUME - 1) * 100;
console.log(`自检: 体积 ${vol.toFixed(1)} vs SW ${SW_VOLUME.toFixed(1)} (差 ${err.toFixed(3)}%)`);
console.log(`bbox x[${bb.min.x.toFixed(2)},${bb.max.x.toFixed(2)}] y[${bb.min.y.toFixed(2)},${bb.max.y.toFixed(2)}] z[${bb.min.z.toFixed(2)},${bb.max.z.toFixed(2)}] 顶点 ${pos.count} 轮廓 ${body.profile.length}`);
if (Math.abs(vol / SW_VOLUME - 1) > 0.002) throw new Error("体积偏差超 0.2%，中止写入");
g.dispose();

const doc = JSON.parse(readFileSync(PROJECT, "utf8"));
if (!doc.parts[KEY]) throw new Error("找不到目标零件 key");
const stamp = Date.now();
copyFileSync(PROJECT, PROJECT.replace(/\.f3d\.json$/, `.f3d.json.bak-idle-roller-${stamp}`));
doc.parts[KEY] = { bodies: 1, nativeBodies: [body] };
writeFileSync(PROJECT, JSON.stringify(doc));
writeFileSync("C:/code/code/_tmp_sw_test/idle-roller-f3d-mesh.json", JSON.stringify(mesh));
console.log(`已写入工程（备份 bak-idle-roller-${stamp}），revolve 1`);
