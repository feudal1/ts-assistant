import { StickerMessage, stickerText } from "./StickerMessage";
import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { createVillagePlayer, WORLD_SCALE } from "./villageWorld";
import { groundHeight, moveInWorld, type WorldCollision } from "./worldPhysics";
import { NPC_ROSTER, npcAwake } from "./npcRoster";
import { automaticSkill, RESOURCE_NAMES, skillsFor, skillUnavailable, type Resource } from "./residentWork";
import { useResidentWork, type ResidentWork } from "./useResidentWork";
import TeacherClassroom, { type TeacherTask } from "./TeacherClassroom";

/** 走到居民身边多近可以对话（3D 距离，世界单位；上下层楼层间距约 80，天然隔开） */
const TALK_RADIUS = 16;

function talkControls() {
  // 只取可见控件：知秋的对话 details 默认收起，里面的按钮不能被手柄焦点命中
  return [...document.querySelectorAll<HTMLElement>(".feudalworld-talk [data-pad-resident]")].filter((el) => el.offsetParent !== null);
}

export function VillageResidents({ player, stage, interactEnabled = true }: { player: THREE.Object3D; stage: THREE.Object3D; interactEnabled?: boolean }) {
  const [selected, setSelected] = useState("");
  const [rosterOpen, setRosterOpen] = useState(false);
  const [nearId, setNearId] = useState<string | null>(null);
  const [padConnected, setPadConnected] = useState(false);
  const [talkFocus, setTalkFocus] = useState(0);
  const work = useResidentWork();
  const rootsRef = useRef(new Map<string, THREE.Object3D>());
  const nearRef = useRef<string | null>(null);
  const selectedRef = useRef("");
  const talkFocusRef = useRef(0);
  const padEdge = useRef({ x: false, b: false, du: false, dd: false });
  const rosterAnchor = useRef<THREE.Group>(null);
  // 调试口：自动化测试读取居民根节点与最近交互对象
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__feudalResidentRoots = rootsRef.current;
  }, []);
  selectedRef.current = selected;
  talkFocusRef.current = talkFocus;
  useEffect(() => setTalkFocus(0), [selected]);
  useEffect(() => {
    const check = () => setPadConnected(Boolean(Array.from(navigator.getGamepads?.() ?? []).some((pad) => pad?.connected)));
    check();
    const timer = window.setInterval(check, 2000);
    window.addEventListener("gamepadconnected", check);
    window.addEventListener("gamepaddisconnected", check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("gamepadconnected", check);
      window.removeEventListener("gamepaddisconnected", check);
    };
  }, []);
  // 键盘 E 对话 / Esc 结束对话（输入框聚焦时不抢键）
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.repeat) return;
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select, [contenteditable=true]")) return;
      if (event.code === "KeyE" && interactEnabled && nearRef.current) setSelected(nearRef.current);
      if (event.code === "Escape" && selectedRef.current) setSelected("");
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [interactEnabled]);
  useFrame(({ camera }) => {
    if (rosterAnchor.current) camera.getWorldPosition(rosterAnchor.current.position).add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(10));
  });
  // 最近居民检测 + 手柄互动：X=对话/确认，B=结束，十字键上下=面板选项
  useFrame(() => {
    const pos = player.position;
    let best: string | null = null;
    let bestDistance = TALK_RADIUS;
    rootsRef.current.forEach((root, id) => {
      const distance = Math.hypot(root.position.x - pos.x, root.position.y - pos.y, root.position.z - pos.z);
      if (distance < bestDistance) { bestDistance = distance; best = id; }
    });
    if (best !== nearRef.current) { nearRef.current = best; setNearId(best); }
    (window as unknown as Record<string, unknown>).__feudalResidentNear = best;
    if (document.hidden) return;
    const pad = Array.from(navigator.getGamepads?.() ?? []).find((item) => item?.connected);
    const pressed = (index: number) => Boolean(pad?.buttons[index]?.pressed || (pad?.buttons[index]?.value ?? 0) > 0.5);
    const x = pressed(2), b = pressed(1), du = pressed(12), dd = pressed(13);
    const prev = padEdge.current;
    const talking = Boolean(selectedRef.current);
    if (interactEnabled && x && !prev.x) {
      if (talking) {
        const controls = talkControls();
        controls[Math.min(talkFocusRef.current, controls.length - 1)]?.click();
      } else if (nearRef.current) setSelected(nearRef.current);
    }
    if (b && !prev.b && talking) setSelected("");
    if (talking && interactEnabled) {
      const direction = du && !prev.du ? -1 : dd && !prev.dd ? 1 : 0;
      if (direction) {
        const count = talkControls().length;
        if (count) setTalkFocus((index) => (index + direction + count) % count);
      }
      // 焦点高亮逐帧同步：Html portal 的 DOM 比 React effect 晚一个 commit 出现，不能用 effect 一次性打 class
      const controls = talkControls();
      controls.forEach((el, i) => {
        const on = i === talkFocusRef.current;
        if (el.classList.contains("feudalworld-pad-focus") !== on) el.classList.toggle("feudalworld-pad-focus", on);
      });
    }
    padEdge.current = { x, b, du, dd };
  });
  return <><group ref={rosterAnchor}><Html eps={-1} calculatePosition={(_object, _camera, size) => [size.width - 195, 85]} zIndexRange={[90, 90]} style={{ width: 180 }}>
    <div className="feudalworld-resident" onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
      <button type="button" aria-expanded={rosterOpen} onClick={() => setRosterOpen(value => !value)}>镇民 · 七职业街区</button>
      <div>工作中：{work.state.jobs.length}人</div>
      <button type="button" aria-pressed={work.state.automatic} onClick={work.toggleAutomatic}>日常工作：{work.state.automatic ? "开启" : "暂停"}</button>
      {rosterOpen && NPC_ROSTER.map(npc => <button key={npc.id} type="button" style={{ display: "block", width: "100%" }} onClick={() => { setSelected(npc.id); setRosterOpen(false); }}>与{npc.name}（{npc.job}）对话</button>)}
      {rosterOpen && <details><summary>街区仓库 / 玩家状态</summary><div>{Object.entries(work.state.resources).map(([key, count]) => <span key={key} style={{ display: "inline-block", marginRight: 8 }}>{RESOURCE_NAMES[key as Resource]}：{count}</span>)}</div><div role="log" aria-label="工作记录">{work.state.log.slice(-6).map((line, i) => <p key={i}>{line.replace(/^\w+/, id => NPC_ROSTER.find(npc => npc.id === id)?.name || id)}</p>)}</div></details>}
    </div>
    </Html></group>{NPC_ROSTER.map((npc, index) => <Resident key={npc.id} npc={npc} index={index} player={player} stage={stage} work={work} talking={selected === npc.id} near={interactEnabled && nearId === npc.id} padConnected={padConnected} roots={rootsRef.current} onSelect={() => setSelected(npc.id)} onClose={() => setSelected("")} />)}</>;
}

function Resident({ npc, index, player, stage, work, talking, near, padConnected, roots, onSelect, onClose }: {
  npc: typeof NPC_ROSTER[number]; index: number; player: THREE.Object3D; stage: THREE.Object3D;
  talking: boolean; near: boolean; padConnected: boolean; roots: Map<string, THREE.Object3D>;
  onSelect: () => void; onClose: () => void;
  work: ResidentWork;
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
  // 登记到父级 roots，供最近居民检测使用
  useEffect(() => {
    roots.set(npc.id, body.root);
    return () => { roots.delete(npc.id); };
  }, [roots, npc.id, body]);
  const [following, setFollowing] = useState(false);
  const [teacherTask, setTeacherTask] = useState<TeacherTask>({ id: 0, skill: "" });
  const teacherContext = useRef<{ questionId: string; subject: string } | null>(null);
  const updateTeacherContext = useCallback((context: { questionId: string; subject: string } | null) => { teacherContext.current = context; }, []);
  useEffect(() => {
    if (npc.id !== "teacher") return;
    player.userData.feudalClassroomOpen = talking;
    if (!talking) setTeacherTask({ id: 0, skill: "" });
    return () => { player.userData.feudalClassroomOpen = false; };
  }, [player, npc.id, talking]);
  const [message, setMessage] = useState("");
  const [lines, setLines] = useState<string[]>([]);
  const [status, setStatus] = useState("在镇上待命");
  const history = useRef<string[]>([]);
  const send = useRef<(message?: string) => void>(() => {});
  const current = useRef({ following, talking, work });
  current.current = { following, talking, work };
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
            classroom: teacherContext.current,
            work: { resources: current.current.work.getState().resources, jobs: current.current.work.getState().jobs, recent: current.current.work.getState().log.slice(-6) },
            previousAction: current.current.following ? "follow" : "wait", message: text, history: history.current }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
        if (!alive || !awake()) return;
        if (text && (result.action === "follow" || result.action === "wait")) setFollowing(result.action === "follow");
        if (typeof result.skill === "string") {
          const classroom = npc.id === "teacher" && skillsFor(npc.id).some(skill => skill.id === result.skill && skill.kind === "teacher");
          if (classroom) setTeacherTask(task => ({ id: task.id+1, skill: result.skill }));
          const executed = classroom ? { message: "已交给河湾学堂执行，请查看课堂结果" } : current.current.work.start(npc.id, result.skill);
          history.current = [...history.current, `技能执行结果：${executed.message}`].slice(-8);
          setLines(lines => [...lines, `执行：${executed.message}`].slice(-30));
        }
        const line = `${npc.name}：${stickerText(String(result.say || (result.sticker ? "" : "我在这里。")).slice(0, 120), result.sticker)}`;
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
  const nextRoutine = useRef(Date.now() + 3000 + index * 1000);
  const home = stage.userData.feudalworldResidentHomes?.find((home: { id: string }) => home.id === npc.id);
  useFrame(({ clock, camera }, delta) => {
    const root = body.root;
    let moving = false;
    const now = Date.now();
    if (!document.hidden && !following && !talking && work.state.automatic && now >= nextRoutine.current) {
      nextRoutine.current = now + 3000;
      const skill = automaticSkill(work.getState(), npc.id, now);
      if (skill) work.start(npc.id, skill);
    }
    if (following && !document.hidden) {
      const dx = player.position.x - root.position.x, dz = player.position.z - root.position.z;
      const distance = Math.hypot(dx, dz);
      const stop = 22 + index * 3;
      if (distance > 650) {
        // 玩家跑图/传送甩太远时直接归队，避免永久跟丢
        const rx = player.position.x + 8 + index * 2, rz = player.position.z + 8;
        const collision = stage.userData.feudalworldCollision as WorldCollision;
        root.position.set(rx, groundHeight(rx, rz, collision, player.position.y), rz);
      } else if (distance > stop) {
        // 玩家步行 85/秒、跑步 255/秒：跟随速度必须分档，落后越多追得越快，否则永远跟不上
        const speed = distance > 120 ? 260 : distance > 40 ? 170 : 92;
        const step = Math.min(delta, .05) * speed;
        const collision = stage.userData.feudalworldCollision as WorldCollision;
        const next = moveInWorld(root.position.x, root.position.z, dx / distance * step, dz / distance * step, 3, collision, root.position.y);
        moving = Math.hypot(next.x-root.position.x, next.z-root.position.z) > .001;
        root.position.set(next.x, groundHeight(next.x, next.z, collision, root.position.y), next.z);
        root.rotation.y = Math.atan2(dx, dz);
      }
    }
    // 对话中或玩家走近时，转身面向玩家
    if ((talking || near) && !document.hidden) {
      const faceX = player.position.x - root.position.x, faceZ = player.position.z - root.position.z;
      if (faceX * faceX + faceZ * faceZ > 1) {
        const targetYaw = Math.atan2(faceX, faceZ);
        const turn = Math.atan2(Math.sin(targetYaw - root.rotation.y), Math.cos(targetYaw - root.rotation.y));
        root.rotation.y += turn * Math.min(1, delta * 6);
      }
    }
    body.legs.forEach((leg, i) => { leg.rotation.x = moving ? Math.sin(clock.elapsedTime * 8 + i * Math.PI) * .5 : 0; });
    body.arms.forEach((arm, i) => { arm.rotation.x = moving ? -Math.sin(clock.elapsedTime * 8 + i * Math.PI) * .35 : 0; });
    const job = work.state.jobs.find(job => job.resident === npc.id);
    if (job && !moving) body.arms.forEach((arm, i) => { arm.rotation.x = -.65 + Math.sin(clock.elapsedTime * (npc.id === "smith" ? 7 : 3) + i) * .4; });
    if (anchor.current) {
      if (talking) camera.getWorldPosition(anchor.current.position).add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(10));
      else anchor.current.position.copy(root.position).add(new THREE.Vector3(0, 27, 0));
    }
  });
  return <>{home && <Html position={[home.x, home.height + 32, home.z + 30]} center distanceFactor={100} style={{ pointerEvents: "none", whiteSpace: "nowrap", background: "#fff9e9", color: "#283b38", padding: 4 }}>{npc.name}的家 · {npc.job} · {home.height ? "高层" : "底层"}</Html>}
    <primitive object={body.root} dispose={null} /><group ref={anchor}><Html eps={talking ? -1 : .001} center={!talking} distanceFactor={talking ? undefined : 70} calculatePosition={talking ? (_object, _camera, size) => [npc.id === "teacher" ? Math.max(12, (size.width - Math.min(900, size.width-24))/2) : size.width >= 700 ? 330 : 12, 90] : undefined} zIndexRange={talking ? [20000000, 20000000] : [10, 0]} style={{ width: talking ? npc.id === "teacher" ? "min(900px, calc(100vw - 24px))" : 300 : 130, maxHeight: talking ? "calc(100vh - 110px)" : undefined, overflowY: talking ? "auto" : undefined }}>
    <div className="feudalworld-resident" onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} onWheel={e => e.stopPropagation()}>
      {talking && npc.id === "teacher" && <div className="feudalworld-classroom-top"><strong>知秋老师 · 河湾学堂</strong><button type="button" onClick={onClose}>关闭课堂</button></div>}
      {near && !talking && <div className="feudalworld-near-hint"><kbd>{padConnected ? "X" : "E"}</kbd>对话</div>}
      <button type="button" onClick={onSelect}>{npc.name} · {npc.job} · {following || talking ? "醒着" : "待命"}</button>
      {work.state.jobs.filter(job => job.resident === npc.id).map(job => <div key={job.skill}>{skillsFor(npc.id).find(skill => skill.id === job.skill)?.name}中 · 剩余{Math.max(0, Math.ceil((job.ends - work.now) / 1000))}秒<progress aria-label={`${npc.name}工作进度`} value={Math.max(0, work.now - job.started)} max={job.ends - job.started} /></div>)}
      {talking && <details open={npc.id !== "teacher"}><summary style={{ display: npc.id === "teacher" ? "list-item" : "none" }}>与知秋对话 / 跟随</summary><section className="feudalworld-talk" aria-label={`${npc.name}对话`}><p>{npc.duty}</p><p role="status">{status}</p>
        {padConnected && <p className="feudalworld-pad-hint">手柄：十字键选择 · X 确认 · B 结束对话</p>}
        <button type="button" data-pad-resident onClick={() => setFollowing(value => !value)}>{following ? "停止跟随" : "跟随我"}</button><button type="button" data-pad-resident onClick={onClose}>结束对话</button>
        <details open={padConnected}><summary>职业技能与仓库</summary><div style={{ maxHeight: 180, overflowY: "auto" }}>
          {skillsFor(npc.id).filter(skill => skill.kind !== "teacher").map(skill => <p key={skill.id}><button type="button" data-pad-resident title={skill.description} disabled={Boolean(skillUnavailable(work.state, npc.id, skill.id, Date.now()))} onClick={() => { const result = work.start(npc.id, skill.id); setLines(lines => [...lines, `执行：${result.message}`].slice(-30)); }}>{skill.name}</button> {skill.description}（{skill.seconds}秒）</p>)}
          <p>{Object.entries(work.state.resources).map(([key, count]) => `${RESOURCE_NAMES[key as Resource]} ${count}`).join(" · ")}</p>
          <div role="log" aria-label={`${npc.name}工作结果`}>{work.state.log.filter(line => line.startsWith(npc.id + " ")).slice(-3).map((line, i) => <p key={i}>{line.replace(npc.id, npc.name)}</p>)}</div>
        </div></details>
        <div role="log" style={{ maxHeight: 120, overflowY: "auto" }}>{lines.map((line, i) => <p key={i}><StickerMessage text={line} /></p>)}</div>
        <form onSubmit={e => { e.preventDefault(); if (message.trim()) { setLines(lines => [...lines, `你：${message.trim()}`]); send.current(message.trim()); setMessage(""); } }}>
          <input aria-label={`对${npc.name}说话`} value={message} maxLength={1000} onChange={e => setMessage(e.target.value)} /><button type="submit" disabled={!message.trim()}>发送</button>
        </form>
      </section></details>}
      {talking && npc.id === "teacher" && <TeacherClassroom task={teacherTask} onQuestionContext={updateTeacherContext} />}
    </div>
  </Html></group></>;
}
