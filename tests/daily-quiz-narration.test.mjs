import assert from "node:assert/strict";
import test from "node:test";
import { buildDailyNarrationPrompt, isJapaneseNarration } from "../server/dailyQuiz.mjs";

test("每日题讲解提示词明确要求日语口播", () => {
  const { system, user } = buildDailyNarrationPrompt("mech", {
    stem: "歯車問題",
    answer: "正答",
    analysis: "解説",
  });
  assert.match(system, /日本語/);
  assert.match(user, /自然な日本語だけ/);
  assert.match(user, /1300〜1800 字/);
  assert.match(user, /公式を何も知らない前提/);
  assert.match(user, /なぜ成り立つか/);
  assert.match(user, /「公式より」「定理から」だけで済ませるのは禁止/);
  assert.match(user, /中国語に写し替えない/);
  assert.match(user, /歯車問題/);
});

test("日语口播识别要求成片假名，中文稿不通过", () => {
  assert.equal(isJapaneseNarration("では、この問題を見ていきましょう。答えはマイナス八です。条件を整理すると、遊星歯車機構では固定された内歯車の回転数がゼロになります。"), true);
  assert.equal(isJapaneseNarration("来看这道题。正确答案选B。这道题考的是条件分布和全方差公式。"), false);
  assert.equal(isJapaneseNarration("答案是A，ジ"), false);
});
