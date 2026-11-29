'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const { contentFixture, fixture, chat, uuid } = require('./chatgpt-fixture.cjs');
const old = '08880000-c0de-4000-8000-000000000008';
const current = '08880000-c0de-4000-8000-000000000009';
const id = M.normalizeURL(chat(1)).id;
function baseline(turn = old) {
  const state = M.addBookmark(M.emptyState(), { url: chat(1), title: 'fixture' });
  state.bookmarks[0].replyState = { author: 'user', phase: 'complete', messageId: `work-${turn}-user`,
    userMessageId: `work-${turn}-user`, observedAt: 1000, revision: 12 };
  return state;
}
function observation(turn = current) {
  return { id, author: 'assistant', phase: 'complete', messageId: `work-${turn}-assistant`,
    userMessageId: `work-${turn}-user`, userMessageIds: [`work-${turn}-user`], precedingMessageIds: [],
    observedAt: 2000, baseRevision: 12, completedTurn: { route: id, turnId: turn } };
}
test('045 explicit predecessor advances diagnostic user revision 12; UUID pairing alone does not', () => {
  assert.equal(M.observeReply(baseline(),observation()).bookmarks[0].replyState.revision,12);
  const next = M.observeReply(baseline(), {...observation(),userMessageIds:[`work-${old}-user`,`work-${current}-user`]}).bookmarks[0].replyState;
  assert.equal(next.author, 'assistant'); assert.equal(next.revision, 13);
  assert.ok(next.retiredMessageIds.includes(`work-${old}-user`));
});
for (const [name, change] of [
  ['old timestamp', { observedAt: 999 }], ['equal timestamp', { observedAt: 1000 }],
  ['old revision', { baseRevision: 11 }], ['future revision', { baseRevision: 13 }],
  ['missing proof', { completedTurn: undefined }], ['wrong route', { completedTurn: { route: 'chatgpt:other', turnId: current } }],
  ['unpaired assistant', { messageId: `work-${old}-assistant` }], ['missing visible user', { userMessageIds: [] }],
  ['no explicit completion', { phase: 'unknown' }]
]) test(`045 virtualized migration rejects ${name}`, () => {
  const state = baseline(); assert.equal(M.observeReply(state, { ...observation(), ...change }), state);
});
test('045 retired turn cannot replay with a fresh timestamp and current revision', () => {
  const state = M.observeReply(baseline(), {...observation(),userMessageIds:[`work-${old}-user`,`work-${current}-user`]});
  assert.equal(state.bookmarks[0].replyState.revision,13);
  assert.equal(M.observeReply(state, { ...observation(old), observedAt: 3000, baseRevision: 13 }), state);
});
test('045 production content/background/storage/panel recover a completed visible pair with its actual predecessor', async () => {
  const state = baseline(uuid(1));
  const f = await contentFixture({ initial: { sessionBookmarks: state }, beforeStart(g) { g.work(1,{assistant:false}); g.work(2); g.composer('next'); } });
  const panel = await f.mountPanel();
  for (let i = 0; i < 10; i++) await f.advance(100);
  assert.equal(f.bookmark(1).replyState.author, 'assistant');
  assert.equal(f.bookmark(1).replyState.revision, 13);
  assert.equal(panel.querySelector('.reply-marker')?.textContent, '!');
  const sent = f.calls.find(c => c.action === 'reply-observe');
  assert.deepEqual(sent.observation.completedTurn, { route: id, turnId: uuid(2) });
  f.work(3, { assistant: false }); await f.mutate();
  assert.equal(panel.querySelector('.reply-marker'), null);
  f.work(2); await f.mutate();
  for (let i = 0; i < 10; i++) await f.advance(100);
  assert.equal(panel.querySelector('.reply-marker'), null, 'retired completed turn does not restore red');
});

test('045 completion proof requires visible user and assistant in the same explicitly completed DOM turn', () => {
  const g = fixture(); const turn = g.work(2);
  const proof = () => { const entries = g.D.messages(g.document); return g.D.completedTurnEvidence(entries, g.D.reply(g.document, entries)); };
  assert.equal(proof().turnId, uuid(2));
  turn.heading.remove(); assert.equal(proof(), null);
  turn.content.append(turn.heading); turn.turn.setAttribute('data-talvt-turn-state', 'unknown');
  assert.equal(proof(), null);
});

for (const spa of [false, true]) test(`045 delayed virtualized pair recovers saved user after ${spa ? 'SPA navigation' : 'document startup'}`, async () => {
  const f = await contentFixture({ route: chat(spa ? 2 : 1), initial: { sessionBookmarks: baseline(uuid(1)) } });
  const panel = await f.mountPanel();
  for (let i = 0; i < 10; i++) await f.advance(100);
  if (spa) await f.navigate(chat(1));
  f.work(1,{assistant:false});f.work(2); await f.mutate();
  for (let i = 0; i < 10; i++) await f.advance(100);
  assert.equal(panel.querySelector('.reply-marker')?.textContent, '!');
  const previous = structuredClone(f.bookmark(1).replyState);
  const response = await f.chrome.runtime.sendMessage({ channel: 'session-bookmarks-reply', action: 'reply-observe', id,
    observation: { ...observation(uuid(3)), observedAt: f.now(), baseRevision: 12 } });
  assert.equal(response.accepted, false);
  assert.deepEqual(f.bookmark(1).replyState, previous, 'old tab cannot rebase an unseen completed pair');
});

test('045 already running collector replaces the entire old user DOM with a completed pair', async () => {
  let oldTurn,composer;
  const f = await contentFixture({ initial: { sessionBookmarks: baseline(uuid(1)) }, beforeStart(g) {
    oldTurn = g.work(1, { assistant: false });composer=g.composer('从启用后统计就可以了');
  } });
  const panel = await f.mountPanel();
  for (let i = 0; i < 10; i++) await f.advance(100);
  await f.dispatch('click',composer.send);oldTurn.outer.remove(); f.work(2);composer.input.textContent=''; await f.mutate();
  for (let i = 0; i < 10; i++) await f.advance(100);
  assert.equal(panel.querySelector('.reply-marker')?.textContent, '!');
  assert.equal(f.bookmark(1).replyState.revision, 13);
});
