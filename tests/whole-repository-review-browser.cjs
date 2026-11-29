'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc';
const url='https://chatgpt.com/c/'+uuid(46),id='chatgpt:'+uuid(46),mid=n=>'work-'+uuid(n)+'-assistant';
const turn=`<div data-turn-key="${uuid(95)}"><div data-talvt-turn-state="complete"><section><h4>You said:</h4><div class="w-full" data-content-search-unit-key="95:user">Synthetic prompt</div></section><section><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Completed response</div></section></div></div>`;
function serve(req,res){
 if(!req.url.startsWith('/c/'+uuid(46)))return false;
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 res.end('<!doctype html><main>'+turn+'</main><form><textarea id="prompt-textarea"></textarea></form>');return true;
}
async function run({send,runtime,until,worker,origin,output,version}){
 const checks=[];
 await worker(`(async()=>{let s=BookmarkModel.createCategory(BookmarkModel.emptyState(),{id:'a',name:'Existing category'});s=BookmarkModel.createCategory(s,{id:'b',name:'Same category'});s=BookmarkModel.addBookmark(s,{url:'${url}',title:'Cross-window recovery'});s.bookmarks[0].replyState={author:'assistant',phase:'generating',messageId:'${mid(80)}',userMessageId:'work-${uuid(80)}-user',revision:7,observedAt:100};await chrome.storage.local.set({sessionBookmarks:s,sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'}})})()`);
 const panelTab=await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:true})`);
 const panelTarget=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
 const panel=runtime((await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId);
 const destination=await worker(`chrome.windows.create({url:'${url}',focused:false,type:'normal'})`),tab=destination.tabs[0];
 const read=()=>worker(`repository.dispatch('load').then(s=>s.state.bookmarks.find(b=>b.id==='${id}'))`);
 const health=()=>worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-refresh',action:'health',verifyActivity:true}).catch(()=>({}))`);
 const view=()=>panel(`(()=>{const m=document.querySelector('[data-bookmark-id="${id}"] .reply-marker');return {text:m?.textContent||null,color:m?getComputedStyle(m).color:null}})()`);
 const click=async()=>{
  await worker(`chrome.windows.update(${panelTab.windowId},{focused:true})`);
  await until(()=>worker(`chrome.windows.get(${panelTab.windowId})`),w=>w.focused,'source window focused');
  await panel(`document.querySelector('[data-bookmark-id="${id}"] .bookmark-link').click()`);
 };
 await until(health,h=>h.storedRevision===7&&h.activityProof?.head===mid(95),'destination collector');
 await click();
 await until(read,b=>b.replyState.revision===8&&b.replyState.messageId===mid(95),'cross-window recovery');
 assert.equal((await worker(`chrome.tabs.get(${tab.id})`)).windowId,destination.id);
 assert.equal((await worker(`chrome.windows.get(${destination.id})`)).focused,true);
 assert.equal(await worker(`chrome.tabs.query({}).then(t=>t.filter(t=>(t.pendingUrl||t.url)==='${url}').length)`),1);
 assert.equal((await until(view,v=>v.text==='!','cross-window red marker')).color,'rgb(201, 44, 44)');
 checks.push('a bookmark click in one real window recovers the existing conversation in another without duplicate tabs');

 await worker(`(async()=>{const s=(await repository.dispatch('load')).state;s.bookmarks[0].replyState={author:'assistant',phase:'generating',messageId:'${mid(80)}',userMessageId:'work-${uuid(80)}-user',revision:7,observedAt:100};await repository.dispatch('restore',s)})()`);
 await until(health,h=>h.storedRevision===7&&h.activityProof?.head===mid(95),'reset destination collector');
 const moved=await worker(`chrome.windows.create({url:'about:blank',focused:false,type:'normal'})`);
 await worker(`(()=>{globalThis.reviewOriginalUpdate=chrome.tabs.update.bind(chrome.tabs);globalThis.reviewMoved=false;chrome.tabs.update=async(tabId,values)=>{if(tabId===${tab.id}&&values.active&&!reviewMoved){reviewMoved=true;await chrome.tabs.move(tabId,{windowId:${moved.id},index:-1})}return reviewOriginalUpdate(tabId,values)}})()`);
 try{await click();await until(read,b=>b.replyState.revision===8&&b.replyState.messageId===mid(95),'recovery after real window move');}
 finally{await worker('chrome.tabs.update=reviewOriginalUpdate');}
 assert.equal((await worker(`chrome.windows.get(${moved.id})`)).focused,true);
 assert.equal((await worker(`chrome.tabs.get(${tab.id})`)).windowId,moved.id);
 checks.push('a real tab move during activation focuses and verifies the new destination window');

 // Reconstruct the new incident: history already matches the completed DOM,
 // while an unbound unresolved activity still suppresses the visible marker.
 await worker(`(async()=>{const s=(await repository.dispatch('load')).state;s.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:'${mid(95)}',userMessageId:'work-${uuid(95)}-user',revision:36,observedAt:100};await repository.dispatch('restore',s)})()`);
 await until(health,h=>h.storedRevision===36&&h.currentValid,'matching completed history');
 await worker(`(async()=>{const h=await chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-refresh',action:'health'});const frame=(await chrome.scripting.executeScript({target:{tabId:${tab.id},frameIds:[0]},func:()=>location.href}))[0];const s=(await repository.dispatch('load')).state;s.bookmarks[0].activity={schema:1,phase:'unresolved',instance:h.documentId+':'+h.routeEpoch+':execution:7',revision:2,generation:1,approval:0,baseReplyRevision:36,source:{tabId:${tab.id},browserDocumentId:frame.documentId,documentId:h.documentId,routeEpoch:h.routeEpoch,sequence:31}};await chrome.storage.local.set({sessionBookmarks:s})})()`);
 await until(health,h=>!h.currentValid&&h.activity?.phase==='unresolved','incident activity suppresses health');
 await until(view,v=>v.text===null,'incident marker absent');await click();
 await until(read,b=>b.replyState.revision===37&&!b.activity,'incident explicit confirmation');
 await until(health,h=>h.currentValid&&!h.activity,'incident collector recovered');
 assert.equal((await until(view,v=>v.text==='!','incident red marker restored')).color,'rgb(201, 44, 44)');
 assert.equal(await worker(`chrome.storage.local.get('sessionBookmarksSelections').then(s=>s.sessionBookmarksSelections.at(-1).previousActivity.revision)`),2);
 checks.push('r36 matching complete history with current-document unbound unresolved activity recovers to r37, healthy collection and red CSS');

 for(const [index,mode] of ['id-collision','same-name','deleted-category'].entries()){
  const n=51+index,title='Removed '+mode,category=mode==='same-name'?'Same category':'Imported '+mode;
  const result=await worker(`(async()=>{let incoming=BookmarkModel.createCategory(BookmarkModel.emptyState(),{id:'a',name:${JSON.stringify(category)}});incoming=BookmarkModel.addBookmark(incoming,{url:'https://chatgpt.com/c/${uuid(n)}',title:${JSON.stringify(title)},categoryId:'a'});incoming=BookmarkModel.removeBookmark(incoming,incoming.bookmarks[0].id);${mode==='deleted-category'?'incoming.categories=[];':''}const first=await repository.dispatch('import',incoming);const before=(await repository.dispatch('archive-load')).archive;await repository.dispatch('import',incoming);return {state:first.state,before,after:(await repository.dispatch('archive-load')).archive}})()`);
  assert.deepEqual(result.after,result.before);
  const expected=mode==='deleted-category'?null:result.state.categories.find(c=>c.name===category).id,entry=result.after.find(a=>a.title===title);
  assert.equal(entry.categoryId,expected);
  await panel(`document.querySelector('#filter-removed').click()`);
  await until(()=>panel(`!!document.querySelector('[data-archive-id="${entry.id}"]')`),Boolean,'imported archive row');
  await panel(`document.querySelector('[data-focus-key="archive-edit:${entry.id}"]').click()`);
  await until(()=>panel(`document.querySelector('#editor').open`),Boolean,'archive editor');
  assert.equal(await panel(`document.querySelector('#editor-category').value`),expected||'');
  await panel(`document.querySelector('#delete-button').click()`);
  const restored=await until(()=>worker(`repository.dispatch('load').then(s=>s.state.bookmarks.find(b=>b.url==='https://chatgpt.com/c/${uuid(n)}'))`),Boolean,'archive restored');
  assert.equal(restored.categoryId,expected);
  await until(()=>panel(`!!document.querySelector('[data-bookmark-id="${restored.id}"]')`),Boolean,'restored item in selected category');
  checks.push('real archive editor and restore preserve the mapped category: '+mode);
 }
 const report={passed:true,version,extensionVersion:await worker('chrome.runtime.getManifest().version'),checks,scope:'isolated headless Edge, multiple real windows, production MV3, synthetic conversation DOM and backups'};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
