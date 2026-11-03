import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { createVillagePlayer } from "../src/feudalworld/villageWorld";
import { createLocomotionClips, installLocomotion, JUMP_DURATION, jumpHeight, updateLocomotion } from "../src/endfield/locomotion";

test("lightweight character switches walk/run and bends knees during jumping", () => {
  const { root } = createVillagePlayer();
  const clips = createLocomotionClips(root);
  const runtime = installLocomotion(root, new THREE.AnimationMixer(root), clips);
  updateLocomotion(runtime, "walk", 1);
  runtime.mixer.update(0.2);
  const walk = root.getObjectByName("左足")!.quaternion.clone();
  updateLocomotion(runtime, "run", 1);
  runtime.mixer.update(0.2);
  assert.ok(walk.angleTo(root.getObjectByName("左足")!.quaternion) > 0.1);
  updateLocomotion(runtime, "jump", 1);
  runtime.mixer.update(JUMP_DURATION / 2);
  assert.ok(Math.abs(root.getObjectByName("左ひざ")!.rotation.x) > 0.5);
  updateLocomotion(runtime, "idle", 1);
  runtime.mixer.update(0.3);
  assert.ok(Math.abs(root.getObjectByName("左ひざ")!.rotation.x) < 0.01);
});

test("PMX fallback targets main bones without duplicating grant-driven D rotations", () => {
  const mesh = new THREE.SkinnedMesh();
  mesh.skeleton = new THREE.Skeleton(["左足", "左足D", "左ひざ", "左腕"].map((name) => {
    const bone = new THREE.Bone(); bone.name = name; mesh.add(bone); return bone;
  }));
  const clips = createLocomotionClips(mesh);
  assert.ok(clips.run.tracks.some((track) => track.name === ".bones[左足].quaternion"));
  assert.ok(clips.jump.tracks.some((track) => track.name === ".bones[左ひざ].quaternion"));
  assert.ok(!clips.run.tracks.some((track) => track.name.includes("足D")));
  const runtime = installLocomotion(mesh, new THREE.AnimationMixer(mesh), clips);
  updateLocomotion(runtime, "run", 1);
  runtime.mixer.update(0.14);
  assert.ok(Math.abs(mesh.skeleton.bones[0].rotation.x) > 0.5);
  assert.equal(mesh.skeleton.bones[1].rotation.x, 0);
});

test("jump has a fixed apex and lands on the original ground without accumulating height", () => {
  assert.equal(jumpHeight(0), 0);
  assert.equal(jumpHeight(JUMP_DURATION / 2), 9);
  assert.equal(jumpHeight(JUMP_DURATION), 0);
  assert.equal(jumpHeight(JUMP_DURATION * 2), 0);
});
