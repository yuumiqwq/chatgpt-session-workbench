'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const { contentFixture, chat } = require('./chatgpt-fixture.cjs');
async function tick(f, count = 6, ms = 100) { for (let i = 0; i < count; i++) await f.advance(ms); }
async function running(kind = 'work', beforeStart) {
  let turn;
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '063 fixture' }) },
    beforeStart(g) {
      if (kind === 'work') turn = g.work(1, { phase: 'in_progress', assistant: false, agent: true });
      else { g.standard(1); turn = g.standard(2, { author: 'assistant', phase: 'in_progress' }); }
      beforeStart?.(g);
    } });
  await tick(f); assert.equal(f.bookmark(1).replyState.phase, 'generating');
  return { ...f, turn, finish() { (turn.turn || turn.message).setAttribute(turn.turn ? 'data-talvt-turn-state' : 'data-message-status', 'complete'); } };
}
for (const kind of ['work', 'standard']) test(`063 ${kind}: missed final mutation completes without F5; idle generation avoids transcript scans`, async () => {
  const f = await running(kind), panel = await f.mountPanel();
  const original = f.D.messages; let scans = 0;
  f.D.messages = (...args) => { scans++; return original(...args); };
  await tick(f, 8, 5000);
  assert.equal(M.awaitingReply(f.bookmark(1)), false);
  assert.ok(scans <= 2, `idle generation full scans: ${scans}`);
  f.finish(); // No observer delivery and no further DOM mutation.
  await f.elapse(60500);
  assert.equal(f.bookmark(1).replyState.phase, 'complete');
  assert.equal(panel.querySelector('.reply-marker')?.textContent, '!');
  const saved = structuredClone(f.values), reopened = await contentFixture({ initial: saved, beforeStart(g) {
    if (kind === 'work') g.work(1, { assistant: false, agent: true });
    else { g.standard(1); g.standard(2, { author: 'assistant', phase: 'complete' }); }
  } });
  await tick(reopened);
  assert.deepEqual(reopened.bookmark(1).replyState, f.bookmark(1).replyState, 'F5 adds no missing write');
});
for (const mode of ['throw', 'empty', 'false', 'storage', 'timeout']) test(`063 completion ${mode} recovers without another DOM event`, async () => {
  const f = await running(), send = f.chrome.runtime.sendMessage, set = f.chrome.storage.local.set;
  let attempts = 0, fail = true;
  if (mode === 'storage') f.chrome.storage.local.set = async data => {
    if (data.sessionBookmarks && fail) { fail = false; throw Error('storage unavailable'); }
    return set(data);
  };
  f.chrome.runtime.sendMessage = async message => {
    if (message.action === 'reply-observe' && message.observation.phase === 'complete' && ++attempts === 1) {
      if (mode === 'throw') throw Error('Message port closed');
      if (mode === 'empty') return;
      if (mode === 'false') return { ok: false };
      if (mode === 'timeout') return new Promise(() => {});
    }
    return send(message);
  };
  f.finish(); await f.mutate(); await tick(f, 15, 500);
  assert.equal(f.bookmark(1).replyState.phase, 'complete');
  assert.equal(attempts, 2);
});
test('063 initial reply-check disconnection reconnects on a static document with bounded retries', async () => {
  let attempts = 0;
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '063 fixture' }) }, beforeStart(g) {
    g.work(1);
    const send = g.context.chrome.runtime.sendMessage;
    g.context.chrome.runtime.sendMessage = message => {
      if (message.action === 'reply-check' && ++attempts <= 2) return Promise.reject(Error('Receiving end does not exist'));
      return send(message);
    };
  } });
  await tick(f, 20, 500);
  assert.equal(f.bookmark(1).replyState?.phase, 'complete');
  assert.ok(attempts >= 3 && attempts <= 4, 'three connection attempts plus the storage notification read');
});
test('063 a completion while a slow generating write is pending is consumed without a final mutation', async () => {
  const f = await running(), set = f.chrome.storage.local.set;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  f.chrome.storage.local.set = async data => { await gate; return set(data); };
  f.finish(); await f.mutate(); await tick(f, 4);
  // A new user mounts while the complete write awaits storage.
  f.work(2, { assistant: false }); await f.mutate();
  release(); await tick(f, 12, 200);
  assert.equal(f.bookmark(1).replyState.author, 'user');
  assert.equal(M.awaitingReply(f.bookmark(1)), false);
});
test('063 user-bubble identity hydration attributes are observed', async () => {
  const f = await running(); f.finish(); await f.mutate(); await tick(f);
  const composer = f.composer('next'); await f.dispatch('click', composer.send);
  f.turn.outer.remove(); const next = f.work(2, { text: '', assistant: false, controls: false });
  const bubble = f.node('div', {}, 'next', next.wrapper);
  await f.mutate(); assert.equal(M.awaitingReply(f.bookmark(1)), true);
  bubble.setAttribute('data-user-message-bubble', 'true'); await f.attribute('data-user-message-bubble');
  assert.equal(M.awaitingReply(f.bookmark(1)), false);
});
test('063 visibility restore and pageshow recover after timer suspension with the quiet window intact', async () => {
  const f = await running(); f.document.hidden = true;
  await f.dispatch('visibilitychange', f.document.documentElement);
  f.finish(); // The tab resumes without observer delivery.
  f.document.hidden = false; await f.dispatch('visibilitychange', f.document.documentElement);
  await f.advance(100); assert.equal(M.awaitingReply(f.bookmark(1)), false);
  await f.emitWindow('pageshow', { persisted: true }); await tick(f, 6);
  assert.equal(M.awaitingReply(f.bookmark(1)), true);
});
test('063 the cached-tail watchdog handles a removed busy signal without explicit completion', async () => {
  const f = await running('standard');
  f.turn.message.removeAttribute('data-message-status');
  await f.elapse(9700);
  assert.equal(M.awaitingReply(f.bookmark(1)), false, 'quiet time starts when disappearance is sampled');
  await tick(f, 4);
  assert.equal(M.awaitingReply(f.bookmark(1)), true);
});
test('063 no-event fallback never marks a complete-looking turn while a rendered stream is active', async () => {
  const f = await running('standard');
  const stream = f.node('div', { 'data-is-streaming': 'true' }, '', f.turn.message);
  stream.style.display = 'contents'; stream.getClientRects = () => [];
  f.node('span', {}, 'busy', stream); f.finish();
  await tick(f, 6, 3000); assert.equal(M.awaitingReply(f.bookmark(1)), false);
  stream.style.display = 'none'; // Layout change without observer delivery.
  await f.elapse(60500); assert.equal(M.awaitingReply(f.bookmark(1)), true);
});
test('063 initial check retries stop after four failures and resume on explicit page restoration', async () => {
  const f = await running(), send = f.chrome.runtime.sendMessage;
  let attempts = 0, offline = true;
  f.chrome.runtime.sendMessage = message => {
    if (message.action === 'reply-check') { attempts++; if (offline) return Promise.reject(Error('connection lost')); }
    return send(message);
  };
  await f.chrome.storage.onChanged.emit({ sessionBookmarks: {} }, 'local');
  await tick(f, 15, 5000); assert.equal(attempts, 4);
  offline = false; await f.emitWindow('pageshow'); await tick(f, 3);
  assert.equal(attempts, 5);
  f.finish(); await f.mutate(); await tick(f);
  assert.equal(M.awaitingReply(f.bookmark(1)), true);
});
test('063 stale reply-check arriving after a newer write cannot roll back the receipt', async () => {
  const f = await running(), send = f.chrome.runtime.sendMessage;
  let release, delayed = false;
  const gate = new Promise(resolve => { release = resolve; });
  f.chrome.runtime.sendMessage = async message => {
    if (message.action === 'reply-check' && !delayed) {
      delayed = true; const result = await send(message); await gate; return result;
    }
    return send(message);
  };
  await f.chrome.storage.onChanged.emit({ sessionBookmarks: {} }, 'local');
  f.finish(); await f.mutate(); await tick(f, 4);
  assert.equal(f.bookmark(1).replyState.phase, 'complete');
  release(); await tick(f, 3);
  const receipt = await new Promise(resolve => {
    for (const handler of f.contentReceivers) handler({ channel: 'session-bookmarks-refresh', action: 'rescan', id: f.bookmark(1).id },
      { id: 'test', url: 'chrome-extension://test/background.js' }, resolve);
  });
  assert.equal(receipt.initialized, true);
  assert.equal(receipt.storedRevision, f.bookmark(1).replyState.revision);
});
test('063 delayed successful storage past transport deadline writes once and clears promptly on hydrated user', async () => {
  const f = await running(), panel = await f.mountPanel(), set = f.chrome.storage.local.set;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  f.chrome.storage.local.set = async data => { await gate; return set(data); };
  f.finish(); await f.mutate(); await tick(f, 5); await f.advance(1100); await tick(f, 2);
  release(); await tick(f, 8);
  assert.equal(panel.querySelector('.reply-marker')?.textContent, '!');
  assert.equal(f.writes.filter(w => w.sessionBookmarks?.bookmarks[0].replyState?.phase === 'complete').length, 1);
  const composer = f.composer('next'); await f.dispatch('click', composer.send);
  f.turn.outer.remove(); const next = f.work(2, { text: '', assistant: false, controls: false });
  await f.mutate(); assert.equal(panel.querySelector('.reply-marker')?.textContent, '!');
  next.body.textContent = 'next'; await f.mutate();
  assert.equal(panel.querySelector('.reply-marker'), null);
});
test('063 initially empty transcript has a bounded hydration fallback without observer delivery', async () => {
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '063 hydration' }) } });
  await tick(f, 3); f.work(1);
  await tick(f, 8, 500);
  assert.equal(f.bookmark(1).replyState?.phase, 'complete');
  const empty = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '063 empty' }) } });
  await tick(empty, 3);
  const messages = empty.D.messages; let scans = 0;
  empty.D.messages = (...args) => { scans++; return messages(...args); };
  await tick(empty, 12, 30000);
  assert.ok(scans <= 5, `empty hydration scans: ${scans}`);
});
