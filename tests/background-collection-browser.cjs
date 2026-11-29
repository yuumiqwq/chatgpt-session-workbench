'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc';
const url='https://chatgpt.com/c/'+uuid(49),id='chatgpt:'+uuid(49),mid=n=>'work-'+uuid(n)+'-assistant';
let reloadScenario=null;
const turn=(n,{phase='complete',text='past question'}={})=>`<div data-turn-key="${uuid(n)}"><div data-talvt-turn-state="${phase}"><section><h4>You said:</h4><div data-chatgpt-search-message-ids="${uuid(n)}"><div class="w-full" data-content-search-unit-key="${n}:user">${text}</div></div></section><section><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Synthetic response ${n}</div></section></div></div>`;
function serve(req,res){
 if(!req.url.startsWith('/c/'+uuid(49)))return false;
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 let content=turn(1);
 if(reloadScenario==='completed-reply')content+=turn(3,{text:'new question'});
 else if(reloadScenario)content=turn(3,{phase:'pending',text:'new question'}).replace('<div data-talvt-turn-state="pending">','<div id="permission-owner" data-talvt-turn-state="pending">').replace('Synthetic response 3','Synthetic response 3<section id="permission"><button>Allow once</button><button>Deny</button></section>');
 res.end('<!doctype html><main>'+content+'</main><form'+(reloadScenario==='linked'?' aria-controls="permission-owner"':'')+'><textarea id="prompt-textarea"></textarea><button aria-label="发送消息" type="submit">Send</button></form>');return true;
}
async function run({send,runtime,until,worker,origin,output,version}){
 assert.equal(process.env.WORKBENCH_REAL_THROTTLE,'1');const checks=[],timings=[];
 await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:(()=>{const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:'${url}',title:'Background collection'});s.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:'${mid(1)}',userMessageId:'work-${uuid(1)}-user',revision:42,observedAt:100};return s;})()})`);
 const tab=await worker(`chrome.tabs.create({url:'${url}',active:true})`);
 const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url),Boolean,'source');
 const session=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId,page=runtime(session);
 const read=()=>worker(`repository.dispatch('load').then(s=>s.state.bookmarks.find(b=>b.id==='${id}'))`);
 const diagnostic=()=>worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-diagnostics',action:'read'})`);
 await until(()=>worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-refresh',action:'health'}).catch(()=>({}))`),h=>h.currentValid,'initial read');
 // Deliberately delay every future isolated-world page timer while hidden.
 // The MV3 worker and browser DOM/message events retain their actual clocks.
 await worker(`chrome.scripting.executeScript({target:{tabId:${tab.id}},func:()=>{
  const timer=globalThis.setTimeout;globalThis.__throttledCalls=0;
  globalThis.setTimeout=(fn,ms,...args)=>{if(document.hidden){globalThis.__throttledCalls++;ms=Math.max(ms||0,60000);}return timer(fn,ms,...args);};
 }})`);
 await page(`document.querySelector('form').addEventListener('submit',e=>{e.preventDefault();document.querySelector('textarea').value='';document.querySelector('main').insertAdjacentHTML('beforeend',${JSON.stringify(turn(3,{phase:'in_progress',text:'new question'}))+ '+'+JSON.stringify(turn(2))});document.querySelector('form').insertAdjacentHTML('beforeend','<button type="button" aria-label="停止">Stop</button>')},{once:true});document.querySelector('textarea').value='new question';document.querySelector('textarea').focus()`);
 await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13},session);
 await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13},session);
 await page(`document.querySelector('form').requestSubmit(document.querySelector('button[type="submit"]'))`);
 await until(read,b=>b.activity?.phase==='running'&&b.activity.messageId===mid(3)&&b.replyState.messageId===mid(3),'sent generation');
 await worker(`chrome.tabs.create({url:'about:blank',active:true})`);
 await until(()=>page('document.hidden'),Boolean,'hidden source');
 const identity=await page('({url:location.href,timeOrigin:performance.timeOrigin})');
 await worker(`globalThis.backgroundTrace={activations:[],updates:[],reloads:[]};chrome.tabs.onActivated.addListener(e=>backgroundTrace.activations.push(e));const update=chrome.tabs.update.bind(chrome.tabs),reload=chrome.tabs.reload.bind(chrome.tabs);chrome.tabs.update=(...a)=>{backgroundTrace.updates.push(a);return update(...a);};chrome.tabs.reload=(...a)=>{backgroundTrace.reloads.push(a);return reload(...a);};`);
 const timed=async(name,mutate,predicate)=>{
  const start=Date.now();await page(mutate);
  try { await until(read,predicate,name,8000); }
  catch (error) {
   const receipt=await diagnostic();
   await fs.writeFile(path.join(output,'transition-failure.json'),JSON.stringify({name,receipt,saved:await read()},null,2));
   throw error;
  }
  timings.push({name,ms:Date.now()-start});assert.equal(await page('document.hidden'),true);
 };
 const permission=`document.querySelector('[data-turn-key="${uuid(3)}"] [data-talvt-turn-state]').insertAdjacentHTML('beforeend','<section id="permission"><button>Allow once</button><button>Deny</button></section>')`;
 await timed('permission without a panel or page timers',`document.querySelector('[aria-label="停止"]').remove();${permission}`,b=>b.activity?.phase==='awaiting_permission');
 checks.push('hidden permission updates without any panel polling or page-timer callback');
 await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:true})`);
 const pt=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
 const panel=runtime((await send('Target.attachToTarget',{targetId:pt.targetId,flatten:true})).sessionId);
 const view=()=>panel(`(()=>{const m=document.querySelector('[data-bookmark-id="${id}"] .reply-marker');return {text:m?.textContent||null,color:m?getComputedStyle(m).color:null}})()`);
 assert.equal((await until(view,v=>v.text==='?','green marker')).color,'rgb(39, 128, 69)');
 await timed('completion with delayed page timers',`document.querySelector('#permission').remove();document.querySelector('[data-turn-key="${uuid(3)}"] [data-talvt-turn-state]').setAttribute('data-talvt-turn-state','complete')`,b=>b.activity?.phase==='complete');
 assert.equal((await until(view,v=>v.text==='!','red marker')).color,'rgb(201, 44, 44)');
 const completedBookmark=await until(read,b=>b.replyState?.phase==='complete'&&b.activity?.phase==='complete','accepted first completion');
 checks.push('green permission becomes red completion in the production panel while the target stays hidden');
 const secondAt=Date.now();
 await timed('later background permission without a composer link',`document.querySelector('[data-turn-key="${uuid(3)}"] [data-talvt-turn-state]').setAttribute('data-talvt-turn-state','pending');${permission}`,b=>b.activity?.phase==='awaiting_permission');
 assert.equal((await until(view,v=>v.text==='?','later green')).color,'rgb(39, 128, 69)');
 timings.push({name:'second card to visible green marker',ms:Date.now()-secondAt});
 const secondRequest=(await until(read,b=>b.replyState?.phase==='awaiting_permission'&&b.replyState.revision>completedBookmark.replyState.revision,'second permission history')
  .catch(async error=>{
   await fs.writeFile(path.join(output,'permission-history-failure.json'),JSON.stringify({receipt:await diagnostic(),saved:await read()},null,2));
   throw error;
  })).replyState;
 assert.equal(await page("document.querySelector('form').hasAttribute('aria-controls')"),false);
 await timed('generation resumes after second permission',`document.querySelector('#permission').remove();document.querySelector('[data-turn-key="${uuid(3)}"] [data-talvt-turn-state]').setAttribute('data-talvt-turn-state','in_progress');document.querySelector('form').insertAdjacentHTML('beforeend','<button type="button" aria-label="停止">Stop</button>')`,b=>b.activity?.phase==='running');
 await until(view,v=>v.text===null,'no marker while running');
 const inCollector=fn=>worker(`chrome.scripting.executeScript({target:{tabId:${tab.id}},func:${fn.toString()}}).then(r=>r[0].result)`);
 await inCollector(()=>{
  const send=chrome.runtime.sendMessage.bind(chrome.runtime);
  const race=globalThis.completionRace={release:null,decision:null};
  chrome.runtime.sendMessage=async (message,...args)=>{
   if(message.action!=='activity-observe' || !message.observation.proof.complete || race.release)return send(message,...args);
   await new Promise(resolve=>{race.release=resolve;});
   chrome.runtime.sendMessage=send;
   const result=await send(message,...args);
   race.decision=result?.reason;
   return result;
  };
 });
 await page(`document.querySelector('[aria-label="停止"]').remove();document.querySelector('[data-turn-key="${uuid(3)}"] [data-talvt-turn-state]').setAttribute('data-talvt-turn-state','complete')`);
 await until(()=>inCollector(()=>Boolean(globalThis.completionRace.release)),Boolean,'activity observation in flight');
 const historyFirst=await until(async()=>{
  await worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-refresh',action:'rescan',id:'${id}'})`);
  return read();
 },b=>b.replyState?.phase==='complete','reply history committed first');
 assert.equal(historyFirst.activity.phase,'running');assert.equal((await view()).text,null);
 await inCollector(()=>globalThis.completionRace.release());
 await until(()=>inCollector(()=>globalThis.completionRace.decision),v=>v==='activity-stale-revision','first activity observation rejected');
 const retried=await until(read,b=>b.activity?.phase==='complete','activity retried against new reply revision',8000);
 assert.deepEqual(retried.replyState,historyFirst.replyState);
 assert.equal(retried.activity.instance,historyFirst.activity.instance);
 assert.equal(retried.activity.baseReplyRevision,historyFirst.replyState.revision);
 await until(view,v=>v.text==='!','later red');
 checks.push('history commits first, the stale activity is rejected, and a fresh sample of the same hidden reply restores red');
 checks.push('a second unlinked permission on the same reply turns green while hidden, clears on resume, and turns red at completion');
 const replyTurn=`document.querySelector('[data-turn-key="${uuid(3)}"] [data-talvt-turn-state]')`;
 await timed('permission while composer is unmounted',`window.parkedForm=document.querySelector('form');parkedForm.remove();${replyTurn}.setAttribute('data-talvt-turn-state','pending');${permission}`,b=>b.activity?.phase==='awaiting_permission');
 await until(view,v=>v.text==='?','green with no composer');
 await timed('resume without composer',`document.querySelector('#permission').remove();${replyTurn}.setAttribute('data-talvt-turn-state','in_progress')`,b=>b.activity?.phase==='running');
 await until(view,v=>v.text===null,'running with no composer');
 await timed('completion without composer',`${replyTurn}.setAttribute('data-talvt-turn-state','complete')`,b=>b.activity?.phase==='complete');
 await until(view,v=>v.text==='!','red with no composer');
 await page('document.body.append(parkedForm)');
 checks.push('the original reply can request permission and finish in the background while its composer is unmounted');
 await timed('render key replacement',`document.querySelector('[data-turn-key="${uuid(3)}"]').setAttribute('data-turn-key','${uuid(4)}')`,b=>b.replyState.messageId===mid(4)&&!b.activity);
 await until(view,v=>v.text==='!','remapped red');
 checks.push('stable actual user identity carries a locally submitted turn through render-key replacement');
 await page(`document.querySelector('main').innerHTML=${JSON.stringify(turn(6))}`);
 await until(diagnostic,d=>d.collection.snapshotReason!=='no-messages'&&d.collection.observed?.messageId===mid(6),'unproven candidate exposed');
 assert.equal((await read()).replyState.messageId,mid(4));
 checks.push('an unrelated unproven tail is readable but cannot overwrite accepted history');
 await page(`document.querySelector('form').removeAttribute('aria-controls');document.querySelector('textarea').value='next question';document.querySelector('form').addEventListener('submit',e=>{e.preventDefault();document.querySelector('textarea').value='';document.querySelector('main').insertAdjacentHTML('beforeend',${JSON.stringify(turn(7,{text:'next question'}))})},{once:true});document.querySelector('button[type="submit"]').click()`);
 await until(read,b=>b.replyState.messageId===mid(7),'later confirmed submit');await until(view,v=>v.text==='!','later send red');
 checks.push('a subsequent confirmed submit recovers from the unproven history window');
 await page(`document.querySelector('main').insertAdjacentHTML('beforeend','<section style="opacity:0">'+${JSON.stringify(turn(9,{phase:'in_progress'}))}+'</section>');document.querySelector('form').insertAdjacentHTML('beforeend','<section style="opacity:0"><button aria-label="停止">Stop</button></section>')`);
 const retained=await until(diagnostic,d=>d.structure?.stops.length&&d.structure.turns.at(-1).turnId===uuid(9),'retained pane diagnostic');
 assert.equal(retained.evidence.generation.stop,false);assert.equal(retained.structure.stops[0].cssHidden,true);
 assert.equal(retained.structure.stops[0].rendered,false);assert.equal(retained.structure.turns.at(-1).recognized,0);
 assert.equal((await view()).text,'!');assert.equal((await read()).replyState.messageId,mid(7));
 checks.push('transparent retained Work messages and Stop are excluded by native layout visibility while the tab stays hidden');
 const trace=await worker('backgroundTrace');assert.deepEqual(trace.activations.filter(e=>e.tabId===tab.id),[]);
 assert.deepEqual(trace.updates.filter(a=>a[0]===tab.id),[]);assert.deepEqual(trace.reloads,[]);
 assert.deepEqual(await page('({url:location.href,timeOrigin:performance.timeOrigin})'),identity);
 const throttle=await worker(`chrome.scripting.executeScript({target:{tabId:${tab.id}},func:()=>({hidden:document.hidden,delayedTimers:globalThis.__throttledCalls})}).then(r=>r[0].result)`);
 assert.equal(throttle.hidden,true);assert.ok(throttle.delayedTimers>0);
 checks.push('the original tab stays hidden in the same document with no activation, navigation, or reload');
 // Explicit test reload, after the preceding no-navigation assertions. Reuse
 // the captured accepted execution from this very tab, not a foreground read.
 for(const mode of ['linked','unlinked']){
  const before=await page("document.querySelector('main').replaceChildren();performance.timeOrigin");
  reloadScenario=mode;
  const seed=mode==='linked'?completedBookmark:{...completedBookmark,replyState:secondRequest};
  await worker(`chrome.storage.local.set({sessionBookmarks:{...BookmarkModel.emptyState(),bookmarks:[${JSON.stringify(seed)}]}})`);
  await send('Page.reload',{},session);
  await until(()=>page('performance.timeOrigin'),v=>v!==before,'replacement document');
  const health=await until(()=>worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-refresh',action:'health'}).catch(()=>({}))`),h=>Boolean(h.documentId),'replacement collector');
  await until(read,b=>b.activity?.phase==='awaiting_permission'&&b.activity.source.documentId===health.documentId,'permission after background reload: '+mode);
  await until(view,v=>v.text==='?','reloaded green');assert.equal(await page('document.hidden'),true);
 }
 reloadScenario='completed-reply';
 for(const phase of ['running','unresolved']){
  const before=await page("document.querySelector('main').replaceChildren();performance.timeOrigin");
  const seed={...completedBookmark,activity:{...completedBookmark.activity,phase,baseReplyRevision:completedBookmark.replyState.revision-1}};
  await worker(`chrome.storage.local.set({sessionBookmarks:{...BookmarkModel.emptyState(),bookmarks:[${JSON.stringify(seed)}]}})`);
  await until(view,v=>v.text===null,'completion masked by old '+phase+' activity');
  await send('Page.reload',{},session);
  await until(()=>page('performance.timeOrigin'),v=>v!==before,'reloaded completed reply');
  const restored=await until(read,b=>b?.activity?.phase==='complete','recovered saved completion: '+phase);
  assert.equal(restored.activity.instance,seed.activity.instance);
  assert.equal(restored.activity.baseReplyRevision,seed.replyState.revision);
  assert.deepEqual(restored.replyState,seed.replyState);
  assert.equal((await until(view,v=>v.text==='!','recovered red')).color,'rgb(201, 44, 44)');
  assert.equal(await page('document.hidden'),true);
 }
 const finalTrace=await worker('backgroundTrace');assert.deepEqual(finalTrace.activations.filter(e=>e.tabId===tab.id),[]);
 checks.push('an explicitly reloaded hidden tab reacquires its own current permission without activation');
 checks.push('the new collector recovers a visible unlinked request from the older conflicting saved records on its original tab');
 checks.push('reloading the original tab restores red for completed replies with older running or unresolved activity');
 const report={passed:true,extensionVersion:await worker('chrome.runtime.getManifest().version'),version,checks,timings,throttle,trace,
  scope:'isolated headless Edge; production MV3 and panel; synthetic Work DOM; normal browser throttle plus explicit 60-second content-timer delay'};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
