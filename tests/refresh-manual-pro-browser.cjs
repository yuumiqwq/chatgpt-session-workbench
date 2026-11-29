'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc',chat=n=>'https://chatgpt.com/c/'+uuid(n);
const modes=new Map([[216,'complete'],[217,'in_progress'],[218,'in_progress']]);
exports.serve=(req,res)=>{
 const n=Number(req.url?.match(/^\/c\/(\d{8})-/)?.[1]);if(!modes.has(n))return false;
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 res.end('<!doctype html><meta charset="utf-8"><title>Isolated unfinished fixture</title><nav aria-label="首页"><div style="display:none"><div class="group/nav-list"><button data-sidebar-destination="builtin:orbit" data-sidebar-cycle-item><span class="text-fade-truncate">Synthetic Dots</span><span id="unread-fixture">未读消息：7 条</span></button></div></div></nav><main><div data-turn-key="'+uuid(n)+'"><div data-talvt-turn-state="'+modes.get(n)+'"><h4 data-conversation-role="assistant">ChatGPT said:</h4><p>synthetic response</p><button aria-label="Copy">Copy</button></div></div></main><form><textarea id="prompt-textarea"></textarea></form>');return true;
};
exports.run=async({send,runtime,until,worker,origin,version,output})=>{
 await worker("chrome.storage.local.set({sessionBookmarksOnboarding:{version:3,status:'existing',step:0,part:0,hint:'off'},sessionBookmarksDotsGuide:{version:1,status:'shown',shownAt:1},sessionBookmarksDots:{eligible:true,account:{plan:'pro'}},sessionBookmarks:(()=>{let s=BookmarkModel.emptyState();for(const n of [216,217,218]){s=BookmarkModel.addBookmark(s,{url:'https://chatgpt.com/c/'+String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc',title:'Synthetic '+n});const b=s.bookmarks.at(-1);b.replyState={author:'assistant',phase:'generating',messageId:'work-'+b.id.slice(8)+'-assistant',userMessageId:'work-'+b.id.slice(8)+'-user',observedAt:1,revision:4};}return s;})()})");
 const read=n=>worker("repository.dispatch('load').then(r=>r.state.bookmarks.find(b=>b.id==="+JSON.stringify('chatgpt:'+uuid(n))+")?.replyState.phase)");
 await worker("globalThis.trace={created:[],reloads:[],messages:[]};globalThis.realSend=chrome.tabs.sendMessage.bind(chrome.tabs);for(const name of ['create','reload']){const original=chrome.tabs[name].bind(chrome.tabs);chrome.tabs[name]=async(...args)=>{trace[name==='create'?'created':'reloads'].push(args[0]);return original(...args);};}chrome.tabs.sendMessage=async(id,m,...rest)=>{trace.messages.push({id,action:m.action,channel:m.channel});return realSend(id,m,...rest)};true");
 const tabs=await worker('Promise.all('+JSON.stringify([216,217,218].map(chat))+'.map(url=>chrome.tabs.create({url,active:false})))');
 await until(()=>read(216),v=>v==='complete','virtualized generating baseline completes');
 const panelTarget=await send('Target.createTarget',{url:origin+'/panel.html'});
 const session=(await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId;
 const panel=runtime(session);
 await until(()=>panel('!!document.querySelector("#dots-pro")&&!document.querySelector("#dots-pro").disabled'),Boolean,'panel ready');
 await until(()=>panel('document.querySelector('+JSON.stringify('[data-bookmark-id="chatgpt:'+uuid(216)+'"] .reply-marker')+')?.textContent'),v=>v==='!','red marker after fresh completion');
 await panel('document.querySelector("#settings-toggle").click()');
 assert.equal(await panel('document.querySelector("#dots-pro").checked'),false);
 assert.equal(await panel('document.querySelector("#dots-pro").parentElement.textContent.trim()'),'此账户是pro计划');
 assert.equal(await panel('document.querySelector("#open-dots").hidden'),true);
 const countTarget=(await send('Target.getTargets')).targetInfos.find(t=>t.type==='page'&&t.url===chat(216));
 const countSession=(await send('Target.attachToTarget',{targetId:countTarget.targetId,flatten:true})).sessionId,countPage=runtime(countSession);
 const passiveCounts=[];
 for(const enabled of [true,false]){
  await panel('document.querySelector("#dots-pro").click()');
  await until(()=>worker('chrome.storage.local.get("sessionBookmarksManualPro").then(s=>s.sessionBookmarksManualPro)'),v=>v===enabled,'persisted manual choice');
  await until(()=>panel('document.querySelector("#open-dots").hidden'),v=>v===!enabled,'manual visibility');
  if(enabled){
   await until(()=>panel('document.querySelector("#dots-unread").textContent'),v=>v==='7','closed peek unread');
   const navHTML=await countPage('document.querySelector("nav").outerHTML');
   for(const unread of [123,0,null,8]){
    await countPage('document.querySelector("#unread-fixture").textContent='+JSON.stringify(unread===null?'':`未读消息：${unread} 条`));
    const expected=unread>99?'99+':unread>0?String(unread):'';
    await until(()=>panel('document.querySelector("#dots-unread").textContent'),v=>v===expected,'passive count '+unread);
    passiveCounts.push({unread,badge:expected});
   }
   await countPage('document.querySelector("nav").remove()');
   await until(()=>panel('document.querySelector("#dots-unread").textContent'),v=>v==='','removed nav unknown');
   await countPage('document.body.insertAdjacentHTML("afterbegin",'+JSON.stringify(navHTML)+')');
   await until(()=>panel('document.querySelector("#dots-unread").textContent'),v=>v==='7','remounted nav unread');
   assert.equal((await worker('dots.refresh('+tabs[0].windowId+')')).unread,7,'duplicate tabs are not summed');
  }
  await worker("chrome.runtime.sendMessage({channel:'session-bookmarks-dots',action:'invalidate'}).catch(()=>{});Promise.all([openedRefresh.recover(),closedWatch.startup()])");
 }
 const screenshot=await send('Page.captureScreenshot',{format:'png'},session);await fs.writeFile(path.join(output,'settings-manual-pro.png'),Buffer.from(screenshot.data,'base64'));
 const pageTarget=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.type==='page'&&t.url===chat(217)),Boolean,'permission fixture');
 const pageSession=(await send('Target.attachToTarget',{targetId:pageTarget.targetId,flatten:true})).sessionId,permission=runtime(pageSession);
 await permission('document.querySelector("[data-turn-key]").insertAdjacentHTML("beforeend",'+JSON.stringify('<section id="approval"><button>允许一次<kbd>↵</kbd></button><button>拒绝<kbd>Esc</kbd></button></section>')+')');
 await until(()=>read(217),v=>v==='awaiting_permission','permission protected');
 await worker('chrome.tabs.update('+tabs[2].id+',{active:true}).then(()=>chrome.windows.update('+tabs[2].windowId+',{focused:true}))');
 await worker('trace.created=[];trace.reloads=[];trace.messages=[];chrome.storage.local.remove("sessionBookmarksRefreshCadence")');
 const first=await worker('closedWatch.withManualRun(()=>openedRefresh.tick())');
 assert.equal(first.foreground,1);assert.equal(first.refreshed,1);
 assert.deepEqual(await worker('trace.reloads'),[]);assert.deepEqual(await worker('trace.created'),[]);
 assert.deepEqual((await worker('trace.messages')).filter(m=>m.action==='rescan').map(m=>m.id),[tabs[1].id]);
 await worker('chrome.tabs.update('+tabs[0].id+', {active:true});chrome.storage.local.remove("sessionBookmarksRefreshCadence");chrome.tabs.sendMessage=async(id,m,...rest)=>{if(id==='+tabs[2].id+')throw Error("Could not establish connection. Receiving end does not exist.");return realSend(id,m,...rest)};true');
 const repaired=await worker('openedRefresh.tick()');
 assert.deepEqual(await worker('trace.reloads'),[tabs[2].id]);assert.ok(repaired.items.some(x=>x.reason==='receiver-reload-requested'));
 await worker('openedRefresh.tick()');assert.deepEqual(await worker('trace.reloads'),[tabs[2].id]);
 await worker('chrome.tabs.sendMessage=realSend');const trace=await worker('trace');
 assert.ok(!trace.created.some(t=>t.url?.includes('/settings')));
 await permission('document.querySelector("#approval").remove();document.querySelector("[data-talvt-turn-state]").setAttribute("data-talvt-turn-state","complete")');
 await until(()=>read(217),v=>v==='complete','immediate completion');
 const oldWorker=(await send('Target.getTargets')).targetInfos.find(t=>t.type==='service_worker'&&t.url.endsWith('/background.js')).targetId;
 await worker('setTimeout(()=>chrome.runtime.reload(),30);true');
 const next=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.type==='service_worker'&&t.url.endsWith('/background.js')&&t.targetId!==oldWorker),Boolean,'reloaded worker');
 const newSession=(await send('Target.attachToTarget',{targetId:next.targetId,flatten:true})).sessionId;worker=runtime(newSession);
 await until(()=>worker('typeof dots!=="undefined"'),Boolean,'service ready');
 assert.equal((await worker('dots.refresh()')).eligible,false);
 assert.ok(!(await worker('chrome.tabs.query({})')).some(t=>t.url?.includes('/settings/account')));
 let realCadence;
 if(process.env.WORKBENCH_REAL_CADENCE==='1'){
  await worker('chrome.tabs.remove('+tabs[2].id+')');
  const queued=await until(()=>worker('chrome.storage.local.get("sessionBookmarksClosedWatch").then(s=>s.sessionBookmarksClosedWatch)'),s=>s.jobs.some(j=>j.id==='chatgpt:'+uuid(218)),'closed pending queued');
  const dueAt=queued.jobs.find(j=>j.id==='chatgpt:'+uuid(218)).dueAt;
  assert.ok(dueAt-Date.now()>175000);
  modes.set(218,'complete');
  console.log(JSON.stringify({waitingFor:'real three-minute alarm',dueAt}));
  await until(()=>read(218),v=>v==='complete','real closed three-minute completion',195000);
  const final=await until(()=>worker('chrome.storage.local.get("sessionBookmarksClosedWatch").then(s=>s.sessionBookmarksClosedWatch)'),s=>!s.leases.length&&!s.jobs.length,'automatic popup cleanup');
  assert.ok(Date.now()>=dueAt-500);
  assert.ok(final.history.some(h=>h.reason==='assistant-complete'&&h.verified));
  realCadence={dueAt,completedAt:Date.now(),history:final.history};
 }
 const report={passed:true,browser:version.product,version:'0.4.16',realAccountAcceptance:false,mode:'isolated Edge MV3 and local HTTPS; receiver absence simulated; real reload and storage APIs',virtualizedCompletion:true,manualPreferencePersistent:true,passiveCounts,noSettingsProbe:true,foregroundProtected:true,permissionRescanOnly:true,noImmediateRetry:true,first,repaired,trace,realCadence};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));return report;
};
