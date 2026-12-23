'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const conversation='08880000-c0de-4000-8000-000000000005',url='https://chatgpt.com/c/'+conversation,id='chatgpt:'+conversation;
let completeOnLoad=false;
const turnId='16d7279c-b807-4a3e-a284-6677936e31de';
function serve(req,res){
 if(!req.url.startsWith('/c/'+conversation))return false;
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 res.end(`<!doctype html><meta charset="utf-8"><main><div data-turn-key="${turnId}"><div id="current-head" data-talvt-turn-state="${completeOnLoad?'complete':'in_progress'}"><section><span hidden data-chatgpt-agent-turn-start></span><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Local assistant output</div></section></div></div></main><form aria-controls="current-head"><textarea id="prompt-textarea"></textarea>${completeOnLoad?'':'<button type="button" data-testid="stop-button">Stop</button>'}</form><script>
 window.permission=()=>{const p=document.createElement('section');p.id='permission';p.innerHTML='<button>Allow</button><button>Deny</button>';document.querySelector('[data-talvt-turn-state]').append(p);};
 </script>`);return true;
}
async function run({send,runtime,until,worker,origin,output,version}){
 assert.equal(process.env.WORKBENCH_REAL_THROTTLE,'1');const raw=worker;worker=s=>raw(`(async()=>{${s}})()`);
 await worker(`globalThis.activityTrace={reloads:[],updates:[]};globalThis.trace=activityTrace;for(const k of ['reload','update']){const fn=chrome.tabs[k].bind(chrome.tabs);chrome.tabs[k]=(...a)=>{activityTrace[k==='reload'?'reloads':'updates'].push(a);return fn(...a);};}
 const s=BookmarkModel.createCategory(BookmarkModel.emptyState(),{id:'family',name:'Family'});const b=BookmarkModel.addBookmark(s,{url:'${url}',title:'Incident activity',categoryId:'family'});b.bookmarks[0].replyState={author:'assistant',phase:'complete',revision:12,observedAt:1793171131642,messageId:'work-957e5d6e-3f78-4206-b146-a10ee5d8ec74-assistant',userMessageId:'work-957e5d6e-3f78-4206-b146-a10ee5d8ec74-user'};
 await chrome.storage.local.set({sessionBookmarks:b,sessionBookmarksSelectedCategory:'all',sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'}});await chrome.tabs.create({url:'${origin}/panel.html',active:false});`);
 const panelTarget=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
 const panel=runtime((await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId);
 const tab=await worker(`return await chrome.tabs.create({url:'${url}',active:true});`);
 const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url),Boolean,'activity source');
 const session=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId,page=runtime(session);
 const saved=()=>worker(`return (await repository.dispatch('load')).state.bookmarks.find(b=>b.id==='${id}');`);
 const visible=()=>panel(`(()=>{const r=document.querySelector('[data-bookmark-id="${id}"]');return{marker:r?.querySelector('.reply-marker')?.textContent||null,count:document.querySelector('.reply-count')?.textContent||null,circle:!!r?.querySelector('.receiver-unavailable')}})()`);
 const checks=[],phases=[];async function stage(phase,marker){const b=await until(saved,b=>b?.activity?.phase===phase,phase);assert.equal(b.replyState.revision,12);assert.equal(b.replyState.phase,'complete');const view=await until(visible,v=>v.marker===marker,'visible '+phase);assert.equal(view.circle,false);assert.equal(view.count,marker==='!'?'1':null);phases.push({phase,activity:b.activity,view});}
 await stage('running',null);const timeOrigin=await page('performance.timeOrigin');assert.equal(await page('document.querySelectorAll("[data-message-author-role=user]").length'),0);checks.push('initial r12, no user node or submit: accepted current activity clears marker and count, history unchanged');
 await page(`document.querySelector('#current-head').insertAdjacentHTML('beforeend', '<section id="reversed-user"><h4>You said:</h4><div class="w-full" data-content-search-unit-key="fixture:0:user">Fixture user</div></section>');permission()`);
 await stage('awaiting_permission','?');assert.equal(await page('!!document.querySelector("[data-testid=stop-button]")'),true);checks.push('permission in reversed Work pair outranks simultaneous current Stop');
 await page('document.querySelector("#permission").remove()');await stage('running',null);checks.push('resolved permission resumes current execution');
 await page('document.querySelector("#reversed-user").remove()');
 await page('document.querySelector("[data-testid=stop-button]").remove();document.querySelector("[data-talvt-turn-state]").setAttribute("data-talvt-turn-state","pending")');await stage('unresolved',null);checks.push('Stop disappears without completion: unresolved does not resurrect old r12');
 await page('document.querySelector("[data-talvt-turn-state]").setAttribute("data-talvt-turn-state","complete")');await stage('complete','!');checks.push('same execution output completes and marker/count return');
 assert.equal(await page('performance.timeOrigin'),timeOrigin);const trace=await worker('return activityTrace;');
 assert.deepEqual(trace.reloads,[]);
 for(const update of trace.updates)assert.deepEqual(update,[tab.id,{autoDiscardable:false}]);
 await page(`document.querySelector('[data-talvt-turn-state]').setAttribute('data-talvt-turn-state','in_progress');document.querySelector('form').insertAdjacentHTML('beforeend','<button type="button" data-testid="stop-button">Stop</button>')`);await stage('running',null);
 completeOnLoad=true;
 await worker(`await closedWatch.tabSeen(await chrome.tabs.get(${tab.id}));await chrome.tabs.remove(${tab.id});await closedWatch.tabRemoved(${tab.id});`);
 const journal=()=>worker('return (await chrome.storage.local.get(BookmarkClosedWatch.KEY))[BookmarkClosedWatch.KEY];');
 const queued=await until(journal,j=>j.jobs.some(x=>x.id===id),'activity closed queue');assert.equal(queued.jobs.length,1);assert.equal(queued.jobs[0].activity.phase,'running');assert.equal(queued.jobs[0].revision,12);
 await worker(`const raw=await chrome.storage.local.get([BookmarkClosedWatch.KEY,BookmarkRefreshCadence.KEY]);const j=raw[BookmarkClosedWatch.KEY],budget=raw[BookmarkRefreshCadence.KEY];for(const job of j.jobs)job.dueAt=Math.max(0,job.dueAt-180100);budget.notBefore=Math.max(0,(budget.notBefore||0)-180100);for(const e of budget.entries||[])e.at=Math.max(0,e.at-180100);await chrome.storage.local.set({[BookmarkClosedWatch.KEY]:j,[BookmarkRefreshCadence.KEY]:budget});const cadence=BookmarkRefreshCadence.createStore(chrome.storage.local);Object.assign(closedWatch,BookmarkClosedWatch.createService({browser:chrome,repository:activeRepository,claim:cadence.claim,isOtherTemporary:t=>sessionRefresh.isTemporary(t)}));await closedWatch.recover();await closedWatch.tick();`);
 await stage('complete','!');const cleanup=await until(journal,j=>!j.jobs.length&&!j.leases.length,'activity owned cleanup');assert.equal((await worker(`return await chrome.tabs.query({url:'${url}*'});`)).length,0);checks.push('activity close/restart/three-minute budget: owned temporary real content completion preserves history and removes job/lease/page');
 const recoveryTrace=await worker('return activityTrace;');assert.equal(recoveryTrace.reloads.length,0);
 const navigation=recoveryTrace.updates.filter(([,changes])=>Object.keys(changes).length!==1||typeof changes.autoDiscardable!=='boolean');
 assert.equal(navigation.length,1);assert.notEqual(navigation[0][0],tab.id);
 const report={passed:true,version,checks,phases,trace,recoveryTrace,queued,cleanup,virtualCadenceAdvanceMs:180100,realThrottle:true,sourceTabId:tab.id,source:'synthetic local composer-form-v1 contract; not sampled production DOM',limitations:['LIVE-SOURCES reported no connected browser bridge','no authenticated site or HTTP/SSE schema validation']};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:true,checks}));return report;
}
module.exports={serve,run};
