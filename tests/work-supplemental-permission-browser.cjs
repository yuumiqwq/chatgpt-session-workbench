'use strict';
const assert=require('node:assert/strict');
const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc';
const url=n=>'https://chatgpt.com/c/'+uuid(n),uid=n=>'work-'+uuid(n)+'-user',mid=n=>'work-'+uuid(n)+'-assistant';
const modes=new Map([[80,'running'],[81,'running'],[82,'running']]);
function serve(req,res){
  const n=[80,81,82].find(n=>req.url.includes(uuid(n)));if(!n)return false;
  res.writeHead(200,{'content-type':req.url.startsWith('/backend-api/')?'application/json':'text/html;charset=utf-8','cache-control':'no-store'});
  if(req.url.startsWith('/backend-api/')){
    const complete=modes.get(n)==='complete',message=(id,role,parent)=>({id:uuid(id),author:{role},status:complete?'finished_successfully':'in_progress',end_turn:complete&&role==='assistant',
      recipient:'all',channel:'final',content:{content_type:'text',parts:['Synthetic answer']},metadata:{parent_id:parent?uuid(parent):null,turn_exchange_id:uuid(90),working_turn_id:uuid(90)}});
    res.end(JSON.stringify({conversation_id:uuid(n),current_node:uuid(1001),page_info:{end_cursor:uuid(1001),has_next_page:false},messages:[message(1,'user'),message(2,'user',1),message(1001,'assistant',2)]}));return true;
  }
  res.end(`<!doctype html><meta charset="utf-8"><div data-app-shell-active-page="true"><main data-app-shell-main-surface="browser">
  <div id="viewport" data-thread-frame-scrollbar style="height:280px;overflow:auto;overflow-anchor:none"><div style="height:1000px"></div>
  <div data-chatgpt-conversation-selection-target="${uuid(n)}"><div data-turn-key="${uuid(1)}"><div data-talvt-turn-state="in_progress" id="turn">
  <section><h4>You said:</h4><div class="group/user-message" data-chatgpt-search-message-ids="${uuid(1)}" data-chatgpt-search-unit-key="turn:0:user"><div class="w-full" data-content-search-unit-key="turn:0:user">Question</div></div></section>
  <section id="answer"><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Synthetic answer</div></section></div></div></div><div data-thread-scroll-footer></div></div>
  <div data-map-composer-conversation="${uuid(n)}"><form><textarea id="prompt-textarea"></textarea><button aria-label="Send message" type="submit">Send</button></form></div></main></div>
  <script>
  document.querySelector('form').onsubmit=e=>e.preventDefault();
  window.bottom=()=>{const scroll=document.getElementById('viewport');scroll.scrollTop=scroll.scrollHeight;};
  window.showPermission=()=>{document.getElementById('request')?.remove();answer.insertAdjacentHTML('beforeend','<section id="request"><button>Allow once</button><button>Deny</button></section>');turn.dataset.talvtTurnState='in_progress';bottom();};
  window.readSnapshot=()=>fetch('/backend-api/conversations/${uuid(n)}').then(r=>r.json()).then(()=>true);
  window.finish=()=>{document.getElementById('request')?.remove();turn.dataset.talvtTurnState='complete';answer.setAttribute('data-chatgpt-search-unit-key','turn:2:assistant');answer.setAttribute('data-content-search-unit-key','turn:2:assistant');answer.setAttribute('data-chatgpt-search-message-ids','${uuid(1001)}');bottom();return readSnapshot();};
  ${modes.get(n)==='permission'?'showPermission();':''}bottom();readSnapshot();
  </script>`);return true;
}
async function run({send,runtime,until,worker,origin,version,output}){
  const attach=async address=>{const t=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===address),Boolean,'page target');return runtime((await send('Target.attachToTarget',{targetId:t.targetId,flatten:true})).sessionId);};
  await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'}})`);
  await worker(`chrome.tabs.create({url:${JSON.stringify(origin+'/panel.html')},active:true})`);const panel=await attach(origin+'/panel.html');
  const checks=[];
  for(const n of [80,81,82]){
    await worker(`chrome.storage.local.set({sessionBookmarks:(()=>{const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:'${url(n)}',title:'Permission regression'});s.bookmarks[0].replyState={author:'user',phase:'complete',revision:20,observedAt:100,messageId:'${uid(2)}',userMessageId:'${uid(2)}',retiredMessageIds:['${mid(1)}','${uid(1)}']};return s;})()})`);
    let tab=await worker(`chrome.tabs.create({url:'${url(n)}',active:false})`),page=await attach(url(n));
    const health=()=>worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-refresh',action:'health'}).catch(()=>({}))`);
    const h=await until(health,v=>v?.documentId,'collector identity');
    const browserId=await worker(`chrome.scripting.executeScript({target:{tabId:${tab.id}},func:()=>location.href}).then(f=>f[0].documentId)`);
    await worker(`(async()=>{const {sessionBookmarks:s}=await chrome.storage.local.get('sessionBookmarks');const b=s.bookmarks[0];b.replyState.marker={schema:1,generation:20,approval:0,documentId:${JSON.stringify(h.documentId)},routeEpoch:1,sequence:1};b.activity={schema:1,phase:'running',instance:'permission-browser-${n}',revision:1,generation:1,approval:0,baseReplyRevision:20,source:{tabId:${tab.id},browserDocumentId:${JSON.stringify(browserId)},documentId:${JSON.stringify(h.documentId)},routeEpoch:1,sequence:2}};await chrome.storage.local.set({sessionBookmarks:s});})()`);
    await until(health,v=>v.activity?.instance==='permission-browser-'+n,'running activity loaded');
    modes.set(n,'permission');
    if(n===80)await page('showPermission()');
    if(n===81){await worker(`chrome.tabs.reload(${tab.id})`);await until(health,v=>v.documentId!==h.documentId,'new collector after reload');}
    if(n===82){await worker(`chrome.tabs.remove(${tab.id})`);tab=await worker(`chrome.tabs.create({url:'${url(n)}',active:false})`);page=await attach(url(n));}
    const read=()=>worker(`repository.dispatch('load').then(s=>s.state.bookmarks[0])`);
    const marker=()=>panel(`document.querySelector('[data-bookmark-id="chatgpt:${uuid(n)}"] .reply-marker')?.textContent||null`);
    try{await until(marker,m=>m==='?','green permission marker',10000);}
    catch(error){await require('node:fs/promises').writeFile(require('node:path').join(output,'permission-debug.json'),JSON.stringify({n,health:await health(),bookmark:await read(),
      diagnostic:await worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-diagnostics',action:'read'})`),
      dom:await worker(`chrome.scripting.executeScript({target:{tabId:${tab.id}},func:()=>{const D=BookmarkChatDOM,c=D.composerActivity(document,D.messages(document)),s=document.querySelector('[data-thread-frame-scrollbar]');return {reply:D.reply(document),scope:D.conversationEvidence(document),control:c&&{permission:c.permission,permissionTurn:c.permissionTurn,conversationId:c.conversationId},scroll:{top:s.scrollTop,height:s.scrollHeight,client:s.clientHeight}}}})`)},null,2));throw error;}
    const accepted=await read();assert.equal(accepted.replyState.userMessageId,uid(2));assert.equal(accepted.activity.phase,'awaiting_permission');
    assert.ok(accepted.activity.permissionMessageId);checks.push(['current hidden page','reloaded hidden page','closed source reopened in background'][n-80]+': green');
    if(n===80){
      await page("document.getElementById('request').remove()");await until(marker,m=>m===null,'resolved permission clears');
      await page('showPermission()');await until(marker,m=>m==='?','next permission');
      assert.notEqual((await read()).activity.permissionToken,accepted.activity.permissionToken);checks.push('resolution and second request');
    }
    modes.set(n,'complete');await page('finish()');
    try{await until(marker,m=>m==='!','verified supplemental final',10000);}
    catch(error){await require('node:fs/promises').writeFile(require('node:path').join(output,'completion-debug.json'),JSON.stringify({n,health:await health(),bookmark:await read(),
      diagnostic:await worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-diagnostics',action:'read'})`),
      snapshot:await page(`globalThis.__workbenchExecutionSnapshot.read('chatgpt:${uuid(n)}')`)},null,2));throw error;}
    assert.equal((await read()).replyState.messageId,uuid(1001));checks.push('verified final after permission '+n);
    await worker(`chrome.tabs.remove(${tab.id})`);
  }
  return {version,checks};
}
module.exports={serve,run};
