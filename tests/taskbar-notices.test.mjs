// 任务栏铃铛队列解析：2026-12-14 文件被写坏（完整 JSON 后面残留旧内容）导致
// JSON.parse 抛错、所有铃铛投递全哑，这里守住容错解析。
import assert from "node:assert/strict";
import test from "node:test";
import { parseTaskbarNoticesText } from "../server/taskbarNotices.mjs";

const good = '{"items":[{"id":"a","ts":1,"text":"待做：刷题爽"}]}';

test("正常 JSON 原样解析", () => {
  const items = parseTaskbarNoticesText(good);
  assert.equal(items.length, 1);
  assert.equal(items[0].text, "待做：刷题爽");
});

test("非数组 items 当空", () => {
  assert.deepEqual(parseTaskbarNoticesText('{"items":"x"}'), []);
});

test("空文本当空", () => {
  assert.deepEqual(parseTaskbarNoticesText(""), []);
  assert.deepEqual(parseTaskbarNoticesText("   \n"), []);
});

test("json 后面粘着旧内容也能救回第一条完整对象", () => {
  const broken = `${good}\nr account」"\n    }\n  ]\n}\n`;
  const items = parseTaskbarNoticesText(broken);
  assert.equal(items.length, 1);
  assert.equal(items[0].id, "a");
});

test("字符串里的括号不影响配对", () => {
  const s = '{"items":[{"text":"a}b{c"}]}junk{';
  const items = parseTaskbarNoticesText(s);
  assert.equal(items.length, 1);
  assert.equal(items[0].text, "a}b{c");
});

test("完全不是 JSON 返回空", () => {
  assert.deepEqual(parseTaskbarNoticesText("not json at all"), []);
});

test("丢弃缺少 text 的条目", () => {
  const s = '{"items":[{"id":"a"},{"text":"ok"}]}';
  const items = parseTaskbarNoticesText(s);
  assert.deepEqual(items.map((i) => i.text), ["ok"]);
});
