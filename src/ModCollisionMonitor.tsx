import { useEffect, useMemo, useState } from "react";

type Vec3 = [number, number, number];

type CollisionShape = {
  id?: string;
  chain?: string;
  joint?: string;
  pairJoint?: string;
  shape?: number;
  radius?: number;
  endRadius?: number;
  center?: Vec3;
  p0?: Vec3;
  p1?: Vec3;
};

type JointPosition = {
  name: string;
  pos?: Vec3;
};

type CollisionViz = {
  unixtime?: number;
  hasPlayerBody?: boolean;
  jointCount?: number;
  joints?: JointPosition[];
  shapes?: CollisionShape[];
  errors?: string[];
  error?: string;
};

type StaticCollision = {
  id?: string;
  chain?: string;
  joint?: string;
  pairJoint?: string;
  shape?: number;
  radius?: number;
  endRadius?: number;
  pos?: Vec3;
  pairPos?: Vec3;
};

type StaticShapesFile = {
  chains?: Array<{ file?: string; collisions?: StaticCollision[] }>;
  restJoints?: JointPosition[];
};

type CollisionApiResponse = {
  ok?: boolean;
  shapeFileExists?: boolean;
  staticShapes?: StaticShapesFile | null;
  error?: string;
};

type Frame = {
  origin: Vec3;
  lateral: Vec3;
  up: Vec3;
  forward: Vec3;
};

const KEY_JOINTS = new Set([
  "Head",
  "Neck_1",
  "Spine_2",
  "Spine_0",
  "Hip",
  "L_Shoulder",
  "R_Shoulder",
  "L_UpperArm",
  "R_UpperArm",
  "L_Forearm",
  "R_Forearm",
  "L_Hand",
  "R_Hand",
  "L_Thigh",
  "R_Thigh",
  "L_Shin",
  "R_Shin",
]);

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function length(v: Vec3): number {
  return Math.sqrt(dot(v, v));
}

function normalize(v: Vec3, fallback: Vec3): Vec3 {
  const len = length(v);
  if (!Number.isFinite(len) || len < 1e-6) return fallback;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function validVec(v: Vec3 | undefined): v is Vec3 {
  return !!v && v.every((x) => Number.isFinite(x));
}

function findJoint(joints: JointPosition[], name: string): Vec3 | undefined {
  return joints.find((j) => j.name === name && validVec(j.pos))?.pos;
}

function makeFrame(joints: JointPosition[], shapes: CollisionShape[]): Frame | null {
  const hip = findJoint(joints, "Hip");
  const leftShoulder = findJoint(joints, "L_Shoulder");
  const rightShoulder = findJoint(joints, "R_Shoulder");

  let origin = hip;
  if (!origin) {
    const points = shapes.flatMap((s) => [s.center, s.p0, s.p1]).filter(validVec);
    if (!points.length) return null;
    origin = [
      points.reduce((a, p) => a + p[0], 0) / points.length,
      points.reduce((a, p) => a + p[1], 0) / points.length,
      points.reduce((a, p) => a + p[2], 0) / points.length,
    ];
  }

  const lateral = leftShoulder && rightShoulder
    ? normalize(sub(leftShoulder, rightShoulder), [1, 0, 0])
    : [1, 0, 0] as Vec3;
  const up: Vec3 = [0, 1, 0];
  const forward = normalize(cross(lateral, up), [0, 0, 1]);
  return { origin, lateral, up, forward };
}

function addOffset(base: Vec3, offset: Vec3 | undefined): Vec3 {
  return [base[0] + (offset?.[0] || 0), base[1] + (offset?.[1] || 0), base[2] + (offset?.[2] || 0)];
}

function buildStaticViz(defs: StaticShapesFile | null | undefined): CollisionViz | null {
  const joints = (defs?.restJoints || []).filter((j) => validVec(j.pos));
  if (!joints.length || !defs?.chains?.length) return null;
  const jointMap = new Map(joints.map((j) => [j.name, j.pos as Vec3]));
  const shapes: CollisionShape[] = [];

  for (const chain of defs.chains) {
    for (const c of chain.collisions || []) {
      const jointPos = c.joint ? jointMap.get(c.joint) : undefined;
      if (!jointPos) continue;
      const center = addOffset(jointPos, c.pos);
      const entry: CollisionShape = {
        id: c.id,
        chain: c.chain || chain.file,
        joint: c.joint,
        pairJoint: c.pairJoint,
        shape: c.shape,
        radius: c.radius,
        endRadius: c.endRadius,
        center,
      };
      if (c.shape !== 1 && c.pairJoint) {
        const pairPos = jointMap.get(c.pairJoint);
        if (pairPos) {
          entry.p0 = center;
          entry.p1 = addOffset(pairPos, c.pairPos);
        }
      }
      shapes.push(entry);
    }
  }

  return {
    hasPlayerBody: true,
    jointCount: joints.length,
    joints,
    shapes,
    errors: [],
  };
}

function project(point: Vec3, frame: Frame, view: "front" | "side", flipForward: boolean): [number, number] {
  const d = sub(point, frame.origin);
  const horizontalAxis = view === "front" ? frame.lateral : frame.forward;
  const sign = view === "side" && flipForward ? -1 : 1;
  return [dot(d, horizontalAxis) * sign, dot(d, frame.up)];
}

function shapeColor(shape: CollisionShape): string {
  const joint = shape.joint || "";
  const pair = shape.pairJoint || "";
  if (joint === "Head") return "#ff4747";
  if (joint.includes("Thigh") || joint.includes("Shin") || pair.includes("Thigh") || pair.includes("Shin")) return "#4aa3ff";
  if (joint.includes("Arm") || joint.includes("Hand") || pair.includes("Arm") || pair.includes("Hand")) return "#54df72";
  if (joint.includes("Spine") || joint.includes("Neck") || joint.includes("Hip") || pair.includes("Shoulder")) return "#ffbf47";
  return "#d8d8d8";
}

function capsulePoints(shape: CollisionShape): [Vec3, Vec3] | null {
  if (!validVec(shape.p0) || !validVec(shape.p1)) return null;
  return [shape.p0, shape.p1];
}

function CollisionView({
  shapes,
  joints,
  frame,
  view,
  flipForward,
}: {
  shapes: CollisionShape[];
  joints: JointPosition[];
  frame: Frame;
  view: "front" | "side";
  flipForward: boolean;
}) {
  const width = 310;
  const height = 410;
  const margin = 28;

  const projected = useMemo(() => {
    const rows: Array<{
      shape: CollisionShape;
      kind: "sphere" | "capsule";
      a: [number, number];
      b?: [number, number];
      radius: number;
      endRadius: number;
    }> = [];

    for (const shape of shapes) {
      const radius = Math.max(0.005, shape.radius || 0.02);
      const endRadius = Math.max(0.005, shape.endRadius || radius);
      if (shape.shape === 1 && validVec(shape.center)) {
        rows.push({ shape, kind: "sphere", a: project(shape.center, frame, view, flipForward), radius, endRadius });
      } else {
        const capsule = capsulePoints(shape);
        if (capsule) {
          rows.push({
            shape,
            kind: "capsule",
            a: project(capsule[0], frame, view, flipForward),
            b: project(capsule[1], frame, view, flipForward),
            radius,
            endRadius,
          });
        }
      }
    }
    return rows;
  }, [shapes, frame, view, flipForward]);

  const scale = useMemo(() => {
    let maxX = 0.25;
    let maxY = 0.55;
    for (const row of projected) {
      for (const p of row.b ? [row.a, row.b] as [number, number][] : [row.a]) {
        maxX = Math.max(maxX, Math.abs(p[0]) + row.radius);
        maxY = Math.max(maxY, Math.abs(p[1]) + row.radius);
      }
    }
    return Math.min(260, (width - margin * 2) / (maxX * 2), (height - margin * 2) / (maxY * 2));
  }, [projected]);

  const sx = (x: number) => width / 2 + x * scale;
  const sy = (y: number) => height / 2 - y * scale;
  const sorted = [...projected].sort((a, b) => (a.shape.chain || "").localeCompare(b.shape.chain || "")).reverse();

  return (
    <div style={{ flex: "0 0 auto" }}>
      <div style={{ color: "#bbb", fontSize: 13, marginBottom: 6, textAlign: "center" }}>
        {view === "front" ? "正视图（左 ↔ 右）" : "侧视图（后 ↔ 前）"}
      </div>
      <svg width={width} height={height} style={{ background: "#15151b", border: "1px solid #383844", borderRadius: 8 }}>
        <line x1={width / 2} y1={margin} x2={width / 2} y2={height - margin} stroke="#30303a" strokeDasharray="4 5" />
        <line x1={margin} y1={height / 2} x2={width - margin} y2={height / 2} stroke="#30303a" strokeDasharray="4 5" />

        {joints.filter((j) => KEY_JOINTS.has(j.name) && validVec(j.pos)).map((joint) => {
          const [x, y] = project(joint.pos as Vec3, frame, view, flipForward);
          return <circle key={joint.name} cx={sx(x)} cy={sy(y)} r={2.2} fill="#777" opacity={0.8} />;
        })}

        {sorted.map((row, index) => {
          const color = shapeColor(row.shape);
          const chain20 = (row.shape.chain || "").includes("_20");
          const opacity = chain20 ? 0.24 : 0.68;
          const strokeOpacity = chain20 ? 0.55 : 0.95;
          const dash = chain20 ? "5 4" : undefined;
          const key = `${row.shape.id || index}:${view}`;

          if (row.kind === "sphere") {
            return (
              <g key={key}>
                <circle
                  cx={sx(row.a[0])}
                  cy={sy(row.a[1])}
                  r={row.radius * scale}
                  fill={color}
                  fillOpacity={opacity * 0.33}
                  stroke={color}
                  strokeOpacity={strokeOpacity}
                  strokeWidth={chain20 ? 1.4 : 2.2}
                  strokeDasharray={dash}
                />
                <circle cx={sx(row.a[0])} cy={sy(row.a[1])} r={2.5} fill={color} />
              </g>
            );
          }

          if (!row.b) return null;
          const avgRadius = row.shape.shape === 5 ? (row.radius + row.endRadius) / 2 : row.radius;
          return (
            <g key={key}>
              <line
                x1={sx(row.a[0])}
                y1={sy(row.a[1])}
                x2={sx(row.b[0])}
                y2={sy(row.b[1])}
                stroke={color}
                strokeOpacity={opacity}
                strokeWidth={Math.max(2, avgRadius * 2 * scale)}
                strokeLinecap="round"
              />
              <line
                x1={sx(row.a[0])}
                y1={sy(row.a[1])}
                x2={sx(row.b[0])}
                y2={sy(row.b[1])}
                stroke={color}
                strokeOpacity={strokeOpacity}
                strokeWidth={1.2}
                strokeDasharray={dash}
              />
              {row.shape.shape === 5 && (
                <>
                  <circle cx={sx(row.a[0])} cy={sy(row.a[1])} r={row.radius * scale} fill="none" stroke={color} strokeOpacity={strokeOpacity} strokeWidth={1.2} />
                  <circle cx={sx(row.b[0])} cy={sy(row.b[1])} r={row.endRadius * scale} fill="none" stroke={color} strokeOpacity={strokeOpacity} strokeWidth={1.2} />
                </>
              )}
            </g>
          );
        })}

        <text x={10} y={18} fill="#777" fontSize={11}>{view === "front" ? "左" : "后"}</text>
        <text x={width - 22} y={18} fill="#777" fontSize={11}>{view === "front" ? "右" : "前"}</text>
        <text x={10} y={height - 10} fill="#777" fontSize={11}>原点≈Hip，比例自适应</text>
      </svg>
    </div>
  );
}

export default function ModCollisionMonitor() {
  const [data, setData] = useState<CollisionApiResponse | null>(null);
  const [fetchError, setFetchError] = useState("");
  const [flipForward, setFlipForward] = useState(false);
  const [showChain20, setShowChain20] = useState(true);

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const response = await fetch("/modref/chain_collision_shapes.json", { cache: "no-store" });
        const json = await response.json() as StaticShapesFile;
        if (!stopped) {
          setData({ ok: response.ok, shapeFileExists: response.ok, staticShapes: json });
          setFetchError(response.ok ? "" : `HTTP ${response.status}`);
        }
      } catch (err) {
        if (!stopped) setFetchError(err instanceof Error ? err.message : String(err));
      }
    };
    void load();
    return () => {
      stopped = true;
    };
  }, []);

  const viz = useMemo(() => buildStaticViz(data?.staticShapes), [data]);
  const allShapes = useMemo(() => (viz?.shapes || []).filter((shape) => showChain20 || !(shape.chain || "").includes("_20")), [viz, showChain20]);
  const joints = viz?.joints || [];
  const frame = useMemo(() => makeFrame(joints, allShapes), [joints, allShapes]);
  const headShape = allShapes.find((s) => s.joint === "Head" && !(s.chain || "").includes("_20")) || allShapes.find((s) => s.joint === "Head");

  return (
    <div style={cardStyle}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>Chain 碰撞体位置</h3>
        <span style={{ color: "#aaa", fontSize: 13 }}>静态绑定姿势 · 不用开游戏</span>
        <label style={{ color: "#aaa", fontSize: 13 }}>
          <input type="checkbox" checked={showChain20} onChange={(e) => setShowChain20(e.target.checked)} /> 显示 _20 虚线副本
        </label>
        <label style={{ color: "#aaa", fontSize: 13 }}>
          <input type="checkbox" checked={flipForward} onChange={(e) => setFlipForward(e.target.checked)} /> 前后反转
        </label>
      </div>

      <div style={{ color: "#888", fontSize: 12, margin: "8px 0 12px" }}>
        实线 = cha000_00；虚线 = cha000_20。红球是 Head，黄色是躯干/颈肩，蓝色是腿部，绿色是手臂。侧视图重点看红球是否包住脸而不是偏到后脑勺。
      </div>

      {fetchError && <div style={{ color: "#ff7777", marginBottom: 8 }}>接口读取失败：{fetchError}</div>}
      {!fetchError && data && !data.staticShapes && (
        <div style={{ color: "#d8b45f", marginBottom: 8 }}>缺少 chain_collision_shapes.json，暂时不能画静态碰撞体。</div>
      )}

      {frame ? (
        <>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            <CollisionView shapes={allShapes} joints={joints} frame={frame} view="front" flipForward={flipForward} />
            <CollisionView shapes={allShapes} joints={joints} frame={frame} view="side" flipForward={flipForward} />
          </div>
          <div style={{ display: "flex", gap: 18, flexWrap: "wrap", color: "#999", fontSize: 12, marginTop: 10 }}>
            <span>形状数：{allShapes.length}</span>
            <span>骨骼数：{viz?.jointCount ?? joints.length}</span>
            {headShape?.center && (
              <span>
                Head 球心模型坐标：{headShape.center.map((x) => x.toFixed(3)).join(", ")}；r={(headShape.radius || 0).toFixed(3)}
              </span>
            )}
          </div>
        </>
      ) : (
        <div style={{ color: "#777", padding: "28px 0" }}>等待静态骨骼数据…</div>
      )}
    </div>
  );
}

const cardStyle = {
  background: "#1e1e26",
  border: "1px solid #333",
  borderRadius: 10,
  padding: 16,
  marginBottom: 20,
} as const;
