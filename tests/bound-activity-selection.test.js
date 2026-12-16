'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const M=require('../model.js'),{contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs'),{event}=require('./dom-fixture.cjs');
const id='chatgpt:'+uuid(90),url=chat(90),mid=n=>'work-'+uuid(n)+'-assistant';
const settle=async(f,n=25)=>{for(let i=0;i<n;i++)await f.advance(100);};
async function setup({phase='unresolved',bound=true,replay=false,mode='normal',historyMode}={}){
 const state=M.addBookmark(M.emptyState(),{url,title:'Bound activity review'});
 state.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:mid(80),userMessageId:'work-'+uuid(80)+'-user',revision:24,observedAt:100};
 let tail;const f=await contentFixture({route:url,initial:{sessionBookmarks:state},beforeStart(g){tail=g.work(95,{controls:false,agent:true});g.composer('');}});
 f.document.hidden=false;f.document.visibilityState='visible';f.document.readyState='complete';
 const tab=()=>({id:1,url,active:true,windowId:1,status:'complete'});
 f.chrome.tabs.get=async()=>tab();f.chrome.tabs.query=async()=>[tab()];f.chrome.tabs.update=async()=>tab();
 f.chrome.tabs.create=async()=>{throw Error('reuse current page');};
 f.chrome.windows={get:async()=>({id:1,type:'normal',focused:true,incognito:false}),update:async()=>{},onFocusChanged:event()};
 await settle(f);
 if(replay){const previous=f.work(80,{controls:false});await f.mutate();await settle(f);previous.outer.remove();await f.mutate();await settle(f);}
 const health=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
 const next=structuredClone(f.values.sessionBookmarks);
 next.bookmarks[0].activity={schema:1,phase,instance:'previous:1:execution:1',revision:5,generation:1,approval:0,baseReplyRevision:24,
  ...(bound?{messageId:mid(80)}:{}),source:{tabId:1,browserDocumentId:'browser-document',documentId:health.documentId,routeEpoch:health.routeEpoch,sequence:10}};
 if(mode==='retired')next.bookmarks[0].replyState.retiredMessageIds=[mid(95)];
 await f.chrome.storage.local.set({sessionBookmarks:next});await settle(f);
 const panel=await f.mountPanel();await settle(f);
 const diagnostics=()=>f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'});
 if(replay)assert.equal((await diagnostics()).collection.snapshotReason,'known-user-replay');
 const send=f.chrome.tabs.sendMessage,set=f.chrome.storage.local.set;let prepares=0,accepts=0,history=null;
 const execute=f.chrome.scripting.executeScript;
 if(historyMode) f.chrome.scripting.executeScript=async details=>{
  if(details.world==='MAIN' && details.args?.[2]===true)
   return [{frameId:0,documentId:'browser-document',result:{view:history,requested:true}}];
  return execute(details);
 };
 const addStop=()=>f.node('button',{'aria-label':'停止'},'Stop',f.D.composer(f.document).closest('form'));
 if(mode==='stop')addStop();
 if(mode==='draft')f.D.composer(f.document).textContent='Unsent';
 if(mode==='permission'){tail.turn.setAttribute('data-talvt-turn-state','pending');const card=f.node('section',{},'',tail.content);f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);}
 if(mode==='peer')f.chrome.tabs.query=async q=>q?.active?[tab()]:[tab(),{id:2,url,windowId:2,active:false}];
 f.chrome.tabs.sendMessage=async(n,message)=>{
  if(message.action==='selection-accept'&&++accepts===1&&mode==='lost-accept')throw Error('one lost acceptance');
  const result=await send(n,message);
  if(message.action==='selection-prepare'&&++prepares===1){
   if(mode==='pair-change')tail.outer.setAttribute('data-turn-key',uuid(96));
   if(mode==='activity-change'){const state=structuredClone(f.values.sessionBookmarks);state.bookmarks[0].activity.revision++;state.bookmarks[0].activity.instance='next';await set({sessionBookmarks:state});}
  }return result;
 };
 f.chrome.storage.local.set=async values=>{
  if(values.sessionBookmarksSelections&&values.sessionBookmarks?.bookmarks[0]?.replyState.revision===25){
   if(mode==='storage-failure')throw Error('injected write failure');
   await set(values);if(mode==='post-write-stop')addStop();return;
  }return set(values);
 };
 return {f,panel,diagnostics,counts:()=>({prepares,accepts}),async publishHistory(){
  const turn=historyMode==='older-tail'?uuid(81):uuid(95), answer=uuid(195), exchange=uuid(205);
  history={route:id,current:answer,latestPage:true,requestedAt:historyMode==='stale'?99:f.now(),
   sequence:1,messages:[...(historyMode==='other-branch'?[]:[{id:uuid(80),role:'user'}]),
    {id:turn,role:'user',exchange},{id:answer,parent:turn,role:'assistant',exchange,complete:true,publicAnswer:true}]};
  await f.emitWindow('message',{source:f.window,origin:f.location.origin,data:{channel:'session-bookmarks-work-execution',route:id}});
  await settle(f,70);
 }};
}
async function click(f,panel){const done=panel.querySelector('.bookmark-link').click();await settle(f,340);await done;await settle(f);}
for(const phase of ['running','unresolved'])for(const replay of [false,true])test('same-tab bound '+phase+' can recover an explicit completed pair, replay cache='+replay,async()=>{
 const {f,panel}=await setup({phase,replay}),before=structuredClone(f.values.sessionBookmarks.bookmarks[0]);
 assert.equal(panel.querySelector('.reply-marker'),null);await click(f,panel);
 const b=f.values.sessionBookmarks.bookmarks[0];assert.equal(b.replyState.messageId,mid(95));assert.equal(b.activity,undefined);assert.equal(b.replyState.revision,25);
 assert.deepEqual(f.values.sessionBookmarksSelections.at(-1).previousActivity,before.activity);
 assert.equal((await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'})).currentValid,true);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 const old=f.work(80,{controls:false});await f.mutate();await settle(f);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.messageId,mid(95));old.outer.remove();
 f.work(96,{assistant:false,controls:false});await f.mutate();await settle(f);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.author,'user');assert.equal(panel.querySelector('.reply-marker'),null);
});
for(const mode of ['normal','lost-accept'])test('explicit selection replaces the rejected local head after a committed selection: '+mode,async()=>{
 const {f,panel,counts}=await setup({bound:false,replay:true,mode});await click(f,panel);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.messageId,mid(95));
 assert.equal((await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'})).currentValid,true);
 if(mode==='lost-accept')assert.equal(counts().accepts,2);
});
for(const mode of ['passive','stop','draft','permission','peer','retired','pair-change','activity-change','storage-failure','post-write-stop'])test('bound selection preserves the current state on '+mode,async()=>{
 const {f,panel}=await setup({replay:true,mode});if(mode==='passive')await settle(f,340);else await click(f,panel);
 await vm.runInContext("repository.dispatch('load')",f.context);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.messageId,mid(80));assert.ok(f.values.sessionBookmarks.bookmarks[0].activity);
 assert.equal(f.values.sessionBookmarksSelections?.length||0,0);
});

for(const historyMode of ['ordered-successor','older-tail','other-branch','stale']) {
 test('passive recovery of a completed virtualized successor: '+historyMode,async()=>{
  const {f,panel,publishHistory}=await setup({replay:true,historyMode});
  assert.equal(panel.querySelector('.reply-marker'),null);
  await publishHistory();
  const bookmark=f.bookmark(90);
  if(historyMode==='ordered-successor'){
   assert.equal(bookmark.replyState.messageId,mid(95));
   assert.equal(bookmark.activity,undefined);
   assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
   assert.equal((await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'})).currentValid,true);
  }else{
   assert.equal(bookmark.replyState.messageId,mid(80));
   assert.equal(bookmark.activity?.phase,'unresolved');
   assert.equal(panel.querySelector('.reply-marker'),null);
  }
 });
}
test('incident r36: a matching completed pair with an unbound unresolved current-document activity can be explicitly confirmed',async()=>{
 const state=M.addBookmark(M.emptyState(),{url,title:'Matching completed incident'});
 state.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:mid(95),userMessageId:'work-'+uuid(95)+'-user',revision:36,observedAt:100};
 const f=await contentFixture({route:url,initial:{sessionBookmarks:state},beforeStart(g){g.work(95,{controls:false,agent:true});g.composer('');}});
 f.document.hidden=false;f.document.visibilityState='visible';f.document.readyState='complete';
 const tab=()=>({id:1,url,active:true,windowId:1,status:'complete'});
 f.chrome.tabs.get=async()=>tab();f.chrome.tabs.query=async()=>[tab()];f.chrome.tabs.update=async()=>tab();
 f.chrome.windows={get:async()=>({id:1,type:'normal',focused:true,incognito:false}),update:async()=>{},onFocusChanged:event()};
 await settle(f);const health=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
 const next=structuredClone(f.values.sessionBookmarks);
 next.bookmarks[0].activity={schema:1,phase:'unresolved',instance:health.documentId+':'+health.routeEpoch+':execution:7',revision:2,generation:1,approval:0,baseReplyRevision:36,
  source:{tabId:1,browserDocumentId:'browser-document',documentId:health.documentId,routeEpoch:health.routeEpoch,sequence:31}};
 await f.chrome.storage.local.set({sessionBookmarks:next});await settle(f);
 const panel=await f.mountPanel();await settle(f);assert.equal(panel.querySelector('.reply-marker'),null);
 const diagnostic=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'});
 assert.equal(diagnostic.collection.snapshotReason,'valid');assert.equal(diagnostic.collection.health.currentValid,false);
 await click(f,panel);const current=f.values.sessionBookmarks.bookmarks[0];
 assert.equal(current.replyState.messageId,mid(95));assert.equal(current.replyState.revision,37);assert.equal(current.activity,undefined);
 assert.deepEqual(f.values.sessionBookmarksSelections.at(-1).previousActivity,next.bookmarks[0].activity);
 assert.equal((await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'})).currentValid,true);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});
