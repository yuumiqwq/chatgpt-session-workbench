'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../model.js');
const {contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const {fixture}=require('./chatgpt-fixture.cjs');
for(const surface of ['message','article','descendant'])test('native streaming remains active on the current '+surface,()=>{
 const f=fixture();f.standard(1);const answer=f.standard(2,{author:'assistant',phase:'complete'});
 const node=surface==='message'?answer.message:surface==='article'?answer.article:f.node('div',{},'',answer.body);
 node.setAttribute('class','result-streaming');assert.equal(f.D.reply(f.document).phase,'generating');
 node.classList.remove('result-streaming');assert.equal(f.D.reply(f.document).phase,'complete');
});
async function setup(){
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Completed refresh'});
 state.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:'work-'+uuid(1)+'-assistant',userMessageId:'work-'+uuid(1)+'-user',revision:13,observedAt:1000};
 let turn,composer;
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){turn=g.work(1);composer=g.composer('');
  g.context.chrome.tabs.get=async()=>({id:1,url:chat(1),active:true,windowId:1});g.context.chrome.windows={get:async()=>({focused:true})};}});
 await f.elapse(1200);const panel=await f.mountPanel();await f.elapse(1000);
 return {...f,turn,composer,panel,before:structuredClone(f.bookmark(1).replyState)};
}
for(const signal of ['global-stop','old-turn-streaming','quoted-streaming','disabled-stop','hidden-stop','foreign-form-stop'])test('refresh preserves acknowledged complete r13 with '+signal,async()=>{
 const f=await setup();
 if(signal==='old-turn-streaming'){
  const old=f.work(2,{phase:'in_progress'});f.document.body.insertBefore(old.outer,f.turn.outer);
  f.node('div',{'data-is-streaming':'true'},'',old.content);
 }else if(signal==='quoted-streaming'){
  const quote=f.node('blockquote',{},'',f.turn.content);f.node('div',{'data-is-streaming':'true'},'quoted',quote);
 }else{
  const parent=signal==='foreign-form-stop'?f.node('form'):signal==='global-stop'?f.document.body:f.composer.form;
  const stop=f.node('button',{'aria-label':'停止'},'',parent);
  if(signal==='disabled-stop')stop.disabled=true;
  if(signal==='hidden-stop')stop.hidden=true;
 }
 await f.mutate();await f.elapse(2400);
 const receipt=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'rescan',id:M.normalizeURL(chat(1)).id,requestId:'refresh'});
 assert.deepEqual(f.bookmark(1).replyState,f.before);
 assert.equal(receipt.replyState.phase,'complete');assert.equal(receipt.initialized,true);
 assert.equal(f.panel.querySelector('.reply-marker')?.textContent,'!');
});
test('composer execution hides a historical marker through activity without rewriting the completed message',async()=>{
 const f=await setup(), stop=f.node('button',{'aria-label':'停止'},'',f.composer.form);
 await f.mutate();await f.elapse(1200);
 assert.deepEqual(f.bookmark(1).replyState,f.before);
 assert.equal(f.bookmark(1).activity.phase,'running');
 assert.equal(f.panel.querySelector('.reply-marker'),null);
 // The new execution acquires its own message before completion.
 const next=f.work(3,{phase:'in_progress'});await f.mutate();await f.elapse(1000);
 stop.remove();next.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await f.elapse(1200);
 assert.equal(M.markerState(f.bookmark(1)).marker,'red');
 assert.equal(f.panel.querySelector('.reply-marker')?.textContent,'!');
});
test('an explicitly active same Work message can resume and finish without losing markers',async()=>{
 const f=await setup();f.turn.turn.setAttribute('data-talvt-turn-state','in_progress');await f.mutate();await f.elapse(1200);
 assert.equal(f.bookmark(1).replyState.phase,'generating');assert.equal(f.panel.querySelector('.reply-marker'),null);
 f.turn.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await f.elapse(1200);
 assert.equal(f.bookmark(1).replyState.phase,'complete');assert.equal(f.panel.querySelector('.reply-marker')?.textContent,'!');
});
