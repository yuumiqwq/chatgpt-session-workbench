'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid='00000041-abcd-4000-8000-123456789abc',url='https://chatgpt.com/c/'+uuid,id='chatgpt:'+uuid;
function serve(req,res){
  if(!req.url.startsWith('/c/'+uuid))return false;
  const running=req.url.includes('running=1');
  res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
  res.end(`<!doctype html><main><div data-turn-key="${uuid}"><div data-talvt-turn-state="${running?'in_progress':'complete'}">
    <section><h4>You said:</h4><div class="w-full" data-content-search-unit-key="fixture:user">Synthetic prompt</div></section>
    <section><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Completed synthetic response</div></section>
    </div></div></main><form><textarea id="prompt-textarea"></textarea>${running?'<button data-testid="stop-button" aria-label="Stop">Stop</button>':''}</form>`);
  return true;
}
async function run({send,runtime,until,worker,origin,output,version,target}){
  const checks=[];
  await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:(()=>{
    const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:'${url}',title:'Departed source regression'});
    s.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:'work-${uuid}-assistant',userMessageId:'work-${uuid}-user',revision:19,observedAt:1000};return s;
  })()})`);
  await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:false})`);
  const pt=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
  const panel=runtime((await send('Target.attachToTarget',{targetId:pt.targetId,flatten:true})).sessionId);
  const saved=()=>worker(`repository.dispatch('load').then(s=>s.state.bookmarks.find(b=>b.id==='${id}'))`);
  const view=()=>panel(`(()=>{const r=document.querySelector('[data-bookmark-id="${id}"]'),m=r?.querySelector('.reply-marker');return {row:!!r,marker:m?.textContent||null,color:m?getComputedStyle(m).color:null};})()`);
  const history=(await saved()).replyState;
  let orphan;
  for(const mode of ['closed','navigated']){
    const source=await worker(`chrome.tabs.create({url:'${url}?running=1',active:true})`);
    const running=await until(saved,b=>b?.activity?.phase==='running'&&b.activity.source.tabId===source.id,'running source '+mode);
    orphan=running.activity;
    const reader=await worker(`chrome.tabs.create({url:'${url}',active:false})`);
    await until(()=>worker(`chrome.tabs.sendMessage(${reader.id},{channel:'session-bookmarks-diagnostics',action:'read'}).catch(()=>null)`),
      r=>r?.collection?.health?.activityDecision?.reason==='activity-stale-source','live source blocks other page');
    assert.equal((await view()).marker,null);
    checks.push('a completed duplicate preserves the running state while its source remains open: '+mode);
    if(mode==='closed')await worker(`chrome.tabs.remove(${source.id})`);
    else await worker(`chrome.tabs.update(${source.id},{url:'about:blank'})`);
    const completed=await until(saved,b=>b?.activity?.phase==='complete'&&b.activity.source.tabId===reader.id,'completion after source '+mode);
    assert.equal(completed.activity.instance,running.activity.instance);assert.deepEqual(completed.replyState,history);
    const red=await until(view,v=>v.marker==='!','visible red marker '+mode);assert.equal(red.color,'rgb(201, 44, 44)');
    const health=await until(()=>worker(`chrome.tabs.sendMessage(${reader.id},{channel:'session-bookmarks-refresh',action:'health',requestId:'departed'}).catch(()=>null)`),
      r=>r?.currentValid&&r.confirmationBasis==='activity','current completion receipt '+mode);
    assert.equal(health.activity.phase,'complete');
    checks.push('exact completed output restores the red marker after source '+mode+' without rewriting reply r19');
    await worker(`chrome.tabs.remove(${reader.id})`);
    if(mode==='navigated')await worker(`chrome.tabs.remove(${source.id})`);
  }
  await worker(`chrome.storage.local.get('sessionBookmarks').then(s=>{s.sessionBookmarks.bookmarks[0].activity=${JSON.stringify(orphan)};return chrome.storage.local.set(s);})`);
  await worker('setTimeout(()=>chrome.runtime.reload(),100);true');
  const replacement=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.type==='service_worker'&&t.url===target.url&&t.targetId!==target.targetId),Boolean,'replacement worker');
  worker=runtime((await send('Target.attachToTarget',{targetId:replacement.targetId,flatten:true})).sessionId);
  await until(()=>worker('typeof openedArchive!=="undefined"'),Boolean,'replacement services');
  const reader=await worker(`chrome.tabs.create({url:'${url}',active:false})`);
  const restored=await until(saved,b=>b?.activity?.phase==='complete'&&b.activity.source.tabId===reader.id,'persisted orphan after actual extension reload');
  assert.deepEqual(restored.replyState,history);checks.push('actual extension reload recovers a persisted departed source');
  const refreshed=await worker('sessionRefresh.run()');assert.equal(refreshed.success,1);assert.equal(refreshed.failed,0);assert.equal(refreshed.skipped,0);
  checks.push('manual refresh confirms the recovered completion');
  const report={passed:true,version,checks,source:'isolated headless Edge, synthetic Work DOM, actual tab close/navigation and extension reload, production MV3 and CSS'};
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
