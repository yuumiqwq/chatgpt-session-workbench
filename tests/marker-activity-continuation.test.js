'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),M=require('../model.js');
const {contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const {fixture}=require('./closed-watch-fixture.cjs');
const ticks=async(f,n=10)=>{for(let i=0;i<n;i++)await f.advance(100);};
for(const ended of [false,true])test('activity cleared by accepted next user resets execution and retry basis '+ended,async()=>{
 let first,stop,c;const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Activity'});state.bookmarks[0].replyState={author:'assistant',phase:'complete',revision:12,observedAt:100,messageId:'work-'+uuid(1)+'-assistant',userMessageId:'work-'+uuid(1)+'-user'};const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){first=g.work(1,{phase:'in_progress'});c=g.composer('');stop=g.node('button',{'data-testid':'stop-button'},'Stop',c.form);
 const url=chat(1);g.context.chrome.tabs.get=async()=>({id:1,url,active:true,windowId:1});g.context.chrome.windows={get:async()=>({focused:true})};}});
 await ticks(f);const read=()=>f.values.sessionBookmarks.bookmarks[0];assert.equal(read().activity.phase,'running');const original=structuredClone(read().activity);
 stop.remove();first.turn.setAttribute('data-talvt-turn-state','pending');await f.mutate();await ticks(f);assert.equal(read().activity.phase,'unresolved');
 if(ended){first.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await ticks(f);assert.equal(read().activity.phase,'complete');}
 f.work(2,{assistant:false});await f.mutate();await ticks(f);assert.equal(read().replyState.author,'user');assert.equal(read().activity,undefined);const userRevision=read().replyState.revision;
 const second=f.work(2,{phase:'in_progress'});stop=f.node('button',{'data-testid':'stop-button'},'Stop',c.form);await f.mutate();await ticks(f);
 await f.advance(6000);await ticks(f);
 assert.equal(read().activity?.phase,'running');assert.notEqual(read().activity.instance,original.instance);assert.equal(read().activity.messageId,'work-'+second.outer.getAttribute('data-turn-key')+'-assistant');
 assert.equal(read().activity.baseReplyRevision,userRevision);assert.equal(M.markerState(read()).marker,null);
 stop.remove();second.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await ticks(f);assert.equal(read().activity.phase,'complete');assert.equal(M.markerState(read()).marker,'red');
});
async function activityFixture(noHistory=false){const f=fixture();const b=f.values.sessionBookmarks.bookmarks[0];if(noHistory)delete b.replyState;else b.replyState.phase='complete';await f.service.recover();
 const r=await f.repository.dispatch('activity-observe',{id:b.id,phase:'running',instance:'active-2',baseRevision:0,baseReplyRevision:noHistory?0:1,source:{tabId:1,browserDocumentId:'doc1',documentId:'collector1',routeEpoch:1,sequence:1,current:true},proof:{adapter:'composer-form-v1',route:b.id,currentControl:true},messageId:'active-answer'});assert.equal(r.accepted,true);return f;}
test('closed activity keeps history and queues persisted three minute monitor',async()=>{const f=await activityFixture();await f.close();assert.equal(f.jobs().length,1);assert.equal(f.jobs()[0].dueAt,f.now()+180000);assert.equal(f.jobs()[0].activity.instance,'active-2');f.restart();await f.service.recover();assert.equal(f.jobs().length,1);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.phase,'complete');});
test('closed permission activity does not navigate',async()=>{const f=await activityFixture(),b=f.values.sessionBookmarks.bookmarks[0],a=b.activity;assert.equal((await f.repository.dispatch('activity-observe',{id:b.id,phase:'awaiting_permission',instance:a.instance,baseRevision:a.revision,baseReplyRevision:1,basis:a,permissionToken:'request1',source:{...a.source,sequence:2},proof:{adapter:'composer-form-v1',route:b.id}})).accepted,true);await f.close();assert.equal(f.jobs().length,0);});
for(const [invalid,noHistory] of [[false,false],[true,false],[false,true]])test('owned activity recovery validates instance receipt and closes only its own page '+invalid+' noHistory='+noHistory,async()=>{
 const f=await activityFixture(noHistory);await f.close();let requests=0;
 const get=f.browser.storage.local.get;f.browser.storage.local.get=async()=>{const raw=await get();const order=v=>v&&typeof v==='object'?Array.isArray(v)?v.map(order):Object.fromEntries(Object.keys(v).sort().map(k=>[k,order(v[k])])):v;return order(raw);};
 f.browser.tabs.sendMessage=async(tabId,message)=>{
  requests++;let b=f.values.sessionBookmarks.bookmarks[0],a=b.activity;
  if(!invalid&&a.phase!=='complete'){
   const result=await f.repository.dispatch('activity-observe',{id:b.id,kind:'activity',phase:'complete',instance:a.instance,baseRevision:a.revision,baseReplyRevision:b.replyState?.revision||0,basis:a,
    source:{tabId,browserDocumentId:'temp-browser',documentId:'temp-content',routeEpoch:1,sequence:1,current:false},messageId:a.messageId,completion:{instance:a.instance,messageId:a.messageId,output:true},
    proof:{adapter:'composer-form-v1',route:b.id,currentHead:a.messageId,reacquire:true,recovery:f.service.activityRecovery(tabId,b.id)}},undefined,commit=>f.service.authorizeObservation(tabId,b.id,commit));
   assert.equal(result.accepted,true);await f.service.observed(tabId,b.id,result);b=f.values.sessionBookmarks.bookmarks[0];
  }
  return {id:b.id,url:f.tabs.get(tabId).url,version:f.browser.runtime.getManifest().version,requestId:message.requestId,sampledAt:f.now(),initialized:true,storedRevision:b.replyState?.revision||0,replyState:structuredClone(b.replyState)||null,activity:{...b.activity,...(invalid?{instance:'stale-instance',phase:'complete'}:{})}};
 };
 await f.service.tick();assert.equal(f.created.length,0);f.advance();await f.service.tick();assert.ok(requests>0);assert.equal(f.created.length,1);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState?.phase,noHistory?undefined:'complete');assert.equal(f.values.sessionBookmarksClosedWatch.leases.length,0);assert.deepEqual([...f.tabs.keys()],[0]);
 assert.equal(f.jobs().length,invalid?1:0);assert.equal(f.history().at(-1).verified,!invalid);await f.service.tick();assert.equal(f.created.length,1);
});
test('activity without history closes and survives worker reconstruction at revision zero',async()=>{const f=await activityFixture(true);await f.close();assert.equal(f.jobs().length,1);assert.equal(f.jobs()[0].revision,0);f.restart();await f.service.recover();assert.equal(f.jobs().length,1);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState,undefined);});
for(const noHistory of [false,true])test('manual refresh validates current activity and reports generating, history absent='+noHistory,async()=>{
 const F=require('./session-refresh-fixture.cjs'),f=F.fixture([F.chat(1)]),b=f.state.bookmarks[0];if(noHistory)delete b.replyState;
 const result=M.reduceSession(b,{kind:'activity',phase:'running',instance:'manual-current',baseRevision:0,baseReplyRevision:b.replyState?.revision||0,source:{tabId:1,browserDocumentId:'b',documentId:'d',routeEpoch:1,sequence:1,current:true},proof:{adapter:'composer-form-v1',route:b.id,currentControl:true}});assert.equal(result.accepted,true);Object.assign(b,result.current);
 const send=f.browser.tabs.sendMessage;f.browser.tabs.sendMessage=async(id,msg)=>({...await send(id,msg),replyState:b.replyState||null,storedRevision:b.replyState?.revision||0,activity:structuredClone(b.activity)});
 const r=await f.service.run();assert.equal(r.success,1);assert.equal(r.details[0].observation.phase,'generating');assert.equal(r.details[0].acceptedActivity.instance,'manual-current');assert.equal(f.reloads.length,0);assert.equal(b.replyState?.phase,noHistory?undefined:'complete');
});
test('manual final verification rejects an activity instance changed after the last receipt',async()=>{
 const F=require('./session-refresh-fixture.cjs'),f=F.fixture([F.chat(1)]),b=f.state.bookmarks[0];
 b.activity=M.reduceSession(b,{kind:'activity',phase:'running',instance:'before',baseRevision:0,baseReplyRevision:1,source:{tabId:1,browserDocumentId:'b',documentId:'d',routeEpoch:1,sequence:1,current:true},proof:{adapter:'composer-form-v1',route:b.id,currentControl:true}}).current.activity;
 const send=f.browser.tabs.sendMessage;f.browser.tabs.sendMessage=async(id,msg)=>({...await send(id,msg),activity:structuredClone(b.activity)});
 // The trusted confirmation hook runs after the last receipt and before summary verification.
 const S=require('../session-refresh.js'),service=S.createService({browser:f.browser,repository:{dispatch:async()=>({state:structuredClone(f.state)})},timeoutMs:70,pollMs:2,settleMs:0,stableMs:0,confirmReceipt:async()=>{b.activity={...b.activity,instance:'after',revision:2};return true;}});
 const r=await service.run();assert.equal(r.success,0);assert.equal(r.details[0].reason,'receipt-invalidated');
});
