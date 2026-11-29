'use strict';
const assert=require('node:assert/strict');
exports.run=async({worker,until})=>{
 const window=await worker('chrome.windows.getLastFocused()');
 const other=await worker("chrome.windows.create({url:'about:blank',focused:false})");
 const result=[];
 for(const mode of ['moved','legacy','owned']){
  const marker='#workbench-refresh-boundary-'+mode;
  const tab=await worker('chrome.tabs.create({url:'+JSON.stringify('https://chatgpt.com/'+marker)+',windowId:'+window.id+',active:false})');
  await until(()=>worker('chrome.tabs.get('+tab.id+')'),t=>t.status==='complete','intent page '+mode);
  const journal={schema:1,status:'running',runId:'boundary-'+mode,details:[{id:'dots:home',kind:'dots',result:'pending',aliases:['dots:fixture']}],leases:[],
   intents:[{marker,scope:'entry-unread',ids:['dots:home'],...(mode==='legacy'?{}:{windowId:window.id})}]};
  await worker('chrome.storage.local.set({sessionBookmarksRefresh:'+JSON.stringify(journal)+'})');
  if(mode==='moved'){
   await worker('chrome.tabs.move('+tab.id+',{windowId:'+other.id+',index:-1})');
   await worker('chrome.tabs.update('+other.tabs[0].id+',{active:true})');
   assert.equal((await worker('chrome.tabs.get('+tab.id+')')).active,false);
  }
  await worker('globalThis.recoveryFixture=makeRefresh();recoveryFixture.recover()');
  const recovered=await worker('chrome.storage.local.get("sessionBookmarksRefresh").then(s=>s.sessionBookmarksRefresh)');
  const exists=await worker('chrome.tabs.get('+tab.id+').then(()=>true,()=>false)');assert.equal(exists,mode!=='owned');
  assert.equal(recovered.leases.length,0);assert.equal(recovered.details[0].cleanup,mode==='owned'?'closed':'ownership-unverified');
  const before=await worker('trace.reloads.length');
  const next=await worker('recoveryFixture.run({windowId:'+window.id+'})');assert.equal(next.success,1);
  assert.equal(await worker('trace.reloads.length'),before,'retained marked home must not be reused');
  assert.equal(await worker('chrome.tabs.get('+tab.id+').then(()=>true,()=>false)'),exists);
  result.push({mode,cleanup:recovered.details[0].cleanup,retained:exists,nextRefresh:next.success});
  if(exists)await worker('chrome.tabs.remove('+tab.id+')');
 }
 await worker('chrome.windows.remove('+other.id+')');
 return result;
};
