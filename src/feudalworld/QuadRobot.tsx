import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import * as THREE from "three";
import { buildHexapod } from "./hexapod";
import { QuadPhysics } from "./quadPhysics";
import { JOINT_COUNT, JOINT_LABELS, onQuadChange, quadControl, quadNotify, setQuadGait, setQuadSeatMode, setQuadSelfMode, setQuadStatus, setQuadTargets } from "./quadControl";
import { stepQuadPad } from "./quadPad";
import { DRIVING_SEAT_KEY } from "../endfield/engItems";
import { WORLD_SCALE } from "./villageWorld";

/** 靠近到这个距离内出现「进入四足」浮标（世界单位，9 ≈ 机身中心 0.72m，站旁边就能上） */
const ENTER_RANGE = 9;

/** Servo-direct quadruped in the stair gym: real CAD body driven by MuJoCo through 12 radian targets. */
export function QuadRobot({ player, stage, placedItems, itemMeshes, onStatus }: {
  player: THREE.Object3D | null; stage: THREE.Object3D | null;
  /** 场景里已摆放的物品：找带 quadMount 的驾驶台 */
  placedItems: { id: string; key?: string; quadMount?: unknown }[];
  itemMeshes?: Map<string, THREE.Object3D>;
  onStatus: (text: string) => void;
}) {
  const body = useMemo(() => {
    const root = new THREE.Group();
    root.name = "四足机器人（舵机直控）";
    root.position.set(0, 0, -2.0 * WORLD_SCALE);
    return { root, physics: undefined as QuadPhysics | undefined };
  }, []);
  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    fetch("/api/endfield/quad", { signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "模型加载失败");
      if (!alive) return;
      const loaded = buildHexapod(data.components, data.definition);
      body.root.add(loaded.model);
      quadControl.legNames = data.definition.legs.map((leg: { name: string }) => leg.name);
      quadControl.limits = data.definition.actuators.limitsRad;
      setQuadTargets(new Array(JOINT_COUNT).fill(0));
      body.physics = new QuadPhysics(body.root, loaded, stage?.userData.feudalworldCollision,
        () => quadControl.targets, () => quadControl.walk, () => quadControl.gait,
        text => { setQuadStatus(text); onStatus(text); });
      quadControl.requestReset = () => {
        setQuadTargets(new Array(JOINT_COUNT).fill(0));
        body.physics?.reset();
      };
      quadControl.teleport = () => {
        if (!player) return;
        const p = body.root.position;
        player.position.set(p.x + 3, p.y, p.z + 3);
      };
      quadControl.selfRoot = body.root;
    }).catch(error => { if (alive) { const msg = `四足模型加载失败：${String(error.message ?? error)}`; setQuadStatus(msg); onStatus(msg); } });
    return () => { alive = false; controller.abort(); body.physics?.dispose(); };
  }, [body, stage, player, onStatus]);
  useEffect(() => () => {
    body.root.traverse(object => {
      if (object instanceof THREE.Mesh) { object.geometry.dispose(); (object.material as THREE.Material).dispose(); }
    });
    quadControl.ready = false; quadControl.fallen = false;
    quadControl.requestReset = () => {}; quadControl.teleport = () => {};
    setQuadSelfMode(false); quadControl.selfRoot = null;
    setQuadStatus("四足仿真未启动");
  }, [body]);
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
    body.physics?.update(delta);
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
    const near = player !== null && Math.hypot(
      player.position.x - body.root.position.x,
      player.position.z - body.root.position.z) < ENTER_RANGE;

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
    const seatNear = Boolean(seatObject && seatDist < ENTER_RANGE + 1.5);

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
