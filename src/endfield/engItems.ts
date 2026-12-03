import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Feudal3dItem } from "./feudal3dItems";
import { renderGeometryThumbnail } from "./itemThumbnail";
import type { ItemRamp } from "./itemRamps";

/**
 * 工程物品：内置的结构件（梯子/斜坡），进物品栏的"工程物品"分类，
 * 摆进场景后带一块可行走斜面（ItemRamp），人能沿坡走上去。
 * 尺寸单位与场景一致（角色高约 20，村场景 1 村单位 = 12.5）。
 */

const UP = new THREE.Vector3(0, 1, 0);

type Built = { geometry: THREE.BufferGeometry; ramp?: ItemRamp };

/** 斜靠木梯：高 32（≈2.5m），水平前伸 15，≈65° 陡梯。 */
function ladderGeometry(): Built {
  const h = 32;
  const run = 15;
  const w = 7;
  const railR = 0.55;
  const rungR = 0.4;
  const parts: THREE.BufferGeometry[] = [];
  const slope = Math.hypot(h, run);
  const q = new THREE.Quaternion().setFromUnitVectors(
    UP,
    new THREE.Vector3(0, h, run).normalize(),
  );
  for (const side of [-1, 1]) {
    const rail = new THREE.CylinderGeometry(railR, railR, slope + 1.2, 10);
    rail.applyQuaternion(q);
    rail.translate(side * (w / 2), h / 2 + 0.4, run / 2);
    parts.push(rail);
  }
  const rq = new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(1, 0, 0));
  for (let i = 1; i <= 9; i++) {
    const t = i / 10;
    const rung = new THREE.CylinderGeometry(rungR, rungR, w - 0.8, 8);
    rung.applyQuaternion(rq);
    rung.translate(0, 0.5 + t * h, t * run);
    parts.push(rung);
  }
  const geometry = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (!geometry) throw new Error("梯子几何合并失败");
  seatOnGround(geometry);
  return {
    geometry,
    ramp: { yaw: 0, halfLen: run / 2 + 0.8, halfWid: w / 2 + 0.6, h0: 0, h1: h + 0.4 },
  };
}

/** 斜坡板：水平 44、升高 14（≈18° 缓坡），宽 18，两边带矮挡板。 */
function rampBoardGeometry(): Built {
  const run = 44;
  const rise = 14;
  const w = 18;
  const thick = 1.1;
  const slope = Math.hypot(run, rise);
  const ang = Math.atan2(rise, run);
  const board = new THREE.BoxGeometry(w, thick, slope);
  board.rotateX(-ang);
  const parts: THREE.BufferGeometry[] = [board];
  for (const side of [-1, 1]) {
    const curb = new THREE.BoxGeometry(0.8, 1.4, slope);
    curb.rotateX(-ang);
    curb.translate(side * (w / 2 - 0.4), thick / 2 + 0.7, 0);
    parts.push(curb);
  }
  const geometry = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (!geometry) throw new Error("斜坡板几何合并失败");
  seatOnGround(geometry);
  return {
    geometry,
    ramp: { yaw: 0, halfLen: run / 2, halfWid: w / 2 - 1.0, h0: 0, h1: rise + thick },
  };
}

/** 木平台默认长宽（菜单「修改长宽」可改成 8~200 的任意脚印）。 */
export const PLATFORM_W = 40;
export const PLATFORM_L = 40;

/** 木平台：w×l 架空地板，面板厚 2、板下龙骨高 2，台面在 y=4。
 * 可悬空摆放（posY 控高），台面是一整块可行走平面（h0=h1），
 * 梯子接平台、平台接平台就能往上搭楼层。 */
function platformGeometryAt(w: number, l: number): Built {
  const deck = 2;
  const joist = 2;
  const parts: THREE.BufferGeometry[] = [];
  const slab = new THREE.BoxGeometry(w, deck, l);
  slab.translate(0, joist + deck / 2, 0);
  parts.push(slab);
  for (const s of [-1, 1]) {
    const rim = new THREE.BoxGeometry(w, joist, 1.2);
    rim.translate(0, joist / 2, s * (l / 2 - 0.6));
    parts.push(rim);
    const beam = new THREE.BoxGeometry(1.2, joist, l - 2.4);
    beam.translate(s * (w / 2 - 0.6), joist / 2, 0);
    parts.push(beam);
  }
  const mid = new THREE.BoxGeometry(1.2, joist, l - 2.4);
  mid.translate(0, joist / 2, 0);
  parts.push(mid);
  const geometry = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (!geometry) throw new Error("木平台几何合并失败");
  seatOnGround(geometry);
  const top = joist + deck;
  return {
    geometry,
    ramp: { yaw: 0, halfLen: l / 2, halfWid: w / 2, h0: top, h1: top },
  };
}

/** 给几何刷一层均匀顶点色（玻璃平台：玻璃淡青、金属框钢灰，靠顶点色区分）。 */
function tintGeometry(g: THREE.BufferGeometry, hex: string) {
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
}

/** 玻璃平台：w×l 玻璃面板（淡青顶点色）+ 金属底框（钢灰），台面同木平台在 y=4。
 * 渲染端按 key 上半透明材质（高透明但看得见），同样支持「修改长宽」。 */
function glassPlatformGeometryAt(w: number, l: number): Built {
  const deck = 1.6;
  const joist = 2.4;
  const parts: THREE.BufferGeometry[] = [];
  const slab = new THREE.BoxGeometry(w - 1.4, deck, l - 1.4);
  slab.translate(0, joist + deck / 2, 0);
  tintGeometry(slab, "#c2ecf6");
  parts.push(slab);
  const rim = (g: THREE.BufferGeometry, x: number, z: number) => {
    g.translate(x, joist / 2, z);
    tintGeometry(g, "#7e8b96");
    parts.push(g);
  };
  for (const s of [-1, 1]) {
    rim(new THREE.BoxGeometry(w, joist, 1.4), 0, s * (l / 2 - 0.7));
    rim(new THREE.BoxGeometry(1.4, joist, l - 2.8), s * (w / 2 - 0.7), 0);
  }
  rim(new THREE.BoxGeometry(1.2, joist, l - 2.8), 0, 0);
  // 框上边一圈压条（框住玻璃边缘，不然边缘没厚度）
  const lipT = 0.5;
  for (const s of [-1, 1]) {
    const lipX = new THREE.BoxGeometry(w, lipT, 1.4);
    lipX.translate(0, joist + lipT / 2, s * (l / 2 - 0.7));
    tintGeometry(lipX, "#7e8b96");
    parts.push(lipX);
    const lipZ = new THREE.BoxGeometry(1.4, lipT, l - 2.8);
    lipZ.translate(s * (w / 2 - 0.7), joist + lipT / 2, 0);
    tintGeometry(lipZ, "#7e8b96");
    parts.push(lipZ);
  }
  const geometry = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (!geometry) throw new Error("玻璃平台几何合并失败");
  seatOnGround(geometry);
  const top = joist + deck;
  return {
    geometry,
    ramp: { yaw: 0, halfLen: l / 2, halfWid: w / 2, h0: top, h1: top },
  };
}

/** 训练手枪物品 key：物品栏选中后是装备武器，不作为摆放物进入手持放置流程。 */
export const RANGE_GUN_KEY = "eng-training-gun";
/** 射击靶子物品 key：正常摆放；枪弹命中后靶面会摆动/闪红。 */
export const RANGE_TARGET_KEY = "eng-shooting-target";
/** 弹痕记录墙物品 key：子弹命中后在墙面留下持久弹孔。 */
export const RANGE_WALL_KEY = "eng-impact-wall";

/** 训练手枪（程序化建模，枪管朝局部 +Z；角色高约 20 的同一套场景单位）。 */
export function trainingGunGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: string, x: number, y: number, z: number) => {
    g.translate(x, y, z);
    tintGeometry(g, color);
    parts.push(g);
  };
  add(new THREE.BoxGeometry(1.18, 1.12, 3.35), "#323a42", 0, 2.55, 0.25); // 套筒/机匣
  const barrel = new THREE.CylinderGeometry(0.28, 0.28, 2.9, 14);
  barrel.rotateX(Math.PI / 2);
  add(barrel, "#171b20", 0, 2.72, 2.05);
  add(new THREE.BoxGeometry(0.9, 0.34, 1.1), "#20262d", 0, 3.25, 0.3); // 准星座
  add(new THREE.BoxGeometry(0.34, 0.42, 0.34), "#101317", 0, 3.55, 1.55); // 准星
  const grip = new THREE.BoxGeometry(1.0, 2.45, 0.95);
  grip.rotateX(-0.24);
  add(grip, "#5a3f2c", 0, 1.16, -0.95);
  add(new THREE.BoxGeometry(0.88, 0.35, 0.78), "#2a2320", 0, 0.05, -1.18); // 弹匣底
  add(new THREE.BoxGeometry(0.18, 0.78, 0.22), "#101317", 0, 1.55, 0.05); // 扳机
  const guard = new THREE.TorusGeometry(0.48, 0.08, 8, 18, Math.PI * 1.55);
  guard.rotateZ(Math.PI * 0.72);
  add(guard, "#20262d", 0, 1.55, 0.18);
  const geometry = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (!geometry) throw new Error("训练手枪几何合并失败");
  seatOnGround(geometry);
  return geometry;
}

/** 射击靶子：底座+立杆+圆形靶面，靶面正朝局部 +Z。 */
function shootingTargetGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: string, x: number, y: number, z: number) => {
    g.translate(x, y, z);
    tintGeometry(g, color);
    parts.push(g);
  };
  add(new THREE.BoxGeometry(5.4, 0.55, 2.4), "#6b5138", 0, 0.28, 0);
  add(new THREE.BoxGeometry(0.62, 4.8, 0.62), "#6c7076", 0, 2.65, -0.18);
  add(new THREE.BoxGeometry(4.8, 0.42, 0.5), "#6c7076", 0, 4.45, -0.18);
  const back = new THREE.CylinderGeometry(3.2, 3.2, 0.34, 48);
  back.rotateX(Math.PI / 2);
  add(back, "#f0ead8", 0, 6.65, 0);
  const ringOuter = new THREE.TorusGeometry(2.45, 0.34, 12, 56);
  add(ringOuter, "#d43d32", 0, 6.65, 0.22);
  const ringMid = new THREE.TorusGeometry(1.55, 0.3, 12, 48);
  add(ringMid, "#2b69c8", 0, 6.65, 0.25);
  const center = new THREE.CylinderGeometry(0.72, 0.72, 0.28, 36);
  center.rotateX(Math.PI / 2);
  add(center, "#e13f32", 0, 6.65, 0.31);
  const bull = new THREE.CylinderGeometry(0.25, 0.25, 0.3, 24);
  bull.rotateX(Math.PI / 2);
  add(bull, "#ffd449", 0, 6.65, 0.35);
  const geometry = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (!geometry) throw new Error("射击靶子几何合并失败");
  seatOnGround(geometry);
  return geometry;
}

/** 弹痕记录墙：宽扁混凝土板，正面临局部 +Z；命中点由 EndfieldPage 动态叠弹孔。 */
function impactWallGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: string, x: number, y: number, z: number) => {
    g.translate(x, y, z);
    tintGeometry(g, color);
    parts.push(g);
  };
  add(new THREE.BoxGeometry(24, 18, 0.9), "#aeb7bc", 0, 9, 0);
  // 深色边框让墙面轮廓在草地/房屋背景里更清楚，也方便判断弹道有没有打在边缘。
  add(new THREE.BoxGeometry(24.8, 0.7, 1.15), "#59636a", 0, 0.35, 0);
  add(new THREE.BoxGeometry(24.8, 0.7, 1.15), "#59636a", 0, 17.65, 0);
  add(new THREE.BoxGeometry(0.7, 18, 1.15), "#59636a", -11.65, 9, 0);
  add(new THREE.BoxGeometry(0.7, 18, 1.15), "#59636a", 11.65, 9, 0);
  const geometry = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (!geometry) throw new Error("弹痕记录墙几何合并失败");
  seatOnGround(geometry);
  return geometry;
}

/** 四足驾驶台物品 key：本质就是一把椅子；落到四足附近时吸附到机器人背上。 */
export const DRIVING_SEAT_KEY = "eng-driving-seat";

/** 驾驶台椅子：中心立柱式座椅（座面约 y=4.8，角色高约 20）。
 * 底部窄底座正好落在四足背架上，吸附时不像普通四腿椅那样跨空。 */
function drivingSeatGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: string, x: number, y: number, z: number) => {
    g.translate(x, y, z);
    tintGeometry(g, color);
    parts.push(g);
  };
  const wood = "#765538";
  const dark = "#4d3828";
  const cushion = "#365f66";
  const metal = "#59636a";
  // 背架底座 + 中心立柱：底面 y=0，安装时直接贴在四足躯干顶面。
  add(new THREE.BoxGeometry(3.1, 0.34, 2.2), metal, 0, 0.17, 0);
  add(new THREE.BoxGeometry(1.05, 3.9, 1.05), dark, 0, 2.12, -0.15);
  add(new THREE.BoxGeometry(1.55, 0.45, 1.55), metal, 0, 4.0, -0.1);
  // 座面、软垫与靠背后板；椅背朝局部 -Z，人物坐上面向 +Z。
  add(new THREE.BoxGeometry(5.5, 0.65, 4.3), dark, 0, 4.25, 0);
  add(new THREE.BoxGeometry(5.15, 0.45, 3.95), cushion, 0, 4.8, 0.08);
  const back = new THREE.BoxGeometry(5.5, 5.0, 0.58);
  back.rotateX(-0.1);
  add(back, wood, 0, 7.15, -2.05);
  add(new THREE.BoxGeometry(4.6, 0.5, 0.34), cushion, 0, 7.2, -1.72);
  // 两侧矮扶手，视觉上能确认这是「驾驶位」，但仍只是一把椅子。
  for (const sx of [-1, 1]) {
    add(new THREE.BoxGeometry(0.45, 1.7, 0.45), wood, sx * 2.55, 5.55, -1.45);
    add(new THREE.BoxGeometry(0.45, 0.38, 3.25), wood, sx * 2.55, 6.35, -0.1);
  }
  // 副驾驶座：贴在驾驶员右侧（-X），驾驶位本身的中心/朝向/安装锚点保持不动。
  const px = -5.15;
  add(new THREE.BoxGeometry(2.7, 0.34, 2.2), metal, px, 0.17, 0);
  add(new THREE.BoxGeometry(1.05, 3.9, 1.05), dark, px, 2.12, -0.15);
  add(new THREE.BoxGeometry(1.55, 0.45, 1.55), metal, px, 4.0, -0.1);
  add(new THREE.BoxGeometry(4.8, 0.65, 4.3), dark, px, 4.25, 0);
  add(new THREE.BoxGeometry(4.45, 0.45, 3.95), "#406d74", px, 4.8, 0.08);
  const passengerBack = new THREE.BoxGeometry(4.8, 5.0, 0.58);
  passengerBack.rotateX(-0.1);
  add(passengerBack, wood, px, 7.15, -2.05);
  add(new THREE.BoxGeometry(3.9, 0.5, 0.34), "#406d74", px, 7.2, -1.72);
  add(new THREE.BoxGeometry(0.45, 1.7, 0.45), wood, px - 2.2, 5.55, -1.45);
  add(new THREE.BoxGeometry(0.45, 0.38, 3.25), wood, px - 2.2, 6.35, -0.1);
  const geometry = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (!geometry) throw new Error("驾驶台几何合并失败");
  // seatOnGround 会按包围盒重居中 X；这里先记下偏移再补回，保证驾驶位 x=0 的既有摆位不被副驾驶改变。
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox!;
  const centerX = (bb.min.x + bb.max.x) / 2;
  seatOnGround(geometry);
  geometry.translate(centerX, 0, 0);
  return geometry;
}

/** 电梯井段的默认高度（也是叠放吸附的层高）：轿厢立柱顶到这。手持时 LB/RB 可拉高/压低。 */
export const ELEVATOR_SHAFT = 24;

/** 电梯轿厢：16×16 平台板 + 四角立柱到井段顶 + 顶部框梁。
 * 底面坐 y=0、台面 y≈1.5；h = 井段高（可自定义拉高）；往同列电梯顶上叠 = 井道加层。 */
function elevatorGeometryAt(h: number): Built {
  const w = 16;
  const l = 16;
  const deck = 1.5;
  const post = 0.9;
  const parts: THREE.BufferGeometry[] = [];
  const slab = new THREE.BoxGeometry(w, deck, l);
  slab.translate(0, deck / 2, 0);
  parts.push(slab);
  const px = w / 2 - post / 2;
  const pz = l / 2 - post / 2;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const p = new THREE.BoxGeometry(post, h, post);
      p.translate(sx * px, h / 2, sz * pz);
      parts.push(p);
    }
  }
  // 顶部框梁（x 向 + z 向各两根）
  const bx = new THREE.BoxGeometry(w, post, post);
  bx.translate(0, h - post / 2, pz);
  parts.push(bx);
  const bx2 = bx.clone();
  bx2.translate(0, 0, -2 * pz);
  parts.push(bx2);
  const bz = new THREE.BoxGeometry(post, post, l - 2 * post);
  bz.translate(px, h - post / 2, 0);
  parts.push(bz);
  const bz2 = bz.clone();
  bz2.translate(-2 * px, 0, 0);
  parts.push(bz2);
  // 侧面半高围栏（背侧一面，防止后退掉下去）
  const rail = new THREE.BoxGeometry(w - 2 * post, 1.2, post);
  rail.translate(0, deck + 4.5, -pz);
  parts.push(rail);
  const geometry = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (!geometry) throw new Error("电梯几何合并失败");
  seatOnGround(geometry);
  return {
    geometry,
    ramp: { yaw: 0, halfLen: l / 2 - post, halfWid: w / 2 - post, h0: deck, h1: deck },
  };
}

/** XZ 归零居中、底面坐到 y=0，与 feudal3d 物品同一套落地约定。 */
function seatOnGround(geometry: THREE.BufferGeometry) {
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox!;
  geometry.translate(
    -(bb.min.x + bb.max.x) / 2,
    -bb.min.y,
    -(bb.min.z + bb.max.z) / 2,
  );
}

let list: Feudal3dItem[] | null = null;
let rangeList: Feudal3dItem[] | null = null;
const geoms = new Map<string, THREE.BufferGeometry>();

/** 靶场道具清单：挂在「零件和武器」首页，不进工程结构分类。 */
export function rangeItemList(): Feudal3dItem[] {
  if (rangeList) return rangeList;
  const defs: Array<[string, string, THREE.BufferGeometry]> = [
    [RANGE_GUN_KEY, "训练手枪", trainingGunGeometry()],
    [RANGE_TARGET_KEY, "射击靶子", shootingTargetGeometry()],
    [RANGE_WALL_KEY, "弹痕记录墙", impactWallGeometry()],
  ];
  rangeList = defs.map(([id, name, geometry]) => {
    geoms.set(id, geometry);
    return {
      id,
      key: id,
      name,
      hasMesh: true,
      source: "eng" as const,
      thumb: renderGeometryThumbnail(geometry),
    };
  });
  return rangeList;
}

/** 工程物品清单：首次访问时建几何并用共享渲染器出缩略图。 */
export function engItemList(): Feudal3dItem[] {
  if (list) return list;
  const defs: Array<[string, string, Built]> = [
    ["eng-ladder", "木梯", ladderGeometry()],
    ["eng-ramp", "斜坡板", rampBoardGeometry()],
    ["eng-platform", "木平台", platformGeometryAt(PLATFORM_W, PLATFORM_L)],
    ["eng-glass-platform", "玻璃平台", glassPlatformGeometryAt(PLATFORM_W, PLATFORM_L)],
    [DRIVING_SEAT_KEY, "驾驶台", { geometry: drivingSeatGeometry() }],
    ["eng-elevator", "电梯", elevatorGeometryAt(ELEVATOR_SHAFT)],
  ];
  list = defs.map(([id, name, built]) => {
    geoms.set(id, built.geometry);
    return {
      id,
      key: id,
      name,
      hasMesh: true,
      source: "eng" as const,
      ramp: built.ramp,
      thumb: renderGeometryThumbnail(built.geometry),
    };
  });
  return list;
}

/** 手上拿 / 摆上地面用的几何体；与 f3d 零件同一管线（已归一化落地）。 */
export function engItemGeometry(key: string): Promise<THREE.BufferGeometry> {
  engItemList();
  rangeItemList();
  const geometry = geoms.get(key);
  if (!geometry) return Promise.reject(new Error(`未知工程物品 ${key}`));
  return Promise.resolve(geometry);
}

/** 木平台按长宽单独建几何（已摆放不同尺寸的各自实例），按尺寸缓存共享。 */
const platformGeoms = new Map<string, THREE.BufferGeometry>();
export function platformGeometry(w: number, l: number): THREE.BufferGeometry {
  const key = `${Math.round(w)}x${Math.round(l)}`;
  let geometry = platformGeoms.get(key);
  if (!geometry) {
    geometry = platformGeometryAt(Math.round(w), Math.round(l)).geometry;
    platformGeoms.set(key, geometry);
  }
  return geometry;
}

/** 木平台坡面（整块台面可行走）：「修改长宽」后坡面脚印跟着改。 */
export function platformRamp(w: number, l: number): ItemRamp {
  return { yaw: 0, halfLen: l / 2, halfWid: w / 2, h0: 4, h1: 4 };
}

/** 玻璃平台按长宽单独建几何，按尺寸缓存共享。 */
const glassGeoms = new Map<string, THREE.BufferGeometry>();
export function glassPlatformGeometry(w: number, l: number): THREE.BufferGeometry {
  const key = `${Math.round(w)}x${Math.round(l)}`;
  let geometry = glassGeoms.get(key);
  if (!geometry) {
    geometry = glassPlatformGeometryAt(Math.round(w), Math.round(l)).geometry;
    glassGeoms.set(key, geometry);
  }
  return geometry;
}

/** 电梯按井段高单独建几何（手持拉高/已摆放不同高度的各自实例），按高度缓存共享。 */
const liftGeoms = new Map<number, THREE.BufferGeometry>();
export function liftGeometry(h: number): THREE.BufferGeometry {
  const key = Math.round(h);
  let geometry = liftGeoms.get(key);
  if (!geometry) {
    geometry = elevatorGeometryAt(key).geometry;
    liftGeoms.set(key, geometry);
  }
  return geometry;
}
