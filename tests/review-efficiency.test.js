'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const { contentFixture, chat } = require('./chatgpt-fixture.cjs');

test('051 unchanged reply batch reuses message and busy scans with zero messages or writes', async t => {
  const state = M.addBookmark(M.emptyState(), { url: chat(1), title: 'Scan fixture' });
  const f = await contentFixture({ initial: { sessionBookmarks: state }, beforeStart(f) { f.work(1); f.composer(); } });
  for (let i = 0; i < 10; i++) await f.advance(100);
  const counts = { messages: 0, busy: 0 };
  const query = f.document.querySelectorAll.bind(f.document);
  f.document.querySelectorAll = selector => {
    if (selector.startsWith('[data-message-author-role], h4,')) counts.messages++;
    if (selector.startsWith('[data-testid="stop-button"],')) counts.busy++;
    return query(selector);
  };
  const calls = f.calls.length, writes = f.writes.length;
  const before = structuredClone(f.values.sessionBookmarks);
  await f.mutate();
  t.diagnostic(JSON.stringify({ ...counts, sent: f.calls.length - calls, writes: f.writes.length - writes }));
  assert.equal(f.calls.length - calls, 0);
  assert.equal(f.writes.length - writes, 0);
  assert.deepEqual(f.values.sessionBookmarks, before);
  assert.deepEqual(counts, { messages: 1, busy: 0 }); // Statistics only scans while a send awaits DOM confirmation.
});
