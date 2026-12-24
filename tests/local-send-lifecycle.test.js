'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../model.js'),{contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const mid=n=>`work-${uuid(n)}-assistant`,uid=n=>`work-${uuid(n)}-user`;
const settle=async(f,n=15)=>{for(let i=0;i<n;i++)await f.advance(100);};
async function setup(){
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Local send lifecycle'});
 state.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:mid(1),userMessageId:uid(1),revision:42,observedAt:100};
 let old,composer;
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){old=g.work(1,{controls:false});composer=g.composer('new local question');
  g.context.chrome.tabs.get=async()=>({id:1,url:chat(1),active:true,windowId:1});g.context.chrome.windows={get:async()=>({focused:true})};
 }});await settle(f);const panel=await f.mountPanel();return{f,old,composer,panel};
}

test('r21: a local user mounted during history replay releases its completed turn before the next run',async()=>{
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Replayed Work history'});
 state.bookmarks[0].replyState={author:'assistant',phase:'generating',messageId:mid(1),userMessageId:uid(1),revision:21,observedAt:100};
 let old,composer;
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){
  old=g.work(1,{phase:'in_progress',controls:false});composer=g.composer();
  g.context.chrome.tabs.get=async()=>({id:1,url:chat(1),active:true,windowId:1});
  g.context.chrome.windows={get:async()=>({focused:true})};
 }});
 const panel=await f.mountPanel(),marker=()=>panel.querySelector('.reply-marker')?.textContent;
 const read=async()=> (await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'})).collection;
 await settle(f);
 old.outer.remove();const history=f.work(2,{controls:false});await f.mutate();await settle(f);
 history.outer.remove();f.document.body.append(old.outer);await f.mutate();await settle(f);
 assert.equal((await read()).snapshotReason,'known-user-replay');
 assert.equal(f.bookmark(1).replyState.revision,21);

 composer.input.textContent='new local question';await f.dispatch('click',composer.send,{isTrusted:true});
 composer.input.textContent='';old.outer.remove();
 const user=f.work(3,{assistant:false,phase:'in_progress',controls:false,text:'new local question'});
 await f.mutate(0);user.outer.remove();
 // The second run starts without another local submit event.
 for(const n of [3,4]){
  const turn=f.work(n,{phase:'in_progress',controls:false});
  const stop=f.node('button',{'aria-label':'停止'},'',composer.form);
  await f.mutate();await settle(f);
  assert.equal(marker(),undefined);assert.equal(f.bookmark(1).activity.messageId,mid(n));
  stop.remove();turn.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle(f);
  assert.equal(marker(),'!');assert.equal(f.bookmark(1).replyState.messageId,mid(n));
  const d=await read();
  assert.equal(d.localHead,uid(n));assert.equal(d.localSend,null);
  assert.equal(d.health.activityProof.head,mid(n));assert.equal(d.health.currentValid,true);
 }
 f.document.body.append(history.outer);await f.mutate();await settle(f);
 assert.equal((await read()).snapshotReason,'known-user-replay');
 assert.equal(f.bookmark(1).replyState.messageId,mid(4));
});

for(const virtualized of [false,true])for(const immediate of [false,true])test('committed local send survives a retained completed tail, virtualized user='+virtualized+', same DOM commit='+immediate,async()=>{
 const {f,old,composer,panel}=await setup();
 await f.dispatch('click',composer.send,{isTrusted:true});composer.input.textContent='';
 // React commits the new user, then retains a completed history window after it.
 // The ordinary collector timer has not run when the user first appears.
 const fresh=f.work(3,{assistant:false,text:'new local question',controls:false,phase:'in_progress'});
 if(!immediate)await f.mutate(0);
 const retained=f.work(2,{controls:false});
 const stop=f.node('button',{'aria-label':'停止'},'',composer.form);
 await f.mutate();await settle(f);
 assert.equal(panel.querySelector('.reply-marker'),null);
 old.outer.remove();retained.outer.remove();fresh.outer.remove();
 const output=f.work(3,{phase:'in_progress',controls:false});if(virtualized)output.heading.remove();
 await f.mutate();await settle(f);
 stop.remove();output.turn.setAttribute('data-talvt-turn-state','complete');
 await f.mutate();await settle(f);
 const report=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'});
 assert.equal(f.bookmark(1).replyState.messageId,mid(3),JSON.stringify(report.collection));
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 assert.equal(report.collection.health.currentValid,true);
 assert.equal(report.collection.localSend,null,'completed current tail releases the local send');
 f.work(4,{assistant:false,controls:false});await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.userMessageId,uid(4),'a later committed user can advance normally');
 assert.equal(panel.querySelector('.reply-marker'),null);
});

test('confirmed send retains its completion while older history stays mounted after it',async()=>{
 const {f,composer,panel}=await setup();await f.dispatch('keydown',composer.input,{key:'Enter',isTrusted:true});
 composer.input.textContent='';const fresh=f.work(3,{text:'new local question',controls:false});f.work(2,{controls:false});
 await f.dispatch('submit',composer.form,{submitter:composer.send,isTrusted:true});await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.messageId,mid(3));assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 const d=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'});
 assert.equal(d.collection.health.currentValid,true);assert.equal(d.collection.localSend.userMessageId,uid(3));
 assert.equal(d.collection.pendingSend,null,'the cleared-composer submit must not create another pending transaction');
 assert.doesNotMatch(JSON.stringify(d),/new local question|digest|characters/);
 fresh.outer.remove();await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.messageId,mid(3),'retained history cannot replace the sent turn');
});

for(const mode of ['no-submit','wrong-text','known-user','ambiguous-users','expired'])test('local send ancestry still requires a fresh unique matching commit: '+mode,async()=>{
 const {f,old,composer}=await setup();
 if(mode!=='no-submit')await f.dispatch('click',composer.send,{isTrusted:true});
 if(mode==='expired')await f.advance(120001);
 old.outer.remove();composer.input.textContent='';
 f.work(mode==='known-user'?1:3,{text:mode==='wrong-text'?'different question':'new local question',controls:false});
 if(mode==='ambiguous-users')f.work(4,{text:'new local question',controls:false});
 await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.messageId,mid(1));
 const d=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'});
 assert.equal(d.collection.localSend,null);
});

test('a confirmed send keeps green permission and then red completion through retained history',async()=>{
 const {f,composer,panel}=await setup();await f.dispatch('click',composer.send,{isTrusted:true});composer.input.textContent='';
 const current=f.work(3,{text:'new local question',phase:'in_progress',controls:false});
 const card=f.node('section',{},'',current.content);f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);
 f.work(2,{controls:false});await f.mutate();await settle(f);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'?');
 card.remove();current.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle(f);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(f.bookmark(1).replyState.messageId,mid(3));
});

test('a second locally sent question replaces the first pending turn without reviving it',async()=>{
 const {f,composer,panel}=await setup();await f.dispatch('click',composer.send,{isTrusted:true});composer.input.textContent='';
 const first=f.work(3,{assistant:false,text:'new local question',controls:false});await f.mutate();await settle(f);
 composer.input.textContent='second question';await f.dispatch('click',composer.send,{isTrusted:true});composer.input.textContent='';
 const second=f.work(4,{text:'second question',controls:false});f.work(2,{controls:false});await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.messageId,mid(4));assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 second.outer.remove();first.outer.remove();f.work(3,{controls:false});await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.messageId,mid(4));
});
