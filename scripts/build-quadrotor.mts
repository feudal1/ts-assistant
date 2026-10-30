// 140 mm / 3 寸四旋翼装配。运行：npx tsx scripts/build-quadrotor.mts [输出.f3d.json]
// 构造时Y向上，写出时刚体旋转到Feudal3D的Z向上，+X为机头。
// 外购件是安装包络，不能据此制造电机/桨或推断飞行性能。
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Module from "manifold-3d";
import type { NativeBody, NativeOperation } from "../../feudal3d/src/feudal3dNative.ts";
import { evaluateNativeBody } from "../../feudal3d/src/feudal3dSolidKernel.ts";

const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
const round = (v: number) => +v.toFixed(6);
const PRINT = "#d5dbe3", BLUE = "#2f6cb5", DARK = "#323844";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../models/四旋翼");
const plateT = 5, motorRadius = 70, motorY = plateT, propY = 19;
const arms = Array.from({ length: 4 }, (_, i) => {
  const angle = Math.PI / 4 + i * Math.PI / 2;
  return { i, x: Math.cos(angle), z: Math.sin(angle) };
});
const corners = [-12.75, 12.75].flatMap(x => [-12.75, 12.75].map(z => [x, z]));

function rect(cx: number, cz: number, w: number, h: number) {
  return [[cx-w/2, cz-h/2], [cx+w/2, cz-h/2], [cx+w/2, cz+h/2], [cx-w/2, cz+h/2]];
}
function circle(x: number, z: number, r: number) {
  return Array.from({ length: 64 }, (_, i) => [round(x+r*Math.cos(i*Math.PI/32)), round(z+r*Math.sin(i*Math.PI/32))]);
}
function extrusion(name: string, color: string, origin: number[], depth: number, loops: number[][][]): NativeBody {
  return { type: "extrusion", name, color, origin, x: X, y: Z, axis: Y, depth, loops };
}
function cylinder(id: string, x: number, y: number, z: number, depth: number, diameter: number, cut = false): NativeOperation {
  return { id, name: id, type: cut ? "cutCylinder" : "addCylinder", origin: [x,y,z].map(round), axis: Y, depth, diameter, width: 0, height: 0 };
}
function sketch(id: string, y: number, depth: number, loop: number[][], cut = false): NativeOperation {
  return { id, name: id, type: cut ? "cutSketch" : "addSketch", origin: [0,y,0], axis: Y, depth,
    diameter: 0, width: 0, height: 0, profile: { x: X, y: Z, loops: [loop.map(p => p.map(round))] } };
}

const frame = extrusion("一体机架（打印件）", PRINT, [0,0,0], plateT, [rect(0,0,54,56)]);
frame.operations = [];
for (const a of arms) {
  // 平面梯形臂：根部 16、末端 12、厚 5；与中心板/电机座实体相连。
  const outline = [[12,-8],[70,-6],[70,6],[12,8]].map(([r,t]) => [a.x*r-a.z*t, a.z*r+a.x*t]);
  frame.operations.push(sketch(`机臂-${a.i+1}`, 0, plateT, outline));
  frame.operations.push(cylinder(`电机座-${a.i+1}`, a.x*70, 0, a.z*70, plateT, 24));
}
for (const x of [-22,22]) for (const z of [-21,21]) {
  frame.operations.push(cylinder(`支腿-${x}-${z}`, x,-28,z,29,5));
}
for (const x of [-22,22]) {
  frame.operations.push({ id: `滑橇-${x}`, name: `滑橇-${x}`, type: "addCylinder", origin: [x,-28,-34], axis: Z, depth: 68, diameter: 5, width: 0, height: 0 });
}
for (const a of arms) {
  const x = a.x*70, z = a.z*70;
  frame.operations.push(cylinder(`轴尾避让-${a.i+1}`,x,-0.1,z,5.2,5,true));
  // 9×9 正方形孔，不是 Ø9 的分布圆；所有电机的方孔朝向相同。
  for (const dx of [-4.5,4.5]) for (const dz of [-4.5,4.5]) {
    frame.operations.push(cylinder(`电机M2-${a.i}-${dx}-${dz}`,x+dx,-0.1,z+dz,5.2,2.3,true));
  }
}
for (const x of [-18,18]) frame.operations.push(sketch(`绑带槽-${x}`,-0.1,5.2,rect(x,0,2.5,12),true));

const motor = extrusion("1404 电机安装包络", BLUE, [0,0,0], 3, [circle(0,0,7)]);
motor.operations = [cylinder("钟罩",0,2.5,0,10.5,18), cylinder("1.5mm桨轴",0,12.5,0,5.5,1.5)];
for (const x of [-4.5,4.5]) for (const z of [-4.5,4.5]) motor.operations.push(cylinder(`底部M2-${x}-${z}`,x,-0.1,z,2.1,1.6,true));
for (const x of [-2.5,2.5]) motor.operations.push(cylinder(`桨T座M2-${x}`,x,11,0,2.1,1.6,true));

function prop(hand: 1 | -1) {
  const b = extrusion(`3寸三叶${hand === 1 ? "CW" : "CCW"}（外形示意）`, hand === 1 ? DARK : "#657080", [0,0,0], 3, [circle(0,0,4)]);
  b.operations = [];
  for (let i=0;i<3;i++) {
    const a=i*2*Math.PI/3, c=Math.cos(a), s=Math.sin(a), p=hand*12*Math.PI/180;
    b.operations.push({ id:`桨叶-${i}`,name:`桨叶-${i}`,type:"addSketch",origin:[0,1.1,0],
      axis:[s*Math.sin(p),Math.cos(p),-c*Math.sin(p)],depth:0.8,diameter:0,width:0,height:0,
      profile:{x:[c,0,s],y:[-s*Math.cos(p),Math.sin(p),c*Math.cos(p)],
        loops:[[[3,-2],[12,-4],[26,-3],[38,-1],[38,1],[26,3],[12,4],[3,2]]]} });
  }
  b.operations.push(cylinder("桨轴孔1.7",0,-3,0,9,1.7,true));
  for (const x of [-2.5,2.5]) b.operations.push(cylinder(`T座通孔-${x}`,x,-3,0,9,2.2,true));
  return b;
}
function board(name: string, size=30, holeSpacing=20, thickness=2) {
  const half=holeSpacing/2;
  const b=extrusion(name,BLUE,[0,0,0],thickness,[rect(0,0,size,size)]);
  b.operations=[-half,half].flatMap(x=>[-half,half].map(z =>
    cylinder(`M2安装孔-${x}-${z}`,x,-0.1,z,thickness+0.2,2.3,true)));
  return b;
}
function spacers(name: string, height: number, holeSpacing=20) {
  const half=holeSpacing/2;
  return [-half,half].flatMap(x=>[-half,half].map(z => {
    const b=extrusion(`${name}-${x}-${z}`,"#b7a66b",[x,0,z],height,[circle(0,0,2)]);
    b.operations=[cylinder("M2通孔",x,-0.1,z,height+0.2,2.3,true)];
    return b;
  }));
}
const fcTray = extrusion("AET飞控无孔位托架（待实物复核）", PRINT, [0,0,0], 2, [rect(0,0,46,46)]);
fcTray.operations = [];
for (const x of [-22.5,22.5]) fcTray.operations.push(sketch(`托架侧边-X${x}`,2,1,rect(x,0,2,46)));
for (const z of [-22.5,22.5]) fcTray.operations.push(sketch(`托架侧边-Z${z}`,2,1,rect(0,z,42,2)));
// 绑带穿过中心板两槽；底面包住电池，保留 0.2 mm 装配间隙。
const strap: NativeBody={type:"extrusion",name:"10mm绑带（路径示意）",color:DARK,origin:[0,0,-5],x:X,y:Y,axis:Z,depth:10,
  loops:[rect(0,-9,37,30.4)],operations:[{id:"绑带内腔",name:"绑带内腔",type:"cutSketch",origin:[0,0,-5.1],axis:Z,depth:10.2,diameter:0,width:0,height:0,
    profile:{x:X,y:Y,loops:[rect(0,-9,35,28.4)]}}]};

const catalog: Record<string,NativeBody[]>={
  "机架":[frame], "电机":[motor], "螺旋桨CW":[prop(1)], "螺旋桨CCW":[prop(-1)],
  "电池":[extrusion("4S电池最大包络30×60×21",BLUE,[0,0,0],21,[rect(0,0,30,60)])],
  "电池防滑垫":[extrusion("2mm防滑垫",DARK,[0,0,0],2,[rect(0,0,30,50)])],
  "电池绑带":[strap],
  "AET-H743-BASIC飞控":[extrusion("AET-H743-BASIC飞控外形包络（尺寸待实物测量）",BLUE,[0,0,0],12,[rect(0,0,42,42)])],
  "AET飞控托架":[fcTray],
  "四合一电调":[board("20×20四合一电调包络",30,20,4)],
  "MAVLink机载数传":[extrusion("机载MAVLink数传模块包络（尺寸示意）",BLUE,[0,0,0],8,[rect(0,0,30,20)])],
  "TFmini-S雷达":[extrusion("Benewake TFmini-S前向测距包络",BLUE,[0,-8,0],16,[rect(0,0,42,15)])],
  "AET+70 GPS模块":[extrusion("AET配套GPS模块外形占位（尺寸待核对）",BLUE,[0,-3,0],6,[rect(0,0,25,25)])],
  "20mm软安装柱":spacers("20mm ESC软安装柱",3,20),
};
type Instance={id:string;key:string;pivot:number[];fixed?:boolean};
const instances: Instance[]=[{id:"机架-1",key:"机架",pivot:[0,0,0],fixed:true}];
for (const a of arms) {
  const x=round(a.x*motorRadius),z=round(a.z*motorRadius),hand=a.i%2===0?"CW":"CCW";
  instances.push({id:`电机-${a.i+1}`,key:"电机",pivot:[x,motorY,z]},
    {id:`螺旋桨-${a.i+1}-${hand}`,key:`螺旋桨${hand}`,pivot:[x,propY,z]});
}
for (const [key,y] of [["电池",-23],["电池防滑垫",-2],["电池绑带",0],
  ["四合一电调",9],["20mm软安装柱",5],["AET飞控托架",13],["AET-H743-BASIC飞控",15],
  ["AET+70 GPS模块",32]] as const) {
  instances.push({id:`${key}-1`,key,pivot:[0,y,0]});
}
instances.push({id:"MAVLink机载数传-1",key:"MAVLink机载数传",pivot:[0,31,34]});

// Excel 和工程外购清单共用正本；数量含备件，备注注明已建模件，避免重复购买。
export const purchased = [
  ["fc","AET-H743-BASIC飞控","STM32H743；ArduPilot Copter固件；多UART；板载蓝牙；外形/安装孔以实物为准","0","套","AET-H743-BASIC flight controller","已下单，不需重复采购。无需接口转接PCBA；优先用配套预制线束插接。CAD暂按42×42×12mm外形包络占位，不代表实测尺寸或孔距；收到实物后复核托架。"],
  ["esc","20×20四合一电调","3–6S；每路持续≥35A；DShot；20×20软安装；带电压/电流遥测","1","块","20x20 35A 4-in-1 ESC 3-6S DShot telemetry","与1404/3800KV/4S实测电流匹配；独立于飞控，按所选H743固件支持的DShot协议配置。CAD暂按30×30×4mm包络。"],
  ["radar","Benewake TFmini-S前向激光测距模块（后续选配）","约5g；42×15×16mm；UART；窄视场单束测距","0","个","Benewake TFmini-S UART lidar","首飞阶段暂不采购，先验证基础飞行与MAVLink控制；后续做避障时再加，配预制线束直连飞控UART，无需PCBA。"],
  ["telemetry","MAVLink数传电台（一机载一地面USB端）","透明串口/MAVLink；机载UART；地面USB连接电脑；天线及线束齐全","1","对","MAVLink telemetry radio pair USB ground air unit","让地面电脑接收遥测并发送控制/任务指令；AET板载蓝牙仅近距离调参，不作为远距离链路。购买前核对法规频段、空地套件和串口电平。"],
  ["gnss","AET配套GPS模块（+70元选配）","UART GNSS；5V供电；ArduPilot兼容；配套罗盘情况待确认","1","套","AET-H743-BASIC GPS option +70","首飞建议选配，支持GPS定点与MAVLink失联RTL；无需另买M10。下单时确认模块针序及是否含罗盘，尺寸按实物复核。"],
  ["motor","1404电机四只装（含安装件）","3800KV/4S；9×9 M2底孔；1.5mm轴；T座M2孔距5mm","1","套","1404 3800KV 四只装 9x9 4S","含4电机+20颗M2×8+20个1mm垫圈+12颗M2×6压桨螺丝（均含备件）。底螺丝穿5mm机架+1mm垫圈后入牙2mm，实物螺孔优先；钟罩≤Ø18，总高含轴≤18mm，须核对3020桨4S推力电流表。"],
  ["prop","成品正反桨组合包","3×2×3三叶；1.5mm轴孔；T座孔距5mm；4CW+4CCW","1","包","3020 三叶 1.5mm T座5mm 正反桨 8只","机上2CW+2CCW、备用2CW+2CCW；孔距必须匹配电机，压桨螺丝随电机套装配齐。仅买成品，模型桨是外形示意，不打印飞行桨。"],
  ["battery","动力电池","4S LiPo 450mAh ≥75C；XT30；外形≤60×30×21mm","2","块","4S 450mAh XT30 75C","机上1块、备1块，已画最大包络。核对实际重量与持续放电电流；不把650mAh尺寸视作相同；接头与线从机身中部走。"],
  ["charger","AC一体平衡充套装","内置市电电源；4S LiPo；JST-XH 5针平衡口；含XT30充电线；可设0.45A","1","套","AC 一体 平衡充电器 4S XT30","买内置AC电源的型号并配齐市电线和XT30输出线，省去独立电源与转接头采购。450mAh按1C=0.45A充电；已有兼容设备则不买。"],
  ["accessory","装机辅料组合包","10×150mm绑带2条；30×50×2mm防滑垫1片；热缩管/小扎带/天线固定件","1","包","穿越机 装机辅料包 10mm 绑带 防滑垫","请卖家按列出内容配包，不代表通用辅料包一定齐全；绑带扣须可拆或可穿2.5×12槽。电源线、电容按ESC/电池接头要求配齐，不重复采购。"],
].map(([id,name,spec,qty,unit,vendor,note]) => ({id:`quad-buy-${id}`,name,spec,qty,unit,vendor,note}));

const notes = [
  "首飞整合方案：140mm轴距、3寸、1404/3800KV/4S/3020三叶。已下单AET-H743-BASIC运行ArduPilot Copter，地面电脑经MAVLink数传下发控制指令，飞控负责姿态稳定和电机输出；不配手持遥控器或独立接收机。首飞建议加购AET配套+70元GPS，雷达、视觉SLAM和自动避障暂缓。",
  "整机外购清单已统一为ArduPilot架构；AET-H743-BASIC已下单，待购数量为0。外购配件按套装去重；已有兼容遥控器或充电器时可按表备注减购。",
  "AET官方文档列出AET-H743-BASIC的ArduPilot固件与插头接线方式；板载蓝牙使用UART7。模型按UART3=GPS、UART8/Serial8=MAVLink数传预留；具体串口、针序和电平以所购版本接线图核对。",
  "首飞不装TFmini-S，不做视觉SLAM或自动避障；先验证稳定飞行、GPS定位、地面站MAVLink控制与失联保护。GPS+罗盘组件的配套内容须向卖家确认；没有罗盘时按飞控指南补充兼容罗盘或确认板载罗盘可用。",
  "CAD中的AET飞控按42×42×12mm外形占位，官方可读资料未给出机械图/孔距；打印托架采用四边限位，不依赖PCB安装孔。此尺寸只是布局包络，收到实物后必须量外形、接口方向与叠层高度再定稿。ESC/GPS/数传按包络示意，GPS模块外形按实物复核。",
  "140mm机架、3寸桨、1404/4S仍是原型基线；增加相机/视频链路后须重新称重、检查重心、桨盘净空和电源余量。当前未完成实飞、强度、振动或避障验证。",
  "相邻电机中心距98.995mm，3寸完整旋转桨盘直径76.2mm，理论边缘净距22.795mm。不能只检查当前桨叶姿态；桨盘最低高度按16.5mm检查中央器件。",
  "工程统一Z朝上，+X为机头。电池最大60(Y)×30(X)×21(Z)mm，底面Z=-23mm，滑橇最低Z=-30.5mm，离地7.5mm。整机包络含旋转桨盘约175.2×175.2×55.5mm；打印机架约123×123×35.5mm。",
  "AET飞控置于新打印四边托架内，托架位于四合一电调上方；AET板外形、侧向插头和层间高度尚未实测，打印件只作适配原型，不可直接作为最终尺寸。无需雷达接口PCBA。",
  "接线按预制线束直插：AET配套GPS接对应GPS/UART接口，机载MAVLink数传接UART8/Serial8；保留UART7给板载蓝牙。UART编号、针序和GPS罗盘连接按实物丝印/说明书复核。",
  "首飞不买手持遥控器或独立接收机；地面电脑通过USB数传电台连接飞控发送控制指令，AET飞控负责姿态闭环和电机输出。GPS RTL仅在完成参数配置、GPS锁定和拆桨失联测试后启用；未验证前不要依赖自动返航。",
  "电机螺丝名义入牙2mm，M2×8配1mm垫圈；压桨M2×6名义入牙2mm。实际螺孔/桨毂深度优先；转子应能手动自由旋转，不能凭M2规格直接拧到底。",
  "电调每路持续额定建议≥35A并支持4S；最终电机+桨+4S组合以厂家实测最大电流和温升选型。450mAh×75C标称33.75A仅供参考，不能用标称C数代替实测。",
  "先称整机含电池重量；目标约≤250g不是已测结果，若250g则总最大静推至少500g（每电机125g）。必须用所选电机/桨/4S实测推力表复核，未做气动/强度/振动/续航验证。",
  "PETG按平面机架/滑橇朝下打印需要支撑，建议0.2mm层高、5–6圈墙、机臂/电机座100%填充；先打印孔距样件。打印机架是试装原型，带桨飞行前应验证臂刚度/层间强度/振动，必要时换碳板承力机架并重新核对尺寸。",
  "螺旋桨仅购买成品；这里的倾斜三叶仅表示手性和空间包络，不是真实翼型/螺距。CW/CCW是从上往下看的旋向，具体电机编号按所用固件的电机测试页映射，拆桨核对转向。",
  "地面电脑通过USB数传电台连接地面站，经MAVLink向飞控发送控制/任务指令；姿态稳定与电机输出由飞控完成。AET板载蓝牙适合近距离调试。先拆桨完成固件、校准、GPS、数传和失控保护检查，再进行开阔场地低速首飞。",
];

// 绕X轴+90°，保持右手系。必须连草图基向量/操作方向一起旋转，不能只旋转缓存网格。
const zUp = (v: number[]) => [v[0],-v[2],v[1]];
function orientBody(body: NativeBody): NativeBody {
  if (body.type!=="extrusion") throw new Error("当前目录只应包含拉伸体");
  return {...body,origin:zUp(body.origin),x:zUp(body.x),y:zUp(body.y),axis:zUp(body.axis),
    operations:body.operations?.map(op=>({...op,origin:zUp(op.origin),axis:zUp(op.axis),
      profile:op.profile?{...op.profile,x:zUp(op.profile.x),y:zUp(op.profile.y)}:undefined}))};
}
const kernel = await (Module as any)(); kernel.setup();
const parts: Record<string,{nativeBodies:NativeBody[]}> = {};
for (const [key,bodies] of Object.entries(catalog)) {
  parts[`feudal3d:${key}|默认`] = {nativeBodies:bodies.map(orientBody).map(body => {
    const evaluated=evaluateNativeBody(kernel,body);
    console.log(`${key}/${body.name}: ${evaluated.volumeMm3.toFixed(1)} mm³`);
    return {...body,evaluated};
  })};
}
const snapshot={format:"feudal3d-assembly-2",name:"四旋翼",sourcePath:"",configuration:"默认",capturedAt:new Date().toISOString(),
  components:instances.map(i => ({id:i.id,parentId:"",name:i.id,path:`feudal3d:${i.key}`,configuration:"默认",assembly:false,
    suppressed:false,hidden:false,fixed:!!i.fixed,transformSI:[1,0,0,0,1,0,0,0,1,...zUp(i.pivot).map(v=>v/1000),1]})),
  mates:[],warnings:["外购件为规格包络；采购前须核对实物尺寸与推力/电流数据。", "打印机架为试装原型，尚未完成强度、振动或飞行验证。"],parts,purchased};
const targets=process.argv.slice(2).filter(arg=>arg!=="--assembly-only");
for (const out of targets.length?targets:[resolve(ROOT,"四旋翼.f3d.json")]) {
  snapshot.sourcePath=resolve(out); mkdirSync(dirname(out),{recursive:true});
  writeFileSync(out,JSON.stringify(snapshot));
  if (!process.argv.includes("--assembly-only")) await writeBom(resolve(dirname(out),"四旋翼物料清单-集成版.xlsx"));
  writeFileSync(resolve(dirname(out),"检查与装配说明.md"),`# 四旋翼检查与装配说明\n\n${notes.map(t=>`- ${t}`).join("\n\n")}\n`);
  console.log(`已写工程${process.argv.includes("--assembly-only")?"与":"、Excel与"}装配说明：${dirname(out)}`);
}
async function writeBom(out: string) {
  const require=createRequire(import.meta.url),ExcelJS=require("exceljs"),wb=new ExcelJS.Workbook();
  wb.creator="Feudal3D";
  const sheet=wb.addWorksheet("要买");
  sheet.columns=[{header:"序号",width:7},{header:"名称",width:27},{header:"规格",width:66},{header:"数量",width:9},
    {header:"单位",width:9},{header:"搜索词（非指定供应商）",width:43},{header:"备注",width:96}];
  sheet.addRows(purchased.map((b,i)=>[i+1,b.name,b.spec,b.qty,b.unit,b.vendor,b.note]));
  sheet.views=[{state:"frozen",ySplit:1}]; sheet.autoFilter=`A1:G${purchased.length+1}`;
  const print=wb.addWorksheet("自己打印");
  print.columns=[{header:"零件",width:22},{header:"数量",width:8},{header:"材料",width:16},{header:"尺寸mm",width:30},{header:"说明",width:100}];
  print.addRow(["一体机架与AET飞控托架",1,"PETG（原型）","约123×123×35.5","机架加宽至54×56mm中心板；飞控托架无PCB孔位依赖，按42×42×12mm布局包络暂画，须收到实物后复核。平放需支撑；带桨前验证强度与振动。"]);
  print.addRow(["飞控/电调/GPS/数传/电机/桨/电池",0,"外购","见要买页","蓝/深色部件均是外购安装包络，不随机架打印；GPS支架需按实物外形和线缆方向复核；桨严禁打印飞行使用。"]);
  const note=wb.addWorksheet("检查与装配"); note.columns=[{header:"说明",width:150}]; note.addRows(notes.map(n=>[n]));
  const wire=wb.addWorksheet("接线核对");
  wire.columns=[{header:"连接",width:30},{header:"要求",width:110}];
  wire.addRows([
    ["4S电池 → ESC BAT+/GND","满电16.8V；电源线、电容按ESC要求配置；拆桨用万用表核对正负和短路。"],
    ["四个电机 → ESC M1–M4三相输出","按ArduPilot电机测试页核对电机序号、X构型和CW/CCW旋向。"],
    ["ESC信号/遥测 → H743","按具体FC/ESC针脚表连接供电、地、M1–M4和电流/电压遥测。"],
    ["AET配套GPS/罗盘 → AET GPS接口","先确认+70元套件是否含罗盘、接口针序与供电；按AET说明插接，罗盘远离电调、电机和大电流线。无需另购M10。"],
    ["AET UART8/Serial8 → 机载MAVLink数传","核对TTL电平与TX/RX；地面端接电脑USB。板载蓝牙UART7仅近距离使用。"],
    ["AET USB → 电脑","烧录AET-H743-BASIC对应ArduCopter固件，完成校准、GPS/罗盘、数传及失控保护配置；先拆桨验收，不启用未验证的自动返航。"],
  ]);
  for (const s of wb.worksheets) {
    s.eachRow((row:any)=>{row.alignment={vertical:"middle",wrapText:true};});
    s.getRow(1).font={bold:true,color:{argb:"FFFFFFFF"}};
    s.getRow(1).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF2F6CB5"}};
  }
  await wb.xlsx.writeFile(out);
}
