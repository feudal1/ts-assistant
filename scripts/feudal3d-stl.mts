// 二进制 STL 导出：positions/indices 是 feudal3d 内核输出的扁平三角网格（mm）。
// 用法：writeBinarySTL(path, mesh.positions, mesh.indices)
import { writeFileSync } from "node:fs";

export function writeBinarySTL(
  path: string,
  positions: number[] | Float32Array,
  indices: number[] | Uint32Array,
): void {
  const triCount = indices.length / 3;
  if (!Number.isInteger(triCount)) throw new Error("STL 导出：索引数量不是 3 的倍数");
  const header = "feudal3d binary stl";
  const buffer = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buffer);
  for (let i = 0; i < header.length && i < 80; i++) view.setUint8(i, header.charCodeAt(i));
  view.setUint32(80, triCount, true);
  const px = (tri: number, v: number) => positions[indices[tri * 3 + v] * 3];
  const py = (tri: number, v: number) => positions[indices[tri * 3 + v] * 3 + 1];
  const pz = (tri: number, v: number) => positions[indices[tri * 3 + v] * 3 + 2];
  let off = 84;
  for (let t = 0; t < triCount; t++) {
    // 面法线 = (v1-v0) × (v2-v0)，退化三角形给零向量（读取方一般不看法线）
    const ux = px(t, 1) - px(t, 0), uy = py(t, 1) - py(t, 0), uz = pz(t, 1) - pz(t, 0);
    const vx = px(t, 2) - px(t, 0), vy = py(t, 2) - py(t, 0), vz = pz(t, 2) - pz(t, 0);
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) { nx /= len; ny /= len; nz /= len; } else { nx = ny = nz = 0; }
    view.setFloat32(off, nx, true); view.setFloat32(off + 4, ny, true); view.setFloat32(off + 8, nz, true);
    off += 12;
    for (let v = 0; v < 3; v++) {
      view.setFloat32(off, px(t, v), true);
      view.setFloat32(off + 4, py(t, v), true);
      view.setFloat32(off + 8, pz(t, v), true);
      off += 12;
    }
    view.setUint16(off, 0, true);
    off += 2;
  }
  writeFileSync(path, Buffer.from(buffer));
  console.log(`STL ${path}  三角 ${triCount}`);
}
