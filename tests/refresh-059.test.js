'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { contentFixture, fixture, chat } = require('./chatgpt-fixture.cjs');
const M = require('../model.js');
const { flush } = require('./dom-fixture.cjs');
const id = M.normalizeURL(chat(1)).id;
const initial = () => ({ sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: 'saved' }) });
async function rescan(f, retry = true) {
  let result;
  for (const listener of f.contentReceivers) listener({ channel: 'session-bookmarks-refresh', action: 'rescan', id, requestId: 'test-059' },
    { id: 'test', url: f.chrome.runtime.getURL('background.js') }, value => { result = structuredClone(value); });
  await flush();
  if (retry && result && !result.initialized) return rescan(f, false);
  return result;
}
test('059 changed completion text invalidates a prior success during the new quiet window', async () => {
  let turn;
  const f = await contentFixture({ initial: initial(), beforeStart(f) { turn = f.work(1); } });
  await rescan(f); await f.advance(100); await f.advance(1200);
  assert.equal((await rescan(f)).initialized, true);
  turn.content.querySelector('[data-conversation-role="assistant"]').nextElementSibling.textContent = 'new hydration batch';
  await f.mutate(1);
  assert.equal((await rescan(f)).initialized, false, 'same IDs do not bypass the new completion quiet window');
  await f.advance(400);
  assert.equal((await rescan(f)).initialized, true);
});
test('059 rescan replies while a background check is pending and carries request identity', async () => {
  const f = await contentFixture({ initial: initial(), beforeStart(f) { f.work(1); } });
  await f.advance(100); await f.advance(1200);
  await f.advance(2000);
  const send = f.chrome.runtime.sendMessage;
  f.chrome.runtime.sendMessage = message => message.action === 'reply-check' ? new Promise(() => {}) : send(message);
  const receipt = await rescan(f);
  assert.ok(receipt, 'the content receiver must not wait on a stalled storage check');
  assert.equal(receipt.requestId, 'test-059');
});

test('059 saved matching Work user identity survives virtualization only with a visible completed assistant', async () => {
  const values = initial(), turn = '00000001-abcd-4000-8000-123456789abc';
  values.sessionBookmarks.bookmarks[0].replyState = { author: 'assistant', phase: 'complete', revision: 4,
    messageId: `work-${turn}-assistant`, userMessageId: `work-${turn}-user`, observedAt: 100 };
  const saved = structuredClone(values.sessionBookmarks.bookmarks[0].replyState);
  const f = await contentFixture({ initial: values, beforeStart(f) { f.work(1).heading.remove(); } });
  await rescan(f); await f.advance(100); await f.advance(400);
  assert.equal((await rescan(f)).initialized, true);
  assert.deepEqual(f.bookmark(1).replyState, saved);
  f.document.body.replaceChildren(); await f.mutate();
  assert.equal((await rescan(f)).initialized, false);
  assert.deepEqual(f.bookmark(1).replyState, saved);
});

test('059 a historical completed pair cannot replace a saved assistant without chronological evidence', async () => {
  const values = initial(), turn = '00000002-abcd-4000-8000-123456789abc';
  values.sessionBookmarks.bookmarks[0].replyState = { author: 'assistant', phase: 'complete', revision: 4,
    messageId: `work-${turn}-assistant`, userMessageId: `work-${turn}-user`, observedAt: 100 };
  const saved = structuredClone(values.sessionBookmarks.bookmarks[0].replyState);
  const f = await contentFixture({ initial: values, beforeStart(f) { f.work(1); } });
  await rescan(f); await f.advance(100); await f.advance(500);
  const receipt = await rescan(f);
  assert.equal(receipt.initialized, false); assert.equal(receipt.stateConflict, true);
  assert.deepEqual(f.bookmark(1).replyState, saved);
  f.work(2); await f.mutate(); await f.advance(500);
  assert.equal((await rescan(f)).initialized, true);
  assert.deepEqual(f.bookmark(1).replyState, saved);
});
