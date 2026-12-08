import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import ModCollisionMonitor from "./ModCollisionMonitor";
import ModHairPhysicsMonitor from "./ModHairPhysicsMonitor";

type MonitorStep = {
  seq: number;
  label?: string;
  note?: string;
  views?: string[];
  polys?: number;
  ver?: number;
  color?: string;
};

type MonitorProject = {
  id: string;
  steps: MonitorStep[];
};

function LiveModShots() {
  const [projects, setProjects] = useState<MonitorProject[]>([]);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const res = await fetch("/api/mod-monitor", { cache: "no-store" });
        if (!res.ok) throw new Error("监控接口 " + res.status);
        const data = await res.json();
        if (!stop) {
          setProjects(Array.isArray(data.projects) ? data.projects : []);
          setError("");
          setLoaded(true);
        }
      } catch (err) {
        if (!stop) setError(err instanceof Error ? err.message : String(err));
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 4000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, []);

  const heise = projects.find((p) => p.id === "heise3");
  const others = projects.filter((p) => p.id !== "heise3");
  return (
    <div style={card}>
      <h3 style={{ marginTop: 0 }}>身体和衣服分色（游戏里这一版静止姿）</h3>
      {error ? <p style={{ color: "#e66" }}>{error}</p> : null}
      {!loaded ? <p style={{ color: "#888" }}>正在读取监控…</p> : null}
      {loaded && !heise ? <p style={{ color: "#888" }}>heise3 还没有快照。</p> : null}
      {heise?.steps.map((step) => (
        <div key={step.seq} style={{ marginBottom: 18 }}>
          <div style={{ color: "#ffd700", marginBottom: 6 }}>
            {step.color ? (
              <span style={{ ...chip(step.color), width: 14, height: 14 }} />
            ) : null}
            {step.label || "部件 " + step.seq}
            {step.polys ? <span style={{ color: "#888" }}> · {step.polys} 面</span> : null}
            {step.note ? <span style={{ color: "#aaa" }}> · {step.note}</span> : null}
          </div>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            {(step.views || []).map((view) => (
              <img
                key={view}
                src={`/api/mod-monitor/img?p=heise3&s=${step.seq}&v=${view}&t=${step.ver || 0}`}
                style={img}
                alt={`${step.label || step.seq} ${view}`}
              />
            ))}
          </div>
        </div>
      ))}
      {others.length > 0 ? (
        <p style={{ color: "#666" }}>另外还有 {others.map((p) => p.id).join("、")} 的历史快照。</p>
      ) : null}
    </div>
  );
}

type Term = {
  name: string;
  cn: string;
  color?: string;
  note: string;
};

// ---------- 绑骨分区(历史无物理基线参考,顶点色=主导权重骨) ----------
const ZONE_TERMS: Term[] = [
  { name: "Head", cn: "头绑区", color: "#e03333", note: "红色:7896v。长发主体+脸/冠/口齿(jin)全绑头,跟头部刚性转动——长发现在是一块 overall 刚体,无物理版就这样" },
  { name: "Neck_1", cn: "颈绑区", color: "#ff8c1a", note: "橙色:3926v。后发际线以下贴颈部分+部分身体皮肤" },
  { name: "Hip", cn: "髋绑区", color: "#3380e0", note: "蓝色:12410v,最大一块。大裙摆主体+月亮挂饰+背饰,全跟髋刚性" },
  { name: "Spine_0", cn: "腰绑区", color: "#8a33e0", note: "紫色:2244v。腰部饰品/裙腰部分" },
  { name: "Spine_1/2", cn: "胸绑区", color: "#33c2e0", note: "青色:2973v。胸部衣饰+躯干" },
  { name: "L_Arm", cn: "左臂区", color: "#1ad933", note: "绿色:1626v。左臂+左袖口,刚绑臂骨" },
  { name: "R_Arm", cn: "右臂区", color: "#99ff33", note: "黄绿:1753v。右臂+右袖口" },
  { name: "L/R_Leg", cn: "腿脚区", color: "#595959", note: "灰色:3359v。腿/鞋" },
  { name: "other", cn: "手指杂项", color: "#ff00ff", note: "品红:4731v。手指等小组(分区图仅按主导骨着色,混绑处颜色取主导)" },
];

// ---------- 材质槽 ----------
const MESH_TERMS: Term[] = [
  { name: "Group_0_Sub_0__body", cn: "身体", note: "23482v:肌/衣/鞋/袜/袖口/头饰等 20 种 PMX 材质合并,贴图 body_ALBD" },
  { name: "Group_0_Sub_1__metal2", cn: "占位", note: "3v 空壳:原为面具手持道具位,手杖改替刀后已拆除" },
  { name: "Group_0_Sub_2__hei", cn: "头发", note: "5906v:全部髪材质,贴图 hei_ALBD" },
  { name: "Group_0_Sub_3__dress2", cn: "大裙摆", note: "7487v:裙摆网格系,贴图 dress2_ALBD" },
  { name: "Group_0_Sub_4__jin", cn: "脸/五官", note: "3208v:颜/睫/目/口舌齿,贴图 jin_ALBD(颜.png)" },
  { name: "Group_0_Sub_5__yifu", cn: "光带", note: "832v:发光飘带系,贴图 yifu_ALBD(光带.png)" },
];

// ---------- 手杖刀 ----------
const KNIFE_TERMS: Term[] = [
  { name: "wp5000_00.mesh", cn: "手杖刀", note: "假面.pmx 杖 2564v 整根替换格斗刀,刃向 -Y 对齐原刀,握点在杖身 30% 处,全绑 _00" },
  { name: "CombatKnife_ALBD", cn: "杖贴图", note: "器.png 原图同名覆盖,法线换平;mdf 未动" },
  { name: "wp5001", cn: "战斗刀", note: "另一把刀未替换,需要的话同一套文件复制即得" },
];

// ---------- 文件 ----------
const FILE_TERMS: Term[] = [
  { name: "cha000_00.mesh", cn: "身体网格", note: "cha000/001/002/003 共 7 槽同步,1,822,112 字节；hei 发根/发帽已改绑 Head 与主导 Pc 发链" },
  { name: "cha000.skeleton.5", cn: "骨架", note: "10,568 字节,未变" },
  { name: "cha000_00.chain.53", cn: "链文件", note: "当前物理版：头发用原生发链参数，裙摆用原生裙摆参数；Pc08~11/Pc35~36 末端分支不独立模拟" },
  { name: "wp\\wp50\\wp5000\\00\\", cn: "刀目录", note: "mesh + ALBD + NRMR 三个松散文件覆盖" },
];

// ---------- 已知问题/状态 ----------
const STATE_TERMS: Term[] = [
  { name: "当前版本", cn: "原生结构移植", note: "头发 9 条活跃 Pc 链使用 RE4R 原生发链参数；Pc07/Pc33 保留完整 5 节点，Pc12/Pc37 大侧发参与物理，後髪7/8 细发权重已并入邻近主/侧发链" },
  { name: "裙摆物理", cn: "原生裙摆", note: "8 条裙摆/星饰链使用官方 Skirt02 参数：gravityY=-30、节点半径 0.02~0.03" },
  { name: "待核对", cn: "上下不一致", note: "重点看顶部 Head 刚性区、Pc12/Pc37 侧发链、主长发 Pc07/Pc33 与末端继承区之间的过渡是否断层" },
  { name: "待核对", cn: "眼部棋盘格", note: "脸上/头侧偶尔有黑白格小片=缺贴图,疑似目/目光系 UV 或材质槽位问题" },
];

const card: CSSProperties = {
  background: "#1e1e26",
  border: "1px solid #333",
  borderRadius: 10,
  padding: 16,
  marginBottom: 20,
};
const img: CSSProperties = {
  maxWidth: 420,
  borderRadius: 8,
  border: "1px solid #444",
  display: "block",
  marginBottom: 10,
};
const chip = (c?: string): CSSProperties => ({
  display: "inline-block",
  width: 12,
  height: 12,
  borderRadius: 3,
  background: c ?? "#666",
  marginRight: 6,
  verticalAlign: "middle",
});

function TermTable({ terms }: { terms: Term[] }) {
  return (
    <table style={{ borderCollapse: "collapse", fontSize: 13, width: "100%" }}>
      <tbody>
        {terms.map((t) => (
          <tr key={t.name} style={{ borderBottom: "1px solid #2a2a32" }}>
            <td style={{ padding: "6px 8px", whiteSpace: "nowrap", fontFamily: "Consolas,monospace", color: "#9cdcfe" }}>
              <span style={chip(t.color)} />
              {t.name}
            </td>
            <td style={{ padding: "6px 8px", color: "#ffd700", whiteSpace: "nowrap" }}>{t.cn}</td>
            <td style={{ padding: "6px 8px", color: "#aaa" }}>{t.note}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function ModMonitorPage() {
  return (
    <div style={{ padding: 24, color: "#ddd", overflowY: "auto", height: "100%", boxSizing: "border-box" }}>
      <LiveModShots />
      <h2 style={{ marginTop: 0 }}>RE4 阿哈 mod 分区对照（指着改）</h2>
      <p style={{ color: "#888", marginTop: -8 }}>
        图里颜色=主导权重骨分区,说要改哪块直接报名字(例:&quot;Hip 蓝区裙摆太僵&quot;/&quot;Head 红区发梢穿模&quot;)。
      </p>

      <ModHairPhysicsMonitor />

      <ModCollisionMonitor />

      <div style={card}>
        <h3 style={{ marginTop: 0 }}>绑骨分区（历史无物理基线参考）</h3>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <img src="/modref/aha_zone_front.png" style={img} alt="分区·前" />
          <img src="/modref/aha_zone_back.png" style={img} alt="分区·后" />
          <img src="/modref/aha_zone_side.png" style={img} alt="分区·侧" />
        </div>
        <TermTable terms={ZONE_TERMS} />
      </div>

      <div style={card}>
        <h3 style={{ marginTop: 0 }}>材质槽清单</h3>
        <TermTable terms={MESH_TERMS} />
      </div>

      <div style={card}>
        <h3 style={{ marginTop: 0 }}>手杖刀 wp5000</h3>
        <TermTable terms={KNIFE_TERMS} />
      </div>

      <div style={card}>
        <h3 style={{ marginTop: 0 }}>文件对应</h3>
        <TermTable terms={FILE_TERMS} />
      </div>

      <div style={card}>
        <h3 style={{ marginTop: 0 }}>状态/已知问题</h3>
        <TermTable terms={STATE_TERMS} />
      </div>
    </div>
  );
}
