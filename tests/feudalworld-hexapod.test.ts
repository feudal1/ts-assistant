import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { loadHexapod } from '../server/feudalworldHexapod.mjs';
import { buildHexapod } from '../src/feudalworld/hexapod.ts';
test('actual CAD assembly has six legs, finite geometry and feet on the floor', async () => {
  const data = await loadHexapod();
  const { model, legs } = buildHexapod(data.components);
  assert.equal(legs.length, 6);
  const bounds = new THREE.Box3().setFromObject(model);
  assert.ok(Math.abs(bounds.min.y) < 0.001);
  assert.ok(bounds.max.y > 1 && bounds.max.y < 25);
  assert.ok(Number.isFinite(bounds.max.x));
  console.log('CAD world bounds', bounds.getSize(new THREE.Vector3()).toArray());
});
