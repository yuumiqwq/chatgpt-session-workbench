'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const M=require('../model.js');
const {contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const mid=n=>`work-${uuid(n)}-assistant`,uid=n=>`work-${uuid(n)}-user`;
const tick=async(f,n=14)=>{for(let i=0;i<n;i++)await f.advance(100);};
function initial(){
 const s=M.addBookmark(M.emptyState(),{url:chat(1),title:'Background completion recovery'});
 s.bookmarks[0].replyState={author:'assistant',phase:'generating',messageId:mid(2),userMessageId:uid(2),revision:29,observedAt:100,
  marker:{schema:1,generation:3,approval:0,documentId:'old-document',routeEpoch:10,sequence:5}};
 s.bookmarks[0].activity={schema:1,phase:'unresolved',revision:5,instance:'old-document:10:execution:2',generation:1,approval:0,baseReplyRevision:29,messageId:mid(2),
  source:{tabId:1,browserDocumentId:'old-browser',documentId:'old-document',routeEpoch:10,sequence:5}};
 return s;
}
test('background completion preserves exact source, instance and proof requirements',()=>{
 const b=initial().bookmarks[0],a=b.activity;
 const event={kind:'activity',phase:'complete',instance:a.instance,baseRevision:a.revision,baseReplyRevision:29,basis:a,messageId:a.messageId,
  source:{tabId:1,browserDocumentId:'new-browser',documentId:'new-document',routeEpoch:1,sequence:1,current:false},
  proof:{adapter:'composer-form-v1',route:b.id,currentHead:a.messageId,head:a.messageId,reacquire:true,complete:true,output:true,active:false,currentControl:false},
  completion:{instance:a.instance,messageId:a.messageId,output:true}};
 assert.equal(M.reduceSession(b,event).accepted,true);
 for(const change of [e=>e.source.tabId=2,e=>e.instance='new',e=>e.baseRevision--,e=>e.baseReplyRevision--,
  e=>e.basis.revision--,e=>e.proof.reacquire=false,e=>e.proof.output=false,e=>e.proof.active=true,e=>e.proof.currentControl=true,
  e=>e.proof.complete=false,e=>e.proof.currentHead='other',e=>e.messageId='other',e=>e.completion.output=false]) {
  const e=structuredClone(event);change(e);assert.equal(M.reduceSession(b,e).accepted,false);
 }
});
async function setup({active=false,focused=false,phase='complete',mode='matching',state=initial()}={}){
 const s=state;if(mode==='foreign-tab')s.bookmarks[0].activity.source.tabId=9;
 let t,c;const f=await contentFixture({initial:{sessionBookmarks:s},beforeStart(g){
  g.document.hidden=!active;g.document.visibilityState=active?'visible':'hidden';
  const tabs=[{id:1,url:chat(1),active,windowId:1,status:'complete'},
    ...(mode==='foreign-tab'?[{id:9,url:chat(1),active:false,windowId:1,status:'complete'}]:[])];
  g.context.chrome.tabs.get=async id=>tabs.find(t=>t.id===id);
  g.context.chrome.tabs.query=async()=>tabs;
  g.context.chrome.windows={get:async()=>({focused})};
  t=g.work(mode==='foreign-message'?3:2,{agent:true,indexed:true,controls:false,phase});c=g.composer();
  if(mode==='no-output')t.content.querySelector('h4[data-conversation-role="assistant"]').nextElementSibling.textContent='';
  if(mode==='stop')g.node('button',{'aria-label':'停止'},'',c.form);
 }});await tick(f);return {f,t,c};
}
for(const [active,focused] of [[false,false],[false,true],[true,false],[true,true]])test(`same-tab new document completes exact bound activity without focus: active=${active}, focused=${focused}`,async()=>{
 const {f}=await setup({active,focused});assert.equal(f.bookmark(1).activity.phase,'complete');
 assert.equal(f.bookmark(1).activity.instance,'old-document:10:execution:2');assert.equal(f.bookmark(1).replyState.revision,29);
 assert.equal(M.markerState(f.bookmark(1)).marker,'red');
});
for(const mode of ['foreign-tab','foreign-message','no-output','stop'])test('background completion cannot use '+mode,async()=>{
 const {f}=await setup({mode});assert.equal(f.bookmark(1).activity.phase,mode==='stop'?'running':'unresolved');assert.notEqual(M.markerState(f.bookmark(1)).marker,'red');
});
test('accepted completed activity supplies a current receipt despite rejected historical generation end',async()=>{
 const {f}=await setup({active:true,focused:true});assert.equal(f.bookmark(1).activity.phase,'complete');
 const h=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health',requestId:'health'});
 assert.equal(h.currentValid,true);assert.equal(h.confirmationBasis,'activity');assert.ok(h.lastValidReadAt>0);
 assert.deepEqual(h.replyState,f.bookmark(1).replyState);assert.deepEqual(h.activity,f.bookmark(1).activity);
 await vm.runInContext('receivers.scan()',f.context);let records=await vm.runInContext('receivers.snapshot()',f.context);
 assert.equal(records[0].status,'available');assert.equal(records[0].recoveryPending,false);
 await f.advance(16000);await vm.runInContext('receivers.scan()',f.context);records=await vm.runInContext('receivers.snapshot()',f.context);
 assert.equal(records[0].status,'available');assert.notEqual(records[0].reason,'state-conflict');
});
for(const mode of ['different-head','stop','empty','suspend'])test('activity health loses confirmation on '+mode,async()=>{
 const {f,t,c}=await setup({active:true,focused:true});
 if(mode==='different-head')f.work(3,{agent:true,indexed:true,controls:false});
 if(mode==='stop')f.node('button',{'aria-label':'停止'},'',c.form);
 if(mode==='empty')t.content.querySelector('h4[data-conversation-role="assistant"]').nextElementSibling.textContent='';
 if(mode==='suspend')await f.emitWindow('pagehide');else await f.mutate(100);
 const h=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health',requestId:'health'});
 if(mode==='stop') {
  assert.equal(f.bookmark(1).activity.phase,'running');assert.notEqual(M.markerState(f.bookmark(1)).marker,'red');
  if(h.currentValid)assert.deepEqual(h.activity,f.bookmark(1).activity);
 } else assert.notEqual(h.confirmationBasis,'activity');
});

test('a later document can read-confirm completed activity without rewriting its original source or history',async()=>{
 const s=initial();s.bookmarks[0].activity.phase='complete';
 const expected=structuredClone(s.bookmarks[0]);const {f}=await setup({state:s});
 const h=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
 assert.equal(h.currentValid,true);assert.equal(h.confirmationBasis,'activity');
 assert.deepEqual(h.activity,expected.activity);assert.deepEqual(h.replyState,expected.replyState);
 const reads=f.calls.length;for(let i=0;i<5;i++)await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
 assert.equal(f.calls.length,reads,'health does not perform transport or ownership writes');
});
test('completed activity health waits for a quiet final body and invalidates before delayed mutation sampling',async()=>{
 const {f,t}=await setup();const body=t.content.querySelector('h4[data-conversation-role="assistant"]').nextElementSibling;
 const request=()=>f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
 assert.equal((await request()).currentValid,true);
 body.textContent='the final body changed';await f.mutate(0);assert.equal((await request()).currentValid,false);
 await f.advance(100);assert.equal((await request()).currentValid,false);
 await tick(f,4);assert.equal((await request()).currentValid,true);
});
