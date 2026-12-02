import * as THREE from "three";
import type { WorldCollision } from "./worldPhysics";
import { ROBOT_WORLD_SCALE as S, type HexapodRig } from "./hexapod";

export type PhysicsState = { position: number[]; quaternion: number[]; joints: number[]; contactForces: number[]; fallen: boolean; time: number; ikErrorM: number; calibrated: false; modelHash: string; policy?: string };
const basis = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
const inverseBasis = basis.clone().invert();
export function physicsTerrain(world: WorldCollision | undefined, scale: number = S) {
  const terrain: { min: number[]; max: number[] }[] = [];
  if (!world) return terrain;
  for (const wall of world.colliders) {
    const height = (wall.maxY ?? 40) / scale;
    if (height <= 0) continue;
    terrain.push({ min: [wall.minX/scale, -wall.maxZ/scale, 0], max: [wall.maxX/scale, -wall.minZ/scale, height] });
  }
  for (const surface of world.surfaces ?? []) {
    if (surface.height <= 0) continue;
    const height = surface.height / scale;
    const base = surface.plate ? height - 0.025 : surface.elevated ? Math.max(0, height - .12) : 0;
    terrain.push({ min: [surface.minX/scale, -surface.maxZ/scale, base], max: [surface.maxX/scale, -surface.minZ/scale, height] });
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
