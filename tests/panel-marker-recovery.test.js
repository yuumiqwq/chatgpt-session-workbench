'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const { contentFixture, chat } = require('./chatgpt-fixture.cjs');
const { flush } = require('./dom-fixture.cjs');

test('visible panel reconciles missed storage notifications in both marker directions', async () => {
  const state = M.addBookmark(M.emptyState(), { url: chat(1), title: 'Isolated marker recovery' });
  state.bookmarks[0].replyState = { author: 'assistant', phase: 'generating', revision: 1, observedAt: 1, messageId: 'a1', userMessageId: 'u1' };
  const f = await contentFixture({ route: 'https://chatgpt.com/dots/home', initial: { sessionBookmarks: state } });
  const panel = await f.mountPanel();
  assert.equal(panel.querySelector('.reply-marker'), null);
  // Model a lost notification while the panel stays alive. Only committed storage changes.
  Object.assign(f.values.sessionBookmarks.bookmarks[0].replyState, { phase: 'complete', revision: 2, observedAt: 2 });
  await f.elapse(12000);
  assert.equal(panel.querySelector('.reply-marker')?.textContent, '!');
  Object.assign(f.values.sessionBookmarks.bookmarks[0].replyState, { author: 'user', phase: 'unknown', revision: 3, observedAt: 3, messageId: 'u2', userMessageId: 'u2' });
  await f.elapse(12000);
  assert.equal(panel.querySelector('.reply-marker'), null);
  assert.equal(f.writes.filter(w => w.sessionBookmarks).length, 0, 'reconciliation does not fabricate a reply transition');
});

test('hidden panel waits for visibility and reconciles immediately on return', async () => {
  const state = M.addBookmark(M.emptyState(), { url: chat(1), title: 'Visibility recovery' });
  state.bookmarks[0].replyState = { author: 'assistant', phase: 'generating', revision: 1, observedAt: 1, messageId: 'a1', userMessageId: 'u1' };
  const f = await contentFixture({ route: 'https://chatgpt.com/dots/home', initial: { sessionBookmarks: state } });
  const panel = await f.mountPanel(); panel.hidden = true;
  Object.assign(f.values.sessionBookmarks.bookmarks[0].replyState, { phase: 'complete', revision: 2, observedAt: 2 });
  await f.elapse(12000); assert.equal(panel.querySelector('.reply-marker'),null);
  panel.hidden = false; await panel.documentElement.emit('visibilitychange'); await flush();
  assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});
