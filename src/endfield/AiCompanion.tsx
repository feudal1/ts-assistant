import { StickerMessage } from "../feudalworld/StickerMessage";
import { Html } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { clone as cloneSkeleton } from "three/examples/jsm/utils/SkeletonUtils.js";
import ModelPicker from "../ModelPicker";
import { buildHexapod } from "../feudalworld/hexapod";
import { HexapodPhysics } from "../feudalworld/hexapodPhysics";
import { createVillagePlayer } from "../feudalworld/villageWorld";
import { carOf, enterCarPassenger, exitCar, syncCarRider } from "../feudalworld/car";
import { seatRider, standable } from "../feudalworld/horse";
import { quadControl } from "../feudalworld/quadControl";
import { enterQuadPassenger, exitQuadPassenger, quadPassengerOf, syncQuadPassenger } from "../feudalworld/quadPassenger";
import { groundHeight, moveInWorld, type WorldCollision } from "../feudalworld/worldPhysics";
import { createLocomotionClips, installLocomotion, LIGHTWEIGHT_CHARACTER, updateLocomotion, type LocomotionRuntime } from "./locomotion";
import { loadObjFromUrl, loadPmxFromUrl, resetToBindPose, visualYawOffsetForPmxPath } from "./modelLoader";

type Decision = { action: "follow" | "wait" | "explore" | "jump"; say: string; sticker?: string; model?: string };
export type CompanionCommand = { id: number; message: string };
export type CompanionModelChoice = { path: string; label: string };
export const HEXAPOD_COMPANION = "builtin:hexapod";

type HumanoidVisual = {
  visual: THREE.Object3D;
  runtime?: LocomotionRuntime;
  /** true=几何和材质归这个实例独有，切换时可释放；PMX 克隆共享缓存资源，不能 dispose */
  owned: boolean;
};
type CompanionBody = {
  root: THREE.Group;
  physics?: HexapodPhysics;
  humanoid?: HumanoidVisual;
};

function apiUrl(segments: string[]): string {
  return `/api/endfield/${segments.map((seg) => encodeURIComponent(seg)).join("/")}`;
}

function disposeTree(object: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  object.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      geometries.add(node.geometry);
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
    }
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
}

function installCharacterLocomotion(object: THREE.Object3D) {
  const mixer = new THREE.AnimationMixer(object);
  return installLocomotion(object, mixer, createLocomotionClips(object));
}

/** Load a companion body from the same character library as the player, cloning PMX rigs so both can exist at once. */
async function loadHumanoidCompanion(modelPath: string): Promise<HumanoidVisual> {
  if (modelPath === LIGHTWEIGHT_CHARACTER) {
    const character = createVillagePlayer();
    character.root.name = "AI 小伴 · 河湾旅人";
    character.root.position.set(0, 0, 0);
    character.root.rotation.set(0, 0, 0);
    return { visual: character.root, runtime: installCharacterLocomotion(character.root), owned: true };
  }
  const url = apiUrl(["models", ...modelPath.split("/")]);
  if (/\.obj(?:$|\?)/i.test(modelPath)) {
    const visual = await loadObjFromUrl(url);
    visual.name = `AI 小伴 · ${modelPath.split("/").pop()}`;
    visual.position.set(0, 0, 0);
    visual.rotation.set(0, 0, 0);
    return { visual, owned: true };
  }
  if (!/\.(pmx|pmd)(?:$|\?)/i.test(modelPath)) throw new Error("伙伴模型暂支持 PMX/PMD/OBJ 或内置河湾旅人");
  const source = await loadPmxFromUrl(url);
  // The cached library mesh may already be the player's animated rig. Its userData then
  // contains the locomotion mixer back-reference, which Object3D.copy cannot serialize.
  const sourceUserData = source.userData;
  source.userData = { bindPose: sourceUserData.bindPose };
  let visual: THREE.SkinnedMesh;
  try {
    visual = cloneSkeleton(source) as THREE.SkinnedMesh;
  } finally {
    source.userData = sourceUserData;
  }
  visual.name = `AI 小伴 · ${modelPath.split("/").pop()}`;
  // SkeletonUtils copies the source object's world pose too; the controller root owns position/rotation.
  visual.position.set(0, 0, 0);
  visual.rotation.set(0, visualYawOffsetForPmxPath(modelPath), 0);
  visual.visible = true;
  visual.frustumCulled = false;
  const sourceBind = source.userData.bindPose as THREE.Vector3[] | undefined;
  visual.userData.bindPose = sourceBind?.map((position) => position.clone()) ?? visual.skeleton?.bones.map((bone) => bone.position.clone());
  resetToBindPose(visual);
  return { visual, runtime: installCharacterLocomotion(visual), owned: false };
}

export function AiCompanion({ player, stage, command, onStatus, modelPath }: {
  player: THREE.Object3D; stage: THREE.Object3D | null; command: CompanionCommand;
  onStatus: (text: string) => void;
  modelPath: string;
}) {
  const { gl, scene, camera } = useThree();
  const captureView = () => {
    gl.render(scene, camera);
    const preview = document.createElement("canvas");
    const scale = Math.min(640 / gl.domElement.width, 640 / gl.domElement.height, 1);
    preview.width = Math.max(1, Math.round(gl.domElement.width * scale));
    preview.height = Math.max(1, Math.round(gl.domElement.height * scale));
    preview.getContext("2d")!.drawImage(gl.domElement, 0, 0, preview.width, preview.height);
    return preview.toDataURL("image/jpeg", 0.65);
  };
  const body = useMemo<CompanionBody>(() => {
    const root = new THREE.Group();
    root.name = "AI 小伴";
    root.position.copy(player.position).add(new THREE.Vector3(14, 0, 8));
    return { root, physics: undefined, humanoid: undefined };
  }, [player, stage]);
  const action = useRef<Decision["action"]>("follow");
  const manualQuadExit = useRef(false);
  const sceneSummonRef = useRef<THREE.Object3D | null>(null);
  const target = useRef(new THREE.Vector3());
  const jump = useRef({ offset: 0, velocity: 0 });
  const [say, setSay] = useState("主人，我是你的旅伴小伴。");
  const context = useRef({ player, stage, body, onStatus, captureView });
  context.current = { player, stage, body, onStatus, captureView };

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    let added: THREE.Object3D | undefined;
    let addedOwned = false;
    body.root.name = modelPath === HEXAPOD_COMPANION ? "AI六足机器人" : "AI 小伴";
    if (modelPath === HEXAPOD_COMPANION) {
      fetch("/api/endfield/hexapod", { signal: controller.signal }).then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "模型加载失败");
        const loaded = buildHexapod(data.components, data.definition);
        if (!alive) { disposeTree(loaded.model); return; }
        added = loaded.model;
        addedOwned = true;
        body.root.add(loaded.model);
        body.physics = new HexapodPhysics(body.root, loaded, stage?.userData.feudalworldCollision, () => {
          const destination = action.current === "follow" ? player.position : target.current;
          const dx = destination.x-body.root.position.x, dz = destination.z-body.root.position.z;
          const distance = Math.hypot(dx,dz), stop = action.current === "follow" ? 18 : 3;
          if (body.physics?.state?.fallen || !["follow","explore"].includes(action.current) || distance <= stop) return [0,0,0];
          const front = new THREE.Vector3(0,0,1).applyQuaternion(body.root.quaternion);
          const delta = Math.atan2(dx,dz)-Math.atan2(front.x,front.z);
          const yawError = Math.atan2(Math.sin(delta),Math.cos(delta));
          const speed = data.definition.gait.speedMps * Math.max(.15, Math.cos(yawError));
          return [dx/distance*speed, -dz/distance*speed, Math.max(-.3,Math.min(.3,yawError*.8))];
        }, text => context.current.onStatus(text));
      }).catch(error => { if (alive) context.current.onStatus(String(error.message)); });
    } else {
      context.current.onStatus("正在给小伴换身体…");
      void loadHumanoidCompanion(modelPath).then((loaded) => {
        if (!alive) {
          if (loaded.owned) disposeTree(loaded.visual);
          return;
        }
        added = loaded.visual;
        addedOwned = loaded.owned;
        body.humanoid = loaded;
        body.root.add(loaded.visual);
        body.root.userData.feudalLocomotion = loaded.runtime;
        context.current.onStatus("小伴已加入：会跟随你；开赛车或四足时可以坐上副驾驶。");
      }).catch((error: unknown) => {
        if (alive) context.current.onStatus(`伙伴模型加载失败：${error instanceof Error ? error.message : String(error)}`);
      });
    }
    return () => {
      alive = false;
      controller.abort();
      body.physics?.dispose();
      body.physics = undefined;
      body.humanoid = undefined;
      delete body.root.userData.feudalLocomotion;
      if (added) {
        body.root.remove(added);
        if (addedOwned) disposeTree(added);
      }
    };
  }, [body, modelPath, player, stage]);

  useEffect(() => () => {
    const globalWindow = window as unknown as { __feudalCompanion?: THREE.Object3D };
    if (globalWindow.__feudalCompanion === body.root) delete globalWindow.__feudalCompanion;
  }, [body]);
  const history = useRef<string[]>([]);
  const request = useRef<(message?: string) => void>(() => {});
  const pending = useRef<string | undefined>(undefined);
  useEffect(() => {
    let alive = true, busy = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    let gameBuddyOnline = false;
    const canThink = () => context.current.stage?.userData.feudalworldBuiltin === true && !document.hidden;
    const markGameBuddyOffline = () => {
      gameBuddyOnline = false;
    };
    const markGameBuddyOnline = () => {
      gameBuddyOnline = true;
    };
    const roundedPosition = (object: THREE.Object3D) => ({
      x: Number(object.position.x.toFixed(2)),
      y: Number(object.position.y.toFixed(2)),
      z: Number(object.position.z.toFixed(2)),
    });
    const jumpOnce = () => {
      if (modelPath !== HEXAPOD_COMPANION && !carOf(context.current.body.root)) {
        jump.current.velocity = 66;
        jump.current.offset = Math.max(jump.current.offset, 0.01);
      }
      action.current = "wait";
    };
    const exploreNearPlayer = () => {
      target.current.copy(context.current.player.position).add(new THREE.Vector3(Math.random() * 60 - 30, 0, Math.random() * 60 - 30));
      action.current = "explore";
    };
    // 用户最近一次明确指令锁定的行动：自主思考（无用户消息的周期决策）不许覆盖，
    // 否则「跟着我」几分钟后被 AI 自己的下一轮决策改成 wait/explore，跟随就断了。
    let standingOrder: Decision["action"] | null = null;
    const applyGameBuddyCommands = (commands: unknown, fromUserMessage: boolean) => {
      if (!Array.isArray(commands)) return;
      if (!fromUserMessage && standingOrder !== null) {
        action.current = standingOrder;
        return;
      }
      for (const item of commands) {
        const name = String((item as { action?: unknown } | null)?.action ?? "").trim().toLowerCase();
        if (name === "follow") action.current = "follow";
        else if (name === "wait" || name === "stop") action.current = "wait";
        else if (name === "explore" || name === "wander") exploreNearPlayer();
        else if (name === "jump") jumpOnce();
        if (fromUserMessage && ["follow", "wait", "stop", "explore", "wander"].includes(name)) {
          standingOrder = name === "stop" ? "wait" : name === "wander" ? "explore" : name as Decision["action"];
        }
      }
    };
    const gameBuddyState = (message?: string) => {
      const current = context.current;
      const playerCar = carOf(current.player);
      const companionCar = carOf(current.body.root);
      return {
        you: {
          pos: roundedPosition(current.player),
          in_vehicle: Boolean(playerCar),
          health: 100,
        },
        ped: {
          pos: roundedPosition(current.body.root),
          in_vehicle: Boolean(companionCar),
          action: action.current,
        },
        context: {
          source: "feudalworld",
          scene: current.stage?.userData.feudalworldBuiltin ? "河湾小镇" : "当前场景",
          same_vehicle: Boolean(playerCar && companionCar && playerCar.car === companionCar.car),
          vehicle: playerCar ? "赛车" : null,
          model: modelPath,
          units: "FeudalWorld 世界单位；x/z 为水平坐标，y 为高度",
        },
        events: message ? [{ type: "user_text", text: message }] : [],
      };
    };
    const decideGameBuddy = async (message: string | undefined, current: typeof context.current) => {
      const response = await fetch("/api/game-buddy/aiped-state", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify(gameBuddyState(message)),
      });
      const data = await response.json() as { online?: boolean; say?: string; commands?: unknown; user?: boolean; message?: string };
      if (!response.ok || data.online === false) {
        markGameBuddyOffline();
        return false;
      }
      markGameBuddyOnline();
      if (!alive) return true;
      applyGameBuddyCommands(data.commands, Boolean(message) || data.user === true);
      const text = String(data.say ?? "").trim();
      if (text) {
        setSay(text);
        history.current = [...history.current, `小伴：${text}`].slice(-8);
        current.onStatus(`AI陪玩 · ${text}`);
      } else if (message) {
        current.onStatus("AI陪玩已收到");
      }
      return true;
    };
    // 小伴的大脑统一是 game-buddy（与 GTA5/RE4 陪玩同一入口），不再回退旧的本地 LLM 接口。
    // 离线时心跳照样 POST（chat-proxy 看守据此自动拉起 game-buddy），几秒后自动恢复。
    let offlineNoticeAt = 0;
    const decide = async (message?: string) => {
      if (!canThink()) return;
      if (busy) { if (message) pending.current = message; return; }
      busy = true;
      clearTimeout(timer);
      const current = context.current;
      if (message) {
        current.onStatus("小伴思考中…");
        history.current = [...history.current, `用户：${message}`].slice(-8);
      }
      try {
        let routed = false;
        try {
          routed = await decideGameBuddy(message, current);
        } catch {
          markGameBuddyOffline();
        }
        if (!routed && alive) {
          const now = Date.now();
          if (message || now - offlineNoticeAt > 30_000) {
            offlineNoticeAt = now;
            current.onStatus("陪玩程序未在线，正在自动拉起，几秒后再试…");
          }
        }
      } catch (error) {
        if (alive) { current.onStatus(`小伴暂时无法思考：${error instanceof Error ? error.message : String(error)}`); }
      } finally {
        busy = false;
        if (alive && canThink()) {
          const queued = pending.current; pending.current = undefined;
          if (queued) void decide(queued);
          else timer = setTimeout(() => void decide(), 3000);
        }
      }
    };
    const visibility = () => {
      clearTimeout(timer);
      if (!document.hidden && alive && !busy) void decide();
    };
    document.addEventListener("visibilitychange", visibility);
    request.current = (message) => void decide(message);
    void decide();
    return () => { alive = false; clearTimeout(timer); controller.abort(); pending.current = undefined; document.removeEventListener("visibilitychange", visibility); };
  }, [body, modelPath]);
  useEffect(() => {
    if (!command.id) return;
    const text = command.message;
    const quadSeat = quadControl.seatMode ? quadControl.seatObject : null;
    if (/上车|坐上来|副驾驶/.test(text) && quadSeat) {
      manualQuadExit.current = false;
      enterQuadPassenger(body.root, quadSeat);
      action.current = "follow";
      setSay("好，我坐副驾驶。");
      onStatus("小伴已坐上四足副驾驶座");
      return;
    }
    if (/下车|下来/.test(text) && quadPassengerOf(body.root)) {
      manualQuadExit.current = true;
      exitQuadPassenger(body.root);
      setSay("好，我下来了。");
      onStatus("小伴已离开四足副驾驶座");
      return;
    }
    request.current(text);
  }, [command, body, onStatus]);

  useFrame((_, rawDelta) => {
    const root = body.root;
    // 召唤/换场景后的第一帧直接落到玩家身边。否则根对象是在角色回出生点之前创建的，
    // 小伴虽然“在场景里”，却会停在上一幕坐标附近，看起来像没有被召唤。
    if (sceneSummonRef.current !== stage) {
      sceneSummonRef.current = stage;
      root.position.set(player.position.x + 10, player.position.y, player.position.z + 8);
      action.current = "follow";
    }
    const delta = Math.min(rawDelta, 0.05);
    if (modelPath === HEXAPOD_COMPANION) {
      body.physics?.update(delta);
      root.userData.aiAction = action.current;
      (window as unknown as Record<string, unknown>).__feudalCompanion = root;
      return;
    }

    const collision = stage?.userData.feudalworldCollision as WorldCollision | undefined;
    const playerCar = carOf(player);
    const playerQuadSeat = quadControl.seatMode ? quadControl.seatObject : null;
    if (!playerQuadSeat) manualQuadExit.current = false;
    let ownCar = carOf(root);
    let ownQuadSeat = quadPassengerOf(root);

    // 玩家上四足驾驶台时小伴自动坐副驾驶；明确说过「下车」才在本次驾驶中保持步行。
    if (playerQuadSeat && action.current === "follow" && !manualQuadExit.current && ownQuadSeat?.seatObject !== playerQuadSeat) {
      enterQuadPassenger(root, playerQuadSeat);
      ownQuadSeat = quadPassengerOf(root);
    }

    // 玩家离开驾驶台或椅子被移除时，小伴也跟着下车，避免悬空留在座位上。
    if ((!playerQuadSeat || ownQuadSeat?.seatObject !== playerQuadSeat) && ownQuadSeat) {
      exitQuadPassenger(root);
      ownQuadSeat = undefined;
    }

    // GTA-style passenger behavior: a following companion gets into the player's car;
    // if the car is already pulling away, recall straight into the passenger seat.
    if (playerCar && action.current === "follow" && ownCar?.car !== playerCar.car) {
      const distance = Math.hypot(player.position.x - root.position.x, player.position.z - root.position.z);
      if (distance < 42 || (Math.abs(playerCar.car.speed) > 15 && distance > 8)) enterCarPassenger(root, playerCar.car);
    }
    if (!playerCar && ownCar) {
      const carY = ownCar.car.root.position.y;
      if (collision) {
        const carCollider = (stage?.userData.feudalworldCar as { collider?: unknown } | undefined)?.collider;
        const others = { ...collision, colliders: collision.colliders.filter((item) => item !== carCollider) };
        exitCar(root, (x, z) => standable(others, x, z, carY), -1);
      } else exitCar(root, undefined, -1);
    }
    ownCar = carOf(root);
    ownQuadSeat = quadPassengerOf(root);

    let moving = false;
    let actualSpeed = 0;
    let seated = false;
    if (ownQuadSeat) {
      syncQuadPassenger(root);
      seated = true;
      jump.current.offset = 0;
      jump.current.velocity = 0;
    } else if (ownCar) {
      syncCarRider(root);
      root.position.y += ownCar.lift;
      seated = true;
      jump.current.offset = 0;
      jump.current.velocity = 0;
    } else {
      const destination = action.current === "follow" ? player.position : target.current;
      const dx = destination.x - root.position.x;
      const dz = destination.z - root.position.z;
      const distance = Math.hypot(dx, dz);
      const stop = action.current === "follow" ? 12 : 3;
      // On-foot recall after a large loading/physics separation; normal walking remains collision-based.
      if (action.current === "follow" && distance > 650) {
        root.position.set(player.position.x + 10, player.position.y, player.position.z + 8);
      } else if (["follow", "explore"].includes(action.current) && distance > stop) {
        // 玩家步行 12/跑步 36：略快于步行常态跟随，落后远了提速追过跑步
        const fast = distance > 42;
        const speed = fast ? 42 : 14;
        const step = Math.min(distance - stop, speed * delta);
        const mx = dx / distance * step;
        const mz = dz / distance * step;
        const beforeX = root.position.x, beforeZ = root.position.z;
        if (collision) {
          const next = moveInWorld(root.position.x, root.position.z, mx, mz, 3.2, collision, root.position.y);
          root.position.set(next.x, root.position.y, next.z);
        } else {
          root.position.x += mx;
          root.position.z += mz;
        }
        actualSpeed = Math.hypot(root.position.x - beforeX, root.position.z - beforeZ) / Math.max(delta, 1e-4);
        moving = actualSpeed > 0.01;
        const targetYaw = Math.atan2(dx, dz);
        const turn = Math.atan2(Math.sin(targetYaw - root.rotation.y), Math.cos(targetYaw - root.rotation.y));
        root.rotation.y += turn * (1 - Math.exp(-delta * 10));
      }
      if (collision) root.position.y = groundHeight(root.position.x, root.position.z, collision, root.position.y);
      if (jump.current.velocity > 0 || jump.current.offset > 0) {
        jump.current.offset += jump.current.velocity * delta;
        jump.current.velocity -= 300 * delta;
        if (jump.current.offset <= 0 && jump.current.velocity < 0) {
          jump.current.offset = 0;
          jump.current.velocity = 0;
        }
        root.position.y += Math.max(0, jump.current.offset);
      }
    }

    const runtime = body.humanoid?.runtime;
    if (runtime) {
      const jumping = jump.current.offset > 0 || jump.current.velocity > 0;
      const state = ownQuadSeat ? "sit" : seated ? "idle" : jumping ? "jump" : moving ? (actualSpeed > 20 ? "run" : "walk") : "idle";
      updateLocomotion(runtime, state, moving ? THREE.MathUtils.clamp(actualSpeed / (state === "run" ? 40 : 13), 0.45, 1.5) : 0.5);
      runtime.mixer.update(delta);
      if (seated && !ownQuadSeat) seatRider(root);
    }
    root.userData.aiAction = seated ? "ride" : action.current;
    (window as unknown as Record<string, unknown>).__feudalCompanion = root;
  });
  return <group><primitive object={body.root} dispose={null} /><CompanionBubble root={body.root} say={say} hexapod={modelPath === HEXAPOD_COMPANION} /></group>;
}

function CompanionBubble({ root, say, hexapod }: { root: THREE.Object3D; say: string; hexapod: boolean }) {
  const anchor = useRef<THREE.Group>(null);
  useFrame(() => { anchor.current?.position.set(root.position.x, root.position.y + (hexapod ? 10 : 26), root.position.z); });
  return <group ref={anchor}><Html center distanceFactor={65} style={{ pointerEvents: "none", width: 170, textAlign: "center", background: "#fffffff0", borderRadius: 8, padding: 6, fontSize: 13, color: "#283b38" }}><strong>{hexapod ? "AI 六足" : "AI 小伴"}</strong><div><StickerMessage text={say} /></div></Html></group>;
}

export function CompanionPanel({ enabled, onToggle, status, onCommand, selected, onSelect, onBack, messages, sleeping, onSleepChange, padIndex, modelPath, modelChoices, onModelChange }: {
  enabled: boolean; onToggle: () => void; status: string; onCommand: (message: string) => void;
  selected: boolean; onSelect: () => void; onBack: () => void;
  messages: string[];
  sleeping: boolean;
  onSleepChange: (sleeping: boolean) => void;
  padIndex: number;
  modelPath: string;
  modelChoices: CompanionModelChoice[];
  onModelChange: (path: string) => void;
}) {
  const [message, setMessage] = useState("");
  const choices = [{ path: HEXAPOD_COMPANION, label: "六足机器人（实验）" }, ...modelChoices];
  const currentLabel = choices.find((choice) => choice.path === modelPath)?.label ?? modelPath;
  const commandForm = <form onSubmit={(event) => { event.preventDefault(); if (message.trim()) { onCommand(message.trim()); setMessage(""); } }}>
    <input data-pad-contact aria-label="对小伴说话" className={padIndex === 3 ? "feudalworld-pad-focus" : ""} placeholder="跟着我 / 等我 / 上车 / 去附近逛逛" value={message} maxLength={1000} onChange={(event) => setMessage(event.target.value)} />
    <button data-pad-contact type="submit" className={padIndex === 4 ? "feudalworld-pad-focus" : ""} disabled={!message.trim()}>发送</button>
  </form>;
  return <div className="endfield-inventory"><section className="endfield-inventory-panel feudalworld-contacts" aria-label="通讯录">
    <header className="endfield-inventory-head"><strong>{selected ? "AI 小伴 · 对话" : "通讯录"}</strong><button type="button" onClick={onBack}>返回</button></header>
    {!selected ? <button type="button" className={`endfield-char-row${padIndex === 0 ? " endfield-char-row--active" : ""}`} onClick={onSelect}><strong>AI 小伴</strong><span>　游戏旅伴 · {enabled ? "在场" : "未加入"} · 选择对话</span></button> : <>
    <button type="button" data-pad-contact className={padIndex === 0 ? "feudalworld-pad-focus" : ""} onClick={onToggle}>{enabled ? "移除 AI 小伴" : "加入 AI 小伴"}</button>
    {enabled && <><button type="button" data-pad-contact className={padIndex === 1 ? "feudalworld-pad-focus" : ""} aria-pressed={sleeping} onClick={() => onSleepChange(!sleeping)}>{sleeping ? "唤醒 AI" : "AI 休眠"}</button>{!sleeping && <>
      <label style={{ display: "block", margin: "8px 0" }}>伙伴形象（3D 模型）<br />
        <select value={modelPath} onChange={(event) => onModelChange(event.target.value)} style={{ width: "100%", marginTop: 4 }}>
          {choices.map((choice) => <option key={choice.path} value={choice.path}>{choice.label}</option>)}
          {!choices.some((choice) => choice.path === modelPath) ? <option value={modelPath}>{currentLabel}</option> : null}
        </select>
      </label>
      <button type="button" data-pad-contact className={padIndex === 2 ? "feudalworld-pad-focus" : ""} onClick={() => {
        const index = choices.findIndex((choice) => choice.path === modelPath);
        onModelChange(choices[(index + 1) % choices.length].path);
      }}>换一个伙伴形象</button>
      <p>小伴能跟随、等待和附近探索；你开赛车时它会自动坐上右侧座位。你坐上四足驾驶台时它会自动召回并坐副驾驶座；说「下车」或你下车后它会离开。模型库 PMX/PMD 会使用自带走跑跳骨架动作，OBJ 只作为静态身体。</p><p>AI 思考与「模型设置 → 出题」共用。</p><ModelPicker page="quiz" /><p role="status">{status || "准备加入…"}</p>
      <div className="feudalworld-contact-messages" role="log" aria-label="小伴聊天记录">{messages.length ? messages.map((line, i) => <p key={i}><StickerMessage text={line} /></p>) : <p>和小伴打个招呼吧。</p>}</div>
      {commandForm}</>}</>}</>}
    {!enabled || sleeping ? commandForm : null}
  </section></div>;
}
