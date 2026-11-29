'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const R=require('../session-refresh.js');
const {fixture,chat}=require('./session-refresh-fixture.cjs');
function create(f,opts={}) {
  return R.createService({browser:f.browser,repository:{async dispatch(action){
    assert.equal(action,'load');return {state:structuredClone(f.state)};
  }},codexStatus:f.codexStatus,timeoutMs:140,pollMs:5,settleMs:65,stableMs:20,...opts});
}
function current(f,reply) {f.state.bookmarks[0].replyState={...reply,observedAt:Date.now()};}
function wire(f) {
  const send=f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage=async(id,message)=>{
    const result=await send(id,message),reply=f.state.bookmarks[0].replyState;
    return {...result,replyState:{...reply},storedRevision:reply.revision,
      progress:{resources:1,lastResourceAt:42},initialized:true};
  };
}
const user={author:'user',phase:'complete',revision:1,messageId:'new-user',userMessageId:'new-user'};
const assistant={author:'assistant',phase:'complete',revision:2,messageId:'new-answer',userMessageId:'new-user'};
test('067 a freshly hydrated user tail cannot prematurely finish all-session refresh',async()=>{
  const f=fixture([chat(1)],[]);current(f,user);wire(f);
  const original=f.browser.tabs.sendMessage;const started=Date.now();
  f.browser.tabs.sendMessage=async(...args)=>{
    if(Date.now()-started>=45)current(f,assistant);
    return original(...args);
  };
  const result=await create(f).run();
  assert.equal(result.success,1,JSON.stringify(result.details));
  assert.equal(result.details[0].observation.phase,'complete');
  assert.equal(result.details[0].storageVerified,true);
  assert.ok(result.details[0].transport.attempts>=3);
  assert.ok(result.details[0].timeline.some(t=>t.stage==='awaiting-assistant-hydration'));
  assert.ok(Date.now()-started>=65);
  assert.deepEqual(f.removed,[100]);
});
test('067 a real last user without assistant stays unverified instead of false success',async()=>{
  const f=fixture([chat(1)],[]);current(f,user);wire(f);
  const saved=structuredClone(f.state);
  const result=await create(f,{timeoutMs:65,settleMs:20,stableMs:10}).run();
  assert.equal(result.success,0);
  assert.equal(result.skipped,1,JSON.stringify(result.details));
  assert.equal(result.details[0].reason,'assistant-not-hydrated');
  assert.equal(result.details[0].verification,'saved-unverified');
  assert.deepEqual(f.state,saved);
  assert.deepEqual(f.removed,[100]);
});
test('067 old confirmed assistant is not accepted before later history hydration',async()=>{
  const f=fixture([chat(1)],[]);const original=f.browser.tabs.sendMessage,started=Date.now();
  f.browser.tabs.sendMessage=async(...args)=>{
    if(Date.now()-started>=28)current(f,assistant);
    const data=await original(...args),reply=f.state.bookmarks[0].replyState;
    return {...data,replyState:{...reply},storedRevision:reply.revision,
      progress:{resources:Date.now()-started<28?0:1,lastResourceAt:42},initialized:true};
  };
  const result=await create(f,{settleMs:80,stableMs:20}).run();
  assert.equal(result.success,1,JSON.stringify(result.details));
  assert.equal(f.state.bookmarks[0].replyState.messageId,'new-answer');
  assert.equal(result.details[0].observation.revision,2);
  assert.ok(result.details[0].timeline.some(t=>t.stage==='settling-reply-hydration'));
});
