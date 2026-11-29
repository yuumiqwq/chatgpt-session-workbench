'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const { contentFixture, fixture, chat, uuid } = require('./chatgpt-fixture.cjs');
const id = M.normalizeURL(chat(1)).id;
function initial() {
  const state = M.addBookmark(M.emptyState(), { url: chat(1), title: 'stream fixture' });
  state.bookmarks[0].replyState = { author: 'assistant', phase: 'complete', revision: 4, observedAt: 100,
    messageId: `work-${uuid(1)}-assistant`, userMessageId: `work-${uuid(1)}-user` };
  return { sessionBookmarks: state };
}
async function tick(f, count = 7) { for (let i = 0; i < count; i++) await f.advance(100); }
function ownedStop(f){const c=f.composer('');f.context.chrome.tabs.get=async()=>({id:1,url:chat(1),active:true,windowId:1});f.context.chrome.windows={get:async()=>({focused:true})};return f.node('button',{'data-testid':'stop-button'},'',c.form);}

for (const missingUser of [false, true]) test(`059 live Work generation replaces saved complete with virtualized user=${missingUser}`, async () => {
  let turn;
  const f=await contentFixture({initial:initial(),beforeStart(g){turn=g.work(1);}});await tick(f);turn.outer.remove();
  turn=f.work(2,{phase:'in_progress',assistant:false,agent:true});if(missingUser)turn.heading.remove();const stop=ownedStop(f);await f.mutate();
  const panel = await f.mountPanel(); await tick(f, 3);
  assert.equal(M.markerState(f.bookmark(1)).reply.phase, 'generating');
  assert.equal(f.bookmark(1).activity.messageId, `work-${uuid(2)}-assistant`);
  assert.deepEqual(f.bookmark(1).replyState,initial().sessionBookmarks.bookmarks[0].replyState);
  assert.equal(panel.querySelector('.reply-marker'), null);
  assert.equal(panel.querySelector('.bookmark-link')?.title, '工作中');
  const writes = f.writes.length; await tick(f, 12); assert.equal(f.writes.length, writes);
  stop.remove();turn.turn.setAttribute('data-talvt-turn-state', 'complete'); await f.mutate();
  assert.equal(panel.querySelector('.reply-marker'), null, 'completion waits for quiet');
  await tick(f, 4);
  assert.equal(f.bookmark(1).activity.phase, 'complete');
  assert.equal(panel.querySelector('.reply-marker')?.textContent, '!');
});

test('059 a rendered display-contents streaming indicator overrides historical completion actions', () => {
  const f = fixture(); f.standard(1); const a = f.standard(2, { author: 'assistant', phase: 'complete' });
  const stream = f.node('div', { 'data-is-streaming': 'true' }, '', a.message);
  stream.style.display = 'contents'; stream.getClientRects = () => [];
  f.node('span', {}, 'stream', stream);
  assert.equal(f.D.reply(f.document).phase, 'generating');
});

test('059 delayed streaming marker cancels completion candidate and later completes without reload', async () => {
  let turn;
  const f = await contentFixture({ initial: initial(), beforeStart(g) { turn = g.work(1); } });
  await tick(f, 1);
  turn.turn.setAttribute('data-talvt-turn-state', 'in_progress'); await f.mutate();
  await tick(f, 1);
  assert.equal(f.bookmark(1).replyState.phase, 'generating');
  await tick(f, 8); assert.equal(M.awaitingReply(f.bookmark(1)), false);
  turn.turn.setAttribute('data-talvt-turn-state', 'complete'); await f.mutate();
  await tick(f, 1); assert.equal(M.awaitingReply(f.bookmark(1)), false);
  await tick(f, 4); assert.equal(M.awaitingReply(f.bookmark(1)), true);
});

test('059 a stale completion from before resumed generation cannot overwrite that generation', () => {
  const state = initial().sessionBookmarks, saved = state.bookmarks[0].replyState;
  const resumed = M.observeReply(state, { id, ...saved, phase: 'generating', observedAt: 200, baseRevision: 4,
    userMessageIds: [saved.userMessageId], prior: saved });
  assert.equal(resumed.bookmarks[0].replyState.phase, 'generating', 'precondition: actual accepted regeneration');
  assert.equal(resumed.bookmarks[0].replyState.revision, 5);
  const delayed = { id, ...saved, observedAt: 300, baseRevision: 4, userMessageIds: [saved.userMessageId], prior: saved };
  assert.equal(M.observeReply(resumed, delayed), resumed);
  const current = resumed.bookmarks[0].replyState;
  const finished = M.observeReply(resumed, { ...delayed, baseRevision: current.revision, prior: current });
  assert.equal(finished.bookmarks[0].replyState.phase, 'complete');
});

for (const [name, overrides] of [
  ['wrong route', { activeTurn: { route: 'chatgpt:other', turnId: uuid(2) } }],
  ['mismatched turn', { activeTurn: { route: id, turnId: uuid(3) } }],
  ['old revision', { baseRevision: 3 }], ['future revision', { baseRevision: 5 }],
  ['old capture', { observedAt: 99 }], ['equal capture', { observedAt: 100 }],
  ['missing proof', { activeTurn: undefined }], ['completion with active proof', { phase: 'complete' }]
]) test(`059 virtualized live-generation evidence rejects ${name}`, () => {
  const state=initial().sessionBookmarks;
  const observed={ id, author:'assistant', phase:'generating', messageId:`work-${uuid(2)}-assistant`,
    userMessageId:`work-${uuid(2)}-user`, userMessageIds:[`work-${uuid(2)}-user`], baseRevision:4,
    observedAt:200, activeTurn:{route:id,turnId:uuid(2)}, ...overrides };
  assert.equal(M.observeReply(state,observed),state);
});

test('059 active proof never restores a retired turn and is not persisted', () => {
  const state=initial().sessionBookmarks;
  state.bookmarks[0].replyState.retiredMessageIds=[`work-${uuid(2)}-user`];
  const observed={id,author:'assistant',phase:'generating',messageId:`work-${uuid(2)}-assistant`,
    userMessageId:`work-${uuid(2)}-user`,userMessageIds:[`work-${uuid(2)}-user`],baseRevision:4,
    observedAt:200,activeTurn:{route:id,turnId:uuid(2)}};
  assert.equal(M.observeReply(state,observed),state);
  delete state.bookmarks[0].replyState.retiredMessageIds;
  const result=M.observeReply(state,{...observed,prior:state.bookmarks[0].replyState});
  assert.equal(result,state,'a historical turn UUID plus a read prior is still insufficient');
  const active=M.reduceSession(state.bookmarks[0],{kind:'activity',phase:'running',instance:'execution',baseRevision:0,baseReplyRevision:4,
    source:{tabId:1,browserDocumentId:'browser',documentId:'doc',routeEpoch:1,sequence:1,current:true},proof:{adapter:'composer-form-v1',route:id,currentControl:true}});
  assert.equal(active.accepted,true);assert.equal(M.markerState(active.current).reply.phase,'generating');assert.deepEqual(active.current.replyState,state.bookmarks[0].replyState);
  assert.equal(JSON.stringify(result).includes('activeTurn'),false);
});

test('059 a resumed busy marker cancels the quiet window after a long token gap', async () => {
  let turn;
  const starting=initial();starting.sessionBookmarks.bookmarks[0].replyState.phase='generating';
  const f=await contentFixture({initial:starting,beforeStart(g){turn=g.work(1,{phase:'in_progress'});}});
  await tick(f,4); await f.advance(5000);
  turn.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();
  await tick(f,1);assert.equal(M.awaitingReply(f.bookmark(1)),false);
  turn.turn.setAttribute('aria-busy','true');await f.mutate();await tick(f,6);
  assert.equal(M.awaitingReply(f.bookmark(1)),false);
  turn.turn.removeAttribute('aria-busy');await f.mutate();await tick(f,4);
  assert.equal(M.awaitingReply(f.bookmark(1)),true);
});

test('059 an already open collector reads a newer saved revision before recording its live virtualized turn', async () => {
  let old;
  const f=await contentFixture({initial:initial(),beforeStart(g){old=g.work(1);}});
  await tick(f,7);
  old.outer.remove(); f.work(2,{phase:'in_progress'});ownedStop(f);
  const updated=structuredClone(f.values.sessionBookmarks);
  updated.bookmarks[0].replyState={...updated.bookmarks[0].replyState,revision:5,observedAt:f.now()-1};
  await f.chrome.storage.local.set({sessionBookmarks:updated});
  await f.mutate();await tick(f,4);
  assert.equal(M.markerState(f.bookmark(1)).reply.phase,'generating');
  assert.equal(f.bookmark(1).replyState.revision,5);assert.equal(f.bookmark(1).activity.baseReplyRevision,5);
  assert.equal(f.bookmark(1).activity.messageId,`work-${uuid(2)}-assistant`);
});
