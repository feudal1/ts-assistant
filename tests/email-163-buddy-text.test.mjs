import test from "node:test";
import assert from "node:assert/strict";
import { eventToBuddyText } from "../server/email163Msg.mjs";

test("163 邮件交陪玩 AI 时带正文，不只给主题", () => {
  const text = eventToBuddyText({
    from: "noreply@example.com",
    subject: "验证码通知",
    body_text: "亲爱的用户，\n\n验证码：123456\n\n5 分钟内有效。",
  });
  assert.match(text, /noreply@example.com/);
  assert.match(text, /主题：验证码通知/);
  assert.match(text, /正文：/);
  assert.match(text, /验证码：123456/);
});

test("正文为空时也明确说明没取到", () => {
  const text = eventToBuddyText({ from: "a@b.c", subject: "空信", body_text: "" });
  assert.match(text, /没取到正文/);
  assert.doesNotMatch(text, /正文：\n$/);
});

test("超长正文截断，避免把整封邮件塞进提示词", () => {
  const text = eventToBuddyText({ from: "a@b.c", subject: "长信", body_text: "x".repeat(9000) });
  assert.match(text, /…/);
  assert.ok(text.length < 7000, `too long: ${text.length}`);
});
