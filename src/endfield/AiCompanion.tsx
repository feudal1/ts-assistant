import { Html } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import ModelPicker from "../ModelPicker";
import { buildHexapod } from "../feudalworld/hexapod";
import { groundHeight, moveInWorld } from "../feudalworld/worldPhysics";
import { JUMP_DURATION, jumpHeight } from "./locomotion";

type Decision = { action: "follow" | "wait" | "explore" | "jump"; say: string; model?: string };
export type CompanionCommand = { id: number; message: string };
export function AiCompanion({ player, stage, command, onStatus }: {
  player: THREE.Object3D; stage: THREE.Object3D | null; command: CompanionCommand;
  onStatus: (text: string) => void;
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
  const body = useMemo(() => {
    const root = new THREE.Group();
    root.name = "AI六足机器人";
    root.position.copy(player.position).add(new THREE.Vector3(14, 0, 8));
    return { root, legs: [] as THREE.Group[], phase: 0 };
  }, [player, stage]);
  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    fetch("/api/endfield/hexapod", { signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "模型加载失败");
      if (!alive) return;
      const loaded = buildHexapod(data.components);
      body.root.add(loaded.model); body.legs = loaded.legs;
    }).catch(error => { if (alive) context.current.onStatus(String(error.message)); });
    return () => { alive = false; controller.abort(); };
  }, [body]);
  const action = useRef<Decision["action"]>("follow");
  const jump = useRef(-1);
  const target = useRef(new THREE.Vector3());
  const [say, setSay] = useState("主人，我是你的六足机器人。");
  const context = useRef({ player, stage, body, onStatus, captureView });
  context.current = { player, stage, body, onStatus, captureView };
  useEffect(() => () => {
    const globalWindow = window as unknown as { __feudalCompanion?: THREE.Object3D };
    if (globalWindow.__feudalCompanion === body.root) delete globalWindow.__feudalCompanion;
  }, [body]);
  const history = useRef<string[]>([]);
  const request = useRef<(message?: string) => void>(() => {});
  const pending = useRef<string | undefined>(undefined);
  useEffect(() => () => {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    body.root.traverse((object) => {
      if (object instanceof THREE.Mesh) { geometries.add(object.geometry); materials.add(object.material as THREE.Material); }
    });
    geometries.forEach((geometry) => geometry.dispose()); materials.forEach((material) => material.dispose());
  }, [body]);
  useEffect(() => {
    let alive = true, busy = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const canThink = () => context.current.stage?.userData.feudalworldBuiltin === true && !document.hidden;
    const decide = async (message?: string) => {
      if (!canThink()) return;
      if (busy) { if (message) pending.current = message; return; }
      busy = true;
      clearTimeout(timer);
      const current = context.current;
      current.onStatus("小伴思考中…");
      try {
        const response = await fetch("/api/endfield/companion", {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
          body: JSON.stringify({ player: current.player.position, companion: current.body.root.position,
            identity: "hexapod", scene: current.stage?.userData.feudalworldBuiltin ? "河湾小镇" : "当前场景",
            image: message ? current.captureView() : undefined,
            previousAction: action.current, message, history: history.current }),
        });
        const data = await response.json() as Decision & { message?: string };
        if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`);
        if (!alive) return;
        history.current = [...history.current, ...(message ? [`用户：${message}`] : [])].slice(-8);
        action.current = data.action;
        if (data.action === "jump") jump.current = 0;
        if (data.action === "explore") target.current.copy(current.player.position).add(new THREE.Vector3(Math.random() * 60 - 30, 0, Math.random() * 60 - 30));
        setSay(data.say);
        history.current = [...history.current, `小伴：${data.say}（${data.action}）`].slice(-8);
        current.onStatus(`${data.model || "AI"} · ${data.say}`);
      } catch (error) {
        if (alive) { current.onStatus(`小伴暂时无法思考：${error instanceof Error ? error.message : String(error)}`); }
      } finally {
        busy = false;
        if (alive && canThink()) {
          const queued = pending.current; pending.current = undefined;
          if (queued) void decide(queued);
          else if (action.current === "follow" || action.current === "explore") timer = setTimeout(() => void decide(), 20000);
        }
      }
    };
    const visibility = () => {
      clearTimeout(timer);
      if (document.hidden) { controller.abort(); action.current = "wait"; }
      else if (alive && !busy) void decide("回到河湾了，继续探索。");
    };
    document.addEventListener("visibilitychange", visibility);
    request.current = (message) => void decide(message);
    void decide();
    return () => { alive = false; clearTimeout(timer); controller.abort(); pending.current = undefined; document.removeEventListener("visibilitychange", visibility); };
  }, [body]);
  useEffect(() => { if (command.id) request.current(command.message); }, [command]);
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const root = body.root;
    const destination = action.current === "follow" ? player.position : target.current;
    const distance = Math.hypot(destination.x - root.position.x, destination.z - root.position.z);
    let moved = 0;
    if ((action.current === "follow" && distance > 18) || (action.current === "explore" && distance > 3)) {
      const speed = action.current === "follow" && distance > 65 ? 64.6 : 38;
      const step = Math.min(distance, speed * dt);
      const dx = (destination.x - root.position.x) / distance * step;
      const dz = (destination.z - root.position.z) / distance * step;
      const collision = stage?.userData.feudalworldCollision;
      const next = collision ? moveInWorld(root.position.x, root.position.z, dx, dz, 3.5, collision, root.position.y) : { x: root.position.x + dx, z: root.position.z + dz };
      moved = Math.hypot(next.x - root.position.x, next.z - root.position.z);
      root.position.x = next.x; root.position.z = next.z;
      const yaw = Math.atan2(dx, dz);
      root.rotation.y += Math.atan2(Math.sin(yaw - root.rotation.y), Math.cos(yaw - root.rotation.y)) * Math.min(1, dt * 10);
    }
    const collision = stage?.userData.feudalworldCollision;
    const floor = collision ? groundHeight(root.position.x, root.position.z, collision, root.position.y) : 0;
    root.position.y = floor;
    if (jump.current >= 0) {
      jump.current += dt; root.position.y = floor + jumpHeight(jump.current);
      if (jump.current >= JUMP_DURATION) { jump.current = -1; root.position.y = floor; action.current = "wait"; }
    }
    body.phase += moved * 0.8;
    body.legs.forEach((leg, index) => {
      leg.position.z = moved > 0.001 ? Math.max(0, Math.sin(body.phase + (index % 2) * Math.PI)) * 35 : 0;
    });
    root.userData.aiAction = action.current;
    (window as unknown as Record<string, unknown>).__feudalCompanion = root;
  });
  return <group><primitive object={body.root} dispose={null} /><CompanionBubble root={body.root} say={say} /></group>;
}

function CompanionBubble({ root, say }: { root: THREE.Object3D; say: string }) {
  const anchor = useRef<THREE.Group>(null);
  useFrame(() => { anchor.current?.position.set(root.position.x, root.position.y + 10, root.position.z); });
  return <group ref={anchor}><Html center distanceFactor={65} style={{ pointerEvents: "none", width: 170, textAlign: "center", background: "#fffffff0", borderRadius: 8, padding: 6, fontSize: 13, color: "#283b38" }}><strong>AI 六足</strong><div>{say}</div></Html></group>;
}

export function CompanionPanel({ enabled, onToggle, status, onCommand, selected, onSelect, onBack, messages, sleeping, onSleepChange, padIndex }: {
  enabled: boolean; onToggle: () => void; status: string; onCommand: (message: string) => void;
  selected: boolean; onSelect: () => void; onBack: () => void;
  messages: string[];
  sleeping: boolean;
  onSleepChange: (sleeping: boolean) => void;
  padIndex: number;
}) {
  const [message, setMessage] = useState("");
  return <div className="endfield-inventory"><section className="endfield-inventory-panel feudalworld-contacts" aria-label="通讯录">
    <header className="endfield-inventory-head"><strong>{selected ? "六足机器人 · 对话" : "通讯录"}</strong><button type="button" onClick={onBack}>返回</button></header>
    {!selected ? <button type="button" className={`endfield-char-row${padIndex === 0 ? " endfield-char-row--active" : ""}`} onClick={onSelect}><strong>六足机器人</strong><span>　AI 旅伴 · {enabled ? "在场" : "未加入"} · 选择对话</span></button> : <>
    <button type="button" data-pad-contact className={padIndex === 0 ? "feudalworld-pad-focus" : ""} onClick={onToggle}>{enabled ? "移除 AI 六足" : "加入 AI 六足"}</button>
    {enabled && <><button type="button" data-pad-contact className={padIndex === 1 ? "feudalworld-pad-focus" : ""} aria-pressed={sleeping} onClick={() => onSleepChange(!sleeping)}>{sleeping ? "唤醒 AI" : "AI 休眠"}</button>{!sleeping && <><p>小伴能看到当前游戏画面。AI 与「模型设置 → 出题」共用。</p><ModelPicker page="quiz" /><p role="status">{status || "准备加入…"}</p>
      <div className="feudalworld-contact-messages" role="log" aria-label="小伴聊天记录">{messages.length ? messages.map((line, i) => <p key={i}>{line}</p>) : <p>和小伴打个招呼吧。</p>}</div>
      <form onSubmit={(event) => { event.preventDefault(); if (message.trim()) { onCommand(message.trim()); setMessage(""); } }}>
        <input data-pad-contact aria-label="对小伴说话" className={padIndex === 2 ? "feudalworld-pad-focus" : ""} placeholder="跟着我 / 等一下 / 去附近逛逛" value={message} maxLength={1000} onChange={(event) => setMessage(event.target.value)} />
        <button data-pad-contact type="submit" className={padIndex === 3 ? "feudalworld-pad-focus" : ""} disabled={!message.trim()}>发送</button>
      </form></>}</>}</>}
  </section></div>;
}
