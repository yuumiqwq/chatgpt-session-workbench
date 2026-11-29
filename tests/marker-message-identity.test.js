'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,uuid,contentFixture,chat}=require('./chatgpt-fixture.cjs'),M=require('../model.js');
const real='30f1328f-f9ca-4306-9c51-c1017e84bf11';
for(const value of [real,JSON.stringify([real])])test('Work unique search message ID preserves real and synthetic identity '+value,()=>{
 const f=fixture();f.work(1);const entry=f.D.messages(f.document).at(-1);entry.body.setAttribute('data-chatgpt-search-message-ids',value);
 const actual=f.D.messages(f.document).at(-1);assert.equal(actual.realId,real);assert.equal(actual.id,actual.syntheticId);assert.equal(actual.syntheticId,`work-${uuid(1)}-assistant`);assert.equal(actual.identity,'search-message-id');
});
for(const value of ['',JSON.stringify([real,uuid(2)]),real+' '+uuid(2),'fallback-turn-1',JSON.stringify({id:real})])test('ambiguous/missing search IDs do not choose an arbitrary identity '+value,()=>{
 const f=fixture();f.work(1);const e=f.D.messages(f.document).at(-1);e.body.setAttribute('data-chatgpt-search-message-ids',value);assert.equal(f.D.messages(f.document).at(-1).id,`work-${uuid(1)}-assistant`);
});
test('unique search unit key is a message identity only when its explicit role agrees',()=>{
 const f=fixture();f.work(1);const e=f.D.messages(f.document).at(-1);e.body.setAttribute('data-chatgpt-search-unit-key',real+':0:assistant');assert.equal(f.D.messages(f.document).at(-1).realId,real);
 e.body.setAttribute('data-chatgpt-search-unit-key',real+':0:user');assert.equal(f.D.messages(f.document).at(-1).realId,undefined);
});
test('collector binds activity to real assistant identity and keeps historical Work association stable',async()=>{
 const f=await contentFixture({initial:{sessionBookmarks:M.addBookmark(M.emptyState(),{url:chat(1),title:'IDs'})},beforeStart(g){g.work(1,{phase:'in_progress'});g.D.messages(g.document).at(-1).body.setAttribute('data-chatgpt-search-message-ids',real);const c=g.composer('');g.node('button',{'data-testid':'stop-button'},'Stop',c.form);g.context.chrome.tabs.get=async()=>({id:1,url:chat(1),active:true,windowId:1});g.context.chrome.windows={get:async()=>({focused:true})};}});
 for(let i=0;i<6;i++)await f.advance(100);assert.equal(f.bookmark(1).activity.messageId,real);assert.equal(f.bookmark(1).replyState.userMessageId,`work-${uuid(1)}-user`);
});

for (const change of ['removed', 'added', 'replaced', 'different turn']) {
 test(`a bound Work completion with its saved predecessor unmounted and its assistant ID ${change}`, async () => {
  const initial = M.addBookmark(M.emptyState(), {url:chat(1), title:'Work completion'});
  const saved = {author:'assistant', phase:'complete', messageId:`work-${uuid(1)}-assistant`,
   userMessageId:`work-${uuid(1)}-user`, revision:2, observedAt:100};
  initial.bookmarks[0].replyState = saved;
  let previous, composer, hidden = false;
  const f = await contentFixture({initial:{sessionBookmarks:initial}, contentTimerDelay:()=>hidden?60000:0, beforeStart(g) {
   previous = g.work(1, {controls:false});
   composer = g.composer();
   g.context.chrome.tabs.get = async () => ({id:1, url:chat(1), active:!hidden, windowId:1});
   g.context.chrome.windows = {get:async()=>({focused:true})};
  }});
  const settle = async () => { for (let i=0; i<18; i++) await f.advance(100); };
  await settle();
  const panel = await f.mountPanel();
  const stop = f.node('button', {'aria-label':'停止'}, '', composer.form);
  await f.mutate();
  await settle();
  assert.equal(f.bookmark(1).activity.messageId, undefined);

  previous.outer.remove();
  const turn = f.work(2, {phase:'in_progress', controls:false});
  let assistant = f.D.messages(f.document).at(-1).body;
  if (change !== 'added') assistant.setAttribute('data-chatgpt-search-message-ids', real);
  await f.mutate();
  await settle();
  const active = f.bookmark(1).activity;
  assert.equal(active.phase, 'running');
  assert.equal(active.messageId, change==='added' ? `work-${uuid(2)}-assistant` : real);
  assert.deepEqual(f.bookmark(1).replyState, saved);
  assert.equal(panel.querySelector('.reply-marker'), null);

  hidden = f.document.hidden = true;
  f.document.visibilityState = 'hidden';
  if (change === 'added') assistant.setAttribute('data-chatgpt-search-message-ids', real);
  if (change === 'replaced') assistant.setAttribute('data-chatgpt-search-message-ids', uuid(90));
  if (change === 'removed' || change === 'different turn') assistant.removeAttribute('data-chatgpt-search-message-ids');
  turn.turn.setAttribute('data-talvt-turn-state', 'complete');
  if (change === 'different turn') {
   turn.outer.remove();
   f.work(3, {controls:false});
  }
  stop.hidden = true;
  await f.mutate();
  await settle();

  const completed = change==='removed' || change==='added';
  const current = f.bookmark(1);
  assert.equal(current.activity.instance, active.instance);
  assert.equal(current.activity.messageId, active.messageId);
  assert.equal(current.activity.phase, completed ? 'complete' : 'unresolved');
  assert.equal(panel.querySelector('.reply-marker')?.textContent, completed ? '!' : undefined);
 });
}

test('task-042 historical user sample prefers UUID over fallback-turn unit key',()=>{
 const f=fixture();f.work(1,{assistant:false});const e=f.D.messages(f.document).at(-1);e.body.setAttribute('data-chatgpt-search-message-ids','db162484-7394-4f24-901a-573235b97612');e.body.setAttribute('data-chatgpt-search-unit-key','fallback-turn-5:0:user');const actual=f.D.messages(f.document).at(-1);assert.equal(actual.realId,'db162484-7394-4f24-901a-573235b97612');e.body.removeAttribute('data-chatgpt-search-message-ids');assert.notEqual(f.D.messages(f.document).at(-1).realId,'fallback-turn-5');
});
