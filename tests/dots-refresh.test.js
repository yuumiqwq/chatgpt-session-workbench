'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const root=process.env.WORKBENCH_TEST_ROOT||path.resolve(__dirname,'..');
const R=require(path.join(root,'session-refresh.js')),D=require(path.join(root,'dots.js')),P=require('../preferences.js');
const {fixture}=require('./session-refresh-fixture.cjs'),version=require('../manifest.json').version;
const url='https://chatgpt.com/dots/home';
function setup(unread=0){
 const f=fixture([url,url,url],[]),session={},storage=f.browser.storage.local;
 f.saved[P.MANUAL_PRO_KEY]=true;
 f.browser.storage.session={get:async()=>structuredClone(session),set:async v=>Object.assign(session,structuredClone(v))};
 f.dots=D.createService({browser:f.browser});let documentId='document-one';
 f.browser.tabs.sendMessage=async(id,m)=>{
  f.probes.push({id,message:m});const tab=f.tabs.get(id),sampledAt=Date.now();
  const base={id:m.id,version,url:tab.url,documentId,requestId:m.requestId,sampledAt,safeToReload:true};
  if(m.action==='version')return base;
  const accepted=Number.isSafeInteger(unread)&&await f.dots.observeUnread(tab,unread,()=>true,{sampledAt,requestId:m.requestId,documentId});
  return {...base,unread,initialized:accepted,submitted:accepted,noData:!Number.isSafeInteger(unread)};
 };
 const reload=f.browser.tabs.reload;f.browser.tabs.reload=async id=>{await reload(id);documentId='document-two';};
 const make=()=>R.createService({browser:f.browser,repository:{dispatch:async()=>({state:structuredClone(f.state)})},codexStatus:f.codexStatus,
  reserveDots:(t,r)=>f.dots.reserveSample(t,r),cancelDots:id=>f.dots.cancelSample(id),commitDots:(t,r,w)=>f.dots.commitManual(t,r,w),timeoutMs:80,pollMs:2});
 f.service=make();return {...f,session,make,setCount:n=>unread=n};
}
test('all Dots aliases form one journal target and one load; zero is a verified sample retained after temporary cleanup',async()=>{
 const f=setup(0),result=await f.service.run({windowId:8});
 assert.deepEqual([result.total,result.success,result.failed,result.skipped],[1,1,0,0]);assert.equal(f.created.length,1);
 assert.equal(f.reloads.length,0);assert.equal(f.removed.length,1);assert.equal(result.details[0].aliases.length,3);
 assert.equal(f.saved.sessionBookmarksRefresh.details.length,1);assert.equal(result.details[0].unreadAvailable,true);
 await f.dots.forgetTab(f.created[0].id);assert.equal((await f.dots.refresh(8)).unread,0);
 assert.equal((await f.dots.refresh(9)).unread,null);
 assert.equal((await D.createService({browser:f.browser}).refresh(8)).unread,0);
});
test('unknown and wrong-document receipts fail honestly with aliases and no second page load',async()=>{
 for(const mode of ['unknown','old-document','unreserved']){
  const f=setup(mode==='unknown'?null:7),send=f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage=async(id,m)=>{const r=await send(id,m);if(m.action==='rescan'&&mode==='old-document')r.documentId='retired';return r;};
  if(mode==='unreserved')f.dots.reserveSample=()=>{};
  const r=await f.service.run({windowId:8});assert.equal(r.failed,1,mode);assert.equal(r.success,0);assert.equal(r.total,1);
  assert.equal(r.details[0].aliases.length,3);assert.equal(f.created.length,1);assert.equal(f.removed.length,1);
 }
});

test('a no-data Dots refresh retains its sanitized native structure before closing the temporary document',async()=>{
 const f=setup(null),send=f.browser.tabs.sendMessage;
 f.browser.tabs.sendMessage=async(...args)=>({...await send(...args),dots:{unread:null,navCount:1,matchingNavCount:0,matchingButtonCount:0,nativeButtonCount:2,
  candidates:[{orbit:true,cycle:true,numericLeaves:[1],private:'PRIVATE'}],private:'PRIVATE'}});
 const result=await f.service.run({windowId:8});assert.equal(result.failed,1);assert.equal(result.details[0].reason,'no-data');
 assert.equal(result.details[0].dots.matchingNavCount,0);assert.equal(result.details[0].dots.candidates[0].numericLeaves[0],1);
 assert.equal(result.cleanup.closed,1);assert.equal(JSON.stringify(f.saved.sessionBookmarksRefresh).includes('PRIVATE'),false);
});
test('existing background home reloads only once, while temporary adoption, navigation or window transfer retain the page',async()=>{
 const f=setup(8);f.tabs.set(4,{id:4,url:'https://chatgpt.com/',windowId:8,active:false,status:'complete'});
 assert.equal((await f.service.run({windowId:8})).success,1);assert.deepEqual(f.reloads,[4]);assert.equal(f.created.length,0);
 for(const mode of ['claim','navigate','window','active']){
  const g=setup(8),send=g.browser.tabs.sendMessage;let changed=false;
  g.browser.tabs.sendMessage=async(id,m)=>{
   const r=await send(id,m);if(!changed&&m.action==='rescan'){
    changed=true;if(mode==='claim')assert.equal(await g.service.adopt(id),true);
    if(mode==='window')g.tabs.get(id).windowId=9;
    else if(mode==='active')g.tabs.get(id).active=true;
    else g.tabs.get(id).url='https://chatgpt.com/c/00000001-abcd-4000-8000-123456789abc';
   }return r;
  };
  const r=await g.service.run({windowId:8});assert.equal(g.removed.length,0,mode);assert.equal(r.details[0].cleanup,'retained',mode);
 }
});
test('fresh same-valued passive sample replaces manual result, delayed/legacy/other-window values do not',async()=>{
 const f=setup(0),tab={id:3,windowId:8,url:'https://chatgpt.com/',active:true};f.tabs.set(3,tab);
 await f.dots.observeUnread(tab,7,()=>true,{sampledAt:Date.now()-1000});tab.active=true;
 // Protect this active page; the refresh creates its own home.
 assert.equal((await f.service.run({windowId:8})).success,1);assert.equal((await f.dots.refresh(8)).unread,0);
 const at=(await f.dots.refresh(8)).unreadObservedAt;
 await f.dots.observeUnread(tab,7);assert.equal((await f.dots.refresh(8)).unread,0);
 await new Promise(r=>setTimeout(r,3));await f.dots.observeUnread({...tab,id:9,windowId:9},99,()=>true,{sampledAt:Date.now()});
 assert.equal((await f.dots.refresh(8)).unread,0);
 await f.dots.observeUnread(tab,7,()=>true,{sampledAt:Date.now()});assert.equal((await f.dots.refresh(8)).unread,7);
 await f.dots.observeUnread(tab,6,()=>true,{sampledAt:at-1});assert.equal((await f.dots.refresh(8)).unread,7);
});
test('interrupted shared Dots journal recovers as one failed target',async()=>{
 const f=setup();f.saved.sessionBookmarksRefresh={schema:1,status:'running',runId:'old',details:[{id:'dots:home',kind:'dots',aliases:f.state.bookmarks.map(b=>b.id),result:'pending'}],leases:[],intents:[]};
 await f.make().recover();const j=f.saved.sessionBookmarksRefresh;assert.equal(j.failed,1);assert.equal(j.details.length,1);assert.equal(j.details[0].aliases.length,3);
});

test('0.4.20 intent recovery preserves original window ownership, including old intents without window evidence',async()=>{
 for(const mode of ['owned','moved','legacy','close-failed']){
  const f=setup(),marker='#workbench-refresh-intent-window',tab={id:90,windowId:mode==='moved'?9:8,url:'https://chatgpt.com/'+marker,active:false,status:'complete'};
  f.tabs.set(tab.id,tab);f.created.push(tab);
  if(mode==='close-failed')f.browser.tabs.remove=async()=>{throw Error('close refused');};
  f.saved.sessionBookmarksRefresh={schema:1,status:'running',runId:'old',details:[{id:'dots:home',kind:'dots',aliases:f.state.bookmarks.map(b=>b.id),result:'pending'}],leases:[],
   intents:[{marker,scope:'entry-unread',ids:['dots:home'],...(mode==='legacy'?{}:{windowId:8})}]};
  await f.make().recover();
  if(mode==='close-failed'){
   assert.equal(f.saved.sessionBookmarksRefresh.leases.length,1);assert.equal(f.saved.sessionBookmarksRefresh.details[0].cleanup,'failed');
   await assert.rejects(f.make().run({windowId:8}),/cleanup-pending/);assert.equal(f.created.length,1);continue;
  }
  assert.equal(f.tabs.has(90),mode!=='owned',mode);assert.deepEqual(f.removed,mode==='owned'?[90]:[],mode);
  const j=f.saved.sessionBookmarksRefresh;assert.equal(j.details.length,1);assert.equal(j.details[0].cleanup,mode==='owned'?'closed':'ownership-unverified');
  assert.deepEqual(j.leases,[],'abandoned ownership must not block another refresh');
  const retained=structuredClone(f.tabs.get(90));assert.equal((await f.make().run({windowId:8})).success,1);
  assert.deepEqual(f.tabs.get(90),retained);assert.deepEqual(f.reloads,[]);
  assert.equal(f.removed.includes(90),mode==='owned');
 }
});

test('0.4.20 cancelled manual sample cannot commit across preference, read, or write awaits; queued replacement wins',async()=>{
 for(const point of ['preference','read','write'])for(const operation of ['cancel','forget']){
  const f=setup(),tab={id:4,windowId:8,url:'https://chatgpt.com/',active:false},at=Date.now();f.tabs.set(tab.id,tab);
  const key='sessionBookmarksDotsManual',previous={windowId:8,unread:3,observedAt:at-1};f.session[key]={8:previous};
  const receipt={requestId:'old',documentId:'old-doc',sampledAt:at,unread:7};
  f.dots.reserveSample(tab,{...receipt,sentAt:at,expiresAt:at+10000});await f.dots.observeUnread(tab,7,()=>true,receipt);
  const manualWrites=[],set=f.browser.storage.session.set;
  f.browser.storage.session.set=async value=>{if(value[key])manualWrites.push(structuredClone(value[key]));return set(value);};
  let release,entered;const gate=new Promise(r=>entered=r);
  const storage=point==='preference'?f.browser.storage.local:f.browser.storage.session;
  const method=point==='write'?'set':'get',original=storage[method];let held=false;
  storage[method]=async(...args)=>{
   if(!held&&(point==='preference'||method==='get'&&args[0]===key||method==='set'&&args[0][key])){
    held=true;entered();await new Promise(r=>release=r);
   }return original(...args);
  };
  const committing=f.dots.commitManual(tab,receipt,8);await gate;
  const cleanup=operation==='forget'?f.dots.forgetTab(tab.id):(f.dots.cancelSample(tab.id),Promise.resolve());
  const next={requestId:'new',documentId:'new-doc',sampledAt:Date.now(),unread:9};let replacement;
  if(point==='write'){
   f.dots.reserveSample(tab,{...next,sentAt:next.sampledAt,expiresAt:next.sampledAt+10000});
   replacement=f.dots.observeUnread(tab,9,()=>true,next).then(accepted=>{assert.equal(accepted,true);return f.dots.commitManual(tab,next,8);});
  }
  release();assert.equal(await committing,false,point+'/'+operation);await cleanup;
  if(replacement){assert.equal(await replacement,true);assert.deepEqual(manualWrites.map(v=>v[8]?.unread),[7,3,9]);}
  else{
   assert.deepEqual(f.session[key][8],previous,point+'/'+operation+' cannot change the prior snapshot');
   f.dots.reserveSample(tab,{...next,sentAt:next.sampledAt,expiresAt:next.sampledAt+10000});
   assert.equal(await f.dots.observeUnread(tab,9,()=>true,next),true);assert.equal(await f.dots.commitManual(tab,next,8),true);
  }
  assert.equal((await f.dots.refresh(8)).unread,9);
 }
});

test('0.4.20 a second same-valued passive read can retake the window from a newer different source',async()=>{
 const f=setup(),key='sessionBookmarksDotsManual',t1=Date.now()-10,t2=t1+1,t3=t1+2,t4=t1+3;
 const a={id:1,windowId:8,url:'https://chatgpt.com/',active:false},b={...a,id:2};f.tabs.set(1,a);f.tabs.set(2,b);
 f.session[key]={8:{windowId:8,unread:0,observedAt:t1}};
 await f.dots.observeUnread(a,7,()=>true,{sampledAt:t2});await f.dots.observeUnread(b,6,()=>true,{sampledAt:t3});
 assert.equal((await f.dots.refresh(8)).unread,6);
 await f.dots.observeUnread(a,7,()=>true,{sampledAt:t4});const result=await f.dots.refresh(8);
 assert.equal(result.unread,7);assert.equal(result.unreadObservedAt,t4);
});
