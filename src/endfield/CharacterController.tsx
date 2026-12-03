import { followRider, mountOf } from "../feudalworld/horse";
import { carOf, stepCar, syncCarCollider, type CarState } from "../feudalworld/car";
import { useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useRef } from "react";
import * as THREE from "three";
import { resetToBindPose, skinnedMeshOf } from "./modelLoader";
import { groundHeight, moveInWorld, type WorldCollision } from "../feudalworld/worldPhysics";
import { itemMeshHeight, itemRampHeight, type WorldRamp } from "./itemRamps";
import { updateRunToggle } from "../feudalworld/playerInput";
import { QUAD_SEAT_RIDER_OFFSET, quadControl } from "../feudalworld/quadControl";
import { updateLocomotion, type LocomotionRuntime } from "./locomotion";
import { verticalStep } from "../feudalworld/verticalMotion";
import { aimHandWorldPosition, applyAimPose } from "./aimRig";

/**
 * 角色操控：手柄左摇杆/WASD 在地面移动模型（面朝移动方向），
 * 右摇杆环绕相机，移动量驱动 MMD 动作播放速度（静止即暂停在当前帧）。
 * firstPerson 时模型隐藏、相机钉在头部、右摇杆直接转头。
 * 必须放在 <Canvas> 内使用。
 */

const DEADZONE = 0.18;
/** MMD 模型身高约 20 units，跑速取真人慢跑的观感值 */
const BASE_SPEED = 12;
const RUN_MULT = 3.0;
const WALK_ANIM_SPEED = 10;
const RUN_ANIM_SPEED = 32;
const RUN_SPEED_THRESHOLD = 28;
const TURN_SMOOTH = 10;
const FOLLOW_SMOOTH = 8;
/** 四号谷地整张约 2km，对角一半留一点余量（场景单位：1.6m 角色 ≈ 20） */
const MAX_RADIUS = 18000;
/** 第一人称转头灵敏度（rad/s） */
const FP_YAW_SPEED = 2.6;
const FP_PITCH_SPEED = 1.8;
/** 第三人称（Canvas 初始）fov，退出第一人称时恢复 */
const TP_FOV = 55;
/** 普通环绕仍避免钻到水平线下；瞄准时允许相机绕到肩点下方，才能抬头打上坡/高处。 */
const TP_NORMAL_MAX_POLAR = Math.PI * 0.495;
const TP_AIM_MAX_POLAR = Math.PI * 0.78;

type OrbitLike = { target: THREE.Vector3; enabled: boolean; update: () => void; minPolarAngle?: number; maxPolarAngle?: number };

/** 武器瞄准运行态（父级武器系统每帧写入；装备+按住 LT 时 aiming=true，blend 由控制器平滑更新） */
export type CombatAimRuntime = { equipped: boolean; aiming: boolean; blend?: number; muzzle?: THREE.Vector3 };

/** three-stdlib 的 MMDAnimationHelper.objects 键类型偏窄（不含普通 Object3D），收窄成我们用到的小接口 */
export type MmdHelperLike = {
  objects: Map<THREE.Object3D, { mixer?: THREE.AnimationMixer }>;
  remove(object: THREE.Object3D): void;
  update(delta?: number): void;
  enable?(key: string, enabled: boolean): void;
};

function applyDeadzone(value: number): number {
  const abs = Math.abs(value);
  if (abs <= DEADZONE) return 0;
  return Math.sign(value) * ((abs - DEADZONE) / (1 - DEADZONE));
}

export function CharacterController({
  object,
  helper,
  playing,
  resetKey,
  focusY,
  headY = 18.6,
  onPadChange,
  movementEnabled = true,
  onNudge,
  restPose,
  firstPerson = false,
  tpDist = 50,
  tpHeight = 50,
  fpFov = 75,
  worldCollision,
  worldSpawn,
  itemRamps,
  itemMeshes,
  follow = null,
  followY = 0,
  followDist,
  followHeight,
  padDrive = true,
  combat,
}: {
  object: THREE.Object3D;
  helper: MmdHelperLike | null;
  playing: boolean;
  resetKey: number;
  focusY: number;
  /** 第一人称的眼睛高度（世界单位，随模型尺寸传入） */
  headY?: number;
  onPadChange?: (connected: boolean) => void;
  /** false=手柄正忙，或当前选中的是别的物体：摇杆不驱动角色 */
  movementEnabled?: boolean;
  /** 角色未获控制时，把同样的地面位移交给选中的物体（dx/dz，世界单位） */
  onNudge?: (dx: number, dz: number) => void;
  /** 静立姿势（骨名→四元数）：停步复位后在绑定位姿上叠加，让手臂放下贴胸 */
  restPose?: Record<string, [number, number, number, number]> | null;
  /** true=第一人称：模型隐藏，相机钉头部，右摇杆转头（走路仍可用） */
  firstPerson?: boolean;
  /** 第三人称机位：角色身后的水平距离 */
  tpDist?: number;
  /** 第三人称机位：相机离地高度 */
  tpHeight?: number;
  /** 第一人称视野（FOV，度） */
  fpFov?: number;
  worldCollision?: WorldCollision;
  worldSpawn?: { x: number; z: number; yaw?: number };
  /** 已放置工程物品（梯子/斜坡）的可行走斜面，随摆放实时更新 */
  itemRamps?: WorldRamp[];
  /** 已放置物品的场景网格（f3d 零件/装配、武器等）：向下射线打真实表面，能站上去 */
  itemMeshes?: ReadonlyMap<unknown, THREE.Object3D>;
  /** 相机跟随改挂别的物体（四足自机）：目标改用它的位置，人物本体仍可被驾驶/站桩 */
  follow?: THREE.Object3D | null;
  /** 跟随目标的高度偏移（世界单位，替代 focusY） */
  followY?: number;
  /** 跟随他物时的机位：目标身后水平距离（默认沿用 tpDist） */
  followDist?: number;
  /** 跟随他物时的机位：离地高度（默认沿用 tpHeight） */
  followHeight?: number;
  /** false=手柄归别处（四足舵机直控）：摇杆/按键不再驱动本角色和相机 */
  padDrive?: boolean;
  /** 武器装备/瞄准态：瞄准时移动减速、第三人称收窄视野并让角色面向镜头准星方向 */
  combat?: CombatAimRuntime;
}) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const controls = useThree((s) => s.controls) as OrbitLike | null;
  const keysRef = useRef<Set<string>>(new Set());
  const onNudgeRef = useRef(onNudge);
  onNudgeRef.current = onNudge;
  const yawRef = useRef(0);
  const wasMovingRef = useRef(false);
  const stopBlendRef = useRef(0);
  const runToggleRef = useRef({ running: false, pressed: false });
  const jumpRef = useRef({ time: -1, ground: 0, pressed: false, velocity: 0 });
  const standAppliedKeyRef = useRef("");
  const lastMixerRef = useRef<THREE.AnimationMixer | undefined>(undefined);
  const spawnRef = useRef(new THREE.Vector3());
  const lastWorldSpawnRef = useRef(worldSpawn);
  const padSeenRef = useRef(false);
  const fpRef = useRef({ on: false, yaw: 0, pitch: -0.04 });
  const aimBlendRef = useRef(0);
  const aimCameraMemoryRef = useRef<{ radius: number } | null>(null);
  const aimPitchTouchedRef = useRef(false);
  const liftRef = useRef(0);
  const seatedRef = useRef(false);
  const preSeatYawRef = useRef<number | null>(null);
  const scratch = useRef({
    move: new THREE.Vector3(),
    forward: new THREE.Vector3(),
    right: new THREE.Vector3(),
    offset: new THREE.Vector3(),
    spherical: new THREE.Spherical(),
    followTarget: new THREE.Vector3(),
    aimHand: new THREE.Vector3(),
    cameraProbe: new THREE.Vector3(),
    seatPos: new THREE.Vector3(),
    seatForward: new THREE.Vector3(),
  });

  // 键盘兜底（没插手柄也能走）
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.matches("input, textarea, select, [contenteditable=true]")) return;
      if (e.code === "Space") e.preventDefault();
      keysRef.current.add(e.code);
    };
    const up = (e: KeyboardEvent) => keysRef.current.delete(e.code);
    const blur = () => keysRef.current.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  // 手柄插拔提示
  useEffect(() => {
    if (typeof navigator === "undefined" || !("getGamepads" in navigator)) return;
    const check = () => {
      const pads = Array.from(navigator.getGamepads?.() ?? []).filter(Boolean);
      const connected = pads.length > 0;
      if (connected !== padSeenRef.current) {
        padSeenRef.current = connected;
        onPadChange?.(connected);
      }
    };
    check();
    window.addEventListener("gamepadconnected", check);
    window.addEventListener("gamepaddisconnected", check);
    return () => {
      window.removeEventListener("gamepadconnected", check);
      window.removeEventListener("gamepaddisconnected", check);
    };
  }, [onPadChange]);

  // 换模型时记新出生点；重置视角（resetKey 变化）时回出生点
  const lastObjectRef = useRef<THREE.Object3D | null>(null);
  useEffect(() => {
    const isNewObject = lastObjectRef.current !== object;
    lastObjectRef.current = object;
    const changedWorld = lastWorldSpawnRef.current !== worldSpawn;
    lastWorldSpawnRef.current = worldSpawn;
    if (isNewObject || changedWorld) {
      if (worldSpawn) object.position.set(worldSpawn.x, 0, worldSpawn.z);
      else if (changedWorld) object.position.set(0, 0, 0);
      spawnRef.current.copy(object.position);
    } else {
      object.position.copy(spawnRef.current);
    }
    yawRef.current = worldSpawn ? (worldSpawn.yaw ?? Math.PI) : 0;
    object.rotation.y = yawRef.current;
    jumpRef.current = { time: -1, ground: object.position.y, pressed: false, velocity: 0 };
    // Resetting always puts the rider back on foot; the horse stays where it was left.
    delete object.userData.feudalMount;
    // Same for the car: the vehicle stays parked where it was, its blocker re-arms.
    const carState = object.userData.feudalCar as CarState | undefined;
    if (carState) {
      delete object.userData.feudalCar;
      if (carState.collider) syncCarCollider(carState.car, carState.collider, false);
    }
    liftRef.current = 0;
  }, [resetKey, object, worldSpawn]);

  /** 把相机放到第三人称机位（角色身后 tpDist、离地 tpHeight） */
  const applyTpPose = useCallback(() => {
    const f = follow ?? object;
    const fy = follow ? followY : focusY;
    controls?.target.set(f.position.x, f.position.y + fy, f.position.z);
    // 跟随他物时没有角色朝向，沿用当前相机方位角，避免机位跳变
    const az = follow
      ? Math.atan2(camera.position.x - f.position.x, camera.position.z - f.position.z)
      : yawRef.current;
    const dist = follow ? followDist ?? tpDist : tpDist;
    const height = follow ? followHeight ?? tpHeight : tpHeight;
    camera.position.set(
      f.position.x - Math.sin(az) * dist,
      f.position.y + height,
      f.position.z - Math.cos(az) * dist,
    );
    controls?.update();
  }, [camera, controls, focusY, followY, followDist, followHeight, object, follow, tpDist, tpHeight]);

  // 视角调节滑杆拖动即时生效（第一人称调 FOV；第三人称重放机位）
  useEffect(() => {
    if (firstPerson) {
      camera.fov = fpFov;
      camera.updateProjectionMatrix();
    } else {
      applyTpPose();
    }
  }, [firstPerson, fpFov, tpDist, tpHeight, camera, applyTpPose]);

  useFrame((frameState, rawDelta) => {
    const movementAllowed = movementEnabled && !object.userData.feudalClassroomOpen;
    const dt = Math.min(rawDelta, 0.05);
    // Riding: physics works at hoof level, the rider is drawn at saddle height afterwards.
    object.position.y -= liftRef.current;
    const riding = mountOf(object);
    const driving = carOf(object);
    const seatObject = quadControl.seatMode ? quadControl.seatObject : null;
    const seated = Boolean(seatObject?.parent);
    // 刚上车先记住步行朝向；刚下车恢复它。椅子/四足本身可能带俯仰滚转，
    // 直接把座位 yaw 带回家会让角色下车后朝向反掉。
    if (!seated && !seatedRef.current) preSeatYawRef.current = yawRef.current;
    if (!seatedRef.current && seated && preSeatYawRef.current == null) preSeatYawRef.current = yawRef.current;
    if (seatedRef.current && !seated) {
      const exitYaw = preSeatYawRef.current ?? yawRef.current;
      yawRef.current = exitYaw;
      object.rotation.set(0, exitYaw, 0);
      preSeatYawRef.current = null;
      const root = quadControl.selfRoot;
      if (root) {
        const x = root.position.x + 4 * quadControl.bodyScale;
        const z = root.position.z + 2 * quadControl.bodyScale;
        const y = worldCollision ? groundHeight(x, z, worldCollision, root.position.y) : 0;
        object.position.set(x, y, z);
        jumpRef.current.velocity = 0;
        jumpRef.current.time = -1;
      }
    }
    seatedRef.current = seated;
    const combatAiming = Boolean(combat?.equipped && combat.aiming && !follow && !driving && !seated);
    if (!combat?.equipped) aimPitchTouchedRef.current = false;
    aimBlendRef.current += ((combatAiming ? 1 : 0) - aimBlendRef.current) * (1 - Math.exp(-dt * 11));
    if (!combatAiming && aimBlendRef.current < 0.015) aimBlendRef.current = 0;
    if (combat) combat.blend = aimBlendRef.current;
    liftRef.current = 0;
    const s = scratch.current;

    // ---- 输入采集：手柄优先，键盘叠加 ----
    let ax = 0;
    let ay = 0;
    let camX = 0;
    let camY = 0;
    const pads = navigator.getGamepads?.() ?? [];
    let pad: Gamepad | null = null;
    for (const item of pads) {
      if (item && item.connected) {
        pad = item;
        break;
      }
    }
    if (pad && padDrive) {
      ax = applyDeadzone(pad.axes[0] ?? 0);
      ay = applyDeadzone(pad.axes[1] ?? 0);
    }
    // 右摇杆=视角：正常模式或自机（follow，左摇杆已归舵机直控）都可用
    if (pad && (padDrive || follow)) {
      camX = applyDeadzone(pad.axes[2] ?? 0);
      camY = applyDeadzone(pad.axes[3] ?? 0);
    }
    const keys = keysRef.current;
    const kLeft = keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0;
    const kRight = keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0;
    const kUp = keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0;
    const kDown = keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0;
    ax = THREE.MathUtils.clamp(ax + kRight - kLeft, -1, 1);
    ay = THREE.MathUtils.clamp(ay + kDown - kUp, -1, 1);

    const magnitude = Math.min(1, Math.hypot(ax, ay));
    if (!pad) runToggleRef.current.running = false;
    const padRunning = updateRunToggle(runToggleRef.current, padDrive && Boolean(pad?.buttons[10]?.pressed), movementAllowed);
    const running = keys.has("ShiftLeft") || keys.has("ShiftRight") || padRunning;

    // ---- 移动：相对相机方向。角色被选中才走；否则把同一段位移交给选中的物体 ----
    let characterMoving = false;
    let actualSpeed = 0;
    if (driving && movementAllowed && worldCollision) {
      // Driving: sticks are car controls (W/S throttle, A/D steer), not camera-relative walking.
      stepCar(driving.car, THREE.MathUtils.clamp(-ay, -1, 1), THREE.MathUtils.clamp(ax, -1, 1),
        keys.has("ShiftLeft") || keys.has("ShiftRight") || padRunning, dt, worldCollision);
      object.position.set(driving.car.root.position.x, driving.car.root.position.y, driving.car.root.position.z);
      object.rotation.y = driving.car.heading;
      yawRef.current = driving.car.heading;
      actualSpeed = Math.abs(driving.car.speed);
    } else if (magnitude > 0.01 && !object.userData.feudalClassroomOpen && (movementAllowed || onNudgeRef.current)) {
      camera.getWorldDirection(s.forward);
      s.forward.y = 0;
      if (s.forward.lengthSq() < 1e-6) s.forward.set(0, 0, -1);
      s.forward.normalize();
      s.right.crossVectors(s.forward, THREE.Object3D.DEFAULT_UP).normalize();
      s.move
        .set(0, 0, 0)
        .addScaledVector(s.forward, -ay)
        .addScaledVector(s.right, ax);
      if (s.move.lengthSq() > 1e-6) {
        s.move.normalize();
        // 所有场景统一基础速度：河湾小镇角色与工坊同为 ~20 单位身高，
        // 不再按大尺度场景膨胀速度；镇内远距离用马/赛车代步
        const speed = BASE_SPEED * (running ? RUN_MULT : 1) * (riding?.speed ?? 1) * (combatAiming ? 0.45 : 1);
        const step = speed * magnitude * dt;
        if (movementAllowed) {
          const oldX = object.position.x;
          const oldZ = object.position.z;
          characterMoving = true;
          if (worldCollision) {
            const next = moveInWorld(object.position.x, object.position.z, s.move.x * step, s.move.z * step, riding ? 6 : 3.5, worldCollision, object.position.y);
            characterMoving = Math.hypot(next.x - object.position.x, next.z - object.position.z) > 0.001;
            object.position.set(next.x, object.position.y, next.z);
          } else object.position.addScaledVector(s.move, step);
          if (object.position.length() > MAX_RADIUS) object.position.setLength(MAX_RADIUS);
          actualSpeed = dt > 0 ? Math.hypot(object.position.x - oldX, object.position.z - oldZ) / dt : 0;

          const targetYaw = Math.atan2(s.move.x, s.move.z);
          let delta = targetYaw - yawRef.current;
          delta = Math.atan2(Math.sin(delta), Math.cos(delta));
          yawRef.current += delta * (1 - Math.exp(-dt * TURN_SMOOTH));
          object.rotation.y = yawRef.current;
        } else {
          onNudgeRef.current?.(s.move.x * step, s.move.z * step);
        }
      }
    }

    const jump = jumpRef.current;
    // 地面 = 场景地形/台面 与 摆放物坡面 的较高者；
    // 无碰撞体的场景有了坡面也要按平地 y=0 作基线，否则走下斜坡会悬空
    let base = jump.ground;
    if (worldCollision) {
      base = groundHeight(object.position.x, object.position.z, worldCollision, object.position.y);
    } else if (itemRamps?.length || itemMeshes) {
      base = 0;
    }
    const itemSupport = Math.max(
      itemRamps?.length ? itemRampHeight(object.position.x, object.position.z, object.position.y, itemRamps) : 0,
      itemMeshes ? itemMeshHeight(object.position.x, object.position.z, object.position.y, itemMeshes.values()) : 0,
    );
    jump.ground = itemSupport > 0 ? Math.max(base, itemSupport) : base;
    const jumpPressed = keys.has("Space") || (padDrive && Boolean(pad?.buttons[0]?.pressed));
    if (seated) {
      // 坐驾驶台时位置由椅子安装位驱动，不参与步行重力/跳跃。
      jump.velocity = 0;
      jump.time = -1;
      jump.pressed = jumpPressed;
    } else {
      const vertical = verticalStep(object.position.y, jump.velocity, jump.ground, dt, movementAllowed && !driving && jumpPressed && !jump.pressed);
      object.position.y = vertical.y;
      jump.velocity = vertical.velocity;
      jump.time = vertical.airborne ? Math.max(0, jump.time) + dt : -1;
      jump.pressed = jumpPressed;
    }

    // 瞄准（LT）时角色面向屏幕准星方向：没推摇杆转身射击也不会朝背后打
    if (combatAiming && !firstPerson) {
      camera.getWorldDirection(s.forward);
      s.forward.y = 0;
      if (s.forward.lengthSq() > 1e-6) {
        const targetYaw = Math.atan2(s.forward.x, s.forward.z);
        let delta = targetYaw - yawRef.current;
        delta = Math.atan2(Math.sin(delta), Math.cos(delta));
        yawRef.current += delta * (1 - Math.exp(-dt * 14));
        object.rotation.y = yawRef.current;
      }
    }

    // ---- 相机：第一人称钉头部自由转头；第三人称右摇杆环绕 + 跟随 ----
    const fp = fpRef.current;
    if (firstPerson) {
      if (!fp.on) {
        fp.on = true;
        fp.yaw = yawRef.current;
        fp.pitch = -0.04;
        object.visible = false;
      }
      fp.yaw += camX * dt * FP_YAW_SPEED;
      fp.pitch = THREE.MathUtils.clamp(fp.pitch - camY * dt * FP_PITCH_SPEED, -1.25, 1.05);
      const fpTargetFov = combatAiming ? fpFov * 0.68 : fpFov;
      if (Math.abs(camera.fov - fpTargetFov) > 0.05) {
        camera.fov += (fpTargetFov - camera.fov) * (1 - Math.exp(-dt * 10));
        camera.updateProjectionMatrix();
      }
      const hx = object.position.x + Math.sin(fp.yaw) * 1.4;
      const hz = object.position.z + Math.cos(fp.yaw) * 1.4;
      const hy = object.position.y + headY;
      camera.position.set(hx, hy, hz);
      camera.lookAt(
        hx + Math.sin(fp.yaw) * Math.cos(fp.pitch),
        hy + Math.sin(fp.pitch),
        hz + Math.cos(fp.yaw) * Math.cos(fp.pitch),
      );
      if (controls) controls.enabled = false;
    } else {
      if (fp.on) {
        fp.on = false;
        object.visible = true;
        camera.fov = TP_FOV;
        camera.updateProjectionMatrix();
        if (controls) controls.enabled = true;
        applyTpPose();
      }
      const targetFov = combatAiming ? 42 : TP_FOV;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-dt * 10));
        camera.updateProjectionMatrix();
      }
      if (controls) {
        const polarMax = THREE.MathUtils.lerp(TP_NORMAL_MAX_POLAR, TP_AIM_MAX_POLAR, aimBlendRef.current);
        controls.minPolarAngle = 0.08;
        controls.maxPolarAngle = polarMax;
        if (Math.abs(camX) > 0.001 || Math.abs(camY) > 0.001) {
          s.offset.copy(camera.position).sub(controls.target);
          s.spherical.setFromVector3(s.offset);
          s.spherical.theta -= camX * dt * 2.2;
          s.spherical.phi = THREE.MathUtils.clamp(s.spherical.phi - camY * dt * 1.6, 0.08, polarMax);
          camera.position.copy(controls.target).add(s.offset.setFromSpherical(s.spherical));
        }
        const fObj = follow ?? object;
        s.followTarget.set(
          fObj.position.x,
          fObj.position.y + (follow ? followY : focusY + (riding?.lift ?? driving?.lift ?? 0)),
          fObj.position.z,
        );
        const aimBlend = aimBlendRef.current;
        if (aimBlend > 0.001) {
          // 过肩视角：机位站到持枪手那一侧，准星旁只留肩/手臂，身体不再挡住射击线。
          s.followTarget.y += 5.2 * aimBlend;
          const hand = aimHandWorldPosition(object, s.aimHand);
          let side = 1;
          if (hand) {
            object.worldToLocal(hand);
            side = hand.x >= 0 ? 1 : -1;
          }
          s.right.set(side, 0, 0).applyQuaternion(object.quaternion).normalize();
          s.followTarget.addScaledVector(s.right, 6.0 * aimBlend);
        }
        const prevX = controls.target.x;
        const prevY = controls.target.y;
        const prevZ = controls.target.z;
        controls.target.lerp(s.followTarget, 1 - Math.exp(-dt * FOLLOW_SMOOTH));
        // OrbitControls 每帧用「相机 − 目标」重算偏移；只挪目标时相机会钉在原地。
        // 把目标的位移加回相机，环绕距离和角度保持不变，镜头跟着角色走。
        camera.position.x += controls.target.x - prevX;
        camera.position.y += controls.target.y - prevY;
        camera.position.z += controls.target.z - prevZ;
        if (aimBlend > 0.001) {
          s.offset.copy(camera.position).sub(controls.target);
          s.spherical.setFromVector3(s.offset);
          if (!aimCameraMemoryRef.current) {
            aimCameraMemoryRef.current = { radius: s.spherical.radius };
          }
          const memory = aimCameraMemoryRef.current;
          if (Math.abs(camY) > 0.001) aimPitchTouchedRef.current = true;
          const pull = 1 - Math.exp(-dt * 8);
          // 仰视时相机会绕到肩点下方。撞地不抬高相机（那会改变俯仰角），
          // 而是沿视线方向把机位拉近，保证“推上去多少”仍然等于“看上去多少”。
          let radiusCap = 32;
          s.offset.setFromSpherical(s.spherical).normalize();
          if (s.offset.y < -1e-5) {
            const clearance = THREE.MathUtils.lerp(6, 2.2, aimBlend);
            const floorAt = (x: number, z: number) => Math.max(worldCollision?.sceneryHeight?.(x, z) ?? 0, object.position.y);
            s.cameraProbe.copy(controls.target).addScaledVector(s.offset, 32);
            if (s.cameraProbe.y < floorAt(s.cameraProbe.x, s.cameraProbe.z) + clearance) {
              let lo = 0.5;
              let hi = 32;
              for (let i = 0; i < 9; i++) {
                const mid = (lo + hi) * 0.5;
                s.cameraProbe.copy(controls.target).addScaledVector(s.offset, mid);
                if (s.cameraProbe.y >= floorAt(s.cameraProbe.x, s.cameraProbe.z) + clearance) lo = mid;
                else hi = mid;
              }
              radiusCap = lo;
            }
          }
          const desiredRadius = Math.min(THREE.MathUtils.lerp(memory.radius, 32, aimBlend), radiusCap);
          s.spherical.radius += (desiredRadius - s.spherical.radius) * pull;
          s.spherical.radius = Math.min(s.spherical.radius, radiusCap);
          // 首次进瞄准时先把俯仰回正到肩线；玩家一旦推过上下摇杆，之后就尊重玩家角度，不再回拉。
          if (!aimPitchTouchedRef.current && combatAiming) {
            s.spherical.phi += (1.46 - s.spherical.phi) * pull * aimBlend;
          }
          camera.position.copy(controls.target).add(s.offset.setFromSpherical(s.spherical));
        } else {
          aimCameraMemoryRef.current = null;
        }
        const sceneryTerrain = worldCollision?.sceneryHeight?.(camera.position.x, camera.position.z);
        const terrain = aimBlend > 0.001 ? Math.max(sceneryTerrain ?? 0, object.position.y) : sceneryTerrain;
        if (terrain !== undefined) {
          const clearance = THREE.MathUtils.lerp(6, 2.2, aimBlend);
          camera.position.y = Math.max(camera.position.y, terrain + clearance);
        }
        controls.update();
      }
    }

    // ---- 动作速度联动：跑动必播；「自动播放」只管原地慢速播；停下且自动播放关闭时复位站立 ----
    const moving = characterMoving;
    const locomotion = object.userData.feudalLocomotion as LocomotionRuntime | undefined;
    const skinned = skinnedMeshOf(object);
    if (locomotion) {
      const state = seated ? "sit" : riding || driving ? "idle" : jump.time >= 0 ? "jump" : moving ? (running || actualSpeed > RUN_SPEED_THRESHOLD ? "run" : "walk") : playing ? "walk" : "idle";
      const animSpeed = state === "run" ? RUN_ANIM_SPEED : WALK_ANIM_SPEED;
      // 动作槽来自不同 VMD/程序化片段，覆盖骨骼集合不一致。切状态时先把骨骼和 helper 备份
      // 一起回绑定位姿；否则上一段动作里存在、下一段不写的骨会永远冻在残姿（下车/停步后朝向反）。
      if (locomotion.current !== state && skinned) {
        resetToBindPose(object);
        const entry = helper?.objects.get(skinned) as { backupBones?: Float32Array } | undefined;
        if (entry?.backupBones) {
          skinned.skeleton.bones.forEach((bone, index) => {
            bone.position.toArray(entry.backupBones!, index * 7);
            bone.quaternion.toArray(entry.backupBones!, index * 7 + 3);
          });
        }
      }
      updateLocomotion(locomotion, state, moving ? actualSpeed / animSpeed : 0.5);
      if (skinned && helper?.objects.has(skinned)) {
        helper.enable?.("ik", Boolean(locomotion.ik[state]));
        helper.update(dt);
      } else locomotion.mixer.update(dt);
    } else if (skinned && helper && helper.objects.has(skinned)) {
      const entry = helper.objects.get(skinned);
      const mixer = entry?.mixer;
      if (lastMixerRef.current !== mixer) {
        lastMixerRef.current = mixer;
        standAppliedKeyRef.current = "";
      }
      const action = mixer ? (mixer as unknown as { _actions?: THREE.AnimationAction[] })._actions?.[0] : undefined;
      if (mixer) {
        if (moving) {
          if (action && (!wasMovingRef.current || !action.isRunning())) {
            if (!action.isRunning()) action.reset().play();
            action.fadeIn(0.15);
          }
          stopBlendRef.current = 0;
          mixer.timeScale = actualSpeed / (running || actualSpeed > RUN_SPEED_THRESHOLD ? RUN_ANIM_SPEED : WALK_ANIM_SPEED);
        } else if (playing) {
          if (action && !action.isRunning()) action.reset().fadeIn(0.15).play();
          mixer.timeScale = 0.25;
          stopBlendRef.current = 0;
        } else if (wasMovingRef.current) {
          action?.fadeOut(0.15);
          stopBlendRef.current = 0.15;
        }
      }
      stopBlendRef.current = Math.max(0, stopBlendRef.current - dt);
      helper.update(dt);
      // 停步且自动播放关闭：停 Action、复位「绑定位姿+贴胸站姿」并同步 helper 骨骼备份
      // （helper._animateMesh 每帧 _restoreBones 用上一帧备份覆盖外部改动，必须一起刷；
      //   standApplied 标记保证只在需要时做一次，跑动/自动播放恢复时清除）
      const standKey = `${playing}-${moving}`;
      if (standKey !== standAppliedKeyRef.current && !moving && !playing && stopBlendRef.current === 0) {
        if (action && action.isRunning()) action.stop();
        mixer && (mixer.timeScale = 0);
        const entryAny = helper.objects.get(skinned) as { backupBones?: Float32Array } | undefined;
        resetToBindPose(object);
        const skeleton = skinned.skeleton;
        if (restPose && skeleton) {
          for (const [name, quat] of Object.entries(restPose)) {
            skeleton.getBoneByName(name)?.quaternion.set(quat[0], quat[1], quat[2], quat[3]);
          }
        }
        if (entryAny?.backupBones) {
          const bones = skeleton.bones;
          bones.forEach((b, i) => {
            b.position.toArray(entryAny.backupBones!, i * 7);
            b.quaternion.toArray(entryAny.backupBones!, i * 7 + 3);
          });
        }
        standAppliedKeyRef.current = standKey;
      } else if (standKey !== standAppliedKeyRef.current && (moving || playing)) {
        standAppliedKeyRef.current = standKey;
      }
    }
    // 瞄准姿势必须在动画/IK 解算之后覆盖，否则动画会先把手臂写回普通动作。
    applyAimPose(object, aimBlendRef.current);
    wasMovingRef.current = moving;
    if (riding) {
      followRider(object, object.position.y, actualSpeed, dt, frameState.clock.elapsedTime);
      object.position.y += riding.lift;
      liftRef.current = riding.lift;
    } else if (driving) {
      object.position.y += driving.lift;
      liftRef.current = driving.lift;
      object.visible = false;
    }
    // 驾驶台：人物不隐藏，骨架保持坐姿，脚底原点锁到椅子局部座位锚点，随四足姿态一起运动。
    if (seated && seatObject) {
      seatObject.updateWorldMatrix(true, false);
      s.seatPos.copy(QUAD_SEAT_RIDER_OFFSET).applyMatrix4(seatObject.matrixWorld);
      object.position.copy(s.seatPos);
      seatObject.getWorldQuaternion(object.quaternion);
      s.seatForward.set(0, 0, 1).applyQuaternion(object.quaternion);
      yawRef.current = Math.atan2(s.seatForward.x, s.seatForward.z);
    }
    // 第一人称 / 开车 / 无驾驶台的实验自机隐藏人物；坐驾驶台时保持可见。
    object.visible = !(fpRef.current.on || Boolean(driving) || (Boolean(follow) && !seated));
    // 测试钩子：相机与跟随目标（自机模式验证镜头钉在四足上/右摇杆环绕）
    (window as unknown as Record<string, unknown>).__endfieldCamTarget = controls?.target ?? null;
    (window as unknown as Record<string, unknown>).__endfieldCam = camera;
  });

  return null;
}
