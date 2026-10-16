import * as THREE from "three";

/** 游戏网格是米，场景里 MMD 角色约 20 单位 ≈ 1.6 米 */
const METER_TO_UNIT = 12.5;

/** 终末地解出来的 obj（三角面，顶点已是 Y 朝上）→ 场景几何。默认落地并水平居中。 */
export function geometryFromObj(text: string, options?: { recenter?: boolean }): THREE.BufferGeometry {
  const verts: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("v ")) {
      const p = line.split(/\s+/);
      verts.push(Number(p[1]) * METER_TO_UNIT, Number(p[2]) * METER_TO_UNIT, Number(p[3]) * METER_TO_UNIT);
    } else if (line.startsWith("vt ")) {
      const p = line.split(/\s+/);
      uvs.push(Number(p[1]), Number(p[2]));
    } else if (line.startsWith("f ")) {
      const corners = line
        .split(/\s+/)
        .slice(1)
        .map((corner) => {
          const n = Number.parseInt(corner, 10);
          return n > 0 ? n - 1 : verts.length / 3 + n;
        });
      for (let i = 1; i + 1 < corners.length; i++) {
        indices.push(corners[0], corners[i], corners[i + 1]);
      }
    }
  }
  if (verts.length < 9 || indices.length < 3) throw new Error("网格是空的");
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(verts), 3));
  if (uvs.length >= 2) {
    const uvAttr = new Float32Array((verts.length / 3) * 2);
    const copy = Math.min(uvs.length, uvAttr.length);
    for (let i = 0; i < copy; i++) uvAttr[i] = uvs[i];
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvAttr, 2));
  }
  geometry.setIndex(indices);
  geometry.computeBoundingBox();
  if (options?.recenter !== false) {
    const box = geometry.boundingBox ?? new THREE.Box3();
    const cx = (box.min.x + box.max.x) / 2;
    const cz = (box.min.z + box.max.z) / 2;
    geometry.translate(-cx, -box.min.y, -cz);
  }
  geometry.computeVertexNormals();
  geometry.userData.mmPerUnit = 1000 / METER_TO_UNIT;
  return geometry;
}
