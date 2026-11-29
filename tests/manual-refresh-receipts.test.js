'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,chat}=require('./session-refresh-fixture.cjs');
for(const mode of ['ready','parsing','pending','late-navigation'])test('manual confirmation uses this collector DOM proof while browser resources load: '+mode,async()=>{
 const f=require('./closed-watch-fixture.cjs').fixture(),b=f.values.sessionBookmarks.bookmarks[0];b.replyState.phase='complete';await f.service.recover();f.tabs.get(1).status='loading';
 if(mode==='pending')f.tabs.get(1).pendingUrl=chat(1);
 const token=await f.service.beginManual({id:b.id,runId:'ready',sources:[f.tabs.get(1)],baseline:b.replyState});
 const receipt={initialized:true,id:b.id,url:chat(1),documentId:'d',routeEpoch:1,requestId:'ready:1:1',sampledAt:f.now(),storedRevision:1,replyState:{...b.replyState},progress:{readyState:mode==='parsing'?'loading':'interactive'}};
 if(mode==='late-navigation'){const get=f.browser.windows.get;f.browser.windows.get=async(...a)=>{await f.service.cancelSource(1);return get(...a);};}
 assert.equal(await f.service.confirmManual(token,{receipt,requestId:receipt.requestId,sentAt:f.now(),collectorTabId:1}),mode==='ready');
 assert.equal((await f.service.confirmations()).length,mode==='ready'?1:0);
});
for(const mode of ['single-reload','multi-rescan'])test('0.4.27 '+mode+' failure gets one shared isolated receipt',async()=>{
 const f=fixture([chat(1)],mode==='multi-rescan'?[chat(1),chat(1)]:[chat(1)]),send=f.browser.tabs.sendMessage;
 for(const tab of f.tabs.values())tab.active=false;
 f.browser.windows={get:async()=>({focused:false})};
 f.browser.tabs.sendMessage=async(id,m)=>id>=100?send(id,m):({...await send(id,m),safeToReload:mode==='single-reload',initialized:false,noData:true});
 const r=await f.service.run();assert.equal(r.success,1);assert.equal(f.created.length,1);assert.equal(f.removed.length,1);
 assert.equal(r.details[0].method,'isolated-rescan');if(mode==='single-reload')assert.deepEqual(f.reloads,[1]);
});
test('0.4.27 manual completed receipt can confirm a frozen original without faking its health',async()=>{
 const {fixture:closedFixture}=require('./closed-watch-fixture.cjs');const f=closedFixture();
 const b=f.values.sessionBookmarks.bookmarks[0];b.replyState.phase='complete';f.tabs.get(1).frozen=true;
 await f.service.recover();assert.equal(typeof f.service.beginManual,'function');
 const ticket=await f.service.beginManual({id:b.id,runId:'run27',sources:[{...f.tabs.get(1),documentId:'source',routeEpoch:1}],baseline:b.replyState});
 const receipt={initialized:true,id:b.id,url:chat(1),documentId:'temporary',routeEpoch:1,requestId:'run27:100:1',sampledAt:f.now(),storedRevision:b.replyState.revision,replyState:{...b.replyState}};
 assert.equal(await f.service.confirmManual(ticket,{receipt,requestId:receipt.requestId,sentAt:f.now(),collectorTabId:100}),true);
 assert.equal((await f.service.confirmations())[0].confirmed.phase,'complete');assert.equal(f.tabs.get(1).frozen,true);assert.deepEqual(f.jobs(),[]);
});

test('0.4.27 two healthy original copies confirm the entire group without a temporary page',async()=>{
 const f=fixture([chat(1)],[chat(1),chat(1)]);
 const repository={dispatch:async()=>({state:structuredClone(f.state)})};
 let service;const closed=require('../closed-watch.js').createService({browser:f.browser,repository,isOtherTemporary:t=>service?.isTemporary(t),sourceHealth:async()=>({invalidation:null}),startupRestoreMs:0});
 service=require('../session-refresh.js').createService({browser:f.browser,repository,timeoutMs:100,pollMs:2,settleMs:0,stableMs:0,
 beginConfirmation:v=>closed.beginManual(v),confirmReceipt:(t,v)=>closed.confirmManual(t,v),endConfirmation:t=>closed.endManual(t)});
 const r=await service.run();assert.equal(r.success,1,JSON.stringify(r.details));assert.equal(f.created.length,0);assert.equal(r.details[0].pages.length,2);
 assert.equal(r.details[0].pages.every(p=>p.result==='success'),true);assert.equal((await closed.confirmations()).length,1);
});

for(const operation of ['get','reload'])test('027 original '+operation+' rejection gets one isolated fallback after identity recheck',async()=>{
 const f=fixture([chat(1)],[chat(1)]),send=f.browser.tabs.sendMessage,get=f.browser.tabs.get;f.tabs.get(1).active=false;
 f.browser.tabs.sendMessage=async(...a)=>({...await send(...a),safeToReload:true});
 if(operation==='reload')f.browser.tabs.reload=async()=>{throw Error('denied');};
 else {let failed=false;f.browser.tabs.get=async id=>{if(id===1&&!failed){failed=true;throw Error('temporary failure');}return get(id);};}
 const r=await f.service.run();assert.equal(r.success,1,JSON.stringify(r.details));assert.equal(f.created.length,1);assert.equal(f.removed.length,1);
});

test('027 a late new-user notice during final manual authorization rejects the receipt',async()=>{
 const f=require('./closed-watch-fixture.cjs').fixture();const b=f.values.sessionBookmarks.bookmarks[0];b.replyState.phase='complete';await f.service.recover();
 const token=await f.service.beginManual({id:b.id,runId:'run27',sources:[f.tabs.get(1)],baseline:b.replyState});
 const receipt={initialized:true,id:b.id,url:chat(1),documentId:'d',routeEpoch:1,requestId:'run27:100:1',sampledAt:f.now(),storedRevision:1,replyState:{...b.replyState}};
 const get=f.browser.windows.get;let reads=0;f.browser.windows.get=async(...a)=>{const w=await get(...a);if(++reads===2)void f.service.sourceChanged(1,{author:'user',phase:'complete',messageId:'new',userMessageId:'new'});return w;};
 assert.equal(await f.service.confirmManual(token,{receipt,requestId:receipt.requestId,sentAt:f.now(),collectorTabId:100}),false);assert.equal((await f.service.confirmations()).length,0);
 assert.equal(f.service.manualFailure(token),'source-observation-changed');
});
for(const mode of ['source-peer-changed','source-document-changed','receipt-state-changed'])test('unchanged receipt fields retain the actual final rejection reason: '+mode,async()=>{
 let health={documentId:'original',routeEpoch:1};
 const f=require('./closed-watch-fixture.cjs').fixture({serviceOptions:{sourceHealth:async()=>health}}),b=f.values.sessionBookmarks.bookmarks[0];
 b.replyState.phase='complete';await f.service.recover();
 const token=await f.service.beginManual({id:b.id,runId:'reason',sources:[f.tabs.get(1)],baseline:b.replyState});
 const receipt={initialized:true,id:b.id,url:chat(1),documentId:'temporary',routeEpoch:1,requestId:'reason:100:1',sampledAt:f.now(),storedRevision:1,replyState:{...b.replyState}};
 if(mode==='source-peer-changed')f.tabs.set(2,{...f.tabs.get(1),id:2});
 if(mode==='source-document-changed')health={documentId:'replacement',routeEpoch:1};
 if(mode==='receipt-state-changed')f.values.sessionBookmarks.bookmarks[0].replyState.revision++;
 assert.equal(await f.service.confirmManual(token,{receipt,requestId:receipt.requestId,sentAt:f.now(),collectorTabId:100}),false);
 assert.equal(f.service.manualFailure(token),mode);
});
test('027 a valid 1.8 second rescan fits the bounded manual reply budget',async()=>{
 const f=fixture([chat(1)],[chat(1)]),send=f.browser.tabs.sendMessage;
 f.browser.tabs.sendMessage=async(...a)=>{if(a[1].action==='rescan')await new Promise(r=>setTimeout(r,1800));return send(...a);};
 const r=require('../session-refresh.js').createService({browser:f.browser,repository:{dispatch:async()=>({state:structuredClone(f.state)})},timeoutMs:2300,settleMs:0,stableMs:0,pollMs:5});
 const start=Date.now(),result=await r.run();assert.equal(result.success,1);assert.equal(f.created.length,0);assert.ok(Date.now()-start<4600);
});

for(const mode of ['selected-other-window','late-interaction'])test('027 '+mode+' never reloads original even with safe preflight',async()=>{
 const f=fixture([chat(1)],[chat(1)]),send=f.browser.tabs.sendMessage;f.tabs.get(1).active=mode==='selected-other-window';
 f.browser.tabs.sendMessage=async(...a)=>({...await send(...a),safeToReload:true});
 if(mode==='late-interaction')f.browser.windows.get=async()=>{await f.service.adopt(1);return{focused:false};};
 assert.equal((await f.service.run()).success,1);assert.deepEqual(f.reloads,[]);assert.deepEqual(f.created,[]);
});
for(const mutation of ['nonce','document','route','time','stored-revision'])test('027 rejects modern receipt with invalid '+mutation,async()=>{
 const f=fixture([chat(1)],[]),send=f.browser.tabs.sendMessage;f.browser.tabs.sendMessage=async(...a)=>{const r=await send(...a);if(mutation==='nonce')r.requestId='old';if(mutation==='document')delete r.documentId;if(mutation==='route')r.routeEpoch=null;if(mutation==='time')r.sampledAt=1;if(mutation==='stored-revision')delete r.storedRevision;return r;};
 assert.equal((await f.service.run()).success,0);assert.equal(f.created.length,1);assert.equal(f.removed.length,1);
});

for(const mode of ['single-rescan','single-reload','multi-rescan'])test('027 '+mode+' state conflict shares one strictly validated temporary retry',async()=>{
 const f=fixture([chat(1)],mode==='multi-rescan'?[chat(1),chat(1)]:[chat(1)]),send=f.browser.tabs.sendMessage;for(const t of f.tabs.values())t.active=false;
 f.browser.tabs.sendMessage=async(id,m)=>id>=100?send(id,m):({...await send(id,m),safeToReload:mode==='single-reload',initialized:false,stateConflict:true});
 const r=await f.service.run();assert.equal(r.success,1,JSON.stringify(r.details));assert.equal(f.created.length,1);assert.equal(f.removed.length,1);
});
