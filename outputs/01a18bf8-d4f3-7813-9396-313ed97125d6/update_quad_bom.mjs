import fs from "node:fs/promises";
import path from "node:path";
import { FileBlob, SpreadsheetFile } from "@oai/artifact-tool";

const sourcePath = "E:/code/code/ts-assistant/outputs/01a18bf8-d4f3-7813-9396-313ed97125d6/四旋翼物料清单-集成版-整机外购清单.xlsx";
const outputDir = "E:/code/code/ts-assistant/outputs/01a18bf8-d4f3-7813-9396-313ed97125d6";
const outputPath = path.join(outputDir, "四旋翼物料清单-首飞采购版-AET.xlsx");
const editMode = process.argv.includes("--edit");
const verifyOutput = process.argv.includes("--verify-output");

const file = await FileBlob.load(verifyOutput ? outputPath : sourcePath);
const workbook = await SpreadsheetFile.importXlsx(file);
const summary = await workbook.inspect({
  kind: "workbook,sheet,table",
  maxChars: 4000,
  tableMaxRows: 5,
  tableMaxCols: 8,
  tableMaxCellChars: 100,
});
console.log(summary.ndjson);

if (editMode) {
  const buy = workbook.worksheets.getItem("要买");
  const print = workbook.worksheets.getItem("自己打印");
  const wiring = workbook.worksheets.getItem("接线核对");
  const assembly = workbook.worksheets.getItem("检查与装配");

  buy.getRange("A2:H14").values = [
    [1,"飞控","AET-H743-BASIC飞控","STM32H743；ArduCopter固件；接口/外形按实物版本核对",0,"套","AET-H743-BASIC flight controller","已下单，不需重复采购。"],
    [2,"动力","20×20四合一电调","3–6S；每路持续≥35A；DShot；电压/电流遥测；BEC参数按电机与外设核对",1,"块","20x20 35A 4-in-1 ESC 3-6S DShot telemetry","匹配1404/3800KV/4S电机桨组合；确认与AET接口、DShot及供电要求兼容。"],
    [3,"遥控","ELRS接收机", "首飞地面电脑MAVLink控制方案不使用",0,"块","ELRS receiver","不单独购买接收机；电脑经地面USB数传连接飞控。"],
    [4,"避障传感器","Benewake TFmini-S前向激光测距模块（后续选配）","UART；前向单束测距；后续避障阶段再核对接口/供电",0,"个","Benewake TFmini-S UART lidar","首飞暂缓，不安装、不采购。"],
    [5,"导航","AET配套GPS模块（+70元选配）","AET-H743-BASIC配套；UART GNSS；罗盘配置待卖家确认",1,"套","AET-H743-BASIC GPS option +70","首飞建议选配；无需另购M10。下单确认是否含罗盘、针序和供电。GPS RTL须完成拆桨失联测试后再启用。"],
    [6,"动力","1404电机四只装（含安装件）","3800KV/4S；9×9 M2底孔；1.5mm轴；T座M2孔距5mm",1,"套","1404 3800KV 四只装 9x9 4S","购买前核对3020桨4S推力、电流与螺丝长度。"],
    [7,"动力","成品正反桨组合包","3×2×3三叶；1.5mm轴孔；T座孔距5mm；4CW+4CCW",1,"包","3020 三叶 1.5mm T座5mm 正反桨 8只","仅用成品桨，包含备件。"],
    [8,"动力","动力电池","4S LiPo 450mAh ≥75C；XT30；外形≤60×30×21mm",2,"块","4S 450mAh XT30 75C","核对实际放电能力、重量及XT30接头。"],
    [9,"工具","AC一体平衡充套装","内置市电电源；4S LiPo；含XT30充电线；可设0.45A",1,"套","AC 一体 平衡充电器 4S XT30","已有兼容充电器则不买。"],
    [10,"辅料","装机辅料组合包","绑带、防滑垫、热缩管/小扎带/天线固定件",1,"包","穿越机 装机辅料包","按机架槽宽及电源接头配齐。"],
    [11,"遥控","遥控器（已有可不买）","首飞地面电脑MAVLink控制方案不使用",0,"套","ELRS遥控器","当前方案不采购手持遥控器。"],
    [12,"数传","MAVLink数传电台（一机载一地面USB端）","空地一对；机载UART；地面USB接电脑；含天线/线束",1,"对","MAVLink telemetry radio pair USB ground air unit","地面电脑经数传收发MAVLink。购买前确认频段法规、接口电平、连接器和线长。"],
    [13,"接口板","雷达接口PCBA（后续选配）","仅在后续确认雷达接口需要时设计",0,"块","TFmini-S interface PCBA","首飞无需PCBA，不纳入当前采购。" ]
  ];
  buy.getRange("A2:H14").format.wrapText = true;
  buy.getRange("A2:H14").format.rowHeight = 54;
  print.getRange("E4").values = [["外购件按要买页采购；首飞含AET配套GPS与MAVLink空地数传。雷达、SLAM和PCBA暂缓。"]];
  assembly.getRange("B3").values = [["首飞不安装雷达，不做视觉SLAM或自动避障；先完成基础飞行、GPS定位、MAVLink控制和失联保护验收。后续再按实际避障需求增加传感器。"]];
  assembly.getRange("B5").values = [["飞控、ESC、GPS与数传均为安装包络，按实物尺寸、接头和重量复核。装机后重称整机，复核重心、电源余量和桨盘净空；当前没有实飞验证。"]];
  wiring.getRange("A5:B8").values = [
    ["GPS/罗盘 → AET GPS接口","确认+70元套件是否含罗盘、针序及供电；按AET手册插接，远离电调与大电流线。无需另购M10。"],
    ["AET UART → 机载MAVLink数传","核对AET版本串口针序与TTL电平，TX/RX交叉、共地；地面端USB接电脑。"],
    ["AET USB → 电脑","烧录AET对应ArduCopter固件，拆桨完成校准、电机序号/旋向与失控保护检查。"],
    ["首飞检查","GPS/罗盘锁定及数传失联动作均先拆桨验证；未验证前不要依赖自动返航。"]
  ];
  assembly.getRange("B2").values = [["140mm轴距、3寸、1404/3800KV、4S/3020三叶；AET-H743-BASIC + 4合1 ESC + AET配套GPS（+70元）+ MAVLink空地数传。地面电脑发送MAVLink控制指令，飞控负责姿态稳定和电机输出；不使用手持遥控器/接收机。雷达与视觉SLAM暂缓。"]];
  assembly.getRange("B4").values = [["拆桨上电，核对AET固件、校准、GPS/罗盘状态、MAVLink双向通信、ESC电机序号与旋向、低电压和失联保护。确认GPS锁定及RTL前先拆桨测试失联动作，随后仅在开阔场地低速首飞。"]];

  workbook.recalculate();
  const inspected = await workbook.inspect({
    kind: "region",
    sheetId: "要买",
    range: "A1:H14",
    maxChars: 6500,
  });
  console.log(inspected.ndjson);
  for (const [sheetName, range, fileName] of [
    ["要买", "A1:H14", "preview-buy.png"],
    ["自己打印", "A1:E4", "preview-print.png"],
    ["接线核对", "A1:B8", "preview-wiring.png"],
    ["检查与装配", "A1:B9", "preview-assembly.png"],
  ]) {
    const image = await workbook.render({ sheetName, range, scale: 1.5, format: "png" });
    await fs.writeFile(path.join(outputDir, fileName), new Uint8Array(await image.arrayBuffer()));
  }
  const xlsx = await SpreadsheetFile.exportXlsx(workbook);
  await xlsx.save(outputPath);
  const saved = await SpreadsheetFile.importXlsx(await FileBlob.load(outputPath));
  const savedCheck = await saved.inspect({
    kind: "region",
    sheetId: "要买",
    range: "A1:H14",
    maxChars: 6500,
  });
  console.log(savedCheck.ndjson);
  const formulaErrors = await saved.inspect({
    kind: "match",
    searchTerm: "#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!",
    options: { useRegex: true, maxResults: 100 },
    summary: "formula error scan",
  });
  console.log(formulaErrors.ndjson);
  console.log(`OUTPUT=${outputPath}`);
} else if (verifyOutput) {
  const buy = workbook.worksheets.getItem("要买");
  const buyCheck = await workbook.inspect({ kind: "region", sheetId: "要买", range: "A1:H14", maxChars: 6500 });
  const wiringCheck = await workbook.inspect({ kind: "region", sheetId: "接线核对", range: "A4:B5", maxChars: 1800 });
  console.log(buyCheck.ndjson);
  console.log(wiringCheck.ndjson);
  const formulaErrors = await workbook.inspect({
    kind: "match",
    searchTerm: "#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!",
    options: { useRegex: true, maxResults: 100 },
    summary: "formula error scan",
  });
  console.log(formulaErrors.ndjson);
  for (const [sheetName, range, fileName] of [
    ["要买", "A1:H14", "verified-buy.png"],
    ["自己打印", "A1:E4", "verified-print.png"],
    ["接线核对", "A1:B8", "verified-wiring.png"],
    ["检查与装配", "A1:B9", "verified-assembly.png"],
  ]) {
    const image = await workbook.render({ sheetName, range, scale: 1.5, format: "png" });
    await fs.writeFile(path.join(outputDir, fileName), new Uint8Array(await image.arrayBuffer()));
  }
  console.log("SAVED_OUTPUT_VERIFIED");
} else {
  for (const [sheetName, range, fileName] of [
    ["要买", "A1:H12", "source-buy.png"],
    ["自己打印", "A1:E4", "source-print.png"],
    ["接线核对", "A1:B8", "source-wiring.png"],
    ["检查与装配", "A1:B9", "source-assembly.png"],
  ]) {
    const image = await workbook.render({ sheetName, range, scale: 1.5, format: "png" });
    await fs.writeFile(path.join(outputDir, fileName), new Uint8Array(await image.arrayBuffer()));
  }
  console.log("SOURCE_PREVIEWS_READY");
}
