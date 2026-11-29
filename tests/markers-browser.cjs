'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid=n=>`${String(n).padStart(8,'0')}-abcd-4000-8000-123456789abc`;
const url=`https://chatgpt.com/c/${uuid(75)}`,id='chatgpt:'+uuid(75);
function serve(req,res){
 if(req.url!==`/c/${uuid(75)}`)return false;
 res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
 res.end(`<!doctype html><meta charset="utf-8"><title>Local marker fixture</title><main></main><form><textarea id="prompt-textarea"></textarea><button type="button" data-testid="send-button">Send</button></form><script>
 window.turn=(n,phase='in_progress',user=false)=>{
  document.querySelector('main').innerHTML='<div data-turn-key="'+String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc"><div data-talvt-turn-state="'+phase+'">'+
  (user?'<h4>You said:</h4><div class="w-full" data-content-search-unit-key="user">PRIVATE USER</div>':'')+
  '<div style="display:contents"><span hidden data-chatgpt-agent-turn-start></span><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>PRIVATE ANSWER</div></div></div></div>';
 };
 window.permission=()=>{
  const card=document.createElement('section');card.id='permission';card.innerHTML='<p>允许 ChatGPT 使用 ROG Workbench 吗？</p><p>ChatGPT 将调用 ROG Workbench 的 List Work 工具。</p>';
  for(const label of ['始终允许','拒绝<kbd>Esc</kbd>','允许一次<kbd>↵</kbd>']){
   let p=card;for(let i=0;i<6;i++){const d=document.createElement('div');p.append(d);p=d;}
   const b=document.createElement('button');b.innerHTML=label;p.append(b);
  }
  card.insertAdjacentHTML('beforeend','<button aria-label="更多权限选项" aria-haspopup="menu">⌄</button><button aria-label="Other option">Extra</button>');
  document.querySelector('[data-turn-key]').append(card);
 };turn(2);permission();</script>`);
 return true;
}
async function run({send,runtime,until,worker,origin,output,version}){
 const before=await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))');
 await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},
  sessionBookmarks:(()=>{const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:${JSON.stringify(url)},title:'Local marker fixture'});
   s.bookmarks[0].replyState={author:'assistant',phase:'unknown',revision:4,observedAt:100,messageId:'work-${uuid(2)}-assistant',userMessageId:'work-${uuid(2)}-user'};return s;})(),
  sessionBookmarksRefresh:{schema:1,status:'complete',startedAt:100,completedAt:200,details:[{id:${JSON.stringify(id)},kind:'chatgpt',result:'skipped',reason:'no-data'}]}})`);
 const tab=await worker(`chrome.tabs.create({url:${JSON.stringify(url)},active:false})`);
 const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url),Boolean,'local marker page');
 const pageSession=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId,page=runtime(pageSession);
 const read=()=>worker("chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks[0].replyState)");
 await until(read,s=>s?.phase==='awaiting_permission','first loaded virtualized permission');
 await worker(`chrome.tabs.update(${tab.id},{active:true})`);
 const panelTarget=await send('Target.createTarget',{url:`${origin}/panel.html`});
 const panelSession=(await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId,panel=runtime(panelSession);
 await until(()=>panel("document.querySelector('.permission-marker')?.textContent"),v=>v==='?','green permission marker');
 const phases=[];
 async function state(phase,marker){
  const saved=await until(read,s=>s.phase===phase,phase);
  await until(()=>panel("document.querySelector('.reply-marker')?.textContent||null"),v=>v===marker,'visible '+phase);
  phases.push({phase,marker,saved});
 }
 await state('awaiting_permission','?');
 const png=await send('Page.captureScreenshot',{format:'png'},panelSession);
 await fs.writeFile(path.join(output,'green-panel.png'),Buffer.from(png.data,'base64'));
 await send('Page.bringToFront',{},panelSession);
 await panel("document.querySelector('#settings-toggle').click();globalThis.clipMarker={};const original=navigator.clipboard.write.bind(navigator.clipboard);navigator.clipboard.write=items=>{clipMarker.activeAtStart=navigator.userActivation.isActive;return original(items).then(()=>clipMarker.ok=true,e=>{clipMarker.error=e.name;throw e})}");
 await send('Browser.grantPermissions',{origin,permissions:['clipboardReadWrite']});
 async function copy(){
  await panel('globalThis.clipMarker={}');
  const point=await panel("(()=>{const r=document.querySelector('#copy-diagnostics').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
  await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point},panelSession);
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point},panelSession);
  const clipboard=await until(()=>panel('clipMarker'),v=>v.ok||v.error,'actual copy click');assert.equal(clipboard.ok,true);assert.equal(clipboard.activeAtStart,true);
  return JSON.parse(await panel('navigator.clipboard.readText()'));
 }
 const initialReport=await copy();assert.equal(initialReport.type,'marker-state');assert.equal(initialReport.tabs[0].evidence.permission.state,'present');
 assert.equal(initialReport.tabs[0].collection.decision.status,'accepted');assert.equal(initialReport.panel.rows[0].actual,'green');
 assert.equal(initialReport.panel.rows[0].markerVisible,true);assert.equal(initialReport.refreshIncident.stale,true);
 assert.ok(initialReport.tabs[0].sampledAt<=initialReport.panel.sampledAt);assert.doesNotMatch(JSON.stringify(initialReport),/PRIVATE|List Work|ROG Workbench/);
 await fs.writeFile(path.join(output,'copied-marker-report.json'),JSON.stringify(initialReport,null,2));
 // A modal hides its backdrop from accessibility; aria-hidden alone is not visual hiding.
 await panel("document.querySelector('.permission-marker').setAttribute('aria-hidden','true')");
 assert.equal((await copy()).panel.rows[0].actual,'green');
 for(const selector of ['.permission-marker','.source-icon'])for(const property of ['display','visibility']){
  await panel(`document.querySelector(${JSON.stringify(selector)}).style.${property}=${JSON.stringify(property==='display'?'none':'hidden')}`);
  const row=(await copy()).panel.rows[0];assert.equal(row.markerPresent,true);assert.equal(row.markerVisible,false);assert.equal(row.matches,false);
  await panel(`document.querySelector(${JSON.stringify(selector)}).style.${property}=''`);
 }
 await page("document.querySelectorAll('#permission button').forEach(b=>b.disabled=true)");await state('generating',null);
 let report=await copy();assert.equal(report.tabs[0].tail.phase,'generating');assert.equal(report.panel.rows[0].actual,'none');
 await page("document.querySelector('#permission').remove();document.querySelector('[data-talvt-turn-state]').dataset.talvtTurnState='complete'");
 await state('complete','!');report=await copy();assert.equal(report.panel.rows[0].actual,'red');
 await page("setTimeout(()=>{const n=document.createElement('div');n.id='stream';n.dataset.isStreaming='true';n.textContent='PRIVATE STREAM';document.querySelector('[data-talvt-turn-state]').append(n)},150)");
 await state('generating',null);await page("document.querySelector('#stream').remove()");await state('complete','!');
 await page("turn(3);permission()");await state('awaiting_permission','?');
 await page("document.querySelector('#permission').remove();document.querySelector('[data-talvt-turn-state]').dataset.talvtTurnState='pending'");
 await state('unknown',null);
 await page("document.querySelector('[data-talvt-turn-state]').dataset.talvtTurnState='complete'");await state('complete','!');
 // A current hydrated user clears the marker through the regular collector, without a reload.
 await page("document.querySelector('textarea').value='PRIVATE USER';document.querySelector('[data-testid=send-button]').click();turn(4,'in_progress',true);document.querySelector('[data-chatgpt-agent-turn-start]').parentElement.remove()");
 await until(read,s=>s.author==='user','user clears marker');await until(()=>panel("document.querySelector('.reply-marker')?.textContent||null"),v=>v===null,'no user marker');
 report=await copy();assert.equal(report.panel.rows[0].actual,'none');assert.ok(report.tabs[0].collection.history.length<=16);
 await send('Browser.resetPermissions');await send('Target.closeTarget',{targetId:panelTarget.targetId});await worker(`chrome.tabs.remove(${tab.id})`);
 const after=await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))');assert.deepEqual(after,before);
 const result={passed:true,browser:version.product,mode:'isolated headless Edge / real MV3 / local equivalent DOM; no user sessions or approval clicks',phases,
  clipboard:true,cssVisibility:true,oldRefreshAuxiliary:true,ownedTabsClosed:true,before,after};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));return result;
}
module.exports={serve,run};
if(require.main===module){process.env.WORKBENCH_MARKERS='1';require('./session-refresh-mv3.cjs');}
