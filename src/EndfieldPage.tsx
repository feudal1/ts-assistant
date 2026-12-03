import { OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import {
  Component,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type MutableRefObject,
  type ReactNode,
  type RefObject,
} from "react";
import { GLTFLoader, mergeBufferGeometries, MMDAnimationHelper } from "three-stdlib";
import * as THREE from "three";
import { CharacterController, type CombatAimRuntime, type MmdHelperLike } from "./endfield/CharacterController";
import { AiCompanion, CompanionPanel, type CompanionCommand } from "./endfield/AiCompanion";
import { GameTrees } from "./endfield/GameTrees";
import { VillageMinimap } from "./feudalworld/VillageMinimap";
import { VillageResidents } from "./feudalworld/VillageResidents";
import { fetchEndfieldWeapons, fetchFeudal3dItems, invalidateFeudal3dGeometry, itemThumbnailUrl, loadFeudal3dItemGeometry, loadFeudal3dProjectGeometry, loadFeudal3dProjectModel, loadPropGeometry, loadPropMap, loadWeaponGeometry, loadWeaponMap, FEUDAL3D_MM_TO_UNIT, type Feudal3dAssemblyData, type Feudal3dItem, type Feudal3dSubPart } from "./endfield/feudal3dItems";
import { applyMotorAngle, motorChainDepth, type AssemblyMotor } from "./feudal3dMotor";
import { worldMatrix } from "./feudal3dNative";
import { DRIVING_SEAT_KEY, ELEVATOR_SHAFT, PLATFORM_L, PLATFORM_W, RANGE_GUN_KEY, RANGE_TARGET_KEY, RANGE_WALL_KEY, engItemGeometry, engItemList, glassPlatformGeometry, liftGeometry, platformGeometry, platformRamp, rangeItemList, trainingGunGeometry } from "./endfield/engItems";
import type { WorldRamp } from "./endfield/itemRamps";
import { getChatProxyDefaultOrigin } from "./chatProxyUrl";
import { loadFeudal3dProjectPicks } from "./feudal3dProjectFile";
import { ensureItemThumbnails, renderAndStoreItemThumbnail } from "./endfield/itemThumbnail";
import { EMPTY_PAD, sampleEndfieldPad, stickSector } from "./endfield/endfieldGamepad";
import { applyQuadMount, onQuadChange, quadControl, quadMountForDrop, quadMountWorldPosition, setQuadSeatMode, type QuadMount } from "./feudalworld/quadControl";
import { cameraPoseFor, computeBounds, type ModelBounds } from "./endfield/fitCamera";
import {
  chooseMotionForModel,
  detectModelKind,
  evictClipCache,
  evictPmxCache,
  isSupportedModelFile,
  loadModelFromFile,
  loadObjFromUrl,
  loadPmxFromUrl,
  loadSceneFromFiles,
  loadSceneFromGlbUrl,
  loadSceneFromPmxUrl,
  loadVmdClipFromUrl,
  logicalRootForPmx,
  resetToBindPose,
  skinnedMeshOf,
} from "./endfield/modelLoader";
import { disposeObject3D } from "./endfield/disposeObject";
import { openFeudal3dWithMesh, type Feudal3dEditRequest } from "./endfield/showInFeudal3d";
import { readFeudal3dProjectText } from "./feudal3dProjectFile";
import "./endfield.css";
import { createVillagePlayer, createVillageWorld, VILLAGE_SCENE } from "./feudalworld/villageWorld";
import { createStairGymWorld, GYM_SCENE } from "./feudalworld/stairGym";
import { QuadPanel, QuadRobot } from "./feudalworld/QuadRobot";
import { VillageHorse } from "./feudalworld/VillageHorse";
import { VillageCar } from "./feudalworld/VillageCar";
import { VillageClassroom } from "./feudalworld/VillageClassroom";
import { createLocomotionClips, installLocomotion, LIGHTWEIGHT_CHARACTER, type LocomotionRuntime } from "./endfield/locomotion";
import { aimHandWorldPosition } from "./endfield/aimRig";
import { moveInWorld, type WorldCollision } from "./feudalworld/worldPhysics";
import "./feudalworld/worldUi.css";
import { WorldVisuals } from "./feudalworld/WorldLookRenderer";
import { readWorldLook, saveWorldLook, type WorldLook } from "./feudalworld/worldMaterials";

/** 崩溃探针：error/unhandledrejection/webglcontextlost → localStorage 环形日志。
 * 白屏复现后读 localStorage["endfield-crashlog"] 即可定位是渲染崩还是上下文丢。 */
{
  const w = window as unknown as { __endfieldCrashTrap?: boolean };
  if (!w.__endfieldCrashTrap) {
    w.__endfieldCrashTrap = true;
    const log = (kind: string, msg: string) => {
      try {
        const raw = localStorage.getItem("endfield-crashlog");
        const arr = raw ? (JSON.parse(raw) as { t: string; kind: string; msg: string }[]) : [];
        arr.push({ t: new Date().toISOString(), kind, msg: msg.slice(0, 800) });
        while (arr.length > 60) arr.shift();
        localStorage.setItem("endfield-crashlog", JSON.stringify(arr));
      } catch { /* 存储挂了就算了 */ }
    };
    window.addEventListener("error", (e) => {
      const er = e.error as { stack?: string } | undefined;
      log("error", `${e.message} @${e.filename}:${e.lineno} ${er?.stack ?? ""}`);
    });
    window.addEventListener("unhandledrejection", (e) => {
      const r = e.reason as { message?: string; stack?: string } | string;
      log("rejection", typeof r === "string" ? r : `${r?.message ?? ""} ${r?.stack ?? ""}`);
    });
    document.addEventListener("webglcontextlost", (e) => log("webglcontextlost", String((e.target as Element)?.tagName)), true);
  }
}

type OrbitLike = { target: THREE.Vector3; update: () => void };

/** 渲染错误边界：以前树里任一处抛错 = 整页白屏（endfield-page 白底）。
 * 现在兜成错误条（错误原文进 crashlog），场景至少还剩 UI 可用。 */
class ErrorBoundary extends Component<{ children?: ReactNode }, { err: Error | null }> {
  override state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) {
    return { err };
  }
  override componentDidCatch(err: Error) {
    try {
      const raw = localStorage.getItem("endfield-crashlog");
      const arr = raw ? (JSON.parse(raw) as { t: string; kind: string; msg: string }[]) : [];
      arr.push({ t: new Date().toISOString(), kind: "render", msg: `${err.message} ${err.stack ?? ""}`.slice(0, 800) });
      while (arr.length > 60) arr.shift();
      localStorage.setItem("endfield-crashlog", JSON.stringify(arr));
    } catch { /* noop */ }
  }
  override render() {
    if (this.state.err) {
      return (
        <div style={{ position: "absolute", inset: 0, zIndex: 9999, background: "#1a1f26", color: "#ffb4b4", padding: 24, fontSize: 13, whiteSpace: "pre-wrap", overflow: "auto" }}>
          <b style={{ color: "#ffd24a" }}>场景渲染崩了（详情已记入 crashlog）</b>
          {"\n"}{this.state.err.message}
          {"\n\n"}{(this.state.err.stack ?? "").split("\n").slice(0, 12).join("\n")}
          {"\n\n"}刷新页面重试
        </div>
      );
    }
    return this.props.children;
  }
}

type LoadStatus =
  | { kind: "idle"; message: string }
  | { kind: "loading"; message: string }
  | { kind: "ready"; message: string; fileName: string }
  | { kind: "error"; message: string };

type ModelEntry = { name: string; pmxFiles: string[]; fileCount: number };
type MotionEntry = { name: string; file: string; mtimeMs?: number };
type SceneEntry = {
  name: string;
  files: string[];
  kind?: "obj" | "pmx" | "glb" | "builtin" | "stairGym";
  hasVegetation?: boolean;
  /** scene.json 可选：GLB 场景整体缩放（默认 12.5 = 米→场景单位） */
  scale?: number;
};

const IDLE_STATUS: LoadStatus = {
  kind: "idle",
  message: "从模型库选择 PMX，或拖入 .fbx / .glb / .gltf",
};

const MODELS_DIR_HINT = "C:\\my_data\\endfield_mods\\models";
/** 整张四号谷地约 2km，按场景单位留出山体和镜头拉远的余量 */
const SCENE_FAR = 48000;

/** 模型库/动作接口路径（数组段逐段编码，保留目录结构的斜杠） */
function apiUrl(segments: string[]): string {
  return `/api/endfield/${segments.map((seg) => encodeURIComponent(seg)).join("/")}`;
}

function CameraRig({
  bounds,
  resetKey,
}: {
  bounds: ModelBounds;
  resetKey: number;
}) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const controls = useThree((s) => s.controls) as OrbitLike | null;
  useLayoutEffect(() => {
    if (!controls) return;
    const pose = cameraPoseFor(bounds);
    camera.near = Math.max(pose.near, 0.5);
    camera.far = SCENE_FAR;
    camera.updateProjectionMatrix();
    camera.position.set(...pose.position);
    controls.target.set(bounds.cx, bounds.cy, bounds.cz);
    controls.update();
  }, [bounds, resetKey, controls, camera]);
  return null;
}

function LoadedModel({ object }: { object: THREE.Object3D }) {
  // 人物不可点选：射线穿透，点在人身上等于点到后面的物品或空白
  useLayoutEffect(() => {
    const previous: { obj: THREE.Object3D; raycast: THREE.Object3D["raycast"] }[] = [];
    object.traverse((child) => {
      previous.push({ obj: child, raycast: child.raycast });
      child.raycast = () => {};
    });
    return () => {
      for (const row of previous) row.obj.raycast = row.raycast;
    };
  }, [object]);
  // dispose={null}：对象由模块缓存持有，热更新/重挂载不得销毁
  return <primitive object={object} dispose={null} />;
}

function CharacterSkeleton({ object }: { object: THREE.Object3D }) {
  const helper = useMemo(() => {
    const skeleton = new THREE.SkeletonHelper(object);
    const materials = Array.isArray(skeleton.material) ? skeleton.material : [skeleton.material];
    materials.forEach((material) => {
      material.depthTest = false;
      material.transparent = true;
    });
    skeleton.renderOrder = 1000;
    skeleton.raycast = () => {};
    return skeleton;
  }, [object]);
  useEffect(() => () => helper.dispose(), [helper]);
  return <primitive object={helper} dispose={null} />;
}

const CLEAR = "#ffffff";

/** 模块级动画 helper 与已加载状态：跨热更新/重挂载存活，导入一次处处复用 */
let sharedHelper: MMDAnimationHelper | null = null;

function getSharedHelper(): MMDAnimationHelper {
  if (!sharedHelper) {
    sharedHelper = new MMDAnimationHelper();
    // Only initialize once: rendering the page must not reset the active motion's IK setting.
    sharedHelper.enable("grant", true);
    sharedHelper.enable("ik", false);
  }
  return sharedHelper;
}

let ammoLoading: Promise<void> | null = null;

/** MMD 刚体物理需要全局 Ammo（ammo.js wasm 构建，约 1.7MB）。只在遇到带刚体的 PMX 时按需加载一次。 */
function ensureMmdAmmo(): Promise<void> {
  ammoLoading ??= (async () => {
    const [{ default: AmmoFactory }, { default: wasmUrl }] = await Promise.all([
      import("ammojs3/dist/ammo.wasm.js"),
      import("ammojs3/dist/ammo.wasm.wasm?url"),
    ]);
    // 工厂内部有一句 this.Ammo = module——裸调用 this 是 undefined 会静默卡死，必须绑到 globalThis
    const api = await (AmmoFactory as (this: unknown, args?: { locateFile?: (file: string) => string }) => Promise<unknown>).call(globalThis, {
      locateFile: () => wasmUrl,
    });
    (window as { Ammo?: unknown }).Ammo = api ?? (globalThis as { Ammo?: unknown }).Ammo;
  })();
  return ammoLoading;
}

/** PMX 网格自带的 MMD 刚体数（头发/裙摆/挂饰物理）；无刚体的模型（武器等）走动画 only。 */
function pmxRigidBodyCount(mesh: THREE.Object3D): number {
  const geometry = (mesh as THREE.SkinnedMesh).geometry as THREE.BufferGeometry | undefined;
  const mmd = geometry?.userData?.MMD as { rigidBodies?: unknown[] } | undefined;
  return mmd?.rigidBodies?.length ?? 0;
}

type MotionSlot = "idle" | "walk" | "run";
const MOTION_KIND: [MotionSlot, RegExp][] = [
  ["idle", /待机|等待|idle/i],
  ["walk", /走路|walk|猫步/i],
  ["run", /跑步|run/i],
];
function motionSlotForFile(file: string): MotionSlot | null {
  for (const [slot, re] of MOTION_KIND) if (re.test(file)) return slot;
  return null;
}
/** 槽位候选动作（按优先级）：角色专属（<名>·<类>）→ 通用（无·前缀）→ 标准身体通用件 */
function slotMotionCandidates<T extends { file: string }>(character: string, slot: MotionSlot, motions: T[]): T[] {
  const kind = MOTION_KIND.find(([s]) => s === slot)![1];
  const match = (m: T) => kind.test(m.file);
  const own = motions.filter((m) => m.file.startsWith(`${character}·`) && match(m));
  const generic = motions.filter((m) => !m.file.includes("·") && match(m));
  const standard = motions.filter((m) => m.file.startsWith("标准身体·") && match(m));
  return [...own, ...generic, ...standard];
}
function hasIkTracks(clip: THREE.AnimationClip): boolean {
  return clip.tracks.some((track) => /ik/i.test(track.name.normalize("NFKC")));
}

function attachLocomotion(mesh: THREE.SkinnedMesh, clips = createLocomotionClips(mesh), ik: LocomotionRuntime["ik"] = {}) {
  const helper = getSharedHelper();
  if (helper.objects.has(mesh)) helper.remove(mesh);
  resetToBindPose(mesh);
  helper.enable("grant", true);
  helper.enable("ik", false);
  // 朝向包装层里的刚体物理会按错误坐标系拉扯头发/裙摆；未包装的模型保持原有 MMD 物理。
  const wantsPhysics = !mesh.userData.visualYawPivot && pmxRigidBodyCount(mesh) > 0;
  const ammoReady = Boolean((window as { Ammo?: unknown }).Ammo);
  helper.add(mesh, { animation: clips.walk, physics: wantsPhysics && ammoReady, warmup: 45 });
  const mixer = helper.objects.get(mesh)?.mixer;
  if (mixer) installLocomotion(mesh, mixer, clips, ik);
  if (wantsPhysics && !ammoReady) {
    void ensureMmdAmmo()
      .then(() => {
        if (helper.objects.has(mesh)) attachLocomotion(mesh, clips, ik);
      })
      .catch((error: unknown) => console.warn("MMD 物理初始化失败", error));
  }
}

/** WebGL's default clear is black. Set both the renderer clear and scene.background. */
function WhiteBackdrop({ village = false }: { village?: boolean }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useLayoutEffect(() => {
    const color = new THREE.Color(village ? "#c9dce2" : CLEAR);
    scene.background = color;
    scene.fog = village ? new THREE.Fog("#d5e1df", 420, 1250) : null;
    gl.setClearColor(color, 1);
    gl.domElement.style.backgroundColor = CLEAR;
  }, [gl, scene, village]);
  return <color attach="background" args={[village ? "#c9dce2" : CLEAR]} />;
}

declare global {
  interface Window {
    __endfieldMesh?: THREE.Object3D;
    __endfieldHelper?: unknown;
  }
}

/** 弹痕记录墙上的一个命中点；坐标/法线都在墙物品局部系，墙被挪动时弹孔跟着走。 */
type WallImpact = {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  at: number;
};

type ItemOrigin = {
  source?: "weapon" | "prop" | "project" | "part" | "eng" | "lazy";
  key?: string;
  projectPath?: string;
  /** 弹痕记录墙的命中点（只在 key=eng-impact-wall 时使用） */
  impacts?: WallImpact[];
  /** 工程物品自带的可行走斜面（物品局部定义，落地后换算成世界坡面） */
  ramp?: Feudal3dItem["ramp"];
  /** 电梯井段高（eng-elevator 专用；缺省 ELEVATOR_SHAFT），手持 LB/RB 拉高 */
  liftH?: number;
  /** 木平台脚印（eng-platform 专用；缺省 PLATFORM_W/PLATFORM_L），对象菜单「修改长宽」调 */
  boardW?: number;
  boardL?: number;
  /** 驾驶台吸附在四足机器人背上的局部安装位；有它时物品跟随四足运动 */
  quadMount?: QuadMount;
};

/** 装配体子件的显隐状态（partVis 里按序号存） */
type PartVis = { h?: boolean; t?: boolean };

type PlacedItem = ItemOrigin & {
  id: string;
  name: string;
  geometry: THREE.BufferGeometry;
  map?: THREE.Texture | null;
  position: [number, number];
  rotY: number;
  /** 物品基准高度（默认 0 = 落地；>0 悬空，工程平台用它搭空中楼板） */
  posY?: number;
  pickup?: "chicken" | "duck";
  /** 装配体拆出的单件：在 source==="project" 工程模型里的子件序号（恢复时重建几何以它定位） */
  partIndex?: number;
  /** 拆出件对应工程里的 partKey（编辑聚焦用，恢复时随子件重建） */
  partKey?: string;
  /** 几何在自身局部系里的附加平移——拆出件几何仍在装配坐标系，用它把锚点挪回件心 */
  geomOffset?: [number, number, number];
  /** feudal3d 装配体：逐子件几何（有它就按子件渲染，可单选、单独隐藏/透明） */
  subParts?: Feudal3dSubPart[];
  /** 子件显隐/透明状态，键是 subParts 序号 */
  partVis?: Record<string, PartVis>;
  /** 同一次放下的装配体分组 id：拆成独立子件后仍能选中父级、联动电机 */
  assemblyId?: string;
  /** 该物品对应装配快照里的组件实例 id（拆出的子件有） */
  componentId?: string;
  /** 装配层级与电机快照元数据（不直接序列化，恢复时按工程重建） */
  assembly?: Feudal3dAssemblyData;
};

/** 拿在手上的物品（悬浮跟随角色，放下时落回地面） */
type HeldItem = ItemOrigin & {
  name: string;
  geometry: THREE.BufferGeometry;
  map?: THREE.Texture | null;
  subParts?: Feudal3dSubPart[];
  partVis?: Record<string, PartVis>;
  partIndex?: number;
  partKey?: string;
  geomOffset?: [number, number, number];
  assemblyId?: string;
  componentId?: string;
  assembly?: Feudal3dAssemblyData;
  /** 框选后多拿：组成员（rel = 相对组锚点的世界系偏移，[x, posY, z]），有它放下时逐件还原 */
  members?: HeldMember[];
  /** 从场上拿起来的：原物品记录（B 取消放置时原样放回），物品栏拿出来的没有 */
  from?: PlacedItem[];
  /** 从小动物栏里捡的：取消时放回 critters 列表而不是 placedItems */
  fromCritters?: PlacedItem[];
};

type HeldMember = ItemOrigin & {
  name: string;
  geometry: THREE.BufferGeometry;
  map?: THREE.Texture | null;
  partIndex?: number;
  partKey?: string;
  geomOffset?: [number, number, number];
  assemblyId?: string;
  componentId?: string;
  assembly?: Feudal3dAssemblyData;
  partVis?: Record<string, PartVis>;
  rel: [number, number, number];
  rotY: number;
};

/** Y/F 拾取判定：物品原点 7 内，或包围盒表面 1.8 内（大件站在上面/贴着就算碰到） */
const PICKUP_RADIUS = 7;
const PICKUP_TOUCH = 1.8;

/** 物品栏菜单每页格子数（4 列 × 3 行网格） */
const INV_PER_PAGE = 12;

const INV_CATEGORIES = [
  { id: "parts", label: "零件和武器" },
  { id: "eng", label: "工程物品" },
  { id: "recent", label: "feudal3d最近项目" },
  { id: "lazy", label: "懒石3D" },
] as const;

type InvCategory = (typeof INV_CATEGORIES)[number]["id"];

const LAZY3D_ORIGIN = "http://127.0.0.1:8897";
const lazyGltfLoader = new GLTFLoader();

/** 懒石 GLB(ArrayBuffer) → 合并 BufferGeometry：只留 position+normal 好跨 primitive 合并 */
function parseLazyGlb(buf: ArrayBuffer): Promise<THREE.BufferGeometry> {
  return new Promise((resolve, reject) => {
    lazyGltfLoader.parse(buf, "", (gltf) => {
      const geoms: THREE.BufferGeometry[] = [];
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!(mesh as { isMesh?: boolean }).isMesh) return;
        const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
        const slim = new THREE.BufferGeometry();
        slim.setAttribute("position", g.getAttribute("position"));
        if (g.getAttribute("normal")) slim.setAttribute("normal", g.getAttribute("normal"));
        if (g.getIndex()) slim.setIndex(g.getIndex());
        geoms.push(slim);
      });
      if (!geoms.length) return reject(new Error("glb 里没有网格"));
      const merged = geoms.length === 1 ? geoms[0] : mergeBufferGeometries(geoms, false);
      if (!merged) return reject(new Error("几何合并失败"));
      if (!merged.getAttribute("normal")) merged.computeVertexNormals();
      resolve(merged);
    }, (e) => reject(e instanceof Error ? e : new Error(String(e))));
  });
}

/** 恢复用：只读服务端 GLB 缓存（提取过一次才有），没有就抛错让该行进 lost 待恢复 */
async function loadLazyGlbGeometry(key: string): Promise<THREE.BufferGeometry> {
  const pid = key.replace(/^lz-/, "");
  const r = await fetch(`${getChatProxyDefaultOrigin()}/api/endfield/lazy-glb?id=${encodeURIComponent(pid)}`);
  if (!r.ok) throw new Error("懒石模型尚未提取过");
  return parseLazyGlb(await r.arrayBuffer());
}

function recentProjectThumb(path: string, thumbDataUrl?: string): string {
  if (thumbDataUrl) return thumbDataUrl;
  const side = path.replace(/\.f3d\.json$/i, ".thumb.png");
  return `${getChatProxyDefaultOrigin()}/api/chat-artifact?path=${encodeURIComponent(side)}`;
}

/** 三杠键 圆形菜单：先选入口，再进入物品栏 / 人物 / 场景；LT 命令栏（cmd）→ 框选（marquee）选多件。 */
type SpaceMode = "normal" | "wheel" | "inventory" | "character" | "scene" | "object" | "contacts" | "cmd" | "marquee";

const WHEEL_CHOICES = [
  { label: "物品栏", hint: "拿出零件和武器" },
  { label: "人物", hint: "换模型、选动作" },
  { label: "场景", hint: "换舞台地形" },
  { label: "通讯录", hint: "选择旅伴并对话" },
  { label: "考研数学", hint: "题库与做题" },
] as const;

function canEditInFeudal3d(item: ItemOrigin): boolean {
  if (item.source === "project") return Boolean(item.key);
  if (item.source === "part") return Boolean(item.projectPath);
  return false;
}
/** 物品包围盒缓存（拾取/框选共用；item 对象一变自动失效） */
const itemBoxCache = new WeakMap<PlacedItem, THREE.Box3>();
/** 物品在自身局部系（已含 geomOffset）的包围盒；subParts 取可见子件并集 */
function itemLocalBox(item: PlacedItem): THREE.Box3 {
  const cached = itemBoxCache.get(item);
  if (cached) return cached;
  const box = new THREE.Box3();
  try {
    if (item.subParts?.length) {
      for (const [i, part] of item.subParts.entries()) {
        if (item.partVis?.[i]?.h) continue;
        if (!part.geometry?.boundingBox) part.geometry?.computeBoundingBox();
        if (part.geometry?.boundingBox) box.union(part.geometry.boundingBox);
      }
    } else if (item.geometry) {
      if (!item.geometry.boundingBox) item.geometry.computeBoundingBox();
      if (item.geometry.boundingBox) box.copy(item.geometry.boundingBox);
    }
  } catch { /* 畸形几何别炸掉整棵树 */ }
  const off = item.geomOffset;
  if (off) box.translate(new THREE.Vector3(off[0], off[1], off[2]));
  if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(1, 1, 1));
  itemBoxCache.set(item, box);
  return box;
}

/** 角色脚下一点到物品包围盒（含朝向）的水平距离；0 = 站在件上/贴着 */
function itemSurfaceDistance(item: PlacedItem, x: number, z: number): number {
  const box = itemLocalBox(item);
  const dx = x - item.position[0];
  const dz = z - item.position[1];
  const c = Math.cos(item.rotY);
  const s = Math.sin(item.rotY);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  const ex = Math.max(box.min.x - lx, 0, lx - box.max.x);
  const ez = Math.max(box.min.z - lz, 0, lz - box.max.z);
  return Math.hypot(ex, ez);
}

/** 拾取范围内的全部摆放物：原点半径内 或 包围盒表面碰到 都算，按表面距离排序（Y 拾取多件时列出来换行选） */
function nearbyPickupItems(items: PlacedItem[], pos: THREE.Vector3): PlacedItem[] {
  return items
    .map((item) => ({
      item,
      origin: Math.hypot(item.position[0] - pos.x, item.position[1] - pos.z),
      surface: itemSurfaceDistance(item, pos.x, pos.z),
    }))
    // 电梯的可交互半径和拉绳一致（16）：井道高塔原点容易超过 7，但人站旁边当然算「就近」
    .filter((row) => row.origin < (row.item.key === "eng-elevator" ? 16 : PICKUP_RADIUS) || row.surface < PICKUP_TOUCH)
    .sort((a, b) => Math.min(a.surface, a.origin) - Math.min(b.surface, b.origin))
    .slice(0, 8)
    .map((row) => row.item);
}

function nearestPickupItem(items: PlacedItem[], pos: THREE.Vector3): PlacedItem | null {
  return nearbyPickupItems(items, pos)[0] ?? null;
}

/** 二维旋转（three rotation.y 约定：x'=x·cos+z·sin，z'=-x·sin+z·cos） */
function rot2XZ(x: number, z: number, yaw: number): [number, number] {
  return [x * Math.cos(yaw) + z * Math.sin(yaw), -x * Math.sin(yaw) + z * Math.cos(yaw)];
}

/** 存档/旧档里的弹痕行做一层数字清洗；坏行丢弃，最多保留最近 64 个。 */
function cleanWallImpacts(value: unknown): WallImpact[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows: WallImpact[] = [];
  for (const raw of value) {
    const r = raw as Partial<WallImpact>;
    const nums = [r.x, r.y, r.z, r.nx, r.ny, r.nz, r.at].map((v) => Number(v));
    if (!nums.every(Number.isFinite)) continue;
    rows.push({ x: nums[0], y: nums[1], z: nums[2], nx: nums[3], ny: nums[4], nz: nums[5], at: nums[6] });
  }
  return rows.length ? rows.slice(-64) : undefined;
}

/** 装配电机运行态：快照只存在内存里，游戏里启动/暂停/复位，不回写 .f3d.json。 */
type AssemblySim = {
  base: Feudal3dAssemblyData;
  snapshot: Feudal3dAssemblyData;
  baseInverse: Map<string, THREE.Matrix4>;
  matrices: Map<string, THREE.Matrix4>;
  playing: boolean;
  /** null=全部电机；否则只跑这一组 id */
  running: ReadonlySet<string> | null;
  directions: Map<string, 1 | -1>;
};

const CAD_TO_SCENE = new THREE.Matrix4()
  .makeRotationX(-Math.PI / 2)
  .multiply(new THREE.Matrix4().makeScale(FEUDAL3D_MM_TO_UNIT, FEUDAL3D_MM_TO_UNIT, FEUDAL3D_MM_TO_UNIT));
const CAD_TO_SCENE_INV = CAD_TO_SCENE.clone().invert();

function cloneAssemblyData(data: Feudal3dAssemblyData): Feudal3dAssemblyData {
  return JSON.parse(JSON.stringify(data)) as Feudal3dAssemblyData;
}

/** CAD mm/Z-up 的增量矩阵 → 游戏场景单位/Y-up；再按整装配归一化平移共轭，因为几何已经含这个平移。 */
function cadDeltaToSceneMatrix(deltaCad: THREE.Matrix4, offset: [number, number, number]): THREE.Matrix4 {
  const scene = new THREE.Matrix4().copy(CAD_TO_SCENE).multiply(deltaCad).multiply(CAD_TO_SCENE_INV);
  return new THREE.Matrix4()
    .makeTranslation(offset[0], offset[1], offset[2])
    .multiply(scene)
    .multiply(new THREE.Matrix4().makeTranslation(-offset[0], -offset[1], -offset[2]));
}

function refreshAssemblyMatrices(sim: AssemblySim) {
  for (const comp of sim.snapshot.components) {
    const inv = sim.baseInverse.get(comp.id);
    if (!inv) continue;
    const deltaCad = worldMatrix(comp.transformSI).multiply(inv);
    sim.matrices.set(comp.id, cadDeltaToSceneMatrix(deltaCad, sim.snapshot.sceneOffset));
  }
}

function createAssemblySim(data: Feudal3dAssemblyData): AssemblySim {
  const base = cloneAssemblyData(data);
  const sim: AssemblySim = {
    base,
    snapshot: cloneAssemblyData(data),
    baseInverse: new Map(),
    matrices: new Map(),
    playing: false,
    running: null,
    directions: new Map(),
  };
  for (const comp of base.components) sim.baseInverse.set(comp.id, worldMatrix(comp.transformSI).invert());
  refreshAssemblyMatrices(sim);
  return sim;
}

/** 推进装配电机。复用 Feudal3D 装配页的电机+铰链求解器，曲柄转时连杆/摇杆一起按配合走。 */
function stepAssemblySim(sim: AssemblySim, dt: number) {
  const step = Math.min(dt, 0.1);
  const ordered = [...sim.snapshot.motors].sort((a, b) => motorChainDepth(sim.snapshot, a) - motorChainDepth(sim.snapshot, b));
  for (const row of ordered) {
    if (sim.running && !sim.running.has(row.id)) continue;
    const current = sim.snapshot.motors.find((m) => m.id === row.id);
    if (!current) continue;
    const speed = current.speedDegPerSec ?? 60;
    if (!speed) continue;
    const dir = sim.directions.get(current.id) ?? 1;
    let target = current.angleDeg + speed * dir * step;
    const lo = current.minDeg ?? -Infinity;
    const hi = current.maxDeg ?? Infinity;
    let nextDir = dir;
    if (target < lo || target > hi) {
      nextDir = dir === 1 ? -1 : 1;
      target = Math.min(hi, Math.max(lo, target));
    }
    const applied = applyMotorAngle(sim.snapshot, current, target);
    if (!applied) {
      sim.directions.set(current.id, dir === 1 ? -1 : 1);
      continue;
    }
    sim.directions.set(current.id, nextDir);
    sim.snapshot = {
      ...applied.snapshot,
      motors: (applied.snapshot.motors ?? []).map((m) => (m.id === current.id ? applied.motor : m)),
    };
  }
  refreshAssemblyMatrices(sim);
}

function setAssemblyMotionMatrix(node: THREE.Object3D, matrix: THREE.Matrix4 | undefined) {
  if (matrix) {
    node.matrixAutoUpdate = false;
    node.matrix.copy(matrix);
    node.matrixWorldNeedsUpdate = true;
  } else if (!node.matrixAutoUpdate) {
    node.matrix.identity();
    node.matrixAutoUpdate = true;
    node.matrixWorldNeedsUpdate = true;
  }
}

function assemblyDisplayName(key?: string): string {
  const file = (key ?? "").split(/[\\/]/).pop() || "装配体";
  return file.replace(/\.f3d\.json$/i, "");
}

/** 旧存档的拆散装配没有 assemblyId：恢复后按同项目 + 距离连通补一个稳定分组 id。 */
function assignLegacyAssemblyIds(items: PlacedItem[]): PlacedItem[] {
  const out = items.map((item) => ({ ...item }));
  const keys = [...new Set(out.filter((it) => it.source === "project" && it.partIndex != null && it.key && !it.assemblyId).map((it) => it.key!))];
  for (const key of keys) {
    const rows = out.filter((it) => it.source === "project" && it.key === key && it.partIndex != null && !it.assemblyId);
    const seen = new Set<string>();
    let n = 0;
    for (const seed of rows) {
      if (seen.has(seed.id)) continue;
      const group: PlacedItem[] = [];
      const queue = [seed];
      seen.add(seed.id);
      for (let qi = 0; qi < queue.length; qi++) {
        const a = queue[qi];
        group.push(a);
        for (const b of rows) {
          if (seen.has(b.id)) continue;
          if (Math.hypot(a.position[0] - b.position[0], a.position[1] - b.position[1]) < 26) {
            seen.add(b.id);
            queue.push(b);
          }
        }
      }
      n++;
      for (const item of group) item.assemblyId = `legacy-asm-${key}-${n}`;
    }
  }
  return out;
}

/** 装配拆出来的同组子件。新档有 assemblyId；旧档没有，用同项目 + 距离连通兜底分组。 */
function assemblyGroupOf(target: PlacedItem, items: PlacedItem[]): PlacedItem[] {
  if (target.source !== "project" || target.partIndex == null || !target.key) return [target];
  if (target.assemblyId) {
    const group = items.filter((it) => it.assemblyId === target.assemblyId);
    if (group.length) return group;
  }
  const candidates = items.filter((it) => it.source === "project" && it.key === target.key && it.partIndex != null);
  const start = candidates.findIndex((it) => it.id === target.id);
  if (start < 0) return [target];
  const seen = new Set<number>([start]);
  const queue = [start];
  for (let qi = 0; qi < queue.length; qi++) {
    const a = candidates[queue[qi]];
    for (let i = 0; i < candidates.length; i++) {
      if (seen.has(i)) continue;
      const b = candidates[i];
      if (Math.hypot(a.position[0] - b.position[0], a.position[1] - b.position[1]) < 26) {
        seen.add(i);
        queue.push(i);
      }
    }
  }
  return [...seen].map((i) => candidates[i]);
}

function assemblyRuntimeKey(target: PlacedItem, items: PlacedItem[]): string {
  if (target.assemblyId) return target.assemblyId;
  if (target.source === "project" && target.partIndex != null && target.key) {
    const group = assemblyGroupOf(target, items);
    const seed = group.map((it) => it.id).sort()[0] ?? target.id;
    return `legacy-assembly:${target.key}:${seed}`;
  }
  return `whole-assembly:${target.id}`;
}

function motorTouchesComponent(motor: AssemblyMotor, componentId: string): boolean {
  return motor.componentId === componentId || Boolean(motor.componentIds?.includes(componentId));
}

function motorsForComponent(data: Feudal3dAssemblyData | undefined, componentId?: string): AssemblyMotor[] {
  if (!data || !componentId) return [];
  return data.motors.filter((motor) => motorTouchesComponent(motor, componentId));
}

function assemblyComponent(data: Feudal3dAssemblyData | undefined, componentId?: string) {
  return data?.components.find((comp) => comp.id === componentId);
}

function assemblyParentComponent(item: PlacedItem) {
  const comp = assemblyComponent(item.assembly, item.componentId);
  return comp?.parentId ? item.assembly?.components.find((row) => row.id === comp.parentId) : undefined;
}

/** 父级界面当前作用域组件 id；null=总装根。未显式选择时（undefined）用目标零件的直接父级。 */
function assemblyParentScopeId(data: Feudal3dAssemblyData | undefined, item: PlacedItem, selectedComponentId?: string | null): string | null {
  const fallback = assemblyParentComponent(item)?.id ?? null;
  if (!data) return null;
  if (selectedComponentId === null) return null;
  const validFallback = fallback && data.components.some((comp) => comp.id === fallback) ? fallback : null;
  if (selectedComponentId === undefined) return validFallback;
  return data.components.some((comp) => comp.id === selectedComponentId) ? selectedComponentId : validFallback;
}

function assemblyScopeLabel(data: Feudal3dAssemblyData | undefined, item: PlacedItem, selectedComponentId?: string | null): string {
  const id = assemblyParentScopeId(data, item, selectedComponentId);
  return (id ? assemblyComponent(data, id)?.name : undefined) ?? assemblyDisplayName(item.key);
}

/** 父级组件及其全部后代组件 id；作用域是总装根时返回 null，表示作用域是整套装配。 */
function assemblyParentScopeComponentIds(data: Feudal3dAssemblyData | undefined, item: PlacedItem, selectedComponentId?: string | null): Set<string> | null {
  if (!data) return null;
  const scopeId = assemblyParentScopeId(data, item, selectedComponentId);
  if (!scopeId) return null;
  const ids = new Set<string>([scopeId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const comp of data.components) {
      if (!ids.has(comp.id) && comp.parentId && ids.has(comp.parentId)) {
        ids.add(comp.id);
        grew = true;
      }
    }
  }
  return ids;
}

/** 父级组件作用域内的电机；作用域是总装根时就是全部。子装配内的电机也算进去。 */
function motorsForParentScope(data: Feudal3dAssemblyData | undefined, item: PlacedItem, selectedComponentId?: string | null): AssemblyMotor[] {
  if (!data) return [];
  const ids = assemblyParentScopeComponentIds(data, item, selectedComponentId);
  if (!ids) return data.motors;
  return data.motors.filter((motor) => ids.has(motor.componentId) || Boolean(motor.componentIds?.some((id) => ids.has(id))));
}

function motorSpeedText(motors: AssemblyMotor[]): string {
  const speeds = [...new Set(motors.map((m) => m.speedDegPerSec ?? 60))];
  return speeds.length === 1 ? `（${speeds[0]}°/秒）` : "";
}

/** 装配子件 → 独立物品（几何仍共享装配坐标系：geomOffset 把锚点挪回件心，锚点位置=落点+旋转后的件心） */
function partToPlacedItem(part: Feudal3dSubPart, partIndex: number, anchorPos: [number, number], anchorPosY: number, totalYaw: number, source: HeldItem["source"], key: string | undefined, stamp: number | string, assemblyId?: string): PlacedItem {
  const g = part.geometry;
  if (!g.boundingBox) g.computeBoundingBox();
  const box = g.boundingBox ?? new THREE.Box3();
  const cx = (box.min.x + box.max.x) / 2;
  const my = box.min.y;
  const cz = (box.min.z + box.max.z) / 2;
  const [ox, oz] = rot2XZ(cx, cz, totalYaw);
  return {
    id: `placed-${stamp}-${partIndex}`,
    name: part.name,
    geometry: g,
    source,
    key,
    partIndex,
    partKey: part.partKey,
    assemblyId,
    componentId: part.componentId,
    assembly: part.assembly,
    geomOffset: [-cx, -my, -cz],
    position: [anchorPos[0] + ox, anchorPos[1] + oz],
    posY: anchorPosY + my,
    rotY: totalYaw,
  };
}

/** 电梯叠放吸附：落点 XZ 贴近已有电梯井 → 对齐井道中心，高度吸到最近层位（地面或某电梯顶/所在层） */
function elevatorSnap(held: HeldItem, anchor: { position: [number, number]; rotY: number }, posY: number, stamp: number, existing: PlacedItem[]): PlacedItem[] | null {
  if (held.key !== "eng-elevator" || held.members?.length) return null;
  const [ax, az] = anchor.position;
  let cx = 0, cz = 0, near = Infinity;
  const levels: number[] = [0];
  for (const e of existing) {
    if (e.key !== "eng-elevator") continue;
    const d = Math.hypot(e.position[0] - ax, e.position[1] - az);
    if (d > 10) continue;
    const ey = e.posY ?? 0;
    levels.push(ey, ey + (e.liftH ?? ELEVATOR_SHAFT));
    if (d < near) { near = d; cx = e.position[0]; cz = e.position[1]; }
  }
  if (near === Infinity) return null;
  let best = posY, bd = 10;
  for (const l of levels) { const d = Math.abs(l - posY); if (d < bd) { bd = d; best = l; } }
  const { members: _m, ...rest } = held;
  return [{ id: `placed-${stamp}`, ...rest, position: [cx, cz], rotY: anchor.rotY, posY: best }];
}

/** 人物脚下踩着的电梯（XZ 进轿厢范围、台面贴脚）——同列多台够着时选台面最贴脚的那台；
 * meshes 给实时网格高度（乘坐中网格先于 state 挪，台面以网格为准） */
function liftUnder(feet: { x: number; y: number; z: number }, placed: PlacedItem[], meshes?: Map<string, THREE.Object3D>): PlacedItem | null {
  let best: PlacedItem | null = null, bd = 6;
  for (const it of placed) {
    if (it.key !== "eng-elevator") continue;
    const dx = feet.x - it.position[0], dz = feet.z - it.position[1];
    const s = Math.sin(it.rotY), c = Math.cos(it.rotY);
    const u = dx * c + dz * s, v = -dx * s + dz * c;
    if (Math.abs(u) > 8.5 || Math.abs(v) > 8.5) continue;
    const d = Math.abs(feet.y - ((meshes?.get(it.id)?.position.y ?? it.posY ?? 0) + 1.6));
    if (d < bd) { bd = d; best = it; }
  }
  return best;
}

/** 人站在旁边、悬在半空的电梯——拉绳目标（停在 y<1 的不用拉，XZ 16 内） */
function pullLiftNear(feet: { x: number; z: number }, placed: PlacedItem[], meshes?: Map<string, THREE.Object3D>): PlacedItem | null {
  let best: PlacedItem | null = null, bd = 16;
  for (const it of placed) {
    if (it.key !== "eng-elevator") continue;
    const y = meshes?.get(it.id)?.position.y ?? it.posY ?? 0;
    if (y < 1) continue;
    const d = Math.hypot(feet.x - it.position[0], feet.z - it.position[1]);
    if (d < bd) { bd = d; best = it; }
  }
  return best;
}

/** 手持物落下成摆放物：组合件（框选多拿）→ 逐件还原；装配体 → 逐子件拆成独立物品；其余单件 */
function dropHeldItems(held: HeldItem, anchor: { position: [number, number]; rotY: number }, posY: number, stamp: number, existing: PlacedItem[]): PlacedItem[] {
  const snapped = elevatorSnap(held, anchor, posY, stamp, existing);
  if (snapped) return snapped;
  const totalYaw = anchor.rotY;
  const [ax, az] = anchor.position;
  if (held.members?.length) {
    return held.members.map((m, i) => {
      const [ox, oz] = rot2XZ(m.rel[0], m.rel[2], totalYaw);
      return {
        id: `placed-${stamp}-${i}`,
        name: m.name,
        geometry: m.geometry,
        map: m.map,
        source: m.source,
        key: m.key,
        projectPath: m.projectPath,
        ramp: m.ramp,
        liftH: m.liftH,
        boardW: m.boardW,
        boardL: m.boardL,
        partIndex: m.partIndex,
        partKey: m.partKey,
        assemblyId: m.assemblyId,
        componentId: m.componentId,
        assembly: m.assembly,
        geomOffset: m.geomOffset,
        partVis: m.partVis,
        position: [ax + ox, az + oz] as [number, number],
        posY: posY + m.rel[1],
        rotY: m.rotY + totalYaw,
      };
    });
  }
  if (held.source === "project" && held.subParts?.length) {
    const out: PlacedItem[] = [];
    const assemblyId = held.assemblyId ?? `asm-${stamp}`;
    held.subParts.forEach((part, i) => {
      if (held.partVis?.[i]?.h) return; // 隐藏过的子件不再落回来
      out.push(partToPlacedItem(part, i, [ax, az], posY, totalYaw, "project", held.key, stamp, assemblyId));
    });
    if (out.length) return out;
  }
  const { members: _members, ...rest } = held;
  const yaw = rest.key === RANGE_TARGET_KEY || rest.key === RANGE_WALL_KEY ? anchor.rotY + Math.PI : anchor.rotY; // 靶面/记录墙转向放置者，放下就能直接打
  const quadMount = rest.key === DRIVING_SEAT_KEY ? quadMountForDrop(ax, posY, az) : null;
  const mountWorld = quadMount ? quadMountWorldPosition(quadMount) : null;
  return [{
    id: `placed-${stamp}`,
    ...rest,
    position: mountWorld ? [mountWorld[0], mountWorld[2]] as [number, number] : anchor.position,
    rotY: yaw,
    posY: mountWorld ? mountWorld[1] : posY,
    ...(quadMount ? { quadMount } : {}),
  }];
}

/** 手持物品放下时的落点：角色面前 4.5 units + 手持挪位偏移，朝向 = 角色朝向 + 手持旋转量（LB/RB 调的）。
 * 弹痕记录墙额外放远：贴脸放墙时前伸的手臂和枪会穿进墙里，看不出弹道。 */
function dropPose(character: THREE.Object3D, offset?: readonly [number, number], rot = 0, key?: string): { position: [number, number]; rotY: number } {
  const yaw = character.rotation.y;
  const front = key === RANGE_WALL_KEY ? 16 : 4.5;
  return {
    position: [
      character.position.x + Math.sin(yaw) * front + (offset?.[0] ?? 0),
      character.position.z + Math.cos(yaw) * front + (offset?.[1] ?? 0),
    ],
    rotY: yaw + rot,
  };
}

/** 对象菜单里的四足机器人伪目标：机器人本体不是 PlacedItem，但装了驾驶台后要作为一台整体设备操作。 */
const QUAD_OBJECT_ID = "__quad_robot__";
function mountedQuadSeat(items: PlacedItem[]): PlacedItem | null {
  return items.find((item) => item.key === DRIVING_SEAT_KEY && item.quadMount) ?? null;
}
function quadSeatNearPlayer(pos: THREE.Vector3, items: PlacedItem[]): PlacedItem | null {
  const root = quadControl.selfRoot;
  if (!root || quadControl.entityMode !== "active" || !root.visible) return null;
  if (Math.hypot(root.position.x - pos.x, root.position.z - pos.z) > 10.5) return null;
  return mountedQuadSeat(items);
}

/** 静态四足摆件（Feudal3D 装配体，纯装饰）的零件判定。 */
function isStaticQuadPart(item: PlacedItem): boolean {
  return item.source === "project" && typeof item.key === "string" && /quadruped/i.test(item.key);
}

/** 落点附近有没有静态四足摆件：有就返回那一整台装配体的零件 id 集合（摆件很大，按最近零件而不是质心算距离）。 */
function staticQuadAssemblyNear(items: PlacedItem[], x: number, z: number, radius = 30): Set<string> | null {
  let best: { assemblyId: string; d: number } | null = null;
  for (const item of items) {
    if (!isStaticQuadPart(item)) continue;
    const d = Math.hypot(item.position[0] - x, item.position[1] - z);
    if (d < radius && (!best || d < best.d)) best = { assemblyId: item.assemblyId ?? "", d };
  }
  if (!best) return null;
  const ids = new Set<string>();
  for (const item of items) {
    if (isStaticQuadPart(item) && (item.assemblyId ?? "") === best.assemblyId) ids.add(item.id);
  }
  return ids.size ? ids : null;
}

/** 无贴图物品（feudal3d 零件/建筑件/工程件）的表面纹理：canvas 程序化生成的灰泥噪点+风斑块，
 * 近白灰底——乘上零件自带顶点色后色相不变，只加表面细节，零件之间也不会一块塑料感。 */
let buildingTex: THREE.Texture | null = null;
function getBuildingTexture(): THREE.Texture {
  if (buildingTex) return buildingTex;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#dedede";
  ctx.fillRect(0, 0, size, size);
  const img = ctx.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 24;
    img.data[i] = Math.max(0, Math.min(255, img.data[i] + n));
    img.data[i + 1] = Math.max(0, Math.min(255, img.data[i + 1] + n));
    img.data[i + 2] = Math.max(0, Math.min(255, img.data[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
  for (let i = 0; i < 70; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 8 + Math.random() * 28;
    const v = Math.random() > 0.45 ? 255 : 140;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${v},${v},${v},0.09)`);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  buildingTex = tex;
  return tex;
}

/** 无 uv 的几何补盒式投影 uv：按顶点法线主轴选投影面，scale = 贴图平铺周期（场景单位，角色高约 20）。
 * 已有 uv 的几何（BoxGeometry 等）也覆盖——0~1/面的 uv 在大件上会把贴图拉糊，统一盒式投影。 */
function ensureBoxUv(geometry: THREE.BufferGeometry, scale = 7): void {
  if (geometry.userData.boxUv) return;
  geometry.userData.boxUv = true;
  const pos = geometry.getAttribute("position");
  const nor = geometry.getAttribute("normal");
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = nor ? Math.abs(nor.getX(i)) : 0;
    const ny = nor ? Math.abs(nor.getY(i)) : 1;
    const nz = nor ? Math.abs(nor.getZ(i)) : 0;
    if (nx >= ny && nx >= nz) {
      uv[i * 2] = z / scale;
      uv[i * 2 + 1] = y / scale;
    } else if (ny >= nx && ny >= nz) {
      uv[i * 2] = x / scale;
      uv[i * 2 + 1] = z / scale;
    } else {
      uv[i * 2] = x / scale;
      uv[i * 2 + 1] = y / scale;
    }
  }
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
}

function PlacedItemMesh({
  item,
  selected,
  near,
  selPart,
  onDown,
  groundMeshes,
  assemblyKey,
  assemblySims,
}: {
  item: PlacedItem;
  selected: boolean;
  near: boolean;
  /** 对象菜单里高亮的子件序号（装配体零件列表导航时亮该件） */
  selPart?: number;
  onDown: (id: string) => void;
  /** id→网格注册表：角色控制器向下打射线算支撑面（踩上去用） */
  groundMeshes?: Map<string, THREE.Object3D>;
  /** 本件所属装配运行态 key（外层按 assemblyId/旧档连通分组算好） */
  assemblyKey?: string;
  assemblySims?: Map<string, AssemblySim>;
}) {
  const vertexColors = !item.map && item.geometry.hasAttribute("color");
  const emissive = selected ? "#5a4010" : near ? "#1e6b45" : "#000000";
  const groupRef = useRef<THREE.Group | null>(null);
  const ropeRef = useRef<THREE.Mesh | null>(null);
  const meshRef = useRef<THREE.Mesh | null>(null);
  const materialRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const subMeshRefs = useRef(new Map<number, THREE.Mesh>());
  const impactMarks = useMemo(() => (item.impacts ?? []).map((impact) => {
    const normal = new THREE.Vector3(impact.nx, impact.ny, impact.nz);
    if (normal.lengthSq() < 1e-6) normal.set(0, 0, 1);
    normal.normalize();
    return {
      impact,
      quaternion: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal),
    };
  }), [item.impacts]);
  useFrame(({ clock }, frameDt) => {
    // 装配电机：求解器给的是相对放下时位姿的增量矩阵。拆散单件的几何仍在装配坐标系里，
    // 先在装配坐标系套增量、再扣掉原件心锚点；未拆散整件的子件本来就在装配坐标系，直接套增量。
    const sim = assemblyKey ? assemblySims?.get(assemblyKey) : undefined;
    const motionFor = (componentId: string | undefined, offset?: [number, number, number]) => {
      const base = componentId ? sim?.matrices.get(componentId) : undefined;
      if (!base || !offset) return base;
      return new THREE.Matrix4().makeTranslation(offset[0], offset[1], offset[2]).multiply(base);
    };
    if (item.subParts?.length) {
      for (const [i, mesh] of subMeshRefs.current) setAssemblyMotionMatrix(mesh, motionFor(item.subParts[i]?.componentId));
    } else if (meshRef.current) {
      setAssemblyMotionMatrix(meshRef.current, motionFor(item.componentId, item.geomOffset));
    }
    const g = groupRef.current;
    // 驾驶台吸附态：每帧贴到四足根节点，机器人走动/爬楼梯时椅子跟着真实位姿走。
    if (g && item.quadMount && applyQuadMount(item.quadMount, g)) {
      // 逻辑坐标静默跟到当前世界位，拾取/就近浮标/存档不会停在当初放下的位置。
      item.position[0] = g.position.x;
      item.position[1] = g.position.z;
      item.posY = g.position.y;
    }
    // 靶子中弹反馈：靶面绕支座轻摆并闪一下红
    if (g && item.key === RANGE_TARGET_KEY) {
      const st = (g.userData.targetState ??= { swing: 0, flash: 0 }) as { swing: number; flash: number };
      if (st.swing > 0 || st.flash > 0) {
        const t = clock.getElapsedTime();
        st.swing = Math.max(0, st.swing - frameDt * 2.2);
        st.flash = Math.max(0, st.flash - frameDt * 5);
        g.rotation.z = Math.sin(t * 16) * 0.24 * st.swing;
        if (materialRef.current) materialRef.current.emissive.setRGB(st.flash * 1.6, st.flash * 0.1, st.flash * 0.04);
      } else {
        if (g.rotation.z !== 0) g.rotation.z = 0;
        if (materialRef.current) materialRef.current.emissive.set(emissive);
      }
    }
    // 电梯拉绳：从轿厢底垂到地面（y=0），随网格高度伸缩——网格先行挪动时绳子也跟得上
    const r = ropeRef.current;
    if (!g || !r) return;
    const h = g.position.y;
    r.visible = h > 0.4;
    r.scale.set(1, Math.max(h, 0.001), 1);
    r.position.set(5.6, -h / 2, 5.6);
  });
  const ref = (m: THREE.Group | null) => {
    groupRef.current = m;
    if (m) groundMeshes?.set(item.id, m);
    else groundMeshes?.delete(item.id);
  };
  const pos = [item.position[0], item.posY ?? 0, item.position[1]] as [number, number, number];
  const onDownHandler = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    onDown(item.id);
  };
  // 装配体：逐子件渲染，各自材质——支持单件隐藏/透明/高亮
  if (item.subParts?.length) {
    for (const part of item.subParts) ensureBoxUv(part.geometry);
    return (
      <group ref={ref} position={pos} rotation-y={item.rotY} onPointerDown={onDownHandler}>
        {item.subParts.map((part, i) => {
          const vis = item.partVis?.[i] ?? item.partVis?.[String(i)];
          const hasColor = part.geometry.hasAttribute("color");
          const xrayColor = selPart === i ? "#ffd24a" : selected ? "#ffd24a" : near ? "#7dffa8" : "";
          return (
            <mesh
              key={i}
              geometry={part.geometry}
              visible={!vis?.h}
              ref={(mesh) => {
                if (mesh) subMeshRefs.current.set(i, mesh);
                else subMeshRefs.current.delete(i);
              }}
            >
              <meshStandardMaterial
                map={getBuildingTexture()}
                vertexColors={hasColor}
                color={hasColor ? "#ffffff" : selPart === i ? "#ffcf7a" : selected ? "#ffcf7a" : near ? "#a7e6b6" : "#b7c3cf"}
                metalness={0.1}
                roughness={0.85}
                transparent={Boolean(vis?.t)}
                opacity={vis?.t ? 0.32 : 1}
                emissive={selPart === i ? "#7a5210" : emissive}
              />
              {/* 高亮件的透视轮廓：不做深度测试，被缸体等挡住时也能看到剪影 */}
              {xrayColor ? (
                <mesh geometry={part.geometry} renderOrder={998}>
                  <meshBasicMaterial color={xrayColor} transparent opacity={0.26} depthTest={false} depthWrite={false} toneMapped={false} />
                </mesh>
              ) : null}
            </mesh>
          );
        })}
      </group>
    );
  }
  // 无自带贴图的件统一上建筑纹理（灰底噪点 × 顶点色/固有色）；玻璃件裸材质不上纹理
  const glass = item.key === "eng-glass-platform";
  if (!item.map) ensureBoxUv(item.geometry);
  const ownTex = item.map ?? (glass ? null : getBuildingTexture());
  return (
    <group ref={ref} position={pos} rotation-y={item.rotY} onPointerDown={onDownHandler}>
      <mesh ref={meshRef} geometry={item.geometry} position={item.geomOffset ?? [0, 0, 0]}>
        <meshStandardMaterial
          ref={materialRef}
          map={ownTex}
          vertexColors={vertexColors}
          color={item.map || vertexColors ? "#ffffff" : selected ? "#ffcf7a" : near ? "#a7e6b6" : "#b7c3cf"}
          metalness={glass ? 0.55 : item.map ? 0.05 : 0.1}
          roughness={glass ? 0.12 : item.map ? 0.62 : 0.85}
          transparent={glass}
          opacity={glass ? 0.34 : 1}
          depthWrite={!glass}
          emissive={emissive}
        />
        {/* 高亮件的透视轮廓：不做深度测试，被别的东西挡住时也能看到剪影 */}
        {selected || near ? (
          <mesh geometry={item.geometry} renderOrder={998}>
            <meshBasicMaterial color={selected ? "#ffd24a" : "#7dffa8"} transparent opacity={0.26} depthTest={false} depthWrite={false} toneMapped={false} />
          </mesh>
        ) : null}
      </mesh>
      {item.key === RANGE_WALL_KEY ? impactMarks.map(({ impact, quaternion }, i) => (
        <mesh
          key={`${impact.at}-${i}`}
          position={[impact.x, impact.y, impact.z]}
          quaternion={quaternion}
          renderOrder={4}
          userData={{ impactMark: true }}
        >
          <circleGeometry args={[0.58, 20]} />
          <meshBasicMaterial color="#17120f" side={THREE.DoubleSide} transparent opacity={0.9} depthWrite={false} />
        </mesh>
      )) : null}
      {item.key === "eng-elevator" ? (
        <mesh ref={ropeRef} visible={false}>
          <cylinderGeometry args={[0.35, 0.35, 1, 8]} />
          <meshStandardMaterial color="#8a6f4d" roughness={0.9} />
        </mesh>
      ) : null}
    </group>
  );
}

/** 装备枪后的场景内枪模：第三人称贴在右手上，第一人称贴镜头右下；瞄准时枪管跟屏幕准星同向。 */
function WeaponRig({
  character,
  firstPerson,
  combat,
  shootables,
  visible,
}: {
  character: THREE.Object3D;
  firstPerson: boolean;
  combat: CombatAimRuntime;
  shootables?: Map<string, THREE.Object3D>;
  visible: boolean;
}) {
  const groupRef = useRef<THREE.Group | null>(null);
  const geometry = useMemo(() => trainingGunGeometry(), []);
  const center = useMemo(() => {
    geometry.computeBoundingBox();
    return geometry.boundingBox!.getCenter(new THREE.Vector3());
  }, [geometry]);
  const camera = useThree((s) => s.camera);
  const scratch = useRef({
    forward: new THREE.Vector3(),
    right: new THREE.Vector3(),
    pos: new THREE.Vector3(),
    charForward: new THREE.Vector3(),
    carryDir: new THREE.Vector3(),
    aimDir: new THREE.Vector3(),
    visualDir: new THREE.Vector3(),
    aimPoint: new THREE.Vector3(),
    raycaster: new THREE.Raycaster(),
    ndc: new THREE.Vector2(0, 0),
    up: new THREE.Vector3(0, 1, 0),
    euler: new THREE.Euler(0, 0, 0, "YXZ"),
    quat: new THREE.Quaternion(),
  });
  useFrame(() => {
    const g = groupRef.current;
    if (!g) return;
    g.visible = visible;
    if (!visible) return;
    const s = scratch.current;
    camera.getWorldDirection(s.forward);
    const aimBlend = combat.blend ?? (combat.aiming ? 1 : 0);
    s.aimPoint.copy(camera.position).addScaledVector(s.forward, 80);
    if (aimBlend > 0.001) {
      // 枪管按当前准星真实落点归零：近墙就大角度汇聚、远目标小角度汇聚，
      // 所以第三人称能看到枪的侧面，同时枪管指向和最终弹孔一致。
      s.raycaster.setFromCamera(s.ndc, camera);
      s.raycaster.far = 110;
      const roots = [...(shootables?.values() ?? [])].filter((obj) => obj.parent !== null);
      const hit = roots.length
        ? s.raycaster.intersectObjects(roots, true).find((row) => !row.object.userData.impactMark)
        : undefined;
      if (hit) s.aimPoint.copy(hit.point);
    }
    g.scale.setScalar(firstPerson ? 0.2 : 1.32);
    if (firstPerson) {
      s.right.set(1, 0, 0).applyQuaternion(camera.quaternion);
      g.position.copy(camera.position)
        .addScaledVector(s.forward, 1.7)
        .addScaledVector(s.right, 0.52);
      g.position.y -= 0.62;
      s.aimDir.copy(s.forward);
    } else {
      const hand = aimHandWorldPosition(character, s.pos);
      s.charForward.set(0, 0, 1).applyQuaternion(character.quaternion).normalize();
      s.right.set(1, 0, 0).applyQuaternion(character.quaternion).normalize();
      s.carryDir.copy(s.charForward).addScaledVector(s.up, -0.38).normalize();
      s.aimDir.copy(s.carryDir).lerp(s.forward, aimBlend).normalize();
      if (hand) {
        // 群原点近似枪身中心；前移/抬高并略向持枪手外侧让开，枪身才不埋进手掌和小臂里。
        g.position.copy(hand).addScaledVector(s.aimDir, 1.9).addScaledVector(s.right, 0.45 * aimBlend);
        g.position.y += 1.35;
      } else {
        character.getWorldPosition(s.pos);
        s.right.set(1, 0, 0).applyQuaternion(character.quaternion);
        g.position.copy(s.pos)
          .addScaledVector(s.charForward, 1.4)
          .addScaledVector(s.right, 1.0);
        g.position.y += 8.2;
      }
    }
    // 模型枪管是本地 +Z。瞄准时让它指向准星射线远处一点，而不是故意偏开：
    // 枪管视觉、枪口曳光、实际命中点三者保持同一条弹道。
    s.visualDir.copy(s.aimDir);
    if (aimBlend > 0.001) {
      s.pos.copy(s.aimPoint).sub(g.position).normalize();
      s.visualDir.lerp(s.pos, aimBlend).normalize();
    }
    s.euler.set(-Math.asin(THREE.MathUtils.clamp(s.visualDir.y, -1, 1)), Math.atan2(s.visualDir.x, s.visualDir.z), 0);
    s.quat.setFromEuler(s.euler);
    g.quaternion.copy(s.quat);
    combat.muzzle ??= new THREE.Vector3();
    combat.muzzle.copy(g.position).addScaledVector(s.visualDir, 2.3 * g.scale.x);
  });
  return (
    <group ref={groupRef} name="endfield-training-gun-rig" visible={visible}>
      <mesh geometry={geometry} scale={[0.9, 0.9, 0.9]} position={[-center.x * 0.9, -center.y * 0.9, -center.z * 0.9]}>
        <meshStandardMaterial vertexColors color="#ffffff" metalness={0.35} roughness={0.45} />
      </mesh>
    </group>
  );
}

/** 手持物品的落点预览：半透明幽灵摆在实际落点+目标高度上，悬空摆放时能对准位置。 */
function DropGhostMesh({
  item,
  character,
  posY,
  offset,
  rot = 0,
}: {
  item: HeldItem;
  character: THREE.Object3D;
  posY: number;
  offset: readonly [number, number];
  rot?: number;
}) {
  const ref = useRef<THREE.Group>(null);
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  useFrame(() => {
    const m = ref.current;
    if (!m) return;
    const yaw = character.rotation.y;
    const front = item.key === RANGE_WALL_KEY ? 16 : 4.5;
    m.position.set(
      character.position.x + Math.sin(yaw) * front + offsetRef.current[0],
      posY,
      character.position.z + Math.cos(yaw) * front + offsetRef.current[1],
    );
    m.rotation.y = yaw + rot;
  });
  const ghostMat = (
    <meshStandardMaterial color="#7ec8ff" transparent opacity={0.35} depthWrite={false} emissive="#14405e" />
  );
  return (
    <group ref={ref}>
      {item.members?.length ? (
        item.members.map((m, i) => (
          <group key={i} position={[m.rel[0], m.rel[1], m.rel[2]]} rotation-y={m.rotY}>
            <mesh geometry={m.geometry} position={m.geomOffset ?? [0, 0, 0]}>{ghostMat}</mesh>
          </group>
        ))
      ) : (
        <mesh geometry={item.geometry} position={item.geomOffset ?? [0, 0, 0]}>{ghostMat}</mesh>
      )}
    </group>
  );
}

/** 已选中的物品被按住时，用指针射线打到地面来更新位置（不依赖射线先命中地面） */
function DragGround({
  active,
  onMove,
  onUp,
}: {
  active: boolean;
  onMove: (x: number, z: number) => void;
  onUp: () => void;
}) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const onMoveRef = useRef(onMove);
  const onUpRef = useRef(onUp);
  onMoveRef.current = onMove;
  onUpRef.current = onUp;
  useEffect(() => {
    if (!active) return;
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const raycaster = new THREE.Raycaster();
    const hit = new THREE.Vector3();
    const ndc = new THREE.Vector2();
    const move = (ev: PointerEvent) => {
      if (!ev.buttons) return;
      const rect = gl.domElement.getBoundingClientRect();
      ndc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      if (raycaster.ray.intersectPlane(plane, hit)) onMoveRef.current(hit.x, hit.z);
    };
    const up = () => onUpRef.current();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [active, camera, gl]);
  return null;
}

/** 世界点 → 屏幕像素投影器，注册给外层组件（框选按屏幕矩形命中物品用） */
function ProjectorBridge({
  out,
}: {
  out: { current: ((x: number, y: number, z: number) => { x: number; y: number; behind: boolean }) | null };
}) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const v = useRef(new THREE.Vector3());
  out.current = (x, y, z) => {
    const p = v.current.set(x, y, z).project(camera);
    return { x: (p.x * 0.5 + 0.5) * size.width, y: (-p.y * 0.5 + 0.5) * size.height, behind: p.z > 1 };
  };
  return null;
}

/** 把 Canvas 内相机对象递给外层：射击准星射线在页面输入循环里用。 */
function CameraRefBridge({ out }: { out: MutableRefObject<THREE.Camera | null> }) {
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    out.current = camera;
    return () => {
      if (out.current === camera) out.current = null;
    };
  }, [camera, out]);
  return null;
}

/** 射击曳光：从枪口到实际命中点的短寿光柱；命中物体时偏红，普通射击偏黄。 */
function RangeShotTracer({
  shot,
}: {
  shot: { start: [number, number, number]; end: [number, number, number]; hit: boolean; at: number } | null;
}) {
  const objects = useMemo(() => {
    const line = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: "#ffd166", transparent: true, opacity: 0.92 }),
    );
    line.frustumCulled = false;
    line.renderOrder = 997;
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 1, 8),
      new THREE.MeshBasicMaterial({ color: "#ffd166", transparent: true, opacity: 0.46, depthWrite: false }),
    );
    beam.frustumCulled = false;
    beam.renderOrder = 996;
    const flash = new THREE.Mesh(
      new THREE.SphereGeometry(0.34, 12, 8),
      new THREE.MeshBasicMaterial({ color: "#fff0a6", transparent: true, opacity: 0.86, depthWrite: false }),
    );
    flash.frustumCulled = false;
    flash.renderOrder = 998;
    return { line, beam, flash };
  }, []);
  useEffect(() => {
    if (!shot) return;
    const { line, beam, flash } = objects;
    const a = new THREE.Vector3(...shot.start);
    const b = new THREE.Vector3(...shot.end);
    line.geometry.dispose();
    line.geometry = new THREE.BufferGeometry().setFromPoints([a, b]);
    const color = shot.hit ? "#ff5a4e" : "#ffd166";
    (line.material as THREE.LineBasicMaterial).color.set(color);
    (beam.material as THREE.MeshBasicMaterial).color.set(color);
    const dir = b.clone().sub(a);
    const len = Math.max(dir.length(), 0.001);
    beam.position.copy(a).add(b).multiplyScalar(0.5);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    beam.scale.set(1, len, 1);
    flash.position.copy(a);
  }, [objects, shot]);
  useEffect(() => () => {
    objects.line.geometry.dispose();
    (objects.line.material as THREE.Material).dispose();
    objects.beam.geometry.dispose();
    (objects.beam.material as THREE.Material).dispose();
    objects.flash.geometry.dispose();
    (objects.flash.material as THREE.Material).dispose();
  }, [objects]);
  return shot ? (
    <>
      <primitive object={objects.line} />
      <primitive object={objects.beam} />
      <primitive object={objects.flash} />
    </>
  ) : null;
}

/** 拖物品时关掉轨道控制器，避免同时转相机 */
function ControlsGate({ disabled }: { disabled: boolean }) {
  const controls = useThree((s) => s.controls) as OrbitLike | null;
  useEffect(() => {
    if (controls) (controls as unknown as { enabled: boolean }).enabled = !disabled;
  }, [controls, disabled]);
  return null;
}

/** 拾取提示投影：逐帧把「Y/F 查看」浮标钉到最近物品头顶（直接改 DOM 样式，不走每帧 setState） */
function PickupPromptWatcher({
  object,
  items,
  companion,
  onPickup,
  enabled,
  padConnected,
  promptEl,
  labelsEl,
  onLabelPick,
  onNearItem,
}: {
  object: THREE.Object3D | null;
  items: PlacedItem[];
  companion: THREE.Object3D | null;
  onPickup: (id: string) => void;
  enabled: boolean;
  padConnected: boolean;
  promptEl: RefObject<HTMLDivElement | null>;
  /** 附近物品的环境名字浮标层：不用按 Y，靠近就实时挂名字（最近的件由提示气泡覆盖） */
  labelsEl?: RefObject<HTMLDivElement | null>;
  /** 点名字浮标 = 直接打开该物品的操作菜单（不用先按 Y 进选择态） */
  onLabelPick?: (id: string) => void;
  onNearItem: (id: string | null) => void;
}) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const pickRef = useRef(onLabelPick);
  pickRef.current = onLabelPick;
  const state = useRef({
    v: new THREE.Vector3(),
    lastId: null as string | null,
    root: null as HTMLDivElement | null,
    keyEl: null as HTMLElement | null,
    nameEl: null as HTMLElement | null,
    companionPickupId: "",
    lastCritterWander: 0,
    labelKey: "",
    labelItems: [] as PlacedItem[],
    labelChips: [] as HTMLElement[],
    labelCanvas: null as SVGSVGElement | null,
    lastBeat: 0,
  });
  useFrame(({ clock }) => {
    try {
    const el = promptEl.current;
    if (!el) return;
    const s = state.current;
    // 心跳面包屑：白屏后从 crashlog 看崩溃前一刻的 mode/附近物品
    if (clock.elapsedTime >= s.lastBeat) {
      s.lastBeat = clock.elapsedTime + 4;
      try {
        const w = window as unknown as { __endfieldMode?: string; __endfieldHeld?: unknown; __endfieldPlaced?: { name?: string }[] };
        const raw = localStorage.getItem("endfield-crashlog");
        const arr = raw ? (JSON.parse(raw) as { t: string; kind: string; msg: string }[]) : [];
        arr.push({ t: new Date().toISOString(), kind: "beat", msg: `mode=${w.__endfieldMode ?? "?"} near=${s.lastId ?? "-"} held=${w.__endfieldHeld ? "y" : "n"} items=${w.__endfieldPlaced?.length ?? 0}` });
        while (arr.length > 60) arr.shift();
        localStorage.setItem("endfield-crashlog", JSON.stringify(arr));
      } catch { /* noop */ }
    }
    if (s.root !== el) {
      s.root = el;
      s.keyEl = el.querySelector<HTMLElement>(".endfield-pickup-key");
      s.nameEl = el.querySelector<HTMLElement>(".endfield-pickup-name");
    }
    const collision = (window as unknown as { __endfieldStage?: THREE.Object3D }).__endfieldStage?.userData.feudalworldCollision as WorldCollision | undefined;
    if (collision && clock.elapsedTime >= s.lastCritterWander) {
      for (const critter of items.filter((item) => item.pickup)) {
        const angle = Math.random() * Math.PI * 2;
        const distance = 0.18 + Math.random() * 0.35;
        const next = moveInWorld(critter.position[0], critter.position[1], Math.cos(angle) * distance, Math.sin(angle) * distance, 0.65, collision);
        critter.position = [next.x, next.z]; critter.rotY = angle;
      }
      s.lastCritterWander = clock.elapsedTime + 0.55;
    }
    const nearList = enabled && object ? nearbyPickupItems(items.filter((item) => !item.pickup || companion), object.position) : [];
    const near = nearList[0] ?? null;
    // 附近零件的实时名字浮标：除最近那件（提示气泡已覆盖）外，其余名字直接挂世界锚点上；
    // 浮标会摊开防重叠，位置与锚点错开的画引线接回去；点浮标 = 直接开该物品的操作菜单
    const layer = labelsEl?.current;
    if (layer) {
      const want = nearList.slice(1, 13);
      const key = want.map((it) => it.id).join("|");
      if (key !== s.labelKey) {
        s.labelKey = key;
        s.labelItems = want;
        if (!s.labelCanvas) {
          s.labelCanvas = document.createElementNS(SVG_NS, "svg");
          s.labelCanvas.className.baseVal = "endfield-nearleads";
        }
        layer.replaceChildren(
          s.labelCanvas,
          ...want.map((it) => {
            const chip = document.createElement("div");
            chip.className = "endfield-nearlabel";
            chip.textContent = it.name;
            chip.addEventListener("click", () => pickRef.current?.(it.id));
            return chip;
          }),
        );
        s.labelChips = want.map((_, i) => layer.children[i + 1] as HTMLElement);
      }
      const vis: { ax: number; ay: number; chip: HTMLElement }[] = [];
      for (let i = 0; i < s.labelItems.length; i++) {
        const chip = s.labelChips[i];
        const it = s.labelItems[i];
        if (!chip || !it) continue;
        const box = itemLocalBox(it);
        const anchorY = Math.min((it.posY ?? 0) + Math.min(box.max.y, 26), (object?.position.y ?? 0) + 24) + 1.2;
        const p = s.v.set(it.position[0], anchorY, it.position[1]).project(camera);
        if (p.z > 1) {
          chip.style.opacity = "0";
          continue;
        }
        vis.push({
          ax: (p.x * 0.5 + 0.5) * size.width,
          ay: (-p.y * 0.5 + 0.5) * size.height - 6,
          chip,
        });
      }
      const spots = spreadChipPositions(
        vis.map((v) => ({ x: v.ax, y: v.ay })),
        vis.map((v) => v.chip.offsetWidth || 60),
        20,
      );
      vis.forEach((v, k) => {
        v.chip.style.transform = `translate3d(${spots[k].x.toFixed(1)}px, ${spots[k].y.toFixed(1)}px, 0) translate(-50%, -100%)`;
        v.chip.style.opacity = "1";
      });
      if (s.labelCanvas) {
        drawSvgLeads(
          s.labelCanvas,
          vis.map((v, k) => ({ ax: v.ax, ay: v.ay, lx: spots[k].x, ly: spots[k].y })),
        );
      }
    }
    if (companion && (companion.userData.aiAction === "follow" || companion.userData.aiAction === "explore")) {
      const target = nearestPickupItem(items.filter((item) => item.pickup), companion.position);
      if (target && s.companionPickupId !== target.id && Math.hypot(target.position[0] - companion.position.x, target.position[1] - companion.position.z) < 4) {
        s.companionPickupId = target.id;
        onPickup(target.id);
      }
    }
    const nearId = near?.id ?? null;
    if (s.lastId !== nearId) {
      s.lastId = nearId;
      onNearItem(nearId);
    }
    if (!near) {
      el.style.opacity = "0";
      return;
    }
    // 提示锚点 = 物品顶面（含 posY/geomOffset/子件），限高 = 脚底+24——悬空电梯这类高空物别飘出屏幕
    const topY = itemLocalBox(near).max.y;
    const anchorY = Math.min((near.posY ?? 0) + Math.min(topY, 26), (object?.position.y ?? 0) + 24) + 1.2;
    const v = s.v.set(near.position[0], anchorY, near.position[1]).project(camera);
    if (v.z > 1) {
      // 物品在相机背面：藏提示，别挂在屏幕边缘
      el.style.opacity = "0";
      return;
    }
    const x = THREE.MathUtils.clamp((v.x * 0.5 + 0.5) * size.width, 64, Math.max(64, size.width - 64));
    const y = (-v.y * 0.5 + 0.5) * size.height - 8 + Math.sin(clock.elapsedTime * 3) * 3;
    el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
    if (s.keyEl) {
      const label = padConnected ? "Y" : "F";
      if (s.keyEl.textContent !== label) s.keyEl.textContent = label;
      const cls = padConnected ? "endfield-pickup-key" : "endfield-pickup-key endfield-pickup-key--kb";
      if (s.keyEl.className !== cls) s.keyEl.className = cls;
    }
    const nearLabel = nearList.length > 1 ? `${near.name}（共${nearList.length}件）` : near.name;
    if (s.nameEl && s.nameEl.textContent !== nearLabel) s.nameEl.textContent = nearLabel;
    el.style.opacity = "1";
    } catch (err) {
      // 帧循环里抛错不能让它炸出去（会弄死整个 frameloop）——记进 crashlog
      try {
        const raw = localStorage.getItem("endfield-crashlog");
        const arr = raw ? (JSON.parse(raw) as { t: string; kind: string; msg: string }[]) : [];
        const m = err instanceof Error ? `${err.message} ${err.stack ?? ""}` : String(err);
        if (arr[arr.length - 1]?.msg !== m) {
          arr.push({ t: new Date().toISOString(), kind: "frame", msg: m.slice(0, 800) });
          while (arr.length > 60) arr.shift();
          localStorage.setItem("endfield-crashlog", JSON.stringify(arr));
        }
      } catch { /* noop */ }
    }
  });
  return null;
}

/** Canvas 内逐帧推进所有已启动的装配电机。 */
function AssemblySimDriver({ assemblySims }: { assemblySims: Map<string, AssemblySim> }) {
  useFrame((_, dt) => {
    for (const sim of assemblySims.values()) {
      if (sim.playing) stepAssemblySim(sim, dt);
    }
  });
  return null;
}

/** 相机前向在地面 XZ 上的单位向量（父级移动的屏幕相对方向用；Canvas 外读不到相机，逐帧写这里） */
const camForwardXZ = { x: 0, z: -1 };
function CameraXZProbe() {
  const camera = useThree((s) => s.camera);
  const v = useRef(new THREE.Vector3());
  useFrame(() => {
    camera.getWorldDirection(v.current);
    const len = Math.hypot(v.current.x, v.current.z);
    if (len > 1e-4) {
      camForwardXZ.x = v.current.x / len;
      camForwardXZ.z = v.current.z / len;
    }
  });
  return null;
}

function EndfieldScene({
  look,
  model,
  showSkeleton,
  bounds,
  resetKey,
  helper,
  playing,
  onPadChange,
  placedItems,
  assemblySims,
  selectedItemId,
  selectedIds,
  nearItemId,
  objectSelPart,
  focusItemId,
  pickupEnabled,
  padConnected,
  promptEl,
  labelsEl,
  onLabelPick,
  onNearItem,
  draggingId,
  onItemDown,
  onGroundMove,
  onDragUp,
  heldItem,
  heldPosY,
  heldOffset,
  heldRot,
  onNudgeHeld,
  itemRamps,
  itemMeshes,
  itemMode,
  overlayOpen,
  firstPerson,
  headY,
  tpDist,
  tpHeight,
  fpFov,
  viewPanelOpen,
  restPose,
  combatAim,
  gunEquipped,
  rangeShot,
  cameraRef,
  stage,
  sceneName,
  sceneHasVegetation,
  onNudgeItem,
  companionEnabled,
  companionSleeping,
  companionCommand,
  companionModel,
  onCompanionStatus,
  onPickupCritter,
}: {
  look: WorldLook;
  model: THREE.Object3D | null;
  showSkeleton: boolean;
  bounds: ModelBounds | null;
  resetKey: number;
  helper: MmdHelperLike | null;
  playing: boolean;
  onPadChange: (connected: boolean) => void;
  placedItems: PlacedItem[];
  assemblySims: Map<string, AssemblySim>;
  selectedItemId: string | null;
  /** 框选多选集合（命令栏 拿起所选/删除所选 的目标，琥珀高亮） */
  selectedIds?: ReadonlySet<string>;
  nearItemId: string | null;
  /** 对象菜单里正在浏览的装配体子件（id+序号），高亮显示 */
  objectSelPart?: { id: string | null; i: number } | null;
  /** 就近浮标当前指向的物品：场景里琥珀高亮 */
  focusItemId?: string | null;
  pickupEnabled: boolean;
  padConnected: boolean;
  promptEl: RefObject<HTMLDivElement | null>;
  labelsEl?: RefObject<HTMLDivElement | null>;
  /** 点被动名字浮标 = 直接打开该物品操作菜单 */
  onLabelPick?: (id: string) => void;
  onNearItem: (id: string | null) => void;
  draggingId: string | null;
  onItemDown: (id: string) => void;
  onGroundMove: (x: number, z: number) => void;
  onDragUp: () => void;
  heldItem: HeldItem | null;
  /** 手持物品的目标放置高度（落点预览用） */
  heldPosY: number;
  /** 手持物品的落点水平偏移（手持时移动输入改成挪落点） */
  heldOffset: readonly [number, number];
  /** 手持物品的放置旋转量（相对角色朝向的弧度，LB/RB 调的） */
  heldRot: number;
  /** 手持时移动输入转为挪落点（世界 dx/dz） */
  onNudgeHeld?: (dx: number, dz: number) => void;
  /** 已放置工程物品的可行走坡面（世界坐标） */
  itemRamps: WorldRamp[];
  /** 已放置物品的网格注册表：角色向下射线打真实表面，能踩上去 */
  itemMeshes?: Map<string, THREE.Object3D>;
  itemMode: SpaceMode;
  /** 覆盖层（考研/Feudal3D 编辑）开着：冻结角色移动，输入归 iframe */
  overlayOpen: boolean;
  firstPerson: boolean;
  headY: number;
  tpDist: number;
  tpHeight: number;
  fpFov: number;
  viewPanelOpen: boolean;
  restPose: Record<string, [number, number, number, number]> | null;
  /** 训练枪瞄准运行态（外层手柄轮询每帧更新，控制器读它减速/转角色/收视野） */
  combatAim: CombatAimRuntime;
  gunEquipped: boolean;
  rangeShot: { start: [number, number, number]; end: [number, number, number]; hit: boolean; at: number } | null;
  cameraRef: MutableRefObject<THREE.Camera | null>;
  stage: THREE.Object3D | null;
  sceneName: string | null;
  sceneHasVegetation: boolean;
  onNudgeItem?: (dx: number, dz: number) => void;
  companionEnabled: boolean;
  companionSleeping: boolean;
  companionCommand: CompanionCommand;
  companionModel: string;
  onCompanionStatus: (text: string) => void;
  onPickupCritter: (id: string) => void;
}) {
  // 调试口：控制台/自动化可读取场景与骨骼状态
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__endfieldMesh = model;
    (window as unknown as Record<string, unknown>).__endfieldHelper = helper;
    (window as unknown as Record<string, unknown>).__endfieldStage = stage;
    (window as unknown as Record<string, unknown>).__endfieldPlaced = placedItems;
    (window as unknown as Record<string, unknown>).__endfieldMeshMap = itemMeshes;
  }, [model, helper, stage, placedItems]);
  // 四足自机：相机改跟四足、手柄归舵机直控（QuadPanel/手柄 B 开关）
  const [quadSelf, setQuadSelf] = useState(quadControl.selfMode);
  const [quadSeat, setQuadSeat] = useState(quadControl.seatMode);
  useEffect(() => onQuadChange(() => {
    setQuadSelf(quadControl.selfMode);
    setQuadSeat(quadControl.seatMode);
  }), []);
  return (
    <>
      <WhiteBackdrop village={Boolean(stage?.userData.feudalworldBuiltin)} />
      {stage ? <WorldVisuals village={Boolean(stage.userData.feudalworldBuiltin)} look={look} /> : null}
      {!stage?.userData.feudalworldBuiltin ? <>
      <hemisphereLight args={["#f7f8fb", "#6a7264", 0.55]} />
      <directionalLight position={[18, 28, 10]} intensity={1.85} color="#fff4e4" castShadow={false} />
      <directionalLight position={[-12, 8, -8]} intensity={0.45} color="#d5e0ee" />
      <directionalLight position={[0, 6, 12]} intensity={0.35} color="#ffffff" />
      <ambientLight intensity={0.32} color="#ffffff" />
      </> : null}

      {stage ? null : <gridHelper args={[120, 60, "#6b7785", "#c5ced8"]} position={[0, -0.04, 0]} />}
      {stage ? <primitive object={stage} dispose={null} /> : null}
      {stage && sceneName && sceneHasVegetation ? <GameTrees stage={stage} sceneName={sceneName} /> : null}

      <AssemblySimDriver assemblySims={assemblySims} />
      <CameraXZProbe />
      <CameraRefBridge out={cameraRef} />
      <RangeShotTracer shot={rangeShot} />
      {model && gunEquipped && !quadSelf ? <WeaponRig character={model} firstPerson={firstPerson} combat={combatAim} shootables={itemMeshes} visible /> : null}
      {placedItems.map((item) => (
        <PlacedItemMesh
          key={item.id}
          item={item}
          selected={item.id === selectedItemId || item.id === focusItemId || Boolean(selectedIds?.has(item.id))}
          near={item.id === nearItemId}
          selPart={objectSelPart?.id === item.id ? objectSelPart.i : undefined}
          onDown={onItemDown}
          groundMeshes={itemMeshes}
          assemblyKey={assemblyRuntimeKey(item, placedItems)}
          assemblySims={assemblySims}
        />
      ))}
      {model && heldItem && !quadSelf ? <DropGhostMesh item={heldItem} character={model} posY={heldPosY} offset={heldOffset} rot={heldRot} /> : null}
      <DragGround active={Boolean(draggingId)} onMove={onGroundMove} onUp={onDragUp} />
      <ControlsGate disabled={Boolean(draggingId)} />

      {model ? <LoadedModel object={model} /> : null}
      {model && stage?.userData.feudalworldBuiltin ? <VillageResidents player={model} stage={stage} interactEnabled={itemMode === "normal" && !viewPanelOpen && !draggingId} /> : null}
      {model && stage?.userData.feudalworldBuiltin ? <VillageHorse player={model} stage={stage} /> : null}
      {model && stage?.userData.feudalworldBuiltin ? <VillageCar player={model} stage={stage} /> : null}
      {stage?.userData.feudalworldBuiltin ? <VillageClassroom stage={stage} /> : null}
      {model && stage?.userData.feudalworldBuiltin && companionEnabled && !companionSleeping ? <AiCompanion player={model} stage={stage} command={companionCommand} onStatus={onCompanionStatus} modelPath={companionModel} /> : null}
      {stage ? <QuadRobot player={model} stage={stage} placedItems={placedItems} itemRamps={itemRamps} itemMeshes={itemMeshes} onStatus={onCompanionStatus} /> : null}
      {model && showSkeleton ? <CharacterSkeleton object={model} /> : null}
      {model ? (
        <CharacterController
          object={model}
          helper={helper}
          playing={playing}
          resetKey={resetKey}
          focusY={bounds ? bounds.cy * 0.9 : 1}
          headY={headY}
          onPadChange={onPadChange}
          movementEnabled={!quadSelf && itemMode === "normal" && !viewPanelOpen && !selectedItemId && !heldItem && !overlayOpen}
          padDrive={!quadSelf}
          follow={quadSelf ? quadControl.selfRoot : null}
          followY={quadSeat ? 8 : 2}
          followDist={(quadSeat ? 32 : 14) * Math.sqrt(quadControl.bodyScale)}
          followHeight={(quadSeat ? 18 : 8) * Math.sqrt(quadControl.bodyScale)}
          onNudge={
            !quadSelf && itemMode === "normal" && !viewPanelOpen && !overlayOpen
              ? selectedItemId
                ? onNudgeItem
                : heldItem
                  ? onNudgeHeld
                  : undefined
              : undefined
          }
          restPose={restPose}
          firstPerson={firstPerson}
          combat={combatAim}
          tpDist={tpDist}
          tpHeight={tpHeight}
          fpFov={fpFov}
          worldCollision={stage?.userData.feudalworldCollision}
          worldSpawn={stage?.userData.feudalworldSpawn}
          itemRamps={itemRamps}
          itemMeshes={itemMeshes}
        />
      ) : null}
      <PickupPromptWatcher
        object={model}
        // 吸附到四足上的驾驶台在环境浮标里不再作为单独配件出现，统一显示成整台四足机器人。
        items={placedItems.map((item) => item.key === DRIVING_SEAT_KEY && item.quadMount ? { ...item, name: "四足机器人" } : item)}
        companion={companionEnabled && !companionSleeping ? (window as unknown as { __feudalCompanion?: THREE.Object3D }).__feudalCompanion ?? null : null}
        onPickup={onPickupCritter}
        enabled={pickupEnabled && !quadSelf}
        padConnected={padConnected}
        promptEl={promptEl}
        labelsEl={labelsEl}
        onLabelPick={onLabelPick}
        onNearItem={onNearItem}
      />
      {bounds ? <CameraRig bounds={bounds} resetKey={resetKey} /> : null}
      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.08}
        maxPolarAngle={Math.PI * 0.495}
        mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN }}
      />
    </>
  );
}

/** 物品栏格子图。图还没生成时留空块，rev 变化后重拉。 */
function InventoryThumb({ item, rev }: { item: Feudal3dItem; rev: number }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [item.key, item.source, rev]);
  if (failed) return <span className="endfield-inv-thumb endfield-inv-thumb--empty" />;
  return (
    <img
      className="endfield-inv-thumb"
      src={item.thumb || itemThumbnailUrl(item, rev)}
      alt=""
      onError={() => setFailed(true)}
    />
  );
}

function ObjectWindow({
  title,
  subtitle,
  rows,
  index,
  onHover,
  onBack,
  repeatRows,
  hint,
}: {
  title: string;
  subtitle?: string;
  rows: { id: string; label: string; run: () => void }[];
  index: number;
  onHover: (index: number) => void;
  onBack: () => void;
  /** 行按住连发（改长宽这类调节项）：按下即跑一次，380ms 后每 110ms 连跑 */
  repeatRows?: boolean;
  /** 底部操作提示自定义文案（默认按 repeatRows 出改长宽/普通两套） */
  hint?: string;
}) {
  const holdRef = useRef<{ t: number | null; iv: number | null }>({ t: null, iv: null });
  const stopHold = useCallback(() => {
    if (holdRef.current.t !== null) clearTimeout(holdRef.current.t);
    if (holdRef.current.iv !== null) clearInterval(holdRef.current.iv);
    holdRef.current = { t: null, iv: null };
  }, []);
  useEffect(() => stopHold, [stopHold]);
  if (!rows.length) return null;
  return (
    <div className="endfield-inventory">
      <div className="endfield-inventory-panel endfield-object-panel">
        <div className="endfield-inventory-head">
          <strong>{title}</strong>
          <div className="endfield-inv-nav">
            <button type="button" onClick={onBack}>
              返回
            </button>
          </div>
        </div>
        {subtitle ? <p className="endfield-object-name">{subtitle}</p> : null}
        <div className="endfield-object-list">
          {rows.map((row, i) => (
            <button
              key={row.id}
              type="button"
              className={i === index ? "endfield-char-row endfield-char-row--active" : "endfield-char-row"}
              onMouseEnter={() => onHover(i)}
              onPointerDown={
                repeatRows
                  ? (e) => {
                      e.preventDefault();
                      row.run();
                      stopHold();
                      holdRef.current.t = window.setTimeout(() => {
                        holdRef.current.iv = window.setInterval(row.run, 110);
                      }, 380);
                    }
                  : undefined
              }
              onPointerUp={repeatRows ? stopHold : undefined}
              onPointerLeave={repeatRows ? stopHold : undefined}
              onPointerCancel={repeatRows ? stopHold : undefined}
              onClick={repeatRows ? undefined : row.run}
            >
              {row.label}
            </button>
          ))}
        </div>
        <div className="endfield-inventory-hint">{hint ?? (repeatRows ? "↑↓ 调长 · ←→ 调宽 · 按住连调 · A/点 完成 · B/Esc 返回" : "摇杆上下选择 · A/回车确认 · B/Esc 返回")}</div>
      </div>
    </div>
  );
}

/** 屏幕方向打分：点相对原点在 dir 半平面内时返回「主向距离 + 垂向偏移×1.6」（越小越好），否则 -1 */
function dirScore(dx: number, dy: number, dir: string): number {
  let primary = -1;
  let perp = 0;
  if (dir === "L" && dx < -4) { primary = -dx; perp = Math.abs(dy); }
  else if (dir === "R" && dx > 4) { primary = dx; perp = Math.abs(dy); }
  else if (dir === "U" && dy < -4) { primary = -dy; perp = Math.abs(dx); }
  else if (dir === "D" && dy > 4) { primary = dy; perp = Math.abs(dx); }
  return primary < 0 ? -1 : primary + perp * 1.6;
}

/** 物品名字浮标的世界锚点（顶面+posY，限高 26，且不超过脚底+24——悬空电梯这类高空物让提示留在视野内）投到屏幕；背面返回 null */
function itemAnchorScreen(it: PlacedItem, proj: (x: number, y: number, z: number) => { x: number; y: number; behind: boolean }, feetY = 0) {
  const box = itemLocalBox(it);
  const p = proj(it.position[0], Math.min((it.posY ?? 0) + Math.min(box.max.y, 26), feetY + 24) + 2, it.position[1]);
  return p.behind ? null : p;
}

/** 浮标防重叠摊开：每个标签先取锚点上方一格，撞已占位置就继续往上摊，
 * 顶到屏幕顶则翻到锚点下方往下摊。返回各标签「底边中点」坐标（配 translate(-50%,-100%)），
 * 位置与锚点错开时由引线接回去。 */
function spreadChipPositions(
  anchors: { x: number; y: number }[],
  widths: number[],
  h: number,
): { x: number; y: number }[] {
  const placed: { x1: number; y1: number; x2: number; y2: number }[] = [];
  const hits = (r: { x1: number; y1: number; x2: number; y2: number }) =>
    placed.some((p) => r.x1 < p.x2 + 3 && r.x2 > p.x1 - 3 && r.y1 < p.y2 + 3 && r.y2 > p.y1 - 3);
  return anchors.map((a, i) => {
    const w = widths[i] || 72;
    // 锚点正上方优先，撞了就左右交替横移、再逐档上抬——横着摊开引线才分得开，不会全叠成一列
    const xStep = Math.max(52, w * 0.65);
    const tryPlace = (down: boolean): { x: number; y: number } | null => {
      for (let lvl = 0; lvl < 10; lvl++) {
        const y = down ? a.y + 26 + lvl * (h + 4) : a.y - 20 - lvl * (h + 4);
        if (!down && y - h < 44) break;
        for (let lat = 0; lat <= 3; lat++) {
          const dxs = lat === 0 ? [0] : [-lat * xStep, lat * xStep];
          for (const dx of dxs) {
            const x = a.x + dx;
            const r = { x1: x - w / 2, y1: y - h, x2: x + w / 2, y2: y };
            if (!hits(r)) {
              placed.push(r);
              return { x, y };
            }
          }
        }
      }
      return null;
    };
    const spot = tryPlace(false) ?? tryPlace(true);
    if (spot) return spot;
    const y = a.y - 20;
    placed.push({ x1: a.x - w / 2, y1: y - h, x2: a.x + w / 2, y2: y });
    return { x: a.x, y };
  });
}

const SVG_NS = "http://www.w3.org/2000/svg";
/** 引线层（SVG）：从浮标底边中点画细线到物品锚点（锚点处点小圆点），active 的用金色。
 * 不用 2D canvas——WebView2 里全屏 canvas 的合成层会栅格成不透明白块盖住整个舞台（白屏根因）。 */
function drawSvgLeads(
  svg: SVGSVGElement,
  pairs: { ax: number; ay: number; lx: number; ly: number; active?: boolean }[],
) {
  const vb = `0 0 ${svg.clientWidth} ${svg.clientHeight}`;
  if (svg.getAttribute("viewBox") !== vb) svg.setAttribute("viewBox", vb);
  let gL = svg.children[0] as SVGGElement | undefined;
  let gC = svg.children[1] as SVGGElement | undefined;
  if (!gL || gL.tagName !== "g" || !gC) {
    gL = document.createElementNS(SVG_NS, "g");
    gC = document.createElementNS(SVG_NS, "g");
    svg.replaceChildren(gL, gC);
  }
  let used = 0;
  for (const p of pairs) {
    if (![p.ax, p.ay, p.lx, p.ly].every(Number.isFinite)) continue;
    if (Math.hypot(p.lx - p.ax, p.ly - p.ay) < 8) continue;
    let line = gL.children[used] as SVGLineElement | undefined;
    let dot = gC.children[used] as SVGCircleElement | undefined;
    if (!line) {
      line = document.createElementNS(SVG_NS, "line");
      gL.appendChild(line);
    }
    if (!dot) {
      dot = document.createElementNS(SVG_NS, "circle");
      dot.setAttribute("r", "2");
      gC.appendChild(dot);
    }
    line.setAttribute("x1", String(p.lx));
    line.setAttribute("y1", String(p.ly));
    line.setAttribute("x2", String(p.ax));
    line.setAttribute("y2", String(p.ay - 4));
    line.setAttribute("stroke", p.active ? "#ffd24a" : "rgba(220,232,244,0.5)");
    line.setAttribute("stroke-width", p.active ? "1.6" : "1");
    line.style.display = "";
    dot.setAttribute("cx", String(p.ax));
    dot.setAttribute("cy", String(p.ay - 4));
    dot.setAttribute("fill", p.active ? "#ffd24a" : "rgba(220,232,244,0.65)");
    dot.style.display = "";
    used++;
  }
  for (let i = used; i < gL.children.length; i++) (gL.children[i] as SVGElement).style.display = "none";
  for (let i = used; i < gC.children.length; i++) (gC.children[i] as SVGElement).style.display = "none";
}

/** 就近物品的在场选择：名字浮标直接钉到各物品头顶（世界锚点逐帧投影），
 * 摇杆/鼠标换目标、A/点击选中——选择发生在环境里，不弹窗。 */
function NearbyItemChips({
  items,
  index,
  hint,
  project,
  onPick,
  onHover,
  feetY = 0,
}: {
  items: PlacedItem[];
  index: number;
  hint: string;
  project: { current: ((x: number, y: number, z: number) => { x: number; y: number; behind: boolean }) | null };
  onPick: (i: number) => void;
  onHover: (i: number) => void;
  feetY?: number;
}) {
  const root = useRef<HTMLDivElement>(null);
  const leadRef = useRef<SVGSVGElement | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const indexRef = useRef(index);
  indexRef.current = index;
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const el = root.current;
      const proj = project.current;
      if (el && proj) {
        const chips = el.querySelectorAll<HTMLElement>("[data-chip]");
        const vis: { ax: number; ay: number; chip: HTMLElement; i: number }[] = [];
        for (const chip of chips) {
          const i = Number(chip.dataset.chip);
          const it = itemsRef.current[i];
          const p = it ? itemAnchorScreen(it, proj, feetY) : null;
          if (!p || p.x < -80 || p.x > el.clientWidth + 80 || p.y < -60 || p.y > el.clientHeight + 60) {
            chip.style.display = "none";
          } else {
            chip.style.display = "";
            vis.push({ ax: p.x, ay: p.y, chip, i });
          }
        }
        // 防重叠摊开 + 引线连回锚点；当前项的引线金色
        const spots = spreadChipPositions(
          vis.map((v) => ({ x: v.ax, y: v.ay })),
          vis.map((v) => v.chip.offsetWidth),
          24,
        );
        vis.forEach((v, k) => {
          v.chip.style.transform = `translate(${spots[k].x}px, ${spots[k].y}px) translate(-50%, -100%)`;
        });
        if (leadRef.current) {
          drawSvgLeads(
            leadRef.current,
            vis.map((v, k) => ({ ax: v.ax, ay: v.ay, lx: spots[k].x, ly: spots[k].y, active: v.i === indexRef.current })),
          );
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [project]);
  return (
    <div className="endfield-worldchips" ref={root}>
      <svg className="endfield-nearleads" ref={leadRef} />
      <div className="endfield-worldchips-hint">{hint}</div>
      {items.map((it, i) => (
        <button
          key={it.id}
          type="button"
          data-chip={i}
          className={i === index ? "endfield-worldchip endfield-worldchip--active" : "endfield-worldchip"}
          onMouseEnter={() => onHover(i)}
          onClick={() => onPick(i)}
        >
          <span className="endfield-worldchip-key">{i === index ? "A" : ""}</span>
          {it.name}
        </button>
      ))}
    </div>
  );
}

export default function EndfieldPage() {
  const [companionEnabled, setCompanionEnabled] = useState(true);
  const [companionSleeping, setCompanionSleeping] = useState(false);
  const [companionModel, setCompanionModelState] = useState(() => localStorage.getItem("feudalworld-companion-model-v1") || LIGHTWEIGHT_CHARACTER);
  const setCompanionModel = useCallback((path: string) => {
    setCompanionModelState(path);
    localStorage.setItem("feudalworld-companion-model-v1", path);
  }, []);
  const [companionStatus, setCompanionStatus] = useState("");
  const [contactSelected, setContactSelected] = useState(false);
  const [contactIndex, setContactIndex] = useState(0);
  const [companionMessages, setCompanionMessages] = useState<string[]>([]);
  const updateCompanionStatus = useCallback((text: string) => {
    setCompanionStatus(text);
    if (text.includes(" · ")) setCompanionMessages((messages) => [...messages, `小伴：${text.split(" · ").slice(1).join(" · ")}`].slice(-50));
  }, []);
  const [companionCommand, setCompanionCommand] = useState<CompanionCommand>({ id: 0, message: "" });
  const sendCompanionCommand = useCallback((message: string) => {
    // 对小伴说话本身就是召唤：即使被移除或休眠，也先拉回场景再处理命令。
    setCompanionEnabled(true);
    setCompanionSleeping(false);
    setCompanionMessages((messages) => [...messages, `你：${message}`].slice(-50));
    setCompanionCommand((current) => ({ id: current.id + 1, message }));
  }, []);
  useEffect(() => onQuadChange(() => {
    // 玩家坐上四足驾驶台时必须能带小伴：不说话也先把不在场/休眠的小伴召唤回来。
    if (quadControl.seatMode) {
      setCompanionEnabled(true);
      setCompanionSleeping(false);
    }
  }), []);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const motionInputRef = useRef<HTMLInputElement | null>(null);
  const modelRef = useRef<THREE.Object3D | null>(null);
  const getHelper = useCallback(() => getSharedHelper(), []);
  const mountedRef = useRef(true);
  const bootedRef = useRef(false);
  const listSigRef = useRef("");
  const loadedMotionRef = useRef("");
  const loadedModelPathRef = useRef("");
  const loadedMotionMtimeRef = useRef(0);
  const motionRequestRef = useRef(0);
  const draggingIdRef = useRef<string | null>(null);
  const setItemDragging = useCallback((id: string | null) => {
    draggingIdRef.current = id;
    setDraggingId(id);
  }, []);

  const [model, setModel] = useState<THREE.Object3D | null>(null);
  const [bounds, setBounds] = useState<ModelBounds | null>(null);
  const [status, setStatus] = useState<LoadStatus>(IDLE_STATUS);
  const [dragging, setDragging] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const [models, setModels] = useState<ModelEntry[]>([]);
  const [motions, setMotions] = useState<MotionEntry[]>([]);
  const [selectedPmx, setSelectedPmx] = useState("");
  const [loadedMotion, setLoadedMotion] = useState("");
  const [playing, setPlaying] = useState(false);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [worldLook, setWorldLook] = useState<WorldLook>(readWorldLook);
  const [padConnected, setPadConnected] = useState(false);
  const [itemMode, setItemMode] = useState<SpaceMode>("normal");
  const [wheelIndex, setWheelIndex] = useState(0);
  /** 考研数学覆盖层：iframe 开在游戏上，关闭即回、不卸场景不重渲染 */
  const [kaoyanOpen, setKaoyanOpen] = useState(false);
  /** Feudal3D 装配页覆盖层：选中摆放物 →「在 Feudal3D 中编辑」就在游戏上开装配页 */
  const [f3dEdit, setF3dEdit] = useState<{ name: string; req: Feudal3dEditRequest } | null>(null);
  const f3dEditRef = useRef(f3dEdit);
  f3dEditRef.current = f3dEdit;
  const f3dFrameRef = useRef<HTMLIFrameElement | null>(null);
  /** 关闭 Feudal3D 编辑层：清几何缓存并把该项目摆出去/拿在手上的模型重新求值，保存的改动立刻换脸 */
  const closeF3dEdit = useCallback(() => {
    const edit = f3dEditRef.current;
    setF3dEdit(null);
    if (!edit) return;
    const path = edit.req.path;
    invalidateFeudal3dGeometry(path);
    void (async () => {
      const reload = async (item: { source?: string; key?: string; projectPath?: string }) => {
        try {
          if (item.source === "project" && item.key === path) return await loadFeudal3dProjectModel(path);
          if (item.source === "part" && item.projectPath === path && item.key) {
            return { geometry: await loadFeudal3dItemGeometry(item.key), subParts: undefined };
          }
        } catch { /* 几何重建失败就保持旧模型 */ }
        return null;
      };
      const placed = invStateRef.current.placed;
      const models = await Promise.all(placed.map((item) => reload(item)));
      setPlacedItems((list) => list.map((item) => {
        const i = placed.findIndex((r) => r.id === item.id);
        const m = i >= 0 ? models[i] : null;
        return m ? { ...item, geometry: m.geometry, subParts: m.subParts?.length ? m.subParts : undefined } : item;
      }));
      const held = invStateRef.current.held;
      const heldModel = held ? await reload(held) : null;
      if (held && heldModel) setHeldItem({ ...held, geometry: heldModel.geometry, subParts: heldModel.subParts?.length ? heldModel.subParts : undefined });
    })();
  }, []);
  const closeF3dEditRef = useRef(closeF3dEdit);
  closeF3dEditRef.current = closeF3dEdit;
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const type = (e.data as { type?: string })?.type;
      if (type === "endfield-close-kaoyan") setKaoyanOpen(false);
      if (type === "endfield-close-feudal3d") closeF3dEditRef.current();
      if (type === "feudal3d-ready") {
        // iframe 就绪回执后再发请求，防 load 竞态丢消息
        const edit = f3dEditRef.current;
        const frame = f3dFrameRef.current;
        if (edit && frame?.contentWindow) {
          frame.contentWindow.postMessage({ type: "feudal3d-edit-request", req: edit.req }, window.location.origin);
        }
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);
  const [charCol, setCharCol] = useState(0);
  const [charIndex, setCharIndex] = useState(0);
  const [menuPage, setMenuPage] = useState(0);
  const [menuIndex, setMenuIndex] = useState(0);
  /** 物品栏光标在格子上，或在顶上的类别条上 */
  const [menuFocus, setMenuFocus] = useState<"grid" | "cats">("grid");
  const [objectTargetId, setObjectTargetId] = useState<string | null>(null);
  const [objectIndex, setObjectIndex] = useState(0);
  /** 对象菜单层级：items=就近物品列表 → actions=物品操作 → parts=装配体子件列表 → part=单个子件操作 */
  const [objectStage, setObjectStage] = useState<"items" | "actions" | "parts" | "part" | "size" | "assembly" | "move">("actions");
  /** 打开菜单时的就近物品快照（多件时先选一件） */
  const [objectItemIds, setObjectItemIds] = useState<string[]>([]);
  /** 当前选中的子件序号（装配体） */
  const [objectPart, setObjectPart] = useState(0);
  /** 父级界面当前选中的组件 id；undefined=直接父级，null=总装根 */
  const [objectAssemblyComponentId, setObjectAssemblyComponentId] = useState<string | null | undefined>(undefined);
  useEffect(() => setObjectAssemblyComponentId(undefined), [objectTargetId]);
  const [heldItem, setHeldItem] = useState<HeldItem | null>(null);
  const [heldOffset, setHeldOffset] = useState<readonly [number, number]>([0, 0]);
  /** 手持物品的放置旋转量（相对角色朝向，LB/RB 或 ,/. 调整） */
  const [heldRot, setHeldRot] = useState(0);
  /** 手持物品的目标放置高度：十字键/PgUpPgDn 调，斜坡物品按当前支撑面自动起算 */
  const [heldPosY, setHeldPosY] = useState(0);
  const [firstPerson, setFirstPerson] = useState(false);
  const [viewPanel, setViewPanel] = useState(false);
  const [viewIndex, setViewIndex] = useState(0);
  const [viewSettings, setViewSettings] = useState({ tpDist: 50, tpHeight: 50, fpFov: 75 });
  const [restPose, setRestPose] = useState<Record<string, [number, number, number, number]> | null>(null);
  const [f3dItems, setF3dItems] = useState<Feudal3dItem[]>([]);
  const [lazyItems, setLazyItems] = useState<Feudal3dItem[]>([]);
  const [lazyPage, setLazyPage] = useState(1);
  const [recentItems, setRecentItems] = useState<Feudal3dItem[]>([]);
  const [invCategory, setInvCategory] = useState<InvCategory>("parts");
  const [thumbRev, setThumbRev] = useState(0);
  const [thumbHint, setThumbHint] = useState("");
  const [placedItems, setPlacedItems] = useState<PlacedItem[]>([]);
  const placedItemsRef = useRef<PlacedItem[]>([]);
  placedItemsRef.current = placedItems;
  /** 训练枪装备态：装备后不占「手持物品」，RT 射击、LT 瞄准 */
  const [gunEquipped, setGunEquipped] = useState(false);
  const [gunAiming, setGunAiming] = useState(false);
  const gunAimingRef = useRef(false);
  const combatAimRef = useRef<CombatAimRuntime>({ equipped: false, aiming: false });
  const gameCameraRef = useRef<THREE.Camera | null>(null);
  const lastShotAtRef = useRef(0);
  const [rangeShot, setRangeShot] = useState<{
    start: [number, number, number];
    end: [number, number, number];
    hit: boolean;
    at: number;
  } | null>(null);
  /** id→场景网格注册表：角色控制器向下打射线，摆放物表面可当落脚点 */
  const placedMeshMap = useRef(new Map<string, THREE.Object3D>());
  combatAimRef.current.equipped = gunEquipped;
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__endfieldRangeShot = rangeShot;
    if (rangeShot) (window as unknown as Record<string, unknown>).__endfieldLastShot = rangeShot;
    (window as unknown as Record<string, unknown>).__endfieldGun = { equipped: gunEquipped, aiming: gunAiming };
  }, [rangeShot, gunEquipped, gunAiming]);
  /** 装配电机运行态：key=assemblyId（旧存档用连通分组兜底 key），不进存档 */
  const assemblySimsRef = useRef(new Map<string, AssemblySim>());
  const [, setAssemblyMotionRev] = useState(0);
  const [critters, setCritters] = useState<PlacedItem[]>(() => Array.from({ length: 5 }, (_, i) => ({
    id: `farm-critter-${i}`, name: i < 3 ? "小鸡" : "小鸭", pickup: i < 3 ? "chicken" as const : "duck" as const,
    geometry: new THREE.SphereGeometry(i % 2 ? 0.52 : 0.46, 16, 12),
    position: [[-31, 15], [-28, 13], [-33, 12], [29, -4], [32, -2]][i] as [number, number], rotY: 0,
  })));
  useEffect(() => () => { critters.forEach((item) => item.geometry.dispose()); }, [critters]);
  const [stage, setStage] = useState<THREE.Object3D | null>(null);
  useEffect(() => {
    // 每次进入河湾小镇内建场景都自动召回小伴；移除/休眠只影响当前场景停留期间。
    if (stage?.userData.feudalworldBuiltin) {
      setCompanionEnabled(true);
      setCompanionSleeping(false);
    }
  }, [stage]);
  const [sceneName, setSceneName] = useState<string | null>(null);
  const sceneNameRef = useRef<string | null>(null);
  sceneNameRef.current = sceneName;
  const [sceneHasVegetation, setSceneHasVegetation] = useState(false);
  const [scenes, setScenes] = useState<SceneEntry[]>([]);
  const [sceneIndex, setSceneIndex] = useState(0);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [liftCallId, setLiftCallId] = useState<string | null>(null);
  const liftRecallFlag = useRef<string | null>(null); // 召回目标电梯 id（按钮/菜单触发，轮询消费）
  const [nearItemId, setNearItemId] = useState<string | null>(null);
  /** 框选多选中的物品 id 集（LT 命令栏的 拿起所选/删除所选/取消选择 用它） */
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  /** 命令栏当前高亮命令 */
  const [cmdIndex, setCmdIndex] = useState(0);
  const promptElRef = useRef<HTMLDivElement | null>(null);
  const nearLabelsRef = useRef<HTMLDivElement | null>(null);
  /** 世界点→屏幕像素投影（Canvas 里的 ProjectorBridge 注册；框选命中判定用） */
  const projectRef = useRef<((x: number, y: number, z: number) => { x: number; y: number; behind: boolean }) | null>(null);
  /** 框选：手柄准星位置 / 已定第一角 / 鼠标拖拽起点（屏幕 px） */
  const mqCursorRef = useRef({ x: 0, y: 0 });
  const mqAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const mqMouseRef = useRef<{ x: number; y: number } | null>(null);
  const mqCursorElRef = useRef<HTMLDivElement | null>(null);
  const mqRectElRef = useRef<HTMLDivElement | null>(null);
  const fEdgeRef = useRef(false);
  const escEdgeRef = useRef(false);
  const enterEdgeRef = useRef(false);
  const iEdgeRef = useRef(false);
  const qEdgeRef = useRef(false);
  const pgUpEdgeRef = useRef(false);
  const pgDnEdgeRef = useRef(false);
  const vEdgeRef = useRef(false);
  const commaEdgeRef = useRef(false);
  const periodEdgeRef = useRef(false);
  /** 方向键菜单导航（U/D/L/R，等价摇杆四向，按键重复即连续导航） */
  const arrowDirRef = useRef<"U" | "D" | "L" | "R" | null>(null);


  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const applyObject = useCallback((object: THREE.Object3D) => {
    object.traverse(node => {
      if (node instanceof THREE.Mesh) {
        node.receiveShadow = true;
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        node.castShadow = !materials.every(material => material.transparent);
      }
    });
    modelRef.current = object;
    const nextBounds = computeBounds(object);
    setModel(object);
    setBounds(nextBounds);
    setResetKey((k) => k + 1);
  }, []);

  /** 从画布摘下模型（不销毁：缓存里的对象热更新/重开页面后还能秒恢复） */
  const detachModel = useCallback(() => {
    motionRequestRef.current += 1;
    const helper = getSharedHelper() as unknown as MmdHelperLike;
    const skinned = modelRef.current ? skinnedMeshOf(modelRef.current) : null;
    if (skinned && helper.objects.has(skinned)) {
      helper.remove(skinned);
    }
    modelRef.current = null;
    setModel(null);
    setBounds(null);
    setLoadedMotion("");
    loadedMotionRef.current = "";
    loadedMotionMtimeRef.current = 0;
    setPlaying(false);
  }, []);

  /** 「清除」按钮：真正释放显存并清缓存 */
  const disposeModel = useCallback(() => {
    detachModel();
    evictPmxCache();
    evictClipCache();
  }, [detachModel]);

  /** 给当前模型加载 VMD 动作 */
  const loadMotion = useCallback(
    async (file: string, target?: THREE.Object3D, mtimeMs?: number) => {
      const candidate = target ?? modelRef.current;
      const mesh = candidate ? skinnedMeshOf(candidate) : null;
      if (!mesh?.isSkinnedMesh || !mesh.skeleton?.bones.length) {
        setStatus({
          kind: "error",
          message: candidate ? "当前角色没有可绑定的骨架；请导入带骨骼的 PMX 模型" : "请先加载模型，再加载动作",
        });
        return;
      }
      setStatus({ kind: "loading", message: `正在加载动作 ${file}…` });
      const requestId = ++motionRequestRef.current;
      try {
        const url = apiUrl(["motions", file]) + (mtimeMs ? `?v=${mtimeMs}` : "");
        const slot = motionSlotForFile(file) ?? "walk";
        const { clip, rig } = await loadVmdClipFromUrl(url, mesh);
        const clips = createLocomotionClips(mesh);
        clips[slot] = clip;
        const ik: LocomotionRuntime["ik"] = { [slot]: hasIkTracks(clip) };
        // 其余槽位自动补齐：专属 → 通用 → 标准身体，绑不上的槽留程序化动作兜底。
        const character = loadedModelPathRef.current.split("/").pop()?.replace(/\.[^.]+$/, "") ?? "";
        for (const other of ["idle", "walk", "run"] as const) {
          if (other === slot) continue;
          // 逐个候选尝试，绑不上就退下一个（通用件骨架常不兼容）
          for (const candidate of slotMotionCandidates(character, other, motionsRef.current)) {
            try {
              const loaded = await loadVmdClipFromUrl(
                apiUrl(["motions", candidate.file]) + `?v=${candidate.mtimeMs ?? 0}`,
                mesh,
              );
              clips[other] = loaded.clip;
              ik[other] = hasIkTracks(loaded.clip);
              break;
            } catch { /* Built-in FK motion remains available if every VMD fails to bind. */ }
          }
        }
        if (!mountedRef.current || requestId !== motionRequestRef.current || modelRef.current !== candidate) return;
        attachLocomotion(mesh, clips, ik);
        setLoadedMotion(file);
        loadedMotionRef.current = file;
        loadedMotionMtimeRef.current = mtimeMs ?? 0;
        setPlaying(false); // 默认不自动播放：静止=贴胸站姿，跑动自动播跑步动作
        const bindingSummary = `骨架匹配 ${rig.matchedBones.length}/${rig.matchedBones.length + rig.unmatchedBones.length}`;
        const rootSummary = rig.rootMotionSuppressed ? "，已抑制动作根位移" : "";
        const missingSummary = rig.unmatchedBones.length ? `，忽略 ${rig.unmatchedBones.length} 根不匹配骨骼` : "";
        setStatus({
          kind: "ready",
          fileName: file,
          message: `动作已就绪：${file}（${bindingSummary}${missingSummary}${rootSummary}；Shift 跑步 / 空格跳跃）`,
        });
      } catch (err) {
        if (!mountedRef.current || requestId !== motionRequestRef.current) return;
        setStatus({
          kind: "error",
          message: err instanceof Error ? err.message : "VMD 动作加载失败",
        });
      }
    },
    [getHelper],
  );

  /** 从模型库加载 PMX（整包文件走 /api/endfield/models/…） */
  const loadLibraryPmx = useCallback(
    async (pmxPath: string, wantMotionFile: string, wantMotionMtime?: number) => {
      setStatus({ kind: "loading", message: `正在加载模型 ${pmxPath}…` });
      try {
        if (pmxPath === LIGHTWEIGHT_CHARACTER) {
          const player = createVillagePlayer();
          detachModel();
          installLocomotion(player.root, new THREE.AnimationMixer(player.root), createLocomotionClips(player.root));
          applyObject(player.root);
          loadedModelPathRef.current = pmxPath;
          setStatus({ kind: "ready", fileName: "河湾旅人", message: "河湾旅人（轻量）：WASD 行走 / Shift 跑步 / 空格跳跃" });
          return;
        }
        if (pmxPath.toLowerCase().endsWith(".obj")) {
          const group = await loadObjFromUrl(apiUrl(["models", ...pmxPath.split("/")]));
          if (!mountedRef.current) return;
          detachModel();
          applyObject(group);
          loadedModelPathRef.current = pmxPath;
          setStatus({ kind: "ready", fileName: pmxPath, message: `已加载：${pmxPath}` });
          return;
        }
        const mesh = await loadPmxFromUrl(apiUrl(["models", ...pmxPath.split("/")]));
        if (!mountedRef.current) return;
        detachModel();
        const controlRoot = logicalRootForPmx(mesh, pmxPath);
        applyObject(controlRoot);
        loadedModelPathRef.current = pmxPath;
        attachLocomotion(mesh);
        setStatus({
          kind: "ready",
          fileName: pmxPath,
          message: `已加载：${pmxPath}`,
        });
        if (wantMotionFile) {
          await loadMotion(wantMotionFile, controlRoot, wantMotionMtime);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setStatus({
          kind: "error",
          message: err instanceof Error ? err.message : "PMX 模型加载失败",
        });
      }
    },
    [applyObject, detachModel, loadMotion],
  );

  /** 各浏览器共用的当前模型/场景。接口写在正在跑的 8787 上，打开的都是同一份空间。 */
  const fetchView = useCallback(async () => {
    try {
      const res = await fetch("/api/endfield/view");
      if (!res.ok) return null; // 失败必须返回 null：把「读不到」和「真的空」混为一谈会以空档覆盖存档
      const data = (await res.json()) as { model?: string; scene?: string; placed?: unknown; placedByScene?: unknown };
      const scene = data.scene ?? "";
      const legacyPlaced = Array.isArray(data.placed) ? data.placed : [];
      const placedByScene: Record<string, unknown[]> = {};
      if (data.placedByScene && typeof data.placedByScene === "object" && !Array.isArray(data.placedByScene)) {
        for (const [name, rows] of Object.entries(data.placedByScene)) {
          if (name && Array.isArray(rows)) placedByScene[name] = rows;
        }
      }
      // 旧版 view.json 只有一桶 placed：视作当时场景的物品，避免跨场景互相覆盖。
      if (scene && legacyPlaced.length && !placedByScene[scene]) placedByScene[scene] = legacyPlaced;
      return { model: data.model ?? "", scene, placed: legacyPlaced, placedByScene };
    } catch {
      return null;
    }
  }, []);

  const publishView = useCallback((patch: { model?: string; scene?: string; placed?: unknown[]; placedScene?: string }) => {
    void fetch("/api/endfield/view", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: JSON.stringify(patch),
    });
  }, []);

  /** 摆放物序列化（几何/贴图不存，按 source+key 重建；位置/朝向/悬空高/坡面定义带全） */
  const serializePlaced = useCallback((list: PlacedItem[]) =>
    list.map((item) => ({
      name: item.name,
      source: item.source ?? "part",
      ...(item.key != null ? { key: item.key } : {}),
      ...(item.projectPath ? { projectPath: item.projectPath } : {}),
      ...(item.ramp ? { ramp: item.ramp } : {}),
      ...(item.liftH ? { liftH: item.liftH } : {}),
      ...(item.boardW ? { boardW: item.boardW } : {}),
      ...(item.boardL ? { boardL: item.boardL } : {}),
      position: item.position,
      rotY: item.rotY,
      ...(item.posY ? { posY: item.posY } : {}),
      ...(item.pickup ? { pickup: item.pickup } : {}),
      ...(item.partIndex != null ? { partIndex: item.partIndex } : {}),
      ...(item.assemblyId ? { assemblyId: item.assemblyId } : {}),
      ...(item.partVis && Object.keys(item.partVis).length ? { partVis: item.partVis } : {}),
      ...(item.impacts?.length ? { impacts: item.impacts } : {}),
      ...(item.quadMount ? { quadMount: item.quadMount } : {}),
    })), []);

  /** 恢复时几何加载失败、没能重建的存档行——写回时原样带上，接口抖动不丢档（下次开页重试恢复） */
  const lostPlacedRowsRef = useRef<unknown[]>([]);

  /** 存档行 → 场景物品：几何按 source 重取；取不到的行随下次写回保留，不丢档 */
  const hydratePlacedRows = useCallback(async (rows: unknown[]) => restorePlacedInner(rows), []);
  const restorePlacedInner = async (rows: unknown[]): Promise<{ list: PlacedItem[]; lost: unknown[] }> => {
    // 并行恢复：几十件逐个 await 会拉出十几秒的白屏加载；同 key 经 dedupe 合并（装配体 N 件只拉一次工程）
    const pending = new Map<string, Promise<unknown>>();
    const dedupe = <T,>(key: string, fn: () => Promise<T>): Promise<T> => {
      let p = pending.get(key) as Promise<T> | undefined;
      if (!p) {
        p = fn().finally(() => pending.delete(key));
        pending.set(key, p as Promise<unknown>);
      }
      return p;
    };
    const results = await Promise.all(
      rows.map(async (raw, i) => {
        const row = raw as Partial<PlacedItem>;
        if (!row?.name || !Array.isArray(row.position) || row.position.length !== 2) return { items: [] as PlacedItem[] };
        try {
          // 小动物用球体几何本地重建，不走接口（接口抖一下小动物就没了）
          if (row.pickup === "chicken" || row.pickup === "duck") {
            return {
              items: [{
                id: `placed-restored-${i}`,
                name: String(row.name),
                source: "prop" as const,
                pickup: row.pickup,
                geometry: new THREE.SphereGeometry(row.pickup === "duck" ? 0.52 : 0.46, 16, 12),
                position: [Number(row.position[0]) || 0, Number(row.position[1]) || 0] as [number, number],
                rotY: Number(row.rotY) || 0,
                posY: 0,
              }],
            };
          }
          const source = row.source ?? "part";
          const key = row.key ?? "";
          const pos: [number, number] = [Number(row.position[0]) || 0, Number(row.position[1]) || 0];
          // 装配体件（partIndex）：从工程模型取对应子件几何重建
          if (source === "project" && Number.isInteger(row.partIndex)) {
            const part = (await dedupe(`proj:${key}`, () => loadFeudal3dProjectModel(key))).subParts[Number(row.partIndex)];
            if (!part) throw new Error("子件不存在");
            const partItem = partToPlacedItem(part, Number(row.partIndex), pos, 0, 0, "project", key, `restored-${i}`, typeof row.assemblyId === "string" ? row.assemblyId : undefined);
            partItem.position = pos;
            partItem.rotY = Number(row.rotY) || 0;
            partItem.posY = Number.isFinite(row.posY) ? Number(row.posY) : 0;
            return { items: [partItem] };
          }
          const geometry =
            source === "weapon" ? await dedupe(`w:${key}`, () => loadWeaponGeometry(key))
            : source === "prop" ? await dedupe(`p:${key}`, () => loadPropGeometry(key))
            : source === "project" ? await dedupe(`pg:${key}`, () => loadFeudal3dProjectGeometry(key))
            : source === "eng" ? await dedupe(`e:${key}:${Number.isFinite(row.liftH) ? row.liftH : 0}:${Number.isFinite(row.boardW) ? row.boardW : 0}x${Number.isFinite(row.boardL) ? row.boardL : 0}`,
                () => (key === "eng-elevator"
                  ? Promise.resolve(liftGeometry(Number(row.liftH) || ELEVATOR_SHAFT))
                  : key === "eng-platform"
                    ? Promise.resolve(platformGeometry(Number(row.boardW) || PLATFORM_W, Number(row.boardL) || PLATFORM_L))
                    : key === "eng-glass-platform"
                      ? Promise.resolve(glassPlatformGeometry(Number(row.boardW) || PLATFORM_W, Number(row.boardL) || PLATFORM_L))
                      : engItemGeometry(key)))
            : source === "lazy"
              ? await dedupe(`lz:${key}`, () => loadLazyGlbGeometry(key))
              : await dedupe(`i:${key}`, () => loadFeudal3dItemGeometry(key));
          const map = source === "weapon" ? await dedupe(`wm:${key}`, () => loadWeaponMap(key)) : source === "prop" ? await dedupe(`pm:${key}`, () => loadPropMap(key)) : null;
          if (source === "project") {
            // 旧档整体装配：恢复时直接拆成独立子件物品（隐藏件跳过）
            const { subParts } = await dedupe(`proj:${key}`, () => loadFeudal3dProjectModel(key));
            if (subParts.length) {
              const rot = Number(row.rotY) || 0;
              const posY = Number.isFinite(row.posY) ? Number(row.posY) : 0;
              const vis = row.partVis && typeof row.partVis === "object" ? (row.partVis as PlacedItem["partVis"]) : undefined;
              return {
                items: subParts
                  .map((part, j) => (vis?.[j]?.h ? null : partToPlacedItem(part, j, pos, posY, rot, "project", key, `restored-${i}-${j}`, typeof row.assemblyId === "string" ? row.assemblyId : `asm-restored-${i}`)))
                  .filter((it): it is PlacedItem => Boolean(it)),
              };
            }
          }
          return {
            items: [{
              id: `placed-restored-${i}`,
              name: String(row.name),
              source,
              key,
              projectPath: row.projectPath,
              ramp: row.ramp,
              liftH: Number.isFinite(row.liftH) ? Number(row.liftH) : undefined,
              boardW: Number.isFinite(row.boardW) ? Number(row.boardW) : undefined,
              boardL: Number.isFinite(row.boardL) ? Number(row.boardL) : undefined,
              geometry,
              map,
              partVis: row.partVis && typeof row.partVis === "object" ? row.partVis : undefined,
              impacts: cleanWallImpacts(row.impacts),
              quadMount: row.quadMount && Array.isArray(row.quadMount.localPosition) ? row.quadMount : undefined,
              position: pos,
              rotY: Number(row.rotY) || 0,
              posY: Number.isFinite(row.posY) ? Number(row.posY) : 0,
            }],
          };
        } catch {
          return { lost: raw }; // 恢复失败的行原样留在存档里
        }
      }),
    );
    // 防重：历史事故可能在存档留下完全相同的行，同 source+key+位置+高度+朝向的只留一份
    const seen = new Set<string>();
    const list = assignLegacyAssemblyIds(results.flatMap((r) => r.items ?? [])).filter((it) => {
      const sig = [it.source, it.key, it.name, it.position[0].toFixed(2), it.position[1].toFixed(2), (it.posY ?? 0).toFixed(2), (it.rotY ?? 0).toFixed(2), it.partIndex ?? -1].join("|");
      if (seen.has(sig)) return false;
      seen.add(sig);
      return true;
    });
    const lost = results.flatMap((r) => ("lost" in r ? [r.lost] : []));
    return { list, lost };
  };

  /** 摆放按场景分桶保存；current 桶水合完成前绝不动笔，避免空档/半成品盖掉存档 */
  const placedHydratedRef = useRef(false);
  const placedStoreReadyRef = useRef(false);
  const placedLoadingRef = useRef(false);
  const placedRowsBySceneRef = useRef<Record<string, unknown[]>>({});
  const placedCacheRef = useRef(new Map<string, PlacedItem[]>());
  const lostPlacedRowsBySceneRef = useRef<Record<string, unknown[]>>({});
  const placedEpochRef = useRef(0);

  const savePlacedNow = useCallback((scene = sceneNameRef.current) => {
    if (!scene || !placedHydratedRef.current) return;
    const items = placedItemsRef.current;
    // 恢复失败的存档行一并写回——只丢「这次重建不出来」的几何，不丢数据
    const rows = [...serializePlaced(items), ...lostPlacedRowsRef.current];
    placedRowsBySceneRef.current[scene] = rows;
    placedCacheRef.current.set(scene, items);
    lostPlacedRowsBySceneRef.current[scene] = lostPlacedRowsRef.current;
    publishView({ placed: rows, placedScene: scene });
  }, [publishView, serializePlaced]);

  /** 摆放变化即存（view.json 按 placedScene 分桶，800ms 去抖） */
  useEffect(() => {
    if (!placedHydratedRef.current) return;
    const timer = setTimeout(() => savePlacedNow(), 800);
    return () => clearTimeout(timer);
  }, [placedItems, sceneName, savePlacedNow]);

  /** 关页/热重载/重启 exe 前立刻兜底写一次；keepalive 让最后一笔能离开页面 */
  useEffect(() => {
    const flush = () => savePlacedNow();
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      flush();
    };
  }, [savePlacedNow]);

  /** 切场景前把旧场景物品封存并立刻写回，再恢复目标场景自己的一桶。
   * 恢复中的旧请求用 epoch 作废，快速来回切不会串场景。 */
  const transitionPlacedScene = useCallback((targetScene: string) => {
    const prevScene = sceneNameRef.current;
    if (prevScene === targetScene && placedHydratedRef.current) return;
    if (prevScene && prevScene !== targetScene) savePlacedNow(prevScene);
    const epoch = ++placedEpochRef.current;
    const switching = prevScene !== targetScene;
    placedHydratedRef.current = false;
    placedLoadingRef.current = false;
    lostPlacedRowsRef.current = [];
    if (switching) setPlacedItems([]);
    setSelectedItemId(null);
    setSelectedIds([]);
    setObjectTargetId(null);
    setObjectItemIds([]);

    if (!placedStoreReadyRef.current) return;
    const cached = placedCacheRef.current.get(targetScene);
    if (cached) {
      lostPlacedRowsRef.current = lostPlacedRowsBySceneRef.current[targetScene] ?? [];
      setPlacedItems(cached);
      placedHydratedRef.current = true;
      return;
    }
    const rows = placedRowsBySceneRef.current[targetScene] ?? [];
    if (!rows.length) {
      lostPlacedRowsBySceneRef.current[targetScene] = [];
      placedHydratedRef.current = true;
      return;
    }
    placedLoadingRef.current = true;
    void hydratePlacedRows(rows).then(({ list, lost }) => {
      placedCacheRef.current.set(targetScene, list);
      lostPlacedRowsBySceneRef.current[targetScene] = lost;
      if (!mountedRef.current || placedEpochRef.current !== epoch) return;
      placedLoadingRef.current = false;
      lostPlacedRowsRef.current = lost;
      // 恢复耗时期间用户可能已放了新东西：合并但按存档签名防重
      setPlacedItems((cur) => {
        if (!cur.length) return list;
        const sig = (it: PlacedItem) => [it.source, it.key, it.name, it.position[0].toFixed(2), it.position[1].toFixed(2), (it.posY ?? 0).toFixed(2), (it.rotY ?? 0).toFixed(2), it.partIndex ?? -1].join("|");
        const merged = [...cur];
        for (const item of list) {
          if (!merged.some((it) => sig(it) === sig(item))) merged.push(item);
        }
        return merged;
      });
      placedHydratedRef.current = true;
      setStatus({
        kind: "idle",
        message: `已恢复 ${list.length} 件摆放物${lost.length ? `，${lost.length} 件恢复失败（数据仍在）` : ""}`,
      });
    }).catch(() => {
      if (mountedRef.current && placedEpochRef.current === epoch) {
        placedLoadingRef.current = false;
        placedHydratedRef.current = true;
      }
    });
  }, [hydratePlacedRows, savePlacedNow]);

  /** 拉模型库与动作清单；清单有变化才更新下拉（页面保持打开，不重导模型） */
  const fetchLists = useCallback(async () => {
    try {
      const [modelsRes, motionsRes] = await Promise.all([
        fetch("/api/endfield/models"),
        fetch("/api/endfield/motions"),
      ]);
      const modelsData = (await modelsRes.json()) as { models?: ModelEntry[] };
      const motionsData = (await motionsRes.json()) as { motions?: MotionEntry[] };
      if (!mountedRef.current) return null;
      const models = [{ name: "河湾旅人（内置轻量）", pmxFiles: [LIGHTWEIGHT_CHARACTER], fileCount: 0 }, ...(modelsData.models ?? [])];
      const motions = motionsData.motions ?? [];
      const sig = JSON.stringify([models, motions]);
      if (listSigRef.current === sig) return null;
      listSigRef.current = sig;
      setModels(models);
      setMotions(motions);
      return { models, motions };
    } catch {
      return null;
    }
  }, []);

  const fetchSceneList = useCallback(async () => {
    const builtin: SceneEntry[] = [
      { name: VILLAGE_SCENE, files: [], kind: "builtin" },
      { name: GYM_SCENE, files: [], kind: "stairGym" },
    ];
    try {
      const res = await fetch("/api/endfield/scenes");
      if (!res.ok) throw new Error("Scene library unavailable");
      const data = (await res.json()) as { scenes?: SceneEntry[] };
      const names = new Set(builtin.map((scene) => scene.name));
      const list = [...builtin, ...(data.scenes ?? []).filter((scene) => !names.has(scene.name))];
      setScenes(list);
      return list;
    } catch {
      setScenes(builtin);
      return builtin;
    }
  }, []);

  const applyScene = useCallback(async (entry: SceneEntry) => {
    setStatus({ kind: "loading", message: `正在加载场景 ${entry.name}…` });
    // 开始加载河湾小镇就同步召回小伴，不等场景对象落地；重新点同一个场景也会触发。
    if (entry.kind === "builtin") {
      setCompanionEnabled(true);
      setCompanionSleeping(false);
    }
    try {
      const urls = entry.files.map(
        (file) => `/api/endfield/scenes/${file.split("/").map((part) => encodeURIComponent(part)).join("/")}`,
      );
      const glbUrl = urls.find((u) => /\.glb(?:$|\?)/i.test(u) || /\.gltf(?:$|\?)/i.test(u));
      const pmxUrl = urls.find((u) => /\.(pmx|pmd)(?:$|\?)/i.test(u));
      const objUrls = urls.filter((u) => /\.obj(?:$|\?)/i.test(u));
      const group = entry.kind === "builtin" ? createVillageWorld().group : entry.kind === "stairGym" ? createStairGymWorld().group : glbUrl
        ? await loadSceneFromGlbUrl(glbUrl, entry.scale ?? 12.5)
        : pmxUrl
          ? await loadSceneFromPmxUrl(pmxUrl)
          : await loadSceneFromFiles(objUrls);
      if (!mountedRef.current) {
        disposeObject3D(group);
        return;
      }
      transitionPlacedScene(entry.name);
      setStage((prev) => {
        if (prev) disposeObject3D(prev);
        return group;
      });
      setSceneName(entry.name);
      setSceneHasVegetation(Boolean(entry.hasVegetation));
      setResetKey((k) => k + 1);
      setStatus({ kind: "ready", fileName: entry.name, message: `场景已铺上：${entry.name}` });
    } catch (err) {
      if (!mountedRef.current) return;
      setStatus({
        kind: "error",
        message: err instanceof Error ? err.message : "场景加载失败",
      });
    }
  }, [transitionPlacedScene]);

  /** 启动：拉一次清单，自动加载共享的人物/场景（没有则取列表第一项） */
  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    (async () => {
      const [lists, sceneList, shared] = await Promise.all([fetchLists(), fetchSceneList(), fetchView()]);
      if (!mountedRef.current) return;
      if (!lists) {
        setStatus({ kind: "error", message: "模型库接口不可用（chat-proxy 8787）" });
        return;
      }
      const firstPmx = shared?.model || (lists.models[0]?.pmxFiles[0] ?? "");
      const preferredMotion = chooseMotionForModel(firstPmx, lists.motions);
      if (firstPmx) {
        setSelectedPmx(firstPmx);
        await loadLibraryPmx(firstPmx, preferredMotion?.file ?? "", preferredMotion?.mtimeMs);
      }
      // 先种下按场景分桶的存档，再铺场景——applyScene 会同时切到该场景自己的摆放桶
      if (shared) {
        placedRowsBySceneRef.current = { ...shared.placedByScene };
        placedStoreReadyRef.current = true;
      }
      const preferred =
        sceneList.find((s) => s.name === shared?.scene) ||
        sceneList[0];
      if (preferred) {
        const at = sceneList.findIndex((s) => s.name === preferred.name);
        setSceneIndex(at >= 0 ? at : 0);
        await applyScene(preferred);
      }
    })();
  }, [applyScene, fetchLists, fetchSceneList, fetchView, loadLibraryPmx]);

  // 轮询清单：往 motions/models/scenes 里新丢文件，几秒内出现在下拉里，页面不用刷新重导
  useEffect(() => {
    const timer = setInterval(
      async () => {
        const [lists, shared, sceneList] = await Promise.all([fetchLists(), fetchView(), fetchSceneList()]);
        if (!mountedRef.current) return;
        // 开页时接口抖动没读到存档：这里每 4s 补种分桶存档并重试水合；没访问过的场景也跟随服务端更新
        if (shared) {
          const firstRead = !placedStoreReadyRef.current;
          if (firstRead) placedStoreReadyRef.current = true;
          for (const [name, rows] of Object.entries(shared.placedByScene)) {
            if (firstRead || !placedCacheRef.current.has(name)) placedRowsBySceneRef.current[name] = rows;
          }
          if (!placedHydratedRef.current && !placedLoadingRef.current && sceneNameRef.current) {
            transitionPlacedScene(sceneNameRef.current);
          }
        }
        if (shared?.model && shared.model !== loadedModelPathRef.current) {
          setSelectedPmx(shared.model);
          const preferredMotion = chooseMotionForModel(shared.model, lists?.motions ?? motionsRef.current);
          await loadLibraryPmx(shared.model, preferredMotion?.file ?? "", preferredMotion?.mtimeMs);
          return;
        }
        if (shared?.scene && shared.scene !== sceneName) {
          const entry = sceneList.find((s) => s.name === shared.scene);
          if (entry) {
            const at = sceneList.findIndex((s) => s.name === entry.name);
            setSceneIndex(at >= 0 ? at : 0);
            await applyScene(entry);
            return;
          }
        }
        if (!lists) return;
        if (!modelRef.current && lists.models[0]?.pmxFiles[0]) {
          const pmx = lists.models[0].pmxFiles[0];
          setSelectedPmx(pmx);
          const preferredMotion = chooseMotionForModel(pmx, lists.motions);
          await loadLibraryPmx(pmx, preferredMotion?.file ?? "", preferredMotion?.mtimeMs);
        } else if (modelRef.current && !loadedMotionRef.current && loadedModelPathRef.current !== LIGHTWEIGHT_CHARACTER) {
          const preferredMotion = chooseMotionForModel(loadedModelPathRef.current, lists.motions);
          if (preferredMotion) await loadMotion(preferredMotion.file, undefined, preferredMotion.mtimeMs);
        } else if (modelRef.current && loadedMotionRef.current) {
          const cur = lists.motions.find((m) => m.file === loadedMotionRef.current);
          if (cur && (cur.mtimeMs ?? 0) !== loadedMotionMtimeRef.current) {
            await loadMotion(cur.file, undefined, cur.mtimeMs);
          }
        }
      },
      4000,
    );
    return () => clearInterval(timer);
  }, [applyScene, fetchLists, fetchSceneList, fetchView, loadLibraryPmx, loadMotion, sceneName, transitionPlacedScene]);

  const modelChoices = useMemo(
    () =>
      models.flatMap((entry) =>
        entry.pmxFiles.map((pmx) => ({
          path: pmx,
          label: entry.name === pmx ? entry.name : `${entry.name} · ${pmx.split("/").pop() ?? pmx}`,
        })),
      ),
    [models],
  );

  const pickModel = useCallback(
    (pmxPath: string) => {
      setSelectedPmx(pmxPath);
      publishView({ model: pmxPath });
      if (!pmxPath) return;
      const preferredMotion = chooseMotionForModel(pmxPath, motions);
      void loadLibraryPmx(pmxPath, preferredMotion?.file ?? "", preferredMotion?.mtimeMs);
    },
    [loadLibraryPmx, motions, publishView],
  );

  const pickScene = useCallback(
    (name: string) => {
      const entry = scenes.find((s) => s.name === name);
      if (!entry) return;
      publishView({ scene: name });
      void applyScene(entry);
    },
    [applyScene, publishView, scenes],
  );

  const pickMotion = useCallback(
    (file: string) => {
      void loadMotion(file, undefined, motions.find((m) => m.file === file)?.mtimeMs);
    },
    [loadMotion, motions],
  );

  const importFile = useCallback(
    async (file: File | undefined | null) => {
      if (!file) return;
      const kind = detectModelKind(file.name);
      if (kind === "pmx") {
        setStatus({
          kind: "error",
          message: `本地 PMX 请先放入 ${MODELS_DIR_HINT} 目录，再从菜单「人物」里加载`,
        });
        return;
      }
      if (!isSupportedModelFile(file.name)) {
        setStatus({
          kind: "error",
          message: `不支持「${file.name}」，请使用 .fbx / .glb / .gltf`,
        });
        return;
      }

      setStatus({ kind: "loading", message: `正在加载 ${file.name}…` });
      try {
        const loaded = await loadModelFromFile(file);
        if (!mountedRef.current) return;
        detachModel();
        applyObject(loaded);
        setStatus({
          kind: "ready",
          fileName: file.name,
          message: nextBoundsReady(loaded) ? `已加载：${file.name}` : `已加载：${file.name}（无法计算包围盒）`,
        });
      } catch (err) {
        setStatus({
          kind: "error",
          message: err instanceof Error ? err.message : "模型加载失败",
        });
      }
    },
    [applyObject, detachModel],
  );

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    void importFile(file);
  };

  const onMotionFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".vmd")) {
      setStatus({ kind: "error", message: "动作文件请使用 .vmd 格式" });
      return;
    }
    void (async () => {
      setStatus({ kind: "loading", message: `正在导入动作 ${file.name}…` });
      try {
        const res = await fetch(`/api/endfield/motions?name=${encodeURIComponent(file.name)}`, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: file,
        });
        const data = (await res.json()) as { file?: string; mtimeMs?: number; message?: string };
        if (!res.ok || !data.file) throw new Error(data.message || "动作导入失败");
        await fetchLists();
        if (modelRef.current) await loadMotion(data.file, undefined, data.mtimeMs);
        else setStatus({ kind: "ready", fileName: data.file, message: `动作已导入：${data.file}（在人物页选择角色后可应用）` });
      } catch (err) {
        setStatus({ kind: "error", message: err instanceof Error ? err.message : "动作导入失败" });
      }
    })();
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    void importFile(file);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!dragging) setDragging(true);
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragging(false);
  };

  // ---- 手柄：三杠键 开圆形菜单（物品栏 / 人物 / 场景）；三杠键+RS 开视角调节；Y/F 近距拾取；手持时 Y/F 放在面前；B=返回（键盘 I/V/F/Enter/Esc 兜底） ----
  const invStateRef = useRef({
    mode: "normal" as SpaceMode,
    page: 0,
    index: 0,
    focus: "grid" as "grid" | "cats",
    objectId: null as string | null,
    objectIndex: 0,
    objectStage: "actions" as "items" | "actions" | "parts" | "part" | "size" | "assembly" | "move",
    objectItemIds: [] as string[],
    objectPart: 0,
    objectAssemblyComponentId: undefined as string | null | undefined,
    wheel: 0,
    charCol: 0,
    charIndex: 0,
    sceneIndex: 0,
    held: null as HeldItem | null,
    placed: [] as PlacedItem[],
    view: false,
    viewIndex: 0,
    fp: false,
    contactSelected: false,
    contactIndex: 0,
    kaoyanOpen: false,
    f3dOpen: false,
    heldPosY: 0,
    heldOffset: [0, 0] as [number, number],
    heldRot: 0,
    selIds: [] as string[],
    selId: null as string | null,
    cmdIndex: 0,
  });
  invStateRef.current = {
    mode: itemMode,
    kaoyanOpen,
    f3dOpen: Boolean(f3dEdit),
    page: menuPage,
    index: menuIndex,
    focus: menuFocus,
    objectId: objectTargetId,
    objectIndex,
    objectStage,
    objectItemIds,
    objectPart,
    objectAssemblyComponentId,
    wheel: wheelIndex,
    charCol,
    charIndex,
    sceneIndex,
    held: heldItem,
    placed: placedItems,
    view: viewPanel,
    viewIndex,
    fp: firstPerson,
    contactSelected,
    contactIndex,
    heldPosY,
    heldOffset: [heldOffset[0], heldOffset[1]],
    heldRot,
    selIds: selectedIds,
    selId: selectedItemId,
    cmdIndex,
  };
  const modelChoicesRef = useRef(modelChoices);
  modelChoicesRef.current = modelChoices;
  const motionsRef = useRef(motions);
  motionsRef.current = motions;
  const scenesRef = useRef(scenes);
  scenesRef.current = scenes;
  const pickModelRef = useRef(pickModel);
  pickModelRef.current = pickModel;
  const pickMotionRef = useRef(pickMotion);
  pickMotionRef.current = pickMotion;
  const pickSceneRef = useRef(pickScene);
  pickSceneRef.current = pickScene;
  const shownItems = invCategory === "recent" ? recentItems : invCategory === "eng" ? engItemList() : invCategory === "lazy" ? lazyItems : f3dItems;
  /** 已放置工程物品的可行走坡面（世界坐标），交给角色控制器当地面走 */
  const itemRamps: WorldRamp[] = placedItems.flatMap((item) =>
    item.ramp
      ? [{ ...item.ramp, cx: item.position[0], cz: item.position[1], baseY: item.posY ?? 0, yaw: item.rotY + item.ramp.yaw }]
      : [],
  );
  const itemRampsRef = useRef<WorldRamp[]>([]);
  itemRampsRef.current = itemRamps; // 电梯行驶中直接改 baseY，坡面支撑跟着网格走（posY 提交滞后）
  const menuPages = Math.max(1, Math.ceil(shownItems.length / INV_PER_PAGE));
  const f3dItemsRef = useRef<Feudal3dItem[]>([]);
  f3dItemsRef.current = shownItems;
  const menuPagesRef = useRef(1);
  menuPagesRef.current = menuPages;

  /** 从物品栏把一件物品拿在手上（旧的先放回脚边） */
    const lazyFrameRef = useRef<HTMLIFrameElement | null>(null);

  /** 懒石3D 取几何：先查服务端 GLB 缓存；没有就挂隐藏 iframe 抓查看器 WebGL 缓冲导出（约1分钟），导完写缓存 */
  const grabLazyGeometry = useCallback(async (pid: string, name: string) => {
    const api = getChatProxyDefaultOrigin();
    const cached = await fetch(`${api}/api/endfield/lazy-glb?id=${encodeURIComponent(pid)}`).catch(() => null);
    if (cached?.ok) return parseLazyGlb(await cached.arrayBuffer());
    setStatus({ kind: "loading", message: `提取懒石模型「${name}」（约1分钟）…` });
    const detail = await fetch(`${api}/api/lazy3d-detail?id=${encodeURIComponent(pid)}`).then((r) => r.json());
    const view3d = String(detail?.view3d || "");
    if (!view3d) throw new Error("该项目没有 3D 预览");
    const glb = await new Promise<ArrayBuffer>((resolve, reject) => {
      const cleanup = () => {
        window.clearTimeout(timer);
        window.removeEventListener("message", onMsg);
        lazyFrameRef.current?.remove();
        lazyFrameRef.current = null;
      };
      const timer = window.setTimeout(() => { cleanup(); reject(new Error("懒石提取超时（4分钟）")); }, 240000);
      const onMsg = (e: MessageEvent) => {
        const d = e.data as { type?: string; glb?: ArrayBuffer; error?: string } | undefined;
        if (!d || d.type !== "lzcap") return;
        if (d.glb) { cleanup(); resolve(d.glb); }
        else if (d.error) { cleanup(); reject(new Error(d.error)); }
      };
      window.addEventListener("message", onMsg);
      const f = document.createElement("iframe");
      // 不能甩到视口外：Chrome 对屏外 iframe 会停渲染，查看器永远不 draw；缩到角落近隐形即可
      f.style.cssText = "position:fixed;right:0;bottom:0;width:64px;height:48px;border:0;opacity:0.03;pointer-events:none;";
      f.src = `${view3d}#lzcap`;
      document.body.appendChild(f);
      lazyFrameRef.current = f;
    });
    // 缓存留档：下次直接读，摆放恢复也靠它
    void fetch(`${api}/api/endfield/lazy-glb?id=${encodeURIComponent(pid)}`, { method: "POST", body: glb.slice(0) }).catch(() => {});
    return parseLazyGlb(glb);
  }, []);

  const takeItemInHand = useCallback(async (item: Feudal3dItem) => {
    setStatus({ kind: "loading", message: `正在取出 ${item.name}…` });
    try {
      const geometry =
        item.source === "weapon"
          ? await loadWeaponGeometry(item.key)
          : item.source === "prop"
            ? await loadPropGeometry(item.key)
            : item.source === "project"
              ? await loadFeudal3dProjectGeometry(item.key)
              : item.source === "eng"
                ? item.key === "eng-elevator"
                  ? await liftGeometry(ELEVATOR_SHAFT)
                  : await engItemGeometry(item.key)
                : item.source === "lazy"
                  ? await grabLazyGeometry(item.key.replace(/^lz-/, ""), item.name)
                  : await loadFeudal3dItemGeometry(item.key);
      const subParts = item.source === "project" ? (await loadFeudal3dProjectModel(item.key)).subParts : undefined;
      const map =
        item.source === "weapon" ? await loadWeaponMap(item.key) : item.source === "prop" ? await loadPropMap(item.key) : null;
      if (!mountedRef.current) return;
      const old = invStateRef.current.held;
      const mesh = modelRef.current;
      if (old && mesh) {
        const anchor = dropPose(mesh, invStateRef.current.heldOffset, invStateRef.current.heldRot, old.key);
        setPlacedItems((list) => [...list, ...dropHeldItems(old, anchor, invStateRef.current.heldPosY, Date.now(), list)]);
      }
      // 斜坡类默认基准高 = 脚下支撑面 − 坡底：站在平台边取梯子/平台，落地自动齐平
      const footY = mesh?.position.y ?? 0;
      // 驾驶台是四足召唤入口：默认跟角色脚底同高，站在平台/地形上不会落到 0 面。
      const posY = item.ramp ? Math.max(0, Math.round(footY - item.ramp.h0)) : item.key === DRIVING_SEAT_KEY ? Math.max(0, Math.round(footY)) : 0;
      setHeldPosY(posY);
      setHeldOffset([0, 0]);
      setHeldRot(0);
      if (combatAimRef.current.equipped) {
        setGunEquipped(false);
        combatAimRef.current.aiming = false;
        gunAimingRef.current = false;
        setGunAiming(false);
      }
      setHeldItem({
        name: item.name,
        geometry,
        map,
        source: item.source ?? "part",
        key: item.key,
        projectPath: item.projectPath,
        ramp: item.ramp,
        liftH: item.key === "eng-elevator" ? ELEVATOR_SHAFT : undefined,
        boardW: item.key === "eng-platform" || item.key === "eng-glass-platform" ? PLATFORM_W : undefined,
        boardL: item.key === "eng-platform" || item.key === "eng-glass-platform" ? PLATFORM_L : undefined,
        subParts: subParts?.length ? subParts : undefined,
      });
      const liftHint = item.key === "eng-elevator" ? ` · LB/RB 拉高井段 ${ELEVATOR_SHAFT}` : " · LB/RB 旋转";
      setStatus({ kind: "ready", fileName: item.name, message: `手持：${item.name}（Y/F 放下 · 移动=挪落点 · 十字键上下调高度 ${posY}${liftHint}）` });
    } catch (err) {
      if (!mountedRef.current) return;
      setStatus({
        kind: "error",
        message: err instanceof Error ? err.message : "物品加载失败",
      });
    }
  }, [grabLazyGeometry]);
  const takeRef = useRef(takeItemInHand);
  takeRef.current = takeItemInHand;

  /** 物品栏选中分发：懒石翻页行和训练枪先拦截，其他照旧上手摆放 */
  const pickInvItem = useCallback((item: Feudal3dItem) => {
    if (item.key === "lznav-next") { setLazyPage((p) => p + 1); setMenuIndex(0); return; }
    if (item.key === "lznav-prev") { setLazyPage((p) => Math.max(1, p - 1)); setMenuIndex(0); return; }
    if (item.key === RANGE_GUN_KEY) {
      // 枪是装备不是摆件：上手里的东西先放回脚边，再切装备态；再选一次收起枪
      if (gunEquipped) {
        setGunEquipped(false);
        combatAimRef.current.aiming = false;
        gunAimingRef.current = false;
        setGunAiming(false);
        setStatus({ kind: "idle", message: "已收起训练手枪" });
      } else {
        const old = invStateRef.current.held;
        const mesh = modelRef.current;
        if (old && mesh) {
          const anchor = dropPose(mesh, invStateRef.current.heldOffset, invStateRef.current.heldRot, old.key);
          setPlacedItems((list) => [...list, ...dropHeldItems(old, anchor, invStateRef.current.heldPosY, Date.now(), list)]);
          setHeldItem(null);
          setHeldOffset([0, 0]);
          setHeldRot(0);
          setHeldPosY(0);
        }
        setGunEquipped(true);
        setStatus({ kind: "ready", fileName: item.name, message: "已装备训练手枪：LT 瞄准 · RT 射击（物品栏再选一次收起）" });
      }
      setItemMode("normal");
      return;
    }
    setItemMode("normal");
    void takeItemInHand(item);
  }, [gunEquipped, takeItemInHand]);
  const pickInvRef = useRef(pickInvItem);
  pickInvRef.current = pickInvItem;

  /** RT 开火：准星射线决定命中点；视觉曳光从枪口连到同一个点，保证枪管/弹道/命中不脱节。 */
  const fireRangeShot = useCallback(() => {
    if (!combatAimRef.current.equipped) return;
    const camera = gameCameraRef.current;
    if (!camera) return;
    const now = performance.now();
    if (now - lastShotAtRef.current < 170) return;
    lastShotAtRef.current = now;

    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
    raycaster.far = 110;
    const entries = [...placedMeshMap.current.entries()].filter(([, obj]) => obj.parent !== null);
    const roots = entries.map(([, obj]) => obj);
    const hits = roots.length ? raycaster.intersectObjects(roots, true) : [];
    let firstHit: THREE.Intersection | null = null;
    let hitTarget: PlacedItem | null = null;
    let hitWall: PlacedItem | null = null;
    let hitRoot: THREE.Object3D | null = null;
    for (const hit of hits) {
      // 弹孔贴片只是记录，不应该变成下一发子弹的实体遮挡物。
      if (hit.object.userData.impactMark) continue;
      let obj: THREE.Object3D | null = hit.object;
      let owner: [string, THREE.Object3D] | null = null;
      while (obj && !owner) {
        owner = entries.find(([, root]) => root === obj) ?? null;
        obj = obj.parent;
      }
      if (!owner) continue;
      firstHit = hit;
      const placed = placedItemsRef.current.find((it) => it.id === owner[0]);
      if (placed?.key === RANGE_TARGET_KEY) hitTarget = placed;
      if (placed?.key === RANGE_WALL_KEY) hitWall = placed;
      hitRoot = owner[1];
      break; // 第一处实体命中就是弹道终点（被别的东西挡住也算挡住）
    }
    const muzzle = combatAimRef.current.muzzle;
    const origin = muzzle ? muzzle.clone() : raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, 0.75);
    const end = firstHit
      ? firstHit.point.clone()
      : raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, 90);
    const at = now;
    setRangeShot({ start: [origin.x, origin.y, origin.z], end: [end.x, end.y, end.z], hit: Boolean(hitTarget || hitWall), at });
    window.setTimeout(() => {
      setRangeShot((cur) => (cur?.at === at ? null : cur));
    }, 240);
    if (hitTarget && hitRoot) {
      const st = (hitRoot.userData.targetState ??= { swing: 0, flash: 0 }) as { swing: number; flash: number };
      st.swing = 1;
      st.flash = 1;
      setStatus({ kind: "ready", fileName: hitTarget.name, message: `命中：${hitTarget.name}` });
    } else if (hitWall && hitRoot && firstHit) {
      const localPoint = hitRoot.worldToLocal(firstHit.point.clone());
      const rootQuatInv = hitRoot.getWorldQuaternion(new THREE.Quaternion()).invert();
      const localNormal = firstHit.face
        ? firstHit.face.normal.clone().transformDirection(firstHit.object.matrixWorld).applyQuaternion(rootQuatInv).normalize()
        : new THREE.Vector3(0, 0, 1);
      if (localNormal.lengthSq() < 1e-6) localNormal.set(0, 0, 1);
      localPoint.addScaledVector(localNormal, 0.075);
      const impact: WallImpact = {
        x: localPoint.x,
        y: localPoint.y,
        z: localPoint.z,
        nx: localNormal.x,
        ny: localNormal.y,
        nz: localNormal.z,
        at,
      };
      const count = (hitWall.impacts?.length ?? 0) + 1;
      setPlacedItems((list) => list.map((row) => row.id === hitWall.id
        ? { ...row, impacts: [...(row.impacts ?? []), impact].slice(-64) }
        : row));
      setStatus({
        kind: "ready",
        fileName: hitWall.name,
        message: `弹痕 #${count}：x ${impact.x.toFixed(1)} · y ${impact.y.toFixed(1)} · z ${impact.z.toFixed(1)}`,
      });
    }
  }, []);
  const fireRangeShotRef = useRef(fireRangeShot);
  fireRangeShotRef.current = fireRangeShot;

  const pickupPlaced = useCallback((item: PlacedItem) => {
    setPlacedItems((list) => list.filter((row) => row.id !== item.id));
    if (combatAimRef.current.equipped) {
      setGunEquipped(false);
      combatAimRef.current.aiming = false;
      gunAimingRef.current = false;
      setGunAiming(false);
    }
    setHeldItem({
      name: item.name,
      geometry: item.geometry,
      map: item.map,
      source: item.source,
      key: item.key,
      projectPath: item.projectPath,
      ramp: item.ramp,
      liftH: item.liftH,
      boardW: item.boardW,
      boardL: item.boardL,
      subParts: item.subParts,
      partVis: item.partVis,
      partIndex: item.partIndex,
      partKey: item.partKey,
      assemblyId: item.assemblyId,
      componentId: item.componentId,
      assembly: item.assembly,
      geomOffset: item.geomOffset,
      impacts: item.impacts,
      from: [item],
    });
    setHeldPosY(item.posY ?? 0);
    setHeldOffset([0, 0]);
    // 拾起来的东西保持原朝向：heldRot = 原 rotY − 当前角色朝向，放回去还是原来的角度
    setHeldRot(item.rotY - (modelRef.current?.rotation.y ?? 0));
    setObjectTargetId(null);
    setItemMode("normal");
    const liftHint = item.key === "eng-elevator" ? ` · LB/RB 拉高井段 ${item.liftH ?? ELEVATOR_SHAFT}` : " · LB/RB 旋转";
    setStatus({ kind: "ready", fileName: item.name, message: `手持：${item.name}（Y/F 放下 · 移动=挪落点 · 十字键上下调高度 ${item.posY ?? 0}${liftHint}）` });
  }, []);

  /** partKey/partName：装配体里单个子件的编辑——装配页聚焦该零件 */
  const editPlaced = useCallback(async (item: PlacedItem, partKey?: string, partName?: string) => {
    const path = item.source === "project" ? item.key : item.projectPath;
    if (!path) return;
    setStatus({ kind: "loading", message: `正在打开 ${item.name}…` });
    try {
      const text = await readFeudal3dProjectText(path);
      const snapshot = JSON.parse(text) as {
        parts?: Record<string, { nativeBodies?: unknown[]; sheet?: unknown }>;
        sourcePath?: string;
        capturedAt?: string;
      };
      const focusKey = partKey ?? (item.source === "part" ? item.key : undefined);
      const row = focusKey ? snapshot.parts?.[focusKey] : undefined;
      const part = focusKey
        ? row && (row.nativeBodies?.length || row.sheet)
          ? {
              name: partName ?? item.name,
              features: [] as [],
              nativeBodies: row.nativeBodies,
              sheet: row.sheet,
              partKey: focusKey,
              sourcePath: snapshot.sourcePath,
              capturedAt: snapshot.capturedAt,
            }
          : { name: partName ?? item.name, features: [] as [], partKey: focusKey }
        : undefined;
      setF3dEdit({ name: item.name, req: { path, snapshot, part } });
      setObjectTargetId(null);
      setItemMode("normal");
      setStatus({ kind: "ready", fileName: item.name, message: `装配页编辑中：${item.name}（右上角 ✕ 或 Esc 返回）` });
    } catch (err) {
      setStatus({
        kind: "error",
        message: err instanceof Error ? err.message : "打开 Feudal3D 失败",
      });
    }
  }, []);
  const pickupPlacedRef = useRef(pickupPlaced);
  pickupPlacedRef.current = pickupPlaced;
  const editPlacedRef = useRef(editPlaced);
  editPlacedRef.current = editPlaced;

  /** 当前选中子件所属的装配运行信息（同组零件共享一个求解器）。 */
  const assemblyInfoFor = (target: PlacedItem) => {
    const group = assemblyGroupOf(target, placedItemsRef.current);
    const data = target.assembly ?? group.find((it) => it.assembly)?.assembly;
    return { group, data, key: assemblyRuntimeKey(target, placedItemsRef.current) };
  };

  const ensureAssemblySim = (target: PlacedItem) => {
    const info = assemblyInfoFor(target);
    if (!info.data) return null;
    let sim = assemblySimsRef.current.get(info.key);
    if (!sim) {
      sim = createAssemblySim(info.data);
      assemblySimsRef.current.set(info.key, sim);
    }
    return { ...info, sim };
  };

  /** 切换一组电机的启停：已经在跑就摘掉这组，没跑就并入运行集合；全部电机一起跑时用 null 表示。 */
  const toggleAssemblyMotors = (target: PlacedItem, motors: AssemblyMotor[]) => {
    const row = ensureAssemblySim(target);
    if (!row?.data || !motors.length) {
      setStatus({ kind: "idle", message: "这个零件没有可启动的电机" });
      return;
    }
    const { sim, data, key } = row;
    const allIds = new Set(data.motors.map((m) => m.id));
    const active = new Set(sim.playing ? (sim.running ? [...sim.running] : [...allIds]) : []);
    const ids = motors.map((m) => m.id);
    const allOn = ids.every((id) => active.has(id)) && (sim.playing || active.size > 0);
    if (allOn) ids.forEach((id) => active.delete(id));
    else ids.forEach((id) => active.add(id));
    sim.running = active.size === allIds.size ? null : active;
    sim.playing = active.size > 0;
    assemblySimsRef.current.set(key, sim);
    setAssemblyMotionRev((v) => v + 1);
    const names = motors.map((m) => m.name || m.id).join("、");
    setStatus({
      kind: "idle",
      message: allOn ? `已停止动作：${names}` : `已启动动作：${names}${motorSpeedText(motors)}`,
    });
  };

  const resetAssemblyMotion = (target: PlacedItem) => {
    const row = ensureAssemblySim(target);
    if (!row) return;
    assemblySimsRef.current.set(row.key, createAssemblySim(row.sim.base));
    setAssemblyMotionRev((v) => v + 1);
    setStatus({ kind: "idle", message: "装配动作已复位" });
  };

  /** 当前父级作用域里的已放置零件：真子装配只含其后代；顶层父级是整组装配。 */
  const assemblyParentItems = (target: PlacedItem, asm = assemblyInfoFor(target), scopeComponentId?: string | null) => {
    const scopeIds = assemblyParentScopeComponentIds(asm.data, target, scopeComponentId);
    const scoped = scopeIds
      ? asm.group.filter((it) => it.componentId && scopeIds.has(it.componentId))
      : asm.group;
    return scoped.length ? scoped : asm.group;
  };

  /** 删除当前父级作用域：真子装配只删其后代零件；顶层父级则删除整组装配。 */
  const deleteAssemblyParent = (target: PlacedItem, scopeComponentId?: string | null) => {
    const asm = assemblyInfoFor(target);
    const victims = assemblyParentItems(target, asm, scopeComponentId);
    const ids = new Set(victims.map((it) => it.id));
    const label = assemblyScopeLabel(asm.data, target, scopeComponentId);
    assemblySimsRef.current.delete(asm.key);
    setPlacedItems((list) => list.filter((it) => !ids.has(it.id)));
    setObjectTargetId(null);
    setItemMode("normal");
    setAssemblyMotionRev((v) => v + 1);
    setStatus({ kind: "idle", message: `已删除父级：${label}（${victims.length} 个零件）` });
  };

  /** 对象菜单当前阶段的行定义（手柄轮询和鼠标点击共用同一份） */
  const objectMenuRows = (): { id: string; label: string; run: () => void }[] => {
    const st = invStateRef.current;
    if (st.objectStage === "items") {
      return st.objectItemIds
        .map((id) => st.placed.find((it) => it.id === id))
        .filter((it): it is PlacedItem => Boolean(it))
        .map((it) => ({
          id: `item-${it.id}`,
          label: it.name,
          run: () => {
            setObjectTargetId(it.id);
            setObjectStage("actions");
            setObjectIndex(0);
            setObjectPart(0);
          },
        }));
    }
    if (st.objectId === QUAD_OBJECT_ID) {
      const seat = mountedQuadSeat(st.placed);
      if (!seat) return [];
      const close = () => {
        setObjectTargetId(null);
        setItemMode("normal");
      };
      return [
        {
          id: "drive",
          label: "驾驶",
          run: () => {
            const chair = placedMeshMap.current.get(seat.id);
            if (setQuadSeatMode(true, chair, seat.id)) {
              close();
              setStatus({ kind: "idle", message: "已坐上驾驶台：WASD/左摇杆驾驶四足，R/手柄 B 下车" });
            } else {
              setStatus({ kind: "error", message: "现在不能坐上驾驶台" });
            }
          },
        },
        {
          id: "pickup",
          label: "拿起",
          run: () => {
            if (quadControl.pickupEntity()) {
              close();
              setStatus({ kind: "idle", message: "已拿起四足机器人：Y/F 放下 · B/Esc 取消" });
            } else {
              setStatus({ kind: "error", message: "现在不能拿起四足机器人" });
            }
          },
        },
        {
          id: "delete",
          label: "删除",
          run: () => {
            if (!quadControl.removeEntity()) {
              setStatus({ kind: "error", message: "四足机器人已经移除" });
              return;
            }
            const seatIds = new Set(st.placed.filter((it) => it.key === DRIVING_SEAT_KEY && it.quadMount).map((it) => it.id));
            if (seatIds.size) setPlacedItems((list) => list.filter((it) => !seatIds.has(it.id)));
            close();
            setStatus({ kind: "idle", message: "已删除四足机器人和驾驶台（四足面板「复位仿真」可恢复机器人）" });
          },
        },
        {
          id: "delete-seat",
          label: "删除驾驶台",
          run: () => {
            setPlacedItems((list) => list.filter((it) => it.id !== seat.id));
            close();
            setStatus({ kind: "idle", message: "已删除驾驶台" });
          },
        },
      ];
    }
    const target = st.placed.find((it) => it.id === st.objectId);
    if (!target) return [];
    if (st.objectStage === "actions") {
      const asm = assemblyInfoFor(target);
      const sim = asm.data ? assemblySimsRef.current.get(asm.key) : undefined;
      const ownMotors = motorsForComponent(asm.data, target.componentId);
      const motorOn = (motors: AssemblyMotor[]) => motors.length > 0 && motors.every((m) => sim?.playing && (!sim.running || sim.running.has(m.id)));
      const allMotors = asm.data?.motors ?? [];
      return [
        ...(target.key === DRIVING_SEAT_KEY && target.quadMount
          ? [{
            id: "sit",
            label: "坐上驾驶台",
            run: () => {
              const chair = placedMeshMap.current.get(target.id);
              if (setQuadSeatMode(true, chair, target.id)) {
                setObjectTargetId(null);
                setItemMode("normal");
                setStatus({ kind: "idle", message: "已坐上驾驶台：WASD/左摇杆驾驶四足，R/手柄 B 下车" });
              } else {
                setStatus({ kind: "error", message: "驾驶台还没有吸附到四足机器人" });
              }
            },
          }]
          : []),
        { id: "pickup", label: "拿起", run: () => pickupPlacedRef.current(target) },
        ...(ownMotors.length
          ? [{
            id: "motion",
            label: `${motorOn(ownMotors) ? "停止动作" : "启动动作"}（${ownMotors.map((m) => m.name || m.id).join("、")}）`,
            run: () => toggleAssemblyMotors(target, ownMotors),
          }]
          : []),
        ...(target.partIndex != null
          ? [{
            id: "parent",
            label: `选中父级：${assemblyScopeLabel(asm.data, target)}（零件 ${assemblyParentItems(target, asm).length}）`,
            run: () => {
              setObjectAssemblyComponentId(assemblyParentScopeId(asm.data, target));
              setObjectStage("assembly");
              setObjectIndex(0);
            },
          }]
          : []),
        ...(target.partIndex == null && allMotors.length
          ? [{
            id: "assembly-motion",
            label: `${motorOn(allMotors) ? "停止装配动作" : "启动装配动作"}（${allMotors.length}）`,
            run: () => toggleAssemblyMotors(target, allMotors),
          }]
          : []),
        {
          id: "del",
          label: "删除",
          run: () => {
            setPlacedItems((list) => list.filter((it) => it.id !== target.id));
            setObjectTargetId(null);
            setItemMode("normal");
            setStatus({ kind: "idle", message: `已删除：${target.name}` });
          },
        },
        ...(target.partIndex != null && target.partKey
          ? [{ id: "edit-part", label: "在 Feudal3D 中编辑此零件", run: () => void editPlacedRef.current(target, target.partKey, target.name) }]
          : []),
        ...(canEditInFeudal3d(target)
          ? [{ id: "edit", label: target.partIndex != null ? "在 Feudal3D 中编辑整个装配体" : "在 Feudal3D 中编辑", run: () => void editPlacedRef.current(target) }]
          : []),
        ...(target.subParts?.length
          ? [{ id: "parts", label: `零件（${target.subParts.length}）`, run: () => { setObjectStage("parts"); setObjectIndex(0); } }]
          : []),
        ...(target.key === "eng-platform" || target.key === "eng-glass-platform"
          ? [{ id: "size", label: `修改长宽（${target.boardL ?? PLATFORM_L}×${target.boardW ?? PLATFORM_W}）`, run: () => { setObjectStage("size"); setObjectIndex(0); } }]
          : []),
        ...(target.key === "eng-elevator"
          ? [{ id: "recall", label: "降到我位置", run: () => { liftRecallFlag.current = target.id; setItemMode("normal"); } }]
          : []),
      ];
    }
    if (st.objectStage === "assembly") {
      const asm = assemblyInfoFor(target);
      const data = asm.data;
      const scopeId = assemblyParentScopeId(data, target, st.objectAssemblyComponentId);
      const motors = motorsForParentScope(data, target, scopeId);
      const sim = data ? assemblySimsRef.current.get(asm.key) : undefined;
      const oneOn = (motor: AssemblyMotor) => Boolean(sim?.playing && (!sim.running || sim.running.has(motor.id)));
      const allOn = motors.length > 0 && motors.every(oneOn);
      const parentItems = assemblyParentItems(target, asm, scopeId);
      const scopeComponent = scopeId ? assemblyComponent(data, scopeId) : undefined;
      const upperId = scopeComponent?.parentId || null;
      const upperItems = scopeComponent ? assemblyParentItems(target, asm, upperId) : [];
      const upperComponent = upperId ? assemblyComponent(data, upperId) : undefined;
      const upperLabel = upperComponent?.name ?? assemblyDisplayName(target.key);
      return [
        ...(scopeComponent
          ? [{
            id: "asm-up",
            label: `选中父级的父级：${upperLabel}（零件 ${upperItems.length}）`,
            run: () => { setObjectAssemblyComponentId(upperId); setObjectIndex(0); },
          }]
          : []),
        ...(motors.length
          ? [
            {
              id: "asm-all",
              label: `${allOn ? "停止父级动作" : "启动父级动作"}（${motors.length} 个电机）`,
              run: () => toggleAssemblyMotors(target, motors),
            },
            ...motors.map((motor) => ({
              id: `asm-motor-${motor.id}`,
              label: `${oneOn(motor) ? "停止" : "启动"}：${motor.name || motor.id}${motorSpeedText([motor])}`,
              run: () => toggleAssemblyMotors(target, [motor]),
            })),
            { id: "asm-reset", label: "复位动作", run: () => resetAssemblyMotion(target) },
          ]
          : []),
        {
          id: "asm-move",
          label: `移动父级（${parentItems.length} 个零件）`,
          run: () => { setObjectStage("move"); setObjectIndex(0); },
        },
        {
          id: "asm-delete",
          label: `删除父级（${parentItems.length} 个零件）`,
          run: () => deleteAssemblyParent(target, scopeId),
        },
        { id: "asm-back", label: "返回零件", run: () => { setObjectStage("actions"); setObjectIndex(0); } },
      ];
    }
    if (st.objectStage === "move") {
      // 整组移动父级作用域：方向相对镜头（前移=朝镜头看的方向），按住连移；升高/降低走菜单行
      const asm = assemblyInfoFor(target);
      const ids = new Set(assemblyParentItems(target, asm, st.objectAssemblyComponentId).map((it) => it.id));
      const step = 1;
      const shift = (dx: number, dz: number, dy: number) => {
        setPlacedItems((list) =>
          list.map((it) =>
            ids.has(it.id)
              ? { ...it, position: [it.position[0] + dx, it.position[1] + dz] as [number, number], posY: Math.max(0, (it.posY ?? 0) + dy) }
              : it,
          ),
        );
      };
      const fx = camForwardXZ.x;
      const fz = camForwardXZ.z;
      // 右 = forward × up 的 XZ 分量（与 CharacterController 的 right 一致）
      const rx = -fz;
      const rz = fx;
      return [
        { id: "mv-f", label: "前移（镜头方向）", run: () => shift(fx * step, fz * step, 0) },
        { id: "mv-b", label: "后移（镜头方向）", run: () => shift(-fx * step, -fz * step, 0) },
        { id: "mv-l", label: "左移（镜头方向）", run: () => shift(-rx * step, -rz * step, 0) },
        { id: "mv-r", label: "右移（镜头方向）", run: () => shift(rx * step, rz * step, 0) },
        { id: "mv-up", label: "升高", run: () => shift(0, 0, step) },
        { id: "mv-down", label: "降低", run: () => shift(0, 0, -step) },
        { id: "mv-done", label: "完成移动", run: () => { setObjectStage("assembly"); setObjectIndex(0); } },
      ];
    }
    if (st.objectStage === "size") {
      // 平台改脚印：几何+坡面跟着长宽重建，台面上的人和物不受影响
      const rebuild = target.key === "eng-glass-platform" ? glassPlatformGeometry : platformGeometry;
      const resize = (dl: number, dw: number) => {
        setPlacedItems((list) =>
          list.map((it) => {
            if (it.id !== target.id) return it;
            const l = Math.max(8, Math.min(200, Math.round((it.boardL ?? PLATFORM_L) + dl)));
            const w = Math.max(8, Math.min(200, Math.round((it.boardW ?? PLATFORM_W) + dw)));
            return { ...it, boardL: l, boardW: w, geometry: rebuild(w, l), ramp: platformRamp(w, l) };
          }),
        );
      };
      const l = target.boardL ?? PLATFORM_L;
      const w = target.boardW ?? PLATFORM_W;
      return [
        { id: "l+", label: `加长 +4（长 ${l}）`, run: () => resize(4, 0) },
        { id: "l-", label: `缩短 −4（长 ${l}）`, run: () => resize(-4, 0) },
        { id: "w+", label: `加宽 +4（宽 ${w}）`, run: () => resize(0, 4) },
        { id: "w-", label: `减宽 −4（宽 ${w}）`, run: () => resize(0, -4) },
        { id: "size-done", label: "完成", run: () => { setObjectStage("actions"); setObjectIndex(0); } },
      ];
    }
    if (st.objectStage === "parts") {
      return (target.subParts ?? []).map((part, i) => {
        const vis = target.partVis?.[i] ?? {};
        return {
          id: `part-${i}`,
          label: `${part.name}${vis.h ? "（隐）" : vis.t ? "（透）" : ""}`,
          run: () => {
            setObjectPart(i);
            setObjectStage("part");
            setObjectIndex(0);
          },
        };
      });
    }
    const part = target.subParts?.[st.objectPart];
    if (!part) return [];
    const vis = target.partVis?.[st.objectPart] ?? {};
    const setVis = (patch: PartVis) => {
      setPlacedItems((list) =>
        list.map((it) => {
          if (it.id !== target.id) return it;
          const cur = it.partVis?.[st.objectPart] ?? {};
          return { ...it, partVis: { ...it.partVis, [st.objectPart]: { ...cur, ...patch } } };
        }),
      );
    };
    return [
      { id: "part-t", label: vis.t ? "取消透明" : "透明", run: () => setVis({ t: !vis.t }) },
      { id: "part-h", label: vis.h ? "显示" : "隐藏", run: () => setVis({ h: !vis.h }) },
      {
        id: "part-del",
        label: "删除此零件",
        run: () => {
          const di = st.objectPart;
          setPlacedItems((list) =>
            list
              .map((it) => {
                if (it.id !== target.id) return it;
                const subParts = (it.subParts ?? []).filter((_, j) => j !== di);
                // 删光了就把整条物品移除——subParts 空了会回落整件几何让零件复活
                if (!subParts.length) return null;
                // partVis 的键是 subParts 序号，删掉一件后整体前移一位
                const partVis: Record<string, PartVis> = {};
                for (const [k, v] of Object.entries(it.partVis ?? {})) {
                  const ki = Number(k);
                  if (ki === di) continue;
                  partVis[String(ki > di ? ki - 1 : ki)] = v;
                }
                return { ...it, subParts, partVis: Object.keys(partVis).length ? partVis : undefined };
              })
              .filter((it): it is PlacedItem => Boolean(it)),
          );
          if ((target.subParts?.length ?? 0) <= 1) {
            setObjectTargetId(null);
            setItemMode("normal");
          } else {
            setObjectStage("parts");
            setObjectIndex(Math.max(0, di - 1));
            setObjectPart(0);
          }
          setStatus({ kind: "idle", message: `已删除零件：${part.name}` });
        },
      },
      ...(target.source === "project" && part.partKey
        ? [{ id: "part-edit", label: "在 Feudal3D 中编辑此零件", run: () => void editPlacedRef.current(target, part.partKey, part.name) }]
        : []),
    ];
  };
  const objectMenuRowsRef = useRef(objectMenuRows);
  objectMenuRowsRef.current = objectMenuRows;

  /** 对象菜单 B/返回：逐级回退，顶层关闭 */
  const objectBack = () => {
    const st = invStateRef.current;
    if (st.objectStage === "part") {
      setObjectStage("parts");
      setObjectIndex(st.objectPart);
    } else if (st.objectStage === "assembly") {
      setObjectStage("actions");
      setObjectIndex(0);
    } else if (st.objectStage === "move") {
      setObjectStage("assembly");
      setObjectIndex(0);
    } else if (st.objectStage === "size") {
      setObjectStage("actions");
      setObjectIndex(0);
    } else if (st.objectStage === "parts") {
      setObjectStage("actions");
      setObjectIndex(0);
    } else if (st.objectStage === "actions" && st.objectItemIds.length > 1) {
      setObjectStage("items");
      setObjectIndex(0);
    } else {
      setObjectTargetId(null);
      setItemMode("normal");
    }
  };
  const objectBackRef = useRef(objectBack);
  objectBackRef.current = objectBack;

  const objectSubtitle = () => {
    if (objectTargetId === QUAD_OBJECT_ID) return "四足机器人";
    const target = placedItems.find((it) => it.id === objectTargetId);
    if (!target) return undefined;
    if (objectStage === "assembly" || objectStage === "move") return `父级：${assemblyScopeLabel(assemblyInfoFor(target).data, target, objectAssemblyComponentId)}`;
    if (objectStage === "part") return target.subParts?.[objectPart]?.name;
    return target.name;
  };

  /** 框选多拿：所选物品成组拿到手上（rel=相对组心偏移，放下逐件还原，原朝向保留） */
  const pickupSelection = () => {
    const st = invStateRef.current;
    const items = st.placed.filter((it) => st.selIds.includes(it.id) && !it.pickup);
    if (!items.length) return;
    const mesh = modelRef.current;
    if (st.held && mesh) {
      const anchor = dropPose(mesh, st.heldOffset, st.heldRot, st.held?.key);
      const held = st.held;
      setPlacedItems((list) => [...list, ...dropHeldItems(held, anchor, st.heldPosY, Date.now(), list)]);
    }
    const cx = items.reduce((s, it) => s + it.position[0], 0) / items.length;
    const cz = items.reduce((s, it) => s + it.position[1], 0) / items.length;
    const members: HeldMember[] = items.map((it) => ({
      name: it.name,
      geometry: it.geometry,
      map: it.map,
      source: it.source,
      key: it.key,
      projectPath: it.projectPath,
      ramp: it.ramp,
      liftH: it.liftH,
      boardW: it.boardW,
      boardL: it.boardL,
      partIndex: it.partIndex,
      partKey: it.partKey,
      assemblyId: it.assemblyId,
      componentId: it.componentId,
      assembly: it.assembly,
      geomOffset: it.geomOffset,
      partVis: it.partVis,
      rel: [it.position[0] - cx, it.posY ?? 0, it.position[1] - cz],
      rotY: it.rotY,
    }));
    const ids = new Set(items.map((it) => it.id));
    setPlacedItems((list) => list.filter((it) => !ids.has(it.id)));
    setHeldItem({
      name: items.length === 1 ? items[0].name : `组合 ${items.length} 件`,
      geometry: items[0].geometry,
      source: items[0].source,
      key: items[0].key,
      members,
      from: items,
    });
    setHeldPosY(0);
    setHeldOffset([0, 0]);
    // heldRot = −角色朝向 → 落下时 totalYaw=0，组成员相对布局原样保留
    setHeldRot(-(modelRef.current?.rotation.y ?? 0));
    setSelectedIds([]);
    setItemMode("normal");
    setStatus({
      kind: "ready",
      fileName: `${items.length} 件`,
      message: `手持：${items.length} 件物品（Y/F 成组放下 · 移动=挪落点 · LB/RB 整组旋转）`,
    });
  };
  const pickupSelectionRef = useRef(pickupSelection);
  pickupSelectionRef.current = pickupSelection;

  /** 框选收尾：矩形内（含中心落在矩形里的）物品全部选中，回命令栏 */
  const finishMarquee = (ax: number, ay: number, bx: number, by: number) => {
    mqAnchorRef.current = null;
    mqMouseRef.current = null;
    const rectEl = mqRectElRef.current;
    if (rectEl) rectEl.style.display = "none";
    const x0 = Math.min(ax, bx);
    const x1 = Math.max(ax, bx);
    const y0 = Math.min(ay, by);
    const y1 = Math.max(ay, by);
    setItemMode("cmd");
    if (x1 - x0 < 6 && y1 - y0 < 6) return;
    const project = projectRef.current;
    (window as unknown as Record<string, unknown>).__mqDebug = { hasProject: Boolean(project), rect: [x0, y0, x1, y1], checked: 0, hit: [] as string[] };
    if (!project) return;
    const ids: string[] = [];
    for (const it of invStateRef.current.placed) {
      if (it.pickup) continue;
      const dbg = (window as unknown as Record<string, unknown>).__mqDebug as { checked: number; hit: string[] };
      dbg.checked++;
      const box = itemLocalBox(it);
      let hit = false;
      for (const px of [box.min.x, box.max.x]) {
        for (const py of [box.min.y, box.max.y]) {
          for (const pz of [box.min.z, box.max.z]) {
            const [rx, rz] = rot2XZ(px, pz, it.rotY);
            const p = project(it.position[0] + rx, (it.posY ?? 0) + py, it.position[1] + rz);
            if (p.behind) continue;
            if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) {
              hit = true;
              break;
            }
          }
          if (hit) break;
        }
        if (hit) break;
      }
      if (!hit) {
        // 锚点兜底：大件角全甩出屏幕时，件的摆放点在框内就算选中
        const p = project(it.position[0], it.posY ?? 0, it.position[1]);
        (dbg as { centers?: unknown[] }).centers ??= [];
        ((dbg as { centers?: unknown[] }).centers as unknown[]).push({ n: it.name, c: [p.x, p.y], b: p.behind });
        if (!p.behind && p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) hit = true;
      }
      if (hit) {
        ids.push(it.id);
        dbg.hit.push(it.name);
      }
    }
    setSelectedIds(ids);
    setCmdIndex(ids.length ? 2 : 0);
    setStatus({ kind: "idle", message: ids.length ? `框选已选 ${ids.length} 件物品` : "框选范围内没有物品" });
  };
  const finishMarqueeRef = useRef(finishMarquee);
  finishMarqueeRef.current = finishMarquee;

  /** LT/Q 命令栏的命令行：框选永远有，有选择时多 拿起/删除/取消 */
  const cmdRows = (): { id: string; label: string; run: () => void }[] => {
    const st = invStateRef.current;
    const n = st.selIds.length;
    const rows: { id: string; label: string; run: () => void }[] = [
      {
        id: "marquee",
        label: "框选",
        run: () => {
          mqAnchorRef.current = null;
          mqMouseRef.current = null;
          mqCursorRef.current = { x: -1, y: -1 };
          setItemMode("marquee");
        },
      },
    ];
    if (n) {
      rows.push(
        { id: "pickup", label: `拿起所选（${n}）`, run: () => pickupSelectionRef.current() },
        {
          id: "del",
          label: `删除所选（${n}）`,
          run: () => {
            const ids = new Set(invStateRef.current.selIds);
            setPlacedItems((list) => list.filter((it) => !ids.has(it.id)));
            setSelectedIds([]);
            setStatus({ kind: "idle", message: `已删除 ${n} 件摆放物` });
          },
        },
        { id: "clear", label: "取消选择", run: () => setSelectedIds([]) },
      );
    } else {
      rows.push({
        id: "all",
        label: "全部选中",
        run: () => {
          const ids = invStateRef.current.placed.filter((it) => !it.pickup).map((it) => it.id);
          setSelectedIds(ids);
          setStatus({ kind: "idle", message: `已选中 ${ids.length} 件物品` });
        },
      });
    }
    return rows;
  };
  const cmdRowsRef = useRef(cmdRows);
  cmdRowsRef.current = cmdRows;

  useEffect(() => {
    // 键盘兜底：F 拿起/放下、Enter 确认、Esc 取消/关菜单、I 开物品栏、V 切第一人称
    const keysHeld = new Set<string>(); // 按住电平（电梯升降等持续输入用；repeat 重复 add 无害）
    const onKeyDown = (e: KeyboardEvent) => {
      keysHeld.add(e.code);
      if ((e.target as HTMLElement | null)?.matches("input, textarea, select, [contenteditable=true]")) return;
      if (e.repeat) return;
      if (e.code === "KeyF") fEdgeRef.current = true;
      if (e.code === "Escape") escEdgeRef.current = true;
      if (e.code === "Enter") enterEdgeRef.current = true;
      if (e.code === "KeyI") iEdgeRef.current = true;
      if (e.code === "KeyQ") qEdgeRef.current = true;
      if (e.code === "KeyV") vEdgeRef.current = true;
      if (e.code === "PageUp") pgUpEdgeRef.current = true;
      if (e.code === "PageDown") pgDnEdgeRef.current = true;
      if (e.code === "Comma") commaEdgeRef.current = true;
      if (e.code === "Period") periodEdgeRef.current = true;
      if (e.code === "ArrowUp") arrowDirRef.current = "U";
      if (e.code === "ArrowDown") arrowDirRef.current = "D";
      if (e.code === "ArrowLeft") arrowDirRef.current = "L";
      if (e.code === "ArrowRight") arrowDirRef.current = "R";
      if (e.code === "Delete") {
        const m = invStateRef.current.mode;
        if (m === "normal" || m === "cmd") cmdRowsRef.current().find((r) => r.id === "del")?.run();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysHeld.delete(e.code);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    let raf = 0;
    let last = performance.now();
    let lastDir = ""; // 菜单摇杆导航的上一次方向（边沿触发）
    let lastSelDir = ""; // 普通模式下十字键/方向键直选物品的上一次方向
    let lastLiftId = ""; // 脚下踩着的电梯 id（上梯提示只报一次）
    let liftMoving: { id: string; y: number } | null = null; // 电梯行驶中只挪网格：待松手提交 posY
    let liftAuto: { id: string; target: number } | null = null; // 「降到我位置」自动滑行目标
    let lastViewDir = ""; // 视角面板摇杆导航的上一次方向
    let viewRepeat = 0; // 视角面板滑杆按住连调的计时
    let lastHD = 0; // 手持物品调高度的上一次方向
    let hdRepeat = 0; // 调高度按住连调计时
    let sizeHoldT = 0; // 长宽菜单按住连发计时
    let sizeDirT = 0; // 长宽菜单方向键连调计时
    let lastSizeDir = ""; // 长宽菜单上一次方向（边沿判定用，键盘/手柄统一走电平）
    let lastRotDir = 0; // 手持物品旋转的上一次方向
    let rotRepeat = 0; // 旋转按住连转计时
    const prev = { menu: false, rs: false, a: false, b: false, y: false, lt: false, rt: false, lb: false, rb: false };
    const openQuadObjectMenu = () => {
      setObjectItemIds([]);
      setObjectTargetId(QUAD_OBJECT_ID);
      setObjectPart(0);
      setObjectIndex(0);
      setObjectStage("actions");
      setItemMode("object");
    };
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const rawDt = (performance.now() - last) / 1000;
      const dt = Math.min(rawDt, 0.05);
      last = performance.now();
      // 四足自机时手柄整包归舵机直控：页面层（轮盘/拾取/旋转/命令栏）吃到空采样
      const pad = quadControl.selfMode ? EMPTY_PAD : sampleEndfieldPad();
      const edge = (key: "menu" | "rs" | "a" | "b" | "y" | "lt" | "rt" | "lb" | "rb") => {
        const v = pad[key];
        const e = v && !prev[key];
        prev[key] = v;
        return e;
      };
      const consume = (ref: { current: boolean }) => {
        const v = ref.current;
        ref.current = false;
        return v;
      };
      const fNow = consume(fEdgeRef);
      const escNow = consume(escEdgeRef);
      const enterNow = consume(enterEdgeRef);
      const iNow = consume(iEdgeRef);
      const qNow = consume(qEdgeRef);
      const vNow = consume(vEdgeRef);
      const pgUpNow = consume(pgUpEdgeRef);
      const pgDnNow = consume(pgDnEdgeRef);
      const commaNow = consume(commaEdgeRef);
      const periodNow = consume(periodEdgeRef);
      const arrowDir = arrowDirRef.current;
      arrowDirRef.current = null;
      const st = invStateRef.current;
      const rtEdge = edge("rt");
      const ltEdge = edge("lt");
      // 训练枪：LT 是持续瞄准电平（不是边沿）；只有普通无面板状态下才接管 LT
      combatAimRef.current.aiming = combatAimRef.current.equipped && pad.lt && st.mode === "normal" && !st.view && !st.kaoyanOpen && !st.f3dOpen;
      if (gunAimingRef.current !== combatAimRef.current.aiming) {
        gunAimingRef.current = combatAimRef.current.aiming;
        setGunAiming(gunAimingRef.current);
      }
      // 考研覆盖层开着时手柄/快捷键全部放行给 iframe，底下的轮盘和场景不吃输入；
      // Esc 例外——iframe 没拿键盘焦点时父级 Esc 负责关覆盖层
      if (st.kaoyanOpen || st.f3dOpen) {
        if (escNow) { setKaoyanOpen(false); closeF3dEditRef.current(); }
        return;
      }
      const mesh = window.__endfieldMesh as THREE.Object3D | undefined;
      (window as unknown as Record<string, unknown>).__endfieldMode = st.mode;
      (window as unknown as Record<string, unknown>).__endfieldHeld = st.held ? st.held.name : null;
      (window as unknown as Record<string, unknown>).__endfieldHeldPosY = st.heldPosY;
      (window as unknown as Record<string, unknown>).__endfieldPad = { ...pad, placed: st.placed.length };
      (window as unknown as Record<string, unknown>).__endfieldViewPanel = st.view;

      // 摇杆四向判方向（幅度阈值后取主轴），菜单/视角面板共用
      const stickDir = () => {
        if (pad.dl) return "L";
        if (pad.dr) return "R";
        if (pad.du) return "U";
        if (pad.dd) return "D";
        if (Math.hypot(pad.ax, pad.ay) <= 0.55) return "";
        return Math.abs(pad.ax) > Math.abs(pad.ay) ? (pad.ax > 0 ? "R" : "L") : pad.ay > 0 ? "D" : "U";
      };
      // 屏幕方向选物：从屏幕中心往 dir 找最近的就近物品（普通模式十字键/方向键免 Y 入场用）
      const screenDirPick = (items: PlacedItem[], dir: string) => {
        const cx = window.innerWidth / 2;
        const cy = window.innerHeight / 2;
        let best = -1;
        let bestScore = Infinity;
        items.forEach((it, i) => {
          const proj = projectRef.current;
          const p = proj ? itemAnchorScreen(it, proj, mesh?.position.y ?? 0) : null;
          if (!p) return;
          const score = dirScore(p.x - cx, p.y - cy, dir);
          if (score >= 0 && score < bestScore) { bestScore = score; best = i; }
        });
        return best >= 0 ? best : 0;
      };
      // 就近浮标 items 阶段的导航：按屏幕位置沿按键方向排序循环，到头回卷。
      // 零件摞在一起（发动机缸体里塞曲轴活塞）时屏幕位置几乎重叠，纯空间跳转会卡死
      // 在一两件上永远够不到其余的；排序循环保证反复按同一个方向能轮完所有件。
      const itemsSpatialIndex = (dir: string) => {
        const proj = projectRef.current;
        const ids = st.objectItemIds;
        if (!proj || ids.length < 2) return st.objectIndex;
        const vert = dir === "U" || dir === "D";
        const pts = ids.map((id, i) => {
          const it = st.placed.find((row) => row.id === id);
          const p = it ? itemAnchorScreen(it, proj, mesh?.position.y ?? 0) : null;
          return { i, x: p?.x ?? Infinity, y: p?.y ?? Infinity };
        });
        const sorted = [...pts].sort((a, b) =>
          vert ? (a.y - b.y) || (a.x - b.x) : (a.x - b.x) || (a.y - b.y),
        );
        const curPos = sorted.findIndex((pt) => pt.i === st.objectIndex);
        if (curPos < 0) return sorted[0]?.i ?? st.objectIndex;
        const step = dir === "U" || dir === "L" ? -1 : 1;
        return sorted[(curPos + step + sorted.length) % sorted.length].i;
      };
      const cycleInvCategory = (delta: number) => {
        setInvCategory((current) => {
          const at = INV_CATEGORIES.findIndex((cat) => cat.id === current);
          const next = (at + delta + INV_CATEGORIES.length) % INV_CATEGORIES.length;
          return INV_CATEGORIES[next].id;
        });
        setMenuPage(0);
        setMenuIndex(0);
      };

      // 三杠键+RS（同按）或键盘 V：开关视角调节面板
      if ((edge("rs") && pad.menu) || vNow) {
        const next = !st.view;
        setViewPanel(next);
        setViewIndex(0);
        if (next && st.mode !== "normal") setItemMode("normal");
      } else if (st.view && escNow) {
        setViewPanel(false);
      } else if (edge("menu") || iNow) {
        // 三杠键（或键盘 I）：开关圆形菜单。已在子页里再按一次直接关掉。
        if (st.mode === "normal") {
          setWheelIndex(0);
          setItemMode("wheel");
          setViewPanel(false);
        } else {
          setItemMode("normal");
        }
      }

      // LT（或键盘 Q）：命令栏——框选/拿起所选/删除所选/取消选择。
      // 装备训练枪时 LT 被瞄准占用，命令栏暂时让位（收枪后恢复）。
      if (!combatAimRef.current.equipped && (ltEdge || qNow)) {
        if (st.mode === "cmd" || st.mode === "marquee") {
          mqAnchorRef.current = null;
          mqMouseRef.current = null;
          setItemMode("normal");
        } else if (st.mode === "normal" && !st.view) {
          setCmdIndex(0);
          setItemMode("cmd");
        }
      }

      // 视角面板：上下选行，左右调数值（按住连调），A 切人称，B/Esc 关闭
      if (st.view) {
        // 行序：0 人称模式 / 1 距离 / 2 高度 / 3 视野；min/max 与 JSX 滑杆一致
        const adjust = (index: number, delta: number) => {
          if (index === 0) {
            setFirstPerson((v) => !v);
            return;
          }
          const range: Array<{ key: "tpDist" | "tpHeight" | "fpFov"; min: number; max: number }> = [
            { key: "tpDist", min: 12, max: 800 },
            { key: "tpHeight", min: 2, max: 400 },
            { key: "fpFov", min: 50, max: 100 },
          ];
          const r = range[index - 1];
          if (!r) return;
          setViewSettings((s) => ({ ...s, [r.key]: Math.min(r.max, Math.max(r.min, s[r.key] + delta)) }));
        };
        const dir = stickDir() || arrowDir || "";
        if (dir && dir !== lastViewDir) {
          if (dir === "U" || dir === "D") {
            setViewIndex((i) => Math.min(3, Math.max(0, i + (dir === "D" ? 1 : -1))));
          } else {
            adjust(st.viewIndex, dir === "R" ? 1 : -1);
          }
          viewRepeat = 0;
        } else if (dir && (dir === "L" || dir === "R")) {
          viewRepeat += dt;
          if (viewRepeat > 0.15) {
            viewRepeat = 0;
            adjust(st.viewIndex, dir === "R" ? 1 : -1);
          }
        } else {
          viewRepeat = 0;
        }
        lastViewDir = dir;
        if (edge("a")) adjust(0, 1);
        if (edge("b")) setViewPanel(false);
        return;
      }

      if (st.mode === "normal") {
        // 训练枪 RT 开火；是否按住 LT 只影响瞄准姿态，射击本身不受限
        if (combatAimRef.current.equipped && rtEdge && !st.view) fireRangeShotRef.current();
        // 选中(itemchip)时 B/Esc 取消选中——选中态 WASD/摇杆是挪物品不是走人，不给出口就像被冻住
        if ((edge("b") || escNow) && st.selId && !st.held) {
          setSelectedItemId(null);
          return;
        }
        if (st.held) {
          // B/Esc 取消放置：场上拿的放回原位，物品栏拿的直接收回
          if (edge("b") || escNow) {
            const held = st.held;
            if (held.from?.length) setPlacedItems((list) => [...list, ...held.from!]);
            if (held.fromCritters?.length) setCritters((list) => [...list, ...held.fromCritters!]);
            setHeldItem(null);
            setHeldOffset([0, 0]);
            setHeldRot(0);
            setHeldPosY(0);
            const back = held.from?.length || held.fromCritters?.length ? "（已放回原位）" : "";
            setStatus({ kind: "idle", message: `已取消放置：${held.name}${back}` });
            // 手持：Y/F/回车 放在角色面前
          } else if (edge("y") || fNow || enterNow) {
            const held = st.held;
            if (mesh) {
              const anchor = dropPose(mesh, st.heldOffset, st.heldRot, st.held?.key);
              // 驾驶台落点吸不上活四足时，看看是不是放在了静态四足摆件上：
              // 吞噬那台摆件，在落点唤醒活机器人——之后正常吸附流程就能成立。
              let convertedIds: Set<string> | null = null;
              if (held.key === DRIVING_SEAT_KEY && !quadMountForDrop(anchor.position[0], st.heldPosY, anchor.position[1])) {
                const victim = staticQuadAssemblyNear(st.placed, anchor.position[0], anchor.position[1]);
                if (victim && quadControl.spawnEntityAt(anchor.position[0], anchor.position[1])) convertedIds = victim;
              }
              const dropped = dropHeldItems(held, anchor, st.heldPosY, Date.now(), st.placed);
              setPlacedItems((list) => [...list.filter((it) => !convertedIds?.has(it.id)), ...dropped]);
              setHeldItem(null);
              setHeldOffset([0, 0]);
              setHeldRot(0);
              const n = held.members?.length ?? (held.source === "project" && held.subParts?.length ? held.subParts.length : 1);
              const mounted = dropped.some((item) => item.quadMount);
              setStatus({ kind: "ready", fileName: held.name, message: convertedIds
                ? "静态摆件变成活机器人了！驾驶台已装上，走近按 R 驾驶"
                : `已放置：${held.name}${n > 1 ? ` ×${n}` : ""}${mounted ? "（已吸附到四足机器人，走近按 R 坐上驾驶）" : st.heldPosY ? `（高度 ${Math.round(st.heldPosY)}）` : ""}` });
            }
          } else {
            // 十字键上下 / PgUpPgDn 调高度（按住连调）；LB/RB 或 ,/. 旋转（按一下 45°，按住连转）
            const hd = (pad.du ? 1 : 0) - (pad.dd ? 1 : 0) + (pgUpNow ? 1 : 0) - (pgDnNow ? 1 : 0);
            let delta = 0;
            if (hd !== 0 && hd !== lastHD) { delta += hd * 4; hdRepeat = 0; }
            else if (hd !== 0) { hdRepeat += dt; if (hdRepeat > 0.35) delta += hd * 18 * dt; }
            else hdRepeat = 0;
            lastHD = hd;
            if (delta !== 0) {
              const next = Math.max(0, Math.min(160, st.heldPosY + delta));
              if (next !== st.heldPosY) {
                setHeldPosY(next);
                setStatus({ kind: "ready", fileName: st.held.name, message: `手持：${st.held.name} · 放置高度 ${Math.round(next)}` });
              }
            }
            const rotDir = (pad.rb ? 1 : 0) - (pad.lb ? 1 : 0) + (periodNow ? 1 : 0) - (commaNow ? 1 : 0);
            let rotDelta = 0;
            if (rotDir !== 0 && rotDir !== lastRotDir) { rotDelta = rotDir * Math.PI / 4; rotRepeat = 0; }
            else if (rotDir !== 0) { rotRepeat += dt; if (rotRepeat > 0.35) rotDelta = rotDir * 2.6 * dt; }
            else rotRepeat = 0;
            lastRotDir = rotDir;
            if (rotDelta !== 0) {
              if (st.held.key === "eng-elevator") {
                // 电梯对称不用转——LB/RB 改成拉高/压低井段（一格 45° 刻度 = 4 单位，8~96）
                const ticks = rotDelta / (Math.PI / 4);
                const next = Math.max(8, Math.min(96, Math.round(((st.held.liftH ?? ELEVATOR_SHAFT) + ticks * 4) / 2) * 2));
                if (next !== st.held.liftH) {
                  setHeldItem({ ...st.held, liftH: next, geometry: liftGeometry(next) });
                  setStatus({ kind: "ready", fileName: st.held.name, message: `手持：${st.held.name} · 井段高 ${next}` });
                }
              } else {
                setHeldRot((r) => r + rotDelta);
              }
            }
          }
        } else if (mesh) {
          // 四足被拿起时是一次临时搬运态：Y/F/回车放下，B/Esc 取消；别再用同一个键打开附近物品菜单。
          if (quadControl.entityMode === "carried") {
            if (edge("y") || fNow || enterNow) {
              if (quadControl.placeCarriedEntity()) setStatus({ kind: "idle", message: "已放下四足机器人，仿真在新位置重启" });
            } else if (edge("b") || escNow) {
              if (quadControl.cancelCarriedEntity()) setStatus({ kind: "idle", message: "已取消移动，四足机器人放回原位" });
            }
            return;
          }
          // 电梯：站在轿厢上 = 乘坐升降；站在旁边（轿厢悬空）= 拉绳降下（优先于选物）
          const lift = liftUnder(mesh.position, st.placed, placedMeshMap.current);
          const pull = lift ? null : pullLiftNear(mesh.position, st.placed, placedMeshMap.current);
          const activeLift = lift ?? pull;
          setLiftCallId(pull ? pull.id : null);
          if (activeLift) {
            if (lastLiftId !== activeLift.id) {
              lastLiftId = activeLift.id;
              setStatus({ kind: "idle", message: lift ? "电梯：十字键 ↑/↓ 升/降一层（一格井段）" : "电梯：十字键 ↓ 拉绳 · 右下按钮降到我位置" });
            }

            const ld = (pad.du ? 1 : 0) - (pad.dd ? 1 : 0)
              + ((keysHeld.has("PageUp") || keysHeld.has("ArrowUp") ? 1 : 0) - (keysHeld.has("PageDown") || keysHeld.has("ArrowDown") ? 1 : 0));
            const ldir = pull ? Math.min(ld, 0) : ld; // 拉绳只能往下
            if (liftMoving && liftMoving.id !== liftAuto?.id && (ld === 0 || liftMoving.id !== activeLift.id)) { // 松手或换目标时，把待提交的 posY 落进 state
              const mv = liftMoving; liftMoving = null;
              setPlacedItems((list) => list.map((i) => (i.id === mv.id ? { ...i, posY: mv.y } : i)));
            }
            if (ldir !== 0) {
              if (liftAuto?.id === activeLift.id) liftAuto = null; // 同一台被手动接管才取消召回
              const g = placedMeshMap.current.get(activeLift.id);
              const cur = g ? g.position.y : (activeLift.posY ?? 0); // 以实时网格为准（state 提交有一帧滞后）
              const levels = [0];
              for (const e of st.placed) {
                if (e.key !== "eng-elevator" || e.id === activeLift.id) continue; // 自己的 stale posY 不算层位
                if (Math.hypot(e.position[0] - activeLift.position[0], e.position[1] - activeLift.position[1]) < 12) levels.push(e.posY ?? 0);
              }
              // 目标 = 该方向最近停靠位：相邻电梯层位，或当前 ±一格井段（单台也能上/下一层；上限 160 与 posY 存档一致）
              const h = activeLift.liftH ?? ELEVATOR_SHAFT;
              const bound = ldir > 0
                ? Math.min(...levels.filter((l) => l > cur + 0.01).concat([Math.min(160, cur + h)]))
                : Math.max(...levels.filter((l) => l < cur - 0.01).concat([Math.max(0, cur - h)]));
              if (Number.isFinite(bound)) {
                // 电梯走真实时间；单帧最多 2.2——再大就跳出人物脚部射线窗（3），人会被甩下轿厢
                const step = Math.min(24 * rawDt, 2.2) * ldir;
                const next = ldir > 0 ? Math.min(cur + step, bound) : Math.max(cur + step, bound);
                if (Math.abs(next - cur) > 0.001 && g) {
                  g.position.y = next; // 行驶中只挪网格：本帧射线就托得住人，也不被滞后 posY 拽回
                  // 同 XZ 列里找本台的坡面（按 baseY 贴近 cur 的那条），跟着网格走，不留幻影地板
                  let ramp: WorldRamp | null = null, rd = 8;
                  for (const r of itemRampsRef.current) {
                    if (Math.hypot(r.cx - activeLift.position[0], r.cz - activeLift.position[1]) > 1) continue;
                    const d = Math.abs(r.baseY - cur);
                    if (d < rd) { rd = d; ramp = r; }
                  }
                  if (ramp) ramp.baseY = next;
                  liftMoving = { id: activeLift.id, y: next };
                }
              }
            }
            // 电梯上下文里 Y/F 直接开这台电梯的操作菜单（拉绳/乘坐态不再吞掉选物入口）
            if (edge("y") || fNow) {
              setObjectItemIds([activeLift.id]);
              setObjectTargetId(activeLift.id);
              setObjectPart(0);
              setObjectIndex(0);
              setObjectStage("actions");
              setItemMode("object");
            }
            // 拉绳态只占用 ↓、乘坐态只占用 ↑↓，其余方向照常直选附近物品
            const liftSelDir = (pad.du ? "U" : pad.dd ? "D" : pad.dl ? "L" : pad.dr ? "R" : "") || arrowDir || "";
            const blocked = pull ? "D" : "UD";
            if (liftSelDir !== lastSelDir) {
              lastSelDir = liftSelDir;
              if (liftSelDir && !blocked.includes(liftSelDir)) {
                const near = nearbyPickupItems(st.placed, mesh.position);
                if (quadSeatNearPlayer(mesh.position, st.placed)) {
                  openQuadObjectMenu();
                } else if (near.length === 1) {
                  setObjectItemIds([near[0].id]);
                  setObjectTargetId(near[0].id);
                  setObjectPart(0);
                  setObjectIndex(0);
                  setObjectStage("actions");
                  setItemMode("object");
                } else if (near.length > 1) {
                  setObjectItemIds(near.map((it) => it.id));
                  setObjectTargetId(near[0].id);
                  setObjectIndex(screenDirPick(near, liftSelDir));
                  setObjectPart(0);
                  setObjectStage("items");
                  setItemMode("object");
                }
              }
            }
          } else {
            lastLiftId = "";
            if (liftMoving && liftMoving.id !== liftAuto?.id) { // 半途走下电梯也把已挪的 posY 提交（召回滑行的那台除外）
              const mv = liftMoving; liftMoving = null;
              setPlacedItems((list) => list.map((i) => (i.id === mv.id ? { ...i, posY: mv.y } : i)));
            }
            // 十字键/方向键：不用先按 Y——直接按屏幕方向选就近物品进操作/选择
            const selDir = (pad.du ? "U" : pad.dd ? "D" : pad.dl ? "L" : pad.dr ? "R" : "") || arrowDir || "";
          if (selDir !== lastSelDir) {
            lastSelDir = selDir;
            if (selDir) {
              const near = nearbyPickupItems(st.placed, mesh.position);
              if (quadSeatNearPlayer(mesh.position, st.placed)) {
                openQuadObjectMenu();
              } else if (near.length === 1) {
                setObjectItemIds([near[0].id]);
                setObjectTargetId(near[0].id);
                setObjectPart(0);
                setObjectIndex(0);
                setObjectStage("actions");
                setItemMode("object");
              } else if (near.length > 1) {
                setObjectItemIds(near.map((it) => it.id));
                setObjectTargetId(near[0].id);
                setObjectIndex(screenDirPick(near, selDir));
                setObjectPart(0);
                setObjectStage("items");
                setItemMode("object");
              }
            }
          }
          }
          // 「降到我位置」：菜单/浮动条点按钮 → 置 flag，这里消费成自动滑行目标（不需要人在井道边）
          if (liftRecallFlag.current) {
            const rid = liftRecallFlag.current;
            liftRecallFlag.current = null;
            if (st.placed.some((i) => i.id === rid && i.key === "eng-elevator")) {
              liftAuto = { id: rid, target: Math.max(0, mesh.position.y - 1.6) };
              setStatus({ kind: "idle", message: "电梯正在降到你位置" });
            }
          }
          // 「降到我位置」自动滑行：独立于脚边状态，人走开也照样降到位；目标被拿起/删除才停
          if (liftAuto) {
            const target = st.placed.find((i) => i.id === liftAuto!.id);
            const g = target && placedMeshMap.current.get(target.id);
            if (!target || !g) {
              liftAuto = null;
            } else {
              const cur = g.position.y;
              const dir = liftAuto.target > cur + 0.01 ? 1 : liftAuto.target < cur - 0.01 ? -1 : 0;
              if (!dir) liftAuto = null;
              else {
                const step = Math.min(24 * rawDt, 2.2) * dir;
                const next = dir > 0 ? Math.min(cur + step, liftAuto.target) : Math.max(cur + step, liftAuto.target);
                if (Math.abs(next - cur) > 0.001) {
                  g.position.y = next; // 行驶中只挪网格：本帧射线就托得住人
                  let ramp: WorldRamp | null = null, rd = 8;
                  for (const r of itemRampsRef.current) {
                    if (Math.hypot(r.cx - target.position[0], r.cz - target.position[1]) > 1) continue;
                    const d = Math.abs(r.baseY - cur);
                    if (d < rd) { rd = d; ramp = r; }
                  }
                  if (ramp) ramp.baseY = next;
                  liftMoving = { id: target.id, y: next };
                  if (Math.abs(next - liftAuto.target) <= 0.01) liftAuto = null;
                }
              }
            }
          }
          if (edge("y") || fNow) {
            const near = nearbyPickupItems(st.placed, mesh.position);
            if (quadSeatNearPlayer(mesh.position, st.placed)) {
              openQuadObjectMenu();
            } else if (near.length) {
              setObjectItemIds(near.map((it) => it.id));
              setObjectTargetId(near[0].id);
              setObjectPart(0);
              setObjectIndex(0);
              setObjectStage(near.length > 1 ? "items" : "actions");
              setItemMode("object");
            }
          }
        }
        // B=返回（键盘 Esc）：第一人称退回第三人称
        if ((edge("b") || escNow) && st.fp) {
          setFirstPerson(false);
          setStatus({ kind: "idle", message: "已切回第三人称" });
        }
        return;
      }

      if (st.mode === "cmd") {
        const rows = cmdRowsRef.current();
        if (!rows.length) {
          setItemMode("normal");
          return;
        }
        const dir = stickDir() || arrowDir || "";
        if (dir && dir !== lastDir) {
          const delta = dir === "R" || dir === "D" ? 1 : dir === "L" || dir === "U" ? -1 : 0;
          if (delta) setCmdIndex((i) => Math.min(rows.length - 1, Math.max(0, i + delta)));
        }
        lastDir = dir;
        if (edge("a") || enterNow || fNow) {
          rows[Math.min(st.cmdIndex, rows.length - 1)]?.run();
        }
        if (edge("b") || escNow) setItemMode("normal");
        return;
      }

      if (st.mode === "marquee") {
        // 左摇杆移准星（角色移动此模式已冻结）；A 定第一角、再按 A 定第二角成框；B 撤销角/退回命令栏
        const cur = mqCursorRef.current;
        const cel = mqCursorElRef.current;
        const layer = cel?.parentElement;
        if (layer) {
          const rect = layer.getBoundingClientRect();
          if (cur.x < 0) {
            cur.x = rect.width / 2;
            cur.y = rect.height / 2;
          }
          cur.x = Math.min(rect.width, Math.max(0, cur.x + pad.ax * 900 * dt));
          cur.y = Math.min(rect.height, Math.max(0, cur.y + pad.ay * 900 * dt));
          cel.style.transform = `translate(${cur.x.toFixed(1)}px, ${cur.y.toFixed(1)}px) translate(-50%, -50%)`;
          cel.style.display = "block";
        }
        const anchor = mqAnchorRef.current;
        const rel = mqRectElRef.current;
        if (rel) {
          if (anchor) {
            rel.style.display = "block";
            rel.style.left = `${Math.min(anchor.x, cur.x)}px`;
            rel.style.top = `${Math.min(anchor.y, cur.y)}px`;
            rel.style.width = `${Math.abs(cur.x - anchor.x)}px`;
            rel.style.height = `${Math.abs(cur.y - anchor.y)}px`;
          } else {
            rel.style.display = "none";
          }
        }
        if (edge("a") || enterNow || fNow) {
          if (!anchor) mqAnchorRef.current = { x: cur.x, y: cur.y };
          else finishMarqueeRef.current(anchor.x, anchor.y, cur.x, cur.y);
        }
        if (edge("b") || escNow) {
          if (anchor) {
            mqAnchorRef.current = null;
            if (rel) rel.style.display = "none";
          } else {
            setItemMode("cmd");
          }
        }
        return;
      }

      if (st.mode === "object") {
        const rows = objectMenuRowsRef.current();
        if (!rows.length) {
          setObjectTargetId(null);
          setItemMode("normal");
          return;
        }
        const dir = stickDir() || arrowDir || "";
        if (st.objectStage === "size" || st.objectStage === "move") {
          // 改长宽/移动父级：方向键直接调——↑↓ 长/前后、←→ 宽/左右（行序见各阶段 rows），按住连调。
          // 方向用电平：手柄十字键/摇杆 + 键盘 keysHeld（arrowDir 只是边沿，撑不起连发）
          const dirH = stickDir()
            || (keysHeld.has("ArrowUp") ? "U" : keysHeld.has("ArrowDown") ? "D" : keysHeld.has("ArrowLeft") ? "L" : keysHeld.has("ArrowRight") ? "R" : "");
          const act = dirH === "U" ? 0 : dirH === "D" ? 1 : st.objectStage === "move" ? (dirH === "L" ? 2 : dirH === "R" ? 3 : -1) : dirH === "R" ? 2 : dirH === "L" ? 3 : -1;
          if (act >= 0 && dirH !== lastSizeDir) {
            rows[act]?.run();
            sizeDirT = 0.38;
          } else if (act >= 0) {
            sizeDirT -= dt;
            if (sizeDirT <= 0) {
              rows[act]?.run();
              sizeDirT = 0.11;
            }
          } else {
            sizeDirT = 0;
          }
          lastSizeDir = dirH;
        } else if (dir && dir !== lastDir) {
          if (st.objectStage === "items") {
            // 环境浮标：上下左右按屏幕空间顺序跳到那个方向的最近项
            const next = itemsSpatialIndex(dir);
            if (next !== st.objectIndex) setObjectIndex(next);
          } else if (dir === "U" || dir === "D") {
            setObjectIndex((i) => Math.min(rows.length - 1, Math.max(0, i + (dir === "D" ? 1 : -1))));
          }
        }
        lastDir = dir;
        if (edge("a") || enterNow || fNow) {
          rows[Math.min(st.objectIndex, rows.length - 1)]?.run();
          sizeHoldT = 0.38; // 按住 0.38s 后进入连发
        } else if ((st.objectStage === "size" || st.objectStage === "move") && (pad.a || keysHeld.has("Enter") || keysHeld.has("KeyF"))) {
          sizeHoldT -= dt;
          if (sizeHoldT <= 0) {
            rows[Math.min(st.objectIndex, rows.length - 1)]?.run();
            sizeHoldT = 0.11;
          }
        } else {
          sizeHoldT = 0;
        }
        if (edge("b") || escNow) objectBackRef.current();
        return;
      }

      if (st.mode === "wheel") {
        const sector = stickSector(pad.ax, pad.ay, WHEEL_CHOICES.length);
        if (sector >= 0 && sector !== st.wheel) setWheelIndex(sector);
        if (edge("a") || enterNow) {
          if (st.wheel === 0) {
            setMenuPage(0);
            setMenuIndex(0);
            setMenuFocus("grid");
            setItemMode("inventory");
          } else if (st.wheel === 1) {
            const modelsNow = modelChoicesRef.current;
            const modelAt = modelsNow.findIndex((row) => row.path === loadedModelPathRef.current);
            setCharCol(0);
            setCharIndex(modelAt >= 0 ? modelAt : 0);
            setItemMode("character");
          } else if (st.wheel === 2) {
            const list = scenesRef.current;
            const at = list.findIndex((row) => row.name === sceneNameRef.current);
            setSceneIndex(at >= 0 ? at : 0);
            setItemMode("scene");
          } else if (st.wheel === 3) {
            setContactSelected(false);
            setItemMode("contacts");
          } else {
            setKaoyanOpen(true);
          }
        }
        if (edge("b") || escNow) setItemMode("normal");
        return;
      }

      if (st.mode === "contacts") {
        const dir = stickDir() || arrowDir || "";
        const controls = [...document.querySelectorAll<HTMLElement>(".feudalworld-contacts [data-pad-contact]")];
        if (dir && dir !== lastDir && st.contactSelected && controls.length) {
          if (dir === "U") setContactIndex((i) => Math.max(0, i - 1));
          if (dir === "D") setContactIndex((i) => Math.min(controls.length - 1, i + 1));
        }
        lastDir = dir;
        if (edge("a") || enterNow) {
          if (!st.contactSelected) setContactSelected(true);
          else controls[st.contactIndex]?.click();
        }
        if (edge("b") || escNow) {
          if (st.contactSelected) setContactSelected(false);
          else setItemMode("wheel");
        }
        return;
      }

      if (st.mode === "scene") {
        const list = scenesRef.current;
        const dir = stickDir() || arrowDir || "";
        if (dir && dir !== lastDir && list.length > 0) {
          setSceneIndex((i) => Math.min(list.length - 1, Math.max(0, i + (dir === "D" ? 1 : dir === "U" ? -1 : 0))));
        }
        lastDir = dir;
        if ((edge("a") || enterNow) && list.length > 0) {
          const row = list[Math.min(st.sceneIndex, list.length - 1)];
          if (row) pickSceneRef.current(row.name);
        }
        if (edge("b") || escNow) setItemMode("wheel");
        return;
      }

      if (st.mode === "character") {
        const list = st.charCol === 0 ? modelChoicesRef.current : motionsRef.current;
        const dir = stickDir() || arrowDir || "";
        if (dir && dir !== lastDir) {
          if (dir === "L" || dir === "R") {
            const nextCol = dir === "L" ? 0 : 1;
            setCharCol(nextCol);
            const modelsNow = modelChoicesRef.current;
            const motionsNow = motionsRef.current;
            const at =
              nextCol === 0
                ? modelsNow.findIndex((row) => row.path === loadedModelPathRef.current)
                : motionsNow.findIndex((row) => row.file === loadedMotionRef.current);
            setCharIndex(at >= 0 ? at : 0);
          } else if (list.length > 0) {
            setCharIndex((i) => Math.min(list.length - 1, Math.max(0, i + (dir === "D" ? 1 : -1))));
          }
        }
        lastDir = dir;
        if ((edge("a") || enterNow) && list.length > 0) {
          const row = list[Math.min(st.charIndex, list.length - 1)];
          if (row && st.charCol === 0 && "path" in row) pickModelRef.current(row.path);
          if (row && st.charCol === 1 && "file" in row) pickMotionRef.current(row.file);
        }
        if (edge("b") || escNow) setItemMode("wheel");
        return;
      }

      if (st.mode === "inventory") {
        const pageItems = f3dItemsRef.current.slice(st.page * INV_PER_PAGE, st.page * INV_PER_PAGE + INV_PER_PAGE);
        const dir = stickDir() || arrowDir || "";
        if (edge("lb")) cycleInvCategory(-1);
        if (edge("rb") || edge("y")) cycleInvCategory(1);
        if (st.focus === "cats") {
          if (dir && dir !== lastDir) {
            if (dir === "L") cycleInvCategory(-1);
            else if (dir === "R") cycleInvCategory(1);
            else if (dir === "D") setMenuFocus("grid");
          }
          lastDir = dir;
          if (edge("b") || escNow) setItemMode("wheel");
          return;
        }
        if (dir && dir !== lastDir) {
          const col = st.index % 4;
          const row = Math.floor(st.index / 4);
          const lastRow = Math.max(0, Math.ceil(pageItems.length / 4) - 1);
          if (dir === "U" && row === 0) {
            if (st.page > 0) {
              setMenuPage((p) => p - 1);
              setMenuIndex(Math.min(8 + col, INV_PER_PAGE - 1));
            } else {
              setMenuFocus("cats");
            }
          } else if (dir === "D" && row >= lastRow && st.page < menuPagesRef.current - 1) {
            setMenuPage((p) => p + 1);
            setMenuIndex(col);
          } else {
            setMenuIndex((i) => {
              const c = i % 4;
              const r = Math.floor(i / 4);
              const nc = dir === "L" ? Math.max(0, c - 1) : dir === "R" ? Math.min(3, c + 1) : c;
              const nr = dir === "U" ? Math.max(0, r - 1) : dir === "D" ? Math.min(lastRow, r + 1) : r;
              return Math.min(nr * 4 + nc, Math.max(0, pageItems.length - 1));
            });
          }
        }
        lastDir = dir;
        if (edge("a") || enterNow) {
          const item = pageItems[st.index];
          if (item) pickInvRef.current(item);
        }
        if (edge("b") || escNow) setItemMode("wheel");
        return;
      }
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  // ---- Feudal3D 物品栏 ----
  const refreshF3dItems = useCallback(async () => {
    try {
      const data = await fetchFeudal3dItems();
      const weapons = await fetchEndfieldWeapons();
      const parts = data.items.map((item) => ({
        ...item,
        source: "part" as const,
        projectPath: data.projectPath,
      }));
      setF3dItems([...rangeItemList(), ...weapons, ...parts]);
    } catch {
      // 物品清单接口失败不阻塞页面
    }
  }, []);

  useEffect(() => {
    if (itemMode !== "inventory") return;
    let cancelled = false;
    void loadFeudal3dProjectPicks()
      .then((picks) => {
        if (cancelled) return;
        setRecentItems(
          picks
            .filter((row) => row.exists)
            .slice(0, 48)
            .map((row) => ({
              id: `f3d-${row.path}`,
              key: row.path,
              name: row.name,
              hasMesh: true,
              source: "project" as const,
              thumb: recentProjectThumb(row.path, row.thumbDataUrl),
            })),
        );
      })
      .catch(() => {
        if (!cancelled) setRecentItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [itemMode]);

  // 懒石3D 列表：进懒石页才拉，nav 行挂在列表尾（上一页/下一页）
  useEffect(() => {
    if (itemMode !== "inventory" || invCategory !== "lazy") return;
    let cancelled = false;
    void fetch(`${getChatProxyDefaultOrigin()}/api/lazy3d-list?page=${lazyPage}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        const list = Array.isArray(d?.items) ? (d.items as { id: string; title: string; thumb?: string }[]) : [];
        const items = list.map((it) => ({
          id: `lz-${it.id}`,
          key: `lz-${it.id}`,
          name: String(it.title || `项目${it.id}`),
          hasMesh: true,
          source: "lazy" as const,
          thumb: String(it.thumb || "").replace("https://html.lazystones.com", LAZY3D_ORIGIN),
        }));
        const nav: Feudal3dItem[] = [];
        if (lazyPage > 1) nav.push({ id: "lznav-prev", key: "lznav-prev", name: "‹ 上一页", hasMesh: true, source: "lazy" as const });
        nav.push({ id: "lznav-next", key: "lznav-next", name: "下一页 ›", hasMesh: true, source: "lazy" as const });
        setLazyItems([...items, ...nav]);
      })
      .catch(() => {
        if (!cancelled) setLazyItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [itemMode, invCategory, lazyPage]);

  useEffect(() => {
    void refreshF3dItems();
    void fetch("/api/endfield/rest-pose")
      .then((r) => r.json())
      .then((d) => setRestPose(d))
      .catch(() => {});
  }, [refreshF3dItems]);

  // 开物品栏时补齐缩略图：有缓存的直接显示，没有的先让服务端生成，再没有就按网格渲一张
  useEffect(() => {
    if (itemMode !== "inventory" || f3dItems.length === 0) return;
    let cancelled = false;
    const slowTimer = window.setTimeout(() => {
      if (!cancelled) setThumbHint("正在补齐缺少的缩略图，物品栏仍可使用。");
    }, 600);
    void (async () => {
      try {
        const data = await ensureItemThumbnails(
          f3dItems
            .filter((item) => item.source !== "project" && !item.thumb)
            .map((item) => ({
              key: item.key,
              name: item.name,
              source: item.source === "weapon" || item.source === "prop" ? item.source : undefined,
            })),
        );
        if (cancelled) return;
        if ((data.tried ?? 0) > 0) setThumbRev((v) => v + 1);
        const pending = data.needRender ?? [];
        for (let i = 0; i < pending.length; i++) {
          if (cancelled) return;
          const spec = pending[i];
          const item = f3dItems.find(
            (row) => row.key === spec.key && (row.source ?? "part") === (spec.source ?? "part"),
          );
          if (!item) continue;
          setThumbHint(`正在生成缩略图 ${i + 1}/${pending.length}：${item.name}`);
          try {
            await renderAndStoreItemThumbnail(item);
            if (!cancelled) setThumbRev((v) => v + 1);
          } catch {
            // 单张失败不影响其余物品
          }
        }
      } catch {
        // 生成接口失败时物品栏仍可按名字使用
      } finally {
        window.clearTimeout(slowTimer);
        if (!cancelled) setThumbHint("");
      }
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(slowTimer);
      setThumbHint("");
    };
  }, [itemMode, f3dItems]);

  useEffect(() => {
    if (itemMode !== "character" && itemMode !== "scene") return;
    document.querySelector(".endfield-char-row--active")?.scrollIntoView({ block: "nearest" });
  }, [itemMode, charCol, charIndex, sceneIndex]);

  useEffect(() => {
    const up = () => setDraggingId(null);
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);

  /** 手持时移动输入改为挪落点（偏移量有上限，防止把东西挪到看不见的地方） */
  const nudgeHeldItem = useCallback((dx: number, dz: number) => {
    setHeldOffset(([x, z]) => {
      const nx = x + dx;
      const nz = z + dz;
      const len = Math.hypot(nx, nz);
      return len > 200 ? [nx * (200 / len), nz * (200 / len)] : [nx, nz];
    });
  }, []);

  const nudgeSelectedItem = useCallback((dx: number, dz: number) => {
    const id = selectedItemId;
    if (!id) return;
    setPlacedItems((list) =>
      list.map((item) => {
        if (item.id !== id) return item;
        let x = item.position[0] + dx;
        let z = item.position[1] + dz;
        const len = Math.hypot(x, z);
        if (len > 120) {
          const scale = 120 / len;
          x *= scale;
          z *= scale;
        }
        return { ...item, position: [x, z] as [number, number] };
      }),
    );
  }, [selectedItemId]);

  const onGroundMove = useCallback((x: number, z: number) => {
    setPlacedItems((list) => list.map((item) => item.id === draggingIdRef.current
      ? { ...item, position: [x, z] as [number, number] } : item));
    setCritters((list) => list.map((item) => item.id === draggingIdRef.current
      ? { ...item, position: [x, z] as [number, number] } : item));
  }, []);

  const rotateSelected = useCallback(() => {
    setPlacedItems((list) =>
      list.map((item) => (item.id === selectedItemId ? { ...item, rotY: item.rotY + Math.PI / 4 } : item)),
    );
  }, [selectedItemId]);

  const removeSelected = useCallback(() => {
    setPlacedItems((list) => list.filter((item) => item.id !== selectedItemId));
    setCritters((list) => list.filter((item) => item.id !== selectedItemId));
    setSelectedItemId(null);
  }, [selectedItemId]);

  const selIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedPlaced = placedItems.find((item) => item.id === selectedItemId) ?? null;
  const pickupCritter = useCallback((id: string) => {
    const critter = critters.find((item) => item.id === id);
    if (!critter) return;
    setCritters((items) => {
      const remaining = items.filter((item) => item.id !== id);
      if (critter.name !== "小鸭" || remaining.some((item) => item.pickup === "duck")) return remaining;
      return [...remaining, { ...critter, id: `farm-duck-${Date.now()}`, position: [critter.position[0] + 3, critter.position[1] + 3] }];
    });
    if (combatAimRef.current.equipped) {
      setGunEquipped(false);
      combatAimRef.current.aiming = false;
      gunAimingRef.current = false;
      setGunAiming(false);
    }
    setHeldItem({ name: critter.name, geometry: critter.geometry, map: null, source: "prop", key: critter.pickup, fromCritters: [critter] });
    setHeldPosY(0);
    setHeldOffset([0, 0]);
    setHeldRot(0);
    setStatus({ kind: "ready", fileName: critter.name, message: `捡到${critter.name}，可用 Y/F 放下` });
    setItemMode("normal");
    setSelectedItemId(null);
  }, [critters]);

  const showSelectionInFeudal3d = useCallback(() => {
    try {
      if (!selectedPlaced) return;
      const holder = new THREE.Mesh(selectedPlaced.geometry);
      holder.position.set(selectedPlaced.position[0], 0, selectedPlaced.position[1]);
      holder.rotation.y = selectedPlaced.rotY;
      holder.updateMatrixWorld(true);
      openFeudal3dWithMesh(selectedPlaced.name, holder, 8);
    } catch (e) {
      setStatus({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }, [selectedPlaced]);

  return (
    <div className="endfield-page">
      <ErrorBoundary>
      <div
        className={dragging ? "endfield-stage endfield-stage--drag" : "endfield-stage"}
        onDrop={onDrop}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
      >
        <Canvas
          shadows={Boolean(stage?.userData.feudalworldBuiltin || stage?.userData.feudalworldStairGym)}
          flat={!Boolean(stage?.userData.feudalworldBuiltin || stage?.userData.feudalworldStairGym)}
          camera={{ position: [6, 5, 8], fov: 55, near: 0.5, far: SCENE_FAR }}
          dpr={[1, 1.5]}
          gl={{ antialias: true, alpha: false }}
          style={{ width: "100%", height: "100%", background: CLEAR }}
          onPointerMissed={() => {
            if (draggingId) return;
            setSelectedItemId(null);
          }}
          onCreated={({ gl, scene }) => {
            const color = new THREE.Color(CLEAR);
            scene.background = color;
            scene.fog = null;
            gl.setClearColor(color, 1);
          }}
        >
          <EndfieldScene
            look={worldLook}
            model={model}
            showSkeleton={showSkeleton}
            bounds={bounds}
            resetKey={resetKey}
            helper={sharedHelper as MmdHelperLike | null}
            companionEnabled={companionEnabled}
            companionSleeping={companionSleeping}
            companionCommand={companionCommand}
            companionModel={companionModel}
            onCompanionStatus={updateCompanionStatus}
            playing={playing}
            onPadChange={setPadConnected}
            placedItems={[...placedItems, ...critters]}
            assemblySims={assemblySimsRef.current}
            selectedItemId={selectedItemId}
            selectedIds={selIdSet}
            nearItemId={nearItemId}
            objectSelPart={
              itemMode === "object" && (objectStage === "parts" || objectStage === "part")
                ? { id: objectTargetId, i: objectStage === "part" ? objectPart : objectIndex }
                : null
            }
            focusItemId={itemMode === "object" && objectStage === "items" ? (objectItemIds[objectIndex] ?? null) : null}
            pickupEnabled={itemMode === "normal" && !draggingId && !heldItem && !gunEquipped}
            padConnected={padConnected}
            promptEl={promptElRef}
            labelsEl={nearLabelsRef}
            onLabelPick={(id) => {
              const target = placedItems.find((it) => it.id === id);
              const quadSeat = target?.key === DRIVING_SEAT_KEY && target.quadMount && modelRef.current
                ? quadSeatNearPlayer(modelRef.current.position, placedItems)
                : null;
              if (quadSeat) {
                setObjectItemIds([]);
                setObjectTargetId(QUAD_OBJECT_ID);
              } else {
                setObjectItemIds([id]);
                setObjectTargetId(id);
              }
              setObjectStage("actions");
              setObjectIndex(0);
              setObjectPart(0);
              setItemMode("object");
            }}
            onNearItem={setNearItemId}
            onPickupCritter={pickupCritter}
            draggingId={draggingId}
            onItemDown={(id) => {
              if (selectedItemId === id) setItemDragging(id);
              else {
                setSelectedItemId(id);
                setItemDragging(null);
              }
            }}
            onGroundMove={onGroundMove}
            onDragUp={() => setItemDragging(null)}
            heldItem={heldItem}
            heldPosY={heldPosY}
            heldOffset={heldOffset}
            heldRot={heldRot}
            onNudgeHeld={nudgeHeldItem}
            itemRamps={itemRamps}
            itemMeshes={placedMeshMap.current}
            itemMode={itemMode}
            overlayOpen={kaoyanOpen || Boolean(f3dEdit)}
            firstPerson={firstPerson}
            headY={bounds ? bounds.cy + bounds.radius * 0.8 : 18.6}
            tpDist={viewSettings.tpDist}
            tpHeight={viewSettings.tpHeight}
            fpFov={viewSettings.fpFov}
            viewPanelOpen={viewPanel}
            restPose={restPose}
            combatAim={combatAimRef.current}
            gunEquipped={gunEquipped}
            rangeShot={rangeShot}
            cameraRef={gameCameraRef}
            stage={stage}
            sceneName={sceneName}
            sceneHasVegetation={sceneHasVegetation}
            onNudgeItem={nudgeSelectedItem}
          />
          <ProjectorBridge out={projectRef} />
        </Canvas>
        {!stage ? <div className="endfield-loading"><span>场景加载中…</span></div> : null}
        <div className="feudalworld-look" role="group" aria-label="画面风格">
          <span>画面风格</span>
          {(["toon", "cinematic", "megascan"] as const).map(look => (
            <button key={look} type="button" aria-pressed={worldLook === look}
              onClick={() => { setWorldLook(look); saveWorldLook(look); }}>
              {look === "toon" ? "卡通" : look === "cinematic" ? "电影" : "写实"}
            </button>
          ))}
        </div>
        {stage?.userData.feudalworldBuiltin ? (
          <VillageMinimap stage={stage} player={model} />
        ) : null}
        {stage?.userData.feudalworldStairGym ? <QuadPanel /> : null}
        <div className="endfield-nearlabels" ref={nearLabelsRef} />
        <div className="endfield-pickup-prompt" ref={promptElRef}>
          <span className="endfield-pickup-key">Y</span>
          <span>
            {padConnected ? "Y 拾取" : "F 拾取"} <span className="endfield-pickup-name"></span>
          </span>
        </div>
        {gunEquipped ? <div className={gunAiming ? "endfield-aim-crosshair endfield-aim-crosshair--aiming" : "endfield-aim-crosshair"}><span /></div> : null}
        {itemMode === "object" ? (
          objectStage === "items" ? (
            <NearbyItemChips
              items={objectItemIds
                .map((id) => placedItems.find((it) => it.id === id))
                .filter((it): it is PlacedItem => Boolean(it))}
              index={objectIndex}
              hint={padConnected ? "就近物品：摇杆选择 · A 确认 · B 返回" : "就近物品：点击选择 · Esc 返回"}
              project={projectRef}
              onHover={setObjectIndex}
              onPick={(i) => objectMenuRows()[i]?.run()}
              feetY={modelRef.current?.position.y ?? 0}
            />
          ) : (
            <ObjectWindow
              title={objectStage === "assembly" || objectStage === "move" ? "父级界面" : objectStage === "parts" || objectStage === "part" ? "零件" : "物体"}
              subtitle={objectSubtitle()}
              rows={objectMenuRows()}
              index={objectIndex}
              onHover={setObjectIndex}
              onBack={objectBack}
              repeatRows={objectStage === "size" || objectStage === "move"}
              hint={objectStage === "move" ? "摇杆/方向键 整组移动 · 按住连移 · 升降选菜单行 · B/Esc 返回" : undefined}
            />
          )
        ) : null}
        {itemMode === "cmd" ? (
          <div className="endfield-cmdbar" role="menu" aria-label="命令栏">
            <span className="endfield-cmdbar-key">{padConnected ? "LT" : "Q"}</span>
            {cmdRows().map((row, i) => (
              <button
                key={row.id}
                type="button"
                role="menuitem"
                className={i === cmdIndex ? "endfield-cmd endfield-cmd--active" : "endfield-cmd"}
                onMouseEnter={() => setCmdIndex(i)}
                onClick={row.run}
              >
                {row.label}
              </button>
            ))}
            <span className="endfield-cmdbar-hint">摇杆选择 · A/回车执行 · B/Esc 关闭</span>
          </div>
        ) : null}
        {itemMode === "marquee" ? (
          <div
            className="endfield-marquee-layer"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const rect = e.currentTarget.getBoundingClientRect();
              mqMouseRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
              mqAnchorRef.current = null;
            }}
            onPointerMove={(e) => {
              const start = mqMouseRef.current;
              const rel = mqRectElRef.current;
              if (!start || !rel) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const x = e.clientX - rect.left;
              const y = e.clientY - rect.top;
              rel.style.display = "block";
              rel.style.left = `${Math.min(start.x, x)}px`;
              rel.style.top = `${Math.min(start.y, y)}px`;
              rel.style.width = `${Math.abs(x - start.x)}px`;
              rel.style.height = `${Math.abs(y - start.y)}px`;
            }}
            onPointerUp={(e) => {
              const start = mqMouseRef.current;
              if (!start) return;
              const rect = e.currentTarget.getBoundingClientRect();
              finishMarquee(start.x, start.y, e.clientX - rect.left, e.clientY - rect.top);
            }}
          >
            <div ref={mqRectElRef} className="endfield-marquee-rect" style={{ display: "none" }} />
            <div ref={mqCursorElRef} className="endfield-marquee-cursor" style={{ display: "none" }}>
              <span />
            </div>
            <div className="endfield-marquee-tip">
              {padConnected ? "框选：摇杆移准星 · A 定两角 · B 返回" : "框选：拖出方框圈住物品 · Esc 返回"}
            </div>
          </div>
        ) : null}
        {selectedIds.length && itemMode !== "marquee" ? (
          <div className="endfield-selcount">
            已选 {selectedIds.length} 件{padConnected ? " · LT 命令" : " · Q 命令"}
            <span className="endfield-sel-actions">
              <button
                type="button"
                className="endfield-sel-btn"
                onClick={() => cmdRowsRef.current().find((r) => r.id === "pickup")?.run()}
              >
                拿起
              </button>
              <button
                type="button"
                className="endfield-sel-btn endfield-sel-btn--danger"
                onClick={() => cmdRowsRef.current().find((r) => r.id === "del")?.run()}
              >
                删除
              </button>
              <button
                type="button"
                className="endfield-sel-btn"
                onClick={() => cmdRowsRef.current().find((r) => r.id === "clear")?.run()}
              >
                取消
              </button>
            </span>
          </div>
        ) : null}
        {itemMode === "wheel" ? (
          <div className="endfield-wheel">
            <div className="endfield-wheel-ring" role="menu" aria-label="圆形菜单">
              <span className="endfield-wheel-core">菜单</span>
              {WHEEL_CHOICES.map((choice, i) => {
                const angle = (i / WHEEL_CHOICES.length) * Math.PI * 2 - Math.PI / 2;
                return (
                  <button
                    key={choice.label}
                    type="button"
                    role="menuitem"
                    className={i === wheelIndex ? "endfield-wheel-btn endfield-wheel-btn--active" : "endfield-wheel-btn"}
                    style={{
                      left: `${50 + Math.cos(angle) * 38}%`,
                      top: `${50 + Math.sin(angle) * 38}%`,
                    }}
                    onMouseEnter={() => setWheelIndex(i)}
                    onClick={() => {
                      if (i === 4) { setKaoyanOpen(true); return; }
                      if (i === 3) { setContactSelected(false); setItemMode("contacts"); return; }
                      if (i === 0) {
                        setMenuPage(0);
                        setMenuIndex(0);
                        setItemMode("inventory");
                        return;
                      }
                      if (i === 2) {
                        const at = scenes.findIndex((row) => row.name === sceneName);
                        setSceneIndex(at >= 0 ? at : 0);
                        setItemMode("scene");
                        return;
                      }
                      const modelAt = modelChoices.findIndex((row) => row.path === selectedPmx);
                      setCharCol(0);
                      setCharIndex(modelAt >= 0 ? modelAt : 0);
                      setItemMode("character");
                    }}
                  >
                    <strong>{choice.label}</strong>
                    <span>{choice.hint}</span>
                  </button>
                );
              })}
            </div>
            <p className="endfield-wheel-hint">摇杆选择 · A/回车进入 · B/Esc 关闭</p>
          </div>
        ) : null}
        {kaoyanOpen ? (
          <div style={{ position: "fixed", inset: 0, zIndex: 10000, background: "#f4f6f8" }}>
            <iframe
              src="/index.html?initialTab=kaoyanMath&from=endfield"
              title="考研数学"
              style={{ border: 0, width: "100%", height: "100%" }}
            />
            <button
              type="button"
              onClick={() => setKaoyanOpen(false)}
              style={{
                position: "absolute",
                top: 10,
                right: 12,
                zIndex: 2,
                padding: "6px 14px",
                borderRadius: 8,
                border: "1px solid #2a7a5c",
                background: "#fff",
                color: "#2a7a5c",
                font: "inherit",
                fontSize: "0.85rem",
                cursor: "pointer",
                boxShadow: "0 1px 4px rgba(0,0,0,0.15)",
              }}
            >
              ✕ 返回小镇
            </button>
          </div>
        ) : null}
        {f3dEdit ? (
          <div style={{ position: "fixed", inset: 0, zIndex: 10001, background: "#f4f6f8" }}>
            <iframe
              ref={f3dFrameRef}
              src="/index.html?initialTab=feudal3d&from=endfield"
              title={`Feudal3D 装配 · ${f3dEdit.name}`}
              style={{ border: 0, width: "100%", height: "100%" }}
            />
            <button
              type="button"
              onClick={() => closeF3dEditRef.current()}
              style={{
                position: "absolute",
                top: 10,
                right: 12,
                zIndex: 2,
                padding: "6px 14px",
                borderRadius: 8,
                border: "1px solid #2a7a5c",
                background: "#fff",
                color: "#2a7a5c",
                font: "inherit",
                fontSize: "0.85rem",
                cursor: "pointer",
                boxShadow: "0 1px 4px rgba(0,0,0,0.15)",
              }}
            >
              ✕ 返回小镇
            </button>
          </div>
        ) : null}
        {itemMode === "scene" ? (
          <div className="endfield-inventory">
            <div className="endfield-inventory-panel endfield-char-panel">
              <div className="endfield-inventory-head">
                <strong>场景</strong>
                <div className="endfield-inv-nav">
                  <button type="button" onClick={() => setItemMode("wheel")}>
                    返回
                  </button>
                </div>
              </div>
              <div className="endfield-char-cols">
                <section className="endfield-char-col endfield-char-col--active">
                  <h3>场景库</h3>
                  <div className="endfield-char-list">
                    {scenes.length === 0 ? (
                      <p className="endfield-char-empty">场景库是空的：C:\my_data\endfield_mods\scenes</p>
                    ) : null}
                    {scenes.map((row, i) => (
                      <button
                        key={row.name}
                        type="button"
                        className={
                          i === sceneIndex
                            ? "endfield-char-row endfield-char-row--active"
                            : row.name === sceneName
                              ? "endfield-char-row endfield-char-row--current"
                              : "endfield-char-row"
                        }
                        onMouseEnter={() => setSceneIndex(i)}
                        onClick={() => pickScene(row.name)}
                      >
                        {row.name}
                        <span style={{ opacity: 0.55, marginLeft: 8 }}>
                          {row.kind === "pmx" ? "PMX" : row.kind === "glb" ? "GLB" : "地形"}
                          {row.hasVegetation ? " · 植被" : ""}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              </div>
              <p className="endfield-inventory-hint">摇杆上下选择 · A/回车换场景 · B/Esc 返回</p>
            </div>
          </div>
        ) : null}
        {itemMode === "contacts" ? <CompanionPanel sleeping={companionSleeping} onSleepChange={setCompanionSleeping} messages={companionMessages} selected={contactSelected} onSelect={() => { setContactIndex(0); setContactSelected(true); }} onBack={() => contactSelected ? setContactSelected(false) : setItemMode("wheel")} enabled={companionEnabled} onToggle={() => setCompanionEnabled((enabled) => !enabled)} status={companionStatus} padIndex={contactIndex} modelPath={companionModel} modelChoices={modelChoices} onModelChange={setCompanionModel} onCommand={sendCompanionCommand} /> : null}
        {itemMode === "character" ? (
          <div className="endfield-inventory">
            <div className="endfield-inventory-panel endfield-char-panel">
              <div className="endfield-inventory-head">
                <strong>人物</strong>
                <div className="endfield-inv-nav">
                  <button type="button" onClick={() => setItemMode("wheel")}>
                    返回
                  </button>
                </div>
              </div>
              <div className="endfield-char-cols">
                <section className={charCol === 0 ? "endfield-char-col endfield-char-col--active" : "endfield-char-col"}>
                  <h3>模型库</h3>
                  <div className="endfield-char-list">
                    {modelChoices.length === 0 ? <p className="endfield-char-empty">模型库是空的：{MODELS_DIR_HINT}</p> : null}
                    {modelChoices.map((row, i) => (
                      <button
                        key={row.path}
                        type="button"
                        className={
                          charCol === 0 && i === charIndex
                            ? "endfield-char-row endfield-char-row--active"
                            : row.path === selectedPmx
                              ? "endfield-char-row endfield-char-row--current"
                              : "endfield-char-row"
                        }
                        onMouseEnter={() => {
                          setCharCol(0);
                          setCharIndex(i);
                        }}
                        onClick={() => pickModel(row.path)}
                      >
                        {row.label}
                      </button>
                    ))}
                  </div>
                </section>
                <section className={charCol === 1 ? "endfield-char-col endfield-char-col--active" : "endfield-char-col"}>
                  <h3>动作</h3>
                  <p className="endfield-char-empty">自带站立、走路、跑步、跳跃。Shift / 按下左摇杆切换走/跑；空格 / 手柄 A 跳跃。VMD 可替换行走或跑步动作。</p>
                  <div className="endfield-char-list">
                    {motions.length === 0 ? <p className="endfield-char-empty">还没有 VMD 动作</p> : null}
                    {motions.map((row, i) => (
                      <button
                        key={row.file}
                        type="button"
                        className={
                          charCol === 1 && i === charIndex
                            ? "endfield-char-row endfield-char-row--active"
                            : row.file === loadedMotion
                              ? "endfield-char-row endfield-char-row--current"
                              : "endfield-char-row"
                        }
                        onMouseEnter={() => {
                          setCharCol(1);
                          setCharIndex(i);
                        }}
                        onClick={() => pickMotion(row.file)}
                      >
                        {row.name}
                      </button>
                    ))}
                  </div>
                </section>
              </div>
              <div className="endfield-char-actions">
                <button
                  type="button"
                  className="endfield-btn"
                  onClick={() =>
                    void Promise.all([fetchLists(), refreshF3dItems()]).then(([lists]) => {
                      if (lists) setStatus({ kind: "idle", message: "模型/动作/物品清单已刷新" });
                    })
                  }
                >
                  刷新列表
                </button>
                <button type="button" className="endfield-btn" onClick={() => fileInputRef.current?.click()}>
                  导入 FBX/GLB
                </button>
                <button type="button" className="endfield-btn" onClick={() => motionInputRef.current?.click()}>
                  导入 VMD 动作
                </button>
                <button type="button" className="endfield-btn" disabled={!model} aria-pressed={showSkeleton} onClick={() => setShowSkeleton((shown) => !shown)}>
                  {showSkeleton ? "隐藏骨架" : "显示骨架"}
                </button>
                <button
                  type="button"
                  className="endfield-btn"
                  disabled={!loadedMotion}
                  onClick={() => setPlaying((p) => !p)}
                >
                  {playing ? "关闭自动播放" : "自动播放"}
                </button>
                <button type="button" className="endfield-btn" disabled={!model} onClick={() => setResetKey((k) => k + 1)}>
                  重置视角
                </button>
                <button
                  type="button"
                  className="endfield-btn"
                  disabled={!model}
                  onClick={() => {
                    disposeModel();
                    setStatus(IDLE_STATUS);
                  }}
                >
                  清除
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".fbx,.glb,.gltf,model/gltf-binary,model/gltf+json"
                  hidden
                  onChange={onFileChange}
                />
                <input ref={motionInputRef} type="file" accept=".vmd" hidden onChange={onMotionFileChange} />
              </div>
              <p className={`endfield-motion-status endfield-motion-status--${status.kind}`} role={status.kind === "error" ? "alert" : "status"}>
                {status.message}
              </p>
              <p className="endfield-motion-help">VMD 用于 MMD / PMX 骨架；FBX、GLB 的其他骨架需要重定向，不能只靠骨名通用。角色位移由键盘或手柄控制。</p>
              <div className="endfield-inventory-hint">左右选模型或动作 · 上下移动 · A/点击换上 · B 返回菜单</div>
            </div>
          </div>
        ) : null}
        {itemMode === "inventory" ? (
          <div className="endfield-inventory">
            <div className="endfield-inventory-panel">
              <div className="endfield-inventory-head">
                <strong>物品栏</strong>
                <div className="endfield-inv-nav">
                  <button type="button" onClick={() => setItemMode("wheel")}>
                    返回
                  </button>
                  <button type="button" onClick={() => { setMenuPage((p) => (p - 1 + menuPages) % menuPages); setMenuIndex(0); }}>
                    ‹
                  </button>
                  <span>
                    {shownItems.length} 件 · {menuPage + 1}/{menuPages}
                  </span>
                  <button type="button" onClick={() => { setMenuPage((p) => (p + 1) % menuPages); setMenuIndex(0); }}>
                    ›
                  </button>
                </div>
              </div>
              <div
                className={menuFocus === "cats" ? "endfield-inv-cats endfield-inv-cats--focus" : "endfield-inv-cats"}
                role="tablist"
                aria-label="物品类别"
              >
                {INV_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={invCategory === cat.id}
                    className={
                      invCategory === cat.id
                        ? menuFocus === "cats"
                          ? "endfield-inv-cat endfield-inv-cat--active endfield-inv-cat--focus"
                          : "endfield-inv-cat endfield-inv-cat--active"
                        : "endfield-inv-cat"
                    }
                    onClick={() => {
                      setInvCategory(cat.id);
                      setMenuPage(0);
                      setMenuIndex(0);
                    }}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
              <div className="endfield-inventory-grid">
                {shownItems.slice(menuPage * INV_PER_PAGE, menuPage * INV_PER_PAGE + INV_PER_PAGE).map((item, i) => (
                  <button
                    key={item.id}
                    type="button"
                    className={menuFocus === "grid" && i === menuIndex ? "endfield-inv-cell endfield-inv-cell--active" : "endfield-inv-cell"}
                    title={item.source === "project" ? item.key : item.name}
                    onClick={() => {
                      const critter = critters.find((entry) => entry.id === item.id);
                      if (critter) { setItemMode("normal"); pickupCritter(critter.id); }
                      else pickInvItem(item);
                    }}
                  >
                    <InventoryThumb item={item} rev={thumbRev} />
                    <span className="endfield-inv-name">{item.key === RANGE_GUN_KEY ? `${item.name}${gunEquipped ? "（已装备）" : ""}` : item.name}</span>
                  </button>
                ))}
                {shownItems.length === 0 ? (
                  <p className="endfield-inv-empty">
                    {invCategory === "recent" ? "还没有 Feudal3D 最近项目。打开或保存一次 .f3d.json 后会出现在这里。" : "这一类还没有物品。"}
                  </p>
                ) : (
                  Array.from({ length: Math.max(0, INV_PER_PAGE - shownItems.slice(menuPage * INV_PER_PAGE, (menuPage + 1) * INV_PER_PAGE).length) }).map((_, i) => (
                    <span key={`empty-${i}`} className="endfield-inv-cell endfield-inv-cell--empty" />
                  ))
                )}
              </div>
              <div className="endfield-inventory-hint">
                {thumbHint && invCategory === "parts" ? <div>{thumbHint}</div> : null}
                LB/RB 切换类别 · 摇杆上移到类别后左右换 · 摇杆顶边翻页 · A/回车 拿起/装备 · B/Esc 返回菜单
              </div>
            </div>
          </div>
        ) : null}
        {viewPanel ? (
          <div className="endfield-viewpanel">
            <div className="endfield-viewpanel-head">
              <strong>视角调节</strong>
              <button type="button" onClick={() => setViewPanel(false)} aria-label="关闭">
                ×
              </button>
            </div>
            <div className={viewIndex === 0 ? "endfield-viewpanel-modes endfield-viewpanel-modes--active" : "endfield-viewpanel-modes"}>
              <button
                type="button"
                className={firstPerson ? "" : "endfield-viewmode--on"}
                onClick={() => setFirstPerson(false)}
              >
                第三人称
              </button>
              <button
                type="button"
                className={firstPerson ? "endfield-viewmode--on" : ""}
                onClick={() => setFirstPerson(true)}
              >
                第一人称
              </button>
            </div>
            <label className={viewIndex === 1 ? "endfield-view-row endfield-view-row--active" : "endfield-view-row"}>
              <span>镜头距离</span>
              <input
                type="range"
                min={12}
                max={800}
                step={1}
                value={viewSettings.tpDist}
                onChange={(e) => setViewSettings((s) => ({ ...s, tpDist: Number(e.target.value) }))}
                disabled={firstPerson}
              />
              <em>{viewSettings.tpDist}</em>
            </label>
            <label className={viewIndex === 2 ? "endfield-view-row endfield-view-row--active" : "endfield-view-row"}>
              <span>镜头高度</span>
              <input
                type="range"
                min={2}
                max={400}
                step={1}
                value={viewSettings.tpHeight}
                onChange={(e) => setViewSettings((s) => ({ ...s, tpHeight: Number(e.target.value) }))}
                disabled={firstPerson}
              />
              <em>{viewSettings.tpHeight}</em>
            </label>
            <label className={viewIndex === 3 ? "endfield-view-row endfield-view-row--active" : "endfield-view-row"}>
              <span>第一人称视野</span>
              <input
                type="range"
                min={50}
                max={100}
                step={1}
                value={viewSettings.fpFov}
                onChange={(e) => setViewSettings((s) => ({ ...s, fpFov: Number(e.target.value) }))}
                disabled={!firstPerson}
              />
              <em>{viewSettings.fpFov}</em>
            </label>
            <p className="endfield-viewpanel-hint">摇杆上下选行 · 左右调值（按住连调）· A 切人称 · B 返回</p>
          </div>
        ) : null}
        {selectedPlaced ? (
          <div className="endfield-itemchip">
            <span title={selectedPlaced.name}>选中：{selectedPlaced.name}</span>
            <span className="endfield-itemchip-hint">WASD/摇杆挪位置 · 再点按住拖动 · B/Esc 取消选中</span>
            {selectedPlaced.key === "eng-elevator" ? (
              <button
                type="button"
                onClick={() => {
                  liftRecallFlag.current = selectedPlaced.id;
                  setSelectedItemId(null);
                }}
              >
                降到我位置
              </button>
            ) : null}
            {selectedPlaced.key === "eng-platform" || selectedPlaced.key === "eng-glass-platform" ? (
              <button
                type="button"
                onClick={() => {
                  setObjectTargetId(selectedPlaced.id);
                  setObjectStage("size");
                  setObjectIndex(0);
                  setItemMode("object");
                  setSelectedItemId(null);
                }}
              >
                修改长宽
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                pickupPlaced(selectedPlaced);
                setSelectedItemId(null);
              }}
            >
              拿起
            </button>
            <button type="button" onClick={rotateSelected}>
              旋转45°
            </button>
            <button type="button" onClick={removeSelected}>
              删除
            </button>
            <button type="button" className="endfield-itemchip-go" onClick={showSelectionInFeudal3d}>
              在 Feudal3D 中显示
            </button>
          </div>
        ) : null}
        {liftCallId ? (
          <div className="endfield-itemchip endfield-itemchip--lift">
            <span>电梯</span>
            <button type="button" onClick={() => { liftRecallFlag.current = liftCallId; }}>
              降到我位置
            </button>
          </div>
        ) : null}
        {dragging ? <div className="endfield-drop-overlay">松开以导入模型</div> : null}
        {!model && status.kind !== "loading" ? (
          <div className="endfield-empty">
            <p>按 三杠键（键盘 I）打开菜单，在「人物」里选择角色，或将 .fbx / .glb / .gltf 拖到此处</p>
            <p className="endfield-empty-sub">模型库目录：{MODELS_DIR_HINT}</p>
          </div>
        ) : null}
      </div>
      </ErrorBoundary>
    </div>
  );
}

function nextBoundsReady(object: THREE.Object3D): boolean {
  return computeBounds(object) !== null;
}
