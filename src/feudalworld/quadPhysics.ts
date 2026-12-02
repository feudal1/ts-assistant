import * as THREE from "three";
import type { WorldCollision } from "./worldPhysics";
import { ROBOT_WORLD_SCALE as S, type HexapodRig } from "./hexapod";
import { physicsTerrain } from "./hexapodPhysics";

export type QuadState = { position: number[]; quaternion: number[]; joints: number[]; contactForces: number[]; fallen: boolean; time: number; calibrated: false; modelHash: string; gaitMode?: string; gait?: Record<string, number | number[]> };
const basis = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
const inverseBasis = basis.clone().invert();

/** Direct servo-target bridge: the page supplies 12 radian goals, MuJoCo does the rest. */
export class QuadPhysics {
  readonly session = crypto.randomUUID();
  state?: QuadState;
  private stopped = false;
  private abort = new AbortController();
  private timer?: ReturnType<typeof setTimeout>;
  private last = performance.now();
  private angles: number[] = [];
  private quaternion = new THREE.Quaternion();
  private position = new THREE.Vector3();
  private resetPose: THREE.Vector3;
  private terrain: ReturnType<typeof physicsTerrain>;
  private jointCount: number;
  constructor(readonly root: THREE.Object3D, readonly rig: HexapodRig, world: WorldCollision | undefined,
    readonly command: () => number[], readonly walk: () => readonly number[], readonly gait: () => string,
    readonly onStatus: (text: string) => void, autostart = true, readonly scale: number = S,
    readonly terrainExtras?: () => ReturnType<typeof physicsTerrain>) {
    this.jointCount = rig.joints.length * 3;
    this.resetPose = root.position.clone(); this.terrain = physicsTerrain(world, scale);
    root.visible = false;
    if (autostart) { this.stopped = false; void this.start(); }
    else this.stopped = true;
  }
  private async rpc(data: object) {
    const response = await fetch("/api/endfield/quad/simulation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...data, session: this.session }), signal: this.abort.signal });
    const state = await response.json();
    if (!response.ok) throw new Error(state.message || `物理引擎 HTTP ${response.status}`);
    return state as QuadState;
  }
  private accept(state: QuadState) {
    if (state.position?.length !== 3 || state.quaternion?.length !== 4 || state.joints?.length !== this.jointCount || ![...state.position, ...state.quaternion, ...state.joints].every(Number.isFinite)) throw new Error("物理引擎返回无效关节状态");
    this.position.set(state.position[0] * this.scale, state.position[2] * this.scale, -state.position[1] * this.scale);
    this.quaternion.set(state.quaternion[1], state.quaternion[2], state.quaternion[3], state.quaternion[0]);
    this.quaternion.premultiply(basis).multiply(inverseBasis);
    if (!this.state) { this.root.position.copy(this.position); this.root.quaternion.copy(this.quaternion); this.angles = [...state.joints]; }
    if (state.fallen && !this.state?.fallen) this.onStatus("四足已失稳，关节阻尼保持；点「复位仿真」重新站起来");
    this.state = state; this.root.visible = true;
    this.root.userData.physics = state;
  }
  private async start() {
    try {
      this.onStatus("正在启动 MuJoCo 四足物理仿真…");
      this.accept(await this.rpc({ op: "reset", start: [this.resetPose.x / this.scale, -this.resetPose.z / this.scale, this.resetPose.y / this.scale], terrain: [...this.terrain, ...(this.terrainExtras?.() ?? [])], gait: this.gait() }));
      this.onStatus("MuJoCo 四足已就绪 · 舵机目标为弧度直控，实机参数待校准");
      this.last = performance.now();
      if (!this.stopped) this.timer = setTimeout(() => void this.tick(), 100);
    } catch (error) { if (!this.stopped) this.onStatus(`四足仿真不可用：${String(error)}`); }
  }
  private async tick() {
    if (this.stopped) return;
    try {
      const now = performance.now(), seconds = Math.min(.2, (now - this.last) / 1000); this.last = now;
      const targets = document.hidden ? this.angles : this.command();
      const walk = document.hidden ? [0, 0, 0] : this.walk();
      this.accept(await this.rpc({ op: "step", seconds, targets, walk, gait: this.gait() }));
      if (!this.stopped) this.timer = setTimeout(() => void this.tick(), 100);
    } catch (error) {
      if (!this.stopped) { this.onStatus(`四足仿真已暂停：${String(error)}`); this.root.userData.physicsError = String(error); }
    }
  }
  /** Re-run reset at the spawn pose (fallen recovery / teleport back). */
  reset() {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.state = undefined;
    void this.start();
  }
  /** 暂停物理会话（拿起/删除四足）。视觉模型仍留在页面里，由调用方决定怎么摆。 */
  pause() {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.timer);
    this.abort.abort();
    this.state = undefined;
    delete this.root.userData.physics;
  }
  /** 在一个新的地面位置重启物理会话；position 是地面基准，躯干高度由仿真自己加。 */
  resumeAtGround(position: THREE.Vector3) {
    clearTimeout(this.timer);
    this.abort.abort();
    this.stopped = false;
    this.abort = new AbortController();
    this.resetPose.copy(position);
    this.state = undefined;
    void this.start();
  }
  update(dt: number) {
    if (!this.state) return;
    const blend = 1 - Math.exp(-Math.min(dt, .05) * 22);
    this.root.position.lerp(this.position, blend); this.root.quaternion.slerp(this.quaternion, blend);
    this.angles = this.angles.map((value, i) => value + (this.state!.joints[i] - value) * blend);
    this.rig.apply(this.angles);
  }
  dispose() {
    this.stopped = true; clearTimeout(this.timer); this.abort.abort();
    void fetch("/api/endfield/quad/simulation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: this.session, op: "close" }), keepalive: true }).catch(() => {});
  }
}
