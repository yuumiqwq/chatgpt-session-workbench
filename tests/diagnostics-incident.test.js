'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../diagnostics.js');
const version = require('../manifest.json').version;
const { contentFixture, chat } = require('./chatgpt-fixture.cjs');
const M = require('../model.js');
const { flush } = require('./dom-fixture.cjs');
const now = Date.parse('2026-10-20T05:00:00Z');
const id = n => M.normalizeURL(chat(n)).id;
const entry = (n, result = 'success', reason = 'rescanned') => ({ id: id(n), kind: 'chatgpt', result, reason });
const journal = details => ({ schema: 1, status: 'complete', startedAt: now - 2000, completedAt: now - 1000, details });
async function collect(value, options = {}) {
  let reads = 0;
  const forbidden = new Proxy({}, { get() { assert.fail('copy must only read the journal'); } });
  const before = structuredClone(value);
  const report = await D.collectIncident({ browser: { runtime: { getManifest: () => ({ version }) },
    storage: { local: { async get(key) { assert.equal(key, 'sessionBookmarksRefresh'); reads++; return { [key]: value }; },
      set() { assert.fail('copy must not write'); } } }, tabs: forbidden }, repository: forbidden, codexStatus: forbidden,
    now: () => now, ...options });
  assert.equal(reads, 1); assert.deepEqual(value, before);
  return report;
}

test('expected Dots manual-only skips retain their identities without becoming anomalies', async () => {
  for (const kind of [undefined, 'dots']) {
    const report = await collect(journal([entry(1), { id: 'dots:home', kind, result: 'skipped', reason: 'manual-only' }]));
    assert.equal(report.status, 'no-anomalies');
    assert.deepEqual(report.summary, { total: 2, success: 1, failed: 0, skipped: 1 });
    assert.deepEqual(report.details, []);
    assert.deepEqual(report.expectedSkips, [{ id: 'dots:home', reason: 'manual-only' }]);
  }
});

test('expected skips cannot crowd out failures or hide non-Dots and cleanup anomalies', async () => {
  const skips = Array.from({ length: 200 }, (_, i) => ({ id: 'dots:d' + i, result: 'skipped', reason: 'manual-only' }));
  const anomalies = [entry(1, 'failed', 'initialization-timeout'), entry(2, 'skipped', 'assistant-not-hydrated'),
    entry(3, 'skipped', 'manual-only'), { ...skips[0], cleanup: 'failed' },
    { ...skips[0], collectionResult: 'skipped', collectionReason: 'state-conflict' },
    { ...skips[0], reason: 'no-data' }, { ...skips[0], kind: 'chatgpt' }];
  const report = await collect(journal([...skips, ...anomalies]));
  assert.equal(report.status, 'anomalies');
  assert.equal(report.details.length, anomalies.length);
  assert.equal(report.details[0].reason, 'initialization-timeout');
  assert.equal(report.details[1].reason, 'assistant-not-hydrated');
  assert.equal(report.expectedSkips.length + report.omittedExpectedSkips, 200);
  assert.ok(report.expectedSkips.length <= 20);
  assert.equal(D.refresh(journal(anomalies)).details[1].reason, 'assistant-not-hydrated');
  assert.ok(JSON.stringify(report, null, 2).length <= D.INCIDENT_MAX_LENGTH);
});

test('061 incident includes only anomalous journal rows and Dots skips, without private content', async () => {
  const failed = { ...entry(2, 'failed', 'initialization-timeout'), receiver: 'timeout-or-error', cleanup: 'closed', elapsedMs: 20100,
    timeline: [{ atMs: 1, stage: 'hydration' }, { atMs: 5, stage: 'observing', text: 'PRIVATE' }],
    observation: { stage: 'observing', reason: `${version}:no-valid-tail`, text: 'PRIVATE' }, title: 'PRIVATE', url: 'PRIVATE', stack: 'PRIVATE' };
  const report = await collect(journal([entry(1), failed, { id: 'dots:home', kind: 'dots', result: 'skipped', reason: 'dots-binding-unverified' }]));
  assert.equal(report.version, version); assert.equal(report.status, 'anomalies');
  assert.equal(report.eventAt, now - 1000); assert.equal(report.stale, false);
  assert.deepEqual(report.summary, { total: 3, success: 1, failed: 1, skipped: 1 });
  assert.deepEqual(report.details.map(d => d.id), [id(2), 'dots:home']);
  assert.equal(report.details[0].receiver, 'timeout-or-error'); assert.equal(report.details[0].cleanup, 'closed');
  assert.equal(report.details[0].elapsedMs, 20100); assert.equal(report.details[1].reason, 'dots-binding-unverified');
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE|bookmarks|codex|title|url|text|stack/);
});

test('061 incident filters nested successful pages and bounds long history, stages and serialized size', async () => {
  const details = Array.from({ length: 3000 }, (_, n) => ({ ...entry(n),
    pages: [entry(n), { ...entry(n, 'failed', 'no-data'), timeline: Array.from({ length: 100 }, (_, atMs) => ({ atMs, stage: 'observing' })) }] }));
  const report = await collect(journal(details));
  assert.equal(report.details.length, D.INCIDENT_LIMIT);
  assert.equal(report.omittedDetails, 3000 - D.INCIDENT_LIMIT);
  assert.ok(report.details.every(d => d.result === 'failed' && d.stages.length <= 3));
  assert.ok(JSON.stringify(report, null, 2).length <= D.INCIDENT_MAX_LENGTH);
  assert.equal(report.summary.success, 3000);
});

test('061 incident preserves failed source evidence even if fallback succeeded and rejects raw reasons', async () => {
  const report = await collect(journal([{ ...entry(1), source: { result: 'skipped', reason: 'receiver-version-mismatch', originalTabId: 42 },
    pages: [entry(2), { ...entry(3, 'skipped', 'PRIVATE'), receiver: 'PRIVATE', cleanup: 'PRIVATE', observation: { stage: 'PRIVATE' } }] }]));
  assert.equal(report.details.length, 2); assert.equal(report.details[0].id, id(1));
  assert.equal(report.details[0].originalTabId, 42); assert.equal(report.details[1].reason, null);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE/);
});

test('refresh reasons and nested attempt scopes explain counters without erasing valid cancellation codes',async()=>{
  const record=journal([{...entry(1,'skipped','receipt-invalidated'),documentRestarts:1,
    source:{result:'skipped',reason:'source-changed'},pages:[{result:'skipped',reason:'document-changed'}],
    timeline:[{atMs:10,stage:'document-restarted'}]}]);
  const report=await collect(record);
  assert.deepEqual(report.summary,{total:1,success:0,failed:0,skipped:1});
  assert.deepEqual(report.details.map(d=>[d.scope,d.depth,d.reason]),[
    ['target',0,'receipt-invalidated'],['source',1,'source-changed'],['page',1,'document-changed']]);
  assert.equal(report.details[0].documentRestarts,1);assert.equal(report.details[0].stages[0].stage,'document-restarted');
  const refresh=D.refresh(record);assert.equal(refresh.details[0].reason,'receipt-invalidated');
  assert.equal(refresh.details[0].source.reason,'source-changed');assert.equal(refresh.details[0].documentRestarts,1);
});

test('061 latest successful refresh does not resurrect an old failure; stale timestamps stay explicit', async () => {
  const report = await collect({ ...journal([entry(1)]), startedAt: now - 86400000, completedAt: now - 86399000, recoveredAt: now });
  assert.equal(report.status, 'no-anomalies'); assert.equal(report.message, '最近一次刷新无异常');
  assert.equal(report.stale, true); assert.equal(report.eventAt, now - 86399000); assert.deepEqual(report.details, []);
  const stale = await collect({ ...journal([entry(2, 'failed', 'no-data')]), completedAt: now - D.INCIDENT_STALE_MS - 1 });
  assert.equal(stale.stale, true); assert.ok(stale.ageMs > D.INCIDENT_STALE_MS);
  const running = await collect({ ...journal([entry(1, 'pending', 'queued')]), status: 'running', completedAt: null });
  assert.equal(running.status, 'in-progress'); assert.notEqual(running.message, '最近一次刷新无异常');
});

test('061 missing, malformed, unavailable and untimed journals are distinguished without page probes', async () => {
  for (const value of [undefined, null, {}, { schema: 99 }, { schema: 1, status: 'complete', details: {} }]) {
    const report = await collect(value); assert.equal(report.status, 'no-record'); assert.equal(report.message, '无可用记录');
  }
  const unavailable = await D.collectIncident({ browser: { runtime: {}, storage: { local: { get: async () => { throw Error('PRIVATE'); } } } } });
  assert.equal(unavailable.status, 'unavailable'); assert.doesNotMatch(JSON.stringify(unavailable), /PRIVATE/);
  const untimed = await collect({ ...journal([entry(1, 'failed', 'no-data')]), startedAt: null, completedAt: null });
  assert.equal(untimed.eventAt, null); assert.equal(untimed.stale, true);
});

test('061 cleanup failures keep the original collection outcome and bound adversarial metadata', async () => {
  const details = Array.from({ length: 80 }, () => ({ id: 'chatgpt:' + 'x'.repeat(128), result: 'failed', reason: 'temporary-close-failed',
    collectionResult: 'skipped', collectionReason: 'receiver-unavailable-or-unsafe-reload', cleanup: 'failed', receiver: 'timeout-or-error',
    originalTabId: Number.MAX_SAFE_INTEGER, createdTabId: Number.MAX_SAFE_INTEGER, elapsedMs: Number.MAX_SAFE_INTEGER,
    timeline: Array.from({ length: 100 }, () => ({ atMs: Number.MAX_SAFE_INTEGER, stage: 'awaiting_permission' })) }));
  const report = await collect(journal(details));
  assert.equal(report.details[0].collectionReason, 'receiver-unavailable-or-unsafe-reload');
  assert.equal(report.details.length + report.omittedDetails, 80);
  assert.ok(JSON.stringify(report, null, 2).length <= D.INCIDENT_MAX_LENGTH);
  const unavailable = await D.collectIncident({ browser: { runtime: {}, storage: { local: { get: () => new Promise(() => {}) } } }, timeoutMs: 5 });
  assert.equal(unavailable.status, 'unavailable');
});

test('production copy action includes current state plus the saved incident without storage writes or page mutations', async () => {
  const f = await contentFixture({ initial: { sessionBookmarksRefresh: journal([entry(1, 'failed', 'no-data')]) } });
  let copied;
  const panel = await f.mountPanel({ clipboard: { async writeText(value) { copied = value; } } });
  await flush();
  const before = structuredClone(f.values), writes = f.writes.length;
  let queries = 0;
  f.chrome.tabs.query = async () => { queries++; return []; };
  const forbidden = () => assert.fail('copy attempted an unavailable page');
  f.chrome.tabs.get = forbidden; f.chrome.tabs.sendMessage = forbidden;
  let keys = [];
  f.chrome.storage.local.get = async key => { keys.push(key); return structuredClone(f.values); };
  await panel.getElementById('copy-diagnostics').click(); await flush();
  assert.equal(queries, 1); assert.ok(keys.includes('sessionBookmarksRefresh'));assert.equal(keys.at(-1),'sessionBookmarksOpenTrace');
  assert.ok(keys.some(k=>k==='sessionBookmarksClosedWatch'||Array.isArray(k)&&k.includes('sessionBookmarksClosedWatch')));
  assert.equal(f.writes.length, writes); assert.deepEqual(f.values, before);
  const report = JSON.parse(copied); assert.equal(report.type, 'marker-state');
  assert.equal(report.bookmarkOpen.implementation,'selected-page-v2');assert.deepEqual(report.bookmarkOpen.events,[]);
  assert.equal(report.refreshIncident.details[0].reason, 'no-data'); assert.deepEqual(report.tabs, []);
  assert.equal(panel.getElementById('copy-diagnostics').disabled, false);
});
