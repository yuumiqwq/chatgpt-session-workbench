'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc';
const url=n=>'https://chatgpt.com/c/'+uuid(n),mid=n=>'work-'+uuid(n)+'-assistant',uid=n=>'work-'+uuid(n)+'-user';
function serve(req,res){
 if(![50,51].some(n=>req.url.startsWith('/c/'+uuid(n))))return false;
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 res.end(`<!doctype html><main><div data-turn-key="${uuid(3)}"><div data-talvt-turn-state="complete"><section><h4>You said:</h4><div class="w-full" data-content-search-unit-key="3:user">Current question</div></section><section><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Current completed response</div></section></div></div></main><form><textarea id="prompt-textarea"></textarea><button aria-label="发送消息" type="submit">Send</button></form>`);return true;
}
async function run({send,runtime,until,worker,origin,output,version}){
 const checks=[],evidence=[];
 await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:BookmarkModel.emptyState(),sessionBookmarksRefreshCadence:{schema:2,entries:[],notBefore:0}})`);
 await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:true})`);
 const pt=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
 const panel=runtime((await send('Target.attachToTarget',{targetId:pt.targetId,flatten:true})).sessionId);
 await worker(`globalThis.reconcileTrace={activations:[],updates:[],reloads:[],creates:[]};chrome.tabs.onActivated.addListener(e=>reconcileTrace.activations.push(e));
 const update=chrome.tabs.update.bind(chrome.tabs),reload=chrome.tabs.reload.bind(chrome.tabs),create=chrome.tabs.create.bind(chrome.tabs);
 chrome.tabs.update=(...a)=>{reconcileTrace.updates.push(a);return update(...a);};chrome.tabs.reload=(...a)=>{reconcileTrace.reloads.push(a);return reload(...a);};chrome.tabs.create=(...a)=>{reconcileTrace.creates.push(a);return create(...a);};`);
 const sources=[];
 for(const [n,bound]of [[50,false],[51,true]]){
  const tab=await worker(`chrome.tabs.create({url:'${url(n)}',active:false})`);sources.push(tab.id);
  const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url(n)),Boolean,'source');
  const page=runtime((await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId);
  const health=()=>worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-refresh',action:'health'}).catch(()=>({}))`);
  const h=await until(health,h=>h.documentId,'source identity');
  const browserDocumentId=await worker(`chrome.scripting.executeScript({target:{tabId:${tab.id}},func:()=>location.href}).then(r=>r[0].documentId)`);
  const before=await page('({hidden:document.hidden,timeOrigin:performance.timeOrigin,url:location.href})');assert.equal(before.hidden,true);
  const state={schema:1,phase:'unresolved',instance:'earlier-execution',revision:31,generation:5,approval:0,baseReplyRevision:12,messageId:mid(1),
   source:{tabId:tab.id,browserDocumentId,documentId:h.documentId,routeEpoch:h.routeEpoch,sequence:31}};
  const started=Date.now();
  await worker(`chrome.storage.local.set({sessionBookmarks:(()=>{const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:'${url(n)}',title:'Background ancestry ${bound}'});Object.assign(s.bookmarks[0],{replyState:{author:'assistant',phase:'complete',revision:12,observedAt:100,messageId:'${mid(1)}',userMessageId:'${uid(1)}'},${bound?'activity:'+JSON.stringify(state):''}});return s;})()})`);
  const read=()=>worker(`repository.dispatch('load').then(s=>s.state.bookmarks.find(b=>b.id==='chatgpt:${uuid(n)}'))`);
  let accepted;
  try{accepted=await until(read,b=>b.replyState.messageId===mid(3)&&b.replyState.revision===13&&!b.activity,'automatic independent confirmation',30000);}
  catch(error){await fs.writeFile(path.join(output,'reconciliation-debug.json'),JSON.stringify({state:await worker(`chrome.storage.local.get(['sessionBookmarksClosedWatch','sessionBookmarksSelections','sessionBookmarksRefreshCadence'])`),
    tabs:await worker('chrome.tabs.query({})'),diagnostic:await worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-diagnostics',action:'read'})`),
    receivers:await worker('receivers.snapshot()'),trace:await worker('reconcileTrace')},null,2));throw error;}
  const elapsedMs=Date.now()-started;
  await until(health,h=>h.currentValid&&h.storedRevision===13,'source acknowledged without focus');
  const visual=await until(()=>panel(`(()=>{const m=document.querySelector('[data-bookmark-id="chatgpt:${uuid(n)}"] .reply-marker');return {text:m?.textContent,color:m?getComputedStyle(m).color:null}})()`),v=>v.text==='!','actual red marker');
  assert.equal(visual.color,'rgb(201, 44, 44)');assert.deepEqual(await page('({hidden:document.hidden,timeOrigin:performance.timeOrigin,url:location.href})'),before);
  await until(()=>worker(`chrome.storage.local.get('sessionBookmarksClosedWatch').then(s=>({leases:s.sessionBookmarksClosedWatch.leases.length,jobs:s.sessionBookmarksClosedWatch.jobs.length,history:s.sessionBookmarksClosedWatch.history}))`),s=>s.leases===0&&s.jobs===0,'owned collector cleanup');
  const journals=await worker(`chrome.storage.local.get('sessionBookmarksSelections').then(s=>s.sessionBookmarksSelections.filter(j=>j.id==='chatgpt:${uuid(n)}'))`);
  assert.equal(journals.length,1);const journal=journals[0];
  assert.equal(journal.trigger,'background-reconcile');assert.equal(journal.previousReply.revision,12);assert.equal(journal.sourceTabId,tab.id);assert.notEqual(journal.collectorTabId,tab.id);
  evidence.push({bound,elapsedMs,acceptedRevision:accepted.replyState.revision,sourceTabId:tab.id,collectorTabId:journal.collectorTabId,visual});
  checks.push('unproven completed pair reconciles while source stays hidden, old bound activity='+bound);
 }
 const trace=await worker('reconcileTrace');assert.deepEqual(trace.activations.filter(e=>sources.includes(e.tabId)),[]);
 assert.deepEqual(trace.updates.filter(a=>sources.includes(a[0])),[]);assert.deepEqual(trace.reloads,[]);
 assert.equal(trace.creates.filter(a=>a[0].url.startsWith('about:blank#workbench-refresh-')).length,2);
 checks.push('one owned inactive confirmation tab per conflict, both cleaned up; originals never activated or reloaded');
 const report={passed:true,extensionVersion:await worker('chrome.runtime.getManifest().version'),version,checks,evidence,trace,
  scope:'isolated headless Edge; production automatic conflict notification, owned collector, independent DOM receipts, repository and panel; synthetic Work pages'};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
