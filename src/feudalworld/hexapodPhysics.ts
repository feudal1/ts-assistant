import * as THREE from "three";
import type { WorldCollision } from "./worldPhysics";
import type { WorldRamp } from "../endfield/itemRamps";
import { ROBOT_WORLD_SCALE as S, type HexapodRig } from "./hexapod";

export type PhysicsState = { position: number[]; quaternion: number[]; joints: number[]; contactForces: number[]; fallen: boolean; time: number; ikErrorM: number; calibrated: false; modelHash: string; policy?: string };
export type PhysicsTerrainBox = { min: number[]; max: number[] };
export type PhysicsTerrainHfield = {
  type: "hfield";
  /** 物理坐标中心（x/y 为水平面，z 为基准高） */
  pos: number[];
  /** MuJoCo hfield size：x/y 半径、顶高、底座厚度 */
  size: number[];
  nrow: number;
  ncol: number;
  /** 归一化高度，XML 行序：+Y → -Y */
  elevation: number[];
};
export type PhysicsTerrainPiece = PhysicsTerrainBox | PhysicsTerrainHfield;
const basis = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
const inverseBasis = basis.clone().invert();

function terrainBox(minX: number, maxX: number, minZ: number, maxZ: number, base: number, height: number, scale: number): PhysicsTerrainBox {
  return { min: [minX / scale, -maxZ / scale, base], max: [maxX / scale, -minZ / scale, height] };
}

export function physicsTerrain(world: WorldCollision | undefined, scale: number = S): PhysicsTerrainPiece[] {
  const terrain: PhysicsTerrainPiece[] = [];
  if (!world) return terrain;
  for (const wall of world.colliders) {
    const base = Math.max(0, (wall.minY ?? 0) / scale);
    const height = (wall.maxY ?? 40) / scale;
    if (height <= base) continue;
    terrain.push({ min: [wall.minX/scale, -wall.maxZ/scale, base], max: [wall.maxX/scale, -wall.minZ/scale, height] });
  }
  for (const surface of world.surfaces ?? []) {
    if (surface.height <= 0) continue;
    const height = surface.height / scale;
    const base = surface.plate ? height - 0.025 : surface.elevated ? Math.max(0, height - .12) : 0;
    terrain.push({ min: [surface.minX/scale, -surface.maxZ/scale, base], max: [surface.maxX/scale, -surface.minZ/scale, height] });
  }

  // 自然地形在渲染里是连续高度场。物理侧用 MuJoCo hfield（双线性插值），
  // 不要烘成上千个台阶盒：既慢又会让足底卡在盒边。镇内建成区高度取 0，
  // 桥面/楼板仍由上面的 surfaces 盒承担；负高度河床仍落回基础平面。
  const ground = world.groundTerrain;
  const outer = world.groundBounds ?? world.bounds;
  if (ground && outer.maxX > outer.minX && outer.maxZ > outer.minZ) {
    const targetCellM = 0.025;
    const ncol = Math.max(4, Math.min(80, Math.ceil((outer.maxX - outer.minX) / scale / targetCellM) + 1));
    const nrow = Math.max(4, Math.min(80, Math.ceil((outer.maxZ - outer.minZ) / scale / targetCellM) + 1));
    const area = ground.area;
    const outside = (x: number, z: number) => x < area.minX || x > area.maxX || z < area.minZ || z > area.maxZ;
    const centerX = (outer.minX + outer.maxX) / 2 / scale;
    const centerY = -(outer.minZ + outer.maxZ) / 2 / scale;
    const halfX = (outer.maxX - outer.minX) / 2 / scale;
    const halfY = (outer.maxZ - outer.minZ) / 2 / scale;
    const heights: number[] = [];
    let minHeight = 0;
    let maxHeight = 0;
    for (let row = 0; row < nrow; row++) {
      const physicsY = halfY - (2 * halfY * row) / (nrow - 1);
      const z = -physicsY * scale;
      for (let col = 0; col < ncol; col++) {
        const x = outer.minX + ((outer.maxX - outer.minX) * col) / (ncol - 1);
        const sampled = outside(x, z) ? ground.height(x, z) : 0;
        const height = (Number.isFinite(sampled) ? sampled : 0) / scale;
        heights.push(height);
        minHeight = Math.min(minHeight, height);
        maxHeight = Math.max(maxHeight, height);
      }
    }
    const range = maxHeight - minHeight;
    if (range > 1e-7) {
      terrain.push({
        type: "hfield",
        pos: [centerX, centerY, minHeight],
        size: [halfX, halfY, range, 0.005],
        nrow,
        ncol,
        elevation: heights.map((height) => Number(((height - minHeight) / range).toFixed(6))),
      });
    }
  }
  return terrain;
}

/** 已摆放工程物品的可行走面 → 四足物理薄板。坡面沿坡向切成 8 级浅盒，平顶平台就是一块板。 */
export function itemRampTerrain(ramps: WorldRamp[] | undefined, scale: number): PhysicsTerrainBox[] {
  const terrain: PhysicsTerrainBox[] = [];
  const strips = 8;
  for (const r of ramps ?? []) {
    if (!Number.isFinite(r.cx) || !Number.isFinite(r.cz) || r.halfLen <= 0 || r.halfWid <= 0) continue;
    const s = Math.sin(r.yaw), c = Math.cos(r.yaw);
    for (let i = 0; i < strips; i++) {
      const u0 = -r.halfLen + (2 * r.halfLen * i) / strips;
      const u1 = -r.halfLen + (2 * r.halfLen * (i + 1)) / strips;
      const uc = (u0 + u1) / 2;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [u, v] of [[u0, -r.halfWid], [u0, r.halfWid], [u1, -r.halfWid], [u1, r.halfWid]] as const) {
        const x = r.cx + s * u + c * v;
        const z = r.cz + c * u - s * v;
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      }
      const topWorld = r.baseY + r.h0 + ((r.h1 - r.h0) * (uc + r.halfLen)) / (2 * r.halfLen);
      if (topWorld <= 0) continue;
      const baseWorld = Math.max(0, topWorld - 1.2);
      terrain.push(terrainBox(minX, maxX, minZ, maxZ, baseWorld / scale, topWorld / scale, scale));
    }
  }
  return terrain;
}
export class HexapodPhysics {
  readonly session = crypto.randomUUID();
  state?: PhysicsState;
  private stopped = false;
  private abort = new AbortController();
  private timer?: ReturnType<typeof setTimeout>;
  private last = performance.now();
  private angles: number[] = Array(18).fill(0);
  private quaternion = new THREE.Quaternion();
  private position = new THREE.Vector3();
  private resetPose: THREE.Vector3;
  private terrain: ReturnType<typeof physicsTerrain>;
  constructor(readonly root: THREE.Object3D, readonly rig: HexapodRig, world: WorldCollision | undefined,
    readonly command: () => number[], readonly onStatus: (text: string) => void) {
    this.resetPose = root.position.clone(); this.terrain = physicsTerrain(world);
    root.visible = false;
    void this.start();
  }
  private async rpc(data: object) {
    const response = await fetch("/api/endfield/hexapod/simulation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...data, session: this.session }), signal: this.abort.signal });
    const state = await response.json();
    if (!response.ok) throw new Error(state.message || `物理引擎 HTTP ${response.status}`);
    return state as PhysicsState;
  }
  private accept(state: PhysicsState) {
    if (state.position?.length !== 3 || state.quaternion?.length !== 4 || state.joints?.length !== 18 || ![...state.position, ...state.quaternion, ...state.joints].every(Number.isFinite)) throw new Error("物理引擎返回无效关节状态");
    this.position.set(state.position[0]*S, state.position[2]*S, -state.position[1]*S);
    this.quaternion.set(state.quaternion[1],state.quaternion[2],state.quaternion[3],state.quaternion[0]);
    this.quaternion.premultiply(basis).multiply(inverseBasis);
    if (!this.state) { this.root.position.copy(this.position); this.root.quaternion.copy(this.quaternion); this.angles = [...state.joints]; }
    if (state.fallen && !this.state?.fallen) this.onStatus("六足已失稳，停止行走；移除后重新加入可重置仿真。");
    this.state = state; this.root.visible = true;
    this.root.userData.physics = state;
  }
  private async start() {
    try {
      this.onStatus("正在启动 MuJoCo 六足物理仿真…");
      this.accept(await this.rpc({ op: "reset", start: [this.resetPose.x/S, -this.resetPose.z/S, this.resetPose.y/S], terrain: this.terrain }));
      this.onStatus("MuJoCo 六足已就绪 · 实机参数待校准");
      this.last = performance.now();
      if (!this.stopped) this.timer = setTimeout(() => void this.tick(), 100);
    } catch (error) { if (!this.stopped) this.onStatus(`六足仿真不可用：${String(error)}`); }
  }
  private async tick() {
    if (this.stopped) return;
    try {
      const now = performance.now(), seconds = Math.min(.2, (now-this.last)/1000); this.last = now;
      const velocity = document.hidden ? [0,0,0] : this.command();
      this.accept(await this.rpc({ op: "step", seconds, velocity }));
      if (!this.stopped) this.timer = setTimeout(() => void this.tick(), 100);
    } catch (error) {
      if (!this.stopped) { this.onStatus(`六足仿真已暂停：${String(error)}`); this.root.userData.physicsError = String(error); }
    }
  }
  update(dt: number) {
    if (!this.state) return;
    const blend = 1-Math.exp(-Math.min(dt,.05)*22);
    this.root.position.lerp(this.position,blend); this.root.quaternion.slerp(this.quaternion,blend);
    this.angles = this.angles.map((value,i) => value+(this.state!.joints[i]-value)*blend);
    this.rig.apply(this.angles);
  }
  dispose() {
    this.stopped = true; clearTimeout(this.timer); this.abort.abort();
    void fetch("/api/endfield/hexapod/simulation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: this.session, op: "close" }), keepalive: true }).catch(() => {});
  }
}
