'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc';
const id='chatgpt:'+uuid(51),route='/g/g-p-course/c/'+uuid(51),url='https://chatgpt.com'+route;
const mid=n=>'work-'+uuid(n)+'-assistant',uid=n=>'work-'+uuid(n)+'-user';
const metadata={conversation_id:uuid(51),current_node:uuid(1003),page_info:{has_next_page:false,end_cursor:uuid(1003)},messages:[
 {id:uuid(2),author:{role:'user'},metadata:{turn_exchange_id:uuid(20)}},
 {id:uuid(3),author:{role:'user'},metadata:{turn_exchange_id:uuid(30)}},
 {id:uuid(1003),author:{role:'assistant'},status:'finished_successfully',end_turn:true,metadata:{turn_exchange_id:uuid(30)}}]};
const turn=n=>`<div data-turn-key="${uuid(n)}"><div data-talvt-turn-state="complete"><section><h4>You said:</h4><div class="w-full" data-content-search-unit-key="${n}:0:user" data-chatgpt-search-message-ids="${uuid(n)}">Question ${n}</div></section><section data-content-search-unit-key="${n}:2:assistant" data-chatgpt-search-message-ids="${uuid(n+1000)} ${uuid(n+1000)}"><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Completed answer ${n}</div></section></div></div>`;
function serve(req,res){
 if(req.url.startsWith('/backend-api/conversations/'+uuid(51))){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(metadata));return true;}
 if(!req.url.startsWith(route)&&!req.url.startsWith('/c/'+uuid(51)))return false;
 const source=req.url.includes('source=1');
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 res.end(`<!doctype html><meta charset="utf-8"><main data-chatgpt-conversation-selection-target="${uuid(51)}">${turn(source?2:3)}<div inert>${turn(3)}</div></main><div data-map-composer-conversation="${uuid(51)}"><form><textarea id="prompt-textarea"></textarea><button type="button" aria-label="发送消息">Send</button></form></div><aside data-chatgpt-conversation-selection-target="${uuid(99)}">${turn(9)}</aside><div data-map-composer-conversation="${uuid(99)}"><form><div contenteditable="true" data-composer-markdown></div><button aria-label="停止">Stop</button></form></div><script>fetch('/backend-api/conversations/${uuid(51)}?num_turns=10&include_has_versions=true')</script>`);return true;
}
async function run({send,runtime,until,worker,origin,output,version}){
 const checks=[];
 const sourceCurrent=process.env.WORKBENCH_SAVED_HEAD_CURRENT==='1',sourceUrl=url+'?source='+(sourceCurrent?'2':'1');
 await worker(`chrome.storage.local.set({sessionBookmarks:BookmarkModel.emptyState(),sessionBookmarksRefreshCadence:{schema:2,entries:[],notBefore:0},sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'}})`);
 await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:true})`);
 const pt=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
 const ps=(await send('Target.attachToTarget',{targetId:pt.targetId,flatten:true})).sessionId,panel=runtime(ps);
 await send('Emulation.setDeviceMetricsOverride',{width:382,height:760,deviceScaleFactor:1,mobile:false},ps);
 const source=await worker(`chrome.tabs.create({url:'${sourceUrl}',active:false})`);
 const st=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===sourceUrl),Boolean,'source');
 const ss=(await send('Target.attachToTarget',{targetId:st.targetId,flatten:true})).sessionId,page=runtime(ss);
 const health=()=>worker(`chrome.tabs.sendMessage(${source.id},{channel:'session-bookmarks-refresh',action:'health'}).catch(()=>({}))`);
 const h=await until(health,h=>h.documentId,'collector');
 const browserDoc=await worker(`chrome.scripting.executeScript({target:{tabId:${source.id}},func:()=>location.href}).then(r=>r[0].documentId)`);
 const before=await page('({hidden:document.hidden,url:location.href,timeOrigin:performance.timeOrigin})');assert.equal(before.hidden,true);
 await until(()=>page(`globalThis.__workbenchExecutionSnapshot?.read('${id}')?.current`),v=>v===uuid(1003),'project history captured');
 const act={schema:1,phase:'running',instance:'old-document:1:execution:2',revision:3,generation:1,approval:0,baseReplyRevision:36,messageId:mid(9),
 source:{tabId:source.id,browserDocumentId:browserDoc,documentId:h.documentId,routeEpoch:3,sequence:7}};
 await worker(`globalThis.savedHeadTrace=[];const originalMessage=chrome.tabs.sendMessage.bind(chrome.tabs);
 chrome.tabs.sendMessage=async(...args)=>{const value=await originalMessage(...args);if(args[1]?.channel==='session-bookmarks-refresh'){
 savedHeadTrace.push({tabId:args[0],action:args[1].action,value});if(savedHeadTrace.length>100)savedHeadTrace.shift();}return value;};`);
 await worker(`chrome.storage.local.set({sessionBookmarks:(()=>{const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:'${url}',title:'Project saved completion'});Object.assign(s.bookmarks[0],{replyState:{author:'assistant',phase:'complete',revision:36,observedAt:100,messageId:'${mid(3)}',userMessageId:'${uid(3)}'},activity:${JSON.stringify(act)}});return s})()})`);
 const read=()=>worker(`repository.dispatch('load').then(r=>r.state.bookmarks.find(b=>b.id==='${id}'))`);
 try{await until(read,b=>!b.activity&&b.replyState.revision===37,'saved head automatic reconciliation',35000);}
 catch(error){await fs.writeFile(path.join(output,'debug.json'),JSON.stringify({bookmark:await read(),trace:await worker('savedHeadTrace'),data:await worker('chrome.storage.local.get(null)'),diagnostic:await worker(`chrome.tabs.sendMessage(${source.id},{channel:'session-bookmarks-diagnostics',action:'read'})`),tabs:await worker('chrome.tabs.query({})')},null,2));throw error;}
 const current=await read();assert.equal(current.replyState.messageId,mid(3));
 await until(()=>panel(`document.querySelector('[data-bookmark-id="${id}"] .reply-marker')?.textContent`),x=>x==='!','red marker');
 assert.deepEqual(await page('({hidden:document.hidden,url:location.href,timeOrigin:performance.timeOrigin})'),before);
 const diag=await worker(`chrome.tabs.sendMessage(${source.id},{channel:'session-bookmarks-diagnostics',action:'read'})`);
 assert.equal(diag.evidence.composer.running,false);assert.equal(diag.tail.messageId,mid(sourceCurrent?3:2));
 assert.equal(diag.collection.stored.messageId,mid(3));assert.equal(diag.collection.health.activity,null);
 checks.push('source remains hidden on '+(sourceCurrent?'saved completion':'older virtualized history')+' while saved latest reply becomes red','project response observer reads the real fetch response','foreign floating-chat Stop and hidden duplicate turns do not block confirmation');
 await until(()=>worker(`chrome.storage.local.get('sessionBookmarksClosedWatch').then(s=>({leases:s.sessionBookmarksClosedWatch.leases.length,jobs:s.sessionBookmarksClosedWatch.jobs.length}))`),s=>s.leases===0&&s.jobs===0,'owned temporary cleanup');
 const receipts=await worker('savedHeadTrace');
 assert.ok(receipts.some(r=>r.action==='reconcile-source-accept'&&r.value?.accepted===true));
 const journal=await worker(`chrome.storage.local.get('sessionBookmarksSelections').then(s=>s.sessionBookmarksSelections)`);
 assert.equal(journal.length,1);assert.equal(journal[0].previousReply.revision,36);assert.equal(journal[0].trigger,'background-reconcile');
 assert.notEqual(journal[0].collectorTabId,source.id);
 await fs.writeFile(path.join(output,'red-marker.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'},ps)).data,'base64'));
 const report={passed:true,checks,version,extensionVersion:await worker('chrome.runtime.getManifest().version'),savedRevision:current.replyState.revision,source:before,scope:'isolated Edge with synthetic project response and Work DOM; production observer, recovery, storage and panel'};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
