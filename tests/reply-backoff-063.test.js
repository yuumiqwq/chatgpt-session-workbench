'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../model.js');
const { contentFixture, chat } = require('./chatgpt-fixture.cjs');

async function running(kind = 'work', phase = 'in_progress') {
  let turn;
  const fixture = await contentFixture({ initial: { sessionBookmarks: model.addBookmark(model.emptyState(), { url: chat(1), title: '063 backoff' }) },
    beforeStart(adapter) {
      if (kind === 'work') turn = adapter.work(1, { phase, assistant: false, agent: true });
      else { adapter.standard(1); turn = adapter.standard(2, { author: 'assistant', phase }); }
    } });
  await fixture.elapse(1000);
  return { ...fixture, turn, finish() { (turn.turn || turn.message).setAttribute(turn.turn ? 'data-talvt-turn-state' : 'data-message-status', 'complete'); } };
}
function measure(fixture) {
  const counts = { signals: 0, scans: 0, fingerprints: 0, replies: 0, documentQueries: [], tailQueries: [] };
  for (const [key, counter] of Object.entries({ replySignal: 'signals', messages: 'scans', replyFingerprint: 'fingerprints', reply: 'replies' })) {
    const original = fixture.D[key];
    if (!original) continue;
    fixture.D[key] = (...args) => { counts[counter]++; if (counter === 'replies' && !fixture.D.replySignal) counts.signals++; return original(...args); };
  }
  const query = fixture.document.querySelectorAll;
  fixture.document.querySelectorAll = selector => { counts.documentQueries.push(selector); return query(selector); };
  const tail = fixture.turn.turn || fixture.turn.article, local = tail.querySelectorAll.bind(tail);
  tail.querySelectorAll = selector => { counts.tailQueries.push(selector); return local(selector); };
  return counts;
}

for (const kind of ['work', 'standard']) test(`063 ${kind}: half-hour/hour generation uses sparse cached signals without text or transcript reads`, async testCase => {
  const fixture = await running(kind), counts = measure(fixture);
  await fixture.elapse(1800000);
  const halfHour = counts.signals;
  assert.ok(halfHour > 0 && halfHour <= 32, `half-hour probes: ${halfHour}`);
  assert.equal(model.awaitingReply(fixture.bookmark(1)), false);
  await fixture.elapse(1800000);
  assert.ok(counts.signals <= 62, `hour probes: ${counts.signals}`);
  assert.equal(counts.scans, 0);
  assert.equal(counts.fingerprints, 0);
  assert.equal(counts.replies, 0);
  assert.equal(counts.documentQueries.length, 0, 'explicit generation needs no document queries');
  assert.equal(counts.tailQueries.length, 0, 'explicit generation needs no descendant queries');
  assert.equal(model.awaitingReply(fixture.bookmark(1)), false);
  testCase.diagnostic(JSON.stringify({ kind, halfHour, hour: counts.signals, scans: counts.scans, fingerprints: counts.fingerprints }));
  fixture.finish(); await fixture.elapse(60500);
  assert.equal(model.awaitingReply(fixture.bookmark(1)), true, 'lost final event recovers within the capped interval plus quiet time');
  const settled = counts.signals;
  await fixture.elapse(3600000); assert.equal(counts.signals, settled, 'completion cancels the watchdog');
});

test('063 active stream content events retain the existing watchdog deadlines', async () => {
  const fixture = await running(), delays = [], timeout = fixture.context.setTimeout;
  fixture.context.setTimeout = (handler, delay) => { if (delay >= 10000) delays.push(delay); return timeout(handler, delay); };
  for (let second = 0; second < 120; second++) {
    fixture.turn.body.textContent = `stream ${second}`;
    await fixture.mutate(); await fixture.elapse(900);
    assert.equal(model.awaitingReply(fixture.bookmark(1)), false);
  }
  assert.deepEqual(delays, [30000, 60000, 60000], 'text-only events neither restart the first deadline nor reset backoff');
  fixture.finish(); await fixture.attribute('data-talvt-turn-state'); await fixture.elapse(400);
  assert.equal(model.awaitingReply(fixture.bookmark(1)), true, 'real completion events bypass backoff');
});

test('063 completion missed just after a maximum-backoff probe recovers within 60 seconds plus quiet time', async testCase => {
  const fixture = await running(); await fixture.elapse(99201);
  let completedAt;
  const set = fixture.chrome.storage.local.set, finishedAt = fixture.now();
  fixture.chrome.storage.local.set = async data => {
    if (data.sessionBookmarks?.bookmarks[0].replyState?.phase === 'complete') completedAt = fixture.now();
    return set(data);
  };
  fixture.finish(); await fixture.elapse(59000);
  assert.equal(model.awaitingReply(fixture.bookmark(1)), false);
  await fixture.elapse(1500);
  assert.equal(model.awaitingReply(fixture.bookmark(1)), true);
  assert.ok(completedAt - finishedAt <= 60500);
  testCase.diagnostic(JSON.stringify({ worstWindowCompletionMs: completedAt - finishedAt }));
});

for (const event of ['focus', 'pageshow', 'visibilitychange']) test(`063 ${event}: restoration immediately samples completion during maximum backoff`, async () => {
  const fixture = await running(); await fixture.elapse(105000);
  fixture.finish();
  if (event === 'visibilitychange') {
    fixture.document.hidden = false; await fixture.dispatch(event, fixture.document.documentElement);
  } else await fixture.emitWindow(event, { persisted: true });
  await fixture.elapse(500);
  assert.equal(model.awaitingReply(fixture.bookmark(1)), true);
});

test('063 static unknown stops after bounded hydration and restarts on meaningful DOM evidence or activation', async testCase => {
  const fixture = await running('work', 'pending'), counts = measure(fixture);
  await fixture.elapse(3600000);
  assert.ok(counts.scans <= 5, `unknown hydration scans: ${counts.scans}`);
  assert.ok(counts.replies <= 5, `unknown signal reads: ${counts.replies}`);
  assert.equal(model.awaitingReply(fixture.bookmark(1)), false);
  const scans = counts.scans;
  const signals = counts.signals, replies = counts.replies;
  await fixture.elapse(3600000); assert.equal(counts.scans, scans);
  assert.equal(counts.signals, signals); assert.equal(counts.replies, replies);
  testCase.diagnostic(JSON.stringify({ unknownHydrationReadsAfterSetup: scans, additionalHourReads: counts.scans - scans }));
  await fixture.emitWindow('focus'); await fixture.elapse(1000);
  assert.ok(counts.scans > scans, 'activation reopens the hydration budget');
  fixture.turn.turn.setAttribute('data-talvt-turn-state', 'in_progress');
  await fixture.attribute('data-talvt-turn-state');
  assert.equal(fixture.bookmark(1).replyState.phase, 'generating');
  fixture.finish(); await fixture.attribute('data-talvt-turn-state'); await fixture.elapse(400);
  assert.equal(model.awaitingReply(fixture.bookmark(1)), true);
});

test('063 composer activity probes stay sparse without scanning global streaming nodes or reply text', async () => {
  const fixture = await running('standard'), counts = measure(fixture);
  fixture.chrome.tabs.get=async()=>({id:1,url:chat(1),active:true,windowId:1});
  fixture.chrome.windows={get:async()=>({focused:true})};
  const stop = fixture.node('button', { 'data-testid': 'stop-button' }, '', fixture.composer('').form);
  await fixture.mutate(); await fixture.elapse(1000);
  fixture.turn.message.removeAttribute('data-message-status');
  await fixture.mutate();await fixture.elapse(1000);
  for (const key of ['signals', 'scans', 'fingerprints', 'replies']) counts[key] = 0;
  counts.documentQueries.length = 0; counts.tailQueries.length = 0;
  await fixture.elapse(1800000);
  assert.ok(counts.signals <= 32, JSON.stringify({signals:counts.signals,scans:counts.scans,fingerprints:counts.fingerprints,replies:counts.replies}));
  assert.ok(counts.scans <= 32); assert.equal(counts.fingerprints, 0); assert.ok(counts.replies <= 32);
  assert.ok(counts.documentQueries.every(selector => !selector.includes('data-is-streaming')));
  // Activity checks may inspect permission buttons within this turn. They may
  // not expand that check to every control on the page.
  assert.ok(counts.documentQueries.every(selector => !/(?:^|,)\s*(?:button|\[role="button"\])(?:\s*,|$)/.test(selector)));
  assert.equal(model.awaitingReply(fixture.bookmark(1)), false);
  stop.remove();fixture.finish(); await fixture.elapse(60500);
  assert.equal(model.awaitingReply(fixture.bookmark(1)), true, 'lost stop-removal event still completes after the quiet window');
});

test('063 ten independent generating tabs keep hour-long fallback work linear and sparse', async testCase => {
  const tabs = await Promise.all(Array.from({ length: 10 }, () => running()));
  const counts = tabs.map(measure);
  await Promise.all(tabs.map(fixture => fixture.elapse(3600000)));
  assert.ok(counts.every(count => count.signals > 0 && count.signals <= 62));
  assert.equal(counts.reduce((sum, count) => sum + count.scans + count.fingerprints, 0), 0);
  assert.ok(tabs.every(fixture => !model.awaitingReply(fixture.bookmark(1))));
  testCase.diagnostic(JSON.stringify({ tabs: tabs.length, hourSignals: counts.reduce((sum, count) => sum + count.signals, 0) }));
});
