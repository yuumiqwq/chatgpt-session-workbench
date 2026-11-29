'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const L=require('../collection-lifecycle.js'),M=require('../model.js');
const {contentFixture,chat}=require('./chatgpt-fixture.cjs');
const flush=async()=>{for(let i=0;i<10;i++)await Promise.resolve();};
function locks(){
 const held=new Set(),pending=new Set();let gate=false;
 const api={request(name,options,callback){
  const ticket={name,options,start(){if(options.signal.aborted)return;pending.delete(ticket);held.add(ticket);Promise.resolve(callback()).then(()=>{held.delete(ticket);ticket.resolve();});}};
  const promise=new Promise((resolve,reject)=>{ticket.resolve=resolve;options.signal.addEventListener('abort',()=>{if(pending.delete(ticket))reject(Error('aborted'));});});
  pending.add(ticket);if(!gate)ticket.start();return promise;
 }};
 return{api,held,pending,block(){gate=true;},grant(){gate=false;for(const t of pending)t.start();}};
}
test('a collector lease is shared, coalesced and released when observation stops',async()=>{
 const f=locks(),lease=L.createPageLease({locks:f.api,name:'collector'});
 lease.set(true);lease.set(true);await flush();assert.equal(f.held.size,1);assert.equal(lease.snapshot().status,'held');
 assert.equal([...f.held][0].options.mode,'shared');lease.set(false);await flush();assert.equal(f.held.size,0);assert.equal(lease.snapshot().status,'idle');
 lease.set(true);await flush();assert.equal(f.held.size,1);lease.set(false);await flush();assert.equal(f.held.size,0);
});
test('a pending lock cannot outlive its route or release a newer lease',async()=>{
 const f=locks(),lease=L.createPageLease({locks:f.api,name:'collector'});f.block();lease.set(true);lease.set(false);lease.set(true);f.grant();await flush();
 assert.equal(f.held.size,1);assert.equal(f.pending.size,0);assert.equal(lease.snapshot().status,'held');lease.set(false);await flush();assert.equal(f.held.size,0);
});
test('unsupported or failed locks leave collection callable and can retry',async()=>{
 const absent=L.createPageLease({name:'collector'});absent.set(true);assert.deepEqual(absent.snapshot(),{supported:false,status:'idle'});
 let fail=true;const f=locks(),lease=L.createPageLease({name:'collector',locks:{request(...args){return fail?Promise.reject(Error('unavailable')):f.api.request(...args);}}});
 lease.set(true);await flush();assert.equal(lease.snapshot().status,'unavailable');fail=false;lease.set(true);await flush();assert.equal(lease.snapshot().status,'held');lease.set(false);
});
test('an abandoned or invalidated collector releases its lock without a foreground event',async()=>{
 const f=locks();let alive=true;const lease=L.createPageLease({locks:f.api,name:'collector',alive:()=>alive,ttlMs:15});
 lease.set(true);await new Promise(resolve=>setTimeout(resolve,30));assert.equal(f.held.size,0);
 lease.set(true);await flush();assert.equal(f.held.size,1);alive=false;lease.set(true);await flush();assert.equal(f.held.size,0);
});
function fixture(){
 const tabs=new Map([[1,{id:1,url:chat(1),autoDiscardable:true}],[2,{id:2,url:chat(2),autoDiscardable:false}],[3,{id:3,url:chat(3),autoDiscardable:true}]]),values={},calls=[];
 let state=M.addBookmark(M.addBookmark(M.emptyState(),{url:chat(1),title:'One'}),{url:chat(2),title:'Two'});
 const browser={storage:{session:{async get(){return structuredClone(values);},async set(data){Object.assign(values,structuredClone(data));}}},tabs:{async query(){return [...tabs.values()].map(t=>({...t}));},async get(id){if(!tabs.has(id))throw Error('closed');return {...tabs.get(id)};},async update(id,props){calls.push({id,props});Object.assign(tabs.get(id),props);return {...tabs.get(id)};}}};
 const repository={async dispatch(){return{state};}},service=()=>L.createService({browser,repository});
 return{tabs,values,calls,browser,service,get state(){return state;},clear(){state=M.emptyState();}};
}
test('only open collected chats receive protection, and preexisting browser flags are preserved',async()=>{
 const f=fixture(),s=f.service();await s.sync();assert.deepEqual(f.calls,[{id:1,props:{autoDiscardable:false}}]);
 assert.equal(f.tabs.get(3).autoDiscardable,true);assert.deepEqual(await s.snapshot(),[{tabId:1,previous:true}]);
 f.clear();await s.sync();assert.equal(f.tabs.get(1).autoDiscardable,true);assert.equal(f.tabs.get(2).autoDiscardable,false);assert.deepEqual(await s.snapshot(),[]);
});
test('navigation releases the browser flag after a worker restart and closing removes the lease',async()=>{
 const f=fixture();await f.service().sync();f.tabs.get(1).url='https://example.org';await f.service().sync();assert.equal(f.tabs.get(1).autoDiscardable,true);
 f.tabs.get(1).url=chat(1);await f.service().sync();f.tabs.delete(1);const s=f.service();await s.sync();assert.deepEqual(await s.snapshot(),[]);
});
test('a route change while storage is pending cannot protect the new unrelated page',async()=>{
 const f=fixture(),s=f.service(),save=f.browser.storage.session.set;let once=true;
 f.browser.storage.session.set=async data=>{await save(data);if(once){once=false;f.tabs.get(1).url='https://example.org';void s.sync();}};
 await s.sync();assert.equal(f.tabs.get(1).autoDiscardable,true);assert.equal(f.calls.length,0);assert.deepEqual(await s.snapshot(),[]);
});
test('a failed durable write does not make a browser flag change with no restoration record',async()=>{
 const f=fixture(),s=f.service();f.browser.storage.session.set=async()=>{throw Error('storage failed');};await assert.rejects(s.sync(),/storage failed/);assert.equal(f.calls.length,0);
});
test('protected chats can collect even before a valid reply mounts, and leaving the route releases the lock',async()=>{
 const f=locks(),state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Empty loading chat'});
 const page=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){g.context.navigator={locks:f.api};g.context.AbortController=AbortController;g.document.hidden=true;g.document.visibilityState='hidden';}});
 for(let i=0;i<15;i++)await page.advance(100);
 assert.equal(f.held.size,1);const d=await page.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'});assert.equal(d.collection.lifecycle.status,'held');
 page.context.location.href='https://chatgpt.com/';await page.mutate();for(let i=0;i<10;i++)await page.advance(100);assert.equal(f.held.size,0);
});
test('open removed chats acquire the lease and pagehide releases it',async()=>{
 const f=locks(),removed=M.removeBookmark(M.addBookmark(M.emptyState(),{url:chat(1),title:'Removed'}),M.normalizeURL(chat(1)).id),{archive,...active}=removed;
 const page=await contentFixture({initial:{sessionBookmarks:active,sessionBookmarksRemoved:{version:1,archive}},beforeStart(g){g.context.navigator={locks:f.api};g.context.AbortController=AbortController;g.work(1);}});
 for(let i=0;i<15;i++)await page.advance(100);assert.equal(f.held.size,1);
 await page.emitWindow('pagehide');await flush();assert.equal(f.held.size,0);
});
