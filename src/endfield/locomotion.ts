import * as THREE from "three";
import { normalizeBoneKey } from "./modelLoader";

export const LIGHTWEIGHT_CHARACTER = "builtin:riverbend-traveler";
export const JUMP_DURATION = 0.8;
export type LocomotionState = "idle" | "walk" | "run" | "jump";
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
  const make = (state: LocomotionState) => {
    const duration = state === "jump" ? JUMP_DURATION : state === "run" ? 0.56 : 0.9;
    const tracks: THREE.KeyframeTrack[] = [];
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
        if (mesh.skeleton && key.startsWith("upperarm")) z = (right ? 1 : -1) * 1.25;
        if (state === "walk" || running) {
          if (key.startsWith("upperleg")) x = swing * (running ? 0.8 : 0.42);
          if (key.startsWith("lowerleg")) x = -Math.max(0, swing) * (running ? 1.3 : 0.6);
          if (key.startsWith("foot")) x = -swing * 0.12;
          if (key.startsWith("upperarm")) x = -swing * (running ? 0.6 : 0.28);
          if (key.startsWith("forearm")) x = running ? -0.9 : -0.15;
        } else if (state === "jump") {
          const tuck = Math.sin(Math.PI * t);
          if (key.startsWith("upperleg")) x = tuck * 0.65;
          if (key.startsWith("lowerleg")) x = -tuck * 1.05;
          if (key.startsWith("upperarm")) { x = -tuck * 0.6; z *= 1 - 0.25 * tuck; }
          if (key.startsWith("forearm")) x = -tuck * 0.5;
        }
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(x, 0, z));
        times.push(t * duration); q.toArray(values, values.length);
      }
      const path = mesh.skeleton ? `.bones[${bone.name}]` : bone.name;
      tracks.push(new THREE.QuaternionKeyframeTrack(`${path}.quaternion`, times, values));
    }
    return new THREE.AnimationClip(`builtin-${state}`, duration, tracks);
  };
  return { idle: make("idle"), walk: make("walk"), run: make("run"), jump: make("jump") };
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
