'use strict';
const CURRENT_VERSION = require('../manifest.json').version;
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const { contentFixture, chat } = require('./chatgpt-fixture.cjs');
const tick = async (f, n = 10) => { for (let i = 0; i < n; i++) await f.advance(100); };
const initial = () => ({ sessionBookmarks: [1, 2].reduce((s, n) => M.addBookmark(s, { url: chat(n), title: 'fixture' }), M.emptyState()) });
test('044 delayed completed assistant hydrates after user baseline, then new user clears live marker', async () => {
  const f = await contentFixture({ initial: initial(), beforeStart(g) { g.standard(1); g.composer('next'); } });
  const panel = await f.mountPanel(); await tick(f);
  f.standard(2, { author: 'assistant', phase: 'complete' }); await f.mutate(); await tick(f, 20);
  assert.equal(f.bookmark(1).replyState.phase, 'complete');
  assert.equal(f.bookmark(1).replyState.author, 'assistant');
  assert.equal(panel.querySelector('.reply-marker')?.textContent, '!');
  f.standard(3); await f.mutate(); assert.equal(panel.querySelector('.reply-marker'), null);
});
test('044 new content document with persisted user baseline accepts later completed hydration', async () => {
  const first = await contentFixture({ initial: initial(), beforeStart(g) { g.standard(1); } }); await tick(first);
  const f = await contentFixture({ initial: first.values, startedAt: first.now() + 1, beforeStart(g) { g.standard(1); } });
  await tick(f); f.standard(2, { author: 'assistant', phase: 'complete' }); await f.mutate(); await tick(f);
  assert.equal(f.bookmark(1).replyState.author, 'assistant');
});
test('044 SPA route accepts completed tail after separate user hydration', async () => {
  const f = await contentFixture({ initial: initial(), beforeStart(g) { g.standard(1); } }); await tick(f);
  f.document.body.replaceChildren(); await f.navigate(chat(2));
  f.standard(10); await f.mutate(); await tick(f);
  f.standard(11, { author: 'assistant', phase: 'complete' }); await f.mutate(); await tick(f);
  assert.equal(f.bookmark(2).replyState.author, 'assistant');
});

test('044 permission disappearing during initial async read neutralizes the live marker without inventing a persisted resolution', async () => {
  const build = g => {
    g.standard(1); const answer = g.standard(2, { author: 'assistant' });
    g.card = g.node('div', {}, '', answer.message);
    g.node('button', {}, 'Allow once', g.card); g.node('button', {}, 'Deny', g.card);
  };
  const first = await contentFixture({ initial: initial(), beforeStart: build }); await tick(first);
  assert.equal(first.bookmark(1).replyState.phase, 'awaiting_permission');
  const saved=structuredClone(first.bookmark(1).replyState);
  assert.equal((await first.mountPanel()).querySelector('.permission-marker')?.textContent,'?');
  let currentCard;
  const f = await contentFixture({ initial: first.values, startedAt: first.now() + 1, beforeStart(g){build(g);currentCard=g.card;} });
  const send = f.chrome.runtime.sendMessage; let release;
  f.chrome.runtime.sendMessage = async message => {
    const result = await send(message);
    if (message.action === 'reply-check' && !release) await new Promise(resolve => { release = resolve; });
    return result;
  };
  await f.advance(100); assert.equal(typeof release, 'function');
  f.document.querySelectorAll('button').filter(n => n.textContent === 'Allow once' || n.textContent === 'Deny').forEach(n => n.remove());
  await f.mutate(); release(); await tick(f);
  assert.deepEqual(f.bookmark(1).replyState,saved);
  const panel=await f.mountPanel();await tick(f);
  assert.equal(panel.querySelector('.permission-marker'),null);
  assert.equal(panel.querySelector('.reply-marker'),null);
  f.node('button',{},'Allow once',currentCard);f.node('button',{},'Deny',currentCard);
  await f.mutate();await tick(f);
  assert.deepEqual(f.bookmark(1).replyState,saved);
  assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');
});

test('044 optional quick UI failure cannot prevent reply collection and metadata excludes text', async () => {
  const f = await contentFixture({ initial: initial(), beforeStart(g) {
    g.standard(1); g.standard(2, { author: 'assistant', phase: 'complete', text: 'PRIVATE-ANSWER' });
    const create = g.document.createElement;
    g.document.createElement = tag => { if (tag === 'div') throw Error('optional UI failed'); return create(tag); };
  } });
  await tick(f);
  assert.equal(f.bookmark(1).replyState.author, 'assistant');
  assert.equal(f.document.documentElement.getAttribute('data-workbench-version'), CURRENT_VERSION);
  assert.match(f.document.documentElement.getAttribute('data-workbench-reason'), new RegExp('^' + CURRENT_VERSION.replaceAll('.', '\\.')));
  assert.doesNotMatch(f.document.documentElement.getAttribute('data-workbench-reason'), /PRIVATE/);
});

test('044 invalidated extension context has a distinct versioned diagnostic', async () => {
  const f = await contentFixture({ initial: initial(), beforeStart(g) { g.standard(1); } });
  f.chrome.runtime.sendMessage = async () => { throw Error('Extension context invalidated.'); };
  await tick(f, 1);
  assert.equal(f.document.documentElement.getAttribute('data-workbench-reason'), `${CURRENT_VERSION}:context-invalidated`);
});
