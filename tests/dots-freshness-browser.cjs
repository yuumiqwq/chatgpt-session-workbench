'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const chat='https://chatgpt.com/c/00000301-abcd-4000-8000-123456789abc';
let homeCount=0;const loads=[];
exports.serve=(req,res)=>{
 if(req.url!=='/'&&!req.url.startsWith('/c/00000301-'))return false;
 loads.push(req.url);const home=req.url==='/';
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 res.end('<!doctype html><meta charset="utf-8"><title>Isolated freshness fixture</title><nav aria-label="首页"><button data-sidebar-destination="builtin:orbit" data-sidebar-cycle-item><span class="text-fade-truncate">Dots</span><span id="badge">'+
  ((home?homeCount:7)===null?'':`未读消息：${home?homeCount:7} 条`)+'</span></button></nav>'+
  (home?'':'<main><article><div data-message-author-role="user" data-message-id="fresh-user">Synthetic question</div></article><article><div data-message-author-role="assistant" data-message-id="fresh-answer" data-message-status="in_progress">Synthetic reply</div></article><button data-testid="stop-button">Stop</button></main>')+
  '<form><textarea id="prompt-textarea"></textarea></form>');return true;
};
exports.run=async({send,runtime,until,worker,origin,version,output})=>{
 await worker(`chrome.storage.local.set({sessionBookmarksManualPro:true,sessionBookmarksOnboarding:{version:3,status:'existing',step:0,part:0,hint:'off'},sessionBookmarksDotsGuide:{version:1,status:'shown',shownAt:1},sessionBookmarks:(()=>{let s=BookmarkModel.emptyState();for(const n of [1,2,3])s=BookmarkModel.addBookmark(s,{kind:'dots',id:'dots:0000000'+n+'-abcd-4000-8000-123456789abc',url:'https://chatgpt.com/dots/home',title:'Synthetic '+n});return s;})()})`);
 const tab=await worker('chrome.tabs.create({url:'+JSON.stringify(chat)+',active:false})');
 const snapshot=()=>worker('dots.refresh('+tab.windowId+')');await until(snapshot,r=>r.unread===7,'passive baseline');
 await worker(`globalThis.trace={created:[],reloads:[],messages:[]};for(const name of ['create','reload','sendMessage']){const original=chrome.tabs[name].bind(chrome.tabs);chrome.tabs[name]=async(...args)=>{trace[name==='create'?'created':name==='reload'?'reloads':'messages'].push(name==='sendMessage'?{id:args[0],action:args[1].action}:args[0]);return original(...args);};}
 globalThis.makeRefresh=()=>BookmarkSessionRefresh.createService({browser:chrome,repository,codexStatus,timeoutMs:1800,pollMs:50,reserveDots:(t,r)=>dots.reserveSample(t,r),cancelDots:id=>dots.cancelSample(id),commitDots:(t,r,w)=>dots.commitManual(t,r,w)});true`);
 const first=await worker('sessionRefresh.run({windowId:'+tab.windowId+'})');
 assert.deepEqual([first.total,first.success,first.failed,first.skipped],[1,1,0,0]);assert.equal(first.details[0].aliases.length,3);
 assert.equal(first.details[0].unread,0);assert.equal(first.cleanup.closed,1);assert.equal((await snapshot()).unread,0);
 let trace=await worker('trace');assert.equal(trace.created.length,1);assert.equal(trace.reloads.length,0);
 assert.equal(loads.filter(u=>u==='/').length,1);
 const target=(await send('Target.getTargets')).targetInfos.find(t=>t.url===chat);
 const session=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId,page=runtime(session);
 await page('document.querySelector("#badge").textContent="未读消息：8 条"');await until(snapshot,r=>r.unread===8,'later passive count');
 const existing=await worker("chrome.tabs.create({url:'https://chatgpt.com/',active:false})");
 await until(()=>worker('chrome.tabs.sendMessage('+existing.id+',{channel:"session-bookmarks-refresh",action:"version"}).catch(()=>null)'),r=>r?.safeToReload===true,'home preflight');
 await worker('trace.created=[];trace.reloads=[];true');
 const second=await worker('sessionRefresh.run({windowId:'+tab.windowId+'})');
 trace=await worker('trace');assert.deepEqual(trace.reloads,[existing.id]);assert.equal(trace.created.length,0);assert.equal(second.success,1);
 await worker('chrome.tabs.remove('+existing.id+')');homeCount=null;
 const unknown=await worker('makeRefresh().run({windowId:'+tab.windowId+'})');assert.equal(unknown.total,1);assert.equal(unknown.failed,1);assert.equal(unknown.cleanup.closed,1);
 await worker('repository.dispatch("add",{url:'+JSON.stringify(chat)+',title:"Health synthetic"})');
 const readHealth=()=>worker('chrome.tabs.sendMessage('+tab.id+',{channel:"session-bookmarks-refresh",action:"health",requestId:"fixture"})');
 const health=await until(readHealth,h=>h.currentValid===true,'verified generating health');
 assert.equal((await readHealth()).lastValidReadAt,health.lastValidReadAt,'health itself does not renew time');
 await worker('globalThis.healthTest=BookmarkOpenedRefresh.createService({browser:chrome,repository});trace.messages=[];trace.reloads=[];true');
 const fresh=await worker('healthTest.tick()');assert.ok(fresh.items.some(x=>x.tabId===tab.id&&x.reason==='recent-valid'));
 trace=await worker('trace');assert.equal(trace.messages.filter(m=>m.action==='rescan').length,0);assert.equal(trace.reloads.length,0);
 await page('document.querySelector("main").remove()');await until(readHealth,h=>h.currentValid===false,'no-data invalidation');
 const failed=await worker('healthTest.tick()');assert.ok(failed.items.some(x=>x.reason==='no-data'));assert.deepEqual(await worker('trace.reloads'),[]);
 const diagnostic=await worker('BookmarkDiagnostics.collect({browser:chrome,repository,codexStatus,model:BookmarkModel,backgroundVersion:BACKGROUND_VERSION,collectionHealth:id=>healthTest.health(id),targetId:'+JSON.stringify('chatgpt:'+chat.split('/').pop())+'})');
 assert.equal(diagnostic.schema,2);const targetHealth=diagnostic.tabs.find(t=>t.tabId===tab.id);
 assert.equal(targetHealth.health.lastFailureReason,'no-data');assert.equal(targetHealth.collection.health.currentValid,false);assert.ok(targetHealth.collection.health.lastValidReadAt);
 assert.equal((await snapshot()).unread,0,'failed sample retains the last successful manual result');
 await page('document.querySelector("#badge").textContent="未读消息：9 条"');await until(snapshot,r=>r.unread===9,'passive update after last manual result');
 const panelTarget=await send('Target.createTarget',{url:origin+'/panel.html'}),panelSession=(await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId;
 await until(()=>runtime(panelSession)('document.querySelector("#dots-unread")?.textContent'),v=>v==='9','retained passive badge in panel');
 const image=await send('Page.captureScreenshot',{format:'png'},panelSession);await fs.writeFile(path.join(output,'freshness-panel.png'),Buffer.from(image.data,'base64'));
 // Hold a real refresh request while trusted input reaches the production claim
 // receiver, then navigate the owned homepage before allowing cleanup to run.
 homeCount=0;
 await worker(`repository.dispatch('load').then(({state})=>{state.bookmarks=state.bookmarks.filter(b=>b.kind==='dots');return chrome.storage.local.set({sessionBookmarks:state});})`);
 await worker(`globalThis.originalSend=chrome.tabs.sendMessage;globalThis.releaseSample=null;chrome.tabs.sendMessage=async(id,m,...rest)=>{
  if(m.action==='rescan'&&m.id==='dots:home')await new Promise(resolve=>releaseSample=resolve);return originalSend(id,m,...rest);};
  globalThis.takeoverRun=sessionRefresh.run({windowId:${tab.windowId}});true`);
 await until(()=>worker('typeof releaseSample'),v=>v==='function','held owned homepage');
 const owned=await worker('chrome.tabs.query({}).then(ts=>ts.find(t=>t.url?.includes("#workbench-refresh-")))');assert.ok(owned);
 const ownedTarget=(await send('Target.getTargets')).targetInfos.find(t=>t.url===owned.url);
 const ownedSession=(await send('Target.attachToTarget',{targetId:ownedTarget.targetId,flatten:true})).sessionId;
 await send('Input.dispatchMouseEvent',{type:'mousePressed',x:300,y:100,button:'left',clickCount:1},ownedSession);
 await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:300,y:100,button:'left',clickCount:1},ownedSession);
 await until(()=>worker('chrome.storage.local.get("sessionBookmarksRefresh").then(s=>s.sessionBookmarksRefresh.leases.some(l=>l.tabId==='+owned.id+'&&l.adopted))'),Boolean,'trusted homepage claim');
 await send('Page.navigate',{url:chat},ownedSession);
 const takeover=await worker('releaseSample();chrome.tabs.sendMessage=originalSend;takeoverRun');
 assert.equal(takeover.details[0].cleanup,'retained');assert.equal(takeover.skipped,1);
 assert.ok(await worker('chrome.tabs.get('+owned.id+').then(()=>true)'));await worker('chrome.tabs.remove('+owned.id+')');
 assert.ok(!(await worker('chrome.tabs.query({})')).some(t=>/\/settings|\/dots\//.test(t.url||'')));
 const report={passed:true,version:await worker('chrome.runtime.getManifest().version'),browser:version.product,first,second,unknown,takeover,health,fresh,failed,diagnostic,loads};
 if(process.env.WORKBENCH_FRESHNESS_PATCH==='1')report.intentBoundaries=await require('./freshness-boundaries-browser.cjs').run({worker,until});
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));return report;
};
