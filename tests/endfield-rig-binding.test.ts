import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { bindVmdToRig, suppressHorizontalRootMotion, type VmdData } from "../src/endfield/modelLoader";

function fakeRig(...names: string[]) {
  return { skeleton: { bones: names.map((name) => ({ name })) } } as unknown as Pick<THREE.SkinnedMesh, "skeleton">;
}

function sourceVmd(...boneNames: string[]): VmdData {
  return {
    metadata: { motionCount: boneNames.length },
    motions: boneNames.map((boneName) => ({ boneName, position: [0, 0, 0], rotation: [0, 0, 0, 1] })),
  };
}

test("VMD bone aliases are rebuilt independently for each rig", () => {
  const source = sourceVmd("左腕", "左足", "センター", "未定义骨骼");
  const mixamo = bindVmdToRig(source, fakeRig("mixamorig:LeftArm", "mixamorig:LeftUpLeg", "Center"));
  const mmd = bindVmdToRig(source, fakeRig("腕L", "足L", "センター"));

  assert.deepEqual(mixamo.vmd.motions.map((motion) => motion.boneName), [
    "mixamorig:LeftArm",
    "mixamorig:LeftUpLeg",
    "Center",
  ]);
  assert.deepEqual(mmd.vmd.motions.map((motion) => motion.boneName), ["腕L", "足L", "センター"]);
  assert.equal(mixamo.rig.coverage, 0.75);
  assert.deepEqual(mixamo.rig.unmatchedBones, ["未定义骨骼"]);
});

test("leg tracks are copied to D deformation bones", () => {
  const result = bindVmdToRig(sourceVmd("左足"), fakeRig("足L", "足LD"));
  assert.deepEqual(result.vmd.motions.map((motion) => motion.boneName), ["足L", "足LD"]);
});

test("root motion keeps vertical bounce and removes horizontal travel", () => {
  const track = new THREE.VectorKeyframeTrack(
    ".bones[Hips].position",
    [0, 1],
    [1, 2, 3, 9, 5, 11],
  );
  const clip = new THREE.AnimationClip("run", 1, [track]);

  assert.equal(suppressHorizontalRootMotion(clip), true);
  assert.deepEqual(Array.from(track.values), [1, 2, 3, 1, 5, 3]);
});
