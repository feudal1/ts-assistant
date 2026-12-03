import * as THREE from "three";
import { normalizeBoneKey } from "./modelLoader";

export const LIGHTWEIGHT_CHARACTER = "builtin:riverbend-traveler";
export const JUMP_DURATION = 0.8;
export type LocomotionState = "idle" | "walk" | "run" | "jump" | "sit";
export type LocomotionRuntime = {
  mixer: THREE.AnimationMixer;
  actions: Record<LocomotionState, THREE.AnimationAction>;
  ik: Partial<Record<LocomotionState, boolean>>;
  current?: LocomotionState;
};

/** FK fallback uses the character's own bone names; deformation bones are left to PMX grants. */
export function createLocomotionClips(object: THREE.Object3D): Record<LocomotionState, THREE.AnimationClip> {
  const mesh = object as THREE.SkinnedMesh;
  const limbs: THREE.Object3D[] = [];
  object.traverse((child) => { if (child.userData.limb) limbs.push(child); });
  const bones = mesh.skeleton?.bones ?? limbs;
  // 「手臂放下」纠正量按绑定姿势自适应：T-pose（手臂横平）需要整段 ±72°，
  // A-pose/垂手骨架（如 miku_v2）绑定姿势手臂已经下垂，再转 72° 会折进身体过中线。
  // 用 boneInverses 反推绑定世界坐标，量上臂→肘方向与「竖直向下」的夹角换算 0~1 系数。
  const armDrop = new Map<string, number>();
  if (mesh.skeleton) {
    const idx = new Map(bones.map((b, i) => [b, i]));
    const bindPos = mesh.skeleton.boneInverses.map((m) => new THREE.Vector3().setFromMatrixPosition(m.clone().invert()));
    const isDescendant = (a: THREE.Object3D, p: THREE.Object3D) => {
      for (let n: THREE.Object3D | null = a.parent; n; n = n.parent) if (n === p) return true;
      return false;
    };
    const down = new THREE.Vector3(0, -1, 0);
    for (const bone of bones) {
      const key = normalizeBoneKey(bone.name);
      if (!/^upperarm[LR]$/.test(key)) continue;
      const side = key.slice(-1);
      const elbow = bones.find((b) => normalizeBoneKey(b.name) === `forearm${side}` && isDescendant(b, bone));
      if (!elbow) continue;
      const dir = bindPos[idx.get(elbow)!].clone().sub(bindPos[idx.get(bone)!]).normalize();
      const downness = dir.dot(down); // 1=已竖直下垂 0=水平
      armDrop.set(bone.name, THREE.MathUtils.clamp((0.8 - downness) / 0.8, 0, 1));
    }
  }
  // 两种骨骼结构下 +x 转角都是「肢体下摆甩向身后」（PMX 左ひざ实测、
  // 方块小人腿骨 Group 同理）：腿前摆=-x、屈膝=+x。之前全写反了，
  // 走路步态镜像还能看，跳跃收腿直接膝盖反折成鸟腿。
  const make = (state: LocomotionState) => {
    const duration = state === "jump" ? JUMP_DURATION : state === "run" ? 0.56 : state === "sit" ? 0.6 : 0.9;
    const tracks: THREE.KeyframeTrack[] = [];
    // 程序化动作也必须持有顶层根骨轨道。否则从 VMD 走跑切到 idle/sit 时，
    // 根骨不再被动画写入，会把上一段动作/坐姿残留的旋转冻在骨架上。
    if (mesh.skeleton) {
      const bindPose = mesh.userData.bindPose as THREE.Vector3[] | undefined;
      for (const bone of bones.filter((b) => !(b.parent as THREE.Bone | null)?.isBone)) {
        const index = bones.indexOf(bone);
        const position = bindPose?.[index] ?? bone.position;
        tracks.push(new THREE.QuaternionKeyframeTrack(`.bones[${bone.name}].quaternion`, [0], [0, 0, 0, 1]));
        tracks.push(new THREE.VectorKeyframeTrack(`.bones[${bone.name}].position`, [0], [position.x, position.y, position.z]));
      }
    }
    for (const bone of bones) {
      const key = normalizeBoneKey(bone.name);
      if (!/^(upperleg|lowerleg|foot|upperarm|forearm)[LR]$/.test(key)) continue;
      const right = key.endsWith("R");
      const values: number[] = [], times: number[] = [];
      for (let i = 0; i <= 32; i++) {
        const t = i / 32;
        const phase = t * Math.PI * 2 + (right ? Math.PI : 0);
        const swing = Math.sin(phase);
        const running = state === "run";
        let x = 0, z = 0;
        if (mesh.skeleton && key.startsWith("upperarm")) z = (right ? 1 : -1) * 1.25 * (armDrop.get(bone.name) ?? 1);
        if (state === "walk" || running) {
          if (key.startsWith("upperleg")) x = -swing * (running ? 0.8 : 0.42);
          if (key.startsWith("lowerleg")) x = Math.max(0, swing) * (running ? 1.3 : 0.6);
          if (key.startsWith("foot")) x = swing * 0.12;
          if (key.startsWith("upperarm")) x = swing * (running ? 0.6 : 0.28);
          if (key.startsWith("forearm")) x = running ? -0.9 : -0.15;
        } else if (state === "jump") {
          const tuck = Math.sin(Math.PI * t);
          if (key.startsWith("upperleg")) x = -tuck * 0.65;
          if (key.startsWith("lowerleg")) x = tuck * 1.05;
          if (key.startsWith("upperarm")) { x = tuck * 0.6; z *= 1 - 0.25 * tuck; }
          if (key.startsWith("forearm")) x = -tuck * 0.5;
        } else if (state === "sit") {
          // 静态坐姿：大腿前抬接近水平、膝盖向后弯，前臂略前伸搭在扶手上。
          if (key.startsWith("upperleg")) x = -1.28;
          if (key.startsWith("lowerleg")) x = 1.34;
          if (key.startsWith("foot")) x = 0.18;
          if (key.startsWith("upperarm")) x = -0.22;
          if (key.startsWith("forearm")) x = -0.48;
        }
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(x, 0, z));
        times.push(t * duration); q.toArray(values, values.length);
      }
      const path = mesh.skeleton ? `.bones[${bone.name}]` : bone.name;
      tracks.push(new THREE.QuaternionKeyframeTrack(`${path}.quaternion`, times, values));
    }
    return new THREE.AnimationClip(`builtin-${state}`, duration, tracks);
  };
  return { idle: make("idle"), walk: make("walk"), run: make("run"), jump: make("jump"), sit: make("sit") };
}

export function installLocomotion(
  object: THREE.Object3D, mixer: THREE.AnimationMixer,
  clips: Record<LocomotionState, THREE.AnimationClip>,
  ik: LocomotionRuntime["ik"] = {},
): LocomotionRuntime {
  mixer.stopAllAction();
  const actions = Object.fromEntries(Object.entries(clips).map(([state, clip]) => [state, mixer.clipAction(clip)])) as LocomotionRuntime["actions"];
  actions.jump.setLoop(THREE.LoopOnce, 1);
  actions.jump.clampWhenFinished = true;
  const runtime: LocomotionRuntime = { mixer, actions, ik };
  object.userData.feudalLocomotion = runtime;
  const logicalRoot = object.userData.logicalRoot as THREE.Object3D | undefined;
  if (logicalRoot) logicalRoot.userData.feudalLocomotion = runtime;
  return runtime;
}

export function updateLocomotion(runtime: LocomotionRuntime, state: LocomotionState, speedRatio: number) {
  const action = runtime.actions[state];
  if (runtime.current !== state) {
    const previous = runtime.current ? runtime.actions[runtime.current] : undefined;
    action.reset().setEffectiveWeight(1).play();
    if (previous) action.crossFadeFrom(previous, 0.12, false);
    runtime.current = state;
  }
  action.setEffectiveTimeScale(state === "walk" || state === "run" ? speedRatio : 1);
  runtime.mixer.timeScale = 1;
}

/** Analytic trajectory, shared by keyboard/gamepad and both character types. */
export function jumpHeight(time: number, height = 9): number {
  const t = THREE.MathUtils.clamp(time / JUMP_DURATION, 0, 1);
  return 4 * height * t * (1 - t);
}
