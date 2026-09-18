import * as THREE from "three";
import { buildSheetFlatGeometry, buildSheetGeometry, sheetBendAllowance } from "../src/feudal3dSheet.ts";

const part = {
  thickness: 2,
  kFactor: 0.5,
  contour: [
    new THREE.Vector2(-40, -25),
    new THREE.Vector2(40, -25),
    new THREE.Vector2(40, 25),
    new THREE.Vector2(-40, 25),
  ],
  plane: {
    origin: new THREE.Vector3(0, 0, 0),
    x: new THREE.Vector3(1, 0, 0),
    y: new THREE.Vector3(0, 0, -1),
    n: new THREE.Vector3(0, 1, 0),
  },
  dir: 1 as const,
  flanges: [
    { id: 2, name: "边线法兰1", parentId: 0, edgeIndex: 1, length: 30, angleDeg: 90, radius: 2 },
  ],
};

const folded = buildSheetGeometry(part);
const pos = folded.geometry.getAttribute("position");
if (!pos || pos.count < 24) throw new Error(`折弯网格顶点过少: ${pos?.count}`);
if (folded.edges.length < 6) throw new Error(`可做法兰边过少: ${folded.edges.length}`);
const flat = buildSheetFlatGeometry(part);
const fp = flat.getAttribute("position");
if (!fp || fp.count < 24) throw new Error(`展开网格顶点过少: ${fp?.count}`);
const ba = sheetBendAllowance(90, 2, 2, 0.5);
if (!(ba > 4 && ba < 5)) throw new Error(`90° R2 t2 K0.5 扣除应约 4.71，实际 ${ba}`);
console.log(`ok vertices=${pos.count} edges=${folded.edges.length} ba=${ba.toFixed(3)}`);
