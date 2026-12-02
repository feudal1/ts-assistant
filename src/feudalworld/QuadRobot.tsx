import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import * as THREE from "three";
import { buildHexapod, ROBOT_WORLD_SCALE } from "./hexapod";
import { QuadPhysics } from "./quadPhysics";
import { itemRampTerrain } from "./hexapodPhysics";
import { itemMeshHeight, itemRampHeight, type WorldRamp } from "../endfield/itemRamps";
import { JOINT_COUNT, JOINT_LABELS, onQuadChange, quadControl, quadNotify, setQuadEntityMode, setQuadGait, setQuadSeatMode, setQuadSelfMode, setQuadStatus, setQuadTargets } from "./quadControl";
import { stepQuadPad } from "./quadPad";
import { DRIVING_SEAT_KEY } from "../endfield/engItems";
import { WORLD_SCALE } from "./villageWorld";
import { groundHeight } from "./worldPhysics";

/** 靠近到这个距离内出现「进入四足」浮标（世界单位，9 ≈ 机身中心 0.72m，站旁边就能上） */
const ENTER_RANGE = 9;
/** 拿起时躯干中心在地面高度之外再抬这么高：机器人小，贴地跟随不像被拿起来。 */
const CARRY_LIFT = 6;
const carryTarget = new THREE.Vector3();

/** Servo-direct quadruped in the stair gym: real CAD body driven by MuJoCo through 12 radian targets. */
export function QuadRobot({ player, stage, placedItems, itemRamps, itemMeshes, onStatus }: {
  player: THREE.Object3D | null; stage: THREE.Object3D | null;
  /** 场景里已摆放的物品：找带 quadMount 的驾驶台 */
  placedItems: { id: string; key?: string; quadMount?: unknown; position?: [number, number] }[];
  /** 工程物品形成的可行走平台/坡面：唤醒或放下四足时同步进物理地形 */
  itemRamps?: WorldRamp[];
  itemMeshes?: Map<string, THREE.Object3D>;
  onStatus: (text: string) => void;
}) {
  const [physicsOn, setPhysicsOn] = useState(false);
  const playerRef = useRef(player);
  playerRef.current = player;
  const itemRampsRef = useRef(itemRamps);
  itemRampsRef.current = itemRamps;
  const itemMeshesRef = useRef(itemMeshes);
  itemMeshesRef.current = itemMeshes;
  /** 与角色行走一致的支撑面：静态地形/楼板 + 工程平台坡面 + 物品网格表面。 */
  const supportHeight = (x: number, z: number, footY: number | undefined) => {
    const collision = stage?.userData.feudalworldCollision;
    const base = collision ? groundHeight(x, z, collision, footY) : 0;
    const reference = footY ?? 0;
    const itemSupport = Math.max(
      itemRampsRef.current?.length ? itemRampHeight(x, z, reference, itemRampsRef.current) : 0,
      itemMeshesRef.current ? itemMeshHeight(x, z, reference, itemMeshesRef.current.values()) : 0,
    );
    return itemSupport > 0 ? Math.max(base, itemSupport) : base;
  };
  const body = useMemo(() => {
    const root = new THREE.Group();
    root.name = "四足机器人（舵机直控）";
    root.position.set(0, 0, -2.0 * WORLD_SCALE);
    return {
      root,
      physics: undefined as QuadPhysics | undefined,
      /** 仿真躯干中心离地高度（世界单位），拿在手上时保持这个视觉高度 */
      bodyHeight: 2.5,
      spawnGround: root.position.clone(),
      carryHome: null as null | { ground: THREE.Vector3; quaternion: THREE.Quaternion; playerQuaternion: THREE.Quaternion },
    };
  }, []);
  useEffect(() => {
    let alive = true;
    let visual: THREE.Object3D | null = null;
    const controller = new AbortController();
    fetch("/api/endfield/quad", { signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "模型加载失败");
      if (!alive) return;
      // 体型：试验场保持原尺寸贴合楼梯；普通场景放大到可骑乘级别（座椅是角色尺寸）。
      const inGymScene = Boolean(stage?.userData.feudalworldStairGym);
      const scaleMult = inGymScene ? 1 : 12;
      const worldScale = ROBOT_WORLD_SCALE * scaleMult;
      const loaded = buildHexapod(data.components, data.definition, worldScale);
      visual = loaded.model;
      body.root.add(loaded.model);
      quadControl.legNames = data.definition.legs.map((leg: { name: string }) => leg.name);
      quadControl.limits = data.definition.actuators.limitsRad;
      setQuadTargets(new Array(JOINT_COUNT).fill(0));
      // 非试验场场景（村庄等）：机器人默认休眠——看不见、物理不启动；
      // 等「静态摆件+驾驶台」变活或存档里有吸附驾驶台时再由 spawnEntityAt 唤醒。
      const inGym = inGymScene;
      quadControl.bodyScale = scaleMult;
      body.physics = new QuadPhysics(body.root, loaded, stage?.userData.feudalworldCollision,
        () => quadControl.targets, () => quadControl.walk, () => quadControl.gait,
        text => { setQuadStatus(text); onStatus(text); }, inGym, worldScale,
        () => itemRampTerrain(itemRampsRef.current, worldScale));
      if (!inGym) {
        body.root.visible = false;
        setQuadEntityMode("removed");
      }
      body.bodyHeight = loaded.definition.body.heightM * worldScale;
      setPhysicsOn(true);
      const groundOfRoot = () => {
        const ground = body.root.position.clone();
        ground.y -= body.bodyHeight;
        return ground;
      };
      const resumeAt = (ground: THREE.Vector3, message: string) => {
        body.carryHome = null;
        setQuadEntityMode("active");
        body.root.visible = true;
        setQuadTargets(new Array(JOINT_COUNT).fill(0));
        body.physics?.resumeAtGround(ground);
        onStatus(message);
      };
      quadControl.spawnEntityAt = (x, z) => {
        if (!body.physics || quadControl.entityMode === "carried") return false;
        const ground = new THREE.Vector3(x, supportHeight(x, z, playerRef.current?.position.y), z);
        body.root.position.set(x, ground.y + body.bodyHeight, z);
        resumeAt(ground, "四足机器人苏醒");
        return true;
      };
      quadControl.pickupEntity = () => {
        if (quadControl.entityMode !== "active" || !body.physics || quadControl.seatMode) return false;
        body.carryHome = {
          ground: groundOfRoot(),
          quaternion: body.root.quaternion.clone(),
          playerQuaternion: playerRef.current?.quaternion.clone() ?? new THREE.Quaternion(),
        };
        body.physics.pause();
        setQuadEntityMode("carried");
        body.root.visible = true;
        onStatus("已拿起四足机器人：Y/F 放下 · B/Esc 取消");
        return true;
      };
      quadControl.placeCarriedEntity = () => {
        if (quadControl.entityMode !== "carried") return false;
        const ground = groundOfRoot();
        // 拿着时躯干会比地面再高 CARRY_LIFT；落下前先按当前水平位置重新算真实支撑面。
        ground.y = supportHeight(ground.x, ground.z, playerRef.current?.position.y ?? ground.y - CARRY_LIFT);
        resumeAt(ground, "已放下四足机器人，仿真在新位置重启");
        return true;
      };
      quadControl.cancelCarriedEntity = () => {
        const home = body.carryHome;
        if (quadControl.entityMode !== "carried" || !home) return false;
        body.root.position.copy(home.ground);
        body.root.position.y += body.bodyHeight;
        body.root.quaternion.copy(home.quaternion);
        resumeAt(home.ground.clone(), "已取消移动，四足机器人放回原位");
        return true;
      };
      quadControl.removeEntity = () => {
        if (quadControl.entityMode === "removed" || !body.physics) return false;
        if (quadControl.seatMode) setQuadSeatMode(false);
        body.carryHome = null;
        body.physics.pause();
        setQuadEntityMode("removed");
        body.root.visible = false;
        onStatus("已删除四足机器人（面板「复位仿真」可恢复）");
        return true;
      };
      quadControl.requestReset = () => {
        if (quadControl.entityMode === "active") {
          setQuadTargets(new Array(JOINT_COUNT).fill(0));
          body.physics?.reset();
          return;
        }
        body.root.position.copy(body.spawnGround);
        body.root.position.y += body.bodyHeight;
        resumeAt(body.spawnGround.clone(), "四足机器人已恢复到初始位置");
      };
      quadControl.teleport = () => {
        const target = playerRef.current;
        if (!target) return;
        const p = body.root.position;
        target.position.set(p.x + 3 * quadControl.bodyScale, p.y, p.z + 3 * quadControl.bodyScale);
      };
      quadControl.selfRoot = body.root;
    }).catch(error => { if (alive) { const msg = `四足模型加载失败：${String(error.message ?? error)}`; setQuadStatus(msg); onStatus(msg); } });
    return () => {
      alive = false;
      controller.abort();
      body.physics?.dispose();
      body.physics = undefined;
      if (visual) {
        body.root.remove(visual);
        const geometries = new Set<THREE.BufferGeometry>();
        const materials = new Set<THREE.Material>();
        visual.traverse(object => {
          if (object instanceof THREE.Mesh) {
            geometries.add(object.geometry);
            if (Array.isArray(object.material)) object.material.forEach(material => materials.add(material));
            else materials.add(object.material as THREE.Material);
          }
        });
        geometries.forEach(geometry => geometry.dispose());
        materials.forEach(material => material.dispose());
        visual = null;
      }
      setPhysicsOn(false);
    };
  }, [body, stage, onStatus]);
  useEffect(() => () => {
    body.root.traverse(object => {
      if (object instanceof THREE.Mesh) { object.geometry.dispose(); (object.material as THREE.Material).dispose(); }
    });
    quadControl.ready = false; quadControl.fallen = false;
    quadControl.requestReset = () => {}; quadControl.teleport = () => {};
    quadControl.pickupEntity = () => false; quadControl.placeCarriedEntity = () => false;
    quadControl.cancelCarriedEntity = () => false; quadControl.removeEntity = () => false;
    quadControl.spawnEntityAt = () => false;
    quadControl.bodyScale = 1;
    setQuadEntityMode("active");
    setQuadSelfMode(false); quadControl.selfRoot = null;
    setQuadStatus("四足仿真未启动");
  }, [body]);
  // 存档恢复/跨场景持久化：场景里有「已吸附四足」的驾驶台，说明这里有一台活机器人——
  // 在椅子位置唤醒它（休眠态才有意义；试验场/已激活时是 no-op）。物理就绪前水合就可能完成，所以依赖 physicsOn 重扫。
  useEffect(() => {
    if (!physicsOn || quadControl.entityMode !== "removed" || !body.physics) return;
    const seat = placedItems.find((item) => item.key === DRIVING_SEAT_KEY && item.quadMount);
    if (!seat?.position) return;
    quadControl.spawnEntityAt(seat.position[0], seat.position[1]);
  }, [body, placedItems, physicsOn]);
  // 「进入载具」交互：走近出浮标，R / 手柄 X 进入自机，R / 手柄 B 退出
  const [nearQuad, setNearQuad] = useState(false);
  const [nearSeat, setNearSeat] = useState(false);
  const enterKeyRef = useRef(false);
  const enterPadRef = useRef(false);
  const driveKeysRef = useRef(new Set<string>());
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.matches("input, textarea, select, [contenteditable=true]")) return;
      if (e.code === "KeyR" && !e.repeat) enterKeyRef.current = true;
      driveKeysRef.current.add(e.code);
    };
    const up = (e: KeyboardEvent) => driveKeysRef.current.delete(e.code);
    const blur = () => driveKeysRef.current.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);
  useFrame((_, delta) => {
    // 拿起状态：物理暂停，整台机器人像手持物一样浮在角色面前；驾驶台仍按安装位贴在背上。
    if (quadControl.entityMode === "carried" && player) {
      const yaw = player.rotation.y;
      const x = player.position.x + Math.sin(yaw) * 5.5;
      const z = player.position.z + Math.cos(yaw) * 5.5;
      const groundY = supportHeight(x, z, player.position.y);
      carryTarget.set(x, groundY + body.bodyHeight + CARRY_LIFT * quadControl.bodyScale, z);
      body.root.position.lerp(carryTarget, 1 - Math.exp(-Math.min(delta, 0.05) * 14));
      body.root.visible = true;
    } else {
      body.physics?.update(delta);
    }
    const keys = driveKeysRef.current;
    const keyX = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);
    const keyY = (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0) - (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0);
    stepQuadPad(delta, { x: keyX, y: keyY });
    // 步行中把目标角同步成实际关节角：退回舵机直控时从当前姿态接管，不弹回旧目标
    const joints = body.physics?.state?.joints;
    if (quadControl.walking && joints) quadControl.targets = joints.slice(0, JOINT_COUNT);
    const pad = Array.from(navigator.getGamepads?.() ?? []).find((item) => item?.connected);
    const padX = Boolean(pad?.buttons[2]?.pressed);
    const rNow = enterKeyRef.current;
    const padXEdge = padX && !enterPadRef.current;
    enterKeyRef.current = false; enterPadRef.current = padX;
    const entityActive = quadControl.entityMode === "active" && body.root.visible;
    const enterRange = ENTER_RANGE * quadControl.bodyScale;
    const near = entityActive && player !== null && Math.hypot(
      player.position.x - body.root.position.x,
      player.position.z - body.root.position.z) < enterRange;

    // 找已吸附到四足上的驾驶台。物品本体每帧由 PlacedItemMesh 贴到四足背架，这里只看实时网格位置。
    let seatId: string | null = null;
    let seatObject: THREE.Object3D | null = null;
    let seatDist = Infinity;
    for (const item of placedItems) {
      if (item.key !== DRIVING_SEAT_KEY || !item.quadMount) continue;
      const object = itemMeshes?.get(item.id);
      if (!object?.parent || !player) continue;
      const d = Math.hypot(player.position.x - object.position.x, player.position.z - object.position.z);
      if (d < seatDist) { seatDist = d; seatId = item.id; seatObject = object; }
    }
    const seatNear = Boolean(entityActive && seatObject && seatDist < enterRange + 1.5 * quadControl.bodyScale);

    // 椅子被拿起/删除时自动下车；R 或手柄 B 的正常退出由这里/quadPad 清状态。
    if (quadControl.seatMode && !quadControl.seatObject?.parent) {
      setQuadSeatMode(false);
      onStatus("驾驶台已移除，已离开驾驶位");
    }
    if (!quadControl.selfMode) {
      // 有驾驶台时优先生成「坐上去」；没有驾驶台仍保留原来的实验性四足自机入口。
      if ((rNow || padXEdge) && seatNear && seatObject && quadControl.ready) {
        if (setQuadSeatMode(true, seatObject, seatId)) onStatus("已坐上驾驶台：WASD/左摇杆驾驶四足，R/手柄 B 下车");
      } else if ((rNow || padXEdge) && near && quadControl.ready && !seatObject) {
        setQuadSelfMode(true);
      }
    } else if (rNow) {
      if (quadControl.seatMode) {
        setQuadSeatMode(false);
        onStatus("已离开驾驶台");
      } else setQuadSelfMode(false);
    }
    const wantSeatHint = !quadControl.selfMode && seatNear;
    const wantHint = !quadControl.selfMode && near && !seatObject;
    if (wantSeatHint !== nearSeat) setNearSeat(wantSeatHint);
    if (wantHint !== nearQuad) setNearQuad(wantHint);
    const state = body.physics?.state;
    const ready = Boolean(state) && !body.root.userData.physicsError;
    const fallen = Boolean(state?.fallen);
    if (ready !== quadControl.ready || fallen !== quadControl.fallen) {
      quadControl.ready = ready; quadControl.fallen = fallen; quadNotify();
    }
    (window as unknown as Record<string, unknown>).__feudalQuad = body.root;
    (window as unknown as Record<string, unknown>).__feudalQuadControl = quadControl;
  });
  return <primitive object={body.root} dispose={null}>
    {nearQuad || nearSeat ? <Html position={[0, nearSeat ? 11 : 7, 0]} center zIndexRange={[80, 80]}>
      <div style={{ background: "rgba(31,45,40,.85)", color: "#f6efd8", padding: "4px 10px", borderRadius: 6, whiteSpace: "nowrap", fontSize: 13 }}>
        {nearSeat ? "R / 手柄 X：坐上驾驶台" : "R / 手柄 X：进入四足"}
      </div>
    </Html> : null}
  </primitive>;
}

const DEG = 180 / Math.PI;

export function QuadPanel() {
  const [, setTick] = useState(0);
  const [open, setOpen] = useState(true);
  useEffect(() => onQuadChange(() => setTick(t => t + 1)), []);
  const targets = quadControl.targets;
  const setJoint = (index: number, rad: number) => {
    const next = targets.slice();
    next[index] = rad;
    setQuadTargets(next);
  };
  const pose = (hip: number, knee: number) => {
    const next = new Array(JOINT_COUNT).fill(0);
    for (let leg = 0; leg < 4; leg++) { next[leg * 3 + 1] = hip; next[leg * 3 + 2] = knee; }
    setQuadTargets(next);
  };
  const row: CSSProperties = { display: "flex", alignItems: "center", gap: 6, margin: "2px 0" };
  const slider = { flex: 1, accentColor: "#7fb4ff" } as const;
  const btn: CSSProperties = { padding: "4px 10px", borderRadius: 6, border: "1px solid #3a4a5c", background: "#1d2836", color: "#cfe0f0", cursor: "pointer", fontSize: 12 };
  const gaitLabel = quadControl.gait === "crawl" ? "crawl 平地冠军" : "baseline 原始爬行";
  return <div style={{
    position: "absolute", right: 10, bottom: 10, zIndex: 40, width: 300, maxHeight: "62vh", overflowY: "auto",
    background: "#121923ee", border: "1px solid #31415a", borderRadius: 10, padding: "10px 12px",
    color: "#d7e3ec", fontSize: 12, fontFamily: "system-ui",
  }}>
    <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
      <strong>四足舵机直控</strong>
      <button style={btn} onClick={() => setOpen(o => !o)}>{open ? "收起" : "展开"}</button>
    </header>
    <p style={{ margin: "0 0 8px", color: quadControl.fallen ? "#ff9d8a" : "#9db8c8" }}>{quadControl.status}</p>
    {open && <>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8, alignItems: "center" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 4, color: "#9dc7f0" }}>步态
          <select value={quadControl.gait} onChange={e => setQuadGait(e.target.value as "crawl" | "baseline")}
            style={{ background: "#1d2836", color: "#cfe0f0", border: "1px solid #3a4a5c", borderRadius: 6, padding: "4px 6px", fontSize: 12 }}>
            <option value="crawl">crawl · 平地冠军</option>
            <option value="baseline">baseline · 原始爬行</option>
          </select>
        </label>
        <button style={btn} onClick={() => pose(0, 0)}>站姿</button>
        <button style={btn} onClick={() => pose(-0.5, 0.65)}>伏低</button>
        <button style={btn} onClick={() => pose(0.35, -0.45)}>高抬腿</button>
        <button style={btn} onClick={() => quadControl.teleport()}>走到四足旁</button>
        <button style={{ ...btn, borderColor: quadControl.selfMode ? "#7fb4ff" : "#3a4a5c", background: quadControl.selfMode ? "#2a4260" : "#1d2836" }}
          onClick={() => setQuadSelfMode(!quadControl.selfMode)}>{quadControl.selfMode ? "退出自机" : "四足自机"}</button>
        <button style={{ ...btn, borderColor: "#7a4a3c" }} onClick={() => quadControl.requestReset()}>复位仿真</button>
      </div>
      {quadControl.selfMode && (() => {
        const effLeg = quadControl.selJoint >= 0 && quadControl.selLeg < 0 ? 0 : quadControl.selLeg;
        const walking = quadControl.selLeg < 0 && quadControl.selJoint < 0;
        return <p style={{ margin: "0 0 8px", color: "#9dc7f0", lineHeight: 1.5 }}>
          {walking ? "步行模式" : "手柄直控"} · 当前：<strong>{walking ? gaitLabel : `${effLeg < 0 ? "全腿" : `${quadControl.legNames[effLeg]}腿`}${quadControl.selJoint >= 0 ? `·${JOINT_LABELS[quadControl.selJoint]}` : "·全关节"}`}</strong>
          （LB/RB 换腿进直控，十字左右换关节，RS按下回步行）<br />
          {walking
            ? "左摇杆Y=前进 · 左摇杆X=转向 · 右摇杆=视角 · Back=复位 B退出"
            : quadControl.selJoint >= 0
              ? "左摇杆Y/LT·RT=这一个电机 · 十字上下=膝 · 右摇杆=视角 · Back=复位 B退出"
              : "左摇杆=偏航±45°+髋 · 十字上下/LT·RT=膝 · 右摇杆=视角 · Back=复位 · A站姿 X伏低 Y高抬腿 B退出"}
        </p>;
      })()}
      {quadControl.legNames.map((leg, li) => (
        <fieldset key={leg} style={{
          border: `1px solid ${quadControl.selfMode && quadControl.selLeg === li ? "#7fb4ff" : "#263446"}`,
          borderRadius: 6, margin: "0 0 8px", padding: "4px 8px 6px",
        }}>
          <legend style={{ padding: "0 4px", color: quadControl.selfMode && quadControl.selLeg === li ? "#9dc7f0" : "#8fb4d8" }}>{leg}腿</legend>
          {JOINT_LABELS.map((label, ji) => {
            const i = li * 3 + ji;
            const [lo, hi] = quadControl.limits[ji] ?? [-1, 1];
            const sel = quadControl.selfMode && quadControl.selJoint === ji
              && (quadControl.selLeg < 0 ? 0 : quadControl.selLeg) === li;
            return <div style={{ ...row, borderRadius: 4, background: sel ? "#2a426055" : "transparent" }} key={label}>
              <span style={{ width: 30, color: sel ? "#9dc7f0" : undefined }}>{label}</span>
              <input type="range" min={lo} max={hi} step={0.02} value={targets[i] ?? 0} style={slider}
                onChange={e => setJoint(i, Number(e.target.value))} />
              <span style={{ width: 44, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{Math.round((targets[i] ?? 0) * DEG)}°</span>
            </div>;
          })}
        </fieldset>
      ))}
      <p style={{ margin: 0, color: "#7289a0" }}>目标角直送 MuJoCo（限速+延迟+力矩包线），舵机到不了的角度会顶在限位上。楼梯=训练验收规格：绿热身150mm · 黄250mm×180mm悬空踏板 · 红300mm×300mm。走近四足按 R / 手柄 X 进入载具。</p>
    </>}
  </div>;
}
