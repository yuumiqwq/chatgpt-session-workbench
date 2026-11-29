'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../model.js');
const {fixture,contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');

function failOutput(f,turn){
  const heading=turn.turn.querySelector('[data-conversation-role="assistant"]');
  const body=heading.nextElementSibling;
  body.textContent='';
  const renderer=f.node('div',{'data-dil-response':'','data-dil-message-id':uuid(900)},'',body);
  const error=f.node('div',{'data-dil-render-failed':'',role:'status'},'无法加载此回复',renderer);
  f.node('button',{},'重新加载回复',renderer);
  return {body,renderer,error};
}

for(const phase of ['complete','in_progress'])test('a failed final renderer supplies neither running nor completion evidence: '+phase,()=>{
  const f=fixture(),turn=f.work(1,{phase});f.composer('');failOutput(f,turn);
  assert.equal(f.D.reply(f.document).phase,'unknown');
  assert.equal(f.D.executionHead(f.document),null);
  assert.equal(f.D.currentSelection(f.document),null);
  assert.equal(f.D.replyEvidence(f.document).outputUnavailable,true);
});

test('a failed current renderer preserves confirmed history and recovers when the output renders',async()=>{
  const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Renderer failure'});
  state.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:'work-'+uuid(1)+'-assistant',userMessageId:'work-'+uuid(1)+'-user',revision:13,observedAt:1000};
  let turn;
  const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){turn=g.work(1);g.composer('');}});
  await f.elapse(1200);const before=structuredClone(f.bookmark(1).replyState);
  const failed=failOutput(f,turn);turn.turn.setAttribute('data-talvt-turn-state','in_progress');
  await f.mutate();await f.elapse(4000);
  assert.deepEqual(f.bookmark(1).replyState,before);
  const health=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
  assert.equal(health.currentValid,false);
  assert.equal(health.snapshotReason,'reply-render-failed');
  failed.renderer.remove();failed.body.textContent='Recovered final output';turn.turn.setAttribute('data-talvt-turn-state','complete');
  await f.mutate();await f.elapse(1200);
  const recovered=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
  assert.equal(recovered.currentValid,true);
  assert.equal(recovered.replyState.phase,'complete');
});

test('a live execution followed by a renderer error never confirms the error text as a final answer',async()=>{
  let turn,composer,stop;
  const f=await contentFixture({initial:{sessionBookmarks:M.addBookmark(M.emptyState(),{url:chat(1),title:'Failed execution'})},beforeStart(g){
    turn=g.work(1,{phase:'in_progress'});composer=g.composer('');stop=g.node('button',{'aria-label':'停止'},'',composer.form);
  }});
  await f.elapse(1200);failOutput(f,turn);stop.remove();turn.turn.setAttribute('data-talvt-turn-state','complete');
  await f.mutate();await f.elapse(4000);
  assert.notEqual(f.bookmark(1).replyState?.phase,'complete');
  assert.notEqual(f.bookmark(1).activity?.phase,'complete');
  assert.notEqual(M.markerState(f.bookmark(1)).marker,'red');
});

test('quoted, hidden and older renderer failures do not hide a valid current completion',()=>{
  for(const location of ['quoted','hidden','older']){
    const f=fixture(),old=f.work(1),current=f.work(2);f.composer('');
    const body=current.turn.querySelector('[data-conversation-role="assistant"]').nextElementSibling;
    if(location==='older')failOutput(f,old);
    else{
      const wrapper=f.node(location==='quoted'?'blockquote':'div',location==='hidden'?{hidden:''}:{},'',body);
      const renderer=f.node('div',{'data-dil-response':''},'',wrapper);
      f.node('div',{'data-dil-render-failed':''},'无法加载此回复',renderer);
    }
    assert.equal(f.D.reply(f.document).phase,'complete',location);
    assert.equal(f.D.executionHead(f.document).complete,true,location);
    assert.ok(f.D.currentSelection(f.document),location);
  }
});
