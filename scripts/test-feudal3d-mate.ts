import { addMateBetween, removeMate, rigidMoveRoot, applyWorldDelta, type AssemblySnapshot } from "../src/Feudal3dAssembly";
import { worldMatrix } from "../src/feudal3dNative";
import * as THREE from "three";

function part(id: string, parentId = ""): AssemblySnapshot["components"][number] {
  return { id, parentId, name: id, path: `feudal3d:${id}`, configuration: "默认", assembly: false, suppressed: false, hidden: false, fixed: false };
}

const snapshot: AssemblySnapshot = {
  format: "feudal3d-assembly-2",
  name: "t",
  sourcePath: "feudal3d://local",
  configuration: "默认",
  capturedAt: "",
  components: [part("a-1"), part("b-1"), part("c-1")],
  mates: [],
  warnings: [],
  parts: {},
};

const r1 = addMateBetween(snapshot, "a-1", "b-1", "swMateCOINCIDENT");
if (r1.mate.name !== "重合1" || r1.mate.type !== "swMateCOINCIDENT") throw new Error(`unexpected first mate ${JSON.stringify(r1.mate)}`);
if (r1.mate.entities.map(e => e.componentId).join(",") !== "a-1,b-1") throw new Error("entities");

const r2 = addMateBetween(r1.snapshot, "a-1", "c-1", "swMateCONCENTRIC");
if (r2.mate.name !== "同心1" || r2.snapshot.mates.length !== 2) throw new Error("second mate");

const r3 = addMateBetween(r2.snapshot, "b-1", "c-1", "swMateDISTANCE", 0.012);
if (r3.mate.dimensionSI !== 0.012 || r3.mate.name !== "距离1") throw new Error("distance mate");

const faceA = { componentId: "a-1", bodyIndex: 0, faceId: 1, kind: "plane" as const, parametersSI: [0, 0, 0, 0, 0, 1] };
const faceB = { componentId: "b-1", bodyIndex: 0, faceId: 2, kind: "plane" as const, parametersSI: [0, 0, 0.01, 0, 0, -1] };
const r4 = addMateBetween(snapshot, faceA.componentId, faceB.componentId, "swMateCOINCIDENT", undefined, [faceA, faceB]);
if (r4.mate.entities[0].type !== "face" || r4.mate.entities[1].componentId !== "b-1") throw new Error("face inferred parts");
const moved = r4.snapshot.components.find(c => c.id === "b-1")!;
const origin = new THREE.Vector3(0, 0, 10).applyMatrix4(worldMatrix(moved.transformSI));
if (Math.abs(origin.z) > 1e-6) throw new Error(`coincident did not move z, got ${origin.z}`);
const kept = new THREE.Vector3(10, 0, 10).applyMatrix4(worldMatrix(moved.transformSI));
if (Math.hypot(kept.x - 10, kept.y, kept.z) > 1e-4) throw new Error(`already-opposite coincident should only translate, got ${kept.toArray()}`);

const nested: AssemblySnapshot = {
  ...snapshot,
  components: [
    { ...part("a-1"), fixed: true },
    { ...part("asm-1"), assembly: true, transformSI: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0.1, 1] },
    { ...part("b-1", "asm-1"), transformSI: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0.11, 1] },
  ],
};
const nestedFaceB = { ...faceB, parametersSI: [0, 0, 0.11, 0, 0, -1] };
if (rigidMoveRoot(nested, "b-1", "a-1") !== "asm-1") throw new Error("nested part should move as its assembly");
const r5 = addMateBetween(nested, faceA.componentId, nestedFaceB.componentId, "swMateCOINCIDENT", undefined, [faceA, nestedFaceB]);
if (r5.movedId !== "asm-1") throw new Error(`should move assembly, got ${r5.movedId}`);
const nestedMoved = r5.snapshot.components.find(c => c.id === "b-1")!;
const nestedAsm = r5.snapshot.components.find(c => c.id === "asm-1")!;
const nestedOrigin = new THREE.Vector3(0, 0, 0).applyMatrix4(worldMatrix(nestedMoved.transformSI));
if (Math.abs(nestedOrigin.z) > 1e-4) throw new Error(`nested coincident wrote local instead of world, z=${nestedOrigin.z}`);
const asmOrigin = new THREE.Vector3(0, 0, 0).applyMatrix4(worldMatrix(nestedAsm.transformSI));
if (Math.abs(asmOrigin.z + 10) > 1e-4) throw new Error(`assembly root did not move with child, z=${asmOrigin.z}`);
const siblingGap = (nestedMoved.transformSI?.[11] ?? 0) - (nestedAsm.transformSI?.[11] ?? 0);
if (Math.abs(siblingGap - 0.01) > 1e-6) throw new Error(`assembly internals should stay rigid, gap=${siblingGap}`);

let threw = false;
try { addMateBetween(snapshot, "a-1", "a-1", "swMateCOINCIDENT"); } catch { threw = true; }
if (!threw) throw new Error("self mate should fail");

const removed = removeMate(r2.snapshot, r2.mate.id);
if (removed.mate.id !== r2.mate.id) throw new Error("removeMate returned wrong mate");
if (removed.snapshot.mates.some(m => m.id === r2.mate.id)) throw new Error("removeMate did not drop the mate");
if (removed.snapshot.mates.length !== r2.snapshot.mates.length - 1) throw new Error("removeMate dropped extra mates");
if (removed.snapshot.components.length !== r2.snapshot.components.length) throw new Error("removeMate should keep components");
let removeThrew = false;
try { removeMate(snapshot, "missing"); } catch { removeThrew = true; }
if (!removeThrew) throw new Error("removeMate missing id should fail");

// applyWorldDelta：世界系平移（mm 矩阵）写回 transformSI（米），非子孙保持原引用
const flat = applyWorldDelta(snapshot, "b-1", new THREE.Matrix4().makeTranslation(5, -3, 2));
const flatB = flat.components.find(c => c.id === "b-1")!;
const flatPos = new THREE.Vector3(0, 0, 0).applyMatrix4(worldMatrix(flatB.transformSI));
if (Math.hypot(flatPos.x - 5, flatPos.y + 3, flatPos.z - 2) > 1e-6) throw new Error(`applyWorldDelta flat move wrong ${flatPos.toArray()}`);
if (flat.components.find(c => c.id === "a-1") !== snapshot.components.find(c => c.id === "a-1")) throw new Error("non-descendant component object should be untouched");
if (flat.mates !== snapshot.mates || flat.parts !== snapshot.parts) throw new Error("applyWorldDelta should keep mates/parts references");
if (flat === snapshot) throw new Error("applyWorldDelta should return a new snapshot");

// 嵌套：移动子装配时子孙同移、旋转分量不变
const nestedMove = applyWorldDelta(nested, "asm-1", new THREE.Matrix4().makeTranslation(0, 0, -200));
const childAfter = nestedMove.components.find(c => c.id === "b-1")!;
const asmAfter = nestedMove.components.find(c => c.id === "asm-1")!;
const childPos = new THREE.Vector3(0, 0, 0).applyMatrix4(worldMatrix(childAfter.transformSI));
if (Math.hypot(childPos.x, childPos.y, childPos.z - (-90)) > 1e-6) throw new Error(`nested child should move with assembly, got ${childPos.toArray()}`);
const asmPos = new THREE.Vector3(0, 0, 0).applyMatrix4(worldMatrix(asmAfter.transformSI));
if (Math.hypot(asmPos.x, asmPos.y, asmPos.z - (-100)) > 1e-6) throw new Error(`assembly root should move by delta, got ${asmPos.toArray()}`);
if (childAfter.transformSI!.slice(0, 9).join(",") !== "1,0,0,0,1,0,0,0,1") throw new Error("translation should not touch rotation");
if (nestedMove.components.find(c => c.id === "a-1") !== nested.components.find(c => c.id === "a-1")) throw new Error("nested non-descendant should be untouched");

console.log("PASS feudal3d addMateBetween");
