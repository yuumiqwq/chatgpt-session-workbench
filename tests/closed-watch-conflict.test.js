'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./closed-watch-fixture.cjs');
const W=require('../closed-watch.js');
const {uuid}=require('./chatgpt-fixture.cjs');
const conflict=f=>{const send=f.browser.tabs.sendMessage;f.browser.tabs.sendMessage=async(...args)=>({...await send(...args),stateConflict:true,initialized:false});};
test('same unchanged state conflict pauses navigation durably; reopen/close cannot reset it, a new revision can',async()=>{
 const f=fixture();await f.service.recover();await f.close();conflict(f);
 f.advance();await f.service.tick();assert.equal(f.created.length,1);assert.equal(f.jobs().length,1);
 f.restart();await f.service.recover();f.advance();await f.service.tick();assert.equal(f.created.length,2);
 assert.equal(f.jobs().length,0);assert.equal(f.values[W.KEY].conflicts[0].revision,1);assert.equal(f.values[W.KEY].leases.length,0);
 f.restart();await f.service.recover();const tab=await f.open();await f.close(tab.id);
 for(let i=0;i<4;i++){f.advance();await f.service.tick();}assert.equal(f.created.length,2);
 // A new accepted business revision is different work, not a timer retry.
 f.values.sessionBookmarks.bookmarks[0].replyState.revision=2;
 const next=await f.open();await f.close(next.id);assert.equal(f.jobs().length,1);
 f.advance();await f.service.tick();assert.equal(f.created.length,3);
});
test('verified generating and transport failures keep normal three-minute tracking',async()=>{
 for(const kind of ['generating','transport']){
  const f=fixture();await f.service.recover();await f.close();
  if(kind==='transport')f.browser.tabs.sendMessage=async()=>{throw Error('transport unavailable');};
  for(let i=0;i<3;i++){f.advance();await f.service.tick();}
  assert.equal(f.created.length,3,kind);assert.equal(f.jobs().length,1,kind);assert.equal(f.values[W.KEY].conflicts?.length||0,0,kind);
 }
});

test('a stale nonce cannot stop tracking; a verified generation resets a prior conflict',async()=>{
 for(const mode of ['stale','reset']){
  const f=fixture();await f.service.recover();await f.close();const send=f.browser.tabs.sendMessage;let rounds=0;
  f.browser.tabs.sendMessage=async(...args)=>{const receipt=await send(...args);return mode==='stale'?{...receipt,requestId:'old',stateConflict:true}:
   rounds===1?receipt:{...receipt,stateConflict:true,initialized:false};};
  for(rounds=0;rounds<3;rounds++){f.advance();await f.service.tick();}
  assert.equal(f.created.length,3);assert.equal(f.jobs().length,1);assert.equal(f.values[W.KEY].conflicts?.length||0,0);
 }
});

test('an older paused bound Work reply is queued once when its chat is closed',async()=>{
 const f=fixture({open:false});
 const bookmark=f.values.sessionBookmarks.bookmarks[0], turn=uuid(10);
 bookmark.replyState={author:'assistant',phase:'complete',messageId:`work-${turn}-assistant`,userMessageId:`work-${turn}-user`,revision:7,observedAt:100};
 bookmark.activity={schema:1,phase:'unresolved',messageId:bookmark.replyState.messageId,revision:3,instance:'bound-work',generation:1,approval:0,baseReplyRevision:7,
  source:{tabId:1,browserDocumentId:'old-browser',documentId:'old-document',routeEpoch:1,sequence:1}};
 f.values[W.KEY]={schema:2,conflicts:[{id:bookmark.id,revision:7,activityRevision:3,activityInstance:'bound-work',at:f.now()}]};
 await f.service.recover();
 assert.equal(f.jobs().length,1);
 assert.equal(f.jobs()[0].dueAt,f.now()+W.INTERVAL);
 assert.equal(f.values[W.KEY].conflicts.length,0);
 assert.equal(f.created.length,0);
 conflict(f);
 for(let i=0;i<2;i++){f.advance();await f.service.tick();}
 assert.equal(f.created.length,2);assert.equal(f.jobs().length,0);
 f.restart();await f.service.recover();f.advance();await f.service.tick();
 assert.equal(f.created.length,2);assert.equal(f.jobs().length,0);
 assert.equal(f.values[W.KEY].conflicts.length,1);
});
