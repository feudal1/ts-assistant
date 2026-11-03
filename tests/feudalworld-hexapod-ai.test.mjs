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
test('hexapod does not accept an unvalidated jump action', async () => {
  const result = await decideCompanion({ identity: 'hexapod', message: '跳一下' }, async () => ({content:'{"action":"jump","say":"我跳！"}',model:'test'}), async () => ({}));
  assert.equal(result.action,'wait'); assert.match(result.say,/尚未验证跳跃/);
});
