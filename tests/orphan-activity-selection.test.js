'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const M=require('../model.js'),{contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs'),{event}=require('./dom-fixture.cjs');
const id='chatgpt:'+uuid(90),url=chat(90),head=uuid(95);
const saved={author:'assistant',phase:'generating',messageId:'work-'+uuid(80)+'-assistant',userMessageId:'work-'+uuid(80)+'-user',revision:45,observedAt:1000};
const orphan={schema:1,phase:'unresolved',instance:'previous-document:2:execution:1',revision:24,generation:7,approval:0,baseReplyRevision:45,
 source:{tabId:1,documentId:'previous-document',browserDocumentId:'previous-browser-document',routeEpoch:2,sequence:2}};
const settle=async(f,n=40)=>{for(let i=0;i<n;i++)await f.advance(100);};
async function setup(change={}){
 const state=M.addBookmark(M.emptyState(),{url,title:'Orphan activity fixture'});Object.assign(state.bookmarks[0],{replyState:structuredClone(saved),activity:{...structuredClone(orphan),...change}});
 let tail;const f=await contentFixture({route:url,startedAt:100000,initial:{sessionBookmarks:state},beforeStart(g){
  for(let n=91;n<=95;n++)tail=g.work(n,{controls:false});g.composer('');
 }});
 f.document.hidden=false;f.document.visibilityState='visible';f.document.readyState='complete';
 const tab=()=>({id:1,windowId:1,active:true,status:'complete',url:f.location.href});
 f.chrome.tabs.get=async()=>tab();f.chrome.tabs.query=async()=>[tab()];f.chrome.tabs.update=async()=>tab();
 f.chrome.tabs.create=async()=>{throw Error('must reuse selected page');};
 f.chrome.windows={get:async()=>({id:1,type:'normal',focused:true,incognito:false}),update:async()=>{},onFocusChanged:event()};
 const panel=await f.mountPanel();await settle(f);
 if(change.source?.tabId===2)f.chrome.tabs.query=async q=>q?.active?[tab()]:[tab(),{id:2,url,windowId:2,active:false}];
 return {f,panel,tail};
}
async function click(f,panel){const pending=panel.querySelector('.bookmark-link').click();await settle(f,340);await pending;await settle(f);}

test('an unbound activity with a user-only tail does not attempt completion without an assistant identity',async()=>{
 const {f}=await setup();f.work(96,{assistant:false,controls:false});await f.mutate();await settle(f);
 assert.deepEqual(f.values.sessionBookmarks.bookmarks[0].activity,orphan);
 assert.equal(M.markerState(f.values.sessionBookmarks.bookmarks[0]).marker,null);
});

for(const phase of ['running','unresolved'])test('r45/r24 unbound '+phase+': explicit bookmark click recovers completed page and retains the previous activity in the journal',async()=>{
 const {f,panel}=await setup({phase});assert.equal(f.D.messages(f.document).length,10);
 const before=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'});
 assert.equal(before.collection.decision.reason,'missing-user-ancestry');assert.equal(panel.querySelector('.reply-marker'),null);
 await click(f,panel);const current=f.values.sessionBookmarks.bookmarks[0];
 assert.equal(current.replyState.phase,'complete');assert.equal(current.replyState.revision,46);
 assert.equal(current.replyState.messageId,'work-'+head+'-assistant');assert.equal(current.activity,undefined);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 assert.deepEqual(f.values.sessionBookmarksSelections.at(-1).previousReply,saved);
 assert.deepEqual(f.values.sessionBookmarksSelections.at(-1).previousActivity,{...orphan,phase});
 const receipt=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'rescan',id,requestId:'after-selection'});await settle(f);
 assert.equal(receipt.initialized,true);assert.equal(receipt.activity,null);
 f.work(96,{assistant:false,controls:false});await f.mutate();await settle(f);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.author,'user');assert.equal(panel.querySelector('.reply-marker'),null);
});

for(const change of [{phase:'awaiting_permission',permissionToken:'request'},{phase:'complete',messageId:'old-answer'},
 {messageId:'bound-answer',source:{...orphan.source,tabId:2}},{source:{...orphan.source,tabId:2}},{baseReplyRevision:44}])test('selection preserves an activity outside the selected source or eligible phase '+JSON.stringify(change),async()=>{
 const {f,panel}=await setup(change),before=structuredClone(f.values.sessionBookmarks);await click(f,panel);
 assert.deepEqual(f.values.sessionBookmarks,before);assert.equal(f.values.sessionBookmarksSelections,undefined);
});

for(const mode of ['new-activity','activity-revision','stop','permission','storage-failure','post-write-race'])test('orphan selection rechecks the activity and rolls back on '+mode,async()=>{
 const {f,panel,tail}=await setup(),send=f.chrome.tabs.sendMessage,set=f.chrome.storage.local.set;let prepared=false;
 f.chrome.tabs.sendMessage=async(tab,message)=>{const result=await send(tab,message);
  if(message.action==='selection-prepare'&&!prepared){prepared=true;
   if(mode==='new-activity'||mode==='activity-revision'){const s=structuredClone(f.values.sessionBookmarks);s.bookmarks[0].activity={...s.bookmarks[0].activity,revision:25,...(mode==='new-activity'?{instance:'new-execution',phase:'running'}:{})};await set({sessionBookmarks:s});}
   if(mode==='stop')f.node('button',{'data-testid':'stop-button'},'Stop',f.D.composer(f.document).closest('form'));
   if(mode==='permission'){tail.turn.setAttribute('data-talvt-turn-state','in_progress');const card=f.node('div',{},'',tail.content);f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);}
  }return result;};
 f.chrome.storage.local.set=async data=>{if(data.sessionBookmarksSelections&&data.sessionBookmarks?.bookmarks[0]?.replyState.phase==='complete'){
  if(mode==='storage-failure')throw Error('synthetic write failure');await set(data);
  if(mode==='post-write-race')f.work(96,{assistant:false,controls:false});return;
 }return set(data);};
 await click(f,panel);assert.equal(prepared,true,'must reach actual verification');
 await vm.runInContext("repository.dispatch('load')",f.context);
 assert.deepEqual(f.values.sessionBookmarks.bookmarks[0].replyState,saved);assert.ok(f.values.sessionBookmarks.bookmarks[0].activity);
 assert.equal(f.values.sessionBookmarksSelections?.length||0,0);assert.equal(panel.querySelector('.reply-marker'),null);
});
