'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const { contentFixture, chat } = require('./chatgpt-fixture.cjs');
const tick = async (f, n = 6) => { for (let i = 0; i < n; i++) await f.advance(); };
async function setup() {
  let user, assistant, composer;
  let state = M.emptyState();
  for (const n of [1, 2]) state = M.addBookmark(state, { url: chat(n), title: `普通 Chat ${n}` });
  const f = await contentFixture({ initial: { sessionBookmarks: state }, beforeStart(g) {
    user = g.standard(1); assistant = g.standard(2, { author: 'assistant', phase: 'in_progress' });
    composer = g.composer('中文\nCafe\u0301 😀');
  } });
  await tick(f, 3);
  assistant.message.setAttribute('data-message-status', 'complete'); await f.mutate(); await tick(f);
  const panel = await f.mountPanel();
  assert.equal(panel.querySelector('.reply-marker')?.textContent, '!');
  return { ...f, user, assistant, composer, panel };
}

test('ordinary Chat: virtualized predecessor before send, Unicode multiline hydration clears live panel', async () => {
  const f = await setup();
  f.user.article.remove(); await f.mutate();
  await f.dispatch('click', f.composer.send);
  f.composer.input.textContent = '';
  await f.dispatch('submit', f.composer.form, { submitter: f.composer.send });
  f.assistant.article.remove();
  const next = f.standard(3, { text: '' }); await f.mutate();
  assert.equal(f.panel.querySelector('.reply-marker')?.textContent, '!', 'placeholder is not a submitted message');
  f.node('p', {}, '中文', next.body); f.node('p', {}, 'Café 😀', next.body);
  await f.mutate();
  assert.equal(f.panel.querySelector('.reply-marker'), null);
  assert.equal(f.bookmark(1).replyState.author, 'user');
  assert.equal(f.bookmark(2).replyState, undefined);
});

test('ordinary Chat: retired IDs survive new worker/content contexts and cannot restore historical markers', async () => {
  const f = await setup();
  f.standard(3); await f.mutate();
  const state = structuredClone(f.values);
  const reopened = await contentFixture({ initial: state, startedAt: f.now() + 1, beforeStart(g) {
    g.standard(1); g.standard(2, { author: 'assistant', phase: 'complete' });
  } });
  await tick(reopened);
  const panel = await reopened.mountPanel();
  assert.equal(Boolean(panel.querySelector('.reply-marker')), false);
  assert.deepEqual(reopened.bookmark(1).replyState, f.bookmark(1).replyState);
  assert.equal(reopened.writes.filter(w => w.sessionBookmarks).length, 0);
});

test('ordinary Chat: opt-in debug logs only transition metadata and unchanged DOM never writes', async () => {
  const f = await setup(), logs = [];
  f.context.console = { debug: (...args) => logs.push(args), error() {} };
  f.standard(3, { text: 'PRIVATE-CONVERSATION' }); await f.mutate();
  assert.equal(logs.length, 0);
  f.context.BookmarkReplyDebug = true;
  const answer = f.standard(4, { author: 'assistant', phase: 'in_progress', text: 'PRIVATE-ANSWER' }); await f.mutate();
  answer.message.setAttribute('data-message-status', 'complete'); await f.mutate(); await tick(f);
  assert.ok(logs.length >= 3);
  for (const [, entry] of logs) assert.deepEqual(Object.keys(entry).sort(), ['reason', 'revision', 'route', 'state', 'turnId']);
  assert.doesNotMatch(JSON.stringify(logs), /PRIVATE/);
  assert.doesNotMatch(JSON.stringify(f.calls.filter(c => c.channel === 'session-bookmarks-reply')), /PRIVATE/);
  const count = f.writes.length;
  await tick(f, 20); await f.mutate();
  assert.equal(f.writes.length, count);
});

test('ordinary Chat: surviving assistant anchors a new committed user when old user has unmounted', async () => {
  const f = await setup();
  f.user.article.remove(); await f.mutate();
  const newUser = f.standard(3, { text: '' }); await f.mutate();
  assert.equal(f.panel.querySelector('.reply-marker')?.textContent, '!');
  newUser.body.textContent = '实际提交'; await f.mutate();
  assert.equal(f.panel.querySelector('.reply-marker'), null);
  assert.equal(f.bookmark(1).replyState.userMessageId, 'message-3');
});

test('ordinary Chat: completed response waits for text quiet after stop control disappears', async () => {
  const f = await setup();
  f.standard(3);
  const answer = f.standard(4, { author: 'assistant' });
  const stop = f.node('button', { 'data-testid': 'stop-button' }, '停止', f.composer.form);
  await f.mutate();
  assert.equal(f.bookmark(1).replyState.phase, 'generating');
  stop.remove(); await f.mutate();
  for (let i = 0; i < 5; i++) { answer.body.textContent += '变化'; await f.mutate(); }
  assert.equal(f.panel.querySelector('.reply-marker'), null);
  await tick(f);
  assert.equal(f.panel.querySelector('.reply-marker')?.textContent, '!');
  const health = await f.chrome.tabs.sendMessage(1, { channel: 'session-bookmarks-refresh', action: 'health' });
  assert.equal(health.currentValid, true); assert.equal(health.observed.phase, 'complete');
});

test('ordinary Chat: explicit completed tail can hydrate without witnessed generation', async () => {
  const f = await setup();
  f.standard(3); await f.mutate();
  f.standard(100, { author: 'assistant', phase: 'complete', text: '重新挂载的历史回复' });
  await f.mutate(); await tick(f);
  assert.equal(f.panel.querySelector('.reply-marker')?.textContent, '!');
  assert.equal(f.bookmark(1).replyState.author, 'assistant');
});

test('ordinary Chat: permission disabled clears live panel, new user clears permission, stale snapshots stay cleared', async () => {
  const f = await setup();
  f.standard(3);
  const answer = f.standard(4, { author: 'assistant' });
  const card = f.node('div', {}, '', answer.message);
  const allow = f.node('button', {}, '允许一次', card);
  const deny = f.node('button', {}, '拒绝', card);
  await f.mutate();
  assert.equal(f.panel.querySelector('.reply-marker')?.textContent, '?');
  allow.setAttribute('aria-disabled', 'true'); deny.setAttribute('disabled', ''); await f.mutate();
  assert.equal(f.panel.querySelector('.reply-marker'), null);
  allow.removeAttribute('aria-disabled'); deny.removeAttribute('disabled'); await f.mutate();
  assert.equal(f.panel.querySelector('.reply-marker')?.textContent, '?');
  const stale = structuredClone(f.bookmark(1).replyState);
  f.standard(5); await f.mutate();
  assert.equal(f.panel.querySelector('.reply-marker'), null);
  const current = structuredClone(f.bookmark(1).replyState);
  const result = await f.chrome.runtime.sendMessage({ channel: 'session-bookmarks-reply', action: 'reply-observe', id: f.bookmark(1).id,
    observation: { ...stale, observedAt: f.now(), baseRevision: current.revision, userMessageIds: ['message-1', 'message-3', 'message-5'] } });
  assert.equal(result.accepted, false);
  assert.deepEqual(f.bookmark(1).replyState, current);
  assert.equal(f.panel.querySelector('.reply-marker'), null);
  assert.equal(f.bookmark(2).replyState, undefined);
});
