'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const url='https://chatgpt.com/c/00000701-abcd-4000-8000-123456789abc',id='chatgpt:'+url.split('/').pop();
let loads=0;
exports.serve=(req,res)=>{
 if(!/^\/c\/0000070[12]-/.test(req.url))return false;
 loads++;res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 res.end('<!doctype html><title>Automatic refresh protection fixture</title><p>Isolated synthetic page</p>');return true;
};
exports.run=async({worker,until,version,output})=>{
 const first=await worker("chrome.windows.create({url:'about:blank',focused:true})");
 const tab=await worker('chrome.tabs.create({url:'+JSON.stringify(url)+',windowId:'+first.id+',active:false})');
 await until(()=>worker('chrome.tabs.get('+tab.id+')'),t=>t.status==='complete','synthetic page');
 const other=await worker("chrome.windows.create({url:'about:blank',focused:true})");
 await worker(`globalThis.autoFixture={now:Date.now(),reloads:[],hold:false,release:null};
 globalThis.autoRepository={dispatch:async()=>({state:{bookmarks:[{id:${JSON.stringify(id)},kind:'chatgpt',url:${JSON.stringify(url)},replyState:{author:'assistant',phase:'generating',revision:1}}]}})};
 globalThis.realReload=chrome.tabs.reload.bind(chrome.tabs);
 globalThis.autoBrowser={...chrome,tabs:{...chrome.tabs,query:async()=>[await chrome.tabs.get(${tab.id})],
 reload:async id=>{autoFixture.reloads.push({id,at:Date.now(),active:(await chrome.tabs.get(id)).active});return realReload(id);},
 sendMessage:async(id,m)=>{
  if(m.action==='version'){if(autoFixture.hold)await new Promise(resolve=>autoFixture.release=resolve);return {url:${JSON.stringify(url)},safeToReload:true};}
  return {id:m.id,url:${JSON.stringify(url)},version:chrome.runtime.getManifest().version,requestId:m.requestId,documentId:'synthetic-doc',routeEpoch:1,
   currentValid:false,sampledAt:autoFixture.now,initialized:false,noData:true};
 }}};
 globalThis.autoService=BookmarkOpenedRefresh.createService({browser:autoBrowser,repository:autoRepository,now:()=>autoFixture.now,timeoutMs:10000});
 autoService.tick()`);
 assert.equal(await worker('autoFixture.reloads.length'),0);
 await worker('chrome.tabs.update('+tab.id+',{active:true})');
 await worker('chrome.windows.update('+other.id+',{focused:true})');
 const selected=await until(()=>worker('Promise.all([chrome.tabs.get('+tab.id+'),chrome.windows.get('+first.id+')])'),
  ([t])=>t.active===true,'selected tab');
 await worker('autoFixture.now+=180000;true');
 const protectedResult=await worker('autoService.tick()');
 assert.equal(protectedResult.items[0].reason,'foreground');assert.equal(await worker('autoFixture.reloads.length'),0);
 const before=loads;
 await worker('chrome.tabs.update('+first.tabs[0].id+',{active:true})');
 const recovered=await worker('autoService.tick()');
 assert.equal(recovered.lastNavigation.action,'reload-requested');assert.equal(recovered.lastNavigation.guard.active,false);
 await until(async()=>loads,n=>n===before+1,'background reload');
 await until(()=>worker('chrome.tabs.get('+tab.id+')'),t=>t.status==='complete','reloaded fixture');
 assert.equal((await worker('autoFixture.reloads'))[0].active,false);
 // Use real tab activation and movement while only the synthetic preflight reply
 // is held; navigation/activation APIs and event delivery remain the real MV3 ones.
 const cases=[];
 for(const mode of ['activate','move']){
  await worker(`(async()=>{autoFixture.hold=false;autoFixture.release=null;await autoService.forgetTab(${tab.id});await autoService.tick();autoFixture.now+=180000;autoFixture.hold=true;
   globalThis.inflight=autoService.tick();return true;})()`);
  await until(()=>worker('typeof autoFixture.release'),x=>x==='function','held preflight '+mode);
  if(mode==='activate')await worker('chrome.tabs.update('+tab.id+',{active:true})');
  else await worker('chrome.tabs.move('+tab.id+',{windowId:'+other.id+',index:-1})');
  const result=await worker('autoFixture.release();inflight');
  assert.equal(await worker('autoFixture.reloads.length'),1,mode);
  assert.equal(result.items[0].action,'reload-blocked',mode);cases.push({mode,result});
  if(mode==='move')await worker('chrome.tabs.move('+tab.id+',{windowId:'+first.id+',index:-1})');
  await worker('chrome.tabs.update('+first.tabs[0].id+',{active:true})');
 }
 const closedURL=url.replace('00000701','00000702'),closedId=id.replace('00000701','00000702');
 const closingTab=await worker('chrome.tabs.create({url:'+JSON.stringify(closedURL)+',active:false})');
 await until(()=>worker('chrome.tabs.get('+closingTab.id+')'),t=>t.status==='complete','closed watcher baseline');
 await worker(`globalThis.closedFixtureReply={author:'assistant',phase:'generating',revision:1,messageId:'synthetic-answer',userMessageId:'synthetic-user'};
 globalThis.closedFixtureRepository={dispatch:async()=>({state:{bookmarks:[{id:${JSON.stringify(closedId)},kind:'chatgpt',url:${JSON.stringify(closedURL)},replyState:closedFixtureReply}]}})};
 globalThis.closedFixtureBrowser={...chrome,storage:{local:{get:async()=>({sessionBookmarksClosedWatch:(await chrome.storage.local.get('syntheticClosedWatch')).syntheticClosedWatch}),
 set:async value=>chrome.storage.local.set({syntheticClosedWatch:value.sessionBookmarksClosedWatch})}},tabs:{...chrome.tabs,sendMessage:async(id,m)=>({version:chrome.runtime.getManifest().version,id:m.id,url:${JSON.stringify(closedURL)},requestId:m.requestId,
 sampledAt:autoFixture.now,initialized:true,storedRevision:1,replyState:closedFixtureReply})}};
 globalThis.closedFixture=BookmarkClosedWatch.createService({browser:closedFixtureBrowser,repository:closedFixtureRepository,now:()=>autoFixture.now,timeoutMs:1800,pollMs:50,preserveStartupDeadline:true});
 closedFixture.recover()`);
 await worker('chrome.tabs.remove('+closingTab.id+')');await worker('closedFixture.tabRemoved('+closingTab.id+')');
 await worker('autoFixture.now+=180000;closedFixture.tick()');
 const closedResult=await worker('chrome.storage.local.get("syntheticClosedWatch").then(s=>s.syntheticClosedWatch)');
 assert.equal(closedResult.lastNavigation.action,'navigate-requested');
 assert.equal(closedResult.lastNavigation.guard.decision,'owned-minimized-blank');
 assert.equal(closedResult.leases.length,0);assert.ok(closedResult.history.some(h=>h.reason==='still-generating'&&h.verified));
 const diagnostic=await worker('BookmarkDiagnostics.collect({browser:chrome,repository:autoRepository,codexStatus:{},model:BookmarkModel,backgroundVersion:BACKGROUND_VERSION,targetId:'+JSON.stringify(id)+'})');
 assert.equal(diagnostic.automaticRefresh.opened.lastNavigation.action,'reload-requested');
 const report={passed:true,version:await worker('chrome.runtime.getManifest().version'),browser:version.product,selected:{active:selected[0].active,windowFocused:selected[1].focused},
  protectedResult,recovered,cases,closedResult,loads,diagnostic,scope:'Independent synthetic Edge profile; controlled collector failures with real tabs/windows/reload APIs. Headless window focus does not reliably follow windows.update; unfocused-selected protection is covered by unit regression.'};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
 await worker('chrome.windows.remove('+first.id+')');await worker('chrome.windows.remove('+other.id+')');return report;
};
