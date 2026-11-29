'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid='00000054-abcd-4000-8000-123456789abc',url='https://chatgpt.com/c/'+uuid,id='chatgpt:'+uuid;
const mid='work-'+uuid+'-assistant',uid='work-'+uuid+'-user';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function serve(req,res){
 if(!req.url.startsWith('/c/'+uuid))return false;
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 res.end(`<!doctype html><title>Frozen collection fixture</title><main><div data-turn-key="${uuid}"><div data-talvt-turn-state="in_progress"><section><h4>You said:</h4><div data-chatgpt-search-message-ids="${uuid}"><div class="w-full" data-content-search-unit-key="1:user">Question</div></div></section><section><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Response</div></section></div></div></main><form><textarea id="prompt-textarea">Retained draft</textarea><button aria-label="停止" type="button">Stop</button></form>`);
 return true;
}
async function run({send,runtime,until,worker,origin,output,version}){
 assert.equal(process.env.WORKBENCH_REAL_THROTTLE,'1');const checks=[];
 await worker(`chrome.storage.local.set({sessionBookmarks:BookmarkModel.emptyState(),sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'}})`);
 await worker(`chrome.tabs.create({url:'edge://discards',active:true})`);
 const dt=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url==='edge://discards/'),Boolean,'discards');
 const dp=runtime((await send('Target.attachToTarget',{targetId:dt.targetId,flatten:true})).sessionId);
 const element=`document.querySelector('discards-main')?.shadowRoot?.querySelector('discards-tab')`;
 await until(()=>dp(`!!${element}?.discardsDetailsProvider_`),Boolean,'browser lifecycle view');
 const info=async targetURL=>{
  const response=await dp(`${element}.discardsDetailsProvider_.getTabDiscardsInfo()`);
  const rows=Object.values(response).find(Array.isArray)||[];
  const row=rows.find(row=>row.tabUrl===targetURL);
  return row?{...row,freezable:await dp(`${element}.canFreezeToString_(${row.canFreeze})`)}:null;
 };
 // Control: a real browser freeze blocks a page timer until activation. The
 // source itself never has a DevTools attachment, including in this control.
 const control=await worker(`chrome.tabs.create({url:'${url}?control=1',active:false})`);
 await until(()=>worker(`chrome.tabs.get(${control.id})`),t=>t.status==='complete','control loaded');
 await worker(`chrome.scripting.executeScript({target:{tabId:${control.id}},func:()=>{setTimeout(()=>{document.title='Completed control';},1000);}})`);
 const controlInfo=await until(()=>info(url+'?control=1'),Boolean,'control metadata');
 await dp(`${element}.discardsDetailsProvider_.freezeById(${controlInfo.id})`);
 await until(()=>worker(`chrome.tabs.get(${control.id})`),t=>t.frozen===true,'real browser freeze');
 await sleep(1500);assert.equal((await worker(`chrome.tabs.get(${control.id})`)).title,'Frozen collection fixture');
 await worker(`chrome.tabs.update(${control.id},{active:true})`);
 await until(()=>worker(`chrome.tabs.get(${control.id})`),t=>t.title==='Completed control'&&!t.frozen,'control resumes only after activation');
 await worker(`chrome.tabs.remove(${control.id})`);
 checks.push('unprotected frozen control delays its real page timer until activation');

 await worker(`chrome.storage.local.set({sessionBookmarks:(()=>{const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:'${url}',title:'Protected background conversation'});s.bookmarks[0].replyState={author:'assistant',phase:'generating',messageId:'${mid}',userMessageId:'${uid}',revision:1,observedAt:100};return s;})()})`);
 const source=await worker(`chrome.tabs.create({url:'${url}',active:false})`);
 const diagnostic=()=>worker(`chrome.tabs.sendMessage(${source.id},{channel:'session-bookmarks-diagnostics',action:'read'})`);
 const read=()=>worker(`repository.dispatch('load').then(s=>s.state.bookmarks.find(b=>b.id==='${id}'))`);
 await until(()=>worker(`chrome.tabs.sendMessage(${source.id},{channel:'session-bookmarks-refresh',action:'health'}).catch(()=>({}))`),h=>h.currentValid,'initial pending collection');
 const protectedInfo=await until(()=>info(url),r=>r&&JSON.stringify(r).includes('holding Web Lock'),'native freezing exemption');
 await fs.writeFile(path.join(output,'eligibility.json'),JSON.stringify(protectedInfo,null,2));
 assert.match(protectedInfo.freezable,/✘/);assert.equal((await worker(`chrome.tabs.get(${source.id})`)).autoDiscardable,false);
 const sample=()=>worker(`chrome.scripting.executeScript({target:{tabId:${source.id}},func:()=>({hidden:document.hidden,timeOrigin:performance.timeOrigin,url:location.href,draft:document.querySelector('textarea').value,scrollY})}).then(r=>r[0].result)`);
 const before=await sample();assert.equal(before.hidden,true);
 assert.equal((await diagnostic()).collection.lifecycle.status,'held');
 checks.push('native Edge lifecycle excludes the collected hidden page from automatic freezing because it holds a Web Lock');
 checks.push('only the collected tab is protected against automatic memory discard');
 await worker(`globalThis.frozenTrace={activations:[],updates:[],reloads:[],created:[]};chrome.tabs.onActivated.addListener(e=>frozenTrace.activations.push(e.tabId));chrome.tabs.onCreated.addListener(t=>frozenTrace.created.push(t.id));const u=chrome.tabs.update.bind(chrome.tabs),r=chrome.tabs.reload.bind(chrome.tabs);chrome.tabs.update=(...args)=>{frozenTrace.updates.push(args);return u(...args)};chrome.tabs.reload=(...args)=>{frozenTrace.reloads.push(args);return r(...args)};`);
 // No page probes during the dwell: only the extension's normal service-worker
 // alarms can renew its document lease. No foreground or DevTools exemption.
 const dwellMs=Number(process.env.WORKBENCH_FROZEN_DWELL_MS)||0,start=Date.now();
 while(Date.now()-start<dwellMs){await sleep(Math.min(10000,dwellMs-(Date.now()-start)));}
 const stillProtected=await info(url);assert.match(stillProtected.freezable,/✘/);assert.match(JSON.stringify(stillProtected),/holding Web Lock/);
 assert.equal((await worker(`chrome.tabs.get(${source.id})`)).frozen,false);
 const finishAt=Date.now();
 await worker(`chrome.scripting.executeScript({target:{tabId:${source.id}},func:()=>{document.querySelector('[aria-label="停止"]').remove();document.querySelector('[data-talvt-turn-state]').setAttribute('data-talvt-turn-state','complete');}})`);
 await until(read,b=>b.activity?.phase==='complete'||!b.activity&&b.replyState.phase==='complete','completion while hidden',10000);
 const completionMs=Date.now()-finishAt;assert.deepEqual(await sample(),before);
 const trace=await worker('frozenTrace');assert.deepEqual(trace.activations,[]);assert.deepEqual(trace.reloads,[]);assert.deepEqual(trace.created,[]);
 assert.deepEqual(trace.updates,[]);
 checks.push('background completion persists without activation, navigation, reload or an extra collector tab');
 const panelTab=await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:true})`);
 const pt=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
 const panel=runtime((await send('Target.attachToTarget',{targetId:pt.targetId,flatten:true})).sessionId);
 const marker=await until(()=>panel(`(()=>{const m=document.querySelector('[data-bookmark-id="${id}"] .reply-marker');return{text:m?.textContent,color:m?getComputedStyle(m).color:null}})()`),v=>v.text==='!','background red marker');
 assert.equal(marker.color,'rgb(201, 44, 44)');assert.equal((await sample()).hidden,true);
 checks.push('the production panel draws red while the source remains hidden with its draft and reading position intact');
 await worker(`chrome.tabs.update(${source.id},{url:'https://chatgpt.com/'})`);
 await until(()=>worker(`chrome.tabs.get(${source.id})`),t=>t.url==='https://chatgpt.com/'&&t.autoDiscardable===true,'restore browser flag');
 const locks=await worker(`chrome.scripting.executeScript({target:{tabId:${source.id}},func:()=>navigator.locks.query()}).then(r=>r[0].result)`);
 assert.equal(locks.held.some(l=>l.name.startsWith('session-bookmarks-collection:')),false);
 await worker(`chrome.tabs.remove([${source.id},${panelTab.id}])`);
 await until(()=>worker('collectionLifecycle.snapshot()'),v=>v.length===0,'lease cleanup');
 checks.push('leaving the conversation restores the original discard setting and releases the Web Lock');
 const report={passed:true,extensionVersion:await worker('chrome.runtime.getManifest().version'),version,checks,dwellMs,completionMs,protectedInfo,stillProtected,marker,trace,
  scope:'isolated Edge, real native freeze control and native automatic-freezing eligibility; synthetic Work DOM; no DevTools attachment to source; normal background throttle; extension alarms renew the lease during the dwell'};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
