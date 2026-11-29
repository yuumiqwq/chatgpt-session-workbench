'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid=n=>`${String(n).padStart(8,'0')}-abcd-4000-8000-123456789abc`,id='chatgpt:'+uuid(201),url='https://chatgpt.com/c/'+uuid(201),mid=n=>'work-'+uuid(n)+'-assistant';
const saved={author:'assistant',phase:'complete',messageId:mid(90),userMessageId:'work-'+uuid(90)+'-user',revision:53,observedAt:100};
let reloadHead=null;
function turn(n,phase='complete'){return `<div data-turn-key="${uuid(n)}"><div data-talvt-turn-state="${phase}"><section><h4>你说：</h4><div class="group/user-message"><div data-content-search-unit-key="fallback-turn-${n}:0:user">Synthetic question ${n}</div></div></section><section style="display:contents"><span hidden data-chatgpt-agent-turn-start></span><div><button type="button">Thinking</button></div></section><section data-content-search-unit-key="fallback-turn-${n}:2:assistant" data-chatgpt-search-unit-key="fallback-turn-${n}:2:assistant" data-chatgpt-search-message-ids="${uuid(n+1000)} ${uuid(n+1000)}"><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Synthetic answer ${n}</div></section></div></div>`;}
function serve(req,res){if(!req.url.startsWith('/c/'+uuid(201)))return false;res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});res.end('<!doctype html><meta charset="utf-8"><main>'+[1,2,3,4,5,6,90].map(n=>turn(n)).join('')+(reloadHead?turn(reloadHead):'')+'</main><form><div data-composer-markdown contenteditable="true" role="textbox"></div></form>');return true;}
async function run({send,runtime,until,worker:initialWorker,origin,output,version,target,workerSession}){
 let evaluateWorker=initialWorker;const worker=source=>evaluateWorker(`(async()=>{${source}})()`),checks=[];
 const panelTab=await worker(`const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:${JSON.stringify(url)},title:'Reliability'});s.bookmarks[0].replyState=${JSON.stringify(saved)};await chrome.storage.local.set({sessionBookmarks:s,sessionBookmarksSelectedCategory:'all',sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'}});return chrome.tabs.create({url:${JSON.stringify(origin+'/panel.html')},active:false});`);
 const panelTarget=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');const panelSession=(await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId,panel=runtime(panelSession);
 const tab=await worker(`return chrome.tabs.create({url:${JSON.stringify(url)},active:true});`);
 const pageTarget=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url),Boolean,'fixture');const pageSession=(await send('Target.attachToTarget',{targetId:pageTarget.targetId,flatten:true})).sessionId,page=runtime(pageSession);
 const read=()=>worker(`return (await repository.dispatch('load')).state.bookmarks.find(b=>b.id===${JSON.stringify(id)});`);
 const diag=()=>worker(`return chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-diagnostics',action:'read'});`);
 const marker=()=>panel(`document.querySelector('[data-bookmark-id="${id}"] .reply-marker')?.textContent||null`);
 async function stage(phase,mark,timeout){const b=await until(read,b=>b?.activity?.phase===phase,phase,timeout);await until(marker,m=>m===mark,'marker '+phase);return b.activity;}
 await until(diag,d=>d.collection.health.currentValid&&d.evidence.messages===14,'learn completed history');await until(marker,m=>m==='!','saved red');
 await page(`document.querySelector('[data-turn-key="${uuid(90)}"]').remove();document.querySelector('form').insertAdjacentHTML('beforeend','<button type="button" aria-label="停止"></button>')`);
 const first=await stage('running',null);assert.equal(first.messageId,undefined);const incident=await diag();assert.equal(incident.evidence.composer.running,true);assert.equal(incident.collection.snapshotReason,'known-user-replay');checks.push('completed history plus label Stop clears saved red');
 const realId=uuid(1007),currentTurn=`document.querySelector('[data-turn-key="${uuid(7)}"] [data-talvt-turn-state]')`;
 const currentAnswer=`${currentTurn}.querySelector('h4[data-conversation-role="assistant"]').nextElementSibling`;
 await page(`document.querySelector('main').insertAdjacentHTML('beforeend',${JSON.stringify(turn(7,'in_progress'))});${currentAnswer}.setAttribute('data-chatgpt-search-message-ids','${realId}')`);
 await until(read,b=>b.activity?.messageId===realId,'late binding');assert.equal((await read()).activity.instance,first.instance);checks.push('late active head binds existing execution');
 await page(`document.querySelector('form button').remove();document.querySelector('[data-turn-key="${uuid(7)}"] [data-talvt-turn-state]').setAttribute('data-talvt-turn-state','pending')`);await stage('unresolved',null);checks.push('Stop disappearance stays unresolved');
 await worker(`await chrome.tabs.update(${panelTab.id},{active:true});`);
 await until(()=>page('document.hidden'),Boolean,'source hidden before replacing output');
 const documentBefore=await page('performance.timeOrigin');
 await page(`${currentAnswer}.removeAttribute('data-chatgpt-search-message-ids');${currentTurn}.setAttribute('data-talvt-turn-state','complete')`);
 const aliasCompletion=await stage('complete','!',8000);
 assert.equal(aliasCompletion.instance,first.instance);
 assert.equal(aliasCompletion.messageId,realId);
 assert.deepEqual((await read()).replyState,saved);
 assert.equal(await page('performance.timeOrigin'),documentBefore);
 assert.equal(await page('document.hidden'),true);
 assert.equal(await panel(`getComputedStyle(document.querySelector('[data-bookmark-id="${id}"] .reply-marker')).color`),'rgb(201, 44, 44)');
 checks.push('a bound completion restores red in the hidden tab after its Work assistant search ID disappears');
 await worker(`await chrome.tabs.update(${tab.id},{active:true});`);
 await page(`document.querySelector('form').insertAdjacentHTML('beforeend','<button type="button" aria-label="停止"></button>');document.querySelector('main').insertAdjacentHTML('beforeend',${JSON.stringify(turn(8,'in_progress'))})`);
 const second=await stage('running',null);assert.notEqual(second.instance,first.instance);assert.equal(second.messageId,mid(8));reloadHead=8;
 await worker(`await chrome.tabs.reload(${tab.id});`);const recovered=await stage('complete','!');assert.equal(recovered.instance,second.instance);checks.push('same-tab new document restores completion without aria-controls');
 // Keep the original source tab hidden throughout reload and completion. The
 // previous scenario only tested a foreground reload and missed this incident.
 for(const unfocused of [false,true]) {
  await worker(`await chrome.windows.update(${tab.windowId},{focused:true});await chrome.tabs.update(${tab.id},{active:true});`);
  const n=unfocused?81:80;
  await page(`document.querySelector('form').insertAdjacentHTML('beforeend','<button type="button" aria-label="停止"></button>');document.querySelector('main').insertAdjacentHTML('beforeend',${JSON.stringify(turn(n,'in_progress'))})`);
  const active=await stage('running',null);reloadHead=n;
  await worker(`await chrome.tabs.create({url:'about:blank',active:true,windowId:${tab.windowId}});${unfocused?`await chrome.windows.create({url:'about:blank',focused:true});await chrome.windows.update(${tab.windowId},{focused:false});`:''}`);
  await until(()=>page('document.visibilityState'),v=>v==='hidden','source hidden');
  if(unfocused)assert.equal(await worker(`return (await chrome.windows.get(${tab.windowId})).focused;`),false);
  await worker(`await chrome.tabs.reload(${tab.id});`);
  const finished=await stage('complete','!');assert.equal(finished.instance,active.instance);
  assert.equal(await page('document.visibilityState'),'hidden');
  await until(diag,d=>d.collection.health.currentValid&&d.collection.health.confirmationBasis==='activity','activity health after hidden reload');
  await worker(`await receivers.changed(${tab.id});`);
  assert.equal((await worker(`return receivers.health(${tab.id});`)).status,'available');
  checks.push(`background reload completes and confirms red without activation; windowFocused=${!unfocused}`);
 }
 await worker(`await chrome.windows.update(${tab.windowId},{focused:true});await chrome.tabs.update(${tab.id},{active:true});`);
 await page(`document.querySelector('form').insertAdjacentHTML('beforeend','<button type="button" aria-label="停止"></button>');document.querySelector('main').insertAdjacentHTML('beforeend',${JSON.stringify(turn(9,'in_progress'))})`);const third=await stage('running',null);
 await send('ServiceWorker.enable',{},panelSession);await send('Target.detachFromTarget',{sessionId:workerSession});await send('ServiceWorker.stopAllWorkers',{},panelSession);await panel(`chrome.runtime.sendMessage({action:'load',payload:{}}).catch(()=>null)`);
 const next=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.type==='service_worker'&&t.url===target.url&&t.targetId!==target.targetId),Boolean,'restarted worker');evaluateWorker=runtime((await send('Target.attachToTarget',{targetId:next.targetId,flatten:true})).sessionId);
 await until(()=>worker('return typeof repository;'),v=>v==='object','repository restored');assert.equal((await read()).activity.instance,third.instance);
 await page(`document.querySelector('form button').remove();document.querySelector('[data-turn-key="${uuid(9)}"] [data-talvt-turn-state]').setAttribute('data-talvt-turn-state','complete')`);const finished=await stage('complete','!');assert.equal(finished.instance,third.instance);checks.push('real service worker restart preserves instance and accepts later completion');
 const report={passed:true,browser:version.product,extensionVersion:await worker('return chrome.runtime.getManifest().version;'),realThrottle:process.env.WORKBENCH_REAL_THROTTLE==='1',checks,scope:'isolated local HTTPS synthetic Work; real MV3, DOM mutations and storage; no real 48-hour usage claim'};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
