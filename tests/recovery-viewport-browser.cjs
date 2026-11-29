'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc';
const id='chatgpt:'+uuid(52),route='/c/'+uuid(52),url='https://chatgpt.com'+route;
const mid=n=>'work-'+uuid(n)+'-assistant',uid=n=>'work-'+uuid(n)+'-user';
const turn=n=>`<div data-turn-key="${uuid(n)}"><div data-talvt-turn-state="complete"><section><h4>You said:</h4><div data-content-search-unit-key="${n}:0:user" data-chatgpt-search-message-ids="${uuid(n)}">Question ${n}</div></section><section data-content-search-unit-key="${n}:2:assistant" data-chatgpt-search-message-ids="${uuid(n+1000)} ${uuid(n+1000)}"><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Completed answer ${n}</div></section></div></div>`;
function serve(req,res){
 if(!req.url.startsWith(route))return false;
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 res.end(`<!doctype html><meta charset="utf-8"><div id="scroll" data-thread-frame-scrollbar="true" style="height:300px;overflow-y:auto"><div style="height:1500px"></div><main data-chatgpt-conversation-selection-target="${uuid(52)}">${turn(2)}</main><div data-thread-scroll-footer="true"><div data-map-composer-conversation="${uuid(52)}"><form><textarea id="prompt-textarea"></textarea><button type="button" aria-label="发送消息">Send</button></form></div></div></div><script>
 const host=document.getElementById('scroll');host.scrollTop=150;window.viewportReads=[];
 host.addEventListener('scroll',()=>{viewportReads.push(host.scrollTop);if(host.scrollHeight-host.clientHeight-host.scrollTop<3&&!window.latestMounted){window.latestMounted=true;document.querySelector('main').innerHTML=${JSON.stringify(turn(3))};}});
 </script>`);return true;
}
async function run({send,runtime,until,worker,origin,output,version}){
 await worker(`chrome.storage.local.set({sessionBookmarks:BookmarkModel.emptyState(),sessionBookmarksRefreshCadence:{schema:2,entries:[],notBefore:0},sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'}})`);
 await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:true})`);
 const panelTarget=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
 const panelSession=(await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId,panel=runtime(panelSession);
 const source=await worker(`chrome.tabs.create({url:'${url}?source=1',active:false})`);
 const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url+'?source=1'),Boolean,'source');
 const session=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId,page=runtime(session);
 const h=await until(()=>worker(`chrome.tabs.sendMessage(${source.id},{channel:'session-bookmarks-refresh',action:'health'}).catch(()=>({}))`),v=>v.documentId,'source identity');
 const browserDocumentId=await worker(`chrome.scripting.executeScript({target:{tabId:${source.id}},func:()=>location.href}).then(r=>r[0].documentId)`);
 const before=await page('({hidden:document.hidden,url:location.href,timeOrigin:performance.timeOrigin,scrollTop:document.getElementById("scroll").scrollTop})');assert.equal(before.hidden,true);
 const activity={schema:1,phase:'unresolved',instance:'source:2:execution:1',revision:13,generation:3,approval:0,baseReplyRevision:8,messageId:mid(3),
  source:{tabId:source.id,browserDocumentId,documentId:h.documentId,routeEpoch:h.routeEpoch,sequence:3}};
 await worker(`globalThis.viewportTrace={activations:[],originalUpdates:[],reads:[]};chrome.tabs.onActivated.addListener(e=>viewportTrace.activations.push(e.tabId));
 const request=chrome.tabs.sendMessage.bind(chrome.tabs);chrome.tabs.sendMessage=async(...a)=>{const value=await request(...a);if(a[1]?.temporary===true&&a[1]?.action==='rescan')viewportTrace.reads.push({tabId:a[0],value,viewport:await chrome.scripting.executeScript({target:{tabId:a[0]},world:'MAIN',func:()=>({hidden:document.hidden,top:document.getElementById('scroll')?.scrollTop,events:window.viewportReads,mounted:window.latestMounted})}).catch(()=>null)});return value;};
 const update=chrome.tabs.update.bind(chrome.tabs);chrome.tabs.update=(...a)=>{if(a[0]===${source.id})viewportTrace.originalUpdates.push(a);return update(...a);};`);
 await worker(`chrome.storage.local.set({sessionBookmarks:(()=>{const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:'${url}',title:'Restored old reading position'});Object.assign(s.bookmarks[0],{replyState:{author:'assistant',phase:'complete',revision:8,observedAt:100,messageId:'${mid(3)}',userMessageId:'${uid(3)}'},activity:${JSON.stringify(activity)}});return s})()})`);
 const read=()=>worker(`repository.dispatch('load').then(s=>s.state.bookmarks.find(b=>b.id==='${id}'))`),started=Date.now();
 try{await until(read,b=>b.activity?.phase==='complete','background latest viewport completion',15000);}
 catch(error){await fs.writeFile(path.join(output,'viewport-debug.json'),JSON.stringify({bookmark:await read(),trace:await worker('viewportTrace'),data:await worker('chrome.storage.local.get(null)'),source:await page('({scrollTop:document.getElementById("scroll").scrollTop,latestMounted:!!window.latestMounted})')},null,2));throw error;}
 const bookmark=await read();assert.equal(bookmark.replyState.revision,8);assert.equal(bookmark.activity.instance,activity.instance);assert.equal(bookmark.activity.revision,14);
 assert.notEqual(bookmark.activity.source.tabId,source.id);
 const view=await until(()=>panel(`(()=>{const n=document.querySelector('[data-bookmark-id="${id}"] .reply-marker');return {text:n?.textContent,color:n?getComputedStyle(n).color:null}})()`),v=>v.text==='!','panel red');
 assert.equal(view.color,'rgb(201, 44, 44)');
 assert.deepEqual(await page('({hidden:document.hidden,url:location.href,timeOrigin:performance.timeOrigin,scrollTop:document.getElementById("scroll").scrollTop})'),before);
 assert.equal(await page('!!window.latestMounted'),false);
 const trace=await worker('viewportTrace');assert.equal(trace.activations.includes(source.id),false);assert.deepEqual(trace.originalUpdates,[]);
 await until(()=>worker(`chrome.storage.local.get('sessionBookmarksClosedWatch').then(s=>({leases:s.sessionBookmarksClosedWatch.leases.length,jobs:s.sessionBookmarksClosedWatch.jobs.length}))`),s=>s.leases===0&&s.jobs===0,'collector cleanup',12000);
 const report={passed:true,version,extensionVersion:await worker('chrome.runtime.getManifest().version'),elapsedMs:Date.now()-started,source:before,view,
  checks:['restored old reading positions do not prevent the owned collector finding the latest completion','same execution completes without replacing saved reply history','original hidden tab remains at its original scroll position without activation or reload','owned collector and its job are cleaned up'],scope:'isolated Edge; native scrolling mounts a synthetic virtualized Work turn; production content, recovery, storage and panel'};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
module.exports={serve,run};
