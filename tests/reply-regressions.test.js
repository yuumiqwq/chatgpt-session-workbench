'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const { contentFixture, chat } = require('./chatgpt-fixture.cjs');
const { standardPeer, workDriver } = require('./marker-peer-fixture.cjs');
const observations = f => f.calls.filter(call => call.action === 'reply-observe');
async function tick(f, count = 6) { for (let i = 0; i < count; i++) await f.advance(100); }

for (const clearedComposer of [false, true]) test(`hydrated sent user recovers rejected empty-node observation, cleared submit=${clearedComposer}`, async () => {
  let turn, composer;
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '合成收藏' }) },
    beforeStart(g) { turn = g.work(1); composer = g.composer('中文\n第二行'); } });
  await tick(f);
  const panel = await f.mountPanel();
  await f.dispatch('keydown', composer.input, { key: 'Enter', isComposing: true });
  await f.advance(); assert.equal(M.awaitingReply(f.bookmark(1)), true);
  await f.dispatch('click', composer.send);
  if (clearedComposer) {
    composer.input.textContent = '';
    await f.dispatch('submit', composer.input.parentElement, { submitter: composer.send });
  }
  turn.outer.remove();
  const next = f.work(2, { text: '', assistant: false, phase: 'in_progress', controls: false });
  await f.mutate(); await tick(f, 2);
  assert.equal(M.awaitingReply(f.bookmark(1)), true, 'empty placeholder alone is not a successful text send');
  next.body.textContent = '中文\n第二行'; await f.mutate();
  assert.equal(M.awaitingReply(f.bookmark(1)), false, 'hydrated new user clears within one event batch');
  assert.equal(panel.querySelector('.reply-marker'), null);
  f.document.body.append(turn.outer); await f.mutate(); await tick(f);
  assert.equal(M.awaitingReply(f.bookmark(1)), false, 'retained old completed turn cannot restore red');
});

test('attachment-only send waits for visible attachment confirmation and preserves its predecessor across repeated submit', async () => {
  let turn, composer;
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '合成收藏' }) },
    beforeStart(g) { turn = g.work(1); composer = g.composer('失败的文字发送'); } });
  await tick(f); await f.dispatch('click', composer.send); await tick(f, 4);
  composer.input.textContent = ''; await f.dispatch('click', composer.send);
  turn.outer.remove(); const next = f.work(2, { text: '', assistant: false, controls: false });
  await f.mutate(); await tick(f, 4);
  await f.dispatch('submit', composer.form, { submitter: composer.send });
  assert.equal(M.awaitingReply(f.bookmark(1)), true, 'empty placeholder and repeated submit are insufficient');
  const image = f.node('img', { alt: '合成附件' }, '', next.wrapper);
  image.hidden = true; await f.mutate(); assert.equal(M.awaitingReply(f.bookmark(1)), true);
  image.hidden = false; await f.mutate(); assert.equal(M.awaitingReply(f.bookmark(1)), false);
});

test('Work agent completion without an assistant heading shows red; a confirmed send clears it after virtualization', async () => {
  let turn, composer;
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '客服工作台扩展' }) },
    beforeStart(g) {
      turn = g.work(1, { assistant: false, agent: true, phase: 'in_progress' });
      composer = g.composer('继续');
    } });
  await tick(f, 3);
  const panel = await f.mountPanel();
  assert.equal(f.bookmark(1).replyState.phase, 'generating');
  turn.turn.setAttribute('data-talvt-turn-state', 'complete');
  await f.mutate(); await tick(f, 4);
  assert.equal(M.awaitingReply(f.bookmark(1)), true);
  assert.equal(panel.querySelector('.reply-marker')?.textContent, '!');
  assert.ok(panel.querySelector('.bookmark.tab-active'), 'yellow active highlight and red reply marker coexist');
  const completed = structuredClone(f.bookmark(1).replyState);
  await f.dispatch('click', composer.send); await f.advance();
  assert.deepEqual(f.bookmark(1).replyState, completed, 'a click without a new user message keeps the marker');
  turn.outer.remove(); // The real transcript only mounts a moving window of turns.
  f.work(2, { text: '继续', assistant: false, phase: 'in_progress' });
  await f.mutate();
  assert.equal(f.bookmark(1).replyState.author, 'user');
  assert.equal(M.awaitingReply(f.bookmark(1)), false);
  assert.equal(panel.querySelector('.reply-marker'), null);
  const writes = f.writes.length;
  await tick(f); await f.mutate();
  assert.equal(f.writes.length, writes, 'unchanged DOM does not write again');
});

test('completed Work assistant h4 reaches persisted reply state and clears after a sent user replaces the mounted history', async () => {
  let turn, composer;
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '客服工作台扩展' }) },
    beforeStart(g) { turn = g.work(1, { agent: true }); composer = g.composer('下一条'); } });
  await tick(f, 6); assert.equal(M.awaitingReply(f.bookmark(1)), true);
  await f.dispatch('keydown', composer.input, { key: 'Enter' });
  turn.outer.remove(); f.work(2, { text: '下一条', assistant: false, phase: 'in_progress' }); await f.mutate();
  assert.equal(M.awaitingReply(f.bookmark(1)), false);
});

test('failed send followed by unrelated virtualized history does not clear a completed reply', async () => {
  let turn, composer;
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '合成收藏' }) },
    beforeStart(g) { turn = g.work(1); composer = g.composer('待发送正文'); } });
  await tick(f, 6);
  const completed = structuredClone(f.bookmark(1).replyState);
  await f.dispatch('click', composer.send);
  turn.outer.remove(); f.work(2, { text: '未见过的历史正文', assistant: false }); await f.mutate();
  assert.deepEqual(f.bookmark(1).replyState, completed);
  f.work(3, { text: '待发送正文', assistant: false }); await f.mutate();
  assert.equal(M.awaitingReply(f.bookmark(1)), false);
});
async function clearedWork() {
  let turn;
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '合成收藏' }) },
    beforeStart(g) { turn = g.work(1, { phase: 'in_progress' }); } });
  await tick(f, 3);
  const card = f.node('div', {}, '', turn.content);
  f.node('button', {}, '允许一次', card); f.node('button', {}, '拒绝', card);
  await f.mutate(); assert.equal(f.bookmark(1).replyState.phase, 'awaiting_permission');
  card.remove(); turn.turn.setAttribute('data-talvt-turn-state', 'pending');
  await f.mutate(); assert.equal(f.bookmark(1).replyState.phase, 'unknown');
  return workDriver({ ...f, turn }, turn);
}

test('REGRESSION: reload directly at a real completion after permission clear restores the red marker', async () => {
  const previous = await clearedWork();
  const f = await contentFixture({ initial: structuredClone(previous.values), startedAt: previous.now() + 1,
    beforeStart(g) { g.work(1, { phase: 'complete' }); } });
  await f.advance(1000); await tick(f);
  const sent = observations(f).filter(call => call.observation.phase === 'complete');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].observation.baseRevision, previous.bookmark(1).replyState.revision);
  assert.equal(sent[0].observation.prior, undefined);
  assert.equal(sent[0].observation.initialBaseline.revision, previous.bookmark(1).replyState.revision);
  await f.mutate(); await tick(f);
  assert.equal(observations(f).filter(call => call.observation.phase === 'complete').length, 1);
  assert.equal(f.bookmark(1).replyState.phase, 'complete');
});

test('REGRESSION: same document can resume permission-cleared turn under a new assistant message ID', async () => {
  let assistant;
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '合成收藏' }) },
    beforeStart(g) { g.standard(1); assistant = g.standard(2, { author: 'assistant', phase: 'in_progress' }); } });
  await tick(f, 3);
  const card = f.node('div', {}, '', assistant.article);
  f.node('button', {}, 'Allow once', card); f.node('button', {}, 'Deny', card);
  await f.mutate(); assert.equal(f.bookmark(1).replyState.phase, 'awaiting_permission');
  card.remove(); assistant.message.removeAttribute('data-message-status');
  await f.mutate(); assert.equal(f.bookmark(1).replyState.phase, 'unknown');
  f.standard(3, { author: 'assistant', phase: 'in_progress' });
  await f.mutate(); await tick(f);
  const sent = observations(f).filter(call => call.observation.messageId === 'message-3');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].observation.prior.phase, 'unknown');
  assert.equal(sent[0].observation.baseRevision, 3);
  assert.equal(f.bookmark(1).replyState.phase, 'generating');
});

test('REGRESSION: observer can synchronize a different assistant message ID on the same user after another tab moves the baseline', async () => {
  let assistant;
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '合成收藏' }) },
    beforeStart(g) { g.standard(1); assistant = g.standard(2, { author: 'assistant', phase: 'in_progress' }); } });
  await tick(f, 3);
  const peer = await standardPeer(f);
  await peer.phase('complete', 3); await peer.copyTo(f);
  assert.equal(f.bookmark(1).replyState.revision, 2);
  await tick(f, 2);
  assistant.message.setAttribute('data-message-status', 'complete');
  f.standard(3, { author: 'assistant', phase: 'complete' });
  f.standard(4, { author: 'assistant', phase: 'complete' });
  await f.mutate(); await tick(f);
  const sent = observations(f).filter(call => call.observation.messageId === 'message-4');
  assert.equal(sent.length, 2); assert.deepEqual(sent.map(c=>c.observation.baseRevision),[1,2]);
  assert.ok(sent.every(c=>c.observation.prior.revision===1),'rechecking revision does not invent a witnessed prior');
  assert.equal(f.bookmark(1).replyState.messageId, 'message-4');
  assert.equal(f.bookmark(1).replyState.phase, 'complete');
});

test('fresh baseline resumes a completed new assistant ID after a cleared tool message', async () => {
  let tool;
  const previous = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '合成收藏' }) },
    beforeStart(g) {
      g.standard(1); tool = g.standard(2, { author: 'tool' });
      const card = g.node('div', {}, '', tool.article);
      g.node('button', {}, 'Allow once', card); g.node('button', {}, 'Deny', card);
      tool.card = card;
    } });
  await tick(previous, 3); assert.equal(previous.bookmark(1).replyState.phase, 'awaiting_permission');
  tool.card.remove(); await previous.mutate(); assert.equal(previous.bookmark(1).replyState.phase, 'unknown');
  const f = await contentFixture({ initial: structuredClone(previous.values), startedAt: previous.now() + 1,
    beforeStart(g) { g.standard(1); g.standard(2, { author: 'tool' }); g.standard(3, { author: 'assistant', phase: 'complete' }); } });
  await tick(f, 7);
  assert.equal(f.bookmark(1).replyState.phase, 'complete'); assert.equal(f.bookmark(1).replyState.messageId, 'message-3');
  assert.deepEqual(observations(f).at(-1).observation.precedingMessageIds, ['message-2']);
  assert.deepEqual(Object.keys(f.bookmark(1).replyState).sort(), ['author', 'marker', 'messageId', 'observedAt', 'phase', 'retiredMessageIds', 'revision', 'userMessageId']);
});

test('a document older than the cleared version cannot acquire a fresh baseline during its first delayed read', async () => {
  const previous = await clearedWork();
  const f = await contentFixture({ initial: structuredClone(previous.values), beforeStart(g) { g.work(1, { phase: 'complete' }); } });
  await f.advance(1000); await tick(f);
  assert.equal(f.bookmark(1).replyState.phase, 'unknown');
  assert.equal(observations(f).filter(call => call.observation.phase === 'complete').length, 1);
  assert.equal(observations(f).at(-1).observation.initialBaseline, undefined);
  for (let i = 0; i < 4; i++) await f.mutate();
  assert.equal(observations(f).filter(call => call.observation.phase === 'complete').length, 1);
});

test('initial unknown baseline does not resurrect an old permission card and may still recover the later completion', async () => {
  const previous = await clearedWork(); let turn, card;
  const f = await contentFixture({ initial: structuredClone(previous.values), startedAt: previous.now() + 1,
    beforeStart(g) {
      turn = g.work(1, { phase: 'pending' }); card = g.node('div', {}, '', turn.content);
      g.node('button', {}, '允许一次', card); g.node('button', {}, '拒绝', card);
    } });
  await tick(f, 5); assert.equal(f.bookmark(1).replyState.phase, 'unknown');
  assert.equal(M.awaitingPermission(f.bookmark(1)), false);
  card.remove(); turn.turn.setAttribute('data-talvt-turn-state', 'complete');
  await f.mutate(); await tick(f, 5);
  assert.equal(f.bookmark(1).replyState.phase, 'complete');
});

test('a fresh document baseline never upgrades itself after another permission and clear cycle', async () => {
  const previous = await clearedWork();
  const peer = previous; // Keep the collector that actually witnessed the cleared approval.
  const f = await contentFixture({ initial: structuredClone(previous.values), startedAt: previous.now() + 1,
    beforeStart(g) { g.work(1, { phase: 'complete' }); } });
  await tick(f, 2); // Initial read is complete, while the local completion still awaits stability.
  const baseline = f.bookmark(1).replyState;
  for (const phase of ['generating', 'awaiting_permission', 'unknown']) await peer.phase(phase);
  await peer.copyTo(f);
  await tick(f, 6); assert.equal(f.bookmark(1).replyState.phase, 'unknown');
  assert.equal(f.bookmark(1).replyState.revision, baseline.revision + 3);
  const completion = observations(f).find(call => call.observation.phase === 'complete');
  assert.equal(completion.observation.initialBaseline.revision, baseline.revision);
  assert.equal(completion.observation.baseRevision, baseline.revision);
});

test('same-user predecessor evidence does not let an old tab skip an unseen permission revision', async () => {
  let assistant;
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '合成收藏' }) },
    beforeStart(g) { g.standard(1); assistant = g.standard(2, { author: 'assistant', phase: 'in_progress' }); } });
  await tick(f, 3);
  const peer = await standardPeer(f);
  await peer.phase('awaiting_permission', 3); await peer.copyTo(f);
  assert.equal(f.bookmark(1).replyState.revision, 2, 'permission competition must actually be persisted');
  assistant.message.setAttribute('data-message-status', 'complete');
  f.standard(3, { author: 'assistant' }); f.standard(4, { author: 'assistant', phase: 'complete' });
  await f.mutate(); await tick(f, 6);
  assert.equal(f.bookmark(1).replyState.phase, 'awaiting_permission');
  const completion = observations(f).filter(call => call.observation.messageId === 'message-4');
  assert.equal(completion.length, 1); assert.equal(completion[0].observation.baseRevision, 1);
  assert.deepEqual(completion[0].observation.precedingMessageIds, ['message-2', 'message-3']);
  await peer.phase('generating'); await peer.phase('complete', 4); await peer.copyTo(f);
  assert.equal(f.bookmark(1).replyState.messageId, 'message-4');
  assert.equal(f.bookmark(1).replyState.phase, 'complete', 'the collector witnessing permission can complete the successor');
});

test('an older standard assistant that was not the initial tail cannot attach itself to a later user after DOM reorder', async () => {
  let old;
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '合成收藏' }) },
    beforeStart(g) {
      g.standard(1); old = g.standard(2, { author: 'assistant', phase: 'complete' });
      g.standard(3, { author: 'assistant', phase: 'complete' });
    } });
  await tick(f, 7); assert.equal(M.awaitingReply(f.bookmark(1)), true);
  f.standard(4); await f.mutate(); assert.equal(f.bookmark(1).replyState.author, 'user');
  f.document.body.append(old.article); await f.mutate(); await tick(f, 6);
  assert.equal(f.bookmark(1).replyState.author, 'user');
  assert.equal(M.awaitingReply(f.bookmark(1)), false);
});

test('assistant identity can acquire its user after partial history hydration', async () => {
  let assistant;
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '合成收藏' }) },
    beforeStart(g) { assistant = g.standard(2, { author: 'assistant', phase: 'in_progress' }); } });
  await tick(f, 3); assert.equal(f.bookmark(1).replyState.userMessageId, null);
  const user = f.standard(1); f.document.body.insertBefore(user.article, assistant.article);
  assistant.message.setAttribute('data-message-status', 'complete'); await f.mutate(); await tick(f, 6);
  assert.equal(f.bookmark(1).replyState.phase, 'complete');
  assert.equal(f.bookmark(1).replyState.userMessageId, 'message-1');
});
