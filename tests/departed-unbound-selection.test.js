'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const M=require('../model.js'),{contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs'),{event}=require('./dom-fixture.cjs');
const R=require('../session-refresh.js'),refreshFixture=require('./session-refresh-fixture.cjs').fixture;
const id='chatgpt:'+uuid(90),url=chat(90),head=uuid(95);
const saved={author:'assistant',phase:'complete',messageId:'work-'+head+'-assistant',userMessageId:'work-'+head+'-user',revision:95,observedAt:1000};
const activity={schema:1,phase:'running',instance:'old-document:1:execution:7',revision:1,generation:1,approval:0,baseReplyRevision:95,
 source:{tabId:9,documentId:'old-document',browserDocumentId:'old-browser',routeEpoch:1,sequence:20}};
const settle=async(f,n=30)=>{for(let i=0;i<n;i++)await f.advance(100);};
async function setup(mode='closed',phase='running'){
 const state=M.addBookmark(M.emptyState(),{url,title:'Departed unbound activity'});
 Object.assign(state.bookmarks[0],{replyState:structuredClone(saved),activity:{...structuredClone(activity),phase}});
 if(mode==='stamped')state.bookmarks[0].replyState.marker={schema:1,generation:90,approval:2,documentId:'saved-collector',routeEpoch:1,sequence:4};
 if(mode==='bound')state.bookmarks[0].activity.messageId='bound-answer';
 if(mode==='permission')Object.assign(state.bookmarks[0].activity,{phase:'awaiting_permission',permissionToken:'request-1'});
 if(mode==='stale-basis')state.bookmarks[0].activity.baseReplyRevision=94;
 if(mode==='same-tab')state.bookmarks[0].activity.source.tabId=1;
 if(mode==='retired')state.bookmarks[0].replyState.retiredMessageIds=[saved.messageId];
 const peers=new Map();let tail;
 if(['live-source','frozen-source','discarded-source','unknown-url','navigated','pending-return'].includes(mode))peers.set(9,{id:9,url:mode==='unknown-url'?'':mode==='navigated'||mode==='pending-return'?'about:blank':url,
   windowId:2,active:false,frozen:mode==='frozen-source',discarded:mode==='discarded-source',...(mode==='pending-return'?{pendingUrl:url}:{})});
 const f=await contentFixture({route:url,startedAt:100000,initial:{sessionBookmarks:state},beforeStart(g){tail=g.work(95,{controls:false});g.composer('');}});
 f.document.hidden=false;f.document.visibilityState='visible';f.document.readyState='complete';
 const tab=()=>({id:1,windowId:1,active:true,status:'complete',url:f.location.href});
 f.chrome.tabs.get=async n=>{if(n===1)return tab();if(peers.has(n))return peers.get(n);throw Error('No tab');};
 f.chrome.tabs.query=async()=>[tab()];
 f.chrome.tabs.update=async()=>tab();f.chrome.tabs.create=async()=>{throw Error('reuse selected page');};
 f.chrome.windows={get:async()=>({id:1,type:'normal',focused:true,incognito:false}),update:async()=>{},onFocusChanged:event()};
 const panel=await f.mountPanel();await settle(f);
 f.chrome.tabs.query=async q=>{if(mode==='query-error')throw Error('query failed');return q?.active?[tab()]:[tab(),...peers.values()];};
 if(mode==='stop')f.node('button',{'data-testid':'stop-button'},'Stop',f.D.composer(f.document).closest('form'));
 if(mode==='draft')f.D.composer(f.document).textContent='Unsent draft';
 if(mode==='empty')tail.content.querySelector('h4[data-conversation-role="assistant"]').nextElementSibling.textContent='';
 if(mode==='hidden')tail.content.querySelector('h4[data-conversation-role="assistant"]').nextElementSibling.hidden=true;
 if(mode==='duplicate')f.work(95,{controls:false});
 if(mode==='new-peer')peers.set(20,{id:20,url,windowId:2,active:false});
 const send=f.chrome.tabs.sendMessage,set=f.chrome.storage.local.set;let prepared=false;
 f.chrome.tabs.sendMessage=async(n,message)=>{const r=await send(n,message);
   if(['selection-prepare','refresh-prepare'].includes(message.action)&&!prepared){prepared=true;
     if(mode==='returned-during-read')peers.set(9,{id:9,url,windowId:2});
     if(mode==='new-activity'){const s=structuredClone(f.values.sessionBookmarks);s.bookmarks[0].activity={...s.bookmarks[0].activity,instance:'replacement',revision:2};await set({sessionBookmarks:s});}
   }return r;};
 f.chrome.storage.local.set=async data=>{
   if(data.sessionBookmarksSelections&&data.sessionBookmarks?.bookmarks[0].replyState.revision===96){
     if(mode==='storage-error')throw Error('storage failure');
     if(mode==='returned-during-write')peers.set(9,{id:9,url,windowId:2});
     if(mode==='stop-during-write')f.node('button',{'data-testid':'stop-button'},'Stop',f.D.composer(f.document).closest('form'));
   }return set(data);};
 return {f,panel,peers,initial:state,prepared:()=>prepared};
}
async function click(f,panel){const p=panel.querySelector('.bookmark-link').click();await settle(f,340);await p;await settle(f);}
async function manual(f){f.document.hidden=true;f.document.visibilityState='hidden';
 f.context.refreshInput={id,tabId:1,sourceTabId:1,baseRevision:95,baseActivity:structuredClone(f.values.sessionBookmarks.bookmarks[0].activity),runId:'manual',guard:async()=>{}};
 const task=vm.runInContext('currentSelection.refresh(refreshInput)',f.context).then(value=>({value}),error=>({error}));
 await settle(f);return task;
}
for(const mode of ['closed','navigated','same-tab'])for(const phase of ['running','unresolved'])test(`explicit bookmark selection recovers r95 from ${phase} unbound activity with source ${mode}`,async()=>{
 const {f,panel,initial}=await setup(mode,phase);
 assert.deepEqual(f.values.sessionBookmarks.bookmarks[0].activity,initial.bookmarks[0].activity,'passive sampling retains unbound activity');
 assert.equal(panel.querySelector('.reply-marker'),null);
 await click(f,panel);const b=f.values.sessionBookmarks.bookmarks[0];
 assert.equal(b.activity,undefined);assert.equal(b.replyState.revision,96);assert.equal(b.replyState.messageId,saved.messageId);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 assert.deepEqual(f.values.sessionBookmarksSelections.at(-1).previousActivity,initial.bookmarks[0].activity);
 const h=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
 assert.equal(h.currentValid,true);assert.equal(h.confirmationBasis,'history');
});
for(const mode of ['closed','navigated'])test('manual refresh can select completed r95 with departed unbound source: '+mode,async()=>{
 const {f,initial}=await setup(mode),r=await manual(f);assert.equal(r.error,undefined);assert.equal(r.value.accepted,true);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].activity,undefined);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,96);
 assert.deepEqual(f.values.sessionBookmarksSelections.at(-1).previousActivity,initial.bookmarks[0].activity);
});
for(const mode of ['live-source','frozen-source','discarded-source','unknown-url','pending-return','query-error','bound','permission','stale-basis','retired','stop','draft','empty','hidden','duplicate','new-peer',
 'returned-during-read','returned-during-write','stop-during-write','storage-error','new-activity'])test('bookmark recovery preserves unbound state on '+mode,async()=>{
 const {f,panel,initial}=await setup(mode);await click(f,panel);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,95);assert.ok(f.values.sessionBookmarks.bookmarks[0].activity);
 if(mode==='new-activity')assert.equal(f.values.sessionBookmarks.bookmarks[0].activity.instance,'replacement');
 else if(['stop','stop-during-write'].includes(mode))assert.equal(f.values.sessionBookmarks.bookmarks[0].activity.phase,'running');
 else assert.deepEqual(f.values.sessionBookmarks.bookmarks[0].activity,initial.bookmarks[0].activity);
 assert.equal(f.values.sessionBookmarksSelections?.length||0,0);assert.equal(panel.querySelector('.reply-marker'),null);
});
for(const mode of ['returned-during-read','returned-during-write','stop-during-write','storage-error','new-activity'])test('manual selection preserves state on '+mode,async()=>{
 const {f,prepared}=await setup(mode),r=await manual(f);assert.equal(prepared(),true);assert.ok(r.error||r.value?.accepted!==true);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,95);assert.ok(f.values.sessionBookmarks.bookmarks[0].activity);
 assert.equal(f.values.sessionBookmarksSelections?.length||0,0);
});
test('full refresh reconciles an unconfirmed activity even when the completed reply already matches',async()=>{
 const f=refreshFixture([url],[]),send=f.browser.tabs.sendMessage;
 const b=f.state.bookmarks[0];b.activity={...structuredClone(activity),baseReplyRevision:1};
 let attempts=0,accepted=false;
 f.browser.tabs.sendMessage=async(tabId,message)=>{const r=await send(tabId,message);return message.action==='rescan'?{...r,initialized:accepted,stateConflict:false,
  activity:accepted?null:b.activity,progress:{readyState:'complete'}}:r;};
 const service=R.createService({browser:f.browser,repository:{dispatch:async()=>({state:structuredClone(f.state)})},timeoutMs:100,pollMs:2,settleMs:0,stableMs:0,
  reconcileReply:async request=>{attempts++;await request.guard();accepted=true;delete b.activity;return {accepted:true};}});
 const result=await service.run();assert.equal(attempts,1);assert.equal(result.success,1);assert.equal(f.removed.length,1);
});
test('selection departure proof must match the entire saved activity',()=>{
 const bookmark={id,replyState:saved,activity};
 assert.equal(M.canSelectReply(bookmark,1),false);
 assert.equal(M.canSelectReply(bookmark,1,activity),true);
 for(const change of [a=>a.revision++,a=>a.instance='other',a=>a.source.documentId='other',a=>a.source.tabId=3,a=>a.approval++]){
   const proof=structuredClone(activity);change(proof);assert.equal(M.canSelectReply(bookmark,1,proof),false);
 }
 for(const tabs of [null,[{id:9}],[{id:9,url:'invalid-url'}],[{id:9,url}],[{id:9,url:'about:blank',pendingUrl:url}]])
   assert.equal(M.departedUnboundActivity(bookmark,tabs),null);
 for(const tabs of [[],[{id:9,url:'about:blank'}],[{id:9,url:chat(91)}]])
   assert.deepEqual(M.departedUnboundActivity(bookmark,tabs),activity);
});
for(const mode of ['closed','stamped'])test('manual selection of the same complete reply also confirms the original collector: '+mode,async()=>{
 const {f}=await setup(mode);
 const peer=await contentFixture({route:url,startedAt:f.now()+1,initial:structuredClone(f.values),beforeStart(g){g.work(95,{controls:false});g.composer('');}});
 peer.document.readyState='complete';await settle(peer);
 const selected=await manual(peer);assert.equal(selected.error,undefined);assert.equal(selected.value.accepted,true);
 const next=peer.values.sessionBookmarks.bookmarks[0].replyState;
 assert.equal(next.marker.generation,mode==='stamped'?90:95);assert.equal(next.marker.approval,mode==='stamped'?2:0);
 f.values.sessionBookmarks=structuredClone(peer.values.sessionBookmarks);
 await f.chrome.storage.onChanged.emit({sessionBookmarks:{}},'local');await settle(f);
 const receipt=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
 assert.equal(receipt.currentValid,true);assert.equal(receipt.replyState.revision,96);assert.equal(receipt.confirmationBasis,'history');
});
for(const marker of [{generation:96,approval:0},{generation:95,approval:96}])test('an old markerless collector cannot adopt an unseen episode '+JSON.stringify(marker),async()=>{
 const {f}=await setup(),state=structuredClone(f.values.sessionBookmarks);
 delete state.bookmarks[0].activity;
 state.bookmarks[0].replyState={...state.bookmarks[0].replyState,revision:96,marker:{schema:1,documentId:'peer',routeEpoch:1,sequence:1,...marker}};
 f.values.sessionBookmarks=state;await f.chrome.storage.onChanged.emit({sessionBookmarks:{}},'local');await settle(f);
 const receipt=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
 assert.equal(receipt.currentValid,false);assert.equal(receipt.replyState.revision,95);
});
