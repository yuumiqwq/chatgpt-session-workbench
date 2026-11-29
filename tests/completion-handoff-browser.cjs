'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc';
const url='https://chatgpt.com/c/'+uuid(44),id='chatgpt:'+uuid(44),mid=n=>'work-'+uuid(n)+'-assistant';
let servedHead=1;
const turn=n=>`<div data-turn-key="${uuid(n)}"><div data-talvt-turn-state="complete"><section><h4>You said:</h4><div class="w-full" data-content-search-unit-key="${n}:user">Synthetic prompt ${n}</div></section><section><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Completed response ${n}</div></section></div></div>`;
function serve(req,res){
 if(!req.url.startsWith('/c/'+uuid(44)))return false;
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 res.end('<!doctype html><style>body{min-height:1600px}form{position:fixed;bottom:20px}</style><main>'+Array.from({length:servedHead},(_,i)=>turn(i+1)).join('')+'</main><form><textarea id="prompt-textarea"></textarea></form>');return true;
}
async function run({send,runtime,until,worker,origin,output,version}){
 const checks=[];
 await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:(()=>{const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:'${url}',title:'Completion handoff'});s.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:'${mid(1)}',userMessageId:'work-${uuid(1)}-user',revision:18,observedAt:100};return s;})()})`);
 await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:false})`);
 const panelTarget=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
 const panel=runtime((await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId);
 const tab=await worker(`chrome.tabs.create({url:'${url}',active:true})`);
 const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url),Boolean,'page');
 const pageSession=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId,page=runtime(pageSession);
 const read=()=>worker(`repository.dispatch('load').then(s=>s.state.bookmarks.find(b=>b.id==='${id}'))`);
 const view=()=>panel(`(()=>{const m=document.querySelector('[data-bookmark-id="${id}"] .reply-marker');return {text:m?.textContent||null,color:m?getComputedStyle(m).color:null}})()`);
 const health=()=>worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-refresh',action:'health'}).catch(()=>({}))`);
 await until(health,h=>h.currentValid,'initial history');
 await until(view,v=>v.text==='!','initial marker');
 let previous;
 for(let n=2;n<=4;n++){
  await page(`document.querySelector('form').insertAdjacentHTML('beforeend','<button type="button" aria-label="停止">Stop</button>')`);
  const started=await until(read,b=>b.activity?.phase==='running'&&!b.activity.messageId,'unbound execution');
  assert.notEqual(started.activity.instance,previous);
  await page(`document.querySelector('main').insertAdjacentHTML('beforeend',${JSON.stringify(turn(n))})`);
  const bound=await until(read,b=>b.replyState.messageId===mid(n)&&b.activity?.messageId===mid(n),'bound completion');
  assert.equal(bound.activity.instance,started.activity.instance);assert.equal(bound.activity.phase,'running');
  assert.equal((await view()).text,null,'mounted Stop still hides red');servedHead=n;
  if(n===4)await worker(`chrome.tabs.reload(${tab.id})`);
  else await page(`document.querySelector('form button').remove()`);
  const ended=await until(read,b=>b.activity?.phase==='complete','completed execution');
  assert.equal(ended.activity.instance,started.activity.instance);
  await until(health,h=>h.currentValid&&h.confirmationBasis==='activity','confirmed activity');
  const marker=await until(view,v=>v.text==='!','red marker');assert.equal(marker.color,'rgb(201, 44, 44)');
  checks.push(n===4?'same-tab document reload finishes the bound execution':'immediate completed successor '+n+' retains its execution through late Stop removal');previous=ended.activity.instance;
 }
 const completed=await read();
 const orphan={schema:1,phase:'unresolved',instance:'departed:2:execution:7',revision:2,generation:1,approval:0,baseReplyRevision:completed.replyState.revision,
  source:{tabId:tab.id,documentId:'departed',browserDocumentId:'departed-browser',routeEpoch:2,sequence:16}};
 async function strand(){
  await worker(`(async()=>{const s=(await repository.dispatch('load')).state;s.bookmarks.find(b=>b.id==='${id}').activity=${JSON.stringify(orphan)};await chrome.storage.local.set({sessionBookmarks:s});await chrome.tabs.reload(${tab.id});})()`);
  await until(health,h=>h.activity?.instance===orphan.instance&&h.activityProof?.complete&&!h.pending,'reloaded orphan');
  await until(view,v=>v.text===null,'orphan hides marker');
 }
 for(const changePair of [false,true]){
  await strand();const before=await read(),historyCount=await worker(`chrome.storage.local.get('sessionBookmarksSelections').then(s=>(s.sessionBookmarksSelections||[]).length)`);
  await worker(`(()=>{globalThis.originalSelectionSend||=chrome.tabs.sendMessage.bind(chrome.tabs);globalThis.selectionPrepares=0;globalThis.selectionGate=null;chrome.tabs.sendMessage=async(...args)=>{const r=await originalSelectionSend(...args);if(args[1]?.action==='selection-prepare'&&++selectionPrepares===1)await new Promise(resolve=>{selectionGate=resolve});return r;};})()`);
  await panel(`document.querySelector('[data-bookmark-id="${id}"] .bookmark-link').click()`);
  await until(()=>worker('typeof selectionGate'),v=>v==='function','selection prepared');
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:120,y:120,deltaX:0,deltaY:30},pageSession);
  if(changePair)await page(`document.querySelector('main').innerHTML=${JSON.stringify(turn(5))}`);
  await worker('selectionGate();selectionGate=null');
  if(changePair){
   await until(()=>worker(`bookmarkOpen.snapshot('${id}')`),s=>s.events.at(-1)?.stage==='deferred','different pair rejected');
   assert.deepEqual((await read()).activity,before.activity);
   assert.equal((await read()).replyState.revision,before.replyState.revision);
   assert.equal(await worker(`chrome.storage.local.get('sessionBookmarksSelections').then(s=>(s.sessionBookmarksSelections||[]).length)`),historyCount);
   checks.push('interaction retry retains old state when the selected pair changes');
  }else{
   await until(read,b=>!b.activity&&b.replyState.revision===before.replyState.revision+1,'orphan recovered');
   await until(view,v=>v.text==='!','red after wheel retry');
   assert.equal(await worker('selectionPrepares'),2);
   assert.equal(await worker(`chrome.storage.local.get('sessionBookmarksSelections').then(s=>(s.sessionBookmarksSelections||[]).length)`),historyCount+1);
   assert.ok((await worker(`bookmarkOpen.snapshot('${id}')`)).events.some(e=>e.stage==='retrying'));
   checks.push('trusted mouse wheel invalidates one transaction and bookmark recovery revalidates the same reply');
  }
  await worker('chrome.tabs.sendMessage=originalSelectionSend');
  orphan.baseReplyRevision=(await read()).replyState.revision;
 }
 const report={passed:true,version,extensionVersion:await worker('chrome.runtime.getManifest().version'),checks,scope:'isolated headless Edge, synthetic Work DOM, real MV3 storage and trusted wheel input'};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
