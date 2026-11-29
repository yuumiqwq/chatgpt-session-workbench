'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const R = require('../opened-refresh.js');
const version=require('../manifest.json').version;
const chat = n => `https://chatgpt.com/c/${String(n).padStart(8,'0')}-abcd-4000-8000-123456789abc`;
function event() { const callbacks = new Set(); return { addListener(fn) { callbacks.add(fn); }, removeListener(fn) { callbacks.delete(fn); }, emit(...args) { for (const fn of [...callbacks]) fn(...args); }, get size() { return callbacks.size; } }; }
function fixture(count = 3) {
  const values = { sessionBookmarksRefresh: { untouched: true } }, writes = [], rescans = [], alarms = new Map(), created = [];
  const tabs = new Map(Array.from({length:count},(_,i)=>[i+1,{id:i+1,windowId:1,url:chat(i+1),active:i===0,status:'complete'}]));
  const state = {bookmarks:Array.from({length:count},(_,i)=>({kind:'chatgpt',url:chat(i+1),id:'chatgpt:'+chat(i+1).split('/').pop(),replyState:{author:'assistant',phase:'generating',revision:1,messageId:'answer',userMessageId:'user'}}))};
  const windows = new Map([[1,{id:1,focused:true}]]);
  let concurrent=0, maximum=0, reads=0;
  const browser = {
    runtime:{getManifest:()=>({version})},
    alarms: { async get(name) { return structuredClone(alarms.get(name)); }, async create(name,schedule) { created.push({name,...schedule}); alarms.set(name,{name,...schedule,scheduledTime:180000}); } },
    windows: { async get(id) { return structuredClone(windows.get(id)); }, onFocusChanged:event() },
    tabs: { onActivated:event(),onUpdated:event(),onRemoved:event(),onDetached:event(),onAttached:event(),
      async query() { return [...tabs.values()].map(x=>({...x})); },
      async get(id) { if(!tabs.has(id))throw Error('closed');return {...tabs.get(id)}; },
      async sendMessage(id, message) {
        const base={id:message.id,url:tabs.get(id).url,requestId:message.requestId,version,documentId:`doc-${id}`,routeEpoch:1};
        if(message.action==='health')return {...base,currentValid:false};
        assert.equal(message.action,'rescan');rescans.push(id);concurrent++;maximum=Math.max(maximum,concurrent);
        await new Promise(r=>setTimeout(r,3));concurrent--;
        return {...base,sampledAt:browser.clock(),initialized:true,storedRevision:1,replyState:structuredClone(state.bookmarks.find(b=>b.id===message.id)?.replyState)};
      }
    },
    clock:Date.now,
    storage: {session:{async get(){return structuredClone(values);},async set(data){Object.assign(values,structuredClone(data));}}, local: {async get(){return structuredClone(values);},async set(data){writes.push(structuredClone(data));Object.assign(values,structuredClone(data));}} }
  };
  const repository={async dispatch(action,payload){assert.equal(action,'load');assert.equal(payload.activeOnly,true);reads++;return {state:structuredClone(state)};}};
  const service=R.createService({browser,repository,isTemporary:tab=>Boolean(tab.temporary),settleMs:100});
  return {service,browser,repository,state,tabs,windows,values,writes,rescans,alarms,created,get maximum(){return maximum;},get reads(){return reads;}};
}
test('072 alarm repeats every three minutes and worker recovery preserves its next tick',async()=>{
  const f=fixture();await f.service.recover();
  assert.deepEqual(f.created,[{name:R.ALARM,delayInMinutes:3,periodInMinutes:3}]);
  await f.service.recover();await R.createService({browser:f.browser,repository:f.repository}).recover();
  assert.equal(f.created.length,1);assert.deepEqual(f.rescans,[]);assert.equal(f.reads,0);
});

test('persisted conflict pause permits reads/repair but never reloads or opens a fallback',async()=>{
 const f=fixture(2),reloads=[],queued=[],repairs=[];let now=Date.now();
 f.browser.tabs.reload=async id=>reloads.push(id);
 f.browser.tabs.sendMessage=async(id,m)=>({id:m.id,url:chat(2),version,documentId:'doc',routeEpoch:1,requestId:m.requestId,
  sampledAt:now,initialized:false,stateConflict:true,noData:true,safeToReload:true});
 const service=R.createService({browser:f.browser,repository:f.repository,now:()=>now,isConflictPaused:async()=>true,
  repairReceiver:async id=>{repairs.push(id);return false;},requestRecovery:async source=>{queued.push(source);return true;}});
 await service.tick();now+=180000;const report=await service.tick();
 assert.equal(repairs.length,1);assert.deepEqual(reloads,[]);assert.deepEqual(queued,[]);
 assert.equal(report.items.find(i=>i.tabId===2).reason,'state-conflict-paused');
});
test('upgrade and browser startup delay all automatic budgets, while ordinary worker wake retains the existing deadline',async()=>{
 const C=require('../refresh-cadence.js');let now=1000000;const values={},writes=[];
 const storage={get:async()=>structuredClone(values),set:async x=>{writes.push(x);Object.assign(values,structuredClone(x));}};
 let c=C.createStore(storage,()=>now);await c.initialize();const first=values[C.KEY].notBefore;
 assert.equal((await c.claim('chatgpt:00000001-abcd-4000-8000-123456789abc','opened')).allowed,false);
 now+=60000;c=C.createStore(storage,()=>now);await c.initialize();assert.equal(values[C.KEY].notBefore,first);assert.equal(writes.length,1);
 await c.defer();assert.equal(values[C.KEY].notBefore,now+180000);
 now+=180000;assert.equal((await c.claim('chatgpt:00000001-abcd-4000-8000-123456789abc','closed')).allowed,true);
});

test('an unacknowledged retained tail uses the production version/preflight receiver before recovery',async()=>{
 const {contentFixture}=require('./chatgpt-fixture.cjs'),M=require('../model.js');
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'fixture'});
 state.bookmarks[0].replyState={author:'assistant',phase:'generating',messageId:'old-answer',userMessageId:'old-user',revision:4,observedAt:1};
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){g.work(2).heading.remove();}});
 for(let i=0;i<8;i++)await f.advance(100);
 assert.equal(f.bookmark(1).replyState.phase,'generating');
 const sent=[],reloads=[],tab={id:1,url:chat(1),windowId:1,active:false,status:'complete'};
 f.chrome.tabs.query=async()=>[tab];f.chrome.tabs.get=async()=>({...tab});
 f.chrome.tabs.reload=async id=>reloads.push(id);f.chrome.windows={get:async()=>({focused:true})};
 f.chrome.tabs.sendMessage=async(id,m)=>{
  sent.push(m.action);return new Promise(resolve=>{
   for(const listener of f.contentReceivers)if(listener(m,{id:'test',url:f.chrome.runtime.getURL('background.js')},resolve))return;
  });
 };
 const repository={dispatch:async()=>({state:structuredClone(f.values.sessionBookmarks)})};
 f.chrome.runtime.getManifest=()=>({version});
 const service=R.createService({browser:f.chrome,repository,timeoutMs:1500,now:f.now});
 await service.tick();assert.deepEqual(sent,['health','rescan']);assert.deepEqual(reloads,[]);
 await f.elapse(180000);await service.tick();assert.equal(sent.at(-1),'version');assert.deepEqual(reloads,[1]);
 assert.equal(f.bookmark(1).replyState.phase,'generating','reload request is not a completion observation');
});

test('stalled no-data can recover once with safe preflight; timeout, permission, foreground and completed transitions never reload',async()=>{
 for(const mode of ['stalled','missing','timeout','pending','permission','unsafe','foreground','complete']){
  const f=fixture(2),reloads=[];let now=Date.now();
  f.browser.tabs.reload=async id=>reloads.push(id);
  f.browser.tabs.sendMessage=async(id,m)=>{
   if(mode==='missing')throw Error('Receiving end does not exist.');
   if(mode==='timeout')return new Promise(()=>{});
   if(m.action==='version'){
    if(mode==='foreground'){f.tabs.get(id).active=true;f.browser.tabs.onActivated.emit({tabId:id});}
    if(mode==='complete')f.state.bookmarks[1].replyState.phase='complete';
    return {safeToReload:mode!=='unsafe',url:chat(2)};
   }
   return {id:m.id,url:chat(2),version,documentId:'doc',routeEpoch:1,requestId:m.requestId,sampledAt:now,initialized:false,pending:mode==='pending',noData:mode!=='pending',replyState:{phase:mode==='permission'?'awaiting_permission':'unknown'}};
  };
  if(mode==='permission')f.state.bookmarks[1].replyState.phase='awaiting_permission';
  f.browser.storage.local.get=async()=>structuredClone(f.values);
  const C=require('../refresh-cadence.js'),claim=C.createStore(f.browser.storage.local,()=>now).claim;
  const service=R.createService({browser:f.browser,repository:f.repository,timeoutMs:20,claim,now:()=>now});
  await service.tick();assert.deepEqual(reloads,[],mode+' first failure');now+=180000;await service.tick();
  assert.deepEqual(reloads,['stalled','pending'].includes(mode)?[2]:[],mode);
  if(mode==='pending'){const h=await service.health(2);assert.ok(Number.isSafeInteger(h.failureSince));assert.equal(h.decision,'pending');}
 }
});

test('completed, user, unknown and Dots never receive automatic rescan or navigation; permission uses rescan only',async()=>{
 const f=fixture(5);for(const tab of f.tabs.values())tab.active=false;
 for(const [i,author,phase] of [[0,'assistant','complete'],[1,'user','complete'],[2,'assistant','unknown'],[3,'tool','awaiting_permission']])
  Object.assign(f.state.bookmarks[i].replyState,{author,phase});
 f.state.bookmarks[4].kind='dots';
 for(const method of ['reload','create','update'])f.browser.tabs[method]=()=>assert.fail(method);
 const r=await f.service.tick();assert.equal(r.refreshed,1);assert.deepEqual(f.rescans,[4]);
});
test('one durable cadence spans concurrent watchers and worker reconstruction, including no data and timeouts',async()=>{
 const C=require('../refresh-cadence.js'),f=fixture(2);let now=1000000;
 f.browser.clock=()=>now;
 f.browser.storage.local.get=async()=>structuredClone(f.values);
 const create=()=>R.createService({browser:f.browser,repository:f.repository,now:()=>now,claim:C.createStore(f.browser.storage.local,()=>now).claim});
 const first=create();await first.tick();assert.deepEqual(f.rescans,[2]);
 // The closed watcher uses this same persisted claim API.
 assert.equal((await C.createStore(f.browser.storage.local,()=>now).claim(f.state.bookmarks[1].id,'closed')).allowed,false);
 await create().tick();assert.deepEqual(f.rescans,[2]);now+=180000;
 await create().tick();assert.deepEqual(f.rescans,[2,2]);
 f.state.bookmarks[1].replyState.phase='complete';now+=180000;await create().tick();assert.deepEqual(f.rescans,[2,2]);
});

test('072 skips foreground for this round, changing tabs does not cause a catch-up refresh',async()=>{
  const f=fixture(),before=structuredClone(f.state),report=await f.service.tick();
  assert.deepEqual(f.rescans.sort(),[2,3]);assert.equal(report.foreground,1);assert.equal(report.refreshed,2);
  assert.deepEqual(f.state,before);assert.deepEqual(f.values.sessionBookmarksRefresh,{untouched:true});
  assert.ok(f.writes.every(w=>Object.keys(w).length===1&&Object.hasOwn(w,R.KEY)));
  f.tabs.get(1).active=false;f.tabs.get(2).active=true;f.browser.tabs.onActivated.emit({tabId:2,windowId:1});
  assert.deepEqual(f.rescans.sort(),[2,3]);
  f.rescans.length=0;const next=await f.service.tick();assert.deepEqual(f.rescans.sort(),[1,3]);assert.equal(next.foreground,1);
  assert.equal(f.browser.tabs.onActivated.size,0);assert.equal(f.browser.windows.onFocusChanged.size,0);
});
test('0.4.21 selected tabs in every window are protected even when the window is unfocused',async()=>{
  const f=fixture(2);f.tabs.get(2).active=true;f.tabs.get(2).windowId=2;f.windows.set(2,{id:2,focused:false});
  const report=await f.service.tick();assert.equal(report.foreground,2);assert.deepEqual(f.rescans,[]);
});

async function recoveryFixture(repairReceiver){
 const f=fixture(1),reloads=[];let now=1000000;
 f.tabs.get(1).active=false;f.windows.get(1).focused=false;
 f.browser.tabs.reload=async id=>reloads.push({id,active:f.tabs.get(id).active});
 f.browser.tabs.sendMessage=async(id,m)=>m.action==='version'?{url:chat(1),safeToReload:true}:
  {id:m.id,url:chat(1),version,requestId:m.requestId,documentId:'doc',routeEpoch:1,currentValid:false,sampledAt:now,initialized:false,noData:true};
 f.service=R.createService({browser:f.browser,repository:f.repository,now:()=>now,timeoutMs:25,repairReceiver});
 await f.service.tick();assert.deepEqual(reloads,[]);now+=180000;
 return {...f,reloads};
}

test('0.4.23 successful receiver repair prevents the mature background reload fallback',async()=>{
 const repaired=[];const f=await recoveryFixture(async id=>{repaired.push(id);return true;});
 const result=await f.service.tick();assert.deepEqual(repaired,[1]);assert.deepEqual(f.reloads,[]);
 assert.equal(result.items[0].reason,'receiver-repaired');
});
test('0.4.23 failed repair preserves the guarded reload; activation or permission during repair blocks it',async()=>{
 for(const mode of ['failed','selected','permission','navigated']){
  let f;f=await recoveryFixture(async id=>{
   if(mode==='selected'){f.tabs.get(id).active=true;f.browser.tabs.onActivated.emit({tabId:id,windowId:1});}
   if(mode==='permission')f.state.bookmarks[0].replyState.phase='awaiting_permission';
   if(mode==='navigated'){f.tabs.get(id).url=chat(9);f.browser.tabs.onUpdated.emit(id,{url:chat(9)});}
   return false;
  });
  await f.service.tick();assert.equal(f.reloads.length,mode==='failed'?1:0,mode);
 }
});

test('0.4.21 matured failures cannot reload selected, ambiguous or unreadable window state',async()=>{
 for(const mode of ['selected','unknown-active','unknown-focus','failed-focus']){
  const f=await recoveryFixture();
  if(mode==='selected')f.tabs.get(1).active=true;
  if(mode==='unknown-active')delete f.tabs.get(1).active;
  if(mode==='unknown-focus')delete f.windows.get(1).focused;
  if(mode==='failed-focus')f.browser.windows.get=async()=>{throw Error('window unavailable');};
  await f.service.tick();assert.deepEqual(f.reloads,[],mode);
 }
});

test('0.4.21 interactions while the initial tab query is pending cancel that round',async()=>{
 const f=await recoveryFixture(),query=f.browser.tabs.query;
 f.browser.tabs.query=async()=>{
  f.browser.tabs.onActivated.emit({tabId:1,windowId:1});
  f.tabs.get(1).active=false;return query();
 };
 await f.service.tick();assert.deepEqual(f.reloads,[]);
});

test('0.4.21 focus changes and detach/reattach during preflight invalidate the candidate',async()=>{
 for(const mode of ['focus','moved']){
  const f=await recoveryFixture(),send=f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage=async(id,m)=>{
   if(m.action==='version'){
    if(mode==='focus')f.browser.windows.onFocusChanged.emit(1);
    else {f.browser.tabs.onDetached.emit(id,{oldWindowId:1});f.browser.tabs.onAttached.emit(id,{newWindowId:1});}
   }
   return send(id,m);
  };
  await f.service.tick();assert.deepEqual(f.reloads,[],mode);
 }
});

test('0.4.21 activation delivered after the final tab snapshot still prevents reload invocation',async()=>{
 const f=await recoveryFixture(),get=f.browser.tabs.get,send=f.browser.tabs.sendMessage;
 let armed=false,gets=0,eventDelivered=false;
 f.browser.tabs.sendMessage=async(id,m)=>{if(m.action==='version')armed=true;return send(id,m);};
 f.browser.tabs.get=async id=>{
  const snapshot=await get(id);
  if(armed&&++gets===2){
   let left=4;const next=()=>{if(left--){queueMicrotask(next);return;}eventDelivered=true;f.tabs.get(id).active=true;f.browser.tabs.onActivated.emit({tabId:id,windowId:1});};queueMicrotask(next);
  }
  return snapshot;
 };
 await f.service.tick();assert.equal(eventDelivered,true);assert.deepEqual(f.reloads,[]);
});

test('0.4.21 navigation evidence survives health deletion and subsequent rescan; intent writes cannot bypass activation',async()=>{
 const f=await recoveryFixture();await f.service.tick();assert.equal(f.reloads.length,1);
 const last=structuredClone(f.values[R.KEY].lastNavigation);
 assert.equal(last.action,'reload-requested');assert.equal(last.guard.active,false);assert.equal(last.guard.windowFocused,false);
 await f.service.forgetTab(1);assert.equal(await f.service.health(1),null);
 await f.service.tick();assert.deepEqual(f.values[R.KEY].lastNavigation,last);
 assert.equal(f.values[R.KEY].items[0].action,'rescan');
 const g=await recoveryFixture(),set=g.browser.storage.local.set;
 g.browser.storage.local.set=async data=>{
  await set(data);
  if(data[R.KEY]?.recovery?.action==='reload-pending'){g.tabs.get(1).active=true;g.browser.tabs.onActivated.emit({tabId:1,windowId:1});}
 };
 await g.service.tick();assert.deepEqual(g.reloads,[]);assert.equal(g.values[R.KEY].recovery.action,'reload-blocked');
 assert.equal(g.values[R.KEY].lastNavigation,null);
});
test('072 foreground changes during asynchronous checks prevent reloading the newly selected tab',async()=>{
  const f=fixture(2),get=f.browser.windows.get;f.browser.windows.get=async id=>{f.tabs.get(2).active=true;f.browser.tabs.onActivated.emit({tabId:2,windowId:1});return get(id);};
  const result=await f.service.tick();assert.equal(result.refreshed,0);assert.deepEqual(f.rescans,[]);assert.equal(result.foreground,2);
});
test('072 removed, unrelated, temporary, and currently loading tabs are never refreshed',async()=>{
  const f=fixture(5);f.state.bookmarks=f.state.bookmarks.filter(b=>b.url!==chat(2));f.tabs.get(3).temporary=true;f.tabs.get(4).status='loading';f.tabs.get(5).url='https://example.test/';
  const r=await f.service.tick();assert.deepEqual(f.rescans,[]);assert.equal(r.foreground,1);assert.equal(r.skipped,1);
});
test('072 bookmark removal or navigation before the final check cancels the reload',async()=>{
  const f=fixture(1);f.tabs.get(1).active=false;let reads=0;
  const load=f.repository.dispatch;f.repository.dispatch=async(...args)=>{if(++reads===2)f.state.bookmarks=[];return load(...args);};
  assert.equal((await f.service.tick()).skipped,1);assert.deepEqual(f.rescans,[]);
  const g=fixture(1);g.tabs.get(1).active=false;let gets=0;const get=g.browser.tabs.get;
  g.browser.tabs.get=async id=>{if(++gets===2)g.tabs.get(1).url=chat(99);return get(id);};
  assert.equal((await g.service.tick()).skipped,1);assert.deepEqual(g.rescans,[]);
});
test('072 parallel alarm delivery coalesces and no more than two pages load together',async()=>{
  const f=fixture(9);for(const tab of f.tabs.values())tab.active=false;
  const a=f.service.tick(),b=f.service.tick();assert.equal(a,b);await Promise.all([a,b]);
  assert.equal(f.rescans.length,9);assert.equal(new Set(f.rescans).size,9);assert.ok(f.maximum<=2);
});
test('072 manual full refresh pauses the periodic cycle without moving the scheduled time',async()=>{
  const f=fixture(2);await f.service.recover();let release;
  const manual=f.service.withManualRun(()=>new Promise(resolve=>release=resolve));
  assert.equal((await f.service.tick()).reason,'manual-refresh-running');assert.deepEqual(f.rescans,[]);
  release();await manual;assert.deepEqual(f.rescans,[]);assert.equal(f.created.length,1);
  await f.service.tick();assert.deepEqual(f.rescans,[2]);
});
test('072 Dots aliases share their real tab, Codex and seeded examples do not become reload targets',async()=>{
  const f=fixture(1);f.tabs.get(1).active=false;f.tabs.get(1).url='https://chatgpt.com/dots/home';
  f.state.bookmarks=[{kind:'dots',url:f.tabs.get(1).url},{kind:'dots',url:f.tabs.get(1).url},{kind:'demo',url:chat(2)},{kind:'codex',url:'codex://threads/12345678-abcd-4000-8000-123456789abc'}];
  f.tabs.set(2,{id:2,windowId:1,url:chat(2),active:false,status:'complete'});
  assert.equal((await f.service.tick()).refreshed,0);assert.deepEqual(f.rescans,[]);
});
test('072 failed reload preserves library and other tabs continue normally',async()=>{
  const f=fixture(3),before=structuredClone(f.state),reload=f.browser.tabs.sendMessage;f.browser.tabs.sendMessage=async (id,message)=>{if(id===2)throw Error('tab closed');return reload(id,message);};
  const r=await f.service.tick();assert.equal(r.failed,1);assert.equal(r.refreshed,1);assert.deepEqual(f.state,before);
  assert.equal(f.browser.tabs.onUpdated.size,0);assert.equal(f.browser.tabs.onRemoved.size,0);
});

test('recent verified cache avoids rescan, current invalidity defeats old valid time, and a successful rescan clears failure',async()=>{
 const f=fixture(2);let now=Date.now(),valid=true,respond=true,validAt=now-10;const base=f.browser.tabs.sendMessage;
 f.browser.clock=()=>now;
 f.browser.tabs.sendMessage=async(id,m)=>m.action==='health'?{id:m.id,url:chat(2),version,requestId:m.requestId,documentId:'doc-2',routeEpoch:1,currentValid:valid,lastValidReadAt:validAt}:
  respond?base(id,m):{id:m.id,url:chat(2),version,requestId:m.requestId,documentId:'doc-2',routeEpoch:1,sampledAt:now,initialized:false,noData:true};
 const s=R.createService({browser:f.browser,repository:f.repository,now:()=>now});
 assert.equal((await s.tick()).items.at(-1).reason,'recent-valid');assert.equal(f.rescans.length,0);
 assert.equal((await s.health(2)).lastValidReadAt,validAt);valid=false;respond=false;now+=10;
 await s.tick();const failed=await s.health(2);assert.equal(failed.currentValid,false);assert.equal(failed.lastValidReadAt,validAt);assert.equal(failed.failureSince,now);
 now+=100;await s.tick();assert.equal((await s.health(2)).failureSince,failed.failureSince);
 respond=true;now+=10;await s.tick();const good=await s.health(2);assert.equal(good.currentValid,true);assert.equal(good.failureSince,null);assert.equal(good.lastValidReadAt,now);
});

test('same URL document replacement invalidates in-flight health and rescan receipts and persists deletion',async()=>{
 for(const action of ['health','rescan']){
  const f=fixture(2),base=f.browser.tabs.sendMessage;let release,seen;
  f.browser.tabs.sendMessage=async(id,m)=>{
   if(m.action===action){seen=m;return new Promise(r=>release=r);}return base(id,m);
  };
  const work=f.service.tick();while(!release)await new Promise(r=>setTimeout(r,1));
  f.tabs.get(2).status='loading';await f.service.forgetTab(2);f.tabs.get(2).status='complete';
  release({id:seen.id,url:chat(2),version,requestId:seen.requestId,documentId:'retired',routeEpoch:1,currentValid:true,lastValidReadAt:Date.now(),
   initialized:true,sampledAt:Date.now(),storedRevision:1,replyState:f.state.bookmarks[1].replyState});
  const result=await work;assert.equal(result.refreshed,0,action);assert.equal(await f.service.health(2),null);
  assert.equal(await R.createService({browser:f.browser,repository:f.repository}).health(2),null);
 }
});

test('worker restore quarantines old failures until document confirmation; malformed nullable times stay unknown',async()=>{
 const f=fixture(2),now=Date.now(),reloads=[];
 f.values[R.HEALTH_KEY]=[{tabId:2,id:f.state.bookmarks[1].id,url:chat(2),documentId:'retired',routeEpoch:1,
  failureSince:now-360000,lastValidReadAt:now+10000,lastAttemptAt:'bad',lastRespondedAt:null,currentValid:true}];
 f.browser.tabs.sendMessage=async()=>{throw Error('Receiving end does not exist.');};f.browser.tabs.reload=async id=>reloads.push(id);
 const s=R.createService({browser:f.browser,repository:f.repository,now:()=>now});await s.tick();
 const h=await s.health(2);assert.deepEqual(reloads,[]);assert.equal(h.failureSince,now);assert.equal(h.lastValidReadAt,null);
 assert.equal(h.lastRespondedAt,null);await s.forgetTab(2);assert.deepEqual(f.values[R.HEALTH_KEY],[]);
});

test('an intervening confirmed read splits failure intervals without making a currently invalid page fresh',async()=>{
 const f=fixture(2),reloads=[];let now=Date.now(),lastValidReadAt=null;const start=now;
 f.browser.tabs.reload=async id=>reloads.push(id);
 f.browser.tabs.sendMessage=async(id,m)=>m.action==='version'?{url:chat(2),safeToReload:true}:
  {id:m.id,url:chat(2),version,requestId:m.requestId,documentId:'doc',routeEpoch:1,currentValid:false,lastValidReadAt,
    sampledAt:now,initialized:false,noData:true};
 const s=R.createService({browser:f.browser,repository:f.repository,now:()=>now});
 await s.tick();assert.equal((await s.health(2)).failureSince,start);
 now+=180000;lastValidReadAt=start+170000;await s.tick();
 assert.deepEqual(reloads,[]);const h=await s.health(2);assert.equal(h.currentValid,false);assert.equal(h.lastValidReadAt,lastValidReadAt);assert.equal(h.failureSince,now);
 now+=179999;await s.tick();assert.deepEqual(reloads,[]);
 now++;await s.tick();assert.deepEqual(reloads,[2]);
});

test('same URL navigation during final repository verification cannot report rescan success',async()=>{
 const f=fixture(2),load=f.repository.dispatch;let calls=0,release;
 f.repository.dispatch=async(...args)=>{if(++calls===3)await new Promise(r=>release=r);return load(...args);};
 const pending=f.service.tick();while(!release)await new Promise(r=>setTimeout(r,1));
 await f.service.forgetTab(2);release();assert.equal((await pending).refreshed,0);assert.equal(await f.service.health(2),null);
});

test('0.4.26 pending retains failure age while forged identity cannot authorize recovery',async()=>{
 const f=fixture(2),reloads=[];let now=1000000,mode='failure';
 f.browser.tabs.reload=async id=>reloads.push(id);
 f.browser.tabs.sendMessage=async(id,m)=>m.action==='version'?{url:chat(2),safeToReload:true}:
  {id:m.id,url:chat(2),version,requestId:mode==='forged'?'other':m.requestId,documentId:'doc',routeEpoch:1,currentValid:false,
   sampledAt:now-1000,pending:mode!=='failure',initialized:false,noData:mode==='failure'};
 const s=R.createService({browser:f.browser,repository:f.repository,now:()=>now});
 await s.tick();now+=180000;mode='pending';await s.tick();
 assert.equal((await s.health(2)).failureSince,1000000);assert.deepEqual(reloads,[2]);
 mode='forged';await s.tick();assert.equal((await s.health(2)).lastFailureReason,'invalid-receipt');assert.deepEqual(reloads,[2]);
});

test('0.4.26 persistent pending has a deadline and requests owned recovery after repair fails',async()=>{
 const f=fixture(2);let now=1000000;const requests=[],repairs=[];
 f.browser.tabs.sendMessage=async(id,m)=>({id:m.id,url:chat(2),requestId:m.requestId,version,documentId:'doc',routeEpoch:1,currentValid:false,pending:true});
 const service=R.createService({browser:f.browser,repository:f.repository,now:()=>now,
  repairReceiver:async id=>{repairs.push(id);return false;},requestRecovery:async source=>{requests.push(source);return true;}});
 await service.tick();assert.equal(requests.length,0);now+=180000;await service.tick();
 assert.deepEqual(repairs,[2]);assert.equal(requests.length,1);assert.equal(requests[0].tabId,2);
 assert.equal(requests[0].revision,1);
});

test('0.4.26 frozen and timeout queue recovery; foreground, approval evidence and successful repair never load',async()=>{
 for(const mode of ['frozen','discarded','timeout','foreground','permission','repaired']){
  const f=fixture(2),queued=[],reloads=[];let now=1000000;
  if(['frozen','discarded'].includes(mode))f.tabs.get(2)[mode]=true;
  if(mode==='foreground')f.tabs.get(2).active=true;
  f.browser.tabs.reload=async id=>reloads.push(id);
  f.browser.tabs.sendMessage=async(id,m)=>{
   if(mode==='permission')return {id:m.id,url:chat(2),requestId:m.requestId,version,documentId:'doc',routeEpoch:1,currentValid:false,pending:true,observed:{author:'tool',phase:'awaiting_permission'}};
   return new Promise(()=>{});
  };
  const service=R.createService({browser:f.browser,repository:f.repository,now:()=>now,timeoutMs:5,
   repairReceiver:async()=>mode==='repaired',requestRecovery:async s=>{queued.push(s);return true;}});
  await service.tick();now+=180000;await service.tick();
  assert.equal(queued.length>0,['frozen','discarded','timeout'].includes(mode),mode);assert.deepEqual(reloads,[],mode);
 }
});


test('0.4.26 repeated timeout across worker wakes reaches owned recovery without authorizing original reload',async()=>{
 const f=fixture(2);let now=1000000;const queued=[],reloads=[];
 f.browser.tabs.sendMessage=async()=>{throw Error('timeout');};f.browser.tabs.reload=async id=>reloads.push(id);
 const create=()=>R.createService({browser:f.browser,repository:f.repository,now:()=>now,timeoutMs:5,requestRecovery:async s=>{queued.push(s);return true;}});
 await create().tick();now+=180000;await create().tick();assert.equal(queued.length,1);assert.deepEqual(reloads,[]);
});
