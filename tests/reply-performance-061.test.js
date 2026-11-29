'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { contentFixture, chat } = require('./chatgpt-fixture.cjs');
const M = require('../model.js');

test('061 active generation avoids body fingerprints and still waits for completion hydration to settle', async () => {
  let turn, fingerprints = 0;
  const state = M.addBookmark(M.emptyState(), { url: chat(1), title: 'fixture' });
  const f = await contentFixture({ initial: { sessionBookmarks: state }, beforeStart(g) {
    turn = g.work(1, { phase: 'in_progress' });
    const original = g.D.replyFingerprint;
    g.D.replyFingerprint = (...args) => { fingerprints++; return original(...args); };
  } });
  for (let i = 0; i < 20; i++) await f.mutate(100);
  assert.equal(f.bookmark(1).replyState.phase, 'generating'); assert.equal(fingerprints, 0);
  turn.turn.setAttribute('data-talvt-turn-state', 'complete'); await f.mutate(100);
  assert.ok(fingerprints > 0); assert.equal(f.bookmark(1).replyState.phase, 'generating');
  const body = turn.content.querySelector('[data-conversation-role="assistant"]').nextElementSibling;
  body.textContent = 'late hydration'; await f.mutate(200);
  assert.equal(f.bookmark(1).replyState.phase, 'generating');
  await f.advance(299); assert.equal(f.bookmark(1).replyState.phase, 'generating');
  await f.advance(101); assert.equal(f.bookmark(1).replyState.phase, 'complete');
});
