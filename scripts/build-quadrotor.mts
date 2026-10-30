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
const corners = [-10, 10].flatMap(x => [-10, 10].map(z => [x, z]));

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

const frame = extrusion("一体机架（打印件）", PRINT, [0,0,0], plateT, [rect(0,0,48,50)]);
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
for (const [x,z] of corners) frame.operations.push(cylinder(`飞塔M2-${x}-${z}`,x,-0.1,z,5.2,2.3,true));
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
function board(name: string) {
  const b=extrusion(name,BLUE,[0,0,0],2,[rect(0,0,26,26)]);
  b.operations=corners.map(([x,z]) => cylinder(`M2软装孔-${x}-${z}`,x,-0.1,z,2.2,2.3,true));
  return b;
}
function spacers(name: string, height: number) {
  return corners.map(([x,z]) => {
    const b=extrusion(`${name}-${x}-${z}`,"#b7a66b",[x,0,z],height,[circle(0,0,2)]);
    b.operations=[cylinder("M2通孔",x,-0.1,z,height+0.2,2.3,true)];
    return b;
  });
}
// 绑带穿过中心板两槽；顶面低于飞塔，底面包住电池，保留 0.2 mm 装配间隙。
const strap: NativeBody={type:"extrusion",name:"10mm绑带（路径示意）",color:DARK,origin:[0,0,-5],x:X,y:Y,axis:Z,depth:10,
  loops:[rect(0,-9,37,30.4)],operations:[{id:"绑带内腔",name:"绑带内腔",type:"cutSketch",origin:[0,0,-5.1],axis:Z,depth:10.2,diameter:0,width:0,height:0,
    profile:{x:X,y:Y,loops:[rect(0,-9,35,28.4)]}}]};

const catalog: Record<string,NativeBody[]>={
  "机架":[frame], "电机":[motor], "螺旋桨CW":[prop(1)], "螺旋桨CCW":[prop(-1)],
  "电池":[extrusion("4S电池最大包络30×60×21",BLUE,[0,0,0],21,[rect(0,0,30,60)])],
  "电池防滑垫":[extrusion("2mm防滑垫",DARK,[0,0,0],2,[rect(0,0,30,50)])],
  "电池绑带":[strap], "四合一电调":[board("20×20四合一电调PCB包络")], "飞控":[board("20×20飞控PCB包络")],
  "飞塔下隔柱":spacers("4mm下隔柱",4), "飞塔层间隔柱":spacers("7mm层间隔柱",7),
  "接收机":[extrusion("ELRS接收机包络",BLUE,[0,0,0],3,[rect(0,0,18,12)])],
  "接收机绝缘垫":[extrusion("接收机绝缘泡棉",DARK,[0,0,0],2,[rect(0,0,18,12)])],
};
type Instance={id:string;key:string;pivot:number[];fixed?:boolean};
const instances: Instance[]=[{id:"机架-1",key:"机架",pivot:[0,0,0],fixed:true}];
for (const a of arms) {
  const x=round(a.x*motorRadius),z=round(a.z*motorRadius),hand=a.i%2===0?"CW":"CCW";
  instances.push({id:`电机-${a.i+1}`,key:"电机",pivot:[x,motorY,z]},
    {id:`螺旋桨-${a.i+1}-${hand}`,key:`螺旋桨${hand}`,pivot:[x,propY,z]});
}
for (const [key,y] of [["电池",-23],["电池防滑垫",-2],["电池绑带",0],["四合一电调",9],["飞控",18],
  ["飞塔下隔柱",5],["飞塔层间隔柱",11],["接收机绝缘垫",5],["接收机",7]] as const) {
  // 接收机放在飞塔侧边，避开飞控顶面的元件/USB包络。
  instances.push({id:`${key}-1`,key,pivot:[0,y,key.startsWith("接收机")?-20:0]});
}

// Excel 和工程外购清单共用正本；数量含备件，备注注明已建模件，避免重复购买。
export const purchased = [
  ["motor","无刷电机","1404 3800KV；4S；底孔9×9 M2；1.5mm轴；T座M2孔距5mm","4","只","1404 3800KV 4S 9x9 T座","已画包络；钟罩≤Ø18，总高含轴≤18mm。采购前核对厂家图/3寸桨4S推力电流表；不能用12×12底孔或M5桨座替代。"],
  ["stack","飞塔（飞控+四合一电调）","F405；20×20 M2软装；PCB≤26×26；4S/25A每路持续；DShot","1","套","F405 20x20 M2 25A 4S 飞塔","已画两块PCB；含软胶/绝缘垫；层间7mm、下间距4mm，总装高度≤21mm（自机架顶）。确认电容/焊线/USB不碰上板；不另买单路电调。"],
  ["prop","成品3寸三叶桨","3×2×3；1.5mm轴孔；T座M2孔距5mm；CW/CCW","8","只","3寸 3020 三叶 1.5mm T座5mm 正反桨","已画2CW+2CCW；采购4CW+4CCW含一套备桨。轴孔/孔距须匹配电机；外形为示意，严禁导出打印当飞行桨。"],
  ["battery","动力电池","4S LiPo 450mAh ≥75C；XT30；外形≤60×30×21mm","2","块","4S 450mAh XT30 75C","机上1块、备1块，已画最大包络。核对实际重量与持续放电电流；不把650mAh尺寸视作相同；接头与线从机身中部走。"],
  ["rx","ELRS接收机","2.4GHz UART型；CRSF；≤18×12×3mm；与飞控5V兼容","1","只","ExpressLRS 2.4 UART 接收机","已画包络；若飞控自带相同制式接收机则数量改0。接独立UART TX/RX；与遥控器频段/固件主版本匹配；天线避开桨盘。"],
  ["charger","平衡充电器及电源","支持4S LiPo；有JST-XH 5针平衡口；可设0.45A充电","1","套","4S LiPo 平衡充电器 0.45A XT30","需要配套市电电源（或内置AC）；主输出配XT30转接线。按450mAh的1C=0.45A设置，不按插头类型判断支持4S。已有则不买。"],
  ["motor-screw","电机安装螺丝","M2×8 钢螺丝","20","颗","M2x8 内六角 螺丝","16颗安装+4备。机架5mm+1mm垫圈后名义入电机2mm；实物量螺孔深度，螺丝不得触及绕组。"],
  ["motor-washer","电机螺丝垫圈","M2；厚1mm；外径≤4.5mm","20","个","M2 1mm 厚垫圈","与M2×8配套，不得漏装导致顶绕组；若随电机螺丝已满足2mm有效入牙，可替代此组合。"],
  ["prop-screw","T座压桨螺丝","M2×6；匹配电机T座","12","颗","M2x6 T座 压桨螺丝","8颗安装+4备。模型桨毂3mm、钟罩到毂间距1mm，名义入牙2mm；实物桨毂厚度不同须重选长度。"],
  ["stack-fix","飞塔软安装套件","4根M2×25尼龙通杆/螺丝+螺母；4mm下隔柱+7mm层间隔柱各4","1","套","M2 飞塔 尼龙螺丝 软胶柱","已画隔柱。含上垫圈/软胶；与飞塔配套附件合并购买，不用导电铜柱直接压PCB；紧固后不压坏软胶。"],
  ["strap","电池绑带","宽10mm；长约150mm；可穿2.5×12mm槽","2","条","10mm 150mm 电池绑带","机上1条+备1条，已画穿槽路径；确认扣头可穿槽或能拆扣穿带。"],
  ["pad","防滑垫/绝缘泡棉","电池垫30×50×2mm；接收机垫18×12×2mm","1","套","电池 防滑垫 2mm 绝缘泡棉","已画包络；接收机底部连同焊点须绝缘，不直接贴裸PCB。"],
  ["power","电源接头与电源线","XT30公头（机身）+18AWG硅胶红黑线各0.15m+热缩管","1","套","XT30 公头 18AWG 硅胶线","若飞塔附带则不重复买；与电池XT30母头配对，焊接前用万用表确认极性；线固定在中央并留应力释放。"],
  ["cap","低ESR电解电容","35V 220–470µF；按电调厂家要求；包络≤Ø8×15mm","1","只","35V 330uF 低ESR 电容","电调已配套则不重复买；就近焊电源焊盘并绝缘固定在中央后侧，不能伸入桨盘；极性按器件标记。"],
  ["wire","信号线与绝缘辅料","28–30AWG信号线；热缩管；小扎带；接收机天线固定件","1","套","30AWG 硅胶线 热缩管 扎带","电机若出厂线长足够不另买动力线；信号地共地，电机相线沿机臂固定在桨下方。"],
  ["radio","遥控器（已有可不买）","ExpressLRS 2.4GHz发射端及配套电池/充电方式","1","套","ELRS 2.4GHz 遥控器","没有遥控器则必需；已有兼容设备时改0。先配置解锁、失控保护开关，再做无桨测试。"],
  ["smoke","限流保护器（已有可不买）","支持4S/XT30的首次上电限流保护器","1","只","4S XT30 smoke stopper 限流","首次焊接后无桨检查短路/极性用，不能串着进行带桨推力或飞行测试；已有则不买。"],
].map(([id,name,spec,qty,unit,vendor,note]) => ({id:`quad-buy-${id}`,name,spec,qty,unit,vendor,note}));

const notes = [
  "方案为140mm轴距、3寸、1404/3800KV/4S/3020三叶、20×20 M2 F405飞塔；采购规格是配套约束，尚未指定已验证的具体商品SKU。供应商栏为搜索词。",
  "原版问题：无安装孔；机臂8×3.5偏薄；电机底悬空1.75mm；电池32×18×11不符合4S清单；相机无图传且与采购计划矛盾；相同平桨靠摆角不能表示正反桨。",
  "已改：5mm厚一体机架，机臂根16/端12；Ø24电机座9×9 M2孔及Ø5轴尾孔；20×20 M2飞塔孔；底置电池、绑带槽、防滑垫、加高起落架；分离所有外购参考组件，去掉未采购的相机。",
  "相邻电机中心距98.995mm，3寸完整旋转桨盘直径76.2mm，理论边缘净距22.795mm。不能只检查当前桨叶姿态；桨盘最低高度按16.5mm检查中央器件。",
  "工程统一Z朝上，+X为机头。电池最大60(Y)×30(X)×21(Z)mm，底面Z=-23mm，滑橇最低Z=-30.5mm，离地7.5mm。整机包络含旋转桨盘约175.2×175.2×55.5mm；打印机架约123×123×35.5mm。",
  "飞塔PCB只是包络：电调底Z=9mm（下侧元件突出≤2.5mm，避开Z=6.2mm绑带）、飞控底Z=18mm、顶部元件预留至Z=26mm；实际焊盘/元件/接插件高度需按买到的图纸复核。USB从侧面接入，不被打印上盖挡住。",
  "电池绑带一条穿槽；接收机在飞塔侧边X=0,Y=20,Z=7，上下隔2mm绝缘垫，避开飞控顶部元件；接头/电容建议X=0,Y=-20。天线向上固定在中心区域，不跨四个旋转桨盘。电源线不得从电池外缘直接散出到桨下。",
  "电机螺丝名义入牙2mm，M2×8配1mm垫圈；压桨M2×6名义入牙2mm。实际螺孔/桨毂深度优先；转子应能手动自由旋转，不能凭M2规格直接拧到底。",
  "25A电调是每路持续额定且须明确支持4S；最终电机+桨+4S组合以厂家实测最大电流和温升选型。450mAh×75C标称33.75A仅供参考，电池/线/接头持续能力要覆盖任务电流，不能用标称C数代替实测。",
  "先称整机含电池重量；目标约≤250g不是已测结果，若250g则总最大静推至少500g（每电机125g）。必须用所选电机/桨/4S实测推力表复核，未做气动/强度/振动/续航验证。",
  "PETG按平面机架/滑橇朝下打印需要支撑，建议0.2mm层高、5–6圈墙、机臂/电机座100%填充；先打印孔距样件。打印机架是试装原型，带桨飞行前应验证臂刚度/层间强度/振动，必要时换碳板承力机架并重新核对尺寸。",
  "螺旋桨仅购买成品；这里的倾斜三叶仅表示手性和空间包络，不是真实翼型/螺距。CW/CCW是从上往下看的旋向，具体电机编号按所用固件的电机测试页映射，拆桨核对转向。",
  "当前不含摄像头/图传/眼镜。若需要FPV再成套补充相机、电压匹配的图传与天线/眼镜，并重新核对重量和布局。先在拆桨状态检查供电、CRSF、解锁与失控保护。",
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
const targets=process.argv.slice(2);
for (const out of targets.length?targets:[resolve(ROOT,"四旋翼.f3d.json")]) {
  snapshot.sourcePath=resolve(out); mkdirSync(dirname(out),{recursive:true});
  writeFileSync(out,JSON.stringify(snapshot));
  await writeBom(resolve(dirname(out),"四旋翼物料清单.xlsx"));
  writeFileSync(resolve(dirname(out),"检查与装配说明.md"),`# 四旋翼检查与装配说明\n\n${notes.map(t=>`- ${t}`).join("\n\n")}\n`);
  console.log(`已写工程、Excel与装配说明：${dirname(out)}`);
}
async function writeBom(out: string) {
  const require=createRequire(import.meta.url),ExcelJS=require("exceljs"),wb=new ExcelJS.Workbook();
  wb.creator="Feudal3D";
  const sheet=wb.addWorksheet("要买");
  sheet.columns=[{header:"序号",width:7},{header:"名称",width:27},{header:"规格",width:66},{header:"数量",width:9},
    {header:"单位",width:9},{header:"搜索词（非指定供应商）",width:43},{header:"备注",width:96}];
  sheet.addRows(purchased.map((b,i)=>[i+1,b.name,b.spec,b.qty,b.unit,b.vendor,b.note]));
  sheet.views=[{state:"frozen",ySplit:1}]; sheet.autoFilter="A1:G18";
  const print=wb.addWorksheet("自己打印");
  print.columns=[{header:"零件",width:22},{header:"数量",width:8},{header:"材料",width:16},{header:"尺寸mm",width:30},{header:"说明",width:100}];
  print.addRow(["一体机架",1,"PETG（原型）","约123×123×35.5","5mm板/臂；9×9 M2电机孔、20×20 M2飞塔孔、绑带槽、起落架。平放需支撑；试装后验证强度与振动。"]);
  print.addRow(["电机/桨/电池/电子件",0,"外购","见要买页","蓝/深色部件均是外购参考，不随机架打印，桨严禁打印飞行使用。"]);
  const note=wb.addWorksheet("检查与装配"); note.columns=[{header:"说明",width:150}]; note.addRows(notes.map(n=>[n]));
  const wire=wb.addWorksheet("接线核对");
  wire.columns=[{header:"连接",width:30},{header:"要求",width:110}];
  wire.addRows([
    ["4S电池 → XT30 → 电调BAT+/GND","主电源16.8V满电；电容并在电调输入，注意正负；电机相线接电调四组输出。"],
    ["电调 → 飞控","使用配套线序，核对VBAT/GND/电流采样/M1–M4；同形插头不代表线序相同。"],
    ["飞控5V/GND → 接收机5V/GND","购买时确认接收机支持5V；严禁把4S直连接收机。"],
    ["接收机TX → 飞控空闲UART RX；RX → TX","双向CRSF；飞控开启相应Serial RX并选CRSF；同一UART不同时接其他外设。"],
    ["飞控电机测试 → 4个电机","拆桨映射机臂编号，确认X构型、板朝向和旋转方向；相邻反向、对角同向，按固件桨内旋/外旋配置装桨。"],
  ]);
  for (const s of wb.worksheets) {
    s.eachRow((row:any)=>{row.alignment={vertical:"middle",wrapText:true};});
    s.getRow(1).font={bold:true,color:{argb:"FFFFFFFF"}};
    s.getRow(1).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF2F6CB5"}};
  }
  await wb.xlsx.writeFile(out);
}
