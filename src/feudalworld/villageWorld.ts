import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { groundHeight, type WorldCollider, type WorldCollision } from "./worldPhysics";
import { NPC_ROSTER } from "./npcRoster";

export const VILLAGE_SCENE = "河湾小镇（轻量）";
export const WORLD_SCALE = 3.15;
export const VILLAGE_SPAWN = { x: 0, z: 27 * WORLD_SCALE };
export const VILLAGE_LANDMARKS = [
  { id: "notice", name: "镇口告示牌", x: 4, z: 22, text: "欢迎来到河湾。沿石板路向前，去喷泉广场看看。" },
  { id: "fountain", name: "喷泉广场", x: 0, z: 1, text: "听见水声了吗？西侧红屋顶的旅舍为你留了一间房。" },
  { id: "home", name: "河湾旅舍", x: -13, z: 8, text: "旅舍到了。门是敞开的，走进去看看，再去河边散散步吧。" },
  { id: "river", name: "河畔木栈台", x: 20, z: -10, text: "小镇初探完成。这里没有时间限制，随意探索吧。" },
] as const;

export type VillageWorld = {
  group: THREE.Group;
  collision: WorldCollision;
  water: THREE.Mesh[];
  clouds: THREE.Group;
};

/** All geometry is generated locally. No GLB, textures, font downloads, or random asset requests. */
export function createVillageWorld(): VillageWorld {
  const group = new THREE.Group();
  group.name = "FeudalWorld / Riverbend";
  group.scale.setScalar(WORLD_SCALE);
  const materialCache = new Map<string, THREE.MeshStandardMaterial>();
  const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
  const sphereGeometry = new THREE.IcosahedronGeometry(1, 1);
  const coneGeometry = new THREE.ConeGeometry(1, 1, 7);
  const cylinderGeometry = new THREE.CylinderGeometry(1, 1, 1, 10);
  const colliders: WorldCollider[] = [];
  const housePlots: { x: number; z: number; width: number; depth: number; floors: number; height: number; doorX: number; doorZ: number }[] = [];
  const laneSegments: { x: number; z: number; nx: number; nz: number; width: number }[] = [];
  const stairPlots: { x: number; z: number; width: number; depth: number }[] = [];
  const surfaces: NonNullable<WorldCollision["surfaces"]> = [];
  const collision: WorldCollision = { colliders, surfaces, scale: WORLD_SCALE, bounds: {
    minX: -78 * WORLD_SCALE, maxX: 60 * WORLD_SCALE, minZ: -60 * WORLD_SCALE, maxZ: 60 * WORLD_SCALE,
  } };
  const material = (color: string) => {
    if (!materialCache.has(color)) materialCache.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.88 }));
    return materialCache.get(color)!;
  };
  function mesh(geometry: THREE.BufferGeometry, color: string, size: number[], pos: number[], parent = group) {
    const item = new THREE.Mesh(geometry, material(color));
    item.scale.set(size[0], size[1], size[2]);
    item.position.set(pos[0], pos[1], pos[2]);
    item.castShadow = true;
    item.receiveShadow = true;
    parent.add(item);
    return item;
  }
  const box = (color: string, size: number[], pos: number[], parent = group) => mesh(boxGeometry, color, size, pos, parent);
  function solid(x: number, z: number, width: number, depth: number) {
    colliders.push({ minX: (x - width / 2) * WORLD_SCALE, maxX: (x + width / 2) * WORLD_SCALE,
      minZ: (z - depth / 2) * WORLD_SCALE, maxZ: (z + depth / 2) * WORLD_SCALE,
      maxY: groundHeight(x * WORLD_SCALE, z * WORLD_SCALE, collision) + 3.2 * WORLD_SCALE });
  }
  box("#94ad75", [184, 0.25, 152], [-9, -0.2, 0]);
  // A worn, bending main street opens onto a small many-sided valley square.
  mesh(cylinderGeometry, "#d4c5a2", [8, 0.065, 7.5], [0, 0.005, 1]);
  lane([[0, 32], [-1, 23], [2, 15], [0, 9], [-4, 5], [-4, -3], [2, -10], [11, -19], [11, -24]], 0, 3.5);
  lane([[-4, 5], [-8, 9], [-13, 10]], 0, 2.5);
  lane([[4, 2], [13, -1], [22.5, 0]], 0, 2.8);
  lane([[-4, 16], [-11, 20], [-16, 23]], 0, 2.3);
  for (let i = 0; i < 21; i++) {
    box("#e1d4b6", [0.65 + i % 3 * 0.13, 0.025, 0.8],
      [Math.sin(i * 0.7) * 1.4, 0.055, 30 - i * 1.1]);
  }

  // Walkable terraces and stone stairways around the preserved town centre.
  function platform(x: number, z: number, w: number, d: number, h: number, color = "#91a574") {
    box("#9b927a", [w, h, d], [x, h / 2, z]);
    box(color, [w, 0.06, d], [x, h - 0.03, z]);
    surfaces.push({ minX: (x - w / 2) * WORLD_SCALE, maxX: (x + w / 2) * WORLD_SCALE,
      minZ: (z - d / 2) * WORLD_SCALE, maxZ: (z + d / 2) * WORLD_SCALE, height: h * WORLD_SCALE });
  }
  function stairs(x: number, z: number, width: number, length: number, from: number, to: number, axis: "x" | "z", sign = 1) {
    stairPlots.push({ x, z, width: axis === "x" ? length : width, depth: axis === "z" ? length : width });
    const count = Math.ceil((to - from) / 0.16), tread = length / count;
    for (let i = 0; i < count; i++) {
      const offset = sign * (-length / 2 + (i + 0.5) * tread);
      platform(x + (axis === "x" ? offset : 0), z + (axis === "z" ? offset : 0),
        axis === "x" ? tread : width, axis === "z" ? tread : width,
        from + (to - from) * (i + 1) / count, i % 2 ? "#c3b79d" : "#d0c4a8");
    }
  }
  platform(-29, -14, 16, 22, 1.6);
  platform(-32, -18, 10, 14, 3.2);
  platform(-32, -21, 10, 8, 4.8);
  // Four uneven hillsides cup the low town; landings turn between each ascent.
  platform(-3, -33, 30, 10, 1.6);
  platform(-16, -30, 8, 6, 1.6);
  platform(4, -43, 28, 10, 3.2);
  platform(14, -40, 12, 5, 3.2);
  platform(-2, -52, 22, 8, 4.8);
  platform(6, -55, 10, 6, 4.8);
  platform(36, 13, 8, 18, 1.6);
  platform(46, 16, 12, 20, 3.2);
  platform(49, 24, 10, 7, 3.2);
  platform(55, 10, 6, 18, 4.8);
  platform(-20, 34, 20, 10, 1.6);
  platform(-28, 37, 9, 9, 1.6);
  platform(-16, 44, 20, 10, 3.2);
  platform(-3, 53, 22, 8, 4.8);
  platform(5, 56, 10, 6, 4.8);
  stairs(-18, -9, 4, 6, 0, 1.6, "x", -1);
  stairs(-29, -9, 3, 4, 1.6, 3.2, "z", -1);
  stairs(-32, -14, 4, 6, 3.2, 4.8, "z", -1);
  stairs(11, -24, 3.5, 8, 0, 1.6, "z", -1);
  stairs(-8, -24, 3, 8, 0, 1.6, "z", -1);
  stairs(7, -36, 3, 4, 1.6, 3.2, "z", -1);
  stairs(-5, -46, 3, 4, 3.2, 4.8, "z", -1);
  stairs(36, 1, 4, 6, 0, 1.6, "z");
  stairs(38, 7, 3, 4, 1.6, 3.2, "x");
  stairs(50, 10, 3, 4, 3.2, 4.8, "x");
  stairs(-16, 26, 3.5, 6, 0, 1.6, "z");
  stairs(-14, 37, 3, 4, 1.6, 3.2, "z");
  stairs(-10, 47, 3, 4, 3.2, 4.8, "z");
  // Short bends and irregular stepping stones replace straight residential boulevards.
  function lane(points: number[][], height: number, width = 1.8) {
    for (let i = 1; i < points.length; i++) {
      const [x, z] = points[i - 1], [nx, nz] = points[i];
      laneSegments.push({ x, z, nx, nz, width });
      const paving = box("#d4c5a2", [width, 0.035, Math.hypot(nx - x, nz - z) + width / 2],
        [(x + nx) / 2, height + 0.018, (z + nz) / 2]);
      paving.rotation.y = Math.atan2(nx - x, nz - z);
    }
  }
  lane([[11, -28], [9, -30], [7, -31], [7, -34]], 1.6);
  lane([[7, -38], [5, -39], [-5, -39], [-5, -44]], 3.2);
  lane([[-5, -48], [-2, -49], [5, -49]], 4.8);
  lane([[36, 4], [36, 7]], 1.6);
  lane([[40, 7], [45, 7], [47, 10], [48, 10]], 3.2);
  lane([[-16, 29], [-16, 33], [-14, 35]], 1.6);
  lane([[-14, 39], [-12, 41], [-10, 43], [-10, 45]], 3.2);
  for (let i = 0; i < 11; i++) {
    mesh(sphereGeometry, i % 2 ? "#8e947b" : "#a1a18b", [1.1 + i % 3 * 0.3, 0.75, 1],
      [-40 + Math.sin(i * 1.7) * 1.5, 0.3, 2 + i * 2.5]);
  }

  function house(x: number, z: number, width: number, depth: number, roof: string, walls: string, yaw = 0, _floors = 1, baseHeight?: number, style = 0) {
    const floors = 1;
    const c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
    housePlots.push({ x, z, width: width * c + depth * s, depth: width * s + depth * c, floors, height: baseHeight ?? groundHeight(x * WORLD_SCALE, z * WORLD_SCALE, collision) / WORLD_SCALE,
      doorX: x + Math.sin(yaw) * (depth / 2 + 1), doorZ: z + Math.cos(yaw) * (depth / 2 + 1) });
    const home = new THREE.Group();
    home.position.set(x, baseHeight ?? groundHeight(x * WORLD_SCALE, z * WORLD_SCALE, collision) / WORLD_SCALE, z);
    home.rotation.y = yaw;
    group.add(home);
    const storey = 3.2, h = storey * floors, t = 0.22, doorWidth = 1.7;
    const addWall = (w: number, d: number, px: number, pz: number, wallH = h, py = h / 2) => {
      box(walls, [w, wallH, d], [px, py, pz], home);
      if (py - wallH / 2 > 1.7) return;
      const c = Math.cos(yaw), s = Math.sin(yaw);
      solid(x + px * c + pz * s, z - px * s + pz * c,
        Math.abs(w * c) + Math.abs(d * s), Math.abs(w * s) + Math.abs(d * c));
      colliders[colliders.length - 1].minY = home.position.y * WORLD_SCALE;
      colliders[colliders.length - 1].maxY = (home.position.y + h) * WORLD_SCALE;
    };
    box("#b9aa8d", [width + 0.5, 0.16, depth + 0.5], [0, 0, 0], home);
    box("#b88d62", [width - t, 0.04, depth - t], [0, 0.1, 0], home);
    addWall(t, depth, -width / 2, 0);
    addWall(t, depth, width / 2, 0);
    addWall(width, t, 0, -depth / 2);
    const sideWidth = (width - doorWidth) / 2;
    addWall(sideWidth, t, -(doorWidth + sideWidth) / 2, depth / 2);
    addWall(sideWidth, t, (doorWidth + sideWidth) / 2, depth / 2);
    addWall(doorWidth, t, 0, depth / 2, h - 2.45, 2.45 + (h - 2.45) / 2);
    // Two roof planes form a true gable; the doorway and furnished room remain walkable.
    const roofRise = style === 1 ? 1.15 : style === 2 ? 2.45 : style === 3 ? 0.8 : 1.8;
    const roofWidth = width / 2 + (style === 1 ? 1.15 : style === 3 ? 0.2 : 0.5);
    const roofAngle = Math.atan2(roofRise, roofWidth);
    const roofHalf = Math.hypot(roofWidth, roofRise);
    const gableGeometry = new THREE.BufferGeometry();
    gableGeometry.setAttribute("position", new THREE.Float32BufferAttribute([-width / 2, h, 0, width / 2, h, 0, 0, h + roofRise, 0], 3));
    gableGeometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2));
    gableGeometry.computeVertexNormals();
    for (const side of [-1, 1]) {
      const gable = new THREE.Mesh(gableGeometry, material(walls));
      gable.position.z = side * depth / 2; if (side < 0) gable.rotation.y = Math.PI;
      home.add(gable);
    }
    for (const sign of [-1, 1]) {
      const panel = box(roof, [roofHalf, style === 3 ? 0.3 : 0.2, depth + (style === 1 ? 1.8 : 1)], [sign * (width / 4 + (roofWidth - width / 2) / 2), h + roofRise / 2, 0], home);
      panel.rotation.z = -sign * roofAngle;
      if (style === 1 || style === 3) {
        const eave = box(style === 1 ? "#80634a" : "#665247", [0.22, 0.28, depth + 1.8], [sign * roofWidth, h + 0.08, 0], home);
        eave.rotation.z = -sign * roofAngle * 0.15;
      }
      box("#604e3d", [0.13, h, 0.14], [sign * width / 2, h / 2, depth / 2 + 0.04], home);
      box("#846c53", [0.13, 2.45, 0.23], [sign * (doorWidth / 2 + 0.05), 1.22, depth / 2 + 0.03], home);
      // Keep the raised horizontal trim clear of the wall face to avoid depth-buffer flicker.
      box("#604e3d", [width, 0.15, 0.14], [0, 0.6, sign * (depth / 2 + 0.045)], home);
      box("#346c74", [1.25, 1.25, 0.1], [sign * width * 0.31, 1.9, depth / 2 + 0.15], home);
      box("#ebdfc4", [1.4, 0.09, 0.18], [sign * width * 0.31, 1.9, depth / 2 + 0.2], home);
      box("#ebdfc4", [0.07, 1.4, 0.18], [sign * width * 0.31, 1.9, depth / 2 + 0.2], home);
      box("#69844b", [1.6, 0.25, 0.4], [sign * width * 0.31, 1.2, depth / 2 + 0.3], home);
      for (let j = 0; j < 4; j++) mesh(sphereGeometry, j % 2 ? "#db977c" : "#dfc471", [0.16, 0.16, 0.16], [sign * width * 0.31 - 0.5 + j * 0.33, 1.4, depth / 2 + 0.3], home);
    }
    if (style === 2) {
      box("#76604b", [width + 0.4, 0.22, depth + 0.35], [0, h - 0.2, 0], home);
      box(roof, [width + 0.9, 0.28, depth + 0.8], [0, h + 0.45, 0], home);
      box("#76604b", [width + 0.35, 0.13, 0.16], [0, h + 0.22, depth / 2 + 0.18], home);
      for (const side of [-1, 1]) box("#76604b", [0.14, 0.14, depth + 0.35], [side * (width / 2 + 0.17), h + 0.22, 0], home);
    } else if (style === 3) {
      for (const side of [-1, 1]) {
        box("#80634a", [0.18, 1.15, depth + 0.35], [side * (width / 2 + 0.18), h - 0.65, 0], home);
        box("#80634a", [width + 0.4, 0.18, 0.18], [0, h - 0.12, depth / 2 + 0.18], home);
      }
    }
    // Each upper storey has its own floor slab, timber belt, and framed windows.
    for (let floor = 1; floor < floors; floor++) {
      const y = floor * storey;
      box("#b88d62", [width - t, 0.16, depth - t], [0, y, 0], home);
      for (const sign of [-1, 1]) {
        box("#604e3d", [width + 0.14, 0.17, 0.15], [0, y, sign * (depth / 2 + 0.07)], home);
        box("#604e3d", [0.15, 0.17, depth + 0.14], [sign * (width / 2 + 0.07), y, 0], home);
        box("#604e3d", [0.14, h, 0.14], [sign * width / 2, h / 2, -depth / 2], home);
        for (const side of [-1, 1]) {
          const wx = side * width * 0.27;
          box("#346c74", [0.95, 1.3, 0.12], [wx, y + 1.6, sign * (depth / 2 + 0.09)], home);
          box("#ebdfc4", [1.12, 0.1, 0.2], [wx, y + 0.9, sign * (depth / 2 + 0.14)], home);
          box("#ebdfc4", [1.12, 0.08, 0.18], [wx, y + 2.28, sign * (depth / 2 + 0.14)], home);
          box("#ebdfc4", [0.08, 1.4, 0.18], [wx, y + 1.6, sign * (depth / 2 + 0.15)], home);
        }
        box("#346c74", [0.12, 1.3, 1.05], [sign * (width / 2 + 0.08), y + 1.6, 0], home);
        box("#ebdfc4", [0.18, 0.1, 1.2], [sign * (width / 2 + 0.12), y + 0.9, 0], home);
      }
      if (floor === 1 && width >= 5) {
        box("#92764f", [2.3, 0.16, 0.8], [0, y + 0.03, depth / 2 + 0.4], home);
        box("#80674b", [2.3, 0.1, 0.1], [0, y + 0.9, depth / 2 + 0.76], home);
        for (let j = -2; j <= 2; j++) box("#80674b", [0.08, 0.9, 0.08], [j * 0.53, y + 0.45, depth / 2 + 0.76], home);
      }
    }
    box("#604e3d", [width + 0.2, 0.16, 0.18], [0, h - 0.1, depth / 2 + 0.05], home);
    box("#d9c7ad", [0.6, 1.8, 0.7], [-width / 3, h + 1.3, -depth / 4], home);
    // Interior: bed, blanket, table and rug. Furniture stays out of the doorway.
    box("#806044", [1.6, 0.55, 2.5], [-width / 2 + 1.15, 0.4, -depth / 2 + 1.65], home);
    box("#d9b48b", [1.55, 0.16, 2.45], [-width / 2 + 1.15, 0.75, -depth / 2 + 1.65], home);
    box("#73999b", [1.5, 0.09, 1.75], [-width / 2 + 1.15, 0.86, -depth / 2 + 2], home);
    box("#eee4ce", [1.2, 0.2, 0.4], [-width / 2 + 1.15, 0.9, -depth / 2 + 0.75], home);
    box("#9e7050", [1.5, 0.16, 1], [width / 2 - 1.2, 1, -0.9], home);
    for (const leg of [-0.5, 0.5]) box("#806044", [0.12, 0.9, 0.7], [width / 2 - 1.2 + leg, 0.5, -0.9], home);
    box("#c4a77c", [2, 0.03, 1.8], [0.1, 0.15, 0.6], home);
  }
  house(-13, 4, 7, 8, "#a7604a", "#efdfbe", 0, 3, undefined, 1);
  house(13, 3, 7, 7, "#587c7d", "#e4d4b3", 0, 2, undefined, 2);
  house(-15, -14, 8, 7, "#977249", "#ece1cb", 0, 2, undefined, 3);
  house(2, -21, 8, 7, "#8d5f52", "#ded6bd", 0, 3, undefined, 1);
  house(17, 21, 6, 6, "#727e65", "#e6cfaa", Math.PI, 2, undefined, 2);

  // A compact two-level residents' lane. The upper deck is a bridge, not solid terrain:
  // the three lower homes and their doors remain accessible at the same map coordinates.
  box("#b4a78d", [24, .24, 18], [5, 6.28, 37]);
  surfaces.push({ minX: -7 * WORLD_SCALE, maxX: 17 * WORLD_SCALE,
    minZ: 28 * WORLD_SCALE, maxZ: 46 * WORLD_SCALE, height: 6.4 * WORLD_SCALE, elevated: true });
  for (const x of [-6, 16]) for (const z of [29, 45]) {
    box("#9b927a", [.45, 6.2, .45], [x, 3.1, z]); solid(x, z, .45, .45);
    colliders[colliders.length - 1].maxY = 6.4 * WORLD_SCALE;
  }
  stairs(-4, 37, 2.2, 16, 0, 6.4, "z");
  lane([[-4, 45], [-4, 38.5], [14, 38.5]], 6.4, 2);
  lane([[0, 27], [0, 40], [14, 40]], 0, 2);
  const residentHomes = NPC_ROSTER.map((npc, index) => {
    const school = npc.id === "teacher";
    const x = school ? 8 : 2 + index % 3 * 6, z = school ? 42 : 34, height = index < 3 ? 0 : 6.4;
    house(x, z, 4.2, 4.4, ["#a7604a", "#587c7d", "#977249"][index % 3], "#ece1cb", school ? Math.PI : 0, 1, height, index % 3 + 1);
    return { id: npc.id, name: npc.name, job: npc.job, x: x * WORLD_SCALE, z: z * WORLD_SCALE,
      height: height * WORLD_SCALE, doorX: x * WORLD_SCALE, doorZ: (z + (school ? -3.2 : 3.2)) * WORLD_SCALE };
  });
  group.userData.feudalworldResidentHomes = residentHomes;

  // Homes follow the contours, with varied footprints and doors facing local lanes.
  const hillsideHomes = [
    [-12, -33, 5, 4, 0], [2, -34, 5.8, 4.5, Math.PI / 2],
    [-2, -42, 5, 4, 0], [14, -44, 4.5, 5, 0],
    [-7, -53, 4.5, 4, 0], [4, -52, 5, 4, Math.PI / 2],
    [-24, -19, 4.5, 5, 0], [-34, -22, 4, 4, Math.PI / 2],
    [36, 16, 5, 5, Math.PI], [46, 21, 5.5, 4.5, Math.PI / 2], [55, 14, 4, 4.5, Math.PI],
    [-25, 34, 5, 4.5, Math.PI / 2], [-20, 44, 5, 4, 0], [-4, 54, 5, 4, -Math.PI / 2],
  ];
  hillsideHomes.forEach(([x, z, width, depth, yaw], i) => {
    house(x, z, width, depth, ["#a7604a", "#587c7d", "#977249", "#727e65"][i % 4], i % 2 ? "#e4d4b3" : "#ece1cb", yaw, i % 4 === 0 ? 3 : 2, undefined, (i + 1) % 4);
  });

  // Infill small plots near existing homes, keeping stairs, lanes, and door approaches free.
  const doorwayClearance = (plot: { x: number; z: number; width: number; depth: number }, gap: number,
    x: number, z: number, width: number, depth: number) => Math.abs(x - plot.x) < (width + plot.width) / 2 + gap
      && Math.abs(z - plot.z) < (depth + plot.depth) / 2 + gap;
  for (let i = 0; i < 850 && housePlots.length < 43; i++) {
    const x = -34 + ((i * 37) % 93), z = -55 + ((i * 53) % 112);
    const width = 3.8 + i % 3 * 0.45, depth = 4 + i % 4 * 0.3;
    if (x > 21 && x < 33 || Math.hypot(x, z - 1) < 10 || Math.hypot(x, z - 27) < 6) continue;
    if (x > 32 && (z < 5 || z > 26)) continue;
    if (x > -30 && x < -20 && z > 7 && z < 19) continue;
    if (housePlots.every((plot) => Math.hypot(x - plot.x, z - plot.z) > 13)) continue;
    if (housePlots.some((plot) => doorwayClearance(plot, 1.6, x, z, width, depth))) continue;
    if (stairPlots.some((plot) => doorwayClearance(plot, 1.2, x, z, width, depth))) continue;
    if (laneSegments.some((lane) => {
      const steps = Math.ceil(Math.hypot(lane.nx - lane.x, lane.nz - lane.z) / 0.5);
      for (let j = 0; j <= steps; j++) {
        const px = lane.x + (lane.nx - lane.x) * j / steps, pz = lane.z + (lane.nz - lane.z) * j / steps;
        if (Math.abs(x - px) < width / 2 + lane.width / 2 + 0.5 && Math.abs(z - pz) < depth / 2 + lane.width / 2 + 0.5) return true;
      }
      return false;
    })) continue;
    const base = groundHeight(x * WORLD_SCALE, z * WORLD_SCALE, collision);
    if ([-1, 0, 1].some((sx) => [-1, 0, 1].some((sz) =>
      groundHeight((x + sx * (width / 2 + 0.3)) * WORLD_SCALE, (z + sz * (depth / 2 + 0.3)) * WORLD_SCALE, collision) !== base))) continue;
    const yaw = z > 25 ? Math.PI : 0;
    if (groundHeight(x * WORLD_SCALE, (z + Math.cos(yaw) * (depth / 2 + 1)) * WORLD_SCALE, collision) !== base) continue;
    house(x, z, width, depth, ["#a7604a", "#587c7d", "#977249", "#727e65"][i % 4],
      i % 2 ? "#e4d4b3" : "#ece1cb", yaw, i % 5 === 0 ? 1 : i % 3 === 0 ? 3 : 2, undefined, i % 4);
  }
  group.userData.feudalworldBuildings = housePlots;

  // Chongqing-style stepped neighbourhood: each roof becomes the next street.
  // Solid inhabited plinths keep roof streets and their collision at the same height.
  const mountainRoute: { x: number; z: number; height: number }[] = [];
  const streetLevels = [0, 3.2, 6.4, 9.6];
  platform(-51, 8, 20, 10, 0.16, "#b2a08a");
  stairs(-40, 9, 3, 2, 0, 0.16, "x", -1);
  mountainRoute.push({ x: -39, z: 9, height: 0 }, { x: -42, z: 9, height: 0.16 });
  for (let level = 1; level <= 3; level++) {
    const z = 3 - level * 10, x = -52 + (level % 2 ? -2 : 1);
    const h = streetLevels[level], previous = level === 1 ? 0.16 : streetLevels[level - 1];
    platform(x, z, 22, 10, h, level % 2 ? "#b2a08a" : "#a4a08b");
    const stairX = level % 2 ? -45 : -60;
    const startZ = z + 15, endZ = z + 5;
    stairs(stairX, z + 10, 2, 10, previous, h, "z", -1);
    mountainRoute.push({ x: stairX, z: startZ, height: previous }, { x: stairX, z: endZ, height: h });
    mountainRoute.push({ x: stairX, z: z + 5, height: h }, { x: level % 2 ? -60 : -45, z: z + 5, height: h });
    // Narrow lanes run across occupied rooftops to the next flight.
    lane([[stairX, z + 4], [-52, z + 2], [level % 2 ? -60 : -45, z]], h, 1.6);
    for (let j = 0; j < 4; j++) {
      const px = x - 8 + j * 5.2;
      // Front elevations below the roof street: doors, repairs, pipes, and balconies.
      const faceZ = z + 5.04;
      box(j % 2 ? "#bca88b" : "#d2c3a2", [4.9, h - previous, 0.12], [px, (h + previous) / 2, faceZ]);
      box("#346c74", [0.85, 1.3, 0.15], [px - 0.9, previous + 1.6, faceZ + 0.12]);
      box("#80674b", [1, 2.2, 0.16], [px + 0.8, previous + 1.1, faceZ + 0.14]);
      box("#655d52", [0.09, h - previous, 0.12], [px + 2, (h + previous) / 2, faceZ + 0.16]);
      const shade = box(j % 2 ? "#819d9a" : "#8d5f52", [2, 0.08, 0.8], [px - 0.6, previous + 2.5, faceZ + 0.4]);
      shade.rotation.x = 0.13;
      // Offset upper shacks create an irregular skyline, leaving a continuous roof lane.
      if (Math.abs(px - (level % 2 ? -60 : -45)) > 3) house(px, z - 2.4, 3.4, 3.2, ["#727e65", "#8d5f52", "#587c7d"][j % 3],
        j % 2 ? "#bca88b" : "#d2c3a2", 0, 1 + (j + level) % 2, undefined, (j + level) % 4);
    }
    // Low walls protect the long drop; stair mouths remain open.
    for (const sign of [-1, 1]) {
      if (level === 2 && sign === -1) continue;
      box("#655d52", [0.18, 0.7, 10], [x + sign * 10.9, h + 0.35, z]);
      solid(x + sign * 10.9, z, 0.18, 10);
    }
    const landingZ = z + 4;
    for (let j = 0; j < 3; j++) box("#80674b", [0.7, 0.7, 0.7], [x - 7 + j * 0.8, h + 0.35, z]);
    // Laundry on rooftop alleys, with deterministic small colour variations.
    box("#655d52", [5, 0.035, 0.035], [x + 2, h + 2.5, landingZ]);
    for (let j = 0; j < 4; j++) box(["#d3b18e", "#819d9a", "#c4b97f", "#ae8576"][j], [0.65, 0.85, 0.035],
      [x + 0.3 + j, h + 2.03, landingZ]);
  }
  // Ground approach snakes from the original west-side lanes into the hill district.
  lane([[-21, 4], [-29, 4], [-35, 8], [-39, 9]], 0, 2.2);
  group.userData.feudalworldMountainRoute = mountainRoute;

  // A continuous upper alley joins all four hillside neighbourhoods.
  // Elevated decks do not replace the ground below them.
  const upperRoutes: { x: number; z: number; height: number }[][] = [];
  function skyLane(points: number[][], height = 4.8, width = 2.1) {
    const route = points.map(([x, z]) => ({ x, z, height }));
    upperRoutes.push(route);
    for (let i = 1; i < points.length; i++) {
      const [x, z] = points[i - 1], [nx, nz] = points[i];
      const w = Math.abs(nx - x) + width, d = Math.abs(nz - z) + width;
      box("#92764f", [w, 0.18, d], [(x + nx) / 2, height - 0.09, (z + nz) / 2]);
      surfaces.push({ minX: (Math.min(x, nx) - width / 2) * WORLD_SCALE, maxX: (Math.max(x, nx) + width / 2) * WORLD_SCALE,
        minZ: (Math.min(z, nz) - width / 2) * WORLD_SCALE, maxZ: (Math.max(z, nz) + width / 2) * WORLD_SCALE,
        height: height * WORLD_SCALE, elevated: true });
      const length = Math.hypot(nx - x, nz - z), horizontal = nx !== x;
      for (const side of [-1, 1]) {
        box("#655d52", horizontal ? [length, 0.08, 0.08] : [0.08, 0.08, length],
          [(x + nx) / 2 + (horizontal ? 0 : side * width / 2), height + 0.85, (z + nz) / 2 + (horizontal ? side * width / 2 : 0)]);
      }
      for (let j = 0; j <= Math.floor(length / 5); j++) {
        const t = length ? Math.min(1, j * 5 / length) : 0;
        const px = x + (nx - x) * t, pz = z + (nz - z) * t;
        box("#80674b", [0.16, height, 0.16], [px, height / 2 - 0.18, pz]);
      }
    }
  }
  skyLane([[-38, -58], [59, -58], [59, 58], [-38, 58], [-38, -58]]);
  skyLane([[-38, -18], [-32, -18]]);
  skyLane([[-10, -58], [-10, -55]]);
  skyLane([[59, 10], [55, 10]]);
  skyLane([[-10, 58], [-10, 50]]);
  // The west stacked settlement reaches the same upper network by a separate stair.
  stairs(-67, -17, 2.2, 6, 4.8, 6.4, "x");
  skyLane([[-38, -38], [-70, -38], [-70, -17]]);
  skyLane([[-64, -17], [-60, -17]], 6.4);
  group.userData.feudalworldUpperRoutes = upperRoutes;

  // Central fountain: stone coping, water, pedestal, and a small crown.
  mesh(cylinderGeometry, "#b6b29e", [2.9, 0.55, 2.9], [0, 0.27, 1]);
  const waterMaterial = new THREE.MeshStandardMaterial({ color: "#63aeb8", roughness: 0.23, metalness: 0.15, transparent: true, opacity: 0.85 });
  const water: THREE.Mesh[] = [];
  const fountain = new THREE.Mesh(new THREE.CircleGeometry(2.6, 32), waterMaterial);
  fountain.rotation.x = -Math.PI / 2;
  fountain.position.set(0, 0.57, 1);
  group.add(fountain);
  water.push(fountain);
  mesh(cylinderGeometry, "#e1d6b9", [0.4, 1.7, 0.4], [0, 1.1, 1]);
  mesh(sphereGeometry, "#c4b389", [0.65, 0.65, 0.65], [0, 2.15, 1]);
  solid(0, 1, 5.8, 5.8);
  // River and crossing; collision follows the banks while preserving the bridge corridor.
  const river = box("#74a7a8", [8, 0.08, 88], [27, -0.015, 0]);
  river.material = waterMaterial;
  water.push(river);
  box("#c9be98", [1, 0.1, 88], [22.8, 0, 0]);
  box("#c9be98", [1, 0.1, 88], [31.2, 0, 0]);
  solid(27, -23.125, 7.5, 41.75);
  solid(27, 23.125, 7.5, 41.75);
  for (let i = 0; i < 18; i++) box("#9e805b", [0.45, 0.16, 4.5], [22.7 + i * 0.52, 0.12, 0]);
  for (const z of [-2.2, 2.2]) {
    box("#6d5d46", [10, 0.12, 0.12], [27, 1.05, z]);
    for (let x = 22.5; x < 32.5; x += 2) box("#6d5d46", [0.15, 1.25, 0.15], [x, 0.65, z]);
  }
  for (let i = 0; i < 12; i++) box("#a88c69", [5, 0.14, 0.4], [20.5, 0.12, -12 + i * 0.43]);
  box("#8b7856", [6, 0.1, 8], [-25, 0, 13]);
  for (let row = 0; row < 6; row++) for (let col = 0; col < 4; col++) {
    mesh(sphereGeometry, "#688746", [0.35, 0.28, 0.35], [-27 + col * 1.3, 0.3, 10 + row * 1.1]);
  }
  // A deterministic grove keeps reloads and collision locations consistent.
  function tree(x: number, z: number, scale = 1, pine = false) {
    if ([...housePlots, ...stairPlots].some((plot) => Math.abs(x - plot.x) < plot.width / 2 + 2 * scale
      && Math.abs(z - plot.z) < plot.depth / 2 + 2 * scale)) return;
    const firstPart = group.children.length;
    mesh(cylinderGeometry, "#7c6550", [0.23 * scale, 2 * scale, 0.23 * scale], [x, scale, z]);
    if (pine) {
      for (let j = 0; j < 3; j++) mesh(coneGeometry, j === 1 ? "#537c64" : "#426d59", [(2 - j * 0.35) * scale, 2.8 * scale, (2 - j * 0.35) * scale], [x, (2.5 + j * 0.9) * scale, z]);
    } else {
      mesh(sphereGeometry, "#708f56", [2 * scale, 1.8 * scale, 1.9 * scale], [x, 3.1 * scale, z]);
      mesh(sphereGeometry, "#829c62", [1.5 * scale, 1.4 * scale, 1.6 * scale], [x + 0.9 * scale, 3.5 * scale, z]);
    }
    const base = groundHeight(x * WORLD_SCALE, z * WORLD_SCALE, collision) / WORLD_SCALE;
    group.children.slice(firstPart).forEach((part) => { part.position.y += base; });
    solid(x, z, 0.55 * scale, 0.55 * scale);
  }
  for (let i = 0; i < 34; i++) {
    const angle = i * 2.39996;
    const r = 34 + (i % 4) * 2.4;
    const x = Math.cos(angle) * r, z = Math.sin(angle) * r;
    if ((x > 22 && x < 33) || (z < -26 && Math.abs(x) < 21) || (z > 22 && x < -7)) continue;
    tree(x, z, 0.85 + (i % 3) * 0.22, i % 3 === 0);
  }
  [[-8, 17], [8, 15], [-22, -1], [13, -10], [-9, -26]].forEach(([x, z], i) => tree(x, z, 1, i % 2 === 0));
  // Benches, crates, lamps, a market awning, and small garden flowers.
  for (const x of [-5.4, 5.4]) {
    box("#92764f", [2.8, 0.14, 0.65], [x, 0.65, 5]);
    box("#92764f", [2.8, 0.65, 0.13], [x, 1, 5.32]);
    for (const d of [-0.9, 0.9]) box("#5f6455", [0.12, 0.6, 0.5], [x + d, 0.3, 5]);
    solid(x, 5, 2.8, 0.8);
  }
  for (const [x, z] of [[-6, 15], [6, 15], [-6, -6], [6, -6]]) {
    mesh(cylinderGeometry, "#596153", [0.08, 2.9, 0.08], [x, 1.45, z]);
    box("#efcf86", [0.4, 0.55, 0.4], [x, 3.1, z]);
    mesh(coneGeometry, "#596153", [0.4, 0.25, 0.4], [x, 3.5, z]);
  }
  for (let i = 0; i < 5; i++) box("#a88758", [0.8, 0.8, 0.8], [8.8 + (i % 2) * 0.85, 0.4 + Math.floor(i / 3) * 0.8, -4 + Math.floor(i / 2) * 0.8]);
  box("#8a6e4f", [4, 1, 1.5], [-8, 0.5, -6]);
  const awning = box("#d3ab72", [4.8, 0.13, 2.6], [-8, 2.8, -6]);
  awning.rotation.x = 0.15;
  for (const x of [-10.1, -5.9]) box("#80684d", [0.12, 2.8, 0.12], [x, 1.4, -6]);
  solid(-8, -6, 4, 1.5);
  for (let i = 0; i < 36; i++) {
    const x = -7 + (i % 9) * 1.65, z = i < 18 ? 12 + (i % 2) : -10 - (i % 2);
    mesh(sphereGeometry, i % 3 ? "#dba082" : "#e3c975", [0.14, 0.2, 0.14], [x, 0.25, z]);
  }
  box("#80674b", [0.14, 2, 0.14], [4, 1, 22]);
  box("#b9996b", [2.4, 1.15, 0.16], [4, 1.8, 22]);
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");canvas.width = 512;canvas.height = 256;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#b9996b";ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = "#80674b";ctx.lineWidth = 10;ctx.strokeRect(14, 14, 484, 228);
    ctx.textAlign = "center";ctx.fillStyle = "#4f513f";
    ctx.font = 'bold 61px "Microsoft YaHei", sans-serif';ctx.fillText("河湾小镇", 256, 120);
    ctx.font = '25px "Segoe UI", sans-serif';ctx.fillText("WELCOME TO RIVERBEND", 256, 185);
    const texture = new THREE.CanvasTexture(canvas);texture.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 1.08), new THREE.MeshStandardMaterial({ map: texture, roughness: 1 }));
    label.position.set(4, 1.8, 22.09);group.add(label);
  }
  solid(4, 22, 0.5, 0.5);
  // Distant hills are part of the same tiny geometry, with no height-map textures.
  for (let i = 0; i < 19; i++) {
    const angle = i * Math.PI * 2 / 19 + Math.sin(i * 2.1) * 0.06;
    const radius = 83 + i % 3 * 4;
    const ridge = mesh(coneGeometry, i % 2 ? "#a3b39e" : "#aebca6", [16 + i % 3 * 4, 17 + i % 5 * 3, 17 + i % 4 * 2],
      [Math.cos(angle) * radius, 4, Math.sin(angle) * (radius + 3)]);
    ridge.rotation.y = i * 0.71;
  }
  const clouds = new THREE.Group();
  group.add(clouds);
  for (let i = 0; i < 7; i++) {
    for (let j = 0; j < 3; j++) mesh(sphereGeometry, "#f5f1e5", [4 + j, 1.1 + j * 0.2, 2.2], [-48 + i * 15 + j * 3, 24 + i % 3 * 3, -30 + i % 4 * 17], clouds);
  }
  clouds.traverse((node) => { node.castShadow = false; });
  // Batch stationary geometry by material: decorative details do not each require a draw call.
  group.updateMatrixWorld(true);
  const inverseRoot = group.matrixWorld.clone().invert();
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const staticMeshes: THREE.Mesh[] = [];
  group.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || water.includes(node) || node.parent === clouds) return;
    const geometry = node.geometry.index ? node.geometry.toNonIndexed() : node.geometry.clone();
    geometry.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverseRoot, node.matrixWorld));
    const mat = node.material as THREE.Material;
    const list = batches.get(mat) ?? [];list.push(geometry);batches.set(mat, list);staticMeshes.push(node);
  });
  staticMeshes.forEach((item) => item.removeFromParent());
  for (const [mat, geometries] of batches) {
    const geometry = mergeGeometries(geometries, false);
    geometries.forEach((item) => item.dispose());
    if (!geometry) throw new Error("Village geometry could not be batched");
    const item = new THREE.Mesh(geometry, mat);item.castShadow = true;item.receiveShadow = true;group.add(item);
  }
  const liveGeometry = new Set<THREE.BufferGeometry>();
  group.traverse((node) => { if (node instanceof THREE.Mesh) liveGeometry.add(node.geometry); });
  new Set(staticMeshes.map((item) => item.geometry)).forEach((geometry) => { if (!liveGeometry.has(geometry)) geometry.dispose(); });
  group.userData.feudalworldCollision = collision;
  group.userData.feudalworldBuiltin = true;
  group.userData.feudalworldSpawn = VILLAGE_SPAWN;
  group.updateMatrixWorld(true);
  return { group, collision, water, clouds };
}

/** Small original character for the shareable build, without packaging third-party character assets. */
export function createVillagePlayer() {
  const root = new THREE.Group();
  const material = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
  const cloth = material("#326b76"), pants = material("#3d4d53"), skin = material("#e6bd97"), leather = material("#86684f");
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const part = (size: number[], pos: number[], mat: THREE.Material, parent = root) => {
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.scale.set(size[0], size[1], size[2]); mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.castShadow = true; parent.add(mesh); return mesh;
  };
  part([0.5, 0.62, 0.32], [0, 0.96, 0], cloth);
  part([0.36, 0.38, 0.34], [0, 1.47, 0], skin);
  // Shape the cap around the crown so it does not intersect the face/head block.
  part([0.4, 0.1, 0.36], [0, 1.71, -0.025], leather);
  part([0.28, 0.06, 0.05], [0, 1.5, 0.18], pants);
  part([0.38, 0.42, 0.18], [0, 1.02, -0.25], leather);
  const arms: THREE.Group[] = [], legs: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();arm.position.set(side * 0.36, 1.22, 0);root.add(arm);
    // MMD-compatible joint names let the full viewer use the same locomotion controller.
    const prefix = side < 0 ? "左" : "右";
    arm.name = `${prefix}腕`; arm.userData.limb = true;
    part([0.16, 0.47, 0.18], [0, -0.21, 0], cloth, arm);part([0.14, 0.15, 0.15], [0, -0.49, 0], skin, arm);arms.push(arm);
    const leg = new THREE.Group();leg.position.set(side * 0.14, 0.68, 0);root.add(leg);
    leg.name = `${prefix}足`; leg.userData.limb = true;
    part([0.2, 0.28, 0.22], [0, -0.14, 0], pants, leg);
    const knee = new THREE.Group(); knee.name = `${prefix}ひざ`; knee.userData.limb = true;
    knee.position.y = -0.3; leg.add(knee);
    part([0.18, 0.24, 0.2], [0, -0.12, 0], pants, knee);
    part([0.22, 0.13, 0.34], [0, -0.3, 0.05], leather, knee);legs.push(leg);
  }
  root.scale.setScalar(WORLD_SCALE);
  root.position.set(VILLAGE_SPAWN.x, 0, VILLAGE_SPAWN.z);
  root.rotation.y = Math.PI;
  return { root, arms, legs };
}
