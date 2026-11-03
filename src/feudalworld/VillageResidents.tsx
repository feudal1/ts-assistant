import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { createVillagePlayer, WORLD_SCALE } from "./villageWorld";
import { groundHeight, moveInWorld, type WorldCollision } from "./worldPhysics";
import { NPC_ROSTER, npcAwake } from "./npcRoster";

export function VillageResidents({ player, stage }: { player: THREE.Object3D; stage: THREE.Object3D }) {
  const [selected, setSelected] = useState("");
  const [rosterOpen, setRosterOpen] = useState(false);
  const rosterAnchor = useRef<THREE.Group>(null);
  useFrame(({ camera }) => {
    if (rosterAnchor.current) camera.getWorldPosition(rosterAnchor.current.position).add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(10));
  });
  return <><group ref={rosterAnchor}><Html eps={-1} calculatePosition={(_object, _camera, size) => [size.width - 195, 85]} zIndexRange={[90, 90]} style={{ width: 180 }}>
    <div className="feudalworld-resident" onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
      <button type="button" aria-expanded={rosterOpen} onClick={() => setRosterOpen(value => !value)}>镇民 · 六职业街区</button>
      {rosterOpen && NPC_ROSTER.map(npc => <button key={npc.id} type="button" style={{ display: "block", width: "100%" }} onClick={() => { setSelected(npc.id); setRosterOpen(false); }}>与{npc.name}（{npc.job}）对话</button>)}
    </div>
  </Html></group>{NPC_ROSTER.map((npc, index) => <Resident key={npc.id} npc={npc} index={index} player={player} stage={stage} talking={selected === npc.id} onSelect={() => setSelected(npc.id)} onClose={() => setSelected("")} />)}</>;
}

function Resident({ npc, index, player, stage, talking, onSelect, onClose }: {
  npc: typeof NPC_ROSTER[number]; index: number; player: THREE.Object3D; stage: THREE.Object3D;
  talking: boolean; onSelect: () => void; onClose: () => void;
}) {
  const body = useMemo(() => {
    const character = createVillagePlayer();
    character.root.name = `${npc.name} · ${npc.job}`;
    const collision = stage.userData.feudalworldCollision as WorldCollision;
    const home = stage.userData.feudalworldResidentHomes?.find((home: { id: string }) => home.id === npc.id);
    // Find an unoccupied patch of ground near the town entrance.
    for (let attempt = 0; !home && attempt < 100; attempt++) {
      const x = ((index % 3) * 4 - 4 + (attempt % 10) * 2) * WORLD_SCALE;
      const z = (30 + Math.floor(index / 3) * 4 + Math.floor(attempt / 10) * 2) * WORLD_SCALE;
      if (collision.colliders.some(w => x + 4 > w.minX && x - 4 < w.maxX && z + 4 > w.minZ && z - 4 < w.maxZ)) continue;
      character.root.position.set(x, groundHeight(x, z, collision), z); break;
    }
    if (home) character.root.position.set(home.doorX, home.height, home.doorZ);
    character.root.traverse(object => {
      if (object instanceof THREE.Mesh && object.material instanceof THREE.MeshStandardMaterial && object.material.color.getHexString() === "326b76") object.material.color.set(npc.color);
    });
    return character;
  }, [npc, index, stage]);
  const [following, setFollowing] = useState(false);
  const [message, setMessage] = useState("");
  const [lines, setLines] = useState<string[]>([]);
  const [status, setStatus] = useState("在镇上待命");
  const history = useRef<string[]>([]);
  const send = useRef<(message?: string) => void>(() => {});
  const current = useRef({ following, talking });
  current.current = { following, talking };
  useEffect(() => {
    let alive = true, busy = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let queued: string | undefined;
    const controller = new AbortController();
    const awake = () => npcAwake(current.current.following, current.current.talking, !document.hidden);
    const decide = async (text?: string) => {
      if (!awake()) return;
      if (busy) { if (text) queued = text; return; }
      busy = true; clearTimeout(timer); setStatus("思考中…");
      try {
        const response = await fetch("/api/endfield/companion", {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
          body: JSON.stringify({ residentId: npc.id, player: player.position, companion: body.root.position,
            previousAction: current.current.following ? "follow" : "wait", message: text, history: history.current }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
        if (!alive || !awake()) return;
        if (text && (result.action === "follow" || result.action === "wait")) setFollowing(result.action === "follow");
        const line = `${npc.name}：${String(result.say || "我在这里。").slice(0, 120)}`;
        history.current = [...history.current, ...(text ? [`你：${text}`] : []), line].slice(-8);
        setLines(lines => [...lines, line].slice(-30)); setStatus(result.say);
      } catch (error) { if (alive) setStatus(`暂时无法回应：${error instanceof Error ? error.message : String(error)}`); }
      finally {
        busy = false;
        if (alive && awake()) {
          const next = queued; queued = undefined;
          if (next) void decide(next); else timer = setTimeout(() => void decide(), 20000);
        }
      }
    };
    const visibility = () => { clearTimeout(timer); if (awake() && !busy) void decide(); };
    send.current = text => void decide(text);
    document.addEventListener("visibilitychange", visibility);
    if (awake()) void decide(); else setStatus("在镇上待命");
    return () => { alive = false; controller.abort(); clearTimeout(timer); document.removeEventListener("visibilitychange", visibility); };
  }, [body, player, npc, following, talking]);
  useEffect(() => () => {
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
    body.root.traverse(object => { if (object instanceof THREE.Mesh) { geometries.add(object.geometry); for (const mat of Array.isArray(object.material) ? object.material : [object.material]) materials.add(mat); } });
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose());
  }, [body]);
  const anchor = useRef<THREE.Group>(null);
  const home = stage.userData.feudalworldResidentHomes?.find((home: { id: string }) => home.id === npc.id);
  useFrame(({ clock, camera }, delta) => {
    const root = body.root;
    let moving = false;
    if (following && !document.hidden) {
      const dx = player.position.x - root.position.x, dz = player.position.z - root.position.z;
      const distance = Math.hypot(dx, dz);
      if (distance > 22 + index * 3) {
        const step = Math.min(delta, .05) * 32;
        const collision = stage.userData.feudalworldCollision as WorldCollision;
        const next = moveInWorld(root.position.x, root.position.z, dx / distance * step, dz / distance * step, 3, collision, root.position.y);
        moving = Math.hypot(next.x-root.position.x, next.z-root.position.z) > .001;
        root.position.set(next.x, groundHeight(next.x, next.z, collision, root.position.y), next.z);
        root.rotation.y = Math.atan2(dx, dz);
      }
    }
    body.legs.forEach((leg, i) => { leg.rotation.x = moving ? Math.sin(clock.elapsedTime * 8 + i * Math.PI) * .5 : 0; });
    body.arms.forEach((arm, i) => { arm.rotation.x = moving ? -Math.sin(clock.elapsedTime * 8 + i * Math.PI) * .35 : 0; });
    if (anchor.current) {
      if (talking) camera.getWorldPosition(anchor.current.position).add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(10));
      else anchor.current.position.copy(root.position).add(new THREE.Vector3(0, 27, 0));
    }
  });
  return <>{home && <Html position={[home.x, home.height + 32, home.z + 30]} center distanceFactor={100} style={{ pointerEvents: "none", whiteSpace: "nowrap", background: "#fff9e9", color: "#283b38", padding: 4 }}>{npc.name}的家 · {npc.job} · {home.height ? "高层" : "底层"}</Html>}
    <primitive object={body.root} dispose={null} /><group ref={anchor}><Html eps={talking ? -1 : .001} center={!talking} distanceFactor={talking ? undefined : 70} calculatePosition={talking ? () => [24, 130] : undefined} zIndexRange={talking ? [100, 100] : [10, 0]} style={{ width: talking ? 300 : 130 }}>
    <div className="feudalworld-resident" onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} onWheel={e => e.stopPropagation()}>
      <button type="button" onClick={onSelect}>{npc.name} · {npc.job} · {following || talking ? "醒着" : "待命"}</button>
      {talking && <section aria-label={`${npc.name}对话`}><p>{npc.duty}</p><p role="status">{status}</p>
        <button type="button" onClick={() => setFollowing(value => !value)}>{following ? "停止跟随" : "跟随我"}</button><button type="button" onClick={onClose}>结束对话</button>
        <div role="log" style={{ maxHeight: 120, overflowY: "auto" }}>{lines.map((line, i) => <p key={i}>{line}</p>)}</div>
        <form onSubmit={e => { e.preventDefault(); if (message.trim()) { setLines(lines => [...lines, `你：${message.trim()}`]); send.current(message.trim()); setMessage(""); } }}>
          <input aria-label={`对${npc.name}说话`} value={message} maxLength={1000} onChange={e => setMessage(e.target.value)} /><button type="submit" disabled={!message.trim()}>发送</button>
        </form>
      </section>}
    </div>
  </Html></group></>;
}
