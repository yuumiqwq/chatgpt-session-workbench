'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, chat, counts } = require('./session-refresh-fixture.cjs');
const D = require('../diagnostics.js');

test('059 real progress extends hydration within a hard bound and preserves successful old metadata', async t => {
  // Advance the 70 ms unit budget deterministically; actual wall-clock hydration
  // beyond 21 seconds is exercised by session-refresh-059-browser.cjs.
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  const f = fixture([chat(1)], []), send = f.browser.tabs.sendMessage, saved = structuredClone(f.state);
  const start = Date.now();
  f.browser.tabs.sendMessage = async (...args) => ({ ...await send(...args), initialized: Date.now() - start >= 100,
    noData: Date.now() - start < 100, progress: { resources: Date.now() - start >= 45 ? 1 : 0 } });
  let r;
  const running = f.service.run().then(value => { r = value; });
  for (let elapsed = 0; !r && elapsed <= 300; elapsed += 2) {
    await new Promise(resolve => setImmediate(resolve)); t.mock.timers.tick(2);
  }
  assert.ok(r, 'bounded refresh finishes'); await running;
  assert.deepEqual(counts(r), [1, 0, 0]);
  // The threshold uses the test's clock origin, which precedes journal/recovery setup.
  assert.ok(Date.now() - start >= 100); assert.ok(r.details[0].budgetMs <= 140);
  assert.equal(r.details[0].storageVerified, true); assert.deepEqual(f.state, saved);
});
test('059 candidate receipts and storage revision disagreement cannot report success', async () => {
  for (const changes of [{ diagnostic: { stage: 'candidate' } }, { replyState: { author: 'assistant', phase: 'complete', revision: 99 } }, { requestId: 'another-request' }]) {
    const f = fixture([chat(1)], []), send = f.browser.tabs.sendMessage;
    f.browser.tabs.sendMessage = async (...args) => ({ ...await send(...args), ...changes });
    const r = await f.service.run();
    assert.equal(r.success, 0); assert.equal(r.details[0].verification, 'saved-unverified');
    assert.equal(r.cleanup.closed, 1);
  }
});
test('059 timeout on an existing receiver collects in a background page without reloading the original', async () => {
  const f = fixture([chat(1)], [chat(1)]), send = f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage = (id, message) => id === 1 && message.action === 'rescan' ? new Promise(() => {}) : send(id, message);
  const r = await f.service.run();
  assert.deepEqual(counts(r), [1, 0, 0]); assert.deepEqual(f.reloads, []); assert.ok(f.tabs.has(1));
  assert.deepEqual(f.removed, [100]); assert.equal(r.details[0].method, 'isolated-rescan');
  assert.equal(r.details[0].source.transport.timeouts, 1);
});
test('059 no-tail receipts followed by timeout remain unknown, retain saved data and expose both events', async () => {
  const f = fixture([chat(1)], []), send = f.browser.tabs.sendMessage, saved = structuredClone(f.state);
  let n = 0;
  f.browser.tabs.sendMessage = (...args) => ++n === 1 ? send(...args).then(r => ({ ...r, initialized: false, noData: true })) : new Promise(() => {});
  const r = await f.service.run(), diagnostic = D.refresh(f.saved.sessionBookmarksRefresh);
  assert.deepEqual(counts(r), [0, 0, 1]); assert.deepEqual(f.state, saved);
  assert.equal(r.details[0].reason, 'no-data'); assert.equal(r.cleanup.closed, 1);
  assert.equal(diagnostic.details[0].transport.responses, 1);
  assert.equal(diagnostic.details[0].transport.timeouts, 1);
  assert.equal(diagnostic.details[0].verification, 'saved-unverified');
});
test('Dots without an initiating window produces one explicit failure, preserving saved aliases and reply metadata', async () => {
  const f = fixture(['https://chatgpt.com/dots/home', 'https://chatgpt.com/dots/home'], []);
  const r = await f.service.run();
  assert.deepEqual(counts(r), [0, 1, 0]); assert.equal(r.cleanup.created, 0);
  assert.equal(r.details.length,1);assert.equal(r.details[0].aliases.length,2);
  assert.ok(r.details.every(d => d.reason === 'window-unavailable' && d.cleanup === 'not-created'));
  assert.ok(f.state.bookmarks.every(b => !b.replyState));
});

test('059 navigation during the storage confirmation rejects the old route without closing the original', async () => {
  const f = fixture([chat(1)], [chat(1)]);
  // The repository read occurs after the content receipt and may yield to a navigation.
  const R = require('../session-refresh.js');
  let reads = 0;
  const service = R.createService({ browser: f.browser, repository: { async dispatch() {
    if (++reads > 1) f.tabs.get(1).url = chat(2);
    return { state: structuredClone(f.state) };
  } }, codexStatus: f.codexStatus, timeoutMs: 70, pollMs: 2, settleMs: 0, stableMs: 0 });
  const r = await service.run();
  assert.deepEqual(counts(r), [0, 0, 1]); assert.equal(r.details[0].reason, 'route-changed');
  assert.deepEqual(f.removed, []); assert.equal(f.tabs.get(1).url, chat(2));
});
