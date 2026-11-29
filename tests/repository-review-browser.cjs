'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid='00000901-abcd-4000-8000-123456789abc',chat='https://chatgpt.com/c/'+uuid,id='chatgpt:'+uuid;
exports.serve=(req,res)=>{
 if(req.url!=='/c/'+uuid)return false;
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 res.end('<!doctype html><meta charset="utf-8"><title>Repository review local fixture</title>'+
 '<nav aria-label="首页"><div style="display:none"><div class="group/nav-list"><button data-sidebar-destination="builtin:orbit" data-sidebar-cycle-item>'+
 '<span class="text-fade-truncate">未读消息：999 条</span><span id="old" hidden>未读消息：7 条</span><span id="badge" aria-hidden="true">未读消息：8 条</span>'+
 '</button></div></div></nav><main><article><div data-message-author-role="user" data-message-id="u1">history</div></article>'+
 '<article><div data-message-author-role="assistant" data-message-id="a1" data-message-status="in_progress">Synthetic generating response</div></article></main>'+
 '<form><textarea id="prompt-textarea"></textarea></form>');
 return true;
};
exports.run=async({send,runtime,until,worker,origin,version,output})=>{
 await worker("chrome.storage.local.set({sessionBookmarksManualPro:true,sessionBookmarksOnboarding:{version:3,status:'existing',step:0,part:0,hint:'off'},sessionBookmarksDotsGuide:{version:1,status:'shown',shownAt:1},sessionBookmarks:BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:"+JSON.stringify(chat)+",title:'Local review'})})");
 const tab=await worker('chrome.tabs.create({url:'+JSON.stringify(chat)+',active:false})');
 const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.type==='page'&&t.url===chat),Boolean,'owned local fixture');
 const pageSession=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId,page=runtime(pageSession);
 const stored=()=>worker("repository.dispatch('load').then(r=>r.state.bookmarks.find(b=>b.id==="+JSON.stringify(id)+")?.replyState)");
 await until(stored,r=>r?.phase==='generating','live generating observation');
 const panelTarget=await send('Target.createTarget',{url:origin+'/panel.html'});
 const panelSession=(await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId,panel=runtime(panelSession);
 const badge=()=>panel('document.querySelector("#dots-unread")?.textContent');
 await until(badge,n=>n==='8','closed navigation ignores hidden old badge and name');
 const counts=[];
 for(const [style,expected] of [['display:none',''],['visibility:hidden',''],['visibility:collapse',''],['','8']]){
  await page('document.querySelector("#badge").setAttribute("style",'+JSON.stringify(style)+')');
  await until(badge,n=>n===expected,'passive hidden badge '+style);counts.push({style,actual:expected});
 }
 await page('document.querySelector("#badge").textContent="未读消息：120 条"');
 await until(badge,n=>n==='99+','unread cap unchanged');
 const png=await send('Page.captureScreenshot',{format:'png'},panelSession);
 await fs.writeFile(path.join(output,'review-passive-count.png'),Buffer.from(png.data,'base64'));
 // A route departure queues only the formerly open unfinished conversation.
 await page('history.pushState({},"","/");document.title="Local home";document.querySelector("main").replaceChildren()');
 const watch=()=>worker('chrome.storage.local.get("sessionBookmarksClosedWatch").then(s=>s.sessionBookmarksClosedWatch)');
 const queued=await until(watch,s=>s?.jobs.some(j=>j.id===id),'navigation-away followup');
 const job=queued.jobs.find(j=>j.id===id);
 assert.ok(job.dueAt-Date.now()>175000);assert.ok(job.dueAt-Date.now()<=180000);
 assert.equal(queued.leases.length,0);
 assert.equal((await worker('chrome.tabs.query({})')).filter(t=>t.url?.includes('workbench-closed')).length,0);
 await page('history.pushState({},"",'+JSON.stringify('/c/'+uuid)+');document.title="Local return"');
 await until(watch,s=>!s.jobs.some(j=>j.id===id)&&s.live.some(t=>t.tabId===tab.id&&t.id===id),'reopen cancels queued followup');
 // The pending-send statistics path still confirms newly mounted user DOM.
 await until(()=>worker('chrome.storage.local.get("sessionBookmarksDailyStats").then(s=>!!s.sessionBookmarksDailyStats)'),Boolean,'statistics initialized');
 await page('document.querySelector("#prompt-textarea").value="test send";document.querySelector("#prompt-textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));document.querySelector("main").innerHTML='+JSON.stringify('<article><div data-message-author-role="user" data-message-id="u2">test send</div></article>'));
 const stats=await until(()=>worker('chrome.storage.local.get("sessionBookmarksDailyStats").then(s=>s.sessionBookmarksDailyStats)'),s=>s.events.some(e=>e.messageId==='u2'),'pending send confirmation');
 assert.equal(stats.events.length,1);assert.equal(Object.values(stats.days)[0].messages,1);assert.equal(Object.values(stats.days)[0].characters,8);
 await page('document.querySelector("main").className="idle-mutation"');
 assert.equal((await worker('chrome.storage.local.get("sessionBookmarksDailyStats").then(s=>s.sessionBookmarksDailyStats)')).events.length,1);
 assert.ok(!(await worker('chrome.tabs.query({})')).some(t=>t.url?.includes('/settings')));
 const action=(name,payload={})=>panel('chrome.runtime.sendMessage({channel:"session-bookmarks",action:'+JSON.stringify(name)+',payload:'+JSON.stringify(payload)+'})');
 const original=await worker("repository.dispatch('export').then(r=>r.backup)");
 const damaged={version:1,archive:{recover:'local synthetic damaged archive'}};
 await worker('chrome.storage.local.set({sessionBookmarksRemoved:'+JSON.stringify(damaged)+'})');
 const recovery=(await action('export')).backup;
 assert.deepEqual(recovery.recovery.sessionBookmarksRemoved,damaged);
 assert.deepEqual(recovery.recovery.sessionBookmarks,original);
 assert.equal((await action('restore',original)).ok,true);
 assert.deepEqual(await worker('chrome.storage.local.get("sessionBookmarksRecoveryBackup").then(s=>s.sessionBookmarksRecoveryBackup[0].sessionBookmarksRemoved)'),damaged);
 assert.deepEqual((await action('export')).backup.archive,[]);
 const duplicates=await worker('Promise.all([1,2].map(()=>chrome.tabs.create({url:'+JSON.stringify(chat)+',active:false})))');
 await until(()=>worker('chrome.tabs.query({}).then(t=>t.filter(x=>x.url==='+JSON.stringify(chat)+').length)'),n=>n===3,'owned duplicate pages');
 const closed=await panel('(async()=>{const get=chrome.tabs.get.bind(chrome.tabs);let raced=false;chrome.tabs.get=async id=>{if(!raced){raced=true;await chrome.tabs.remove(id);}return get(id);};try{return await BookmarkNavigation.createCloser(chrome)('+JSON.stringify(chat)+');}finally{chrome.tabs.get=get;}})()');
 assert.equal(closed,duplicates[0].id);
 assert.equal(await worker('chrome.tabs.get('+duplicates[1].id+').then(t=>t.url)'),chat);
 assert.equal(await worker('chrome.tabs.get('+tab.id+').then(()=>true,()=>false)'),false);
 const report={passed:true,version:require('../manifest.json').version,browser:version.product,realUserAcceptance:false,
  mode:'Isolated headless Edge MV3; local HTTPS and synthetic DOM only',hiddenBadge:counts,cap:'99+',navigationQueued:job,
  reopenCanceled:true,noTemporaryPages:true,pendingSendCounted:true,historyNotCounted:true,noSettingsPage:true,
  damagedArchiveExportAndRepair:true,rawRecoveryPreserved:true,vanishedTabRaceClosesOneRemaining:true};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));return report;
};
