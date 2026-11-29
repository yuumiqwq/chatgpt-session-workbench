'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
async function run({send,runtime,until,worker,target,origin,chat,loads,version,output,replaceWorker}) {
  const evidence = [];
  await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'}})`);
  const original = await worker(`chrome.tabs.create({url:'about:blank',active:false})`);
  const seed = async n => worker(`(async()=>{let state=BookmarkModel.emptyState();state=BookmarkModel.addBookmark(state,{url:${JSON.stringify(chat(n))},title:'Recovery fixture'});await chrome.storage.local.set({sessionBookmarks:state});})()`);
  // A real extension reload destroys both the worker and its in-flight task.
  await seed(96);
  await worker(`void sessionRefresh.run({windowId:${original.windowId}});true`);
  const lease = await until(() => worker(`chrome.storage.local.get('sessionBookmarksRefresh').then(s=>s.sessionBookmarksRefresh?.leases?.[0])`),Boolean,'owned pending navigation');
  await worker('setTimeout(()=>chrome.runtime.reload(),100);true');
  const replacement = await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.type==='service_worker'&&t.url===target.url&&t.targetId!==target.targetId),Boolean,'replacement worker');
  worker = runtime((await send('Target.attachToTarget',{targetId:replacement.targetId,flatten:true})).sessionId);
  replaceWorker(worker);
  await until(()=>worker('typeof chrome !== "undefined" && typeof sessionRefresh !== "undefined"'),Boolean,'replacement services');
  const recovered = await until(()=>worker(`chrome.storage.local.get('sessionBookmarksRefresh').then(s=>s.sessionBookmarksRefresh)`),s=>s?.status==='interrupted','persisted interrupted result');
  assert.equal(recovered.recovery[0].cleanup,'closed');
  assert.equal((await worker(`chrome.tabs.query({}).then(t=>t.some(t=>t.id===${lease.tabId}))`)),false);
  assert.equal((await worker(`chrome.tabs.get(${original.id}).then(t=>t.url)`)),'about:blank');
  evidence.push({case:'actual-extension-reload-during-pending-navigation',recovered});
  // A panel may disappear while the background task continues saving and cleaning.
  await seed(3);
  const panelTarget = await send('Target.createTarget',{url:`${origin}/panel.html`});
  const panel = runtime((await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId);
  await until(()=>panel('document.querySelectorAll(".bookmark").length'),n=>n===1,'panel');
  await panel('document.querySelector("#settings-toggle").click();document.querySelector("#refresh-sessions").click()');
  await until(()=>worker(`chrome.storage.local.get('sessionBookmarksRefresh').then(s=>s.sessionBookmarksRefresh?.status)`),s=>s==='running','panel task started');
  await send('Target.closeTarget',{targetId:panelTarget.targetId});
  const closedPanel = await until(()=>worker(`chrome.storage.local.get('sessionBookmarksRefresh').then(s=>s.sessionBookmarksRefresh)`),s=>s?.status==='complete','closed panel completion');
  assert.equal(closedPanel.success,1); assert.equal(closedPanel.cleanup.closed,1); assert.equal(loads[chat(3)],1);
  evidence.push({case:'panel-closed-during-refresh',result:closedPanel});
  // Real programmatic activation is deliberately not a trusted user interaction.
  await seed(98);
  await worker(`void sessionRefresh.run({windowId:${original.windowId}});true`);
  const activeLease = await until(()=>worker(`chrome.storage.local.get('sessionBookmarksRefresh').then(s=>s.sessionBookmarksRefresh?.status==='running'&&s.sessionBookmarksRefresh.leases?.[0])`),Boolean,'activation lease');
  await worker(`chrome.tabs.update(${activeLease.tabId},{active:true})`);
  const activated = await until(()=>worker(`chrome.storage.local.get('sessionBookmarksRefresh').then(s=>s.sessionBookmarksRefresh)`),s=>s?.status==='complete','active tab cleanup');
  assert.equal(activated.cleanup.closed,1); assert.equal(activated.cleanup.retained,0);
  evidence.push({case:'real-programmatic-activation-no-user-interaction',result:activated});
  // CDP input dispatch produces isTrusted input in the actual content document.
  await seed(98);
  await worker(`void sessionRefresh.run({windowId:${original.windowId}});true`);
  const userLease = await until(()=>worker(`chrome.storage.local.get('sessionBookmarksRefresh').then(s=>s.sessionBookmarksRefresh?.status==='running'&&s.sessionBookmarksRefresh.leases?.[0])`),Boolean,'user takeover lease');
  const userTarget = await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.type==='page'&&t.url.includes(userLease.marker)),Boolean,'owned document');
  const userSession=(await send('Target.attachToTarget',{targetId:userTarget.targetId,flatten:true})).sessionId;
  const page=runtime(userSession);
  await until(()=>page('document.documentElement.getAttribute("data-workbench-collector")'),v=>v==='running','content loaded');
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x:300,y:300,button:'left',clickCount:1},userSession);
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:300,y:300,button:'left',clickCount:1},userSession);
  const claimed=await until(()=>worker(`chrome.storage.local.get('sessionBookmarksRefresh').then(s=>s.sessionBookmarksRefresh)`),s=>s?.status==='complete','trusted interaction completion');
  assert.equal(claimed.cleanup.retained,1); assert.equal(claimed.details[0].reason,'temporary-adopted');
  // This retained page belongs to this harness; close it when verification is done.
  await worker(`chrome.tabs.remove(${userLease.tabId})`);
  evidence.push({case:'trusted-document-input-adopts-owned-tab',result:claimed});
  const report={passed:true,browser:version.product,mode:'isolated MV3 + local HTTPS; actual runtime.reload, tab activation, panel close and trusted input',realAccountAcceptance:false,evidence};
  await fs.writeFile(path.join(output,'recovery-report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({passed:true,cases:evidence.map(e=>e.case)}));
  return report;
}
module.exports={run};
