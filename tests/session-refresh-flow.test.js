'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { contentFixture, chat } = require('./chatgpt-fixture.cjs');
const M = require('../model.js');
const { flush } = require('./dom-fixture.cjs');
const id = M.normalizeURL(chat(1)).id;
const initial = () => ({ sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: 'saved' }) });
async function rescan(f, requestedId = id, retry = true) {
  let result, pending = false;
  for (const listener of f.contentReceivers) {
    pending = listener({ channel: 'session-bookmarks-refresh', action: 'rescan', id: requestedId },
      { id: 'test', url: f.chrome.runtime.getURL('background.js') }, value => { result = structuredClone(value); }) || pending;
  }
  assert.equal(pending, true); await flush();
  if (retry && !result?.initialized) return rescan(f, requestedId, false);
  return result;
}
test('production rescan waits for reply initialization and storage acknowledgement before closing a document', async () => {
  const f = await contentFixture({ initial: initial(), beforeStart(f) { f.work(1); } });
  assert.equal((await rescan(f)).initialized, false, 'a script version alone is not initialized');
  await f.advance(100); await f.advance(1200);
  const receipt = await rescan(f);
  assert.equal(receipt.initialized, true); assert.equal(receipt.id, id);
  assert.equal(f.bookmark(1).replyState.phase, 'complete');
  assert.equal(receipt.replyState.revision, f.bookmark(1).replyState.revision);
  const saved = structuredClone(f.bookmark(1).replyState);
  f.document.body.replaceChildren(); await f.mutate();
  assert.equal((await rescan(f)).initialized, false);
  assert.deepEqual(f.bookmark(1).replyState, saved, 'missing DOM never clears the stored reply');
});
test('rescan rejects wrong routes and cannot overwrite a newer reply revision from an old document', async () => {
  const f = await contentFixture({ initial: initial(), beforeStart(f) { f.work(1); } });
  await rescan(f); await f.advance(100); await f.advance(1200); assert.equal((await rescan(f)).initialized, true);
  assert.equal((await rescan(f, M.normalizeURL(chat(2)).id)).initialized, false);
  const old = f.bookmark(1).replyState;
  f.values.sessionBookmarks = M.observeReply(f.values.sessionBookmarks, { id, author: 'assistant', phase: 'awaiting_permission',
    messageId: old.messageId, userMessageId: old.userMessageId, userMessageIds: [old.userMessageId],
    observedAt: f.now() + 1, baseRevision: old.revision, prior: old,
    evidence:{schema:1,documentId:'prepared-peer',routeEpoch:1,sequence:1,basis:old.marker,permissionToken:'peer-request'} }, f.now() + 1);
  await f.advance(10);
  const saved = structuredClone(f.bookmark(1).replyState);
  assert.equal(saved.phase, 'awaiting_permission');
  await rescan(f); await f.advance(1300);
  const conflict = await rescan(f);
  assert.equal(conflict.initialized, false); assert.equal(conflict.stateConflict, true);
  assert.equal(conflict.storedRevision, saved.revision);
  assert.deepEqual(f.bookmark(1).replyState, saved);
});
test('live generating observations rescan and persist without restarting a task', async () => {
  const f = await contentFixture({ initial: initial(), beforeStart(f) { f.work(1, { phase: 'in_progress' }); f.node('button', { 'data-testid': 'stop-button' }); } });
  await f.advance(100);
  const receipt = await rescan(f);
  assert.equal(receipt.initialized, true);
  assert.equal(f.bookmark(1).replyState.phase, 'generating');
  assert.equal(receipt.replyState.phase, 'generating');
});
