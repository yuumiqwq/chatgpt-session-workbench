'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc';
const chat=n=>'https://chatgpt.com/c/'+uuid(n),id=n=>'chatgpt:'+uuid(n);
function serve(req,res){
 if(req.url.startsWith('/dots/home')){res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
  res.end('<!doctype html><nav aria-label="首页"><div><div class="group/nav-list"><button data-sidebar-destination="builtin:orbit" data-sidebar-cycle-item><span class="text-fade-truncate">Synthetic Dots</span><span>未读消息：1 条</span></button></div></div></nav>');return true;}
 if(![90,91].some(n=>req.url.includes('/c/'+uuid(n))))return false;
 const turns=[95,96,97,98,99].map(n=>`<div data-turn-key="${uuid(n)}"><div data-talvt-turn-state="complete"><section><h4>You said:</h4><div class="w-full" data-content-search-unit-key="${n}:user">Synthetic prompt ${n}</div></section><section><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Synthetic completed response ${n}</div></section></div></div>`).join('');
 res.writeHead(200,{'content-type':'text/html','cache-control':'no-store'});res.end('<!doctype html><main>'+turns+'</main><form><textarea id="prompt-textarea"></textarea></form>');return true;
}
async function run({send,runtime,until,worker,origin,output,version}){
 const raw=worker;worker=s=>raw(`(async()=>{${s}})()`);const checks=[];
 assert.equal(process.env.WORKBENCH_REAL_THROTTLE,'1');
 await worker(`let s=BookmarkModel.emptyState();for(const n of [90,91]){s=BookmarkModel.addBookmark(s,{url:'https://chatgpt.com/c/'+String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc',title:'Manual refresh '+n});const b=s.bookmarks[0];b.replyState={author:'assistant',phase:n===90?'generating':'complete',messageId:'work-${uuid(80)}-assistant',userMessageId:'work-${uuid(80)}-user',revision:n===90?45:15,observedAt:1000};}
  await chrome.storage.local.set({sessionBookmarks:s,sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'}});
  globalThis.fixturePanel=await chrome.tabs.create({url:'${origin}/panel.html',active:false});globalThis.fixtureSource=await chrome.tabs.create({url:'${chat(90)}',active:true});
  const b=s.bookmarks.find(b=>b.id==='${id(90)}');b.activity={schema:1,phase:'unresolved',instance:'old-document:2:execution:1',revision:24,generation:7,approval:0,baseReplyRevision:45,source:{tabId:fixtureSource.id,documentId:'old-document',browserDocumentId:'old-browser-document',routeEpoch:2,sequence:2}};await chrome.storage.local.set({sessionBookmarks:s});`);
 const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
 const panel=runtime((await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId);
 const before=await until(()=>worker(`return chrome.tabs.sendMessage(fixtureSource.id,{channel:'session-bookmarks-diagnostics',action:'read'}).catch(()=>null);`),d=>d?.collection?.decision?.reason==='missing-user-ancestry','initial conflict');
 assert.equal(before.evidence.messages,10);
 // Poll the independent task: the existing source consumes its first bounded
 // rescan before the owned document becomes the reconciliation authority.
 await worker(`globalThis.refreshOutcome=null;openedRefresh.withManualRun(()=>closedWatch.withManualRun(()=>sessionRefresh.run()))
  .then(value=>refreshOutcome={value},error=>refreshOutcome={error:error.message});`);
 const outcome=await until(()=>worker('return refreshOutcome;'),Boolean,'manual refresh reconciliation',100000);
 assert.equal(outcome.error,undefined);assert.equal(outcome.value.success,2,JSON.stringify(outcome.value.details));
 assert.equal(outcome.value.failed,0);assert.equal(outcome.value.skipped,0);assert.equal(outcome.value.cleanup.created,2);assert.equal(outcome.value.cleanup.closed,2);
 const after=await worker(`return (await repository.dispatch('load')).state.bookmarks;`);
 for(const n of [90,91]){const b=after.find(b=>b.id===id(n));assert.equal(b.replyState.revision,n===90?46:16);
  assert.equal(b.replyState.messageId,'work-'+uuid(99)+'-assistant');assert.equal(b.activity,undefined);}
 const visible=await until(()=>panel(`([...document.querySelectorAll('.bookmark')].filter(n=>n.dataset.bookmarkId?.startsWith('chatgpt:')).map(n=>{const m=n.querySelector('.reply-marker');return {id:n.dataset.bookmarkId,marker:m?.textContent||null,color:m?getComputedStyle(m).color:null}}))`),rows=>rows.length===2&&rows.every(r=>r.marker==='!'),'panel markers');
 assert.ok(visible.every(r=>r.color==='rgb(201, 44, 44)'));
 const journal=await worker(`return (await chrome.storage.local.get('sessionBookmarksSelections')).sessionBookmarksSelections;`);
 assert.equal(journal.length,2);assert.ok(journal.every(x=>x.trigger==='manual-refresh'));
 const source=await worker('return chrome.tabs.get(fixtureSource.id);');assert.equal(source.url,chat(90));assert.equal(source.active,true);
 checks.push('existing r45/r24 unbound activity: matching source and fresh owned page recover r46 without navigating or closing source');
 checks.push('closed r15 completion with absent ancestry: fresh page recovers r16 and closes its owned document');
 checks.push('both accepted states are durable, retain previous snapshots, and draw red using production panel CSS');
 await worker(`await chrome.storage.local.set({sessionBookmarksManualPro:true});globalThis.fixtureDots=await chrome.tabs.create({url:'https://chatgpt.com/dots/home',active:false});`);
 await until(()=>worker('return dots.refresh(fixtureDots.windowId);'),s=>s.unread===1,'background Dots number with active unknown Chat source');
 await until(()=>worker('return chrome.tabs.get(fixtureDots.id);'),t=>t.status==='complete'&&!t.pendingUrl,'Dots document loaded');
 await worker(`await chrome.scripting.executeScript({target:{tabId:fixtureDots.id},func:()=>globalThis.__workbenchDotsReceiver.stop()});await dots.forgetTab(fixtureDots.id);`);
 assert.equal((await worker('return dots.refresh(fixtureDots.windowId);')).unread,null);
 const recovered=await worker('return dots.repairCollector(fixtureDots.id);');
 assert.ok(recovered,JSON.stringify(await worker("return {tab:await chrome.tabs.get(fixtureDots.id),saved:await chrome.storage.local.get(['sessionBookmarksManualPro','sessionBookmarksDotsDiagnostics'])};")));
 assert.equal(recovered.status,'recovered');
 await until(()=>worker('return dots.refresh(fixtureDots.windowId);'),s=>s.unread===1,'restored unread collector');
 await worker('await chrome.tabs.update(fixturePanel.id,{active:true});');
 const dotsVisible=await until(()=>panel(`({text:document.querySelector('#dots-unread').textContent,hidden:document.querySelector('#dots-unread').hidden})`),s=>s.text==='1'&&!s.hidden,'actual Dots badge');
 checks.push('lost Dots receiver is restored in its existing background document and number 1 reaches actual panel despite active unknown source');
 const report={passed:true,version,checks,before,after,outcome,visible,recovered,dotsVisible,scope:'isolated Edge with actual MV3 scripts and normal background throttling; synthetic page, no user account messages'};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:true,checks}));return report;
}
module.exports={serve,run};
