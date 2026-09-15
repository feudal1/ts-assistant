import * as THREE from "three";
import { reverseFitPart } from "../src/feudal3dReverse";

function report(name: string, g: THREE.BufferGeometry) {
  const { features, report } = reverseFitPart({ name, geometry: g });
  console.log(`\n== ${name} ==`);
  console.log(`  三角形 ${report.triangles} · 网格体积 ${report.meshVolumeMm3.toFixed(0)}mm³ · 特征体积 ${report.fittedVolumeMm3.toFixed(0)}mm³ · 体积比 ${report.volumeRatio.toFixed(3)}`);
  console.log(`  弯面占比 ${(report.curvedAreaRatio * 100).toFixed(1)}% · 体素 ${report.voxelMm.toFixed(2)}mm`);
  for (const f of features.slice(0, 8)) {
    if (f.type === "box") console.log(`  [盒] ${f.name} min(${f.min.map(v => v.toFixed(1))}) max(${f.max.map(v => v.toFixed(1))})`);
    else console.log(`  [圆柱] ${f.name} o(${f.o.map(v => v.toFixed(1))}) n(${f.n.map(v => v.toFixed(0))}) dia ${f.dia.toFixed(2)} depth ${f.depth.toFixed(2)}`);
  }
  if (features.length > 8) console.log(`  …共 ${features.length} 个特征`);
  if (report.notes.length) console.log(`  备注: ${report.notes.join("；")}`);
  return { features, report };
}

let failed = 0;
const expect = (cond: boolean, msg: string) => { if (!cond) { failed++; console.error(`  ✗ FAIL: ${msg}`); } else console.log(`  ✓ ${msg}`); };

// 1) 纯盒 60×40×20
{
  const g = new THREE.BoxGeometry(60, 40, 20);
  const r = report("纯盒60x40x20", g);
  const v = r.features.reduce((s, f) => s + (f.type === "box" ? (f.max[0]-f.min[0])*(f.max[1]-f.min[1])*(f.max[2]-f.min[2]) : 0), 0);
  expect(r.features.every(f => f.type === "box"), "纯盒只出盒特征");
  expect(Math.abs(v - 48000) / 48000 < 0.05, `盒体积近似 48000±5%（实测 ${v.toFixed(0)}）`);
  expect(r.report.boxes <= 8, `盒数少（${r.report.boxes}）`);
}

// 2) 圆柱 Ø40×100（three 默认沿 Y）
{
  const g = new THREE.CylinderGeometry(20, 20, 100, 48);
  const r = report("圆柱Ø40x100", g);
  const cyl = r.features.find(f => f.type === "extrudeCircle");
  expect(!!cyl, "识别出圆柱特征");
  if (cyl?.type === "extrudeCircle") {
    expect(Math.abs(cyl.dia - 40) < 0.3, `直径≈40（${cyl.dia.toFixed(2)}）`);
    expect(Math.abs(cyl.depth - 100) < 0.3, `长度≈100（${cyl.depth.toFixed(2)}）`);
    expect(Math.abs(cyl.n[1]) === 1, "轴向吸附到 ±Y");
  }
}

// 3) 带孔板 100×60×8，中心 Ø12 通孔（沿 Z）
{
  const shape = new THREE.Shape();
  shape.moveTo(-50, -30); shape.lineTo(50, -30); shape.lineTo(50, 30); shape.lineTo(-50, 30); shape.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, 6, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(shape, { depth: 8, bevelEnabled: false, curveSegments: 32 });
  const r = report("带孔板100x60x8-孔Ø12", g);
  expect(r.features.every(f => f.type === "box"), "孔壁不触发圆柱特征（占比小）");
  // 孔周围应有空隙：检查没有盒体完全覆盖孔心列
  const cover = r.features.some(f => f.type === "box" &&
    f.min[0] <= -2 && f.max[0] >= 2 && f.min[1] <= -2 && f.max[1] >= 2);
  expect(!cover, "孔位未被盒体填实");
  expect(r.report.volumeRatio < 1.15, `体积比合理（${r.report.volumeRatio.toFixed(3)}）`);
}

// 4) 滚筒：外圆 Ø50×320 沿 X + 两端轴头 Ø20×40（沿 X），用平移拼装
{
  const parts: THREE.BufferGeometry[] = [];
  const roller = new THREE.CylinderGeometry(25, 25, 320, 48);
  roller.rotateZ(Math.PI / 2); // Y→X
  const stub1 = new THREE.CylinderGeometry(10, 10, 40, 32);
  stub1.rotateZ(Math.PI / 2);
  stub1.translate(-320 / 2 - 20, 0, 0);
  const stub2 = new THREE.CylinderGeometry(10, 10, 40, 32);
  stub2.rotateZ(Math.PI / 2);
  stub2.translate(320 / 2 + 20, 0, 0);
  parts.push(roller.toNonIndexed(), stub1.toNonIndexed(), stub2.toNonIndexed());
  const merged = THREE.BufferGeometryUtils !== undefined ? null : null;
  // 手工合并（避免依赖 examples）
  const total = parts.reduce((s, p) => s + p.getAttribute("position").count, 0);
  const pos = new Float32Array(total * 3);
  let off = 0;
  for (const p of parts) {
    const a = p.getAttribute("position") as THREE.BufferAttribute;
    pos.set(a.array as Float32Array, off); off += a.count * 3;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  void merged;
  const r = report("滚筒Ø50x320+双轴头Ø20x40", g);
  const cyls = r.features.filter(f => f.type === "extrudeCircle");
  expect(cyls.length >= 2, `识别出 ≥2 个圆柱（${cyls.length}）`);
  const big = cyls.find(f => f.type === "extrudeCircle" && f.dia > 40);
  expect(big && Math.abs(big.dia - 50) < 0.5 && Math.abs(big.depth - 320) < 1, `滚筒外圆 Ø≈50 长≈320`);
}

console.log(failed ? `\n${failed} 个断言失败` : "\n全部断言通过");
process.exit(failed ? 1 : 0);
