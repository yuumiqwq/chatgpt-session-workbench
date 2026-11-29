'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {serve}=require('./recovery-viewport-browser.cjs');
const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc';
const id='chatgpt:'+uuid(52),url='https://chatgpt.com/c/'+uuid(52);
const mid=n=>'work-'+uuid(n)+'-assistant',uid=n=>'work-'+uuid(n)+'-user';
async function run({send,runtime,until,worker,origin,output,version}){
 await worker(`chrome.storage.local.set({sessionBookmarks:BookmarkModel.emptyState(),sessionBookmarksRefreshCadence:{schema:2,entries:[],notBefore:0},sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'}})`);
 await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:true})`);
 const source=await worker(`chrome.tabs.create({url:'${url}?source=1',active:false})`);
 const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url+'?source=1'),Boolean,'source');
 const session=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId,page=runtime(session);
 const h=await until(()=>worker(`chrome.tabs.sendMessage(${source.id},{channel:'session-bookmarks-refresh',action:'health'}).catch(()=>({}))`),v=>v.documentId,'source identity');
 const browserDocumentId=await worker(`chrome.scripting.executeScript({target:{tabId:${source.id}},func:()=>location.href}).then(r=>r[0].documentId)`);
 const before=await page('({hidden:document.hidden,url:location.href,timeOrigin:performance.timeOrigin,scrollTop:document.getElementById("scroll").scrollTop})');
 assert.equal(before.hidden,true);
 const activity={schema:1,phase:'unresolved',instance:'source:2:execution:1',revision:13,generation:3,approval:0,baseReplyRevision:8,messageId:mid(3),
  source:{tabId:source.id,browserDocumentId,documentId:h.documentId,routeEpoch:h.routeEpoch,sequence:3}};
 await worker(`globalThis.scopeTrace={created:[],removed:[],updates:[],activations:[]};chrome.tabs.onCreated.addListener(t=>scopeTrace.created.push(t.id));chrome.tabs.onRemoved.addListener(id=>scopeTrace.removed.push(id));chrome.tabs.onActivated.addListener(e=>scopeTrace.activations.push(e.tabId));
 const originalUpdate=chrome.tabs.update.bind(chrome.tabs);chrome.tabs.update=(id,data)=>{scopeTrace.updates.push({id,data});return originalUpdate(id,data);};`);
 await worker(`chrome.storage.local.set({sessionBookmarks:(()=>{const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:'${url}',title:'Automatic recovery scope'});Object.assign(s.bookmarks[0],{replyState:{author:'assistant',phase:'complete',revision:8,observedAt:100,messageId:'${mid(3)}',userMessageId:'${uid(3)}'},activity:${JSON.stringify(activity)}});return s})()})`);
 await worker(`(async()=>{await receivers.changed(${source.id});await openedRefresh.tick();await closedWatch.tick()})()`);
 assert.equal(await worker(`closedWatch.requestRecovery({mode:'marker-reconcile',tabId:${source.id},url:'${url}?source=1',windowId:${source.windowId},revision:8,documentId:'${h.documentId}',routeEpoch:${h.routeEpoch}})`),false);
 await worker('closedWatch.tick()');
 const trace=await worker('scopeTrace');assert.deepEqual(trace.created,[]);assert.ok(trace.updates.every(u=>u.id===source.id&&JSON.stringify(u.data)===JSON.stringify({autoDiscardable:false})));assert.deepEqual(trace.activations,[]);
 assert.deepEqual(await page('({hidden:document.hidden,url:location.href,timeOrigin:performance.timeOrigin,scrollTop:document.getElementById("scroll").scrollTop})'),before);
 const read=()=>worker(`repository.dispatch('load').then(s=>s.state.bookmarks.find(b=>b.id==='${id}'))`);
 await worker(`chrome.storage.local.set({sessionBookmarks:(()=>{const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:'${url}',title:'Closed generating'});Object.assign(s.bookmarks[0],{replyState:{author:'assistant',phase:'generating',revision:9,observedAt:Date.now(),messageId:'${mid(3)}',userMessageId:'${uid(3)}'},activity:{...${JSON.stringify(activity)},baseReplyRevision:9,phase:'running',revision:15}});return s})()})`);
 await worker(`(async()=>{await closedWatch.tabSeen(await chrome.tabs.get(${source.id}));await chrome.tabs.remove(${source.id})})()`);
 await until(()=>worker(`chrome.storage.local.get('${'sessionBookmarksClosedWatch'}').then(s=>s.sessionBookmarksClosedWatch)`),s=>s.jobs.length===1&&!s.jobs[0].source,'closed generating queued');
 await worker(`(async()=>{const s=(await chrome.storage.local.get('sessionBookmarksClosedWatch')).sessionBookmarksClosedWatch;s.jobs[0].dueAt=Date.now()-1;await chrome.storage.local.set({sessionBookmarksClosedWatch:s,sessionBookmarksRefreshCadence:{schema:2,entries:[],notBefore:0}})})()`);
 // Read the expedited durable deadline through a fresh monitor service. All tab,
 // DOM, message, repository and cleanup operations still use the actual browser.
 await worker(`Object.assign(closedWatch,BookmarkClosedWatch.createService({browser:chrome,repository:activeRepository,
  isOtherTemporary:tab=>sessionRefresh.isTemporary(tab),claim:refreshCadence.claim,preserveStartupDeadline:true,
  sourceHealth:id=>receivers.health(id),repairSource:async id=>{await receivers.changed(id);return(await receivers.health(id))?.status==='available';},
  reconcileReply:value=>currentSelection.refresh({...value,trigger:'background-reconcile'})}))`);
 await worker('(async()=>{await closedWatch.recover();await closedWatch.tick()})()');
 await until(read,b=>b.activity?.phase==='complete','closed source completed');
 const state=await until(()=>worker(`chrome.storage.local.get('sessionBookmarksClosedWatch').then(s=>s.sessionBookmarksClosedWatch)`),s=>s.jobs.length===0&&s.leases.length===0,'closed collector cleanup');
 assert.equal(state.lastNavigation.reason,'closed-generating-check');
 assert.equal((await worker('chrome.tabs.query({})')).filter(t=>t.url?.includes('#workbench-refresh-')).length,0);
 const report={passed:true,version,extensionVersion:await worker('chrome.runtime.getManifest().version'),checks:[
  'open unreadable source does not create an automatic tab','open original stays hidden at its reading position without activation or reload',
  'closing a generating source still schedules monitoring',
  'recovered closed-monitor deadline confirms completion','closed collector and task both clean up'],
  scope:'isolated Edge with synthetic virtualized Work DOM; production MV3 and default automatic policy; closed deadline expedited in storage before service recovery'};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
