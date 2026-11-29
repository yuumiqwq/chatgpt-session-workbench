'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const modes=new Map(),loads=[];
const uuid=n=>`${String(n).padStart(8,'0')}-abcd-4000-8000-123456789abc`,url=n=>'https://chatgpt.com/c/'+uuid(n),id=n=>'chatgpt:'+uuid(n);
function serve(req,res){
 const n=Number(req.url?.match(/^\/c\/(\d{8})-abcd-4000-8000-123456789abc$/)?.[1]);
 if(!Number.isInteger(n)||n<81||n>89)return false;
 const phase=modes.get(n)||'generating';
 const approval=phase==='awaiting_permission'?'<section><p>允许 ChatGPT 使用 ROG Workbench 吗？</p><p>ChatGPT 将调用 ROG Workbench 的 List Work 工具。</p>'+['始终允许','拒绝','允许一次'].map(label=>'<div>'.repeat(6)+'<button>'+label+'</button>'+'</div>'.repeat(6)).join('')+'</section>':'';
 loads.push({n,phase,at:Date.now()});
 res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
 res.end(`<!doctype html><meta charset="utf-8"><title>Recovery fixture ${n}</title><main><article><div data-message-author-role="user" data-message-id="user-${n}">Fixture user</div></article><article><div data-message-author-role="assistant" data-message-id="answer-${n}" data-message-status="${phase==='awaiting_permission'?'in_progress':'complete'}">Fixture answer<button aria-label="复制">复制</button>${approval}</div></article>${phase==='generating'?'<button data-testid="stop-button">停止</button>':''}</main><form><textarea id="prompt-textarea"></textarea><button type="button" data-testid="send-button">Send</button></form>`);return true;
}
async function run({send,runtime,until,worker,origin,output,version}){
 assert.equal(process.env.WORKBENCH_REAL_THROTTLE,'1','must retain normal background throttling');
 const started=Date.now(),checks=[],evidence=[];let idleEvidence=null;
 const idleMs=Number(process.env.WORKBENCH_IDLE_MS||0);assert.ok(Number.isSafeInteger(idleMs)&&idleMs>=0&&idleMs<=600000);
 const evaluate=worker;worker=expression=>evaluate(`(async()=>{${expression.includes('await ')||expression.includes('globalThis.')?expression:'return '+expression}})()`);
 await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarksSelectedCategory:'all',sessionBookmarks:BookmarkModel.emptyState()})`);
 await worker(`globalThis.recoveryTrace={reloads:[],updates:[],activations:[]};
 const reload=chrome.tabs.reload.bind(chrome.tabs),update=chrome.tabs.update.bind(chrome.tabs);
 chrome.tabs.reload=(...a)=>{recoveryTrace.reloads.push(a);return reload(...a);};
 chrome.tabs.update=(...a)=>{recoveryTrace.updates.push(a);return update(...a);};
 chrome.tabs.onActivated.addListener(e=>recoveryTrace.activations.push(e));
 globalThis.recoveryOffset=0;globalThis.recoveryNow=()=>Date.now()+recoveryOffset;
 globalThis.recoveryBudget=BookmarkRefreshCadence.createStore(chrome.storage.local,recoveryNow);
 Object.assign(closedWatch,BookmarkClosedWatch.createService({browser:chrome,repository:activeRepository,
  isOtherTemporary:t=>sessionRefresh.isTemporary(t),now:recoveryNow,claim:recoveryBudget.claim,preserveStartupDeadline:true,
  sourceHealth:id=>receivers.health(id),repairSource:async id=>{await receivers.changed(id);return (await receivers.health(id))?.status==='available';}}));
 Object.assign(openedRefresh,BookmarkOpenedRefresh.createService({browser:chrome,repository:activeRepository,now:recoveryNow,timeoutMs:120,
  isTemporary:t=>sessionRefresh.isTemporary(t)||closedWatch.isTemporary(t),claim:recoveryBudget.claim,
  repairReceiver:async id=>{await receivers.changed(id);return (await receivers.health(id))?.status==='available';},
  requestRecovery:s=>closedWatch.requestRecovery(s),isRecoveryPending:id=>closedWatch.isRecoveryPending(id)}));
 await closedWatch.recover();
 globalThis.recoverySend=chrome.tabs.sendMessage.bind(chrome.tabs);globalThis.blockedSources=new Map();
 chrome.tabs.sendMessage=async(t,m,o)=>{
  if(blockedSources.has(t)&&m.channel==='session-bookmarks-refresh'){
   if(blockedSources.get(t)==='timeout')throw Error('timeout');
   if(m.action!=='version'){const r=await recoverySend(t,m,o);return {...r,currentValid:false,lastValidReadAt:null,initialized:false,pending:true};}
   throw Error('timeout');
  }
  return recoverySend(t,m,o);
 };`);
 const panelTab=await worker(`chrome.tabs.create({url:${JSON.stringify(origin+'/panel.html')},active:true})`);
 const panelTarget=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
 const panel=runtime((await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId);
 const visual=n=>panel(`(()=>{const r=document.querySelector('[data-bookmark-id="${id(n)}"]');return {marker:r?.querySelector('.reply-marker')?.textContent||null,circle:!!r?.querySelector('.receiver-unavailable')}})()`);
 const saved=n=>worker(`repository.dispatch('load',{activeOnly:true}).then(r=>r.state.bookmarks.find(b=>b.id==='${id(n)}')?.replyState)`);
 for(const [n,mode] of [[81,'frozen'],[82,'discarded'],[83,'timeout'],[84,'pending'],[86,'frozen-permission']]){
  await worker(`repository.dispatch('add',{url:'${url(n)}',title:'Recovery ${mode}'})`);
  const tab=await worker(`chrome.tabs.create({url:'${url(n)}',active:false})`);
  const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url(n)),Boolean,'source '+mode);
  const session=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId,page=runtime(session);
  await until(()=>saved(n),r=>r?.phase==='generating','initial generating '+mode);
  await until(()=>worker(`receivers.health(${tab.id})`),r=>r?.status==='available','initial receipt '+mode);
  assert.equal(await page('document.hidden'),true);
  const before=await page('({origin:performance.timeOrigin,url:location.href,draft:document.querySelector("textarea").value})');
  if(mode.startsWith('frozen')){
   if(mode==='frozen'&&idleMs){
    const start=Date.now(),initialLoads=loads.length;
    while(Date.now()-start<idleMs){await new Promise(r=>setTimeout(r,Math.min(30000,idleMs-(Date.now()-start))));console.log('hidden idle '+(Date.now()-start)+'ms');}
    const idleTab=await worker(`chrome.tabs.get(${tab.id})`);
    idleEvidence={requestedMs:idleMs,actualMs:Date.now()-start,active:idleTab.active,naturalFrozen:idleTab.frozen===true,newLoads:loads.length-initialLoads};
    assert.equal(idleTab.active,false);assert.equal(idleEvidence.newLoads,0);
    if(idleTab.frozen)await send('Page.setWebLifecycleState',{state:'active'},session);
   }
   // A draft is intentionally preserved in the original frozen document.
   await page('document.querySelector("textarea").value="unsent fixture draft"');before.draft='unsent fixture draft';
   await send('Page.setWebLifecycleState',{state:'frozen'},session);
   await until(()=>worker(`chrome.tabs.get(${tab.id})`),t=>t.frozen===true,'actual frozen');
  }else if(mode==='discarded'){
   await send('Target.detachFromTarget',{sessionId:session});
   const discarded=await worker(`chrome.tabs.discard(${tab.id})`);tab.id=discarded.id;
   await until(()=>worker(`chrome.tabs.get(${tab.id})`),t=>t.discarded===true,'actual discarded');
  }else await worker(`blockedSources.set(${tab.id},'${mode}')`);
  const expectedPhase=mode==='frozen-permission'?'awaiting_permission':'complete';modes.set(n,expectedPhase);
  await worker(`receivers.changed(${tab.id})`);
  await worker(`recoveryOffset=${mode.startsWith('frozen')||mode==='discarded'?-180100:-360200};await chrome.storage.local.set({sessionBookmarksRefreshCadence:{schema:2,entries:[],notBefore:0}});await openedRefresh.tick()`);
  if(['timeout','pending'].includes(mode))await worker(`recoveryOffset=-180100;await openedRefresh.tick()`);
  const queued=await worker(`chrome.storage.local.get('sessionBookmarksClosedWatch').then(x=>x.sessionBookmarksClosedWatch.jobs)`);
  assert.equal(queued.filter(j=>j.id===id(n)&&j.mode==='opened-recovery').length,1,'queued '+mode);
  const at=loads.length;
  await worker(`recoveryOffset=0;await closedWatch.tick()`);
  await until(()=>saved(n),r=>r?.phase===expectedPhase,'temporary '+expectedPhase+' '+mode);
  await until(()=>visual(n),v=>v.marker===(expectedPhase==='complete'?'!':'?')&&!v.circle,'temporary marker '+mode);
  const source=await worker(`chrome.tabs.get(${tab.id})`),confirmation=await worker(`closedWatch.confirmations()`);
  assert.equal(source.active,false);assert.equal(source.url,url(n));
  if(mode.startsWith('frozen')||mode==='discarded')assert.equal(source[mode.startsWith('frozen')?'frozen':mode],true);
  assert.ok(confirmation.some(c=>c.id===id(n)&&c.source==='temporary-page'));
  await worker(`closedWatch.tick()`);assert.equal(loads.slice(at).filter(l=>l.n===n).length,1,'one network load '+mode);
  evidence.push({mode,expectedPhase,source:{id:tab.id,frozen:source.frozen,discarded:source.discarded,active:source.active},confirmed:confirmation.find(c=>c.id===id(n)),visual:await visual(n),loads:loads.slice(at),virtualAdvanceMs:['timeout','pending'].includes(mode)?360200:180100});
  if(mode==='frozen'){
   await send('Page.setWebLifecycleState',{state:'active'},session);
   assert.deepEqual(await page('({origin:performance.timeOrigin,url:location.href,draft:document.querySelector("textarea").value})'),before);
   await page(`document.querySelector('textarea').value='New user';document.querySelector('[data-testid=send-button]').click();document.querySelector('[data-testid=stop-button]')?.remove();document.querySelector('main').insertAdjacentHTML('beforeend','<article><div data-message-author-role="user" data-message-id="new-user-81">New user</div></article>')`);
   await until(()=>saved(n),r=>r?.author==='user','new user after thaw');
   await until(()=>visual(n),v=>v.marker!=='!','new user clears red');
   checks.push({name:'frozen draft/timeOrigin preserved and new user revokes temporary red',passed:true});
  }
  // Keep the source unreadable evidence above, then close this fixture to isolate the next case.
  await worker(`blockedSources.delete(${tab.id});await chrome.tabs.remove(${tab.id});await closedWatch.tabRemoved(${tab.id});await repository.dispatch('remove',{id:'${id(n)}'})`);
  console.log('passed '+mode);
 }
 // Original last-generating-tab-close path shares the same budget and real collector.
 const n=85;await worker(`repository.dispatch('add',{url:'${url(n)}',title:'Closed generating'})`);
 const closedTab=await worker(`chrome.tabs.create({url:'${url(n)}',active:false})`);
 await until(()=>saved(n),r=>r?.phase==='generating','closed initial');
 await worker(`recoveryOffset=-180100;await chrome.tabs.remove(${closedTab.id});await closedWatch.tabRemoved(${closedTab.id})`);
 modes.set(n,'complete');await worker(`recoveryOffset=0;await closedWatch.tick()`);
 await until(()=>saved(n),r=>r?.phase==='complete','closed completion');
 // Completion storage precedes receipt verification and asynchronous finally cleanup.
 // An alarm may own the check after the explicit tick returned; await its terminal state.
 const cleanupStarted=Date.now(),cleanupSamples=[];
 const closedCleanup=await until(async()=>{
  const snapshot=await worker(`Promise.all([chrome.storage.local.get('sessionBookmarksClosedWatch'),chrome.tabs.query({})]).then(([s,tabs])=>({state:s.sessionBookmarksClosedWatch,temporaryTabs:tabs.filter(t=>t.url?.startsWith('${url(n)}')||t.pendingUrl?.startsWith('${url(n)}')).map(t=>({id:t.id,url:t.url}))}))`);
  const sample={elapsedMs:Date.now()-cleanupStarted,jobs:snapshot.state.jobs.length,leases:snapshot.state.leases.length,temporaryTabs:snapshot.temporaryTabs.length};
  if(cleanupSamples.length<40)cleanupSamples.push(sample);return snapshot;
 },r=>r.state.jobs.length===0&&r.state.leases.length===0&&r.temporaryTabs.length===0,'closed completion ownership cleanup',35000);
 const closedState=closedCleanup.state;
 assert.equal(closedState.jobs.length,0);assert.equal(closedState.leases.length,0);assert.deepEqual(closedCleanup.temporaryTabs,[]);
 assert.ok(closedState.history.some(h=>h.id===id(n)&&h.reason==='assistant-complete'&&h.verified===true));
 checks.push({name:'closed last generating tab confirmed complete and stopped',passed:true,cleanupWaitMs:Date.now()-cleanupStarted,cleanupSamples});
 const trace=await worker('recoveryTrace');const sources=evidence.map(e=>e.source.id);
 assert.deepEqual(trace.reloads,[]);assert.deepEqual(trace.updates.filter(a=>sources.includes(a[0])),[]);
 assert.deepEqual(trace.activations.filter(e=>sources.includes(e.tabId)),[]);
 const result={passed:true,version,idleEvidence,realThrottle:true,elapsedMs:Date.now()-started,clock:'production service factories with virtual service deadlines; content timestamps and DOM receipts unchanged',evidence,checks,trace,loads};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({passed:true,checks:checks.length,modes:evidence.map(e=>e.mode),reloads:trace.reloads}));return result;
}
module.exports={serve,run};
