'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const a='00000042-abcd-4000-8000-123456789abc',b='00000043-abcd-4000-8000-123456789abc';
const url='https://chatgpt.com/c/'+a,id='chatgpt:'+a,mid=n=>'work-'+n+'-assistant',uid=n=>'work-'+n+'-user';
function turn(key,phase){return `<div data-turn-key="${key}"><div data-talvt-turn-state="${phase}"><section><h4>You said:</h4><div class="w-full" data-content-search-unit-key="fixture:user">Synthetic prompt</div></section><section><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Rendered synthetic answer</div></section></div></div>`;}
function serve(req,res){
  if(!req.url.startsWith('/c/'+a))return false;
  const source=req.url.includes('source=1'),generating=req.url.includes('generating=1');
  res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
  res.end(`<!doctype html><main>${turn(a,'in_progress')}${source?'':turn(b,generating?'in_progress':'complete')}</main><form><textarea id="prompt-textarea"></textarea>${source?'<button data-testid="stop-button">Stop</button>':''}</form>`);
  return true;
}
async function run({send,runtime,until,worker,origin,output,version,target}){
  const checks=[];
  const saved=()=>worker(`repository.dispatch('load').then(s=>s.state.bookmarks.find(b=>b.id==='${id}'))`);
  const health=tab=>worker(`chrome.tabs.sendMessage(${tab},{channel:'session-bookmarks-refresh',action:'health',requestId:'successor'}).catch(()=>null)`);
  async function seed(tab,phase='complete'){
    const activity={schema:1,phase:'unresolved',instance:'old:1:execution:1',revision:3,generation:1,approval:0,baseReplyRevision:6,
      messageId:mid(a),source:{tabId:tab,documentId:'old-collector',browserDocumentId:'old-browser',routeEpoch:1,sequence:4}};
    const reply={author:'assistant',phase,messageId:mid(b),userMessageId:uid(b),revision:7,observedAt:1000,
      marker:{schema:1,generation:6,approval:0,documentId:'saved-collector',routeEpoch:1,sequence:8}};
    await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:(()=>{
      const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:'${url}',title:'Successor activity regression'});
      Object.assign(s.bookmarks[0],{replyState:${JSON.stringify(reply)},activity:${JSON.stringify(activity)}});return s;
    })()})`);
  }
  await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:false})`);
  const pt=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
  const panel=runtime((await send('Target.attachToTarget',{targetId:pt.targetId,flatten:true})).sessionId);
  const view=()=>panel(`(()=>{const row=document.querySelector('[data-bookmark-id="${id}"]'),m=row?.querySelector('.reply-marker');return {marker:m?.textContent||null,color:m?getComputedStyle(m).color:null};})()`);
  async function completed(tab,label,checkPanel=true){
    const result=await until(saved,s=>s?.replyState?.revision===8&&!s.activity,label);
    assert.equal(result.replyState.phase,'complete');assert.equal(result.replyState.messageId,mid(b));
    assert.equal(result.replyState.marker.generation,6);assert.equal(result.replyState.marker.approval,0);
    assert.ok(result.replyState.retiredMessageIds.includes(mid(a)));
    await until(()=>health(tab),h=>h?.currentValid&&h.confirmationBasis==='history',label+' confirmation');
    if(checkPanel){const red=await until(view,v=>v.marker==='!',label+' marker');assert.equal(red.color,'rgb(201, 44, 44)');}
    checks.push(label);
  }
  const own=await worker("chrome.tabs.create({url:'about:blank',active:false})");
  await seed(own.id);await worker(`chrome.tabs.update(${own.id},{url:'${url}'})`);
  await completed(own.id,'same physical tab retires a persisted earlier activity and shows the red marker');
  await worker(`chrome.tabs.remove(${own.id})`);

  const source=await worker("chrome.tabs.create({url:'about:blank',active:false})");
  await seed(source.id);await worker(`chrome.tabs.update(${source.id},{url:'${url}?source=1'})`);
  const reader=await worker(`chrome.tabs.create({url:'${url}',active:false})`);
  await until(()=>worker(`chrome.tabs.sendMessage(${reader.id},{channel:'session-bookmarks-diagnostics',action:'read'}).catch(()=>null)`),
    r=>r?.collection?.decision?.reason==='unchanged'&&r.collection.health.activity?.messageId===mid(a),'live source denial');
  assert.equal((await saved()).replyState.revision,7);assert.equal((await view()).marker,null);
  checks.push('a completed duplicate preserves the earlier activity while its source is still on the conversation');
  await worker(`chrome.tabs.update(${source.id},{url:'about:blank'})`);
  await completed(reader.id,'source navigation triggers automatic successor reconciliation without a page mutation');
  await worker(`chrome.tabs.remove([${source.id},${reader.id}])`);

  const live=await worker("chrome.tabs.create({url:'about:blank',active:false})");
  await seed(live.id,'generating');await worker(`chrome.tabs.update(${live.id},{url:'${url}?generating=1'})`);
  await until(()=>health(live.id),h=>h?.replyState?.phase==='generating'&&h.storedRevision===7,'live generation witness');
  const pageTarget=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url+'?generating=1'),Boolean,'live page');
  const page=runtime((await send('Target.attachToTarget',{targetId:pageTarget.targetId,flatten:true})).sessionId);
  await page(`document.querySelector('[data-turn-key="${b}"] [data-talvt-turn-state]').setAttribute('data-talvt-turn-state','complete');true`);
  await completed(live.id,'newer reply finishing in an open page retires the old activity in the same write');
  await worker(`chrome.tabs.remove(${live.id})`);

  await seed(live.id);await worker('setTimeout(()=>chrome.runtime.reload(),100);true');
  const replacement=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.type==='service_worker'&&t.url===target.url&&t.targetId!==target.targetId),Boolean,'replacement worker');
  worker=runtime((await send('Target.attachToTarget',{targetId:replacement.targetId,flatten:true})).sessionId);
  await until(()=>worker('typeof openedArchive!=="undefined"'),Boolean,'replacement services');
  const reloaded=await worker(`chrome.tabs.create({url:'${url}',active:false})`);
  await completed(reloaded.id,'actual extension reload restores the persisted successor when the old source has closed',false);
  const refreshed=await worker('sessionRefresh.run()');assert.equal(refreshed.success,1);assert.equal(refreshed.failed,0);
  checks.push('manual refresh confirms the reconciled history');
  const report={passed:true,version,checks,source:'isolated headless Edge, synthetic Work DOM, production MV3/storage/CSS, real navigation and extension reload'};
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
