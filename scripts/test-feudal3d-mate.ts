import { addMateBetween, removeMate, reverseMate, rigidMoveRoot, assemblyMoveTarget, applyWorldDelta, lockCoincidentDelta, coincidentPlaneLockCount, normalizeCoincidentPlaneFrames, matesOfAssembly, mateFocusPoints, type AssemblySnapshot } from "../src/Feudal3dAssembly";
import { matrixToTransformSI, worldMatrix } from "../src/feudal3dNative";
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
if (r4.mate.alignment !== "swMateAlignANTI_ALIGNED") throw new Error(`coincident should start anti-aligned, got ${r4.mate.alignment}`);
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
const fixedChild: AssemblySnapshot = {
  ...snapshot,
  components: [
    part("a-1"),
    { ...part("asm-1"), assembly: true, transformSI: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0.1, 1] },
    { ...part("b-1", "asm-1"), fixed: true, transformSI: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0.11, 1] },
  ],
};
const fixedChildMate = addMateBetween(fixedChild, "a-1", "b-1", "swMateCOINCIDENT", undefined, [faceA, nestedFaceB]);
if (fixedChildMate.movedId !== "asm-1") throw new Error(`fix inside sub-assembly should still move that assembly, moved ${fixedChildMate.movedId}`);
const fixedChildAsm = fixedChildMate.snapshot.components.find(c => c.id === "asm-1")!;
const fixedChildPart = fixedChildMate.snapshot.components.find(c => c.id === "b-1")!;
const fixedChildAsmZ = new THREE.Vector3(0, 0, 0).applyMatrix4(worldMatrix(fixedChildAsm.transformSI)).z;
const fixedChildPartZ = new THREE.Vector3(0, 0, 0).applyMatrix4(worldMatrix(fixedChildPart.transformSI)).z;
if (Math.abs(fixedChildAsmZ + 10) > 1e-3) throw new Error(`floating assembly should carry the internally fixed part, z=${fixedChildAsmZ}`);
if (Math.abs(fixedChildPartZ) > 1e-3) throw new Error(`internally fixed part should land on the mate plane, z=${fixedChildPartZ}`);
if (fixedChildMate.snapshot.components.find(c => c.id === "a-1")?.transformSI) throw new Error("other floating part should stay when the assembly can move");
const internalGap = (fixedChildPart.transformSI?.[11] ?? 0) - (fixedChildAsm.transformSI?.[11] ?? 0);
if (Math.abs(internalGap - 0.01) > 1e-6) throw new Error(`internal fix should keep the part rigid to its assembly, gap=${internalGap}`);
const fixedAssembly: AssemblySnapshot = {
  ...fixedChild,
  components: fixedChild.components.map(c => c.id === "asm-1" ? { ...c, fixed: true } : c),
};
const fixedAssemblyMate = addMateBetween(fixedAssembly, "a-1", "b-1", "swMateCOINCIDENT", undefined, [faceA, nestedFaceB]);
if (fixedAssemblyMate.movedId !== "a-1") throw new Error(`fixed sub-assembly instance should stay, moved ${fixedAssemblyMate.movedId}`);
if (fixedAssemblyMate.snapshot.components.find(c => c.id === "asm-1")?.transformSI?.join(",") !== fixedAssembly.components.find(c => c.id === "asm-1")?.transformSI?.join(",")) {
  throw new Error("fixed sub-assembly instance should not move");
}
const fixedB = { ...snapshot, components: snapshot.components.map(c => c.id === "b-1" ? { ...c, fixed: true } : c) };
const swapTop = addMateBetween(fixedB, "a-1", "b-1", "swMateCOINCIDENT", undefined, [faceA, faceB]);
if (swapTop.movedId !== "a-1") throw new Error(`fixed part should make the other side move, got ${swapTop.movedId}`);
if (swapTop.snapshot.components.find(c => c.id === "b-1")?.transformSI) throw new Error("fixed part should keep its pose");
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

if (assemblyMoveTarget(snapshot, "b-1") !== "b-1") throw new Error("top-level part should move itself");
if (assemblyMoveTarget(nested, "b-1") !== "asm-1") throw new Error("part inside sub-assembly should move the sub-assembly");
if (assemblyMoveTarget(nested, "asm-1") !== "asm-1") throw new Error("sub-assembly selection moves itself");
const deep: AssemblySnapshot = {
  ...snapshot,
  components: [
    { ...part("outer"), assembly: true },
    { ...part("inner", "outer"), assembly: true },
    part("leaf", "inner"),
  ],
};
if (assemblyMoveTarget(deep, "leaf") !== "outer") throw new Error("nested part should move the top-level sub-assembly");
if (assemblyMoveTarget(deep, "inner") !== "outer") throw new Error("inner sub-assembly should move with its top-level parent");
const spun = applyWorldDelta(snapshot, "b-1", new THREE.Matrix4().makeRotationZ(Math.PI / 2));
const spunPt = new THREE.Vector3(10, 0, 0).applyMatrix4(worldMatrix(spun.components.find(c => c.id === "b-1")!.transformSI));
if (Math.hypot(spunPt.x, spunPt.y - 10, spunPt.z) > 1e-4) throw new Error(`rotation delta should spin about Z, got ${spunPt.toArray()}`);

const rev = reverseMate(r4.snapshot, r4.mate.id);
if (rev.movedId !== "b-1" || rev.mate.alignment !== "swMateAlignALIGNED") throw new Error(`reverse alignment ${rev.mate.alignment} moved ${rev.movedId}`);
const flipped = new THREE.Vector3(10, 0, 10).applyMatrix4(worldMatrix(rev.snapshot.components.find(c => c.id === "b-1")!.transformSI));
if (Math.hypot(flipped.x + 10, flipped.y, flipped.z) > 1e-4) throw new Error(`reverse should flip about the mate plane, got ${flipped.toArray()}`);
const revBack = reverseMate(rev.snapshot, rev.mate.id);
if (revBack.mate.alignment !== "swMateAlignANTI_ALIGNED") throw new Error("second reverse should restore anti-align");
const restored = new THREE.Vector3(10, 0, 10).applyMatrix4(worldMatrix(revBack.snapshot.components.find(c => c.id === "b-1")!.transformSI));
if (Math.hypot(restored.x - 10, restored.y, restored.z) > 1e-4) throw new Error(`second reverse should restore pose, got ${restored.toArray()}`);
let reverseThrew = false;
try { reverseMate(r2.snapshot, r2.mate.id); } catch { reverseThrew = true; }
if (!reverseThrew) throw new Error("mate without planes should not reverse");

const faceBOffset = { componentId: "b-1", bodyIndex: 0, faceId: 2, kind: "plane" as const, parametersSI: [0.08, 0.04, 0.02, 0, 0, -1] };
const rOff = addMateBetween(snapshot, "a-1", "b-1", "swMateCOINCIDENT", undefined, [faceA, faceBOffset]);
const offRev = reverseMate(rOff.snapshot, rOff.mate.id);
const offWorld = worldMatrix(offRev.snapshot.components.find(c => c.id === "b-1")!.transformSI);
const offFace = new THREE.Vector3(80, 40, 20).applyMatrix4(offWorld);
const offAbove = new THREE.Vector3(80, 40, 30).applyMatrix4(offWorld);
if (offFace.distanceTo(new THREE.Vector3(80, 40, 0)) > 1e-3) throw new Error(`reverse should keep the contact point, got ${offFace.toArray()}`);
if (offAbove.distanceTo(new THREE.Vector3(80, 40, -10)) > 1e-3) throw new Error(`reverse should flip through the contact, got ${offAbove.toArray()}`);
const offBack = reverseMate(offRev.snapshot, offRev.mate.id);
const offRestored = new THREE.Vector3(80, 40, 20).applyMatrix4(worldMatrix(offBack.snapshot.components.find(c => c.id === "b-1")!.transformSI));
if (offRestored.distanceTo(new THREE.Vector3(80, 40, 0)) > 1e-3) throw new Error(`second reverse should restore offset contact, got ${offRestored.toArray()}`);

const bPlane = r4.snapshot.mates[0].entities[1].parametersSI!;
if (Math.abs(bPlane[2]) > 1e-6 || Math.abs(bPlane[5] + 1) > 1e-6) throw new Error(`moving plane should follow the snap, got ${bPlane}`);
const freeDelta = new THREE.Matrix4().makeTranslation(0, 0, 4);
if (lockCoincidentDelta(r1.snapshot, "b-1", freeDelta) !== freeDelta) throw new Error("mate without planes should not lock motion");

const apart = lockCoincidentDelta(r4.snapshot, "b-1", new THREE.Matrix4().makeTranslation(0, 0, 8));
const apartPos = new THREE.Vector3();
apart.decompose(apartPos, new THREE.Quaternion(), new THREE.Vector3());
if (apartPos.length() > 1e-4) throw new Error(`coincident should refuse to separate, got ${apartPos.toArray()}`);
const slide = lockCoincidentDelta(r4.snapshot, "b-1", new THREE.Matrix4().makeTranslation(3, -2, 8));
const slidePos = new THREE.Vector3();
const slideQuat = new THREE.Quaternion();
slide.decompose(slidePos, slideQuat, new THREE.Vector3());
if (Math.hypot(slidePos.x - 3, slidePos.y + 2, slidePos.z) > 1e-4) throw new Error(`slide should drop the normal, got ${slidePos.toArray()}`);
const slideAgain = lockCoincidentDelta(r4.snapshot, "b-1", slide);
const againPt = new THREE.Vector3(10, 3, 7).applyMatrix4(slideAgain);
const oncePt = new THREE.Vector3(10, 3, 7).applyMatrix4(slide);
if (againPt.distanceTo(oncePt) > 1e-4) throw new Error(`lock should be idempotent, ${againPt.toArray()} vs ${oncePt.toArray()}`);

const slid = applyWorldDelta(r4.snapshot, "b-1", slide);
const slidFace = new THREE.Vector3(0, 0, 10).applyMatrix4(worldMatrix(slid.components.find(c => c.id === "b-1")!.transformSI));
if (Math.hypot(slidFace.x - 3, slidFace.y + 2, slidFace.z) > 1e-3) throw new Error(`slid face left the plane, ${slidFace.toArray()}`);
const pull = lockCoincidentDelta(slid, "b-1", new THREE.Matrix4().makeTranslation(0, 0, 4));
const pullPos = new THREE.Vector3();
pull.decompose(pullPos, new THREE.Quaternion(), new THREE.Vector3());
if (pullPos.length() > 1e-3) throw new Error(`second pull apart should still be locked, ${pullPos.toArray()}`);

const tilt = lockCoincidentDelta(r4.snapshot, "b-1", new THREE.Matrix4().makeRotationX(0.7));
const tiltPos = new THREE.Vector3();
const tiltQuat = new THREE.Quaternion();
tilt.decompose(tiltPos, tiltQuat, new THREE.Vector3());
const tiltAng = 2 * Math.acos(Math.min(1, Math.abs(tiltQuat.w)));
if (tiltAng > 1e-4 || tiltPos.length() > 1e-4) throw new Error(`tilt should be removed, ang=${tiltAng} p=${tiltPos.toArray()}`);
const spin = lockCoincidentDelta(r4.snapshot, "b-1", new THREE.Matrix4().makeRotationZ(Math.PI / 2));
const spinQuat = new THREE.Quaternion();
spin.decompose(new THREE.Vector3(), spinQuat, new THREE.Vector3());
const spinAng = 2 * Math.acos(Math.min(1, Math.abs(spinQuat.w)));
const spinAxis = new THREE.Vector3(spinQuat.x, spinQuat.y, spinQuat.z).normalize();
if (Math.abs(spinAng - Math.PI / 2) > 1e-3 || Math.abs(Math.abs(spinAxis.z) - 1) > 1e-3) throw new Error(`spin about normal should stay, ang=${spinAng} axis=${spinAxis.toArray()}`);

const both: AssemblySnapshot = {
  ...r4.snapshot,
  mates: [...r4.snapshot.mates, {
    id: "m2", scope: "", name: "重合2", type: "swMateCOINCIDENT", alignment: "swMateAlignANTI_ALIGNED", suppressed: false,
    entities: [
      { componentId: "a-1", type: "face", surfaceType: 4001, parametersSI: [0, 0, 0, 0, 1, 0] },
      { componentId: "b-1", type: "face", surfaceType: 4001, parametersSI: [0, 0, 0, 0, -1, 0] },
    ],
  }],
};
const slot = lockCoincidentDelta(both, "b-1", new THREE.Matrix4().makeTranslation(4, 5, 6));
const slotPos = new THREE.Vector3();
slot.decompose(slotPos, new THREE.Quaternion(), new THREE.Vector3());
if (Math.hypot(slotPos.x - 4, slotPos.y, slotPos.z) > 1e-4) throw new Error(`two planes should leave only the free axis, got ${slotPos.toArray()}`);

console.log("PASS feudal3d addMateBetween");

// 两个很接近平行、但仍相交的平面也必须同时满足，不能放行第二面的法向位移。
const smallAngle = 0.002;
const nearParallel: AssemblySnapshot = {
  ...both,
  mates: both.mates.map((m, i) => i === 0 ? m : {
    ...m,
    entities: m.entities.map((e, j) => ({
      ...e,
      parametersSI: [0, 0, 0, 0, Math.sin(smallAngle) * (j ? -1 : 1), Math.cos(smallAngle) * (j ? -1 : 1)],
    })),
  }),
};
const nearMove = lockCoincidentDelta(nearParallel, "b-1", new THREE.Matrix4().makeTranslation(4, 500, 6));
const nearPos = new THREE.Vector3().setFromMatrixPosition(nearMove);
if (nearPos.distanceTo(new THREE.Vector3(4, 0, 0)) > 1e-4) throw new Error(`nearly parallel planes separated: ${nearPos.toArray()}`);

// 动件两个面平行，固定侧只差 0.3°（网格法向）。这仍是同一条贴合方向：可以沿面滑动、绕法向转动，不能报方向冲突。
const meshDeg = 0.3 * Math.PI / 180;
const meshNoise: AssemblySnapshot = {
  ...r4.snapshot,
  mates: [...r4.snapshot.mates, {
    id: "m-mesh", scope: "", name: "重合网格", type: "swMateCOINCIDENT", alignment: "swMateAlignANTI_ALIGNED", suppressed: false,
    entities: [
      { componentId: "a-1", type: "face", surfaceType: 4001, parametersSI: [0, 0, 0, 0, Math.sin(meshDeg), Math.cos(meshDeg)] },
      { componentId: "b-1", type: "face", surfaceType: 4001, parametersSI: [0, 0, 0, 0, 0, -1] },
    ],
  }],
};
const meshSlide = lockCoincidentDelta(meshNoise, "b-1", new THREE.Matrix4().makeTranslation(5, 3, 8));
const meshPos = new THREE.Vector3().setFromMatrixPosition(meshSlide);
if (meshPos.distanceTo(new THREE.Vector3(5, 0, 0)) > 0.05) throw new Error(`mesh-noise coincident should slide on the face, got ${meshPos.toArray()}`);
const meshSpin = lockCoincidentDelta(meshNoise, "b-1", new THREE.Matrix4().makeRotationZ(Math.PI / 2));
const meshQuat = new THREE.Quaternion();
meshSpin.decompose(new THREE.Vector3(), meshQuat, new THREE.Vector3());
const meshAng = 2 * Math.acos(Math.min(1, Math.abs(meshQuat.w)));
if (Math.abs(meshAng - Math.PI / 2) > 1e-2) throw new Error(`mesh-noise coincident should keep spin about normal, ang=${meshAng}`);
let meshConflict = false;
try { lockCoincidentDelta(meshNoise, "b-1", new THREE.Matrix4().makeTranslation(1, 2, 3)); } catch { meshConflict = true; }
if (meshConflict) throw new Error("sub-degree normal noise must not report a direction conflict");
const wide: AssemblySnapshot = {
  ...r4.snapshot,
  mates: [...r4.snapshot.mates, {
    id: "m-wide", scope: "", name: "重合宽角", type: "swMateCOINCIDENT", alignment: "swMateAlignANTI_ALIGNED", suppressed: false,
    entities: [
      { componentId: "a-1", type: "face", surfaceType: 4001, parametersSI: [0, 0, 0, 0, Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)] },
      { componentId: "b-1", type: "face", surfaceType: 4001, parametersSI: [0, 0, 0, 0, 0, -1] },
    ],
  }],
};
let wideConflict = false;
try { lockCoincidentDelta(wide, "b-1", new THREE.Matrix4().makeTranslation(1, 0, 0)); } catch (e) { wideConflict = String(e).includes("方向无法同时满足"); }
if (!wideConflict) throw new Error("30° direction mismatch must still report a direction conflict");

// 读入的重合配合里常有直线/参考（reportedType 1）。不能当成平面，否则还没点新配合，零件就拖不动，新建也报方向冲突。
const withLine: AssemblySnapshot = {
  ...r4.snapshot,
  mates: [...r4.snapshot.mates, {
    id: "m-line", scope: "", name: "重合直线", type: "swMateCOINCIDENT", alignment: "swMateAlignCLOSEST", suppressed: false,
    entities: [
      { componentId: "b-1", type: "reference", reportedType: 1, parametersSI: [0.018, 0.266, 0, 0.469, -0.883, 0, 0, 0] },
      { componentId: "a-1", type: "reference", reportedType: 3, parametersSI: [0, 0, 0, 0, 0, 1, 0, 0] },
    ],
  }],
};
if (coincidentPlaneLockCount(withLine, "b-1") !== 1) throw new Error("a coincident line must not add a plane lock");
const lineSlide = lockCoincidentDelta(withLine, "b-1", new THREE.Matrix4().makeTranslation(4, -2, 9));
const linePos = new THREE.Vector3().setFromMatrixPosition(lineSlide);
if (linePos.distanceTo(new THREE.Vector3(4, -2, 0)) > 1e-4) throw new Error(`line mate blocked the slide, got ${linePos.toArray()}`);
const lineMate = addMateBetween(withLine, "a-1", "b-1", "swMateCOINCIDENT", undefined, [
  { componentId: "a-1", bodyIndex: 0, faceId: 1, kind: "plane", parametersSI: [0, 0.02, 0, 0, 1, 0] },
  { componentId: "b-1", bodyIndex: 0, faceId: 1, kind: "plane", parametersSI: [0, 0.05, 0, 0, -1, 0] },
]);
if (lineMate.mate.alignment !== "swMateAlignANTI_ALIGNED") throw new Error("new plane mate should ignore the coincident line");

// 已分开的旧位姿：提交复位/平移时也必须先投影，再同时用于画面和保存。
const separated = applyWorldDelta(r4.snapshot, "b-1", new THREE.Matrix4().makeTranslation(0, 0, 25));
const repair = lockCoincidentDelta(separated, "b-1", new THREE.Matrix4().makeTranslation(3, 0, 8));
const repaired = applyWorldDelta(separated, "b-1", repair);
const repairedFace = new THREE.Vector3(0, 0, 10).applyMatrix4(worldMatrix(repaired.components.find(c => c.id === "b-1")!.transformSI));
if (repairedFace.distanceTo(new THREE.Vector3(3, 0, 0)) > 1e-4) throw new Error(`separated plane did not reattach: ${repairedFace.toArray()}`);
console.log("PASS coincident repair and nearly parallel planes");

function assertCoincidentPlanes(s: AssemblySnapshot, label: string) {
  for (const m of s.mates) {
    const [a, b] = m.entities.map(e => e.parametersSI!);
    const na = new THREE.Vector3(...a.slice(3, 6) as [number, number, number]);
    const nb = new THREE.Vector3(...b.slice(3, 6) as [number, number, number]);
    const gap = na.dot(new THREE.Vector3(a[0] - b[0], a[1] - b[1], a[2] - b[2])) * 1000;
    const expectedDot = m.alignment.includes("ANTI") ? -1 : 1;
    if (Math.abs(gap) > 1e-4 || Math.abs(na.dot(nb) - expectedDot) > 1e-6) {
      throw new Error(`${label}: ${m.name} gap=${gap} normalDot=${na.dot(nb)}`);
    }
  }
}

// 界面复现：第一组 X 面反向重合，再把当前两个同向 Y 面设为反向重合。
// 只对齐第二组面会绕 Z 翻转，把第一组 X 面拉开 40 mm。
const uiStart = applyWorldDelta(snapshot, "b-1", new THREE.Matrix4().makeTranslation(100, 0, 0));
const uiFirst = addMateBetween(uiStart, "a-1", "b-1", "swMateCOINCIDENT", undefined, [
  { componentId: "a-1", bodyIndex: 0, faceId: 0, kind: "plane", parametersSI: [.02, 0, .02, 1, 0, 0] },
  { componentId: "b-1", bodyIndex: 0, faceId: 0, kind: "plane", parametersSI: [.12, 0, .02, 1, 0, 0] },
]);
const uiSecond = addMateBetween(uiFirst.snapshot, "a-1", "b-1", "swMateCOINCIDENT", undefined, [
  { componentId: "a-1", bodyIndex: 0, faceId: 1, kind: "plane", parametersSI: [0, -.02, .02, 0, -1, 0] },
  { componentId: "b-1", bodyIndex: 0, faceId: 1, kind: "plane", parametersSI: [.04, -.02, .02, 0, -1, 0] },
]);
assertCoincidentPlanes(uiSecond.snapshot, "creating second mate must preserve first");
if (uiSecond.mate.alignment !== "swMateAlignANTI_ALIGNED") throw new Error(`perpendicular faces should stay anti-aligned, got ${uiSecond.mate.alignment}`);

// 两组面夹角不是 90°，且第二面法向与「反向」要求相反：必须改成同向，不能报方向冲突。
const wedge = Math.PI / 3;
const wedgeFirst = addMateBetween(snapshot, "a-1", "b-1", "swMateCOINCIDENT", undefined, [
  { componentId: "a-1", bodyIndex: 0, faceId: 0, kind: "plane", parametersSI: [0, 0, 0, 0, 0, 1] },
  { componentId: "b-1", bodyIndex: 0, faceId: 0, kind: "plane", parametersSI: [0, 0, 0.02, 0, 0, -1] },
]);
const wedgeSecond = addMateBetween(wedgeFirst.snapshot, "a-1", "b-1", "swMateCOINCIDENT", undefined, [
  { componentId: "a-1", bodyIndex: 0, faceId: 2, kind: "plane", parametersSI: [0, 0, 0, Math.sin(wedge), 0, Math.cos(wedge)] },
  { componentId: "b-1", bodyIndex: 0, faceId: 2, kind: "plane", parametersSI: [0, 0, 0, -Math.sin(wedge), 0, Math.cos(wedge)] },
]);
if (wedgeSecond.mate.alignment !== "swMateAlignALIGNED") throw new Error(`wedge should flip to aligned, got ${wedgeSecond.mate.alignment}`);
assertCoincidentPlanes(wedgeSecond.snapshot, "non-right angle must pick the alignment that matches");
const noisy = 0.3 * Math.PI / 180;
const noisySecond = addMateBetween(wedgeFirst.snapshot, "a-1", "b-1", "swMateCOINCIDENT", undefined, [
  { componentId: "a-1", bodyIndex: 0, faceId: 3, kind: "plane", parametersSI: [0, 0, 0, 1, 0, 0] },
  { componentId: "b-1", bodyIndex: 0, faceId: 3, kind: "plane", parametersSI: [0, 0, 0, -Math.cos(noisy), 0, Math.sin(noisy)] },
]);
const noisyNormals = noisySecond.snapshot.mates[1].entities.map(e => new THREE.Vector3(...e.parametersSI!.slice(3, 6) as [number, number, number]));
if (noisyNormals[0].dot(noisyNormals[1]) > -0.999) throw new Error(`sub-degree noise should still mate, dot=${noisyNormals[0].dot(noisyNormals[1])}`);
let wedgeConflict = false;
try {
  addMateBetween(wedgeFirst.snapshot, "a-1", "b-1", "swMateCOINCIDENT", undefined, [
    { componentId: "a-1", bodyIndex: 0, faceId: 4, kind: "plane", parametersSI: [0, 0, 0, 1, 0, 0] },
    { componentId: "b-1", bodyIndex: 0, faceId: 4, kind: "plane", parametersSI: [0, 0, 0, -Math.cos(Math.PI / 6), 0, Math.sin(Math.PI / 6)] },
  ]);
} catch (e) {
  wedgeConflict = String(e).includes("方向无法同时满足");
  const text = String(e);
  if (!text.includes("a-1") || !text.includes("b-1") || !text.includes("面#4") || !text.includes("法向") || !text.includes("当前夹角") || !text.includes("求解后仍偏")) throw new Error(`conflict should name both faces and the angle: ${e}`);
}
if (!wedgeConflict) throw new Error("30° dihedral mismatch must still report a direction conflict");
const fillet = 4 * Math.PI / 180;
const filletSecond = addMateBetween(wedgeFirst.snapshot, "a-1", "b-1", "swMateCOINCIDENT", undefined, [
  { componentId: "a-1", bodyIndex: 0, faceId: 5, kind: "plane", parametersSI: [0, 0, 0, 1, 0, 0] },
  { componentId: "b-1", bodyIndex: 0, faceId: 5, kind: "plane", parametersSI: [0, 0, 0, -Math.cos(fillet), 0, Math.sin(fillet)] },
]);
const filletNormals = filletSecond.snapshot.mates[1].entities.map(e => new THREE.Vector3(...e.parametersSI!.slice(3, 6) as [number, number, number]));
if (filletNormals[0].dot(filletNormals[1]) > -0.99) throw new Error(`4° fillet blend should still mate, dot=${filletNormals[0].dot(filletNormals[1])}`);
// 也核对实体上原始面的变换，防止只更新了配合记录、实际几何仍被拉开。
const uiWorld = worldMatrix(uiSecond.snapshot.components.find(c => c.id === "b-1")!.transformSI);
for (const [index, point, normal] of [
  [0, new THREE.Vector3(20, 0, 20), new THREE.Vector3(1, 0, 0)],
  [1, new THREE.Vector3(0, -20, 20), new THREE.Vector3(0, -1, 0)],
] as const) {
  const recorded = uiSecond.snapshot.mates[index].entities[1].parametersSI!;
  const actualPoint = point.clone().applyMatrix4(uiWorld);
  const actualNormal = normal.clone().transformDirection(uiWorld);
  if (actualPoint.distanceTo(new THREE.Vector3(recorded[0] * 1000, recorded[1] * 1000, recorded[2] * 1000)) > 1e-4 ||
      actualNormal.distanceTo(new THREE.Vector3(recorded[3], recorded[4], recorded[5])) > 1e-6) {
    throw new Error(`rendered face ${index} differs from mate record`);
  }
}
const uiReverse = reverseMate(uiSecond.snapshot, uiSecond.mate.id);
assertCoincidentPlanes(uiReverse.snapshot, "reversing second mate must preserve first");
const disturbed = applyWorldDelta(uiSecond.snapshot, "b-1", new THREE.Matrix4().makeTranslation(8, 9, 10).multiply(new THREE.Matrix4().makeRotationZ(.4)));
const corrected = applyWorldDelta(disturbed, "b-1", lockCoincidentDelta(disturbed, "b-1", new THREE.Matrix4().makeTranslation(0, 0, 5)));
assertCoincidentPlanes(corrected, "movement must repair both positions and normals");

// 不可同时满足的平行面间距必须报冲突，不能丢掉其中一条配合继续移动。
const inconsistent = structuredClone(uiFirst.snapshot);
const conflict = structuredClone(inconsistent.mates[0]);
conflict.id = "conflict";
conflict.entities[0].parametersSI![0] += .01;
inconsistent.mates.push(conflict);
let conflictRejected = false;
try { lockCoincidentDelta(inconsistent, "b-1", new THREE.Matrix4()); } catch { conflictRejected = true; }
if (!conflictRejected) throw new Error("incompatible coincident planes must reject movement");
console.log("PASS UI regression: second mate, reversal, orientation repair, conflicting planes");

// 子装配绕 Z 转 90° 后，配合平面仍写在子装配系（X）。点选面是世界系（Y/Z）。不换算就会报方向冲突。
const scopeSI = matrixToTransformSI(new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(100, 0, 0));
const scoped: AssemblySnapshot = {
  ...snapshot,
  components: [
    { ...part("sub"), assembly: true, transformSI: scopeSI },
    { ...part("a-1", "sub"), transformSI: scopeSI },
    { ...part("b-1", "sub"), transformSI: scopeSI },
  ],
  mates: [{
    id: "sub/@mate/重合1", scope: "sub", name: "重合1", type: "swMateCOINCIDENT", alignment: "swMateAlignANTI_ALIGNED", suppressed: false,
    entities: [
      { componentId: "a-1", type: "face", surfaceType: 4001, reportedType: 3, parametersSI: [0, 0, 0, 1, 0, 0], surfaceParametersSI: [1, 0, 0, 0, 0, 0] },
      { componentId: "b-1", type: "face", surfaceType: 4001, reportedType: 3, parametersSI: [0.02, 0, 0, -1, 0, 0], surfaceParametersSI: [-1, 0, 0, 0.02, 0, 0] },
    ],
  }],
};
const scopedSecond = addMateBetween(scoped, "a-1", "b-1", "swMateCOINCIDENT", undefined, [
  { componentId: "a-1", bodyIndex: 0, faceId: 2, kind: "plane", parametersSI: [0.1, 0, 0, 0, 0, 1] },
  { componentId: "b-1", bodyIndex: 0, faceId: 2, kind: "plane", parametersSI: [0.1, 0, 0.03, 0, 0, -1] },
]);
assertCoincidentPlanes(scopedSecond.snapshot, "scoped mate planes must be solved in world");
const again = normalizeCoincidentPlaneFrames(scopedSecond.snapshot);
if (again.mates[0].entities[0].parametersSI!.some((v, i) => Math.abs(v - scopedSecond.snapshot.mates[0].entities[0].parametersSI![i]) > 1e-9)) {
  throw new Error("lifting scope planes twice moved them");
}

// 配合列表只显示当前这一层装配自己的配合，子装配内部的配合不跟上来。
const layered: AssemblySnapshot = {
  ...snapshot,
  components: [
    part("top-a"),
    { ...part("sub"), assembly: true },
    part("sub-a", "sub"),
    part("sub-b", "sub"),
    { ...part("deep"), parentId: "sub", assembly: true },
    part("deep-a", "deep"),
    part("deep-b", "deep"),
  ],
  mates: [
    { id: "/@mate/顶层重合", scope: "", name: "顶层重合", type: "swMateCOINCIDENT", alignment: "swMateAlignALIGNED", suppressed: false, entities: [{ componentId: "top-a", type: "reference", parametersSI: [0, 0, 0, 0, 0, 1] }, { componentId: "sub", type: "reference", parametersSI: [0.01, 0, 0, 0, 0, 1] }] },
    { id: "sub/@mate/子装配同心", scope: "sub", name: "子装配同心", type: "swMateCONCENTRIC", alignment: "swMateAlignALIGNED", suppressed: false, entities: [{ componentId: "sub-a", type: "reference" }, { componentId: "sub-b", type: "reference" }] },
    { id: "deep/@mate/深层距离", scope: "deep", name: "深层距离", type: "swMateDISTANCE", alignment: "swMateAlignALIGNED", suppressed: false, entities: [{ componentId: "deep-a", type: "reference" }, { componentId: "deep-b", type: "reference" }] },
  ],
};
const namesOf = (id: string) => matesOfAssembly(layered, id).map(m => m.name).join(",");
if (namesOf("") !== "顶层重合") throw new Error(`root should list only its own mate, got ${namesOf("")}`);
if (namesOf("sub") !== "子装配同心") throw new Error(`sub-assembly should not include nested mates, got ${namesOf("sub")}`);
if (namesOf("deep") !== "深层距离") throw new Error(`deep assembly mate missing, got ${namesOf("deep")}`);
if (namesOf("sub-a") !== "子装配同心") throw new Error(`part should show its owning assembly mates, got ${namesOf("sub-a")}`);
if (namesOf("deep-a") !== "深层距离") throw new Error(`nested part should not bubble to parent mates, got ${namesOf("deep-a")}`);
console.log("PASS mate list stays inside the current assembly");

const focus = mateFocusPoints(layered, layered.mates[0]);
if (focus.length !== 2 || focus[0].position.some(v => Math.abs(v) > 1e-6) || Math.abs(focus[1].position[0] - 10) > 1e-6) throw new Error(`mate focus should land on the stored point, got ${JSON.stringify(focus)}`);
const scopedFocus = mateFocusPoints(scoped, scoped.mates[0]);
const expected = new THREE.Vector3(0, 0, 0).applyMatrix4(worldMatrix(scopeSI));
if (scopedFocus[0].position.some((v, i) => Math.abs(v - expected.toArray()[i]) > 1e-4)) {
  throw new Error(`scoped mate point must be lifted to world, got ${scopedFocus[0].position} expected ${expected.toArray()}`);
}
console.log("PASS mate click focuses the stored location");
