import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideCompanion } from '../server/feudalworldCompanion.mjs';
test('hexapod AI knows its owner and simulated body', async () => {
  const result = await decideCompanion({ identity: 'hexapod', message: '跟着主人' }, async request => {
    assert.match(request.system, /六足蜘蛛机器人/);
    assert.match(request.system, /默认跟随主人/);
    return { content: '{"action":"follow","say":"好的主人。"}', model: 'test' };
  }, async () => ({}));
  assert.equal(result.action, 'follow');
});
