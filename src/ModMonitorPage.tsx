import type { CSSProperties } from "react";

type Term = {
  name: string;
  cn: string;
  color?: string;
  note: string;
};

// ---------- 头巾(_20) ----------
const VEIL_TERMS: Term[] = [
  { name: "VlIL", cn: "内带·左", color: "#e03333", note: "头巾内侧宽带·左,9 节链(VlIL_00~08+end),链组 VlIL_end,700 顶点" },
  { name: "VlIR", cn: "内带·右", color: "#ff8c1a", note: "头巾内侧宽带·右,9 节链,链组 VlIR_end,700 顶点" },
  { name: "VlTL", cn: "尾带·左", color: "#3380e0", note: "头巾外侧长尾带·左,9 节链,链组 VlTL_end,264 顶点" },
  { name: "VlTR", cn: "尾带·右", color: "#33c2e0", note: "头巾外侧长尾带·右,9 节链,链组 VlTR_end,264 顶点" },
  { name: "Head", cn: "头骨", color: "#bfbfbf", note: "带顶 12% 渐混 Head,贴头部分保持刚性;Vl 根节(VlXX_00)全挂 Head" },
];

// ---------- 白花/流苏(yifu) ----------
const FLOWER_TERMS: Term[] = [
  { name: "花头", cn: "星形+花瓣", color: "#ffd700", note: "yifu 头顶部(c6~c11,~220v),绑 Head,跟头部动,无物理(本来就该刚性)" },
  { name: "FlL", cn: "流苏·左", color: "#ff4dd2", note: "花下垂吊穗·左(x<0),FlL_00~02+end 3 节,链组 FlL_end,532 顶点" },
  { name: "FlR", cn: "流苏·右", color: "#33c2e0", note: "花下垂吊穗·右(x>0),FlR_00~02+end 3 节,链组 FlR_end,532 顶点" },
  { name: "大蝴蝶结", cn: "背中灰蝶结", note: "yifu 中部大件,绑 Spine,刚性" },
  { name: "后腰蝴蝶结", cn: "c0~c3", note: "yifu 下部 z0.97~1.04 四片(~750v),绑 Spine_0,刚性" },
];

// ---------- 头发(_20 hair 子网格) ----------
const HAIR_TERMS: Term[] = [
  { name: "Hair_B", cn: "背中链", color: "#f22626", note: "红色:背中主发链 9 节(B_00~07),后中下散发梢" },
  { name: "Hair_La", cn: "左侧链·内", color: "#1ad933", note: "绿色:左侧一缕+麻花辫(7 节)" },
  { name: "Hair_Lb", cn: "左侧链·辫", color: "#59f259", note: "浅绿:麻花辫主体(5 节)" },
  { name: "Hair_Lc", cn: "左侧链·碎", color: "#99ff33", note: "黄绿:左侧碎发(5 节)" },
  { name: "Hair_Ld", cn: "左侧链·外", color: "#00994d", note: "深绿:左外侧缕(9 节)" },
  { name: "Hair_Ra", cn: "右侧链·内", color: "#1a80ff", note: "蓝:右侧一缕(9 节)" },
  { name: "Hair_Rb", cn: "右侧链·中", color: "#4db3ff", note: "浅蓝(5 节)" },
  { name: "Hair_Rc", cn: "右侧链·碎", color: "#00d9e6", note: "青(5 节)" },
  { name: "Hair_Rd", cn: "右侧链·外", note: "#0059cc", note: "深蓝:右外侧缕(9 节)" },
  { name: "Hair_F*", cn: "前/鬓链", note: "Fa~Fi 9 条短链(2~3 节),前额鬓角碎发(图上被头冠罩住)" },
  { name: "hair·Head", cn: "发根部", color: "#8c8c8c", note: "灰:hair 内 ~7500v 绑 Head,贴头皮发根(刚性)" },
  { name: "hair2", cn: "刘海/头冠壳", color: "#404040", note: "深灰:17291v 全绑 Head,整片刚性" },
];

// ---------- 袖子(_00) ----------
const SLEEVE_TERMS: Term[] = [
  { name: "SlvL_c_n / SlvR_c_n", cn: "袖链", note: "左右各 7 列(c0~6)×7 节(n0~6),共 98 骨;根节挂 L/R_UpperArm" },
  { name: "Slv 限位", cn: "渐松", note: "angleLimitRad 0.10→1.57 梯度:列0-1 近刚性(锚定列),袖口渐松" },
  { name: "Slv 碰撞", cn: "flag=-1", note: "撞一切;配 4 颗手臂胶囊防穿" },
];

// ---------- 其它子网格 ----------
const MESH_TERMS: Term[] = [
  { name: "Group_0_Sub_5__yifu", cn: "衣饰件", note: "_00 身体 14410v:花/流苏/蝴蝶结/衣片都在这" },
  { name: "Group_0_Sub_0__body", cn: "身体", note: "_00 19022v:皮肤主体" },
  { name: "Group_0_Sub_3__dress2", cn: "裙/下装", note: "_00 18867v" },
  { name: "Group_0_Sub_4__jin", cn: "金属饰件", note: "_00 6663v:领口金饰等" },
  { name: "Group_0_Sub_1__metal2", cn: "头饰金属", note: "_00 1188v(全绑 Head)+ _20 占位" },
  { name: "Group_0_Sub_2__face", cn: "脸/头巾", note: "_20 1928v:面部+头巾布条" },
  { name: "eye/body/hei/yifu 占位", cn: "占位件", note: "_20 里的 4 个 3 顶点占位网格(对应 _00 实体)" },
];

// ---------- 碰撞 ----------
const CAPS_TERMS: Term[] = [
  { name: "头球", cn: "Head 球", note: "原生,r≈0.08,flag=-1" },
  { name: "颈胶囊", cn: "Spine_2→Neck_1", note: "_20 链内,r≈0.045,flag=2(只撞头巾)" },
  { name: "胸胶囊", cn: "Spine_0→Spine_2", note: "_20 链内,r≈0.095,flag=2(只撞头巾)" },
  { name: "肩胶囊×2", cn: "L/R_Shoulder", note: "原生,flag=-1" },
  { name: "腿胶囊×2", cn: "Thigh→Shin", note: "原生 r0.08~0.10,flag=-1" },
  { name: "髋腰胶囊", cn: "Hip→Spine", note: "原生" },
  { name: "臂胶囊×4", cn: "上臂/小臂", note: "_00 链内,上臂 r0.028/0.026、小臂 r0.022/0.020,撞袖子" },
];

// ---------- 文件 ----------
const FILE_TERMS: Term[] = [
  { name: "cha000_20.mesh", cn: "头饰网格", note: "cha0\\cha000\\20\\ + cha003\\20\\ 两槽,~2.05MB" },
  { name: "cha000_00.mesh", cn: "身体网格", note: "cha0\\cha000\\00\\ + cha003\\00\\ 两槽,~2.98MB" },
  { name: "cha000_20.chain.53", cn: "头饰链", note: "cha0\\ 根 + cha000\\ + cha003\\ 三路径,24 组(Hair18+Vl4+杂)" },
  { name: "cha000_00.chain.53", cn: "身体链", note: "cha000/001/002/003 四槽,21 组(Slv14+Fl2+杂)" },
  { name: "cha000.skeleton.5", cn: "骨架", note: "身体骨架;Hair/Vl/Fl 骨内嵌在 mesh 里不走它" },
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
      <h2 style={{ marginTop: 0 }}>RE4 mod 术语对照（指着改）</h2>
      <p style={{ color: "#888", marginTop: -8 }}>
        图里颜色和名字一一对应,说要改哪块直接报名字(例:&quot;VlTL 左边尾带太僵&quot;/&quot;FlL 那条穗不摆&quot;)。
      </p>

      <div style={card}>
        <h3 style={{ marginTop: 0 }}>头巾 Veil — 4 条物理链</h3>
        <img src="/modref/_veil_named.png" style={img} alt="头巾4带" />
        <TermTable terms={VEIL_TERMS} />
      </div>

      <div style={card}>
        <h3 style={{ marginTop: 0 }}>白花/流苏(yifu)— FlL/FlR 链</h3>
        <img src="/modref/_yifu_zone.png" style={img} alt="yifu饰品区" />
        <TermTable terms={FLOWER_TERMS} />
        <p style={{ color: "#888", fontSize: 12 }}>旧图:发饰连通块分色参考</p>
        <img src="/modref/_orn_comps.png" style={img} alt="饰品连通块" />
      </div>

      <div style={card}>
        <h3 style={{ marginTop: 0 }}>头发 Hair — 按链分色</h3>
        <img src="/modref/_hair_named.png" style={img} alt="头发分色·侧前" />
        <img src="/modref/_hair_named_front.png" style={img} alt="头发分色·背面" />
        <TermTable terms={HAIR_TERMS} />
      </div>

      <div style={card}>
        <h3 style={{ marginTop: 0 }}>袖子 Sleeve</h3>
        <img src="/modref/_caps_body.png" style={img} alt="手臂胶囊" />
        <TermTable terms={SLEEVE_TERMS} />
      </div>

      <div style={card}>
        <h3 style={{ marginTop: 0 }}>子网格清单</h3>
        <TermTable terms={MESH_TERMS} />
      </div>

      <div style={card}>
        <h3 style={{ marginTop: 0 }}>碰撞胶囊 Capsules</h3>
        <TermTable terms={CAPS_TERMS} />
      </div>

      <div style={card}>
        <h3 style={{ marginTop: 0 }}>文件对应</h3>
        <TermTable terms={FILE_TERMS} />
      </div>
    </div>
  );
}
