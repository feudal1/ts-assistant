import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { MMDLoader } from "three-stdlib";
import { bindVmdToRig, chooseMotionForModel, evictClipCache, loadVmdClipFromUrl, suppressHorizontalRootMotion, type VmdData } from "../src/endfield/modelLoader";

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
  assert.deepEqual(mmd.vmd.motions.map((motion) => motion.boneName).sort(), ["腕L", "足L", "センター"].sort());
  assert.equal(mixamo.rig.coverage, 0.75);
  assert.deepEqual(mixamo.rig.unmatchedBones, ["未定义骨骼"]);
});

test("alias binding preserves every keyframe and prefers an exact track over a duplicate alias", () => {
  const source = sourceVmd("足L", "足L", "左足", "左足");
  source.motions.forEach((motion, index) => { motion.frameNum = index; });
  const result = bindVmdToRig(source, fakeRig("左足", "左足D"));
  const main = result.vmd.motions.filter((motion) => motion.boneName === "左足");
  const deformation = result.vmd.motions.filter((motion) => motion.boneName === "左足D");
  assert.deepEqual(main.map((motion) => motion.frameNum), [2, 3]);
  assert.deepEqual(deformation.map((motion) => motion.frameNum), [2, 3]);
  assert.equal(result.vmd.metadata.motionCount, 4);
  assert.equal(source.motions.length, 4);
  assert.deepEqual(source.motions.map((motion) => motion.boneName), ["足L", "足L", "左足", "左足"]);
});

test("a character's own locomotion takes priority over another character's first listed animation", () => {
  const motions = ["提弗洛斯·待机.vmd", "祀·待机.vmd", "祀·跑步.vmd", "跑步.vmd"].map((file) => ({ file }));
  assert.equal(chooseMotionForModel("祀/祀.pmx", motions)?.file, "祀·跑步.vmd");
  assert.equal(chooseMotionForModel("新角色/新角色.pmx", motions)?.file, "跑步.vmd");
  assert.equal(chooseMotionForModel("新角色/新角色.pmx", motions.slice(0, 3)), undefined);
});

test("building cached VMD on different rigs uses each bind pose instead of an animated pose", async () => {
  const original = MMDLoader.prototype.loadVMD;
  let loads = 0;
  const source = sourceVmd("腕L", "腕L");
  source.metadata.morphCount = 0;
  source.morphs = [];
  source.motions.forEach((motion, index) => {
    motion.frameNum = index * 30;
    motion.position = [index, 0, 0];
    motion.interpolation = Array(64).fill(64);
  });
  MMDLoader.prototype.loadVMD = (_url, onLoad) => { loads += 1; onLoad(source); };
  const makeMesh = (name: string, restX: number) => {
    const mesh = new THREE.SkinnedMesh();
    const bone = new THREE.Bone();
    bone.name = name;
    bone.position.set(999, 999, 999);
    mesh.skeleton = new THREE.Skeleton([bone]);
    mesh.userData.bindPose = [new THREE.Vector3(restX, 0, 0)];
    return mesh;
  };
  try {
    evictClipCache();
    const a = await loadVmdClipFromUrl("test-motion", makeMesh("左腕", 3));
    const b = await loadVmdClipFromUrl("test-motion", makeMesh("腕L", 12));
    const aTrack = a.clip.tracks.find((track) => track.name === ".bones[左腕].position")!;
    const bTrack = b.clip.tracks.find((track) => track.name === ".bones[腕L].position")!;
    assert.equal(loads, 1);
    assert.deepEqual(Array.from(aTrack.values), [3, 0, 0, 4, 0, 0]);
    assert.deepEqual(Array.from(bTrack.values), [12, 0, 0, 13, 0, 0]);
    bTrack.values[0] = 100;
    assert.equal(aTrack.values[0], 3);
  } finally {
    MMDLoader.prototype.loadVMD = original;
    evictClipCache();
  }
});

test("leg tracks are copied to D deformation bones", () => {
  const result = bindVmdToRig(sourceVmd("左足"), fakeRig("足L", "足LD"));
  assert.deepEqual(result.vmd.motions.map((motion) => motion.boneName), ["足L", "足LD"]);
});

test("PMX grant-driven D legs receive rotation once through their source bone", () => {
  const mesh = fakeRig("左足", "左足D", "左ひざ", "左ひざD");
  Object.assign(mesh, { geometry: { userData: { MMD: { grants: [
    { index: 1, parentIndex: 0, affectRotation: true, ratio: 1 },
    { index: 3, parentIndex: 2, affectRotation: true, ratio: 1 },
  ] } } } });
  const result = bindVmdToRig(sourceVmd("左足", "左ひざ"), mesh);
  assert.deepEqual(result.vmd.motions.map((motion) => motion.boneName), ["左足", "左ひざ"]);
});

test("default locomotion prefers walking when a character has both walk and run", () => {
  const motions = ["祀·跑步.vmd", "祀·走路.vmd"].map((file) => ({ file }));
  assert.equal(chooseMotionForModel("祀/祀.pmx", motions)?.file, "祀·走路.vmd");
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
