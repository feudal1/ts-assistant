import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { simulationRequest, stopHexapodSimulation } from '../server/feudalworldHexapodSimulation.mjs';
after(()=>stopHexapodSimulation());
test('persistent physics bridge isolates sessions and returns measured state', async () => {
  const a=await simulationRequest({op:'reset',session:'test-a',terrain:[],start:[0,0,0]});
  const b=await simulationRequest({op:'reset',session:'test-b',terrain:[],start:[2,0,0]});
  assert.equal(a.joints.length,18);assert.equal(b.position[0],2);
  const next=await simulationRequest({op:'step',session:'test-a',seconds:.1,velocity:[0,-.055,0]});
  assert.ok(next.time>0);assert.equal(next.calibrated,false);
  assert.ok(next.contactForces.some(f=>f>0));
  await simulationRequest({op:'close',session:'test-a'});
  await assert.rejects(simulationRequest({op:'step',session:'test-a'}),/reset required/);
  const other=await simulationRequest({op:'step',session:'test-b',seconds:.1,velocity:[0,0,0]});
  assert.ok(Math.abs(other.position[0]-2)<.001);
});
