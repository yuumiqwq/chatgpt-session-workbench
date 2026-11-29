'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const uuid='00000040-abcd-4000-8000-123456789abc',url='https://chatgpt.com/c/'+uuid,id='chatgpt:'+uuid;
function serve(req,res){
  if(!req.url.startsWith('/c/'+uuid))return false;
  res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
  res.end(`<!doctype html><meta charset="utf-8"><main><div data-turn-key="${uuid}"><div data-talvt-turn-state="in_progress">
    <section><h4 data-conversation-role="user">你说：</h4><div>Write the requested file.</div></section>
    <section><h4 data-conversation-role="assistant">ChatGPT 说：</h4><div><p>Current assistant output.</p>
    <section id="permission"><p>允许将文件实体化到工作区吗？</p><button>允许一次</button><button>拒绝</button></section>
    </div></section></div></div></main>`);return true;
}
async function run({send,runtime,until,worker,origin,output,version,target}){
  const checks=[];
  await worker(`chrome.storage.local.set({sessionBookmarks:BookmarkModel.emptyState(),sessionBookmarksRemoved:{version:1,archive:[{
    id:'archive:${uuid}',url:'${url}',title:'Open removed permission',categoryName:'未分类',categoryId:null,removedAt:1}]},
    sessionBookmarksSelectedCategory:BookmarkModel.REMOVED,sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'}})`);
  const original=await worker(`chrome.storage.local.get(['sessionBookmarks','sessionBookmarksRemoved'])`);
  assert.deepEqual(await worker('openedArchive.snapshot()'),[]);
  await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:false})`);
  const pt=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'archive panel');
  const panel=runtime((await send('Target.attachToTarget',{targetId:pt.targetId,flatten:true})).sessionId);
  const view=()=>panel(`(()=>{const r=document.querySelector('[data-page-id="${id}"]'),m=r?.querySelector('.reply-marker');return {row:!!r,marker:m?.textContent||null,color:m?getComputedStyle(m).color:null};})()`);
  await until(view,v=>v.row&&!v.marker,'closed archive without marker');
  const first=await worker(`chrome.tabs.create({url:'${url}',active:true})`);
  const stored=()=>worker(`openedArchive.snapshot().then(rows=>rows.find(b=>b.id==='${id}')||null)`);
  await until(stored,b=>b?.replyState?.phase==='awaiting_permission','open archive permission collection');
  const green=await until(view,v=>v.marker==='?','actual green question mark');
  assert.equal(green.color,'rgb(39, 128, 69)');
  checks.push('an open removed conversation shows the real green permission marker');
  await worker(`chrome.scripting.executeScript({target:{tabId:${first.id}},func:()=>{
    document.querySelector('#permission').remove();document.querySelector('[data-talvt-turn-state]').setAttribute('data-talvt-turn-state','complete');
  }})`);
  await until(stored,b=>b?.replyState?.phase==='complete','permission resolved');
  await until(view,v=>v.marker==='!','completion marker');
  checks.push('handled permission changes to completion without restoring the bookmark');
  assert.deepEqual(await worker(`chrome.storage.local.get(['sessionBookmarks','sessionBookmarksRemoved'])`),original);
  const second=await worker(`chrome.tabs.create({url:'${url}',active:false})`);
  await until(()=>worker(`chrome.tabs.sendMessage(${second.id},{channel:'session-bookmarks-refresh',action:'health',requestId:'archive'}).catch(()=>null)`),r=>r?.id===id,'duplicate collector');
  await worker(`chrome.tabs.remove(${first.id})`);assert.ok(await stored());
  checks.push('closing one of two real tabs keeps collection enabled');
  await worker(`chrome.tabs.remove(${second.id})`);
  await until(stored,b=>b===null,'last tab cleanup');await until(view,v=>v.marker===null,'closed marker cleanup');
  const refresh=await worker('sessionRefresh.run()');assert.equal(refresh.total||0,0);
  assert.equal((await worker(`chrome.tabs.query({}).then(t=>t.filter(t=>t.url==='${url}').length)`)),0);
  checks.push('last tab close clears state and refresh does not reopen archived conversations');
  const reopened=await worker(`chrome.tabs.create({url:'${url}',active:true})`);
  await until(view,v=>v.marker==='?','reopened permission');
  await worker('setTimeout(()=>chrome.runtime.reload(),100);true');
  const replacement=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.type==='service_worker'&&t.url===target.url&&t.targetId!==target.targetId),Boolean,'archive replacement worker');
  worker=runtime((await send('Target.attachToTarget',{targetId:replacement.targetId,flatten:true})).sessionId);
  await until(()=>worker('typeof openedArchive!=="undefined"'),Boolean,'archive replacement service');
  await worker(`receivers.changed(${reopened.id})`);
  await until(()=>worker(`openedArchive.snapshot().then(b=>b.find(x=>x.id==='${id}')?.replyState?.phase)`),p=>p==='awaiting_permission','archive collector after reload');
  checks.push('extension reload recovers the open archived collector from session state');
  const report={passed:true,version,checks,green,source:'isolated headless Edge, synthetic permission DOM, real MV3 and panel CSS'};
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
