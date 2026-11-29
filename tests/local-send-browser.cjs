'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc';
const url='https://chatgpt.com/c/'+uuid(47),id='chatgpt:'+uuid(47),mid=n=>'work-'+uuid(n)+'-assistant';
const turn=(n,{phase='complete',user=true,assistant=true,text='new local question'}={})=>`<div data-turn-key="${uuid(n)}"><div data-talvt-turn-state="${phase}">${user?'<section><h4>You said:</h4><div class="w-full" data-content-search-unit-key="'+n+':user">'+text+'</div></section>':''}${assistant?'<section><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Synthetic response '+n+'</div></section>':''}</div></div>`;
function serve(req,res){
 if(!req.url.startsWith('/c/'+uuid(47)))return false;
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 res.end('<!doctype html><main>'+turn(1)+'</main><form><textarea id="prompt-textarea"></textarea><button aria-label="发送消息" type="submit">Send</button></form>');return true;
}
async function run({send,runtime,until,worker,origin,output,version}){
 const checks=[];
 await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:(()=>{const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:'${url}',title:'Local send lifecycle'});s.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:'${mid(1)}',userMessageId:'work-${uuid(1)}-user',revision:42,observedAt:100};return s;})()})`);
 await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:false})`);
 const panelTarget=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
 const panel=runtime((await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId);
 const tab=await worker(`chrome.tabs.create({url:'${url}',active:true})`);
 const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url),Boolean,'page');
 const session=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId,page=runtime(session);
 const read=()=>worker(`repository.dispatch('load').then(s=>s.state.bookmarks.find(b=>b.id==='${id}'))`);
 const health=()=>worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-refresh',action:'health'}).catch(()=>({}))`);
 const diagnostic=()=>worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-diagnostics',action:'read'})`);
 const view=()=>panel(`(()=>{const m=document.querySelector('[data-bookmark-id="${id}"] .reply-marker');return {text:m?.textContent||null,color:m?getComputedStyle(m).color:null}})()`);
 await until(health,h=>h.currentValid,'initial receipt');
 await page(`document.querySelector('form').addEventListener('submit',event=>{event.preventDefault();document.querySelector('textarea').value='';document.querySelector('main').insertAdjacentHTML('beforeend',${JSON.stringify(turn(3,{assistant:false,phase:'in_progress'}))});setTimeout(()=>{document.querySelector('main').insertAdjacentHTML('beforeend',${JSON.stringify(turn(2))});document.querySelector('form').insertAdjacentHTML('beforeend','<button type="button" aria-label="停止">Stop</button>')},0)},{once:true});document.querySelector('textarea').value='new local question';document.querySelector('textarea').focus()`);
 await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13},session);
 await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13},session);
 // A textarea does not submit natively on Enter; the site's handler completes the same transaction.
 await page(`document.querySelector('form').requestSubmit(document.querySelector('button[type="submit"]'))`);
 await until(read,b=>b.replyState.userMessageId==='work-'+uuid(3)+'-user','new committed user');
 await until(view,v=>v.text===null,'send removes old red marker');
 assert.equal((await diagnostic()).collection.localSend.userMessageId,'work-'+uuid(3)+'-user');
 checks.push('real Enter capture and submit preserve the new user across a sub-100ms retained history commit');
 await page(`document.querySelector('main').innerHTML=${JSON.stringify(turn(3,{phase:'in_progress',user:false}))}`);
 await until(read,b=>b.activity?.messageId===mid(3)&&b.activity.phase==='running','correct execution identity after virtualization');
 assert.notEqual((await read()).replyState.messageId,mid(2));
 checks.push('virtualized user retains its ancestry and the execution binds to the actual new assistant');
 await page(`document.querySelector('[aria-label="停止"]').remove();document.querySelector('[data-talvt-turn-state]').setAttribute('data-talvt-turn-state','complete')`);
 await until(read,b=>b.replyState.messageId===mid(3)&&b.replyState.phase==='complete','saved new completion');
 assert.equal((await until(view,v=>v.text==='!','actual red marker')).color,'rgb(201, 44, 44)');
 await until(health,h=>h.currentValid,'completion receipt');
 checks.push('completion restores the production panel red marker and valid receiver receipt without a bookmark click');
 await page(`document.querySelector('main').insertAdjacentHTML('beforeend',${JSON.stringify(turn(2))})`);
 await until(diagnostic,d=>d.collection.snapshotReason==='known-user-replay','old history replay rejected');
 assert.equal((await read()).replyState.messageId,mid(3));
 checks.push('retained history remains rejected after the send finishes');
 await page(`document.querySelector('main').innerHTML=${JSON.stringify(turn(3))};document.querySelector('textarea').value='permission question';document.querySelector('form').addEventListener('submit',event=>{event.preventDefault();document.querySelector('textarea').value='';document.querySelector('main').insertAdjacentHTML('beforeend',${JSON.stringify(turn(4,{phase:'in_progress',text:'permission question'}))});document.querySelector('[data-turn-key="${uuid(4)}"] [data-talvt-turn-state]').insertAdjacentHTML('beforeend','<section id="permission"><button>Allow once</button><button>Deny</button></section>');document.querySelector('main').insertAdjacentHTML('beforeend',${JSON.stringify(turn(2))})},{once:true});document.querySelector('button[type="submit"]').click()`);
 assert.equal((await until(view,v=>v.text==='?','permission marker')).color,'rgb(39, 128, 69)');
 await page(`document.querySelector('#permission').remove();document.querySelector('[data-turn-key="${uuid(4)}"] [data-talvt-turn-state]').setAttribute('data-talvt-turn-state','complete')`);
 assert.equal((await until(view,v=>v.text==='!','completion after permission')).color,'rgb(201, 44, 44)');
 assert.equal((await read()).replyState.messageId,mid(4));
 checks.push('a second send keeps the green permission marker and subsequent red completion with retained history');
 const report={passed:true,version,extensionVersion:await worker('chrome.runtime.getManifest().version'),checks,scope:'isolated headless Edge, synthetic Work page, real MutationObserver, production MV3 storage and panel'};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
