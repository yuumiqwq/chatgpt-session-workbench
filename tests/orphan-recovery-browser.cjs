'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc';
const session=uuid(90),id='chatgpt:'+session,url='https://chatgpt.com/c/'+session,head=uuid(95);
const turn=n=>`<div data-turn-key="${uuid(n)}"><div data-talvt-turn-state="complete"><section><h4>You said:</h4><div class="w-full" data-content-search-unit-key="${n}:user">Synthetic user ${n}</div></section><section><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Synthetic completed response ${n}</div></section></div></div>`;
function serve(req,res){if(!req.url.includes('/c/'+session))return false;res.writeHead(200,{'content-type':'text/html','cache-control':'no-store'});res.end('<!doctype html><main>'+[91,92,93,94,95].map(turn).join('')+'</main><form><textarea id="prompt-textarea"></textarea></form>');return true;}
async function run({send,runtime,until,worker,origin,output,version}){
 assert.equal(process.env.WORKBENCH_REAL_THROTTLE,'1');const raw=worker;worker=s=>raw(`(async()=>{${s}})()`);const checks=[];
 const saved={author:'assistant',phase:'generating',messageId:'work-'+uuid(80)+'-assistant',userMessageId:'work-'+uuid(80)+'-user',revision:45,observedAt:1000};
 await worker(`const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:'${url}',title:'Orphan activity synthetic'});s.bookmarks[0].replyState=${JSON.stringify(saved)};await chrome.storage.local.set({sessionBookmarks:s,sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'}});globalThis.testPanel=await chrome.tabs.create({url:'${origin}/panel.html',active:false});globalThis.testTab=await chrome.tabs.create({url:'${url}',active:true});s.bookmarks[0].activity={schema:1,phase:'unresolved',instance:'old-document:2:execution:1',revision:24,generation:7,approval:0,baseReplyRevision:45,source:{tabId:testTab.id,documentId:'old-document',browserDocumentId:'old-browser-document',routeEpoch:2,sequence:2}};await chrome.storage.local.set({sessionBookmarks:s});`);
 const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
 const panelSession=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId,panel=runtime(panelSession);
 const read=()=>worker(`return (await repository.dispatch('load')).state.bookmarks[0];`);
 const diag=()=>worker(`return chrome.tabs.sendMessage(testTab.id,{channel:'session-bookmarks-diagnostics',action:'read'}).catch(()=>null);`);
 const view=()=>panel(`(()=>{const row=document.querySelector('[data-bookmark-id="${id}"]');const marker=row?.querySelector('.reply-marker');return {ready:!!row,red:marker?.textContent||null,color:marker?getComputedStyle(marker).color:null}})()`);
 const before=await until(diag,d=>d?.collection?.decision?.reason==='missing-user-ancestry','original missing ancestry');
 assert.equal(before.evidence.messages,10);await until(view,v=>v.ready&&!v.red,'no marker before recovery');
 await panel(`document.querySelector('[data-bookmark-id="${id}"] .bookmark-link').click()`);
 const selected=await until(read,b=>b.replyState.revision===46&&!b.activity,'orphan selected completion');
 assert.equal(selected.replyState.messageId,'work-'+head+'-assistant');await until(view,v=>v.red==='!'&&v.color==='rgb(201, 44, 44)','actual red CSS');
 const journal=await worker(`return (await chrome.storage.local.get('sessionBookmarksSelections')).sessionBookmarksSelections;`);
 assert.equal(journal.at(-1).previousActivity.revision,24);assert.equal(journal.at(-1).previousActivity.phase,'unresolved');
 checks.push('r45 history plus r24 unbound orphan and ten-node completed Work page: actual bookmark click recovers r46 and red CSS, preserving previous activity');
 const healthy=await until(()=>worker(`return chrome.tabs.sendMessage(testTab.id,{channel:'session-bookmarks-refresh',action:'rescan',id:'${id}',requestId:'selected-health'});`),r=>r?.initialized===true&&!r.activity,'selected healthy receipt');
 assert.equal(healthy.storedRevision,46);checks.push('collector health converges after orphan selection');
 await worker('await chrome.tabs.remove(testTab.id);');
 const refresh=[];
 for(const mode of ['project-route','reload']){
  const result=await worker(`const originalSend=chrome.tabs.sendMessage.bind(chrome.tabs);let injected=false;
   chrome.tabs.sendMessage=async(tabId,message,...args)=>{const receipt=await originalSend(tabId,message,...args);
    if(message.action==='rescan'&&message.temporary&&!injected){injected=true;
     const changed=new Promise((resolve,reject)=>{const timer=setTimeout(()=>{chrome.tabs.onUpdated.removeListener(listener);reject(Error('fixture navigation timeout'));},5000);const listener=(id,info)=>{if(id===tabId&&(info.url||info.status==='loading')){clearTimeout(timer);chrome.tabs.onUpdated.removeListener(listener);resolve();}};chrome.tabs.onUpdated.addListener(listener);});
     ${mode==='project-route'?`await chrome.scripting.executeScript({target:{tabId},func:()=>history.replaceState(null,'',location.pathname.replace('/c/','/g/g-fixture/c/'))});`:'await chrome.tabs.reload(tabId);'}
     await changed;
    }return receipt;};
   try{const result=await openedRefresh.withManualRun(()=>closedWatch.withManualRun(()=>sessionRefresh.run()));return {injected,result};}finally{chrome.tabs.sendMessage=originalSend;}`);
  assert.equal(result.injected,true);assert.equal(result.result.success,1,JSON.stringify(result.result.details));assert.equal(result.result.skipped,0);
  assert.ok(result.result.details[0].documentRestarts>=1);assert.equal(result.result.cleanup.created,1);assert.equal(result.result.cleanup.closed,1);
  assert.equal(result.result.cleanup.retained,0);refresh.push({mode,...result});checks.push('real temporary '+mode+' during receipt: new document verified, one success, one owned page closed');
 }
 const report={passed:true,version,checks,before,selected,healthy,refresh,scope:'isolated headless Edge, real MV3 storage and message receipts, default background throttling; synthetic metadata, no account messages'};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:true,checks}));return report;
}
module.exports={serve,run};
