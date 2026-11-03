import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { loadHexapod } from '../server/feudalworldHexapod.mjs';
import { buildHexapod, ROBOT_WORLD_SCALE as S } from '../src/feudalworld/hexapod.ts';
test('CAD articulation has 18 real pivot joints and rigid shin splices', async () => {
  const data = await loadHexapod();
  const rig = buildHexapod(data.components, data.definition);
  assert.equal(rig.joints.length, 6);
  const bounds = new THREE.Box3().setFromObject(rig.model);
  assert.ok(Math.abs(bounds.min.y + data.definition.body.heightM*S) < .05);
  assert.ok(Number.isFinite(bounds.max.x));
  for (const leg of rig.joints) {
    assert.equal(leg.knee.parent, leg.hip); assert.equal(leg.hip.parent, leg.yaw);
  }
  const rest = rig.joints[0].knee.getWorldPosition(new THREE.Vector3());
  const angles = Array(18).fill(0); angles[1] = .3; angles[2] = -.2;
  rig.apply(angles); rig.model.updateMatrixWorld(true);
  const moved = rig.joints[0].knee.getWorldPosition(new THREE.Vector3());
  assert.ok(moved.distanceTo(rest) > .2);
  assert.equal(rig.joints[0].hip.rotation.y,.3);
  const names: string[] = []; rig.joints[0].knee.traverse(o => names.push(o.name));
  assert.ok(names.includes('左前上胫节')); assert.ok(names.includes('左前下胫节')); assert.ok(names.includes('左前中段刚性夹板'));
  assert.throws(()=>rig.apply([NaN]), /18/);
});
test('rendered foot transform matches shared forward kinematics', async () => {
  const data = await loadHexapod(); const d=data.definition,l=d.links;
  const rig=buildHexapod(data.components,d);
  const angles=Array.from({length:18},(_,i)=>i%3===0?.2:i%3===1?-.15:.25); rig.apply(angles); rig.model.updateMatrixWorld(true);
  for(let i=0;i<6;i++) {
    const leg=d.legs[i];const q=angles.slice(3*i,3*i+3);
    const foot=new THREE.Vector3(l.lowerM*Math.cos(l.lowerPitchRad)*1000,0,l.lowerM*Math.sin(l.lowerPitchRad)*1000).applyMatrix4(rig.joints[i].knee.matrixWorld);
    const expected=new THREE.Vector3(l.lowerM*Math.cos(l.lowerPitchRad),0,l.lowerM*Math.sin(l.lowerPitchRad));
    expected.applyAxisAngle(new THREE.Vector3(0,1,0),q[2]);expected.add(new THREE.Vector3(l.upperM*Math.cos(l.upperPitchRad),0,l.upperM*Math.sin(l.upperPitchRad)));
    expected.applyAxisAngle(new THREE.Vector3(0,1,0),q[1]);expected.add(new THREE.Vector3(l.coxaM,0,l.hipZ));
    expected.applyAxisAngle(new THREE.Vector3(0,0,1),leg.yawRad+q[0]);expected.add(new THREE.Vector3(...leg.anchorM));
    const game=new THREE.Vector3(expected.x*S,expected.z*S,-expected.y*S);
    assert.ok(foot.distanceTo(game)<1e-7);
  }
});
