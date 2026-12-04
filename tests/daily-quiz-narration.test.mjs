import assert from "node:assert/strict";
import test from "node:test";
import { buildDailyNarrationPrompt, isChineseSubtitle, isJapaneseNarration, normalizeSlides } from "../server/dailyQuiz.mjs";

test("每日题讲解提示词明确要求日语口播+中文字幕+板书幻灯片 JSON", () => {
  const { system, user } = buildDailyNarrationPrompt("mech", {
    stem: "歯車問題",
    answer: "正答",
    analysis: "解説",
  });
  assert.match(system, /日本語ナレーションと対応する中国語字幕/);
  assert.match(user, /JSON オブジェクトのみ/);
  assert.match(user, /自然な日本語だけ/);
  assert.match(user, /1300〜1800 字/);
  assert.match(user, /公式を何も知らない前提/);
  assert.match(user, /なぜ成り立つか/);
  assert.match(user, /「公式より」「定理から」だけで済ませるのは禁止/);
  assert.match(user, /中国語字幕/);
  assert.match(user, /8〜32 字/);
  assert.match(user, /slides/);
  assert.match(user, /LaTeX/);
  assert.match(user, /歯車問題/);
});

test("幻灯片数组只留 at 递增且越界的合法条目", () => {
  const raw = [
    { t: "全方差公式", at: 6, lines: ["$D(Y)=E[D(Y|X)]+D[E(Y|X)]$", "先条件再摊平"] },
    { t: "代入计算", at: 3, lines: ["$E[D(Y|X)]=\\frac{1}{3}$"] },   // at 倒退 -> 丢
    { t: "易错点", at: 30, lines: ["别漏条件内部波动"] },
    { t: "", at: 40, lines: ["空标题丢"] },
    { t: "越界", at: 99, lines: ["行号超字幕数丢"] },
  ];
  assert.deepEqual(normalizeSlides(raw, 50), [
    { t: "全方差公式", at: 6, lines: ["$D(Y)=E[D(Y|X)]+D[E(Y|X)]$", "先条件再摊平"] },
    { t: "易错点", at: 30, lines: ["别漏条件内部波动"] },
  ]);
  assert.deepEqual(normalizeSlides("nope", 50), []);
  assert.deepEqual(normalizeSlides([], 50), []);
});

test("日语口播识别要求成片假名，中文稿不通过", () => {
  assert.equal(isJapaneseNarration("では、この問題を見ていきましょう。答えはマイナス八です。条件を整理すると、遊星歯車機構では固定された内歯車の回転数がゼロになります。"), true);
  assert.equal(isJapaneseNarration("来看这道题。正确答案选B。这道题考的是条件分布和全方差公式。"), false);
  assert.equal(isJapaneseNarration("答案是A，ジ"), false);
});

test("中文字幕识别要求成片汉字，日语稿不通过", () => {
  assert.equal(isChineseSubtitle("我们先把行星轮系固定，再按转化轮系法求传动比，最后代回转速关系并检查转向符号。"), true);
  assert.equal(isChineseSubtitle("まず答えとテーマを確認します。次に公式の意味を説明します。"), false);
  assert.equal(isChineseSubtitle("答案"), false);
});
