// 从 H:\QuixelMegascans 已下载的 3D 资产组装一座中世纪小镇 → 单一 scene.glb。
// 产物输出到 <my_data>/endfield_mods/scenes/河湾·中世纪镇/scene.glb，
// 终末地场景选择器直接出现为可行走新场景。
// 用法: node scripts/build-megascan-town.mjs [--fast] [--out <dir>]
//   --fast  跳过 simplify，快速看布局
//   --out   改输出目录（默认 C:\my_data\endfield_mods\scenes\河湾·中世纪镇）
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import {
  dedup, getBounds, mergeDocuments, prune, simplify, textureCompress, unpartition, weld,
} from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MEGA = "H:/QuixelMegascans";
const FAST = process.argv.includes("--fast");
const outIdx = process.argv.indexOf("--out");
const OUT_DIR = outIdx > 0 ? process.argv[outIdx + 1] : "C:/my_data/endfield_mods/scenes/河湾·中世纪镇";
const CACHE = "C:/my_data/endfield_mods/_megatown-cache";
mkdirSync(CACHE, { recursive: true });
mkdirSync(OUT_DIR, { recursive: true });

const catalog = JSON.parse(readFileSync(path.join(MEGA, "catalog.json"), "utf8"));
const progress = JSON.parse(readFileSync(path.join(MEGA, "download-progress.json"), "utf8"));
const titleByUid = Object.fromEntries(catalog.listings.map((i) => [i.uid, i.title || i.uid]));
const uidPath = new Map();
for (const [uid, v] of Object.entries(progress.done || {})) {
  uidPath.set(uid.slice(0, 8), typeof v === "string" ? v : v.path);
}
const srcPath = (uid8) => {
  const p = uidPath.get(uid8);
  if (!p) throw new Error(`missing download for uid ${uid8}`);
  return p;
};

/* ---------------------------------- 资产清单 ---------------------------------- */
// key → [uid8, 大致说明]
const ASSETS = {
  // 城墙/城门
  wallBig: ["8e631ec2", "Castle Wall 3.96x3.4 (残墙顶段)"],
  wallLow: ["3e0eeaad", "Castle Wall 3.03x1.45"],
  wallRubble: ["b55d6c4c", "Broken Castle Wall"],
  wallMossy: ["62922335", "Mossy Castle Wall"],
  wallBrick1: ["3c330a72", "Brick Wall Modular 2.85x2.92"],
  wallBrick6: ["0378ec41", "Brick Wall Modular 2.53x2.91"],
  wallBrick14: ["642243bb", "Brick Wall Modular 2.42x3.51"],
  wallBrick16: ["9ecd80c7", "Brick Wall Modular 2.01x3.5"],
  column: ["9c17ff0b", "Castle Column 1.16x3.04"],
  stairsLong: ["0f91672d", "Castle Stairs 7.27"],
  stairsTurn: ["e77ecb32", "Castle Stairs 3.32x4.55"],
  gateIron: ["7cf4c4ea", "Medieval Iron Gate 1.75x3.58"],
  doorCastle: ["ff6b535a", "Castle Door 1.11x1.41"],
  floorStone: ["f2aa3bd1", "Castle Floor Stone 1.64x1.57"],
  // 民居
  cabin: ["cdf82625", "Wooden Cabin 2.33x2.11x2.3"],
  cornerWall: ["3bd5d618", "Half Timbered Corner 1x2x1"],
  gable1: ["8c86fad8", "Medieval Gable 4.82x2.18"],
  gable2: ["269c1cd2", "Medieval Gable 4.3x2.76"],
  roofSlab: ["77252591", "Modular Wooden Roof 1.7x1.67"],
  windowWood: ["a093a890", "Old Wooden Window 1.27x2.03"],
  beamPost: ["ea6efdd5", "Medieval Beam 2.43"],
  // 教堂废墟
  chArch1: ["cb1c3e85", "Ruin Arch 2.5x3.5"],
  chArch3: ["834121f5", "Ruin Arch 3.5x2.02"],
  chWindow: ["794089cc", "Ruin Window 3x4"],
  chDoor: ["59202007", "Ruin Door 2.46x2.92"],
  chPillar: ["1d776d91", "Ruin Pillar 0.68x1"],
  chColumn: ["c5046fb7", "Ruin Column 0.73x2"],
  chGableEdge: ["4311cf00", "Ruin Gable Edge 3.1x2.27"],
  chRoof: ["3ad24f37", "Ruin Roof Rough 3.47x2.94"],
  chStairs: ["a864b734", "Ruin Stairs S 1.19"],
  chSlab1: ["c647c044", "Ruin Floor Slab 3.21x1.2"],
  chSlab5: ["10f5de8a", "Ruin Floor Slab 2.71"],
  chSlab10: ["ae0bc061", "Ruin Floor Slab 2.33x1.57"],
  chSlab12: ["25aa65b9", "Ruin Floor Slab 2.93x2.27"],
  // 街道
  cobble: ["cc11217a", "Street Cobblestone 4.34x4.85"],
  curb: ["30f9c32a", "Street Curbs 1.04"],
  // 水井/桥/船
  well: ["41c8f2a3", "Old Stone Well 2.76"],
  wellCrank: ["7868d952", "Old Well Crank"],
  bridge: ["b52a182a", "Arched Wooden Bridge 4.29"],
  boat1: ["b7ea9cbf", "Harbour Boat 3.63"],
  boat2: ["44ddaeb1", "Wooden Boat 4.02"],
  // 集市/农具
  cart: ["2d8a2fde", "Farm Cart 1.23x2.2"],
  wheelbarrow: ["7b7ed04a", "Wheelbarrow 1.86"],
  wheel: ["9ce45851", "Wooden Wheel 0.87"],
  wheelBroken: ["498bf776", "Broken Wheel 0.89"],
  barrel1: ["718fcede", "Barrel 0.77x0.9"],
  barrel3: ["93d835c3", "Barrel 0.48"],
  barrel5: ["279be9f6", "Barrel 0.6x0.81"],
  bench1: ["b23a5b46", "Bench 2.53"],
  bench2: ["c685dac0", "Bench 1.35"],
  tableS: ["2b2ce9d8", "Table S"],
  tableLow: ["828018ed", "Table Low 1.15"],
  chestL: ["d488ede6", "Chest L"],
  chestS: ["140b25c2", "Chest S"],
  sack1: ["8e88e206", "Sack Burlap"],
  sack2: ["bdd94d09", "Sack Burlap 2"],
  sackJute: ["ce29191d", "Sack Jute"],
  jugM: ["2a23f500", "Jug Clay M"],
  pot: ["f338e739", "Cauldron Pot 0.54"],
  lamp: ["89908ebf", "Hanging Lamp 0.59"],
  logPile1: ["96288fc0", "Log Pile 0.96"],
  logPile2: ["1f399396", "Log Pile 0.95"],
  bazaarPole: ["8980415b", "Bazaar Pole Bundle"],
  fabricPile: ["d8df1815", "Bazaar Fabric Pile"],
  cage: ["9718dee8", "Bazaar Cage"],
  // 铁匠铺/农场
  anvil: ["ffcfdb35", "Anvil 0.42x0.7"],
  anvilBig: ["15d1a97e", "Anvil 0.68"],
  brazier: ["962e6b9a", "Stand Brazier"],
  cauldron: ["a65ea51a", "Cauldron 0.54"],
  fireplace: ["2a9894f9", "Fireplace Stone 1.55"],
  oven: ["1dce3710", "Oven Clay 1.8"],
  millstone: ["53db74ab", "Millstone"],
  penWall1: ["40dac89b", "Pen Wall 1.29"],
  penWall2: ["c2c18290", "Pen Wall 1.26"],
  penWall3: ["4c3cd78c", "Pen Wall 1.26"],
  hayfork: ["02264775", "Hayfork 1.44"],
  scythe: ["af97917b", "Scythe 1.55"],
  plow: ["3f569cb2", "Plow"],
  campfire: ["7e84e0a2", "Campfire 1.41"],
  // 树木
  pruned1: ["7a847ccc", "Pruned Tree 5.93"],
  pruned2: ["264d9d6c", "Pruned Tree 4.45"],
  deadTree: ["c0c4ec3a", "Dead Tree 6.21"],
  trunkBirch: ["040c2cf8", "Birch Trunk 3.85"],
  trunkOak: ["6d6c2090", "Oak Trunk 2.34"],
  trunkBeech: ["2b4cc2d5", "Beech Trunk 2.86"],
  trunkSpruce: ["b9ce78a1", "Nordic Spruce Trunk 5.52"],
  branchAspen: ["f5a0abed", "Aspen Branch 4.41"],
  branchLinden: ["d8c3a5b3", "Linden Branch 1.49"],
  stumpMossy: ["6c32e10b", "Mossy Stump 1.68"],
  stumpBroken: ["767f5e4d", "Broken Stump"],
  fallenBig: ["19d65f24", "Large Fallen Tree 9.4"],
  mossyLog: ["d3e7c23f", "Mossy Tree Log 6.24"],
  roots: ["a2051e20", "Mossy Forest Roots 5.26"],
  // 岩石地形
  cliffL: ["596cc743", "Broadleaf Cliff 18x5.13"],
  rockL5: ["ede1f59c", "Broadleaf Rock L 6.74"],
  rockL2: ["84c7ac2f", "Broadleaf Rock L 3.3"],
  rockM3: ["15553a8c", "Broadleaf Rock M 2.9x1.69"],
  boulderMossy: ["9b182668", "Mossy Boulder 1.57"],
  boulderJp: ["eb51bbdc", "Japanese Mossy Boulder 1.17"],
  groundRockM: ["52b8ee4b", "Ground Rock M 2.25"],
  groundRockS: ["fd1d3485", "Ground Rock S 2.01"],
  ledgeM: ["1ee8a5d3", "Ledge Rock M 3.25"],
  riverbank1: ["57591c70", "Riverbed Embankment 4.97"],
  riverbank2: ["41586f03", "Riverbed Embankment 4.35"],
  riverbank3: ["82159ab9", "Riverbed Embankment 3.73"],
  groundRoot: ["5412f927", "Ground Root 6.13"],
  mounds: ["c519643b", "Mossy Mounds"],
};

// 每种资产的处理档位：贴图尺寸 / 是否简化
const texSize = (key) => (["cliffL", "wallBig", "cobble", "chWindow", "chArch1", "chDoor"].includes(key) ? 1536 : 1024);

/* --------------------------------- 阶段 1：优化缓存 --------------------------------- */
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
await MeshoptSimplifier.ready;

async function stageAsset(key, uid8) {
  const cachePath = path.join(CACHE, `${uid8}.glb`);
  if (existsSync(cachePath)) return cachePath;
  const doc = await io.read(srcPath(uid8));
  const tris0 = doc.getRoot().listMeshes().reduce((n, m) => n + m.listPrimitives().reduce((a, p) => a + (p.getIndices()?.getCount() ?? 0) / 3, 0), 0);
  try {
    await doc.transform(
      weld(),
      ...(FAST ? [] : [simplify({ simplifier: MeshoptSimplifier, ratio: 0.35, error: 0.001 })]),
    );
  } catch (e) {
    console.warn(`simplify failed for ${key}: ${e.message}`);
  }
  await doc.transform(
    textureCompress({ encoder: sharp, targetFormat: "webp", quality: 78, resize: [texSize(key), texSize(key)] }),
    dedup(),
    prune(),
  );
  await io.write(cachePath, doc);
  const tris1 = doc.getRoot().listMeshes().reduce((n, m) => n + m.listPrimitives().reduce((a, p) => a + (p.getIndices()?.getCount() ?? 0) / 3, 0), 0);
  console.log(`staged ${key.padEnd(14)} ${titleByUid[uid8] ?? uid8}  tris ${tris0 | 0}→${tris1 | 0}  ${(statSync(cachePath).size / 1e6).toFixed(1)}MB`);
  return cachePath;
}

/* --------------------------------- 布局描述 --------------------------------- */
// placements: [key, x, z, opts] opts={ry(deg), s|sx,sy,sz, y, rx, rz, ground:true}
const P = [];
const put = (key, x, z, o = {}) => P.push([key, x, z, o]);

// —— 地面（脚本里另建平面）：草 150x150、土路/广场、河道 —— 在 compose() 中直接建模。

// —— 城墙圈：±34m 方形，砖墙模块交替 + 残墙顶段做雉堞，南北留门 ——
const W = 34, seg = 2.5;
const BRICKS = ["wallBrick1", "wallBrick6", "wallBrick14", "wallBrick16"];
const brick = (x, z, ry, i) => put(BRICKS[i % 4], x, z, { ry, sy: 1.5, y: -0.15 });
for (let i = 0, x = -W + seg / 2; x <= W - seg / 2 + 0.01; x += seg, i++) {
  brick(x, -W, 0, i);                                        // 北墙
  if (Math.abs(x) > 3.5) brick(x, W, 180, i);                // 南墙（门口留 8m）
}
for (let i = 0, z = -W + seg / 2; z <= W - seg / 2 + 0.01; z += seg, i++) {
  brick(-W, z, 90, i);
  if (Math.abs(z) > 3.5) brick(W, z, -90, i);                // 东墙在河边留门
}
for (const [cx, cz] of [[-W, -W], [W, -W], [-W, W], [W, W]]) put("column", cx, cz, { s: 2.2, sy: 2.2, y: -0.3 });
// 雉堞：残墙段疏落在墙顶（沿所在边方向）
for (const [px, pz, r] of [[-14, -W, 0], [8, -W, 0], [-W, -18, 90], [-W, 12, 90], [W, -20, 90], [W, 14, 90], [-18, W, 0], [12, W, 0]])
  put("wallBig", px, pz, { ry: r, y: 4.0, s: 0.9 });
// 南门
put("column", -4, W, { s: 2.0, sy: 2.0 });
put("column", 4, W, { s: 2.0, sy: 2.0 });
put("gateIron", 0, W, { s: 2.4 });
// 东门（通河埠）
put("column", W, -4, { s: 2.0, sy: 2.0 });
put("column", W, 4, { s: 2.0, sy: 2.0 });
put("gateIron", W, 0, { ry: 90, s: 2.4 });
// 门口哨石
put("wallRubble", -6.2, W + 0.6, { ry: 40 });
put("wallRubble", 6.4, W + 0.4, { ry: -70, s: 1.4 });

// —— 鹅卵石广场 + 主街（4.34x4.85 一片，错缝铺） ——
const CS = 4.35;
for (let ix = -2; ix <= 2; ix++)
  for (let iz = -2; iz <= 2; iz++)
    put("cobble", ix * CS, iz * CS, { ry: (ix + iz) % 2 ? 90 : 0 });
for (let iz = 3; iz <= 7; iz++) put("cobble", 0, iz * CS - 0.6, {});      // 南大街到门口
for (let ix = 3; ix <= 7; ix++) put("cobble", ix * CS - 0.6, 0, { ry: 90 }); // 东街到东门
for (let iz = -7; iz <= -3; iz++) put("cobble", -1, iz * CS + 0.4, {});    // 北街
// 广场边收一圈路缘
for (const [cx, cz, r] of [[-11.5, 0, 90], [11.5, 0, 90], [0, -11.5, 0], [0, 11.5, 0]])
  for (let i = -5; i <= 5; i++)
    put("curb", r ? cx : cx + i, r ? cz + i : cz, { ry: r });

// —— 水井：广场中心 ——
put("well", 0, -2, {});
put("wellCrank", 0, -2, { y: 0.85 });

// —— 石屋（程序化小宅）：x,z = 中心；w=宽(沿x) ——
function cottage(cx, cz, ry, w = 4.4) {
  const cos = Math.cos(ry * Math.PI / 180), sin = Math.sin(ry * Math.PI / 180);
  const L = (lx, lz) => [cx + lx * cos - lz * sin, cz + lx * sin + lz * cos];
  // 四面砖墙：每边两段 2.53m 墙模块拼（不拉伸），半木角墙包角
  let wi = 0;
  for (const [lz, r] of [[-w / 2, 0], [w / 2, 180]]) {
    for (const lx of [-w / 4, w / 4]) {
      const [gx, gz] = L(lx, lz);
      put(BRICKS[wi++ % 4], gx, gz, { ry: ry + r, sx: (w / 2) / 2.53 * 1.02 });
    }
  }
  for (const [lx, r] of [[-w / 2, 90], [w / 2, 90]]) {
    for (const lz of [-w / 4, w / 4]) {
      const [gx, gz] = L(lx, lz);
      put(BRICKS[wi++ % 4], gx, gz, { ry: ry + r, sx: (w / 2) / 2.53 * 1.02 });
    }
  }
  // 两端山墙（石三角，沿屋脊方向立在墙顶）
  const eave = 2.85, gableH = 2.18 * (w / 4.82) * 0.9, ridge = eave + gableH;
  for (const lx of [-w / 2 + 0.05, w / 2 - 0.05]) {
    const [gx, gz] = L(lx, 0);
    put("gable1", gx, gz, { ry: ry + 90, y: eave - 0.15, sx: w / 4.82, sy: 0.9 });
  }
  // 屋顶两坡：roofSlab(1.7x1.67 已居中) 沿坡×沿脊 双向铺
  const halfSpan = w * 0.54, rise = ridge - eave + 0.35;
  const pitch = Math.atan2(rise, halfSpan) / (Math.PI / 180);
  const slopeLen = Math.hypot(rise, halfSpan);
  const nS = Math.ceil(slopeLen / 1.5), nX = Math.ceil((w + 0.6) / 1.55);
  for (const side of [-1, 1]) {
    for (let i = 0; i < nX; i++) {
      for (let j = 0; j < nS; j++) {
        const lx = -w / 2 + (i + 0.5) * (w / nX);
        const t = (j + 0.5) / nS;
        const lz = side * halfSpan * (1 - t);
        const [gx, gz] = L(lx, lz);
        put("roofSlab", gx, gz, {
          ry: ry + (side < 0 ? 180 : 0), rx: side * pitch, y: eave + rise * t + 0.1, ground: false,
          sx: (w / nX) / 1.7 * 1.12, sz: (slopeLen / nS) / 1.67 * 1.2,
        });
      }
    }
  }
  // 门窗（嵌进墙面）
  const [dx, dz] = L(0, w / 2 - 0.05);
  put("doorCastle", dx, dz, { ry: ry + 180, s: 1.5 });
  for (const lx of [-w / 4, w / 4]) {
    const [wx, wz] = L(lx, w / 2 - 0.08);
    put("windowWood", wx, wz, { ry: ry + 180, s: 0.8, y: 1.1 });
  }
  // 四角包半木角墙，遮石墙毛边
  for (const [lx, lz, cr] of [[-w / 2, -w / 2, 0], [w / 2, -w / 2, 90], [w / 2, w / 2, 180], [-w / 2, w / 2, 270]]) {
    const [gx, gz] = L(lx, lz);
    put("cornerWall", gx, gz, { ry: ry + cr, s: 1.55 });
  }
}
cottage(-14, 8, 0);            // 西屋（面东）
cottage(-14, -6, 15, 4.8);     // 西北屋
cottage(-6, -14.5, 90, 4.6);   // 北屋（面南）
cottage(15, 8, -12, 4.4);      // 东南屋
put("cabin", -22, 18, { ry: 140, s: 2.5 });   // 西南独栋木屋
put("cabin", 21, -19, { ry: -60, s: 2.3 });   // 东北杂物屋

// —— 教堂废墟（东北角，疏散布局）——
const CH = { x: 21, z: -20, ry: -15 };
const ch = (key, lx, lz, o = {}) => {
  const { ry: local = 0, ...rest } = o;
  const cos = Math.cos(CH.ry * Math.PI / 180), sin = Math.sin(CH.ry * Math.PI / 180);
  put(key, CH.x + lx * cos - lz * sin, CH.z + lx * sin + lz * cos, { ry: CH.ry + local, ...rest });
};
for (let i = -1; i <= 1; i++) ch("chSlab12", i * 2.8, 0, { ry: i % 2 ? 90 : 0, s: 1.2 });
ch("chSlab1", -3, -3.2, { s: 1.4 });
ch("chSlab1", 3, 3.2, { ry: 180, s: 1.4 });
ch("chSlab5", 0, -3.4, { s: 1.3 });
ch("chSlab10", -0.5, 3.4, { s: 1.3 });
ch("chArch1", -5.4, 0, { ry: 90, s: 1.5 });       // 西端立拱门
ch("chWindow", 5.4, 0, { ry: -90, s: 1.4, y: -0.2 }); // 东端玫瑰窗墙
ch("chDoor", 1.6, 4.2, { ry: 180, s: 1.4 });      // 南门
ch("chColumn", -2.6, -3.4, { s: 1.7 });
ch("chColumn", 2.6, -3.4, { s: 1.7 });
ch("chPillar", -2.6, 3.4, { s: 1.8 });
ch("chStairs", 3.6, 4.4, { ry: 170, s: 1.3 });
ch("chRoof", 7.4, 4.5, { rx: 15, ry: -50, s: 1.2, y: -0.4 }); // 塌在一旁的屋顶残块
ch("wallMossy", -5, 4.6, { ry: 30, s: 1.4 });
ch("wallRubble", 8, -3, { s: 1.8 });

// —— 集市（广场东南角）——
for (const [px, pz] of [[7, 5], [11, 5], [7, 9], [11, 9]]) put("beamPost", px, pz, { s: 1.2 });
put("fabricPile", 9, 5.2, {});
put("tableS", 9, 7, {});
put("tableLow", 12.5, 7, { ry: 90 });
put("jugM", 9, 7, { y: 0.55 });
put("pot", 9.5, 7.1, { y: 0.55 });
put("cage", 12.6, 8.4, { ry: 30 });
put("sack1", 6.4, 8.4, {});
put("sack2", 6.9, 9, { ry: 60 });
put("chestL", 7.8, 9.2, { ry: -25 });
put("bench1", -6, 4.5, { ry: 90 });
put("bench2", -5.5, -5, { ry: -30 });
put("cart", 8, -8.5, { ry: 75 });
put("wheelbarrow", -9, 9.5, { ry: -40 });
put("barrel1", -11.5, 10.5, {});
put("barrel3", -10.8, 10.9, {});
put("barrel5", -11.2, 11.7, { ry: 30 });
put("barrel1", 12.8, -6.5, { ry: 80, s: 0.9 });
put("wheel", 13.4, -5.6, { rx: 78, ry: 15 });
put("lamp", 4.8, 6.2, { y: 1.9 });           // 挂灯（悬在杆上）
put("beamPost", 4.8, 6.2, { s: 1.15 });
put("lamp", -4.6, -6.4, { y: 1.9, ry: 120 });
put("beamPost", -4.6, -6.4, { s: 1.15, ry: 120 });

// —— 铁匠角（东南内侧）——
put("fireplace", 24, 12, { ry: -135, s: 1.6 });
put("anvilBig", 22.4, 13.6, { ry: 20 });
put("brazier", 23.2, 14.8, {});
put("cauldron", 21.2, 12.2, { s: 1.2 });
put("wheelBroken", 25.4, 10.6, { rx: 80 });
put("logPile1", 20.6, 14.6, { ry: 45 });
put("tableLow", 19.8, 12.6, { ry: 10 });
put("jugM", 19.8, 12.6, { y: 0.14 });
put("beamPost", 25.8, 14.4, { s: 1.3 });
put("lamp", 25.8, 14.4, { y: 2.1 });
put("wallLow", 26.5, 12, { ry: 90, s: 1.4 });

// —— 农场（西南内）——
for (const [fx, fz, fr] of [[-26, -18, 0], [-23.4, -18, 0], [-20.8, -18, 0], [-26, -14, 90], [-26, -16, 90], [-19.6, -15, 90], [-19.6, -17, 90]])
  put(["penWall1", "penWall2", "penWall3"][Math.round(Math.abs(fx * 7 + fz * 3)) % 3], fx, fz, { ry: fr, sx: 2 });
put("plow", -22, -22.5, { ry: 160 });
put("hayfork", -24.5, -20, { rx: 70, ry: 30 });
put("scythe", -24, -19.4, { rx: 75, ry: -60 });
put("sackJute", -20.5, -20.8, { ry: 15 });
put("sack1", -20, -21.5, { ry: 80 });
put("millstone", -25.5, -24.5, {});
put("oven", -18, -26, { ry: 30, s: 1.3 });
put("logPile2", -27, -26, { ry: 100 });
put("campfire", -13, -20, {});
put("bench2", -12, -18.6, { ry: -10 });
put("deadTree", -30, -8, { s: 1.2 });

// —— 河（东墙外南北向，x≈36.5~43.5 挖低；东门出城过桥）——
const RIVER_X = 40, RIVER_W = 7;
for (let z = -30; z <= 30; z += 4.4) {
  put(["riverbank1", "riverbank2", "riverbank3"][Math.abs(z * 13 | 0) % 3], RIVER_X - RIVER_W / 2 - 0.8, z, { ry: 90, s: 0.55, y: -0.5 });
  put(["riverbank2", "riverbank3", "riverbank1"][Math.abs(z * 7 | 0) % 3], RIVER_X + RIVER_W / 2 + 0.8, z + 2.2, { ry: -90, s: 0.55, y: -0.5 });
}
put("bridge", RIVER_X, 0.4, { ry: 90, sx: 2.2, sz: 1.6 });  // 桥跨河
put("boat1", RIVER_X + 1.6, -12, { ry: 95, y: -0.35 });
put("boat2", RIVER_X - 1.8, 14, { ry: -80, y: -0.3 });
put("wallLow", RIVER_X - RIVER_W / 2 - 3, 6, { s: 1.5 });               // 河埠矮墙
put("stairsTurn", RIVER_X - RIVER_W / 2 - 1.8, -5.4, { ry: 90, s: 1.1 }); // 下河台阶
for (let ix = 7; ix <= 8; ix++) put("cobble", ix * 4.6 - 0.6, 0, { ry: 90 }); // 城门外卵石路到桥

// —— 树木：城里几棵剪枝树 + 城外组合大树 ——
put("pruned1", 8, -10.5, {});
put("pruned2", -8, 11.5, { ry: 140 });
put("pruned1", 18, -2, { ry: 200, s: 0.85 });
// 组合枯树：trunk + 两圈共 14 根 Aspen 大枝（冬态）；TRUNK_H = 各干源模型高度
const TRUNK_H = { trunkBirch: 3.85, trunkOak: 2.34, trunkBeech: 2.86, trunkSpruce: 5.52 };
function bigTree(key, x, z, s, seed) {
  put(key, x, z, { s, ry: seed * 53 % 360 });
  const top = TRUNK_H[key] * s;
  for (let i = 0; i < 14; i++) {
    const ring = i < 9 ? 0 : 1;
    const a = (i / (ring ? 5 : 9)) * 360 + seed * 31 + ring * 47;
    const tilt = (ring ? 8 : 20) + ((seed * 17 + i * 29) % 40);
    put("branchAspen", x, z, { ry: a, rx: tilt, y: top * (ring ? 0.95 : 0.62 + (i % 3) * 0.09), s: 1.1 + (i % 3) * 0.3 });
  }
}
bigTree("trunkBeech", -40, -20, 2.8, 1);
bigTree("trunkOak", -42, 8, 3.4, 2);
bigTree("trunkBirch", -38, 26, 2.6, 3);
bigTree("trunkBeech", 42, -24, 3.0, 4);
bigTree("trunkOak", 44, 20, 3.2, 5);
bigTree("trunkBirch", 20, 42, 2.4, 6);
bigTree("trunkBeech", -18, -40, 3.3, 7);
bigTree("trunkOak", 40, 40, 2.9, 8);
put("stumpMossy", -36, -6, { s: 1.5 });
put("stumpBroken", 38, 8, { s: 1.8 });
put("fallenBig", -38, -32, { ry: 30 });
put("mossyLog", 36, -36, { ry: -60 });
put("roots", -35, 34, { ry: 20 });

// —— 岩石/地形散件 ——
put("cliffL", -6, -52, { ry: 8 });             // 北面山崖背景
put("cliffL", -30, -48, { ry: 35, s: 0.8 });
put("cliffL", 34, -50, { ry: -18, s: 1.1 });
put("cliffL", 52, -18, { ry: 80, s: 0.9 });    // 东侧（河对岸后景）
put("rockL5", -46, -38, { ry: 60 });
put("rockL2", 46, 34, { ry: -25 });
put("rockM3", -44, 16, { ry: 130, s: 1.3 });
put("boulderMossy", -37, 20, { s: 1.6 });
put("boulderJp", 36, 30, { s: 2 });
put("ledgeM", -48, -8, { ry: 90 });
put("groundRoot", -30, 30, { ry: 75 });
put("groundRockM", 38, -12, { ry: 20 });
put("groundRockS", -28, -34, { ry: 140 });
put("mounds", 24, 40, { s: 2 });
put("mounds", -24, 44, { ry: 90, s: 2.4 });

/* --------------------------------- 阶段 2：组装 --------------------------------- */
const town = new Document();
const townBuffer = town.createBuffer();
const scene = town.createScene("town");
const prefabs = new Map(); // key → {leaves: [{mesh, matrix}], bounds}

const disposeTree = (node) => {
  for (const c of node.listChildren()) disposeTree(c);
  node.dispose();
};

async function prefab(key) {
  if (prefabs.has(key)) return prefabs.get(key);
  const entry = ASSETS[key];
  if (!entry) throw new Error(`unknown asset key ${key}`);
  const [uid8] = entry;
  const cache = await stageAsset(key, uid8);
  const doc = await io.read(cache);
  const map = mergeDocuments(town, doc);
  const srcScene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
  const merged = map.get(srcScene);
  const wrap = town.createNode(key);
  for (const child of merged.listChildren()) wrap.addChild(child);
  merged.dispose();
  // 收集叶子 (mesh, 相对 wrap 的矩阵)；glTF 靠多节点共享 mesh 实例化
  const leaves = [];
  const walk = (node) => {
    if (node.getMesh()) leaves.push({ mesh: node.getMesh(), matrix: node.getWorldMatrix() });
    for (const c of node.listChildren()) walk(c);
  };
  walk(wrap);
  const bounds = getBounds(wrap);
  for (const c of wrap.listChildren()) disposeTree(c);
  wrap.dispose();
  // 统一居中：摆放坐标 = 包围盒中心（平移列直接减 c；leaf 旋转不动）
  const ctr = bounds.min.map((v, i) => (v + bounds.max[i]) / 2);
  for (const leaf of leaves) {
    const o = leaf.matrix.slice();
    for (let i = 0; i < 3; i++) o[12 + i] -= ctr[i];
    leaf.matrix = o;
  }
  const pf = { leaves, bounds: { min: bounds.min.map((v, i) => v - ctr[i]), max: bounds.max.map((v, i) => v - ctr[i]) } };
  prefabs.set(key, pf);
  return pf;
}

const D2R = Math.PI / 180;
const quat = (rx, ry, rz) => {
  // euler XYZ
  const cx = Math.cos(rx / 2), sx = Math.sin(rx / 2);
  const cy = Math.cos(ry / 2), sy = Math.sin(ry / 2);
  const cz = Math.cos(rz / 2), sz = Math.sin(rz / 2);
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz,
  ];
};

// 先拉取全部用到的资产
const needed = [...new Set(P.map(([k]) => k))];
const missing = needed.filter((k) => !uidPath.has(ASSETS[k]?.[0]));
if (missing.length) console.warn("跳过未下载资产:", missing.map((k) => `${k}(${ASSETS[k]?.[0]})`).join(", "));
for (const k of needed) if (!missing.includes(k)) await prefab(k);

let placed = 0;
for (const [key, x, z, o] of P) {
  const pf = prefabs.get(key);
  if (!pf) continue;
  const s = o.s ?? 1;
  const sx = o.sx ?? s, sy = o.sy ?? s, sz = o.sz ?? s;
  // 贴地：包围盒底面对到 y（默认 y=0）
  const groundY = o.ground === false ? (o.y ?? 0) : (o.y ?? 0) - pf.bounds.min[1] * sy;
  const inst = town.createNode(`${key}_i`)
    .setTranslation([x, groundY, z])
    .setRotation(quat((o.rx ?? 0) * D2R, (o.ry ?? 0) * D2R, (o.rz ?? 0) * D2R))
    .setScale([sx, sy, sz]);
  for (const leaf of pf.leaves) {
    inst.addChild(town.createNode().setMesh(leaf.mesh).setMatrix(leaf.matrix));
  }
  scene.addChild(inst);
  placed++;
}
console.log(`placed ${placed} instances of ${prefabs.size} unique assets`);

/* ------------------------------ 自建地面/水面/河道 ------------------------------ */
function texFromFile(file, name) {
  return town.createTexture(name).setImage(readFileSync(file)).setMimeType("image/jpeg");
}
const texDir = path.join(REPO, "../feudalworld/src/feudalworld/megascans");
const tex = (n) => existsSync(path.join(texDir, `${n}_albedo.jpg`)) ? texFromFile(path.join(texDir, `${n}_albedo.jpg`), n) : null;

function groundPlane(name, x0, x1, z0, z1, uvRepeat, texture, color, y = -0.04) {
  const pos = new Float32Array([x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1]);
  const nrm = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const us = uvRepeat * (x1 - x0) / Math.max(x1 - x0, z1 - z0), vs = uvRepeat * (z1 - z0) / Math.max(x1 - x0, z1 - z0);
  const uv = new Float32Array([0, 0, us, 0, us, vs, 0, vs]);
  const prim = town.createPrimitive()
    .setAttribute("POSITION", town.createAccessor().setArray(pos).setType("VEC3").setBuffer(townBuffer))
    .setAttribute("NORMAL", town.createAccessor().setArray(nrm).setType("VEC3").setBuffer(townBuffer))
    .setAttribute("TEXCOORD_0", town.createAccessor().setArray(uv).setType("VEC2").setBuffer(townBuffer))
    .setIndices(town.createAccessor().setArray(new Uint16Array([0, 2, 1, 0, 3, 2])).setType("SCALAR").setBuffer(townBuffer))
    .setMaterial(town.createMaterial(name)
      .setBaseColorFactor(color)
      .setRoughnessFactor(1).setMetallicFactor(0)
      .setBaseColorTexture(texture));
  const mesh = town.createMesh(name).addPrimitive(prim);
  const node = town.createNode(name).setMesh(mesh).setTranslation([0, y, 0]);
  scene.addChild(node);
}
// 草地两片绕开河道 + 城内泥土垫层（到河道西缘）+ 河床铺底 + 水面
groundPlane("grass", -75, RIVER_X - RIVER_W / 2 - 0.3, -75, 75, 46, tex("grass"), [0.62, 0.7, 0.5], -0.05);
groundPlane("grassE", RIVER_X + RIVER_W / 2 + 0.3, 75, -75, 75, 12, tex("grass"), [0.62, 0.7, 0.5], -0.05);
groundPlane("dirt", -44, RIVER_X - RIVER_W / 2, -44, 44, 30, tex("terrain"), [0.62, 0.55, 0.45], -0.02);
groundPlane("riverbed", RIVER_X - RIVER_W / 2 - 0.6, RIVER_X + RIVER_W / 2 + 0.6, -46, 46, 12, tex("terrain"), [0.42, 0.38, 0.32], -0.55);
{
  const pos = new Float32Array([RIVER_X - RIVER_W / 2, -0.22, -46, RIVER_X + RIVER_W / 2, -0.22, -46, RIVER_X + RIVER_W / 2, -0.22, 46, RIVER_X - RIVER_W / 2, -0.22, 46]);
  const nrm = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const prim = town.createPrimitive()
    .setAttribute("POSITION", town.createAccessor().setArray(pos).setType("VEC3").setBuffer(townBuffer))
    .setAttribute("NORMAL", town.createAccessor().setArray(nrm).setType("VEC3").setBuffer(townBuffer))
    .setIndices(town.createAccessor().setArray(new Uint16Array([0, 2, 1, 0, 3, 2])).setType("SCALAR").setBuffer(townBuffer))
    .setMaterial(town.createMaterial("river").setBaseColorFactor([0.12, 0.3, 0.32, 0.85]).setAlphaMode("BLEND").setRoughnessFactor(0.1).setMetallicFactor(0).setDoubleSided(true));
  const node = town.createNode("river").setMesh(town.createMesh("river").addPrimitive(prim));
  scene.addChild(node);
}

/* --------------------------------- 输出 --------------------------------- */
// 出生点标记：加载器优先用名为 spawn 的节点（米制坐标），不放就靠顶点最密地面兜底。
// (0,7) 在广场南缘、井南，朝 -Z 望过整个广场；顶点最密地面会落到北屋里挡视线。
scene.addChild(town.createNode("spawn").setTranslation([0, 0, 7]).setRotation([0, 1, 0, 0]));
town.getRoot().setDefaultScene(scene);
await town.transform(dedup(), prune(), unpartition());
const outFile = path.join(OUT_DIR, "scene.glb");
await io.write(outFile, town);
console.log(`wrote ${outFile}  ${(statSync(outFile).size / 1e6).toFixed(1)}MB`);
writeFileSync(path.join(OUT_DIR, "README.txt"), `河湾·中世纪镇 — Quixel Megascans 组装场景\n由 ts-assistant/scripts/build-megascan-town.mjs 生成（${new Date().toISOString().slice(0, 10)}）\n`);
