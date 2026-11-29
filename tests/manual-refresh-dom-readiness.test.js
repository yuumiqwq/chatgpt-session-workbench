'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,chat}=require('./session-refresh-fixture.cjs');
const R=require('../session-refresh.js');
for(const mode of ['ready','temporary-ready','parsing','pending-navigation','missing-ready-proof','wrong-nonce','state-conflict','reload-race'])test('manual refresh of committed DOM while browser loading: '+mode,async()=>{
 const f=fixture([chat(1)],mode==='temporary-ready'?[]:[chat(1)]),send=f.browser.tabs.sendMessage;
 if(mode==='temporary-ready'){const create=f.browser.tabs.create;f.browser.tabs.create=async options=>{const tab=await create(options);f.tabs.get(tab.id).status='loading';return {...tab,status:'loading'};};}
 else f.tabs.get(1).status='loading';
 if(mode==='pending-navigation')f.tabs.get(1).pendingUrl=chat(1);
 let reads=0;
 f.browser.tabs.sendMessage=async(id,message)=>{
  if(id!==1&&mode!=='temporary-ready')throw Error('no fixture fallback receiver');
  const r=await send(id,message);if(message.action!=='rescan')return r;reads++;
  r.progress={readyState:mode==='parsing'?'loading':'interactive',resources:1,lastResourceAt:10};
  if(mode==='missing-ready-proof')delete r.progress;
  if(mode==='wrong-nonce')r.requestId='stale';
  if(mode==='state-conflict'){r.initialized=false;r.stateConflict=true;}
  if(mode==='reload-race')await f.browser.tabs.onUpdated.emit(1,{status:'loading'});
  return r;
 };
 const service=R.createService({browser:f.browser,repository:{dispatch:async()=>({state:structuredClone(f.state)})},timeoutMs:70,pollMs:2,settleMs:0,stableMs:0});
 const result=await service.run(1);
 if(['ready','temporary-ready'].includes(mode)){assert.ok(reads>0);assert.equal(result.success,1);assert.equal(f.created.length,mode==='ready'?0:1);assert.equal(f.removed.length,f.created.length);assert.equal(result.details[0].storageVerified,true);}
 else {assert.equal(result.success,0);if(mode==='pending-navigation')assert.equal(reads,0);}
 assert.equal(f.reloads.length,0,'loading/selected source must never reload');
 assert.equal(f.removed.includes(1),false,'source remains open');
});
