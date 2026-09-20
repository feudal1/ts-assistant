import { buildSheetGeometry, sheetFlatLayout, sheetType4Deduction, sheetBendAllowance, sheetOutsideSetback, sheetKFactor } from "../src/feudal3dSheet.ts";
import * as THREE from "three";

const T = 2.75, R = 2;
const type4 = sheetType4Deduction(T, 90, R);
const ossb = sheetOutsideSetback(90, R, T);
const ba = sheetBendAllowance(90, R, T);

console.log("=== 右滚筒支撑架1050 钣金验证 ===");
console.log(`板厚 T = ${T} mm, 内半径 R = ${R} mm`);
console.log(`Type4 折弯扣除: ${type4} mm`);
console.log(`外伸 OSSB: ${ossb.toFixed(4)} mm`);
console.log(`折弯补偿 BA: ${ba.toFixed(4)} mm`);
console.log(`K 因子: ${sheetKFactor(R)}`);

// 外伸计算（考虑子法兰的 OSSB 叠加）
const mainOssb = ossb + ossb; // 主法兰 OSSB + 子法兰(回折) OSSB
const mainOuter = 30.5 + mainOssb; // 外尺寸 L + OSSB + child OSSB
const returnOuter = 10.25 + ossb; // 回折无子法兰
const mainDev = mainOuter - type4;
const returnDev = returnOuter - type4;
console.log(`主法兰外尺寸: ${mainOuter.toFixed(4)} mm, 展开: ${mainDev.toFixed(4)} mm`);
console.log(`回折外尺寸: ${returnOuter.toFixed(4)} mm, 展开: ${returnDev.toFixed(4)} mm`);

// 基体轮廓未收缩：Type4 法兰所在边向外扩展 R+T
const baseUnshrunk = 80.5 + 2 * (R + T);
const theoryW = baseUnshrunk + 2 * mainDev + 2 * returnDev;
console.log(`基体未收缩宽: ${baseUnshrunk.toFixed(4)} mm`);
console.log(`理论展开总宽: ${theoryW.toFixed(4)} mm`);

const part = {
  thickness: T,
  kFactor: 0.5,
  contour: [
    new THREE.Vector2(-525, 40.25),
    new THREE.Vector2(525, 40.25),
    new THREE.Vector2(525, -40.25),
    new THREE.Vector2(-525, -40.25),
  ],
  plane: {
    origin: new THREE.Vector3(0, 0, 0),
    x: new THREE.Vector3(1, 0, 0),
    y: new THREE.Vector3(0, 1, 0),
    n: new THREE.Vector3(0, 0, 1),
  },
  dir: -1 as const,
  flanges: [
    { id: 2, name: "边线法兰1", parentId: 0, edgeIndex: 0, length: 30.5, angleDeg: 90, reverse: true, radius: R },
    { id: 3, name: "边线法兰2", parentId: 0, edgeIndex: 2, length: 30.5, angleDeg: 90, reverse: true, radius: R },
    { id: 4, name: "边线法兰3", parentId: 2, edgeIndex: 2, length: 10.25, angleDeg: 90, reverse: false, radius: R },
    { id: 5, name: "边线法兰4", parentId: 3, edgeIndex: 2, length: 10.25, angleDeg: 90, reverse: false, radius: R },
  ],
};

const flat = sheetFlatLayout(part);
const allPts = flat.pieces.flat();
const ys = allPts.map(p => p.y);
const xs = allPts.map(p => p.x);
const flatW = Math.max(...ys) - Math.min(...ys);
const flatL = Math.max(...xs) - Math.min(...xs);
console.log(`\n展开图尺寸: ${flatL.toFixed(2)} × ${flatW.toFixed(2)} mm`);
console.log(`理论展开宽: ${theoryW.toFixed(4)} mm`);
console.log(`偏差: ${Math.abs(theoryW - flatW).toFixed(6)} mm`);

const folded = buildSheetGeometry(part);
const pos = folded.geometry.getAttribute("position");
console.log(`\n折弯网格顶点: ${pos.count}`);
console.log(`可做法兰边: ${folded.edges.length}`);
console.log(`\n验证结果: ${Math.abs(theoryW - flatW) < 0.01 ? "PASS" : "FAIL"}`);
