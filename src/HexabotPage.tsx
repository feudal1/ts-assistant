import { Canvas, useFrame } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { buildHexapod, ROBOT_WORLD_SCALE } from "./feudalworld/hexapod";
import { HexapodPhysics } from "./feudalworld/hexapodPhysics";
import { readScopedLocal, writeScopedLocal } from "./instanceScope";
import HexabotServoConsole from "./HexabotServoConsole";

const STORAGE_KEY = "hexabot-panel";
const DEFAULT_PI_HOST = "192.168.1.15";
const TURN_RATE = 0.5;

type Drive = { fwd: number; strafe: number; turn: number };
const IDLE: Drive = { fwd: 0, strafe: 0, turn: 0 };

/** MuJoCo 六足场景：加载 CAD rig，跑 endfield 同款仿真会话，WASD 下发速度。 */
function SimScene({ drive, speedRef, onStatus }: {
  drive: React.MutableRefObject<Drive>;
  speedRef: React.MutableRefObject<number>;
  onStatus: (text: string) => void;
}) {
  const body = useMemo(() => ({
    root: (() => { const g = new THREE.Group(); g.name = "hexabot-sim"; return g; })(),
    physics: undefined as HexapodPhysics | undefined,
  }), []);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    onStatus("正在加载六足模型…");
    fetch("/api/endfield/hexapod", { signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "模型加载失败");
      if (!alive) return;
      speedRef.current = data.definition?.gait?.speedMps || 0.055;
      const rig = buildHexapod(data.components, data.definition);
      body.root.add(rig.model);
      body.physics = new HexapodPhysics(body.root, rig, undefined, () => {
        const d = drive.current;
        if (!d.fwd && !d.strafe && !d.turn) return [0, 0, 0];
        const front = new THREE.Vector3(0, 0, 1).applyQuaternion(body.root.quaternion);
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(body.root.quaternion);
        const mag = Math.max(1, Math.hypot(d.fwd, d.strafe));
        const speed = speedRef.current;
        const vx = (front.x * d.fwd + right.x * d.strafe) / mag;
        const vz = (front.z * d.fwd + right.z * d.strafe) / mag;
        return [vx * speed, -vz * speed, d.turn * TURN_RATE];
      }, onStatus);
    }).catch(error => {
      if (alive) onStatus(`六足仿真不可用：${error instanceof Error ? error.message : String(error)}`);
    });
    return () => {
      alive = false;
      controller.abort();
      body.physics?.dispose();
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      body.root.traverse(object => {
        if (object instanceof THREE.Mesh) { geometries.add(object.geometry); materials.add(object.material as THREE.Material); }
      });
      geometries.forEach(g => g.dispose());
      materials.forEach(m => m.dispose());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body]);

  useFrame((_, delta) => body.physics?.update(delta));

  return <>
    <primitive object={body.root} />
    {/* 地面网格：机器人尺度 1 格 = 0.5m（世界比例 12.5） */}
    <gridHelper args={[6 * ROBOT_WORLD_SCALE, 12, "#3d5a50", "#2a3a35"]} position={[0, -0.01, 0]} />
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.05, 0]} receiveShadow>
      <planeGeometry args={[6 * ROBOT_WORLD_SCALE, 6 * ROBOT_WORLD_SCALE]} />
      <meshStandardMaterial color="#1c2622" />
    </mesh>
  </>;
}

const KEYMAP: Record<string, keyof Drive> = {
  w: "fwd", s: "fwd", a: "turn", d: "turn", q: "strafe", e: "strafe",
  ArrowUp: "fwd", ArrowDown: "fwd", ArrowLeft: "turn", ArrowRight: "turn",
};
const KEYVAL: Record<string, number> = {
  w: 1, ArrowUp: 1, s: -1, ArrowDown: -1,
  a: 1, ArrowLeft: 1, d: -1, ArrowRight: -1,
  q: -1, e: 1,
};

export default function HexabotPage() {
  const [status, setStatus] = useState("准备中…");
  const [view, setView] = useState<"servo" | "walk">(() => {
    const saved = readScopedLocal("hexabot-view");
    return saved === "walk" ? "walk" : "servo";
  });
  const [camLive, setCamLive] = useState(false);
  const [camError, setCamError] = useState(false);
  const [piHost, setPiHost] = useState(() => {
    try {
      const s = JSON.parse(readScopedLocal(STORAGE_KEY) || "{}") as { piHost?: string };
      return s.piHost || DEFAULT_PI_HOST;
    } catch { return DEFAULT_PI_HOST; }
  });
  const drive = useRef<Drive>({ ...IDLE });
  const speedRef = useRef(0.055);
  const pressed = useRef(new Set<string>());

  useEffect(() => {
    writeScopedLocal(STORAGE_KEY, JSON.stringify({ piHost }));
  }, [piHost]);

  useEffect(() => {
    writeScopedLocal("hexabot-view", view);
  }, [view]);

  const recompute = () => {
    const next = { ...IDLE };
    for (const key of pressed.current) {
      const field = KEYMAP[key];
      if (field) next[field] += KEYVAL[key] || 0;
    }
    next.fwd = Math.max(-1, Math.min(1, next.fwd));
    next.strafe = Math.max(-1, Math.min(1, next.strafe));
    next.turn = Math.max(-1, Math.min(1, next.turn));
    drive.current = next;
  };

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      if (!(key in KEYMAP)) return;
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      event.preventDefault();
      pressed.current.add(key);
      recompute();
    };
    const up = (event: KeyboardEvent) => {
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      pressed.current.delete(key);
      recompute();
    };
    const blur = () => { pressed.current.clear(); recompute(); };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  const hold = (key: string) => ({
    onPointerDown: (event: React.PointerEvent) => {
      event.preventDefault();
      (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
      pressed.current.add(key);
      recompute();
    },
    onPointerUp: () => { pressed.current.delete(key); recompute(); },
    onPointerLeave: () => { pressed.current.delete(key); recompute(); },
    onPointerCancel: () => { pressed.current.delete(key); recompute(); },
  });

  const camUrl = `http://${piHost}:8081/cam.mjpeg`;
  const moving = drive.current.fwd || drive.current.strafe || drive.current.turn;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: "#131a17", color: "#cfe0d8", fontFamily: "inherit" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "7px 14px", borderBottom: "1px solid #2a3a34", flexWrap: "wrap" }}>
        <strong style={{ fontSize: 15 }}>蜘蛛机器人</strong>
        <div style={{ display: "flex", border: "1px solid #35504a", borderRadius: 5, overflow: "hidden" }}>
          <button type="button" onClick={() => setView("servo")} style={navBtn(view === "servo")}>舵机控制</button>
          <button type="button" onClick={() => setView("walk")} style={navBtn(view === "walk")}>运动仿真</button>
        </div>
        <span style={{ flex: 1 }} />
        {view === "walk"
          ? <span style={{ fontSize: 12, color: "#8aa598" }} role="status">{status}</span>
          : <span style={{ fontSize: 11, color: "#6d8378" }}>12 路总线舵机 · 实际 / 虚拟两种模式</span>}
      </div>

      {view === "servo" ? (
        <div style={{ flex: 1, minHeight: 0 }}>
          <HexabotServoConsole />
        </div>
      ) : (
        <>
      <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "10px 16px", borderBottom: "1px solid #2a3a34", flexWrap: "wrap" }}>
        <span style={{ fontSize: 12, color: "#8aa598", flex: 1 }} role="status">{status}</span>
        <label style={{ fontSize: 12, color: "#7d9188" }}>
          派地址
          <input
            value={piHost}
            onChange={e => { setPiHost(e.target.value.trim()); setCamError(false); setCamLive(false); }}
            style={{ marginLeft: 6, width: 110, background: "#0d1310", color: "#cfe0d8", border: "1px solid #35504a", borderRadius: 4, padding: "3px 6px" }}
          />
        </label>
        <span style={{ fontSize: 12, color: moving ? "#ffd27a" : "#5f7a70" }}>WASD/方向键 行走 · Q/E 平移 · A/D 转向</span>
      </div>

      <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
        {/* 左：仿真 */}
        <div style={{ flex: 3, position: "relative", borderRight: "1px solid #2a3a34" }}>
          <Canvas
            shadows
            camera={{ position: [4.5 * ROBOT_WORLD_SCALE, 3.2 * ROBOT_WORLD_SCALE, 4.5 * ROBOT_WORLD_SCALE], fov: 45, near: 0.1, far: 500 }}
            style={{ background: "#0d1310" }}
          >
            <ambientLight intensity={0.55} />
            <directionalLight position={[40, 60, 30]} intensity={1.1} castShadow />
            <SimScene drive={drive} speedRef={speedRef} onStatus={setStatus} />
            <OrbitControls makeDefault target={[0, ROBOT_WORLD_SCALE * 0.25, 0]} maxDistance={200} />
          </Canvas>

          {/* 屏幕遥控键 */}
          <div style={{ position: "absolute", left: 14, bottom: 14, display: "grid", gridTemplateColumns: "repeat(3, 44px)", gap: 6, userSelect: "none" }}>
            <span />
            <button style={padBtn} {...hold("w")}>前</button>
            <span />
            <button style={padBtn} {...hold("a")}>左</button>
            <button style={padBtn} {...hold("s")}>后</button>
            <button style={padBtn} {...hold("d")}>右</button>
            <button style={padBtn} {...hold("q")}>平左</button>
            <span />
            <button style={padBtn} {...hold("e")}>平右</button>
          </div>
        </div>

        {/* 右：机上摄像头 */}
        <div style={{ flex: 2, display: "flex", flexDirection: "column", minWidth: 280 }}>
          <div style={{ padding: "8px 14px", borderBottom: "1px solid #2a3a34", display: "flex", alignItems: "center", gap: 8 }}>
            <strong style={{ fontSize: 13 }}>机上摄像头</strong>
            <span style={{
              fontSize: 11, padding: "1px 8px", borderRadius: 10,
              background: camLive ? "#1d4d2f" : camError ? "#5a2320" : "#3a3520",
              color: camLive ? "#7ee2a0" : camError ? "#ff8d7a" : "#d8c26a",
            }}>
              {camLive ? "推流中" : camError ? "连接失败" : "连接中…"}
            </span>
            <button
              type="button"
              onClick={() => { setCamError(false); setCamLive(false); }}
              style={{ marginLeft: "auto", fontSize: 11, background: "#223029", color: "#9fc0b4", border: "1px solid #35504a", borderRadius: 4, padding: "3px 10px", cursor: "pointer" }}
            >重连</button>
          </div>
          <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 12, minHeight: 220 }}>
            <img
              key={camUrl}
              src={camUrl}
              alt="机上摄像头"
              onLoad={() => { setCamLive(true); setCamError(false); }}
              onError={() => { setCamLive(false); setCamError(true); }}
              style={{ maxWidth: "100%", maxHeight: "100%", borderRadius: 6, border: "1px solid #35504a", background: "#0a0f0d" }}
            />
          </div>
          <div style={{ padding: "8px 14px", borderTop: "1px solid #2a3a34", fontSize: 11, color: "#6d8378", lineHeight: 1.7 }}>
            <div>流地址：{camUrl}</div>
            <div>雷达：/dev/ttyUSB0（YDLIDAR X3 Pro · 115200）</div>
            <div>舵机：12 路总线舵机，见「舵机控制」页（实际 / 虚拟两种模式）</div>
          </div>
        </div>
      </div>
        </>
      )}
    </div>
  );
}

const navBtn = (active: boolean): React.CSSProperties => ({
  padding: "5px 14px", fontSize: 12, border: "none", cursor: "pointer",
  background: active ? "#1d4d2f" : "#0d1310",
  color: active ? "#a8f0c0" : "#7d9188",
});

const padBtn: React.CSSProperties = {
  height: 40, fontSize: 13, color: "#cfe0d8", cursor: "pointer",
  background: "#1f2c26", border: "1px solid #3a564d", borderRadius: 6,
  touchAction: "none",
};
