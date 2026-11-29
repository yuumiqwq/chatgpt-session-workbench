'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid=n=>`${String(n).padStart(8,'0')}-abcd-4000-8000-123456789abc`;
const url=`https://chatgpt.com/c/${uuid(75)}`,id='chatgpt:'+uuid(75);
const serve=require('./markers-browser.cjs').serve;
async function run({send,runtime,until,worker,origin,output,version}){
 const idleMs=Number(process.env.WORKBENCH_IDLE_MS || 0);
 assert.ok(Number.isSafeInteger(idleMs)&&idleMs>=0&&idleMs<=3600000,'WORKBENCH_IDLE_MS must be 0..3600000');
 let idleActualMs=0,idleCircleCount=0,idleMarkerChanges=[];
 const started=Date.now(),baseline=process.env.WORKBENCH_BASELINE==='1',checks=[],phases=[];
 const check=(name,actual,expected)=>{checks.push({name,actual,expected,passed:JSON.stringify(actual)===JSON.stringify(expected)});};
 await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarksSelectedCategory:'all',sessionBookmarks:BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:${JSON.stringify(url)},title:'Hidden quiet recheck'})})`);
 await worker(`globalThis.quietTrace={reloads:[],activations:[],scans:[]};chrome.tabs.onActivated.addListener(e=>quietTrace.activations.push(e));
 const originalReload=chrome.tabs.reload.bind(chrome.tabs);chrome.tabs.reload=(...args)=>{quietTrace.reloads.push(args);return originalReload(...args);};`);
 const tab=await worker(`chrome.tabs.create({url:${JSON.stringify(url)},active:false})`);
 const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url),Boolean,'hidden page');
 const pageSession=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId,page=runtime(pageSession);
 const panelTab=await worker(`chrome.tabs.create({url:${JSON.stringify(origin+'/panel.html')},active:true})`);
 const panelTarget=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel page');
 const panel=runtime((await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId);
 await until(()=>page('document.hidden'),v=>v===true,'hidden state');
 const documentBefore=await page('({timeOrigin:performance.timeOrigin,url:location.href,hidden:document.hidden})');
 const saved=()=>worker(`chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks.find(b=>b.id===${JSON.stringify(id)})?.replyState)`);
 const visual=()=>panel(`(()=>{const r=document.querySelector('[data-bookmark-id="${id}"]');return {marker:r?.querySelector('.reply-marker')?.textContent||null,circle:!!r?.querySelector('.receiver-unavailable')}})()`);
 async function state(phase,marker){const at=Date.now();await until(saved,s=>s?.phase===phase,'saved '+phase);await until(visual,v=>v.marker===marker&&!v.circle,'visible '+phase);assert.equal(await page('document.hidden'),true);phases.push({phase,marker,hidden:true,elapsedMs:Date.now()-at});console.log('phase '+phase+' '+(Date.now()-at)+'ms');}
 await state('awaiting_permission','?');
 await page(`document.querySelectorAll('#permission button').forEach(b=>b.disabled=true)`);await state('generating',null);
 await page(`document.querySelector('#permission').remove();document.querySelector('[data-talvt-turn-state]').dataset.talvtTurnState='complete'`);await state('complete','!');
 if(idleMs){
  await panel(`globalThis.idleWatch={circleCount:0,markerChanges:[],last:'!'};
   globalThis.idleObserver=new MutationObserver(records=>{
    const row=document.querySelector('[data-bookmark-id="${id}"]');
    const appeared=records.some(r=>[...r.addedNodes].some(n=>n.nodeType===1&&
      (n.matches?.('.receiver-unavailable')||n.querySelector?.('.receiver-unavailable'))));
    if(appeared||row?.querySelector('.receiver-unavailable'))idleWatch.circleCount++;
    const marker=row?.querySelector('.reply-marker')?.textContent||null;
    if(marker!==idleWatch.last){idleWatch.markerChanges.push({at:Date.now(),marker});idleWatch.last=marker;}
   });idleObserver.observe(document.querySelector('#bookmark-list'),{subtree:true,childList:true,characterData:true});true`);
  const idleStarted=Date.now();
  while(Date.now()-idleStarted<idleMs){await new Promise(r=>setTimeout(r,Math.min(30000,idleMs-(Date.now()-idleStarted))));console.log('idle '+(Date.now()-idleStarted)+'/'+idleMs+'ms');}
  idleActualMs=Date.now()-idleStarted;
  const observed=await panel('idleObserver.disconnect();idleWatch');idleCircleCount=observed.circleCount;idleMarkerChanges=observed.markerChanges;
  check('idle-stays-hidden',await page('document.hidden'),true);check('idle-final-marker',await visual(),{marker:'!',circle:false});
  check('idle-no-circle',idleCircleCount,0);check('idle-marker-unchanged',idleMarkerChanges,[]);
 }
 // Normal background DOM events, no tab activation and no manually triggered receiver scan.
 await page(`setTimeout(()=>{const n=document.createElement('div');n.id='stream';n.dataset.isStreaming='true';document.querySelector('[data-talvt-turn-state]').append(n)},120)`);await state('generating',null);
 await page(`document.querySelector('#stream').remove()`);await state('complete','!');
 await page(`turn(3);permission()`);await state('awaiting_permission','?');
 await page(`document.querySelectorAll('#permission button').forEach(b=>b.disabled=true)`);await state('generating',null);
 await page(`document.querySelector('#permission').remove();document.querySelector('[data-talvt-turn-state]').dataset.talvtTurnState='complete'`);await state('complete','!');
 // Force a routine age-based recheck using actual content packets, holding only transport delivery.
 await worker(`globalThis.quietSend=chrome.tabs.sendMessage.bind(chrome.tabs);globalThis.releaseQuiet=null;globalThis.quietMode='age';
 chrome.tabs.sendMessage=async(t,m,o)=>{if(t!==${tab.id}||m.channel!=='session-bookmarks-refresh')return quietSend(t,m,o);
 const r=await quietSend(t,m,o);quietTrace.scans.push({action:m.action,at:Date.now()});
 if(quietMode==='age'&&m.action==='health')return {...r,lastValidReadAt:Date.now()-181000};
 if(quietMode==='age'&&m.action==='rescan')await new Promise(resolve=>releaseQuiet=resolve);
 if(quietMode==='failure')throw Error('receiver-timeout');
 if(quietMode==='pending')return {...r,currentValid:false,initialized:false,pending:true,noData:false,stateConflict:false};return r;};
 void receivers.changed(${tab.id});true`);
 await until(()=>worker('typeof releaseQuiet'),v=>v==='function','held normal recheck');
 await until(()=>worker(`receivers.health(${tab.id})`),r=>r?.reason==='rescan','recheck record');
 await new Promise(r=>setTimeout(r,350));check('ordinary-recheck-no-circle',(await visual()).circle,false);check('ordinary-recheck-preserves-complete',(await visual()).marker,'!');
 await worker(`quietMode='normal';releaseQuiet();true`);await state('complete','!');
 await worker(`quietMode='failure';receivers.changed(${tab.id})`);await until(()=>worker(`receivers.health(${tab.id})`),r=>r?.status==='unavailable','diagnosed fault');check('fault-retains-confirmed-red',(await visual()).marker,'!');check('fault-no-circle',(await visual()).circle,false);
 await worker(`quietMode='pending';receivers.changed(${tab.id})`);await new Promise(r=>setTimeout(r,350));check('known-failure-pending-no-circle',(await visual()).circle,false);
 await worker(`quietMode='normal';receivers.changed(${tab.id})`);await state('complete','!');
 // Resume the actual collector, then independently insert a newly sent user turn while hidden.
 await worker('chrome.tabs.sendMessage=quietSend;true');
 await page(`document.querySelector('textarea').value='PRIVATE USER';document.querySelector('[data-testid=send-button]').click();turn(4,'in_progress',true);document.querySelector('[data-chatgpt-agent-turn-start]').parentElement.remove()`);
 await until(saved,s=>s?.author==='user','hidden new user');await until(visual,v=>v.marker===null&&!v.circle,'new user clears red');check('new-user-clears-old-red',(await visual()).marker,null);
 // Frozen pages are explicitly suspended, never treated as fresh reads or reloaded.
 await send('Page.setWebLifecycleState',{state:'frozen'},pageSession);
 const frozenTab=await worker(`chrome.tabs.get(${tab.id})`);
 if(frozenTab.frozen){await worker(`receivers.changed(${tab.id})`);check('frozen-diagnostic',(await worker(`receivers.health(${tab.id})`)).status,'suspended');}
 await send('Page.setWebLifecycleState',{state:'active'},pageSession);
 await page(`turn(5);permission()`);await state('awaiting_permission','?');
 const trace=await worker('quietTrace');check('selected-target-never-activated',trace.activations.filter(e=>e.tabId===tab.id).length,0);check('no-navigation',trace.reloads,[]);
 const documentAfter=await page('({timeOrigin:performance.timeOrigin,url:location.href,hidden:document.hidden})');check('same-document',documentAfter,documentBefore);
 const report={passed:checks.every(c=>c.passed),baseline,browser:version.product,idleMs,idleActualMs,idleCircleCount,idleMarkerChanges,realThrottle:process.env.WORKBENCH_REAL_THROTTLE==='1',durationMs:Date.now()-started,phases,checks,documentBefore,documentAfter,frozenExposed:frozenTab.frozen===true,trace};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
 await worker(`chrome.tabs.remove([${tab.id},${panelTab.id}])`);
 if(!baseline)assert.equal(report.passed,true);return report;
}
module.exports={serve,run};
