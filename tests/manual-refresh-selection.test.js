'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const M=require('../model.js'),{contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const R=require('../session-refresh.js'),refreshFixture=require('./session-refresh-fixture.cjs').fixture;
const id='chatgpt:'+uuid(90),url=chat(90);
const saved={author:'assistant',phase:'generating',messageId:'work-'+uuid(80)+'-assistant',userMessageId:'work-'+uuid(80)+'-user',revision:45,observedAt:1000};
const orphan={schema:1,phase:'unresolved',instance:'old-document:2:execution:1',revision:24,generation:7,approval:0,baseReplyRevision:45,
 source:{tabId:1,documentId:'old-document',browserDocumentId:'old-browser-document',routeEpoch:2,sequence:2}};
async function settle(f,n=20){for(let i=0;i<n;i++)await f.advance(100);}
async function setup({activity=orphan,reply=saved}={}){
 const state=M.addBookmark(M.emptyState(),{url,title:'Manual refresh fixture'});
 Object.assign(state.bookmarks[0],{replyState:structuredClone(reply),...(activity?{activity:structuredClone(activity)}:{})});
 const f=await contentFixture({route:url,startedAt:100000,initial:{sessionBookmarks:state},beforeStart(g){
  for(let n=91;n<=95;n++)g.work(n,{controls:false});g.composer('');
 }});
 f.document.hidden=true;f.document.visibilityState='hidden';f.document.readyState='complete';
 await settle(f);
 f.context.refreshInput={id,tabId:1,sourceTabId:1,baseRevision:reply.revision,baseActivity:activity,runId:'manual-run',guard:async()=>{}};
 return f;
}
async function recover(f){const task=vm.runInContext('currentSelection.refresh(refreshInput)',f.context).then(value=>({value}),error=>({error}));
 await settle(f);const result=await task;if(result.error)throw result.error;return result.value;}

for(const mode of ['orphan','running-orphan','bound-orphan','complete-history'])test('manual refresh reconciles a fresh completed Work pair with missing ancestry: '+mode,async()=>{
 const f=await setup(mode==='orphan'?{}:mode==='running-orphan'?{activity:{...orphan,phase:'running'}}:mode==='bound-orphan'?{activity:{...orphan,messageId:saved.messageId}}:{activity:null,reply:{...saved,phase:'complete',revision:15}});
 const before=structuredClone(f.values.sessionBookmarks.bookmarks[0]);
 const scan=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'rescan',id,requestId:'before'});
 assert.equal(scan.stateConflict,true);
 assert.equal((await recover(f)).accepted,true);
 const b=f.values.sessionBookmarks.bookmarks[0];assert.equal(b.replyState.phase,'complete');assert.equal(b.replyState.revision,before.replyState.revision+1);
 assert.equal(b.replyState.messageId,'work-'+uuid(95)+'-assistant');assert.equal(b.activity,undefined);
 const journal=f.values.sessionBookmarksSelections.at(-1);assert.equal(journal.trigger,'manual-refresh');
 assert.deepEqual(journal.previousReply,before.replyState);assert.deepEqual(journal.previousActivity,before.activity||null);
 await settle(f);
 const after=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'rescan',id,requestId:'after'});
 assert.equal(after.initialized,true);assert.equal(after.stateConflict,false);assert.equal(after.replyState.revision,b.replyState.revision);
});

for(const mode of ['closed','matching-source','changed-source','new-peer','adopted','completed-bound','completed-bound-changed-source'])test('full refresh owns and verifies reconciliation before counting success: '+mode,async()=>{
 const completedBound=mode.startsWith('completed-bound');
 const open=mode==='matching-source'||mode==='changed-source'||completedBound;
 const f=refreshFixture([chat(90)],open?[chat(90)]:[]),send=f.browser.tabs.sendMessage;
 if(completedBound)f.state.bookmarks[0].activity={...orphan,baseReplyRevision:1,messageId:'saved-answer'};
 let accepted=false,attempts=0,service;
 f.browser.tabs.sendMessage=async(tabId,message)=>{
  const r=await send(tabId,message);
  if(message.action==='refresh-source')return {id,requestId:message.requestId,documentId:'source-document',routeEpoch:1,
   pair:mode.endsWith('changed-source')?null:{author:'assistant',phase:'complete',messageId:'saved-answer',userMessageId:'saved-user'}};
  if(message.action==='rescan')return {...r,initialized:accepted,stateConflict:!accepted&&!completedBound,
   ...(completedBound&&!accepted?{activity:structuredClone(f.state.bookmarks[0].activity)}:{}),progress:{readyState:'complete'}};
  return r;
 };
 service=R.createService({browser:f.browser,repository:{dispatch:async()=>({state:structuredClone(f.state)})},
  timeoutMs:55,pollMs:2,settleMs:0,stableMs:0,reconcileReply:async request=>{
   attempts++;assert.ok(request.tabId>=100,'only the fresh owned page may be selected');
   if(mode==='new-peer')f.tabs.set(20,{id:20,url,windowId:1,active:true,status:'complete'});
   if(mode==='adopted')await service.adopt(request.tabId);
   await request.guard({author:'assistant',phase:'complete',messageId:'saved-answer',userMessageId:'saved-user'});
   accepted=true;if(completedBound)delete f.state.bookmarks[0].activity;return {accepted:true};
  }});
 const succeeds=['closed','matching-source','completed-bound'].includes(mode);
 const result=await service.run();assert.ok(attempts>0);assert.equal(result.success,succeeds?1:0);
 assert.equal(accepted,succeeds);assert.equal(f.created.length,1);
 assert.equal(f.removed.length,mode==='adopted'?0:1);
});

for(const phase of ['awaiting_permission','complete'])test('manual refresh preserves an activity in phase '+phase,async()=>{
 const f=await setup({activity:{...orphan,phase}}),before=structuredClone(f.values.sessionBookmarks);
 assert.equal((await recover(f)).accepted,false);assert.deepEqual(f.values.sessionBookmarks,before);
});
for(const mode of ['draft','stop','permission','guard-change','document-change','post-write-change','retired'])test('manual reconciliation rejects or rolls back '+mode,async()=>{
 const reply=mode==='retired'?{...saved,retiredMessageIds:['work-'+uuid(95)+'-assistant']}:saved;
 const f=await setup({reply}),before=structuredClone(f.values.sessionBookmarks),send=f.chrome.tabs.sendMessage,set=f.chrome.storage.local.set;
 if(mode==='draft')f.D.composer(f.document).textContent='unsent draft';
 if(mode==='stop')f.node('button',{'data-testid':'stop-button'},'Stop',f.D.composer(f.document).closest('form'));
 if(mode==='permission'){const tail=f.D.messages(f.document).at(-1);tail.turn.setAttribute('data-talvt-turn-state','in_progress');
  const card=f.node('div',{},'',tail.body);f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);}
 let checked=0;
 if(mode==='guard-change')f.context.refreshInput.guard=async()=>{if(++checked>=3)throw Error('selection-source-changed');};
 if(mode==='document-change'){let frames=0;f.chrome.scripting.executeScript=async()=>[{frameId:0,documentId:++frames>2?'new-browser-document':'browser-document',result:url}];}
 if(mode==='post-write-change')f.chrome.storage.local.set=async data=>{
  await set(data);if(data.sessionBookmarksSelections&&data.sessionBookmarks?.bookmarks[0]?.replyState.phase==='complete'){
   f.work(96,{assistant:false,controls:false});await f.mutate();
  }
 };
 // Attach rejection handling before advancing the fake page clock.
 let rejected=false;const task=recover(f).catch(()=>{rejected=true;});await task;
 assert.equal(rejected,true);await vm.runInContext("repository.dispatch('load')",f.context);
 assert.deepEqual(f.values.sessionBookmarks,before);assert.equal(f.values.sessionBookmarksSelections?.length||0,0);
 assert.equal(f.chrome.tabs.sendMessage,send);
});
