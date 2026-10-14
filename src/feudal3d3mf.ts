import * as THREE from "three";

/** 一个 3MF 对象：顶点 xyz 交错，三角形三个顶点序号一组。单位毫米。 */
export type Mesh3mf = { name: string; vertices: Float32Array; triangles: Uint32Array };

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u16(view: DataView, offset: number, value: number) {
  view.setUint16(offset, value, true);
}
function u32(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value, true);
}

/** 无压缩 ZIP。3MF 允许 store，切片软件都能打开。 */
function zipStore(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = enc.encode(file.name);
    const crc = crc32(file.data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    u32(lv, 0, 0x04034b50);
    u16(lv, 4, 20);
    u16(lv, 8, 0);
    u16(lv, 10, time);
    u16(lv, 12, date);
    u32(lv, 14, crc);
    u32(lv, 18, file.data.length);
    u32(lv, 22, file.data.length);
    u16(lv, 26, name.length);
    local.set(name, 30);
    parts.push(local, file.data);
    const dir = new Uint8Array(46 + name.length);
    const dv = new DataView(dir.buffer);
    u32(dv, 0, 0x02014b50);
    u16(dv, 4, 20);
    u16(dv, 6, 20);
    u16(dv, 12, time);
    u16(dv, 14, date);
    u32(dv, 16, crc);
    u32(dv, 20, file.data.length);
    u32(dv, 24, file.data.length);
    u16(dv, 28, name.length);
    u32(dv, 42, offset);
    dir.set(name, 46);
    central.push(dir);
    offset += local.length + file.data.length;
  }
  const centralSize = central.reduce((n, part) => n + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  u32(ev, 0, 0x06054b50);
  u16(ev, 8, files.length);
  u16(ev, 10, files.length);
  u32(ev, 12, centralSize);
  u32(ev, 16, offset);
  const total = offset + centralSize + end.length;
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const part of [...parts, ...central, end]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

function xmlText(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[ch]!));
}

function num(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

const tenth = (value: number) => {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
};

/** 几何自身的轴对齐包围框，不乘世界矩阵。单位与顶点一致（毫米）。 */
export function aabbSizeMm(geometry: THREE.BufferGeometry): [number, number, number] | null {
  const position = geometry.getAttribute("position");
  if (!position || position.count < 1) return null;
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box || box.isEmpty()) return null;
  const size = box.getSize(new THREE.Vector3());
  return [tenth(size.x), tenth(size.y), tenth(size.z)];
}

export function formatAabbMm(size: [number, number, number]): string {
  return `${tenth(size[0])} × ${tenth(size[1])} × ${tenth(size[2])} mm`;
}

export function fileStem3mf(name: string): string {
  const stem = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim() || "feudal3d";
  return stem.slice(0, 80);
}

/** 建模页是 Y 朝上；3MF 规定 Z 朝上。绕 X 转 90°：(x,y,z) → (x,-z,y)。 */
export function yUpToZUp(x: number, y: number, z: number): [number, number, number] {
  return [x, -z, y];
}

export function meshFromGeometry(name: string, geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, convertYUp = false): Mesh3mf | null {
  const position = geometry.getAttribute("position");
  if (!position || position.count < 3) return null;
  const point = new THREE.Vector3();
  const vertices = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i).applyMatrix4(matrix);
    const [x, y, z] = convertYUp ? yUpToZUp(point.x, point.y, point.z) : [point.x, point.y, point.z];
    vertices[i * 3] = x;
    vertices[i * 3 + 1] = y;
    vertices[i * 3 + 2] = z;
  }
  const src = geometry.getIndex();
  const count = src ? src.count : position.count;
  const triangles = new Uint32Array(count);
  let n = 0;
  for (let i = 0; i + 2 < count; i += 3) {
    const a = src ? src.getX(i) : i;
    const b = src ? src.getX(i + 1) : i + 1;
    const c = src ? src.getX(i + 2) : i + 2;
    if (a === b || b === c || a === c) continue;
    if (a >= position.count || b >= position.count || c >= position.count) continue;
    triangles[n++] = a;
    triangles[n++] = b;
    triangles[n++] = c;
  }
  if (n < 3) return null;
  return { name, vertices, triangles: triangles.slice(0, n) };
}

export function build3mf(objects: Mesh3mf[]): Uint8Array {
  const usable = objects.filter((mesh) => mesh.vertices.length >= 9 && mesh.triangles.length >= 3);
  if (!usable.length) throw new Error("没有可导出的实体");
  const bodies = usable.map((mesh, index) => {
    const id = index + 1;
    const verts: string[] = [];
    for (let i = 0; i < mesh.vertices.length; i += 3) {
      verts.push(`<vertex x="${num(mesh.vertices[i])}" y="${num(mesh.vertices[i + 1])}" z="${num(mesh.vertices[i + 2])}"/>`);
    }
    const faces: string[] = [];
    for (let i = 0; i < mesh.triangles.length; i += 3) {
      faces.push(`<triangle v1="${mesh.triangles[i]}" v2="${mesh.triangles[i + 1]}" v3="${mesh.triangles[i + 2]}"/>`);
    }
    return `<object id="${id}" type="model" name="${xmlText(mesh.name)}"><mesh><vertices>${verts.join("")}</vertices><triangles>${faces.join("")}</triangles></mesh></object>`;
  });
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Application">Feudal3D</metadata><resources>${bodies.join("")}</resources><build>${usable.map((_, i) => `<item objectid="${i + 1}"/>`).join("")}</build></model>\n`;
  const enc = new TextEncoder();
  return zipStore([
    {
      name: "[Content_Types].xml",
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>\n`),
    },
    {
      name: "_rels/.rels",
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>\n`),
    },
    { name: "3D/3dmodel.model", data: enc.encode(model) },
  ]);
}

function saveBytes(filename: string, data: Uint8Array, type: string) {
  const blob = new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function download3mf(filename: string, objects: Mesh3mf[]) {
  const stem = fileStem3mf(filename.replace(/\.3mf$/i, ""));
  saveBytes(`${stem}.3mf`, build3mf(objects), "model/3mf");
}

/** 二进制 STL。一个文件只有一堆三角形，没有对象名，所以每个实体单独一个文件。 */
export function buildStl(mesh: Mesh3mf): Uint8Array {
  const triCount = Math.floor(mesh.triangles.length / 3);
  const out = new Uint8Array(84 + triCount * 50);
  const view = new DataView(out.buffer);
  const header = new TextEncoder().encode(`Feudal3D ${mesh.name}`.slice(0, 79));
  out.set(header, 0);
  view.setUint32(80, triCount, true);
  const v = mesh.vertices;
  const t = mesh.triangles;
  let offset = 84;
  for (let i = 0; i < triCount; i++) {
    const ia = t[i * 3] * 3;
    const ib = t[i * 3 + 1] * 3;
    const ic = t[i * 3 + 2] * 3;
    const ax = v[ia]; const ay = v[ia + 1]; const az = v[ia + 2];
    const bx = v[ib]; const by = v[ib + 1]; const bz = v[ib + 2];
    const cx = v[ic]; const cy = v[ic + 1]; const cz = v[ic + 2];
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const len = Math.hypot(nx, ny, nz) || 1;
    view.setFloat32(offset, nx / len, true); offset += 4;
    view.setFloat32(offset, ny / len, true); offset += 4;
    view.setFloat32(offset, nz / len, true); offset += 4;
    for (const n of [ax, ay, az, bx, by, bz, cx, cy, cz]) {
      view.setFloat32(offset, n, true);
      offset += 4;
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }
  return out;
}

function uniqueStlName(name: string, used: Set<string>): string {
  const stem = fileStem3mf(name);
  let file = `${stem}.stl`;
  let n = 2;
  while (used.has(file.toLowerCase())) file = `${stem}-${n++}.stl`;
  used.add(file.toLowerCase());
  return file;
}

/** 一个实体得到 .stl；多个实体打成 zip，每个实体一个 .stl。 */
export function packStl(filename: string, objects: Mesh3mf[]): { name: string; data: Uint8Array } {
  const usable = objects.filter((mesh) => mesh.vertices.length >= 9 && mesh.triangles.length >= 3);
  if (!usable.length) throw new Error("没有可导出的实体");
  const stem = fileStem3mf(filename.replace(/\.stl$/i, "").replace(/-stl\.zip$/i, ""));
  if (usable.length === 1) return { name: `${stem}.stl`, data: buildStl(usable[0]) };
  const used = new Set<string>();
  return {
    name: `${stem}-stl.zip`,
    data: zipStore(usable.map((mesh) => ({ name: uniqueStlName(mesh.name, used), data: buildStl(mesh) }))),
  };
}

/** 一个实体下载 .stl；多个实体打成 zip，每个实体一个 .stl，打开就能分开看。 */
export function downloadStl(filename: string, objects: Mesh3mf[]): string {
  const packed = packStl(filename, objects);
  saveBytes(packed.name, packed.data, packed.name.endsWith(".zip") ? "application/zip" : "model/stl");
  return packed.name;
}
