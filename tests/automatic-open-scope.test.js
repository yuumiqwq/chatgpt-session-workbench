'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,chat}=require('./closed-watch-fixture.cjs');
const W=require('../closed-watch.js'),M=require('../model.js');
const id=M.normalizeURL(chat(1)).id;
const source=f=>({tabId:1,url:chat(1),windowId:1,revision:f.values.sessionBookmarks.bookmarks[0].replyState.revision,documentId:'source',routeEpoch:1});
const create=options=>fixture({...options,serviceOptions:{allowOpenedRecovery:false,...options?.serviceOptions}});

for(const phase of ['generating','complete'])for(const mode of ['opened-recovery','marker-reconcile'])
test('an open source cannot create an automatic collector: '+phase+'/'+mode,async()=>{
 const f=create();f.values.sessionBookmarks.bookmarks[0].replyState.phase=phase;await f.service.recover();
 const before=structuredClone(f.tabs.get(1));
 assert.equal(await f.service.requestRecovery({...source(f),mode}),false);
 f.advance();await f.service.tick();assert.deepEqual(f.tabs.get(1),before);
 assert.equal(f.created.length,0);assert.equal(f.jobs().length,0);
});

for(const mode of ['opened-recovery','marker-reconcile'])test('upgrade retires persisted open-source jobs: '+mode,async()=>{
 const f=create({stored:{[W.KEY]:{schema:2,jobs:[{id,mode,source:{tabId:1,url:chat(1),windowId:1},revision:1,dueAt:0,attempts:0}],live:[{id,tabId:1}],leases:[]}}});
 await f.service.recover();f.advance();await f.service.tick();
 assert.equal(f.jobs().length,0);assert.equal(f.created.length,0);assert.ok(f.tabs.has(1));
});

test('a genuinely closed generating source still gets checked and its untouched collector closes',async()=>{
 const f=create();await f.service.recover();await f.close();assert.equal(f.jobs().length,1);
 f.browser.tabs.sendMessage=async(tabId,message)=>{
  await f.complete();const saved=f.values.sessionBookmarks.bookmarks[0].replyState;
  return{version:require('../manifest.json').version,url:f.tabs.get(tabId).url,id,requestId:message.requestId,sampledAt:f.now(),initialized:true,storedRevision:saved.revision,replyState:structuredClone(saved)};
 };
 f.advance();await f.service.tick();assert.equal(f.created.length,1);assert.deepEqual(f.closed,[100]);
 assert.equal(f.jobs().length,0);assert.equal(f.values[W.KEY].leases.length,0);
});

test('closing a completed source does not schedule another page',async()=>{
 const f=create();await f.service.recover();await f.complete();await f.close();f.advance();await f.service.tick();
 assert.equal(f.jobs().length,0);assert.equal(f.created.length,0);
});

for(const active of [false,true])test('upgrade cleans an old owned collector while preserving an active one: '+active,async()=>{
 const marker='#workbench-refresh-closed-old';
 const f=create({stored:{[W.KEY]:{schema:2,jobs:[{id,mode:'marker-reconcile',source:{tabId:1,url:chat(1),windowId:1},revision:1,dueAt:0}],
  live:[{id,tabId:1}],leases:[{id,tabId:100,windowId:1,kind:'tab',ready:true,marker,adopted:false}]}}});
 f.tabs.set(100,{id:100,url:chat(1)+marker,windowId:1,active,status:'complete'});
 await f.service.recover();await f.service.tick();assert.equal(f.tabs.has(100),active);
 assert.equal(f.jobs().length,0);assert.equal(f.created.length,0);assert.equal(f.values[W.KEY].leases.length,0);
});
