'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const W = require('../closed-watch.js');
const { fixture, chat } = require('./closed-watch-fixture.cjs');
const id = n => W.pageId(chat(n));

test('an owned blank tab can remain visible briefly before the destination commits', async () => {
  const f = fixture({timeoutMs:500});
  await f.service.recover(); await f.close();
  const {get,update} = f.browser.tabs;
  let blank, reads = 0;
  f.browser.tabs.update = async (id, data) => {
    blank = await get(id);
    return update(id,data);
  };
  f.browser.tabs.get = async id => {
    const live = await get(id);
    if (id === blank?.id) {
      if (++reads === 1) return blank;
      if (reads === 2) return {...blank,pendingUrl:live.url};
    }
    return live;
  };
  f.advance(); await f.service.tick();
  assert.ok(reads >= 3);
  assert.equal(f.probes.length,1);
  assert.deepEqual(f.closed,[100]);
});

test('0.4.21 moved or repurposed blank collector is retained without navigating the user page', async () => {
 for(const mode of ['moved','route','window-unknown']){
  const f=fixture();await f.service.recover();await f.close();const query=f.browser.tabs.query;
  let intercepted=false;const updates=[];const update=f.browser.tabs.update;
  f.browser.tabs.update=async(id,data)=>{updates.push({id,...data});return update(id,data);};
  f.browser.tabs.query=async()=>{
   if(!intercepted&&f.values[W.KEY]?.leases.some(l=>l.ready)){
    intercepted=true;
    if(mode==='moved'){f.tabs.get(100).windowId=2;f.tabs.get(100).active=true;}
    if(mode==='route')f.tabs.get(100).url='https://example.test/user';
    if(mode==='window-unknown')f.windows.get(1).type='popup';
   }
   return query();
  };
  f.advance();await f.service.tick();assert.equal(intercepted,true,mode);
  assert.deepEqual(updates,[],mode);assert.equal(f.tabs.has(100),true,mode);assert.deepEqual(f.closed,[],mode);
 }
});

test('leaving the last generating conversation by navigation schedules the same three-minute follow-up', async () => {
  for (const destination of [chat(2), 'https://chatgpt.com/']) {
    const f = fixture(); await f.service.recover();
    f.tabs.get(1).url = destination; await f.service.tabSeen({ ...f.tabs.get(1) });
    assert.deepEqual(f.jobs().map(j => j.id), [id(1)]);
    assert.equal(f.jobs()[0].dueAt, f.now() + W.INTERVAL); assert.equal(f.created.length, 0);
    await f.service.tabSeen({ ...f.tabs.get(1) }); assert.equal(f.jobs().length, 1);
    f.tabs.get(1).url = chat(1); await f.service.tabSeen({ ...f.tabs.get(1) });
    assert.deepEqual(f.jobs(), []); f.advance(); await f.service.tick(); assert.equal(f.created.length, 0);
  }
});

test('navigation follow-up requires generation and no other real tab; temporary pages do not count as reopened', async () => {
  for (const phase of ['complete', 'unknown', 'awaiting_permission']) {
    const f = fixture(); f.values.sessionBookmarks.bookmarks[0].replyState.phase = phase;
    await f.service.recover(); f.tabs.get(1).url = chat(2); await f.service.tabSeen({ ...f.tabs.get(1) });
    assert.deepEqual(f.jobs(), []);
  }
  const f = fixture({ serviceOptions: { isOtherTemporary: tab => tab.id === 50 } }); await f.service.recover();
  await f.open(1, 20); await f.open(1, 50);
  f.tabs.get(1).url = chat(2); await f.service.tabSeen({ ...f.tabs.get(1) }); assert.deepEqual(f.jobs(), []);
  f.tabs.get(20).url = 'https://chatgpt.com/'; await f.service.tabSeen({ ...f.tabs.get(20) });
  assert.deepEqual(f.jobs().map(j => j.id), [id(1)]);
  f.tabs.get(50).url = chat(2); await f.service.tabSeen({ ...f.tabs.get(50) });
  assert.deepEqual(f.jobs().map(j => j.id), [id(1)]); assert.deepEqual(f.closed, []);
});

test('queued A to B to A navigation uses current tabs and does not invent an abandoned B document', async () => {
  const f = fixture({ count: 2 }); f.tabs.delete(2); await f.service.recover();
  f.tabs.get(1).url = chat(2); const left = f.service.tabSeen({ ...f.tabs.get(1) });
  f.tabs.get(1).url = chat(1); const returned = f.service.tabSeen({ ...f.tabs.get(1) });
  await Promise.all([left, returned]);
  assert.deepEqual(f.jobs(), []); assert.deepEqual(f.values[W.KEY].live.map(t => t.id), [id(1)]);
  assert.equal(f.created.length, 0); assert.equal(f.service.wasRemoved(1, id(1)), false);
});

test('065 last generating close waits three minutes and schedules another check from its finish', async () => {
  const f = fixture(); await f.service.recover(); await f.close();
  assert.equal(f.jobs()[0].dueAt, f.now() + 180000);
  assert.equal(f.alarms.get(W.ALARM).when, f.now() + 180000);
  f.advance(179999); await f.service.tick(); assert.equal(f.created.length, 0);
  f.advance(1); await f.service.tick();
  assert.equal(f.created.length, 1); assert.equal(f.closed.length, 1); assert.equal(f.jobs()[0].attempts, 1);
  assert.equal(f.jobs()[0].dueAt, f.now() + 180000); assert.ok(f.history().some(h => h.reason === 'still-generating' && h.verified));
  f.advance(); await f.service.tick(); assert.equal(f.created.length, 2); assert.equal(f.closed.length, 2);
  assert.equal(f.jobs().length, 1, 'temporary removal must not create a second job');
});

test('065 completed, user, unknown, unsaved and non-chat pages never enter the queue', async () => {
  for (const reply of [{ author: 'assistant', phase: 'complete' }, { author: 'user', phase: 'unknown' },
    { author: 'assistant', phase: 'unknown' }, { author: 'tool', phase: 'awaiting_permission' }]) {
    const f = fixture(); Object.assign(f.values.sessionBookmarks.bookmarks[0].replyState, reply);
    await f.service.recover(); await f.close(); f.advance(); await f.service.tick(); assert.equal(f.created.length, 0);
  }
  const f = fixture(); f.values.sessionBookmarks.bookmarks = [];
  await f.service.recover(); await f.close(); assert.deepEqual(f.jobs(), []);
});

test('065 assistant and tool generation require the last real tab across all windows', async () => {
  const f = fixture(); f.values.sessionBookmarks.bookmarks[0].replyState.author = 'tool';
  await f.service.recover(); const duplicate = await f.open(1, 20); duplicate.windowId = 9;
  await f.close(1); assert.deepEqual(f.jobs(), []);
  await f.close(20); assert.equal(f.jobs().length, 1);
});

test('065 a fresh DOM complete receipt with matching storage acknowledgement stops and exposes the existing red marker', async () => {
  const f = fixture(); await f.service.recover(); await f.close();
  const send = f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage = async (...args) => { await f.complete(); return send(...args); };
  f.advance(); await f.service.tick();
  assert.deepEqual(f.jobs(), []); assert.equal(f.closed.length, 1); assert.equal(f.alarms.has(W.ALARM), false);
  assert.equal(require('../model.js').awaitingReply(f.values.sessionBookmarks.bookmarks[0]), true);
  f.advance(); await f.service.tick(); assert.equal(f.created.length, 1);
});

test('065 noData, unknown, candidate, stale nonce/time, wrong identity/version and missing storage ack retain generation', async () => {
  const cases = [r => ({ ...r, noData: true }), r => ({ ...r, replyState: { ...r.replyState, phase: 'unknown' } }),
    r => ({ ...r, diagnostic: { stage: 'candidate' } }), r => ({ ...r, requestId: 'old' }), r => ({ ...r, sampledAt: 0 }),
    r => ({ ...r, id: id(2) }), r => ({ ...r, version: '0.0.0' }), r => ({ ...r, storedRevision: 99 }),
    r => ({ ...r, stateConflict: true }), r => ({ ...r, noData: true, replyState: { ...r.replyState, phase: 'complete' } })];
  for (const change of cases) {
    const f = fixture(), before = structuredClone(f.values.sessionBookmarks); await f.service.recover(); await f.close();
    const send = f.browser.tabs.sendMessage; f.browser.tabs.sendMessage = async (...args) => change(await send(...args));
    f.advance(); await f.service.tick();
    assert.deepEqual(f.values.sessionBookmarks, before); assert.equal(f.jobs().length, 1); assert.equal(f.closed.length, 1);
    assert.ok(!f.history().some(h => h.verified));
  }
});

test('065 receiver exceptions, navigation failure and API timeout release owned tabs and retry later', async () => {
  for (const fail of ['throw', 'timeout', 'redirect']) {
    const f = fixture(); await f.service.recover(); await f.close();
    f.browser.tabs.sendMessage = async () => {
      if (fail === 'throw') throw Error('no receiver');
      if (fail === 'timeout') return new Promise(() => {});
      f.tabs.get(100).url = 'https://chatgpt.com/auth/login'; return {};
    };
    f.advance(); await f.service.tick(); assert.equal(f.closed.length, 1); assert.equal(f.jobs().length, 1);
  }
});

test('065 restarting the worker restores only persisted confirmed generating tasks with their deadline', async () => {
  const f = fixture({ count: 2 }); await f.service.recover(); await f.close(1);
  const due = f.jobs()[0].dueAt; f.restart(); await f.service.recover();
  assert.equal(f.jobs()[0].dueAt, due); assert.equal(f.jobs().length, 1);
  f.advance(); await f.service.tick(); assert.equal(f.created.length, 1); assert.equal(W.pageId(f.created[0].url), id(1));
});

test('065 browser shutdown with a persisted real page restores a missed close but never scans untracked history', async () => {
  const f = fixture({ count: 3 }); await f.service.recover();
  f.values.sessionBookmarks.bookmarks[1].replyState.phase = 'complete';
  f.values[W.KEY].live = f.values[W.KEY].live.filter(t => t.id !== id(3));
  f.tabs.clear(); f.restart(); await f.service.recover();
  assert.deepEqual(f.jobs().map(j => j.id), [id(1)]);
});

test('065 reopening a queued or currently collecting conversation cancels polling without touching its real page', async () => {
  const f = fixture(); await f.service.recover(); await f.close(); const real = await f.open(1, 22);
  f.advance(); await f.service.tick(); assert.equal(f.created.length, 0); assert.equal(f.jobs().length, 0);
  await f.close(real.id);
  f.browser.tabs.sendMessage = async () => { await f.open(1, 23); return {}; };
  f.advance(); await f.service.tick(); assert.equal(f.closed.length, 1); assert.ok(f.tabs.has(23)); assert.equal(f.jobs().length, 0);
  await f.close(23); assert.equal(f.jobs().length, 1);
});

test('065 trusted takeover and tab activation retain the background tab and later close can start anew', async () => {
  for (const mode of ['claim', 'restore']) {
    const f = fixture(); await f.service.recover(); await f.close();
    f.browser.tabs.sendMessage = async tabId => { if (mode === 'claim') await f.service.adopt(tabId); else {f.tabs.get(tabId).active=true;await f.service.tabActivated(tabId);} return {}; };
    f.advance(); await f.service.tick(); assert.equal(f.closed.length, 0); assert.ok(f.tabs.has(100)); assert.equal(f.jobs().length, 0);
    f.tabs.delete(100); await f.service.tabRemoved(100); assert.equal(f.jobs().length, 1);
  }
});

test('065 bookmark removal stops queued and active checks; no remaining page may write a removed bookmark', async () => {
  const f = fixture(); await f.service.recover(); await f.close();
  f.browser.tabs.sendMessage = async tabId => {
    await f.repository.dispatch('remove', { id: id(1) }); await f.service.reconcile();
    await assert.rejects(f.service.authorizeObservation(tabId, id(1))); return {};
  };
  f.advance(); await f.service.tick(); assert.equal(f.jobs().length, 0); assert.equal(f.closed.length, 1);
  assert.equal(f.values.sessionBookmarks.bookmarks.length, 0);
});

test('065 automatic journal and manual journal are independent and manual operations exclude automatic collection', async () => {
  const f = fixture(); await f.service.recover(); await f.close(); const journal = structuredClone(f.values.sessionBookmarksRefresh);
  f.advance();
  await f.service.withManualRun(async () => { await f.service.tick(); assert.equal(f.created.length, 0); });
  await f.service.tick(); assert.equal(f.created.length, 1); assert.deepEqual(f.values.sessionBookmarksRefresh, journal);
  assert.ok(f.writes.every(w => !Object.hasOwn(w, 'sessionBookmarksRefresh')));
});

test('065 interrupted marked leases are recovered, while active, adopted or unverified tabs are preserved', async () => {
  for (const mode of ['owned', 'active', 'adopted', 'unverified']) {
    const marker = '#workbench-refresh-closed-interrupted';
    const f = fixture({ open: false, stored: { [W.KEY]: { schema: 1,
      jobs: [{ id: id(1), dueAt: 1180000, revision: 1 }], live: [],
      leases: [{ id: id(1), tabId: 100, windowId: 1, marker, adopted: mode === 'adopted' }] } } });
    f.tabs.set(100, { id: 100, windowId: 1, url: chat(1) + (mode === 'unverified' ? '' : marker), active: mode === 'active', status: 'complete' });
    await f.service.recover();
    assert.equal(f.closed.length, mode === 'owned' ? 1 : 0);
    if (mode === 'owned') assert.equal(f.jobs().length, 1, 'the removed owned page cannot masquerade as a reopened user page');
    if (mode === 'unverified') assert.equal(f.values[W.KEY].leases.length, 1);
  }
});

test('065 a persisted create intent finds only its unique marker on recovery', async () => {
  const marker = '#workbench-refresh-closed-intent';
  const f = fixture({ open: false, stored: { [W.KEY]: { schema: 1, jobs: [], live: [], leases: [{ id: id(1), tabId: null, marker }] } } });
  f.tabs.set(100, { id: 100, windowId: 1, url: chat(1) + marker, active: false });
  f.tabs.set(101, { id: 101, windowId: 1, url: chat(1), active: false });
  await f.service.recover(); assert.deepEqual(f.closed, [100]); assert.ok(f.tabs.has(101));
});

test('065 damaged and legacy data never resurrect completed/unconfirmed entries or remove arbitrary tabs', async () => {
  for (const raw of [{ schema: 0, jobs: [{ id: id(1) }], leases: [{ tabId: 100 }] },
    { schema: 1, jobs: [{ id: id(1), dueAt: 1, revision: 0 }, { id: 'evil', dueAt: 1, revision: 1 }], live: [{}], leases: [{}] },
    { schema: 1, jobs: { invalid: true }, live: null, leases: 'bad' }]) {
    const f = fixture({ open: false, stored: { [W.KEY]: raw } }); await f.service.recover();
    assert.equal(f.jobs().length, 0); assert.equal(f.closed.length, 0);
  }
  const f = fixture({ open: false }); await f.service.recover(); assert.equal(f.jobs().length, 0, 'no startup sweep of historical generation');
});

test('065 many due jobs use one temporary slot, bounded work per alarm and stop opening on close failure', async () => {
  const f = fixture({ count: 12 }); await f.service.recover(); for (let n = 1; n <= 12; n++) await f.close(n);
  f.advance(); await f.service.tick(); assert.equal(f.created.length, 2); assert.equal(f.maximum(), 1);
  f.browser.tabs.remove = async () => { throw Error('remove failed'); };
  await f.service.tick(); assert.equal(f.created.length, 3); assert.equal(f.values[W.KEY].leases.length, 1);
  f.advance(); await f.service.tick(); assert.equal(f.created.length, 3, 'failed cleanup continues to occupy capacity');
  assert.equal(f.alarms.get(W.ALARM).when, f.now() + W.INTERVAL);
});

test('065 late confirmed generating acknowledgement queues a removed real tab without inventing completion', async () => {
  const f = fixture(); delete f.values.sessionBookmarks.bookmarks[0].replyState;
  await f.service.recover(); await f.close(); assert.equal(f.jobs().length, 0);
  const r = { author: 'assistant', phase: 'generating', revision: 1, messageId: 'a', userMessageId: 'u', observedAt: f.now() };
  f.values.sessionBookmarks.bookmarks[0].replyState = r;
  await f.service.observed(1, id(1), { bookmarked: true, current: r }); assert.equal(f.jobs().length, 1);
  assert.equal(f.service.wasRemoved(1, id(1)), true);
  f.advance(30001); assert.equal(f.service.wasRemoved(1, id(1)), false);
});

test('065 user-created copies of an ownership marker are real tabs and never cleanup targets', async () => {
  const f = fixture(); await f.service.recover(); await f.close();
  f.browser.tabs.sendMessage = async ownedId => {
    const copy = { ...f.tabs.get(ownedId), id: 50 }; f.tabs.set(50, copy); await f.service.tabSeen(copy); return {};
  };
  f.advance(); await f.service.tick(); assert.deepEqual(f.closed, [100]); assert.ok(f.tabs.has(50)); assert.equal(f.jobs().length, 0);
  await f.close(50); await f.close(100); assert.equal(f.jobs().length, 1);
});

test('065 create rejection releases capacity, and a late create response remains owned until cleanup', async () => {
  for (const mode of ['sync', 'reject', 'late']) {
    const f = fixture(); await f.service.recover(); await f.close(); const create = f.browser.tabs.create;
    let finish;
    f.browser.tabs.create = mode === 'sync' ? () => { throw Error('create failed'); } : mode === 'reject' ?
      async () => { throw Error('create failed'); } : options => new Promise(resolve => { finish = async () => resolve(await create(options)); });
    f.advance(); await f.service.tick();
    assert.equal(f.jobs().length, 1);
    assert.equal(f.values[W.KEY].leases.length, mode === 'late' ? 1 : 0);
    f.browser.tabs.create = create;
    if (finish) { await finish(); await new Promise(setImmediate); }
    f.advance(); await f.service.tick(); assert.equal(f.values[W.KEY].leases.length, 0);
    assert.equal(f.maximum(), 1); assert.deepEqual([...f.tabs.keys()],[0]);
  }
});

test('065 a manual refresh waits for automatic cleanup and owned manual tabs never count as real duplicates', async () => {
  const f = fixture(); await f.service.recover(); await f.close();
  let started; const collecting = new Promise(resolve => { started = resolve; });
  f.browser.tabs.sendMessage = async () => { started(); return new Promise(() => {}); };
  f.advance(); const check = f.service.tick(); await collecting;
  await f.service.withManualRun(async () => { assert.equal(f.closed.length, 1); assert.equal(f.values[W.KEY].leases.length, 0); });
  await check; assert.equal(f.jobs().length, 1);
  const marker = '#workbench-refresh-manual-fixture';
  const manualTab = { id: 10, url: chat(1) + marker, windowId: 1 }; f.tabs.set(10, manualTab);
  // Real manual ownership is supplied by sessionRefresh.isTemporary in background.js.
  const service = W.createService({ browser: f.browser, repository: f.repository, now: f.now, isOtherTemporary: t => t.id === 10 });
  await service.recover(); assert.equal(f.jobs().length, 1);
});

test('065 legacy bookmark storage is read without migration writes, and unconfirmed history stays unmonitored', async () => {
  const legacy = { version: 1, projects: [], bookmarks: [{ id: id(1), kind: 'chatgpt', url: chat(1), title: 'Legacy',
    categoryId: null, createdAt: 100, updatedAt: 100 }] };
  const f = fixture({ open: false, stored: { sessionBookmarks: legacy } });
  await f.service.recover(); f.advance(); await f.service.tick();
  assert.deepEqual(f.values.sessionBookmarks, legacy); assert.equal(f.created.length, 0);
  assert.ok(f.writes.every(w => !Object.hasOwn(w, 'sessionBookmarks') && !Object.hasOwn(w, 'sessionBookmarksLegacyBackup')));
});

test('065 failed durable creation checkpoint does not open a tab or strand capacity', async () => {
  const f = fixture(); await f.service.recover(); await f.close();
  const save = f.browser.storage.local.set; let fail = 2;
  f.browser.storage.local.set = async data => {
    if (fail && data[W.KEY]?.leases.length) { fail--; throw Error('storage unavailable'); }
    return save(data);
  };
  f.advance(); await f.service.tick(); assert.equal(f.created.length, 0); assert.equal(f.values[W.KEY].leases.length, 0);
  f.advance(); await f.service.tick(); assert.equal(f.created.length, 1); assert.equal(f.closed.length, 1);
});

test('065 brief background tab activation followed by switching away is durable takeover', async () => {
  const f = fixture(); await f.service.recover(); await f.close();
  f.browser.tabs.sendMessage = async ownedId => {
    await f.service.tabActivated(ownedId); return {};
  };
  f.advance(); await f.service.tick(); assert.equal(f.closed.length, 0); assert.equal(f.jobs().length, 0);
  f.restart(); await f.service.recover(); assert.ok(f.tabs.has(100)); assert.equal(f.jobs().length, 0);
});

test('065 with no normal browser window an alarm defers without creating a new window or tab', async () => {
  const f = fixture(); await f.service.recover(); await f.close();
  f.browser.windows.getAll = async () => [];
  f.advance(); await f.service.tick(); assert.equal(f.created.length, 0); assert.equal(f.jobs().length, 1);
  assert.equal(f.jobs()[0].dueAt, f.now() + W.INTERVAL); assert.ok(f.history().some(h => h.reason === 'no-browser-window'));
});

test('065 manual refresh excludes unresolved automatic leases instead of treating them as user pages', async () => {
  const f = require('./session-refresh-fixture.cjs').fixture([chat(1)], [chat(1)]);
  const service = require('../session-refresh.js').createService({ browser: f.browser, codexStatus: f.codexStatus,
    repository: { async dispatch() { return { state: f.state }; } }, timeoutMs: 70, pollMs: 2, settleMs: 0, stableMs: 0, isOtherTemporary: tab => tab.id === 1 });
  const result = await service.run();
  assert.equal(result.success, 1); assert.equal(result.details[0].originalTabId, null);
  assert.deepEqual(f.removed, [100]); assert.ok(f.tabs.has(1)); assert.deepEqual(f.reloads, []);
});

test('065 startup checks future and overdue queued deadlines once; worker recovery never forces a second check', async () => {
  for (const overdue of [false, true]) {
    const f = fixture(); await f.service.recover(); await f.close();
    if (overdue) f.advance(240000);
    await Promise.all([f.service.startup(), f.service.startup(), f.service.tick()]);
    assert.equal(f.created.length, 1); assert.equal(f.probes.length, 1); assert.deepEqual(f.closed,[100]); assert.equal(f.closedWindows.length,0);
    assert.equal(f.jobs()[0].dueAt, f.now() + W.INTERVAL);
    f.restart(); await f.service.recover(); await f.service.tick();
    assert.equal(f.created.length, 1); assert.equal(f.jobs()[0].attempts, 1);
  }
});

test('065 delayed session-restored tabs cancel startup polling before any popup or rescan', async () => {
  const f = fixture({ startupRestoreMs: 30 }); await f.service.recover(); await f.close();
  const query=f.browser.tabs.query;
  let restored;
  f.browser.tabs.query=async options=>{
    const before=await query(options);
    // The first restore scan still sees the closed tab. Deliver the restored
    // tab before the next scan, independent of host timer scheduling.
    if (!restored && f.values[W.KEY]?.startup?.pending) restored=f.open(1,42);
    return before;
  };
  await f.service.startup(); assert.ok(restored); await restored;
  assert.equal(f.created.length, 0); assert.equal(f.probes.length, 0); assert.deepEqual(f.jobs(), []); assert.ok(f.tabs.has(42));
});

test('065 startup without a normal window waits for the first normal window and ignores popup/focus churn', async () => {
  const f = fixture(); await f.service.recover(); await f.close(); f.windows.clear();
  await f.service.startup(); assert.equal(f.created.length, 0); assert.equal(f.values[W.KEY].startup.waitingForWindow, true);
  await f.service.windowCreated({ id: 55, type: 'popup' }); await f.service.windowChanged({ id: 55 }, true);
  assert.equal(f.created.length, 0);
  f.windows.set(2, { id: 2, type: 'normal', state: 'normal', focused: true });f.tabs.get(0).windowId=2;
  await f.service.windowCreated(f.windows.get(2)); assert.equal(f.created.length, 1); assert.equal(f.values[W.KEY].startup, null);
  await f.service.windowCreated(f.windows.get(2)); await f.service.windowChanged({ id: 2 }, true);
  assert.equal(f.created.length, 1);
});

test('065 pending startup survives worker loss while waiting for a browser window', async () => {
  const f = fixture(); await f.service.recover(); await f.close(); f.windows.clear(); await f.service.startup();
  const forcedAt = f.jobs()[0].dueAt; f.restart(); await f.service.recover();
  assert.equal(f.jobs()[0].dueAt, forcedAt);
  f.windows.set(1, { id: 1, type: 'normal' }); await f.service.windowCreated(f.windows.get(1));
  assert.equal(f.created.length, 1); assert.equal(f.jobs()[0].dueAt, f.now() + W.INTERVAL);
});

test('065 a sleep-overdue alarm consumes elapsed deadlines immediately with one bounded slot', async () => {
  const f = fixture({ count: 5 }); await f.service.recover(); for (let n = 1; n <= 5; n++) await f.close(n);
  f.advance(3600000); await Promise.all([f.service.tick(), f.service.tick(), f.service.tick()]);
  assert.equal(f.created.length, 2); assert.equal(f.maximum(), 1);
  assert.equal(f.alarms.get(W.ALARM).when, f.now() + 1000);
  await f.service.tick(); await f.service.tick(); assert.equal(f.created.length, 5);
  assert.deepEqual(f.created.map(t => W.pageId(t.url)), [1,2,3,4,5].map(id));
  assert.ok(f.jobs().every(j => j.attempts === 1));
});

test('065 startup batches all queued generating bookmarks by capacity without touching completed/archive/history', async () => {
  const f = fixture({ count: 8 }); await f.service.recover(); for (let n = 1; n <= 7; n++) await f.close(n);
  f.values.sessionBookmarks.bookmarks.find(b => b.id === id(6)).replyState.phase = 'complete';
  f.values.sessionBookmarks.bookmarks.find(b => b.id === id(7)).archivedAt = 123;
  await f.service.startup(); assert.equal(f.created.length, 2);
  await f.service.tick(); await f.service.tick();
  assert.deepEqual(f.created.map(t => W.pageId(t.url)), [1,2,3,4,5].map(id)); assert.equal(f.maximum(), 1);
  assert.ok(f.tabs.has(8)); assert.equal(f.probes.length, 5);
});

test('065 an empty queue avoids repository reads, DOM collection and repeated storage writes', async () => {
  const f = fixture({ open: false }); let reads = 0;
  const dispatch = f.repository.dispatch; f.repository.dispatch = (...a) => { reads++; return dispatch(...a); };
  await f.service.recover(); const writes = f.writes.length;
  await f.service.startup(); await f.service.tick(); await f.service.reconcile();
  assert.equal(reads, 0); assert.equal(f.probes.length, 0); assert.equal(f.created.length, 0); assert.equal(f.writes.length, writes);
});

test('065 old schema one jobs and tab leases migrate safely to schema two without resetting deadlines', async () => {
  const f = fixture({ open: false, stored: { [W.KEY]: { schema: 1, jobs: [{ id: id(1), dueAt: 1180000, revision: 1 }],
    leases: [{ id: id(1), tabId: 100, windowId: 1, marker: '#workbench-refresh-closed-legacy' }] } } });
  f.tabs.set(100, { id: 100, windowId: 1, url: chat(1) + '#workbench-refresh-closed-legacy', active: false });
  await f.service.recover(); assert.deepEqual(f.closed, [100]); assert.equal(f.closedWindows.length, 0);
  assert.equal(f.values[W.KEY].schema, 2); assert.equal(f.jobs()[0].dueAt, 1180000);
});

test('065 activation of a background collector is takeover even in an unfocused normal window',async()=>{
 const f=fixture();await f.service.recover();await f.close();f.browser.tabs.sendMessage=async tabId=>{assert.equal(f.tabs.get(tabId).active,false);f.tabs.get(tabId).active=true;await f.service.tabActivated(tabId);return {};};f.advance();await f.service.tick();assert.equal(f.closed.length,0);assert.equal(f.jobs().length,0);assert.ok(f.tabs.has(100));
});

test('065 normal-window recovery never requests minimization or a popup',async()=>{
 const f=fixture();await f.service.recover();await f.close();f.browser.windows.create=async()=>assert.fail('no popup');f.browser.windows.update=async()=>assert.fail('no minimization');f.advance();await f.service.tick();assert.equal(f.probes.length,1);assert.deepEqual(f.closed,[100]);assert.equal(f.windows.size,1);
});

test('065 startup checks query restored real tabs again after background-tab preparation before loading a duplicate', async () => {
  const f = fixture(); await f.service.recover(); await f.close(); const create = f.browser.tabs.create;
  f.browser.tabs.create = async data => {
    const w = await create(data);
    f.tabs.set(20, { id: 20, windowId: 1, url: chat(1), status: 'loading' }); return w;
  };
  await f.service.startup(); assert.equal(f.probes.length, 0); assert.ok(f.created.every(t => t.url.startsWith('about:blank')));
  assert.deepEqual(f.closed,[100]); assert.equal(f.closedWindows.length,0); assert.ok(f.tabs.has(20));
});

test('065 recovered minimized popup leases ignore tab.active and close only the owned single-tab popup', async () => {
  const marker = '#workbench-refresh-closed-recover';
  for (const mode of ['owned', 'restored', 'other-tab', 'moved', 'wrong-marker']) {
    const f = fixture({ open: false, stored: { [W.KEY]: { schema: 2,
      jobs: [{ id: id(1), revision: 1, dueAt: 1180000 }], leases: [{ id: id(1), kind: 'popup', ready: true, tabId: 100, windowId: 1000, marker }] } } });
    f.windows.set(1000, { id: 1000, type: 'popup', state: mode === 'restored' ? 'normal' : 'minimized', focused: false });
    f.tabs.set(100, { id: 100, windowId: mode === 'moved' ? 1 : 1000, url: chat(1) + (mode === 'wrong-marker' ? '' : marker), active: true });
    if (mode === 'other-tab') f.tabs.set(101, { id: 101, windowId: 1000, url: 'https://example.com', active: false });
    await f.service.recover(); assert.equal(f.closedWindows.length, mode === 'owned' ? 1 : 0);
    if (mode === 'other-tab') assert.ok(f.tabs.has(101));
    if (mode === 'wrong-marker') assert.equal(f.values[W.KEY].leases.length, 1);
  }
});

test('065 closing a checker window is logged, reentry never enqueues its temporary tab and no duplicate is started', async () => {
  const f = fixture(); await f.service.recover(); await f.close();
  f.browser.tabs.sendMessage = async tabId => {
    const windowId = f.tabs.get(tabId).windowId;
    f.tabs.delete(tabId); f.windows.delete(windowId);
    await f.service.windowRemoved(windowId); await f.service.tabRemoved(tabId); return {};
  };
  f.advance(); await Promise.all([f.service.tick(), f.service.tick()]);
  assert.equal(f.created.length, 1); assert.equal(f.jobs().length, 1); assert.equal(f.jobs()[0].attempts, 1);
  assert.ok(f.history().some(h => h.reason === 'check-window-closed')); assert.equal(f.closedWindows.length, 0);
});

test('065 background tab activation latches takeover even if deselected again before cleanup',async()=>{
 const f=fixture();await f.service.recover();await f.close();f.browser.tabs.sendMessage=async tabId=>{f.tabs.get(tabId).active=true;const claim=f.service.tabActivated(tabId);f.tabs.get(tabId).active=false;await claim;return {};};f.advance();await f.service.tick();assert.equal(f.closed.length,0);assert.equal(f.jobs().length,0);f.restart();await f.service.recover();assert.ok(f.tabs.has(100));
});

test('065 sleep interruption cleans the prior owned popup lease before retrying and never overlaps', async () => {
  const f = fixture(); await f.service.recover(); await f.close();
  f.browser.tabs.remove = async () => { throw Error('sleep interruption'); };
  f.advance(); await f.service.tick(); assert.equal(f.values[W.KEY].leases.length, 1);
  f.advance(3600000); f.restart(); await f.service.recover(); await f.service.tick();
  assert.equal(f.created.length, 1, 'unresolved cleanup blocks creation after worker loss and sleep');
  assert.equal(f.values[W.KEY].leases.length, 1);
});

test('065 a first window racing the no-window response still resumes catchup immediately', async () => {
  const f = fixture(); await f.service.recover(); await f.close();
  let deliver, queried;
  const queryStarted = new Promise(resolve => { queried = resolve; });
  const getAll = f.browser.windows.getAll;
  f.browser.windows.getAll = () => { queried(); return new Promise(resolve => { deliver = resolve; }); };
  const starting = f.service.startup(); await queryStarted;
  const windowArrived = f.service.windowCreated({ id: 1, type: 'normal' });
  f.browser.windows.getAll = getAll; deliver([]);
  await Promise.all([starting, windowArrived]); assert.equal(f.created.length, 1); assert.equal(f.jobs()[0].attempts, 1);
});

test('065 a concurrent overdue alarm cannot bypass the startup restore grace window', async () => {
  const f = fixture({ startupRestoreMs: 30 }); await f.service.recover(); await f.close(); f.advance();
  const starting = f.service.startup(), alarm = f.service.tick();
  await new Promise(resolve => setTimeout(resolve, 7));
  assert.equal(f.created.length, 0);
  await f.open(1, 23); await Promise.all([starting, alarm]); assert.equal(f.created.length, 0);
});

test('065 trusted takeover arriving during cleanup is observed before owned tab removal',async()=>{
 const f=fixture();await f.service.recover();await f.close();const query=f.browser.tabs.query,send=f.browser.tabs.sendMessage;let collecting=false,claimed=false;f.browser.tabs.sendMessage=async(...a)=>{const r=await send(...a);collecting=true;return r;};f.browser.tabs.query=async()=>{const result=await query();if(collecting&&!claimed){claimed=true;void f.service.adopt(100);}return result;};f.advance();await f.service.tick();assert.equal(claimed,true);assert.equal(f.closed.length,0);assert.ok(f.tabs.has(100));
});

test('065 a failed blank cleanup occupies capacity without creating additional background tabs',async()=>{
 const f=fixture();await f.service.recover();await f.close();const create=f.browser.tabs.create;f.browser.tabs.create=async o=>{const t=await create(o);f.tabs.get(0).active=false;return t;};f.browser.tabs.remove=async()=>{throw Error('close failed');};f.advance();await f.service.tick();f.advance();await f.service.tick();assert.equal(f.created.length,1);assert.equal(f.probes.length,0);assert.equal(f.closedWindows.length,0);assert.ok(f.created[0].url.startsWith('about:blank'));assert.equal(f.values[W.KEY].leases.length,1);
});

test('065 a user tab added after the cleanup snapshot survives owned-tab removal',async()=>{
 const f=fixture();await f.service.recover();await f.close();const query=f.browser.tabs.query,send=f.browser.tabs.sendMessage;let collecting=false,inserted=false;f.browser.tabs.sendMessage=async(...a)=>{const r=await send(...a);collecting=true;return r;};f.browser.tabs.query=async()=>{const result=await query();if(collecting&&!inserted){inserted=true;f.tabs.set(50,{id:50,windowId:1,url:'https://example.org',active:false});}return result;};f.advance();await f.service.tick();assert.equal(inserted,true);assert.ok(f.tabs.has(50));assert.deepEqual(f.closed,[100]);assert.equal(f.closedWindows.length,0);assert.ok(f.windows.has(1));
});

test('065 persisted startup timestamps remain bounded after clock rollback or damaged future dates', async () => {
  const f = fixture({open:false,stored:{[W.KEY]:{schema:2,
    jobs:[{id:id(1),dueAt:1,revision:1}],startup:{pending:true,readyAt:2000000000000,maxAt:2000000010000}}}});
  const started = Date.now(); await f.service.tick();
  assert.ok(Date.now()-started<500); assert.equal(f.created.length,1); assert.equal(f.values[W.KEY].startup,null);
});

test('067 manual full refresh enqueues confirmed generating sessions after temporary tabs close',async()=>{
  const f=fixture({count:2,open:false});await f.service.recover();
  const details=[{id:id(1),kind:'chatgpt',result:'success',verification:'verified-dom',
    storageVerified:true,observation:{phase:'generating'}},
    {id:id(2),kind:'chatgpt',result:'success',verification:'verified-dom',
    storageVerified:true,observation:{phase:'complete'}}];
  const initial=structuredClone(f.values.sessionBookmarksRefresh);
  const one=await f.service.continueAfterManual({details});
  assert.equal(one.scheduled,1);assert.deepEqual(f.jobs().map(j=>j.id),[id(1)]);
  assert.equal(f.jobs()[0].dueAt,f.now()+W.INTERVAL);
  assert.equal(f.alarms.get(W.ALARM).when,f.now()+W.INTERVAL);
  assert.ok(f.history().some(h=>h.reason==='manual-refresh-generating'));
  assert.deepEqual(f.values.sessionBookmarksRefresh,initial);
  const again=await f.service.continueAfterManual({details});
  assert.equal(again.scheduled,0);assert.equal(f.jobs().length,1);
  await f.open(1,23);
  const reopened=await f.service.continueAfterManual({details});
  assert.equal(reopened.scheduled,0);assert.equal(f.jobs().length,0);
});

test('067 manual refresh ignores unknown, unverified, archived, and completed records',async()=>{
  const f=fixture({open:false});await f.service.recover();
  for(const changes of [{result:'skipped'},{verification:'saved-unverified'},
    {storageVerified:false},{observation:{phase:'complete'}},{kind:'dots'},
    {id:id(9)}]){
    const detail={id:id(1),kind:'chatgpt',result:'success',verification:'verified-dom',
      storageVerified:true,observation:{phase:'generating'},...changes};
    assert.equal((await f.service.continueAfterManual({details:[detail]})).scheduled,0);
  }
  assert.deepEqual(f.jobs(),[]);
});
test('migration of an old overdue catch-up journal defers navigation before any alarm or startup event',async()=>{
 const f=fixture({open:false,stored:{[W.KEY]:{schema:2,jobs:[{id:id(1),dueAt:1,revision:1}],startup:{pending:true,readyAt:1,maxAt:2}}},serviceOptions:{preserveStartupDeadline:true}});
 await Promise.all([f.service.recover(),f.service.tick(),f.service.startup()]);
 assert.equal(f.created.length,0);assert.equal(f.jobs()[0].dueAt,f.now()+180000);assert.equal(f.values[W.KEY].policy,'pending-3m');
 f.restart();await f.service.recover();assert.equal(f.jobs()[0].dueAt,f.now()+180000);
});

test('pending-only startup defers overdue jobs by three minutes and shared open claims prevent duplicate closed network checks',async()=>{
 const C=require('../refresh-cadence.js');
 const f=fixture({serviceOptions:{preserveStartupDeadline:true}});
 await f.service.recover();await f.close();f.advance(360000);f.restart();await f.service.startup();
 assert.equal(f.created.length,0);assert.equal(f.jobs()[0].dueAt,f.now()+180000);
 const cadence=C.createStore(f.browser.storage.local,f.now);f.advance(180000);
 await cadence.claim(id(1),'opened');
 const service=W.createService({browser:f.browser,repository:f.repository,now:f.now,timeoutMs:45,pollMs:2,claim:cadence.claim,preserveStartupDeadline:true});
 await service.recover();await service.tick();assert.equal(f.created.length,0);assert.equal(f.jobs()[0].dueAt,f.now()+180000);
 f.advance();await service.tick();assert.equal(f.created.length,1);assert.equal(f.closed.length,1);
});

// Open unreadable sessions use the same owned popup lifecycle, retaining source identity.
test('0.4.26 frozen source schedules one owned recovery and complete stops without touching source', async () => {
 const f=fixture();f.tabs.get(1).frozen=true;await f.service.recover();
 const source={tabId:1,url:chat(1),windowId:1,documentId:'source-doc',routeEpoch:1,revision:1,reason:'frozen'};
 assert.equal(typeof f.service.requestRecovery,'function');
 await f.service.requestRecovery(source);await f.service.requestRecovery(source);
 assert.equal(f.jobs().length,1);assert.equal(f.jobs()[0].mode,'opened-recovery');
 const original=structuredClone(f.tabs.get(1)),send=f.browser.tabs.sendMessage;
 f.browser.tabs.sendMessage=async(...args)=>{await f.complete();return send(...args);};
 f.advance();await f.service.tick();
 assert.equal(f.created.length,1);assert.deepEqual(f.tabs.get(1),original);assert.deepEqual(f.jobs(),[]);
 const confirmed=await f.service.confirmations();assert.equal(confirmed[0].confirmed.phase,'complete');
 assert.equal(confirmed[0].sourceTabId,1);f.advance();await f.service.tick();assert.equal(f.created.length,1);
});

const recoverySource=f=>({tabId:1,url:chat(1),windowId:1,documentId:'source-doc',routeEpoch:1,revision:f.values.sessionBookmarks.bookmarks[0].replyState.revision,reason:'frozen'});
test('0.4.26 opened job and source survive restart, discarded also collects, permission ends polling',async()=>{
 for(const kind of ['frozen','discarded']){
  const f=fixture();f.tabs.get(1)[kind]=true;await f.service.recover();
  await f.service.requestRecovery({...recoverySource(f),reason:kind});f.restart();await f.service.recover();
  assert.equal(f.jobs()[0].mode,'opened-recovery');assert.equal(f.jobs()[0].source.tabId,1);
  const send=f.browser.tabs.sendMessage;f.browser.tabs.sendMessage=async(...args)=>{
   Object.assign(f.values.sessionBookmarks.bookmarks[0].replyState,{author:'tool',phase:'awaiting_permission',revision:2});return send(...args);
  };
  f.advance();await f.service.tick();assert.equal(f.created.length,1);assert.deepEqual(f.jobs(),[]);
  assert.equal((await f.service.confirmations())[0].confirmed.phase,'awaiting_permission');
 }
});
test('0.4.26 original resume, selection, route, duplicate reopening and newer revision cancel opened collector',async()=>{
 for(const kind of ['resume','selected','route','duplicate','revision']){
  const f=fixture();f.tabs.get(1).frozen=true;await f.service.recover();await f.service.requestRecovery(recoverySource(f));
  if(kind==='resume')f.tabs.get(1).frozen=false;
  if(kind==='selected')f.tabs.get(1).active=true;
  if(kind==='route')f.tabs.get(1).url=chat(2);
  if(kind==='duplicate')await f.open(1,20);
  if(kind==='revision')f.values.sessionBookmarks.bookmarks[0].replyState.revision++;
  f.advance();await f.service.tick();assert.equal(f.created.length,0,kind);assert.deepEqual(f.jobs(),[],kind);
 }
});
test('0.4.26 repair success avoids owned loading and opened claims do not compete with queued checks',async()=>{
 const claims=[],f=fixture({serviceOptions:{repairSource:async()=>true,claim:async(id,source)=>{claims.push(source);return {allowed:true};}}});
 f.tabs.get(1).frozen=true;await f.service.recover();await f.service.requestRecovery(recoverySource(f));
 assert.equal(await f.service.isRecoveryPending(id(1)),true);f.advance();await f.service.tick();
 assert.deepEqual(claims,['opened-recovery']);assert.equal(f.created.length,0);assert.deepEqual(f.jobs(),[]);
});
test('0.4.26 source activation during last popup guard prevents navigation without removing source',async()=>{
 const f=fixture();f.tabs.get(1).frozen=true;await f.service.recover();await f.service.requestRecovery(recoverySource(f));
 const get=f.browser.tabs.get,updates=[],update=f.browser.tabs.update;
 f.browser.tabs.get=async tabId=>{const t=await get(tabId);if(tabId>=100){f.tabs.get(1).active=true;void f.service.tabActivated(1);}return t;};
 f.browser.tabs.update=async(...a)=>{updates.push(a);return update(...a);};
 f.advance();await f.service.tick();assert.deepEqual(updates,[]);assert.ok(f.tabs.has(1));
});
test('0.4.26 temporary observation rejects changed source revision before repository write without deadlock',async()=>{
 const f=fixture();f.tabs.get(1).frozen=true;await f.service.recover();await f.service.requestRecovery(recoverySource(f));
 const send=f.browser.tabs.sendMessage;let rejected=false;
 f.browser.tabs.sendMessage=async(tabId,message)=>{
  const b=f.values.sessionBookmarks.bookmarks[0];b.replyState={...b.replyState,author:'user',phase:'complete',revision:2,messageId:'new-user'};
  await assert.rejects(f.repository.dispatch('reply-observe',{id:b.id,author:'assistant',phase:'complete',messageId:'answer-1',userMessageId:'user-1',observedAt:f.now(),baseRevision:2},undefined,
   ()=>f.service.authorizeObservation(tabId,b.id)),/opened-check-stale/);rejected=true;return send(tabId,message);
 };
 f.advance();await f.service.tick();assert.equal(rejected,true);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.author,'user');
 assert.deepEqual(await f.service.confirmations(),[]);
});
test('0.4.26 source close converts opened recovery to last-tab-closed tracking',async()=>{
 const f=fixture();f.tabs.get(1).frozen=true;await f.service.recover();await f.service.requestRecovery(recoverySource(f));
 await f.close();assert.equal(f.jobs().length,1);assert.equal(f.jobs()[0].source,undefined);
 f.advance();await f.service.tick();assert.equal(f.created.length,1);assert.equal(f.jobs().length,1);
});
test('0.4.26 failed cleanup occupies capacity and temporary confirmation invalidates on new source evidence',async()=>{
 const f=fixture();f.tabs.get(1).frozen=true;await f.service.recover();await f.service.requestRecovery(recoverySource(f));
 const send=f.browser.tabs.sendMessage;f.browser.tabs.sendMessage=async(...args)=>{await f.complete();return send(...args);};
 const remove=f.browser.tabs.remove;f.browser.tabs.remove=async()=>{throw Error('busy');};
 f.advance();await f.service.tick();assert.equal(f.created.length,1);assert.equal(f.values[W.KEY].leases.length,1);
 assert.equal((await f.service.confirmations()).length,1);f.advance();await f.service.tick();assert.equal(f.created.length,1);
 await f.service.cancelSource(1);assert.deepEqual(await f.service.confirmations(),[]);
 f.browser.tabs.remove=remove;await f.service.tick();assert.equal(f.values[W.KEY].leases.length,0);
});

test('0.4.26 existing frozen duplicates share one owned check; a new duplicate cancels',async()=>{
 const f=fixture();await f.open(1,20);f.tabs.get(1).frozen=true;f.tabs.get(20).frozen=true;
 await f.service.recover();assert.equal(await f.service.requestRecovery(recoverySource(f)),true);
 assert.equal(f.jobs()[0].source.peers.length,1);f.advance();await f.service.tick();assert.equal(f.created.length,1);
 assert.equal(f.tabs.get(1).frozen,true);assert.equal(f.tabs.get(20).frozen,true);
 await f.open(1,21);f.advance();await f.service.tick();assert.equal(f.created.length,1);
});

test('0.4.26 source movement during final write authorization rejects the old temporary reply',async()=>{
 const f=fixture();f.tabs.get(1).frozen=true;await f.service.recover();await f.service.requestRecovery(recoverySource(f));
 const get=f.browser.windows.get;let authorizations=0,moved=false,rejected=false;
 f.browser.tabs.sendMessage=async(tabId,message)=>{
  const b=f.values.sessionBookmarks.bookmarks[0],r=b.replyState;
  f.browser.windows.get=async(...args)=>{
   const value=await get(...args);
   if(args[0]===1&&authorizations===2&&!moved){moved=true;f.tabs.get(1).windowId=9;void f.service.adopt(1,'tab-moved');}
   return value;
  };
  try{await f.repository.dispatch('reply-observe',{id:b.id,author:'assistant',phase:'complete',messageId:r.messageId,userMessageId:r.userMessageId,userMessageIds:[r.userMessageId],observedAt:f.now(),baseRevision:r.revision},undefined,
   ()=>{authorizations++;return f.service.authorizeObservation(tabId,b.id);});}
  catch{rejected=true;}
  return {};
 };
 f.advance();await f.service.tick();assert.equal(moved,true);assert.equal(rejected,true);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,1);
});
test('0.4.26 worker restore converts an opened job whose source vanished without a close event',async()=>{
 const f=fixture();f.tabs.get(1).frozen=true;await f.service.recover();await f.service.requestRecovery(recoverySource(f));
 const due=f.jobs()[0].dueAt;f.tabs.delete(1);f.restart();await f.service.recover();
 assert.equal(f.jobs().length,1);assert.equal(f.jobs()[0].source,undefined);assert.equal(f.jobs()[0].dueAt,due);
 f.advance();await f.service.tick();assert.equal(f.created.length,1);assert.equal(f.jobs().length,1);
});

test('0.4.26 pending source re-report after temporary write keeps completion; genuine new turn revokes it',async()=>{
 let health=null;const f=fixture({serviceOptions:{sourceHealth:async()=>health}});await f.service.recover();
 const baseline={...f.values.sessionBookmarks.bookmarks[0].replyState};
 await f.service.requestRecovery({...recoverySource(f),reason:'confirmation-pending'});
 const send=f.browser.tabs.sendMessage;
 f.browser.tabs.sendMessage=async(tabId,message)=>{
  await f.complete();const confirmed=f.values.sessionBookmarks.bookmarks[0].replyState;
  await f.service.observed(tabId,id(1),{current:confirmed});
  health={status:'checking',documentId:'source-doc',routeEpoch:1,checkedAt:f.now(),invalidation:{revision:confirmed.revision,observed:baseline}};
  await f.service.sourceChanged(1,baseline,{documentId:'source-doc',routeEpoch:1});
  // A stale reply-observe that the repository rejects has the same captured baseline.
  await f.service.sourceChanged(1,baseline);return send(tabId,message);
 };
 f.advance();await f.service.tick();assert.equal(f.history().at(-1).verified,true);
 assert.equal((await f.service.confirmations())[0].confirmed.phase,'complete');assert.deepEqual(f.jobs(),[]);
 await f.service.sourceChanged(1,{author:'user',phase:'complete',messageId:'new-user',userMessageId:'new-user'},{documentId:'source-doc',routeEpoch:1});
 assert.deepEqual(await f.service.confirmations(),[]);
});
test('0.4.26 reopening in the final blank-tab callback synchronously blocks navigation',async()=>{
 const f=fixture();f.tabs.get(1).frozen=true;await f.service.recover();await f.service.requestRecovery(recoverySource(f));
 const get=f.browser.tabs.get,update=f.browser.tabs.update,updates=[];let fired=false;
 f.browser.tabs.update=async(...a)=>{updates.push(a);return update(...a);};
 f.browser.tabs.get=async tabId=>{const t=await get(tabId);if(tabId>=100&&!fired){fired=true;const other={id:20,url:chat(1),windowId:1,active:true,status:'complete'};f.tabs.set(20,other);void f.service.tabSeen(other);}return t;};
 f.advance();await f.service.tick();assert.equal(fired,true);assert.deepEqual(updates,[]);assert.ok(f.tabs.has(20));
});
