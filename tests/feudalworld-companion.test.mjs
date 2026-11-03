import assert from "node:assert/strict";
import { test } from "node:test";
import { decideCompanion, normalizeDecision } from "../server/feudalworldCompanion.mjs";

test("companion uses the shared model setting and passes grounded scene context", async () => {
  const selection = { provider: "ollama", model: "test-local" };
  const result = await decideCompanion({ message: "等我", player: { x: 12, z: 4 }, history: ["用户：跟着我"] }, async (request) => {
    assert.deepEqual(request.modelSel, selection);
    assert.equal(JSON.parse(request.user).message, "等我");
    assert.deepEqual(JSON.parse(request.user).player, { x: 12, z: 4 });
    return { content: '{"action":"wait","say":"好，我在这等你。"}', model: "ollama:test-local" };
  }, async (section) => { assert.equal(section, "quiz"); return selection; });
  assert.equal(result.action, "wait");
  assert.equal(result.model, "ollama:test-local");
});

test("companion only accepts supported body actions and bounds dialogue", () => {
  assert.equal(normalizeDecision({ action: "execute code", say: "x".repeat(300) }).action, "wait");
  assert.equal(normalizeDecision({ say: "x".repeat(300) }).say.length, 120);
});

test("scene image is observed before the selected model decides the action", async () => {
  const calls = [];
  const result = await decideCompanion({ image: "data:image/jpeg;base64,/9j/", message: "看看附近" }, async (request) => {
    calls.push(request);
    return calls.length === 1 ? { content: "道路旁有一栋红顶房屋", model: "vision" } :
      { content: '{"action":"wait","say":"路边有红顶房屋。"}', model: "selected" };
  }, async () => ({ provider: "default", model: "selected" }));
  assert.deepEqual(calls[0].images, ["data:image/jpeg;base64,/9j/"]);
  assert.equal(calls[0].modelSel, undefined);
  assert.equal(JSON.parse(calls[1].user).observation, "道路旁有一栋红顶房屋");
  assert.equal(calls[1].modelSel.model, "selected");
  assert.equal(result.vision, true);
  await assert.rejects(decideCompanion({ image: "https://example.com/image" }), /图片格式/);
});


test("companion accepts catalog stickers and discards arbitrary image URLs", async () => {
  assert.equal(normalizeDecision({ sticker: "happy", say: "好耶" }).sticker, "happy");
  assert.equal(normalizeDecision({ sticker: "https://example.com/evil.gif" }).sticker, undefined);
  assert.equal(normalizeDecision({ sticker: "missing" }).sticker, undefined);
  const result = await decideCompanion({ message: "发个抱抱表情包" }, async request => {
    assert.match(request.system, /hug=抱抱/);
    return { content: '{"action":"wait","say":"","sticker":"hug"}', model: "test" };
  }, async () => ({}));
  assert.equal(result.sticker, "hug");
  assert.equal(result.say, "");
});
