'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const R=require('../session-refresh.js'),{fixture,chat}=require('./session-refresh-fixture.cjs');

for(const change of ['project-route','same-url-reload','collector-document'])test('owned refresh restarts verification after initial '+change,async()=>{
 const f=fixture([chat(1)],[]),send=f.browser.tabs.sendMessage;let scans=0,confirmed=[],tickets=0,ended=[];
 f.browser.tabs.sendMessage=async(id,message)=>{
  const receipt=await send(id,message);if(message.action!=='rescan')return receipt;
  scans++;
  if(scans===1)return {...receipt,initialized:false};
  if(scans===2&&change!=='collector-document'){
   const tab=f.tabs.get(id);if(change==='project-route')tab.url=chat(1).replace('/c/','/g/g-project/c/');
   await f.browser.tabs.onUpdated.emit(id,change==='project-route'?{url:tab.url}:{status:'loading'});
   return {...receipt,documentId:'old-document'};
  }
  return {...receipt,documentId:scans>=2?'new-document':receipt.documentId,routeEpoch:2};
 };
 const service=R.createService({browser:f.browser,repository:{dispatch:async()=>({state:structuredClone(f.state)})},timeoutMs:150,pollMs:2,settleMs:0,stableMs:0,
  beginConfirmation:async()=>++tickets,endConfirmation:t=>ended.push(t),confirmReceipt:async(t,{receipt})=>{confirmed.push({t,documentId:receipt.documentId});return true;}});
 const report=await service.run();assert.equal(report.success,1,JSON.stringify(report.details));assert.equal(report.details[0].documentRestarts,1);
 assert.equal(f.created.length,1);assert.equal(f.removed.length,1);assert.equal(confirmed.length,1);assert.equal(confirmed[0].documentId,'new-document');
 assert.equal(tickets,2);assert.deepEqual(ended,[1,2]);assert.ok(scans>=3);
});

for(const mode of ['existing-page','different-conversation','user-adopted','repeated-reload'])test('refresh retains cancellation for '+mode,async()=>{
 const f=fixture([chat(1)],mode==='existing-page'?[chat(1)]:[]),send=f.browser.tabs.sendMessage;let scans=0,service;
 f.browser.tabs.sendMessage=async(id,message)=>{
  const receipt=await send(id,message);if(message.action!=='rescan')return receipt;scans++;
  if(mode==='different-conversation')f.tabs.get(id).url=chat(2);
  if(mode==='user-adopted'){f.tabs.get(id).active=true;await service.adopt(id);}
  await f.browser.tabs.onUpdated.emit(id,{status:'loading'});return receipt;
 };
 service=R.createService({browser:f.browser,repository:{dispatch:async()=>({state:structuredClone(f.state)})},timeoutMs:150,pollMs:2,settleMs:0,stableMs:0});
 const report=await service.run();assert.equal(report.success,0);assert.ok(scans<=3,'bounded document restarts');
 if(mode==='existing-page'){assert.equal(f.created.length,0);assert.equal(f.removed.length,0);}
 else if(mode==='user-adopted'){assert.equal(f.removed.length,0);assert.equal(report.details[0].cleanup,'retained');}
 else {assert.equal(f.created.length,1);assert.equal(f.removed.length,1);}
});
