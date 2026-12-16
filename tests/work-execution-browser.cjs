'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc',url=n=>'https://chatgpt.com/c/'+uuid(n);
const uid=n=>'work-'+uuid(n)+'-user',mid=n=>'work-'+uuid(n)+'-assistant',modes=new Map([[60,'complete'],[61,'foreign'],[62,'pending'],[63,'collapsed'],[64,'pending'],[65,'pending'],[66,'pending'],[67,'pending'],[68,'pending'],[69,'pending']]);
function payload(n){
 const exchange=uuid(90),make=(id,role,parent)=>({id:uuid(id),author:{role},status:'finished_successfully',end_turn:role==='assistant',
  content:{parts:['Private test content']},metadata:{parent_id:parent?uuid(parent):null,turn_exchange_id:exchange,working_turn_id:exchange}});
 const data={conversation_id:uuid(n),current_node:uuid(1001),page_info:{end_cursor:uuid(1001),has_next_page:false},messages:[make(1,'user'),make(2,'user',99),make(1001,'assistant',98)]};
 if(modes.get(n)==='foreign')data.messages[1].metadata.turn_exchange_id=uuid(91);
 if(modes.get(n)==='pending')data.messages[2].end_turn=false;
 if(n>=64){data.messages.forEach(m=>m.metadata.working_turn_id=uuid(80));data.messages[0].metadata.turn_exchange_id=uuid(80);}
 return data;
}
function serve(req,res){
 const api=/^\/backend-api\/conversations\/([0-9a-f-]{36})/.exec(req.url);
 if(api){const n=[...modes.keys()].find(n=>uuid(n)===api[1]);if(!n)return false;
  res.writeHead(modes.get(n)==='unavailable'?503:200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(payload(n)));return true;}
 const n=[...modes.keys()].find(n=>req.url.startsWith('/c/'+uuid(n)));if(!n)return false;
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 const supplemental=n>=63?`<section><h4 data-conversation-role="user">You said:</h4><div class="group/user-message" data-chatgpt-search-message-ids="${uuid(2)}" data-chatgpt-search-unit-key="${uuid(1)}:4:user"><div class="w-full" data-content-search-unit-key="${uuid(1)}:4:user">Supplemental question</div></div></section>`:'';
 res.end(`<!doctype html><div data-app-shell-active-page="true"><main data-app-shell-main-surface="browser"><div data-thread-frame-scrollbar style="max-height:500px;overflow:auto"><div data-chatgpt-conversation-selection-target="${uuid(n)}"><div data-turn-key="${uuid(1)}"><div data-talvt-turn-state="complete"><section><h4>You said:</h4><div class="group/user-message" data-chatgpt-search-message-ids="${uuid(1)}"><div class="w-full" data-content-search-unit-key="fallback-turn-1:0:user">Initial question</div></div></section>${supplemental}<section data-content-search-unit-key="fallback-turn-1:2:assistant" data-chatgpt-search-message-ids="${uuid(1001)} ${uuid(1001)}"><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Final response including the supplemental question</div></section></div></div></div><div data-thread-scroll-footer></div></div><div data-map-composer-conversation="${uuid(n)}"><form><textarea id="prompt-textarea"></textarea><button aria-label="发送消息" type="submit">Send</button></form></div></main></div><script>window.readSnapshot=()=>fetch('/backend-api/conversations/${uuid(n)}?num_turns=10&include_has_versions=true').then(r=>r.json());readSnapshot();</script>`);return true;
}
async function run({send,runtime,until,worker,origin,output,version}){
 const checks=[],timings=[];
 await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:BookmarkModel.emptyState()})`);
 await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:true})`);
 const pt=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
 const panel=runtime((await send('Target.attachToTarget',{targetId:pt.targetId,flatten:true})).sessionId);
 for(const n of [60,61,62,63,64,65,66,67,68,69]){
  const closed=n===65||n===67||n===69,partial=n>=66,withoutActivity=n>=68;
  await worker(`chrome.storage.local.set({sessionBookmarks:(()=>{const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:'${url(n)}',title:'Supplemental message'});s.bookmarks[0].replyState={author:'user',phase:'complete',revision:86,observedAt:100,messageId:'${uid(2)}',userMessageId:'${uid(2)}',retiredMessageIds:['${mid(1)}','${uid(1)}']};return s;})()})`);
  let tab=await worker(`chrome.tabs.create({url:'${url(n)}',active:false})`);
  const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url(n)),Boolean,'source');
  let page=runtime((await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId);
  const read=()=>worker(`repository.dispatch('load').then(s=>s.state.bookmarks[0])`);
  const health=()=>worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-refresh',action:'health'}).catch(()=>({}))`);
  await until(()=>page(`globalThis.__workbenchExecutionSnapshot?.read('chatgpt:${uuid(n)}')`),v=>v?.messages?.length===3,'actual MAIN observer');
  await until(health,h=>h.documentId,'content identity');
  let before=await page('({hidden:document.hidden,timeOrigin:performance.timeOrigin})');assert.equal(before.hidden,true);
  if(n>=64){
   const h=await health(),browserId=await worker(`chrome.scripting.executeScript({target:{tabId:${tab.id}},func:()=>location.href}).then(f=>f[0].documentId)`);
   const activity={schema:1,phase:'running',revision:1,instance:'supplemental-browser-'+n,generation:1,approval:0,baseReplyRevision:86,
    source:{tabId:tab.id,documentId:h.documentId,browserDocumentId:browserId,routeEpoch:h.routeEpoch,sequence:3}};
   if(partial)activity.messageId=mid(2);
   await worker(`(async()=>{const {sessionBookmarks}=await chrome.storage.local.get('sessionBookmarks');${withoutActivity?'delete sessionBookmarks.bookmarks[0].activity':`sessionBookmarks.bookmarks[0].activity=${JSON.stringify(activity)}`};
    ${partial?`Object.assign(sessionBookmarks.bookmarks[0].replyState,{author:'assistant',phase:'generating',messageId:'${mid(2)}',observedAt:Date.now(),marker:{schema:1,generation:86,approval:0,documentId:'${h.documentId}',routeEpoch:${h.routeEpoch},sequence:0}});`:''}
    await chrome.storage.local.set({sessionBookmarks});})()`);
   modes.set(n,'complete');
   if(n===64){await worker(`chrome.tabs.reload(${tab.id})`);await until(()=>page('performance.timeOrigin'),v=>v!==before.timeOrigin,'replacement document');}
   else if(closed){
    await worker(`chrome.tabs.remove(${tab.id})`);
    await worker(`(async()=>{const key=BookmarkClosedWatch.KEY,state=(await chrome.storage.local.get(key))[key];state.jobs=[];
      state.conflicts=[{id:'chatgpt:${uuid(n)}',revision:86,activityRevision:${withoutActivity?0:1},activityInstance:${withoutActivity?'null':JSON.stringify(activity.instance)},at:Date.now(),successorRecovery:true,userCompletionRecovery:true,activityGapRecovery:true}];
      await chrome.storage.local.set({[key]:state});globalThis.reloadSupplementalMonitor=async()=>{Object.assign(closedWatch,BookmarkClosedWatch.createService({browser:chrome,repository:activeRepository}));await closedWatch.recover();};await reloadSupplementalMonitor();})()`);
    const resumed=await worker('chrome.storage.local.get(BookmarkClosedWatch.KEY).then(s=>s[BookmarkClosedWatch.KEY])');
    assert.equal(resumed.jobs.length,1);assert.equal(resumed.conflicts.length,0);assert.ok(resumed.jobs[0].dueAt>Date.now());
    await worker(`(async()=>{const key=BookmarkClosedWatch.KEY,state=(await chrome.storage.local.get(key))[key];state.jobs[0].dueAt=Date.now()-1;await chrome.storage.local.set({[key]:state});await reloadSupplementalMonitor();void closedWatch.tick();})()`);
    tab=await until(()=>worker(`chrome.tabs.query({}).then(t=>t.find(t=>t.url?.startsWith('${url(n)}#workbench-refresh-closed-')))`),Boolean,'closed collector');
    const t=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url.startsWith(url(n))),Boolean,'closed collector target');
    page=runtime((await send('Target.attachToTarget',{targetId:t.targetId,flatten:true})).sessionId);
   }else await page('readSnapshot()');
   before=await page('({hidden:document.hidden,timeOrigin:performance.timeOrigin})');assert.equal(before.hidden,true);
  }
  if(n===61){
   await new Promise(resolve=>setTimeout(resolve,1800));assert.equal((await read()).replyState.revision,86);
   checks.push('different execution does not override retired history');await worker(`chrome.tabs.remove(${tab.id})`);continue;
  }
  if(n===62){
   assert.equal((await read()).replyState.revision,86);
   await worker(`chrome.scripting.executeScript({target:{tabId:${tab.id}},func:()=>{const original=setTimeout;globalThis.setTimeout=(fn,ms,...args)=>original(fn,Math.max(ms||0,60000),...args);}})`);
   modes.set(n,'complete');await page('readSnapshot()');
  }
  const started=Date.now();
  try{await until(read,b=>b.replyState.revision===87&&b.replyState.messageId===uuid(1001),'completed canonical reply',8000);}
  catch(error){await fs.writeFile(path.join(output,'execution-debug.json'),JSON.stringify({health:await health(),
   diagnostic:await worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-diagnostics',action:'read'})`),
   pair:await worker(`chrome.scripting.executeScript({target:{tabId:${tab.id}},func:()=>BookmarkChatDOM.executionPair(document)})`),
   proof:await worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-refresh',action:'health',verifyExecution:true})`),
   snapshot:await page(`globalThis.__workbenchExecutionSnapshot.read('chatgpt:${uuid(n)}')`)},null,2));throw error;}
  if(!closed)await until(health,h=>h.currentValid&&h.storedRevision===87,'valid acknowledged state');
  const marker=await until(()=>panel(`(()=>{const m=document.querySelector('[data-bookmark-id="chatgpt:${uuid(n)}"] .reply-marker');return {text:m?.textContent,color:m?getComputedStyle(m).color:null}})()`),m=>m.text==='!','panel red marker');
  assert.equal(marker.color,'rgb(201, 44, 44)');
  if(!closed){
   assert.deepEqual(await page('({hidden:document.hidden,timeOrigin:performance.timeOrigin})'),before);
   const diagnostic=await worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-diagnostics',action:'read'})`);
   assert.equal(diagnostic.tail.messageId,uuid(1001));assert.equal(diagnostic.collection.workExecution.exchangeId,uuid(90));
  }
  if(n>=64)assert.equal((await read()).replyState.workExecution.workingId,uuid(80));
  assert.deepEqual((await read()).replyState.retiredMessageIds,[mid(1),uid(1),...(partial?[mid(2)]:[])]);
  if(n>=64)assert.equal((await read()).activity,undefined);
  timings.push({case:n,ms:Date.now()-started});checks.push(n===69?'paused closed partial follow-up without activity restores red':n===68?'partial follow-up without activity restores red':n===67?'paused closed partial follow-up restores red':n===66?'partial follow-up restores red in the same document':n===65?'paused closed supplemental activity restores red':n===64?'reloaded supplemental activity restores red':n===63?'collapsed supplemental user restores red in a hidden tab':n===60?'r86 incident repairs from real intercepted response while hidden':'late response wakes hidden collector despite delayed page timers');
  if(n===60||n===63||n===64||n===66||n===68){
   modes.set(n,'unavailable');await worker(`chrome.tabs.reload(${tab.id})`);
   await until(()=>page('performance.timeOrigin'),time=>time!==before.timeOrigin,'owned test reload');
   await until(health,h=>h.currentValid&&h.storedRevision===87,'persisted association after reload');
   assert.equal((await read()).replyState.messageId,uuid(1001));checks.push('accepted association remains valid after reload without another snapshot');
  }
  if(closed){
   await until(()=>worker(`chrome.tabs.query({url:'https://chatgpt.com/*'})`),t=>t.length===0,'closed collector releases its page');
   const monitor=await until(()=>worker('chrome.storage.local.get(BookmarkClosedWatch.KEY).then(s=>s[BookmarkClosedWatch.KEY])'),s=>!s.jobs.length&&!s.leases.length,'closed monitor settles');
   assert.equal(monitor.history.at(-1).reason,'assistant-complete');assert.equal(monitor.history.at(-1).verified,true);
  }else await worker(`chrome.tabs.remove(${tab.id})`);
 }
 const report={passed:true,version,extensionVersion:await worker('chrome.runtime.getManifest().version'),checks,timings,
  scope:'isolated Edge; manifest MAIN response observer, isolated DOM collector, worker authorization, storage and production panel; synthetic Work schema'};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
