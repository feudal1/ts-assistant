import { readFileSync, writeFileSync } from "node:fs";

const txt = readFileSync("C:/code/code/_tmp_sw_test/sheet-probe/chain-guard-exact.step", "utf8");

const carts = new Map<string, number[]>();
const dirs = new Map<string, number[]>();
const axes = new Map<string, { loc: string; axis: string; ref: string }>();
const cyls = new Map<string, { axis: string; r: number }>();

for (const line of txt.split(/\r?\n/)) {
  const cart = line.match(/^#(\d+)\s*=\s*CARTESIAN_POINT\s*\(\s*'[^']*'\s*,\s*\(([^)]+)\)/);
  if (cart) {
    carts.set(cart[1], cart[2].split(",").map((s) => parseFloat(s.trim())));
    continue;
  }
  const dir = line.match(/^#(\d+)\s*=\s*DIRECTION\s*\(\s*'[^']*'\s*,\s*\(([^)]+)\)/);
  if (dir) {
    dirs.set(dir[1], dir[2].split(",").map((s) => parseFloat(s.trim())));
    continue;
  }
  const ax = line.match(/^#(\d+)\s*=\s*AXIS2_PLACEMENT_3D\s*\(\s*'[^']*'\s*,\s*#(\d+)\s*,\s*#(\d+)\s*,\s*#(\d+)/);
  if (ax) {
    axes.set(ax[1], { loc: ax[2], axis: ax[3], ref: ax[4] });
    continue;
  }
  const cy = line.match(/^#(\d+)\s*=\s*CYLINDRICAL_SURFACE\s*\(\s*'[^']*'\s*,\s*#(\d+)\s*,\s*([0-9.E+-]+)/i);
  if (cy) cyls.set(cy[1], { axis: cy[2], r: parseFloat(cy[3]) });
}

const mm = (v: number) => +v.toFixed(4);
function place(id: string) {
  const a = axes.get(id);
  if (!a) return null;
  const loc = carts.get(a.loc);
  const axis = dirs.get(a.axis);
  if (!loc || !axis) return null;
  return { loc: loc.map(mm), axis: axis.map((v) => +v.toFixed(4)) };
}

const cylOut: any[] = [];
const seen = new Set<string>();
for (const c of cyls.values()) {
  const p = place(c.axis);
  if (!p) continue;
  const key = `${c.r.toFixed(4)}|${p.loc.join(",")}|${p.axis.join(",")}`;
  if (seen.has(key)) continue;
  seen.add(key);
  cylOut.push({ r: mm(c.r), loc: p.loc, axis: p.axis });
}
cylOut.sort((a, b) => a.r - b.r || a.loc[0] - b.loc[0] || a.loc[1] - b.loc[1]);
console.log("cylinders unique", cylOut.length);
for (const c of cylOut) console.log(JSON.stringify(c));

const verts: number[][] = [];
for (const p of carts.values()) {
  if (p.length !== 3) continue;
  if (Math.abs(p[0]) > 2000 || Math.abs(p[1]) > 2000 || Math.abs(p[2]) > 2000) continue;
  verts.push(p.map(mm));
}
const keyset = new Set(verts.map((p) => p.join(",")));
const uniq = [...keyset].map((k) => k.split(",").map(Number));
uniq.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
console.log("\nunique verts", uniq.length);
const z0 = uniq.filter((p) => Math.abs(p[2]) < 0.05 || Math.abs(p[2] + 1.4) < 0.05);
console.log("base-plane verts", z0.length);
for (const p of z0) {
  if (Math.abs(p[1] + 57) < 8 || Math.abs(p[1] + 74) < 1 || Math.abs(p[1] + 63) < 2 || Math.abs(p[1] + 52.5) < 1)
    console.log(" hole-ish", p);
}

writeFileSync(
  "C:/code/code/_tmp_sw_test/sheet-probe/chain-guard-cyls.json",
  JSON.stringify({ cyls: cylOut, verts: uniq }, null, 2),
);
