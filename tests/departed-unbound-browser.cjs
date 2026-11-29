'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid='00000043-abcd-4000-8000-123456789abc',turn='00000095-abcd-4000-8000-123456789abc';
const url='https://chatgpt.com/c/'+uuid,id='chatgpt:'+uuid;
const reply={author:'assistant',phase:'complete',messageId:'work-'+turn+'-assistant',userMessageId:'work-'+turn+'-user',revision:95,observedAt:1000};
function serve(req,res){
 if(!req.url.startsWith('/c/'+uuid))return false;
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 res.end(`<!doctype html><main><div data-turn-key="${turn}"><div data-talvt-turn-state="complete"><section><h4>You said:</h4><div class="w-full" data-content-search-unit-key="fixture:user">Synthetic prompt</div></section><section><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Completed synthetic response</div></section></div></div></main><form><textarea id="prompt-textarea"></textarea>${req.url.includes('source=1')?'<button data-testid="stop-button" aria-label="Stop">Stop</button>':''}</form>`);
 return true;
}
async function run({send,runtime,until,worker,origin,output,version,target}){
 const checks=[];let panel,panelTab;
 async function seed(activity){await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:(()=>{
   const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:'${url}',title:'Departed unbound regression'});
   s.bookmarks[0].replyState=${JSON.stringify(reply)};${activity?'s.bookmarks[0].activity='+JSON.stringify(activity)+';':''}return s;
 })()})`);}
 async function openPanel(){
   panelTab=await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:false})`);
   const t=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
   panel=runtime((await send('Target.attachToTarget',{targetId:t.targetId,flatten:true})).sessionId);
   await until(view,v=>v.row, 'panel row');
 }
 const saved=()=>worker(`repository.dispatch('load').then(s=>s.state.bookmarks.find(b=>b.id==='${id}'))`);
 const diag=tab=>worker(`chrome.tabs.sendMessage(${tab},{channel:'session-bookmarks-diagnostics',action:'read'}).catch(()=>null)`);
 const view=()=>panel(`(()=>{const r=document.querySelector('[data-bookmark-id="${id}"]'),m=r?.querySelector('.reply-marker');return {row:!!r,marker:m?.textContent||null,color:m?getComputedStyle(m).color:null};})()`);
 const click=()=>panel(`document.querySelector('[data-bookmark-id="${id}"] .bookmark-link').click();true`);
 async function recovered(tab,label){
   const current=await until(saved,b=>b?.replyState?.revision===96&&!b.activity,label);
   assert.equal(current.replyState.messageId,reply.messageId);
   const v=await until(view,v=>v.marker==='!','red marker');assert.equal(v.color,'rgb(201, 44, 44)');
   const journal=await worker("chrome.storage.local.get('sessionBookmarksSelections').then(s=>s.sessionBookmarksSelections)");
   assert.equal(journal.at(-1).previousActivity.phase,'running');assert.equal(journal.at(-1).previousActivity.messageId,undefined);
   if(tab)await until(()=>worker(`chrome.tabs.sendMessage(${tab},{channel:'session-bookmarks-refresh',action:'health',requestId:'after'}).catch(()=>null)`),h=>h?.currentValid&&!h.activity,'confirmed history');
   checks.push(label);
 }
 await seed();await openPanel();let orphan;
 for(const mode of ['closed','navigated']){
   await seed();const source=await worker(`chrome.tabs.create({url:'${url}?source=1',active:true})`);
   const running=await until(saved,b=>b?.activity?.phase==='running'&&b.activity.source.tabId===source.id,'real composer starts unbound activity');
   assert.equal(running.activity.messageId,undefined);assert.equal(running.replyState.revision,95);orphan=running.activity;
   const reader=await worker(`chrome.tabs.create({url:'${url}',active:false})`);
   await until(()=>diag(reader.id),d=>d?.collection?.storedRevision===95&&d.collection.acknowledged?.phase==='complete','completed new reader');
   await click();await until(()=>worker('bookmarkOpen.snapshot('+JSON.stringify(id)+')'),s=>s?.events?.at(-1)?.reason==='state-not-eligible','live source is preserved');
   assert.equal((await saved()).activity.instance,orphan.instance);assert.equal((await view()).marker,null);
   checks.push('live unbound execution remains running before its source '+mode);
   if(mode==='closed')await worker(`chrome.tabs.remove(${source.id})`);else await worker(`chrome.tabs.update(${source.id},{url:'about:blank'})`);
   await click();await recovered(reader.id,'actual bookmark click restores completed r96 after source '+mode);
   await worker(`chrome.tabs.remove(${reader.id})`);if(mode==='navigated')await worker(`chrome.tabs.remove(${source.id})`);
 }
 await worker(`chrome.tabs.remove(${panelTab.id})`);await seed(orphan);await worker('setTimeout(()=>chrome.runtime.reload(),100);true');
 const replacement=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.type==='service_worker'&&t.url===target.url&&t.targetId!==target.targetId),Boolean,'replacement worker');
 worker=runtime((await send('Target.attachToTarget',{targetId:replacement.targetId,flatten:true})).sessionId);
 await until(()=>worker('typeof bookmarkOpen!=="undefined"'),Boolean,'replacement services');await openPanel();
 const reloaded=await worker(`chrome.tabs.create({url:'${url}',active:true})`);
 await until(()=>diag(reloaded.id),d=>d?.collection?.acknowledged?.phase==='complete','reloaded current pair');
 await click();await recovered(reloaded.id,'actual extension reload retains the orphan and bookmark selection then recovers it');await worker(`chrome.tabs.remove(${reloaded.id})`);
 for(const mode of ['closed','opened']){
   await seed(orphan);let source;
   if(mode==='opened'){
     source=await worker(`chrome.tabs.create({url:'${url}',active:true})`);
     const d=await until(()=>diag(source.id),d=>d?.collection?.acknowledged?.phase==='complete','matching r95 reader');
     assert.equal(d.collection.health.currentValid,false);
   }
   await worker(`globalThis.orphanRefresh=null;openedRefresh.withManualRun(()=>closedWatch.withManualRun(()=>sessionRefresh.run())).then(value=>orphanRefresh={value},error=>orphanRefresh={error:error.message});true`);
   const outcome=await until(()=>worker('orphanRefresh'),Boolean,'manual refresh '+mode,100000);
   assert.equal(outcome.error,undefined);assert.equal(outcome.value.success,1,JSON.stringify(outcome.value.details));assert.equal(outcome.value.failed,0);assert.equal(outcome.value.skipped,0);
   assert.equal(outcome.value.cleanup.created,1);assert.equal(outcome.value.cleanup.closed,1);
   await recovered(source?.id,'manual refresh reconciles matching completed history with unbound activity: '+mode);
   if(source){assert.equal((await worker(`chrome.tabs.get(${source.id})`)).url,url);await worker(`chrome.tabs.remove(${source.id})`);}
 }
 const report={passed:true,version,checks,source:'isolated headless Edge with real MV3 storage, actual source close/navigation and extension reload, production panel CSS; synthetic Work DOM'};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
