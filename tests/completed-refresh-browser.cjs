'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc';
const url='https://chatgpt.com/c/'+uuid(91),id='chatgpt:'+uuid(91);
const turn=n=>`<div data-turn-key="${uuid(n)}"><div data-talvt-turn-state="complete"><section><h4>You said:</h4><div class="w-full" data-content-search-unit-key="${n}:user">Synthetic prompt</div></section><section><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Completed synthetic response</div></section></div></div>`;
function serve(req,res){
 if(!req.url.includes('/c/'+uuid(91)))return false;
 res.writeHead(200,{'content-type':'text/html','cache-control':'no-store'});
 res.end('<!doctype html><main>'+turn(91)+'</main><form><textarea id="prompt-textarea"></textarea></form>');return true;
}
async function run({send,runtime,until,worker,origin,output,version,target}){
 const checks=[];
 await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarksManualPro:true,sessionBookmarks:(()=>{
  const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:${JSON.stringify(url)},title:'Completion regression'});
  s.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:'work-${uuid(91)}-assistant',userMessageId:'work-${uuid(91)}-user',revision:13,observedAt:1000};return s;
 })()})`);
 const panelTab=await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:false})`);
 const panelTarget=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel target');
 const panel=runtime((await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId);
 const source=await worker(`chrome.tabs.create({url:${JSON.stringify(url)},active:true})`);
 const saved=()=>worker(`repository.dispatch('load').then(s=>s.state.bookmarks.find(b=>b.id==='${id}'))`);
 const health=()=>worker(`chrome.tabs.sendMessage(${source.id},{channel:'session-bookmarks-refresh',action:'health',requestId:'fixture'}).catch(()=>null)`);
 const read=()=>panel(`(()=>{const row=document.querySelector('.bookmark[data-bookmark-id="${id}"]'),m=row?.querySelector('.reply-marker');return {marker:m?.textContent||null,color:m?getComputedStyle(m).color:null};})()`);
 await until(health,r=>r?.currentValid&&r.replyState?.phase==='complete','initial completion');
 await until(read,r=>r.marker==='!','initial panel red');
 await worker(`chrome.scripting.executeScript({target:{tabId:${source.id}},func:()=>{
  const stop=document.createElement('button');stop.setAttribute('aria-label','停止');stop.id='unrelated-stop';document.body.append(stop);
  const old=document.createElement('article');old.innerHTML='<div data-is-streaming="true">Unrelated older streaming display</div>';document.body.prepend(old);
 }})`);
 // Let the production observer process the added controls before rescan.
 await until(()=>worker(`chrome.tabs.sendMessage(${source.id},{channel:'session-bookmarks-refresh',action:'rescan',id:'${id}',requestId:'noise'})`),r=>r?.initialized,'noise rescan');
 const afterNoise=await saved();assert.equal(afterNoise.replyState.phase,'complete');assert.equal(afterNoise.replyState.revision,13);
 assert.equal((await read()).marker,'!');checks.push('unrelated Stop and streaming display preserve completed r13 and actual red panel');
 await worker(`chrome.scripting.executeScript({target:{tabId:${source.id}},func:()=>{
  const turn=document.querySelector('[data-talvt-turn-state]');
  turn.querySelector('[data-conversation-role="assistant"]').nextElementSibling.innerHTML='<div data-dil-response><div role="status" data-dil-render-failed>Unable to load this response</div><button>Reload response</button></div>';
  turn.setAttribute('data-talvt-turn-state','in_progress');
 }})`);
 const failedRender=await until(()=>worker(`chrome.tabs.sendMessage(${source.id},{channel:'session-bookmarks-refresh',action:'rescan',id:'${id}',requestId:'renderer-failed'})`),r=>r?.health?.snapshotReason==='reply-render-failed','failed renderer');
 assert.equal(failedRender.initialized,false);assert.equal(failedRender.noData,true);
 assert.equal((await saved()).replyState.phase,'complete');assert.equal((await saved()).replyState.revision,13);
 await worker(`chrome.scripting.executeScript({target:{tabId:${source.id}},func:()=>{
  const turn=document.querySelector('[data-talvt-turn-state]');
  turn.querySelector('[data-conversation-role="assistant"]').nextElementSibling.textContent='Recovered final output';
  turn.setAttribute('data-talvt-turn-state','complete');
 }})`);
 await until(health,r=>r?.currentValid&&r.replyState?.phase==='complete','rendered response recovery');
 assert.equal((await read()).marker,'!');checks.push('failed response renderer is unavailable without changing confirmed history, then recovers after output loads');
 // Keep Dots and guide listeners, lose only the primary protocol listeners.
 await worker(`chrome.scripting.executeScript({target:{tabId:${source.id}},func:()=>{
  const add=chrome.runtime.onMessage.addListener;chrome.runtime.onMessage.addListener=()=>{};
  try{globalThis.__workbenchReceiver.ensure();}finally{chrome.runtime.onMessage.addListener=add;}
 }})`);
 const empty=await worker(`(async()=>({main:await chrome.tabs.sendMessage(${source.id},{channel:'session-bookmarks-refresh',action:'health',requestId:'missing'}),dots:await chrome.tabs.sendMessage(${source.id},{channel:'session-bookmarks-dots-unread',action:'version'})}))()`);
 assert.equal(empty.main,undefined);assert.equal(empty.dots.version,(await worker('chrome.runtime.getManifest().version')));
 await worker(`receivers.changed(${source.id})`);
 const recovered=await worker(`receivers.health(${source.id})`);
 assert.equal(recovered.status,'available',JSON.stringify(recovered));
 assert.equal((await saved()).replyState.revision,13);
 checks.push('empty protocol receipt with live Dots listener repairs primary collector without page reload');
 // A real extension reload invalidates old contexts in Chromium.
 await worker('setTimeout(()=>chrome.runtime.reload(),100);true');
 const replacement=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.type==='service_worker'&&t.url===target.url&&t.targetId!==target.targetId),Boolean,'replacement worker');
 worker=runtime((await send('Target.attachToTarget',{targetId:replacement.targetId,flatten:true})).sessionId);
 await until(()=>worker('typeof receivers!=="undefined"'),Boolean,'replacement services');
 await worker(`receivers.changed(${source.id})`);
 await until(health,r=>r?.currentValid&&r.replyState?.phase==='complete','collector after actual extension reload');
 assert.equal((await saved()).replyState.revision,13);
 checks.push('actual extension reload restores current main collector while preserving completed r13');
 await worker(`globalThis.incidentRefresh=null;openedRefresh.withManualRun(()=>closedWatch.withManualRun(()=>sessionRefresh.run())).then(r=>incidentRefresh=r);`);
 const refreshed=await until(()=>worker('globalThis.incidentRefresh||null'),Boolean,'manual refresh',100000);
 assert.deepEqual([refreshed.success,refreshed.failed,refreshed.skipped],[1,0,0],JSON.stringify(refreshed.details));
 assert.equal((await saved()).replyState.phase,'complete');
 checks.push('refresh all confirms completed history without converting it to generating');
 for(let n=0;n<3;n++){
  const fresh=await worker(`chrome.tabs.create({url:${JSON.stringify(url)},active:false})`);
  await until(()=>worker(`chrome.tabs.sendMessage(${fresh.id},{channel:'session-bookmarks-refresh',action:'health',requestId:'cold'}).catch(()=>null)`),r=>r?.currentValid&&r.replyState?.phase==='complete','cold page '+n);
  assert.equal((await saved()).replyState.phase,'complete');await worker(`chrome.tabs.remove(${fresh.id})`);
 }
 checks.push('three cold documents retain completion with normal background throttling');
 const report={passed:true,scope:'isolated Edge, real MV3 and reload, synthetic local HTTPS pages',version,source,afterNoise,failedRender,empty,recovered,refreshed,checks};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:true,checks}));return report;
}
module.exports={serve,run};
