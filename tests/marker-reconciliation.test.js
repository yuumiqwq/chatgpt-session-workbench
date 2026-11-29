'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{fixture}=require('./closed-watch-fixture.cjs');
const W=require('../closed-watch.js');
function source(f){const t=f.tabs.get(1),r=f.values.sessionBookmarks.bookmarks[0].replyState;return{mode:'marker-reconcile',tabId:1,url:t.url,windowId:t.windowId,revision:r.revision,reason:'state-conflict',documentId:'source-document',routeEpoch:1};}
test('saved-complete conflict obtains bounded owned reconciliation without touching selected original',async()=>{
 const f=fixture();f.values.sessionBookmarks.bookmarks[0].replyState.phase='complete';f.tabs.get(1).active=true;await f.service.recover();
 const before=structuredClone(f.tabs.get(1));assert.equal(await f.service.requestRecovery(source(f)),true);assert.equal(f.jobs()[0].mode,'marker-reconcile');
 f.advance();await f.service.tick();assert.equal(f.created.length,1);assert.deepEqual(f.tabs.get(1),before);assert.equal(f.values[W.KEY].leases.length,0);
 assert.equal(f.history().at(-1).reason,'reconciliation-unconfirmed');
 f.advance();await f.service.tick();f.advance();await f.service.tick();assert.equal(f.created.length,3);assert.equal(f.jobs().length,0);
 assert.equal(await f.service.requestRecovery(source(f)),false,'same exhausted revision cannot recreate unbounded navigation');
});
test('fresh reconciliation can accept explicit predecessor chain, not just a newer UUID',async()=>{
 const f=fixture();f.values.sessionBookmarks.bookmarks[0].replyState.phase='complete';await f.service.recover();assert.equal(await f.service.requestRecovery(source(f)),true);
 const send=f.browser.tabs.sendMessage;f.browser.tabs.sendMessage=async(id,m)=>{
  const b=f.values.sessionBookmarks.bookmarks[0],r=b.replyState;
  if(r.revision===1){const accepted=await f.repository.dispatch('reply-observe',{id:b.id,author:'assistant',phase:'complete',messageId:'new-a',userMessageId:'new-u',userMessageIds:[r.userMessageId,'new-u'],baseRevision:r.revision,observedAt:f.now()});assert.equal(accepted.accepted,true);await f.service.observed(id,b.id,accepted);}
  return send(id,m);
 };
 f.advance();await f.service.tick();assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.messageId,'new-a');assert.equal(f.jobs().length,0);assert.equal(f.created.length,1);assert.equal(f.values[W.KEY].leases.length,0);
});

test('reconciliation authorization accepts only this exact post-commit transaction',async()=>{
 const f=fixture();f.values.sessionBookmarks.bookmarks[0].replyState.phase='complete';await f.service.recover();assert.equal(await f.service.requestRecovery(source(f)),true);
 const send=f.browser.tabs.sendMessage;let error;
 f.browser.tabs.sendMessage=async(tabId,m)=>{const b=f.values.sessionBookmarks.bookmarks[0],r=b.replyState;
  if(r.revision===1)try{const result=await f.repository.dispatch('reply-observe',{id:b.id,author:'assistant',phase:'complete',messageId:'next-a',userMessageId:'next-u',userMessageIds:[r.userMessageId,'next-u'],observedAt:f.now(),baseRevision:r.revision},undefined,commit=>f.service.authorizeObservation(tabId,b.id,commit));await f.service.observed(tabId,b.id,result);}catch(e){error=e.message;}
  return send(tabId,m);
 };
 f.advance();await f.service.tick();assert.equal(error,undefined);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,2);assert.equal(f.jobs().length,0);
});
test('healthy duplicate documents can share one conflict reconciliation lease',async()=>{
 const f=fixture();f.values.sessionBookmarks.bookmarks[0].replyState.phase='complete';f.tabs.set(2,{...f.tabs.get(1),id:2,windowId:2});f.windows.set(2,{id:2,type:'normal',focused:false});await f.service.recover();
 assert.equal(await f.service.requestRecovery(source(f)),true);assert.equal(f.jobs()[0].source.peers[0].reason,'state-conflict');
 f.advance();await f.service.tick();assert.equal(f.created.length,1);assert.ok(f.tabs.has(1)&&f.tabs.has(2));
});

test('one automatic selection per lease while the accepted receiver still reports a stale conflict',async()=>{
 let selections=0,reads=0;
 const f=fixture({timeoutMs:3000,serviceOptions:{reconcileReply:async()=>{
  selections++;
  const bookmark=f.values.sessionBookmarks.bookmarks[0];
  bookmark.replyState={...bookmark.replyState,revision:bookmark.replyState.revision+1,messageId:'selected-a',userMessageId:'selected-u'};
  return{accepted:true,current:structuredClone(bookmark.replyState)};
 }}});
 f.values.sessionBookmarks.bookmarks[0].replyState.phase='complete';await f.service.recover();
 const before=structuredClone(f.tabs.get(1)),send=f.browser.tabs.sendMessage;
 f.browser.tabs.sendMessage=async(...args)=>{
  reads++;
  if(reads===2)await new Promise(resolve=>setTimeout(resolve,1050));
  return{...await send(...args),stateConflict:reads<=2,progress:{readyState:'complete'}};
 };
 assert.equal(await f.service.requestRecovery(source(f)),true);
 assert.equal(f.jobs()[0].dueAt,f.now());
 await f.service.tick();
 assert.equal(selections,1);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,2);
 assert.equal(f.history().filter(event=>event.reason==='background-selection').length,1);
 assert.equal(f.jobs().length,0);assert.equal(f.values[W.KEY].leases.length,0);assert.deepEqual(f.tabs.get(1),before);
});

for(const mode of ['completed','unchanged','old-revision','other-instance','other-source'])test('activity-only recovery closes the job only after this collector confirms the same execution: '+mode,async()=>{
 const f=fixture(),b=f.values.sessionBookmarks.bookmarks[0];b.replyState.phase='complete';
 b.activity={schema:1,phase:'unresolved',revision:13,instance:'bound-execution',generation:3,approval:0,baseReplyRevision:1,messageId:b.replyState.messageId,
  source:{tabId:1,browserDocumentId:'old-browser',documentId:'old-content',routeEpoch:2,sequence:3}};
 await f.service.recover();assert.equal(await f.service.requestRecovery(source(f)),true);
 const request=f.browser.tabs.sendMessage;let changed=false;
 f.browser.tabs.sendMessage=async(tabId,message)=>{
  if(!changed&&mode!=='unchanged'){
   changed=true;b.activity={...b.activity,phase:'complete',revision:mode==='old-revision'?13:14,
    instance:mode==='other-instance'?'different-execution':b.activity.instance,
    source:{...b.activity.source,tabId:mode==='other-source'?99:tabId,documentId:'fresh',browserDocumentId:'fresh-browser',sequence:1}};
   await f.service.observed(tabId,b.id,{activity:b.activity,current:b.replyState});
  }
  return{...await request(tabId,message),activity:structuredClone(b.activity),confirmationBasis:'activity'};
 };
 await f.service.tick();assert.equal(f.values[W.KEY].leases.length,0);
 assert.equal(f.jobs().length,mode==='completed'?0:1);
 assert.equal(f.history().at(-1).reason,mode==='completed'?'assistant-complete':mode==='unchanged'?'no-data':'reconciliation-unconfirmed');
});
