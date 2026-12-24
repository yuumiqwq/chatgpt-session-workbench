'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../model.js'),{contentFixture}=require('./chatgpt-fixture.cjs');
const {event}=require('./dom-fixture.cjs');
const vm=require('node:vm');
const id='chatgpt:08880000-c0de-4000-8000-000000000002',url='https://chatgpt.com/c/'+id.slice(8);
const old='9a14a81a-33ed-4d32-8c69-c5541cdeae5a',head='8cef4ddb-ad25-44eb-8a6c-df1fcff6ffd4';
const saved={author:'assistant',phase:'generating',messageId:'work-'+old+'-assistant',userMessageId:'work-'+old+'-user',revision:7,observedAt:1793621809012};
async function settle(f,n=35){for(let i=0;i<n;i++)await f.advance(100);}
async function setup(mode='fresh'){
 const state=M.addBookmark(M.createCategory(M.emptyState(),{id:'case',name:'Case'}),{url,title:'AlphaStar',categoryId:'case'});state.bookmarks[0].replyState={...saved};
 let tail;const f=await contentFixture({route:url,startedAt:1793622804591,initial:{sessionBookmarks:state},beforeStart(g){for(let n=1;n<4;n++)g.work(n,{controls:false});tail=g.work(4,{controls:false});tail.outer.setAttribute('data-turn-key',head);g.composer('');
  if(mode==='running')tail.turn.setAttribute('data-talvt-turn-state','in_progress');
  if(mode==='stop')g.node('button',{'data-testid':'stop-button'},'Stop',g.D.composer(g.document).closest('form'));
  if(mode==='permission'){tail.turn.setAttribute('data-talvt-turn-state','in_progress');const card=g.node('div',{},'',tail.turn.querySelector('[data-conversation-role="assistant"]').parentElement);g.node('button',{},'Allow once',card);g.node('button',{},'Deny',card);}
  if(mode==='new-user')g.work(5,{assistant:false,controls:false});
 }});f.document.visibilityState='visible';f.document.hidden=false;
 let present=mode==='reuse',active=true,focused=true;const calls=[];
 const tab=()=>({id:1,windowId:1,active,status:'complete',url:f.location.href});
 f.chrome.tabs.query=async()=>present?[tab()]:[];
 f.chrome.tabs.get=async()=>tab();
 f.chrome.tabs.create=async p=>{calls.push(['create',p]);present=true;return tab();};
 f.chrome.tabs.update=async(tabId,p)=>{calls.push(['update',tabId,p]);return tab();};
 f.chrome.tabGroups={query:async()=>[],update:async()=>({id:2})};f.chrome.tabs.group=async()=>2;
 f.chrome.windows={get:async()=>({id:1,type:'normal',focused,incognito:false}),update:async()=>{},onFocusChanged:event()};
 f.chrome.tabs.onActivated=event();f.chrome.tabs.onUpdated=event();
 const panel=await f.mountPanel();await settle(f);
 return {f,panel,tail,calls,setActive:v=>active=v,setFocused:v=>focused=v};
}
async function click(f,panel){const pending=panel.querySelector('.bookmark-link').click();await settle(f,340);await pending;await settle(f);}
for(const mode of ['reuse','fresh'])test('InPrivate sidebar opens the saved chat and tracks completion: '+mode,async()=>{
 const {f,panel,calls}=await setup(mode);
 const tabs=f.chrome.tabs,get=tabs.get,query=tabs.query,update=tabs.update,create=tabs.create;
 f.chrome.windows.get=f.chrome.windows.getCurrent=async()=>({id:1,type:'normal',focused:true,incognito:true});
 const privateTab=t=>({...t,incognito:true});
 tabs.get=async(...args)=>privateTab(await get(...args));
 tabs.query=async(...args)=>(await query(...args)).map(privateTab);
 tabs.update=async(...args)=>privateTab(await update(...args));
 tabs.create=async(...args)=>privateTab(await create(...args));
 await click(f,panel);
 assert.equal(calls.length,1);
 if(mode==='fresh')assert.equal(calls[0][1].windowId,1);
 assert.equal(calls[0][0],mode==='fresh'?'create':'update');
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,8);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});
test('actual bookmark link creates a fresh page and automatically selects unanchored completion',async()=>{
 const {f,panel,calls}=await setup();assert.equal(f.D.messages(f.document).length,8);assert.equal(f.D.replyEvidence(f.document).completion.actions,false);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,7);assert.equal(panel.querySelector('.reply-marker'),null);
 await click(f,panel);assert.equal(calls.filter(c=>c[0]==='create').length,1);
 assert.equal(f.writes.filter(w=>w.sessionBookmarksOpenTrace).length,2,'only received and terminal trace checkpoints');
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,8);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(panel.querySelector('.reply-count')?.textContent,'1');
 assert.deepEqual(f.values.sessionBookmarksSelections.at(-1).previousReply,saved);
 f.work(5,{assistant:false,controls:false});await f.mutate();await settle(f);assert.equal(panel.querySelector('.reply-marker'),null);
});

test('fresh AlphaStar selection survives unrelated shell mutations during prepare/verify',async()=>{
 const {f,panel}=await setup(),send=f.chrome.tabs.sendMessage;
 const shell=f.node('aside',{},'Fixture navigation');let mutations=0;
 f.chrome.tabs.sendMessage=async(tab,message)=>{
  const result=await send(tab,message);
  if(['selection-prepare','selection-verify'].includes(message.action)){
   shell.setAttribute('class','render-'+(++mutations));
   await f.mutate(0,[{type:'attributes',target:shell,attributeName:'class'}]);
  }return result;
 };
 await click(f,panel);assert.ok(mutations>=2);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,8);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(panel.querySelector('.reply-count')?.textContent,'1');
 assert.equal(f.values.sessionBookmarksOpenTrace.at(-1).stage,'accepted');
});

for(const kind of ['turn-aba','user-added-removed','composer-change','portal-approval-added-removed'])test('selection still rejects relevant transient mutation: '+kind,async()=>{
 const {f,panel,tail}=await setup(),send=f.chrome.tabs.sendMessage;let injected=false;
 f.chrome.tabs.sendMessage=async(tab,message)=>{
  const result=await send(tab,message);
  if(message.action==='selection-prepare'&&!injected){injected=true;let record;
   if(kind==='turn-aba'){
    tail.turn.setAttribute('data-talvt-turn-state','in_progress');tail.turn.setAttribute('data-talvt-turn-state','complete');
    record={type:'attributes',target:tail.turn,attributeName:'data-talvt-turn-state'};
   }else if(kind==='composer-change')record={type:'characterData',target:f.D.composer(f.document)};
   else if(kind==='portal-approval-added-removed'){const card=f.node('section',{},'');f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);card.remove();record={type:'childList',target:f.document.body,addedNodes:[card],removedNodes:[card]};}
   else {const added=f.work(5,{assistant:false,controls:false}).outer;added.remove();record={type:'childList',target:f.document.body,addedNodes:[added],removedNodes:[added]};}
   await f.mutate(0,[record]);
  }return result;
 };
 await click(f,panel);assert.equal(injected,true);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,7);
 assert.equal(panel.querySelector('.reply-marker'),null);
});
test('explicit bookmark click on an existing page uses guarded selection without creating another tab',async()=>{
 const {f,panel,calls}=await setup('reuse');await click(f,panel);
 assert.equal(calls.filter(c=>c[0]==='create').length,0);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,8);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.deepEqual(f.values.sessionBookmarksSelections.at(-1).previousReply,saved);
});
for(const mode of ['running','stop','permission','new-user'])test('bookmark open must not grant a new completion: '+mode,async()=>{
 const {f,panel}=await setup(mode),before=structuredClone(f.values.sessionBookmarks);await click(f,panel);assert.deepEqual(f.values.sessionBookmarks,before);assert.equal(f.values.sessionBookmarksSelections,undefined);
});
test('page sender cannot mint a bookmark opening intent',async()=>{
 const {f,calls}=await setup();assert.equal(await f.chrome.runtime.sendMessage({channel:'session-bookmarks',action:'open-bookmark',payload:{id,windowId:1}}),undefined);assert.deepEqual(calls,[]);
});
for(const mode of ['document','revision','new-user','peer','inactive','focus-away-back','same-url-reload','project-route','write-failure','write-race'])test('automatic opening intent rejects race: '+mode,async()=>{
 const {f,panel,setActive}=await setup(),send=f.chrome.tabs.sendMessage,set=f.chrome.storage.local.set;
 let injected=false;
 f.chrome.tabs.sendMessage=async(tab,message)=>{
  const result=await send(tab,message);
  if(message.action==='selection-state'&&!injected){injected=true;
   if(mode==='document')f.chrome.scripting.executeScript=async()=>[{frameId:0,documentId:'another-document',result:url}];
   if(mode==='revision'){const state=structuredClone(f.values.sessionBookmarks);state.bookmarks[0].replyState={...saved,revision:8};await set({sessionBookmarks:state});}
   if(mode==='new-user')f.work(5,{assistant:false,controls:false});
   if(mode==='peer'){const query=f.chrome.tabs.query;f.chrome.tabs.query=async opts=>{const tabs=await query(opts);return opts.active?tabs:[...tabs,{id:2,url,windowId:1,active:false}];};}
   if(mode==='inactive')setActive(false);
   if(mode==='focus-away-back'){await f.chrome.windows.onFocusChanged.emit(2);await f.chrome.windows.onFocusChanged.emit(1);}
   if(mode==='same-url-reload'){await f.chrome.tabs.onUpdated.emit(1,{status:'loading'});await f.chrome.tabs.onUpdated.emit(1,{status:'complete'});}
   if(mode==='project-route')f.location.href='https://chatgpt.com/g/g-test/c/'+id.slice(8);
  }return result;
 };
 f.chrome.storage.local.set=async data=>{
  if(data.sessionBookmarksSelections && data.sessionBookmarks?.bookmarks[0]?.replyState?.phase==='complete'){
   if(mode==='write-failure')throw Error('storage failure');
   await set(data);if(mode==='write-race')f.work(5,{assistant:false,controls:false});return;
  }return set(data);
 };
 await click(f,panel);assert.equal(injected,true);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.phase,'generating');
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,mode==='revision'?8:7);assert.equal(f.values.sessionBookmarksSelections?.length||0,0);assert.equal(panel.querySelector('.reply-marker'),null);
});
test('background creation does not receive user intent and never invokes selection',async()=>{
 const {f,panel}=await setup();await f.chrome.tabs.create({url,active:false});await settle(f,70);
 assert.deepEqual(f.values.sessionBookmarks.bookmarks[0].replyState,saved);assert.equal(f.values.sessionBookmarksSelections,undefined);assert.equal(panel.querySelector('.reply-marker'),null);
});
test('failed grouping leaves no creation capability; a later explicit click selects the existing page',async()=>{
 const {f,panel}=await setup();f.chrome.tabGroups.query=async()=>{throw Error('group failed');};await click(f,panel);
 assert.deepEqual(f.values.sessionBookmarks.bookmarks[0].replyState,saved);assert.equal(f.values.sessionBookmarksSelections,undefined);
 f.chrome.tabGroups.query=async()=>[];await click(f,panel);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,8);assert.equal(f.values.sessionBookmarksOpenTrace.filter(r=>r.stage==='opened').at(-1).fresh,false);
});

async function monitorPeer(f,{active=false,adopted=false,marker=true}={}){
 const lease={id,tabId:90,windowId:1,kind:'tab',ready:true,marker:'#workbench-refresh-closed-fixture',adopted};
 const monitor={id:90,windowId:1,active,status:'complete',url:url+(marker?lease.marker:'')};
 const query=f.chrome.tabs.query,get=f.chrome.tabs.get;
 f.chrome.tabs.query=async opts=>{const tabs=[monitor,...await query(opts)];return opts?.active?tabs.filter(t=>t.active):tabs;};
 f.chrome.tabs.get=async id=>id===90?{...monitor}:get(id);
 f.chrome.tabs.remove=async()=>{throw Error('injected owned cleanup failure');};
 f.values.sessionBookmarksClosedWatch={schema:2,jobs:[],live:[],leases:[lease],history:[]};
 await vm.runInContext('Object.assign(closedWatch,BookmarkClosedWatch.createService({browser:chrome,repository}));closedWatch.recover()',f.context);
 return monitor;
}
test('owned inactive closed-monitor peer is not reused and does not block fresh r7 recovery',async()=>{
 const {f,panel,calls}=await setup();await monitorPeer(f);
 await click(f,panel);
 assert.equal(calls.filter(c=>c[0]==='create').length,1);
 assert.equal(calls.some(c=>c[0]==='update'&&c[1]===90),false);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,8);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(panel.querySelector('.reply-count')?.textContent,'1');
 const trace=await vm.runInContext(`bookmarkOpen.snapshot('${id}')`,f.context);
 assert.equal(trace.events.find(e=>e.stage==='opened').temporaryCount,1);
 assert.equal(trace.events.find(e=>e.stage==='opened').fresh,true);assert.equal(trace.events.at(-1).stage,'accepted');
});
test('taking over the owned peer during fresh-page verification prevents selection',async()=>{
 const {f,panel}=await setup(),monitor=await monitorPeer(f),send=f.chrome.tabs.sendMessage;
 f.chrome.tabs.sendMessage=async(tab,message)=>{const r=await send(tab,message);if(message.action==='selection-state')monitor.active=true;return r;};
 await click(f,panel);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,7);
 assert.equal(f.values.sessionBookmarksSelections,undefined);
});
test('bookmark diagnostics are bounded and contain no arbitrary error or stored text',async()=>{
 const {f,panel}=await setup('reuse');
 f.values.sessionBookmarksOpenTrace=[{id,at:1,stage:'received',body:'PRIVATE',reason:'private body',token:'secret'}];
 for(let i=0;i<8;i++)await click(f,panel);
 const trace=await vm.runInContext(`bookmarkOpen.snapshot('${id}')`,f.context);
 assert.equal(trace.events.length,20);assert.equal(trace.events.at(-1).reason,'state-not-eligible');
 assert.doesNotMatch(JSON.stringify(trace),/PRIVATE|secret|private body/);
 assert.equal(trace.implementation,'selected-page-v2');
});
for(const mode of ['active','adopted','unverified'])test('monitor-like user page remains a real peer: '+mode,async()=>{
 const {f,panel,calls}=await setup();await monitorPeer(f,{active:mode==='active',adopted:mode==='adopted',marker:mode!=='unverified'});
 await click(f,panel);assert.equal(calls.filter(c=>c[0]==='create').length,0);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,7);
});

for(const mode of ['slow-load','initial-pending','focus-before-ready','other-window-activation'])test('fresh bookmark readiness preserves original intent: '+mode,async()=>{
 const {f,panel,setActive,setFocused}=await setup();
 const get=f.chrome.tabs.get,create=f.chrome.tabs.create,script=f.chrome.scripting.executeScript;
 f.document.readyState='loading';let age=0,seen=false,frameReads=0;
 f.chrome.scripting.executeScript=async(...args)=>{frameReads++;return script(...args);};
 f.chrome.tabs.get=async(...args)=>{const t=await get(...args);if(seen&&age<8000)return {...t,status:mode==='initial-pending'?'complete':'loading',...(mode==='initial-pending'?{pendingUrl:url,url:'about:blank'}:{})};return t;};
 f.chrome.tabs.create=async(...args)=>{const t=await create(...args);seen=true;return {...t,status:mode==='initial-pending'?'complete':'loading',...(mode==='initial-pending'?{pendingUrl:url,url:'about:blank'}:{})};};
 const pending=panel.querySelector('.bookmark-link').click();await settle(f,2);
 if(mode==='focus-before-ready'){setActive(false);setFocused(false);await f.chrome.tabs.onActivated.emit({tabId:20,windowId:1});await f.chrome.windows.onFocusChanged.emit(2);}
 if(mode==='other-window-activation')await f.chrome.tabs.onActivated.emit({tabId:20,windowId:2});
 if(mode==='initial-pending')await f.chrome.tabs.onUpdated.emit(1,{status:'loading',url});
 for(age=200;age<8000;age+=100)await f.advance(100);
 {if(mode==='initial-pending')assert.equal(frameReads,0,'do not inspect an initial pending document');assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,7);}
 f.document.readyState='interactive';setActive(true);setFocused(true);await f.chrome.windows.onFocusChanged.emit(1);await f.chrome.tabs.onActivated.emit({tabId:1,windowId:1});
 await f.chrome.tabs.onUpdated.emit(1,{status:'complete'});await settle(f,50);await pending;
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,8);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(panel.querySelector('.reply-count')?.textContent,'1');
 assert.equal(f.values.sessionBookmarksOpenTrace.at(-1).stage,'accepted');
});

for(const mode of ['user-interaction','navigation','never-active'])test('waiting bookmark intent cannot accept a changed or unattended page: '+mode,async()=>{
 const {f,panel,setActive}=await setup(),get=f.chrome.tabs.get;let ready=false;f.document.readyState='loading';
 f.chrome.tabs.get=async(...a)=>({...await get(...a),status:ready?'complete':'loading'});
 const pending=panel.querySelector('.bookmark-link').click();await settle(f,5);
 if(mode==='user-interaction')for(const handler of f.document.documentElement.events.pointerdown||[])await handler({isTrusted:true});
 if(mode==='navigation')await f.chrome.tabs.onUpdated.emit(1,{url:'https://chatgpt.com/c/00000001-abcd-4000-8000-123456789abc'});
 if(mode==='never-active')setActive(false);
 ready=true;f.document.readyState='interactive';await settle(f,340);await pending;
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,7);assert.equal(panel.querySelector('.reply-marker'),null);
 const trace=f.values.sessionBookmarksOpenTrace;assert.notEqual(trace.at(-1).stage,'accepted');
 if(mode==='never-active')assert.equal(trace.at(-1).phase,'waiting-foreground');
});

test('second explicit click reselects the same still-loading fresh tab without minting a second intent',async()=>{
 const {f,panel,calls,setActive}=await setup(),get=f.chrome.tabs.get;let ready=false;f.document.readyState='loading';
 f.chrome.tabs.get=async(...a)=>({...await get(...a),status:ready?'complete':'loading'});
 const first=panel.querySelector('.bookmark-link').click();await settle(f,10);setActive(false);await f.chrome.tabs.onActivated.emit({tabId:2,windowId:1});
 await settle(f,10);f.chrome.tabs.update=async(tab,p)=>{calls.push(['update',tab,p]);setActive(true);await f.chrome.tabs.onActivated.emit({tabId:1,windowId:1});return get(tab);};
 const second=panel.querySelector('.bookmark-link').click();await settle(f,5);ready=true;f.document.readyState='interactive';await settle(f,340);await first;await second;
 assert.equal(calls.filter(c=>c[0]==='create').length,1);assert.equal(calls.filter(c=>c[0]==='update').length,1);
 assert.equal(f.values.sessionBookmarksSelections.length,1);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,8);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(panel.querySelector('.reply-count')?.textContent,'1');
});

for(const mode of ['dom-ready','dom-parsing','reload-during-verify','new-user','permission','storage-failure'])test('committed page with unfinished resource: '+mode,async()=>{
 const {f,panel,tail}=await setup(mode==='permission'?'permission':'fresh'),get=f.chrome.tabs.get,query=f.chrome.tabs.query,script=f.chrome.scripting.executeScript,send=f.chrome.tabs.sendMessage;
 f.document.readyState=mode==='dom-parsing'?'loading':'interactive';
 f.chrome.tabs.get=async(...a)=>({...await get(...a),status:'loading'});
 f.chrome.tabs.query=async(...a)=>(await query(...a)).map(t=>({...t,status:'loading'}));
 let probes=0,invalidated=false;
 f.chrome.scripting.executeScript=async options=>{probes++;assert.equal(options.injectImmediately,true,'identity probe must not wait for the load event');return script(options);};
 f.chrome.tabs.sendMessage=async(tab,message)=>{const result=await send(tab,message);if(mode==='reload-during-verify'&&message.action==='selection-verify'){invalidated=true;await f.chrome.tabs.onUpdated.emit(1,{status:'loading'});}return result;};
 if(mode==='new-user')f.work(5,{assistant:false,controls:false});
 if(mode==='storage-failure'){const set=f.chrome.storage.local.set;f.chrome.storage.local.set=async data=>{if(data.sessionBookmarksSelections){invalidated=true;throw Error('fixture storage rejected');}return set(data);};}
 const pending=panel.querySelector('.bookmark-link').click();await settle(f,340);await pending;
 if(['reload-during-verify','storage-failure'].includes(mode))assert.equal(invalidated,true,'negative case reaches its actual failing operation');
 if(mode==='dom-ready'){assert.ok(probes>0);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,8);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(panel.querySelector('.reply-count')?.textContent,'1');}
 else {assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,7);assert.equal(panel.querySelector('.reply-marker'),null);}
});
