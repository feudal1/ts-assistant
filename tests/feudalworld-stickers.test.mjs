import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('learned catalog rejects paths and unapproved photos; serves only approved local images', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'qq-sticker-test-'));
  const previous = process.env.QQ_LEARNING_HOME;
  process.env.QQ_LEARNING_HOME = root;
  try {
    const { availableStickers, handleLearnedSticker, learnedConversationStyle } = await import('../server/feudalworldStickers.mjs');
    mkdirSync(path.join(root, 'images'));
    const item = { id: 'qq_' + 'a'.repeat(20), file: 'a'.repeat(64) + '.gif', label: { isSticker: true, emotion: '开心' } };
    writeFileSync(path.join(root, 'catalog.json'), JSON.stringify([item, { ...item, id: 'qq_' + 'b'.repeat(20), file: '../../secret.gif' }, { ...item, id: 'qq_' + 'c'.repeat(20), label: { isSticker: false } }]));
    writeFileSync(path.join(root, 'images', item.file), 'GIF89a');
    writeFileSync(path.join(root, 'study-2026-11-03.json'), JSON.stringify({ patterns: [{ situation: '庆祝', strategy: '回应开心' }] }));
    assert.equal(availableStickers().filter(item => item.id.startsWith('qq_')).length, 1);
    assert.match(learnedConversationStyle(), /回应开心/);
    let status, body;
    const res = { writeHead(code) { status = code; }, end(value) { body = value; } };
    assert.equal(handleLearnedSticker({ method: 'GET', url: '/api/endfield/qq-sticker?id=' + item.id }, res), true);
    assert.equal(status, 200);
    assert.equal(body.toString(), 'GIF89a');
    handleLearnedSticker({ method: 'GET', url: '/api/endfield/qq-sticker?id=../../secret' }, res);
    assert.equal(status, 404);
  } finally {
    if (previous === undefined) delete process.env.QQ_LEARNING_HOME;
    else process.env.QQ_LEARNING_HOME = previous;
    rmSync(root, { recursive: true, force: true });
  }
});
