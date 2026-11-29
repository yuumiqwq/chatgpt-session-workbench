'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

async function run({ send, runtime, until, worker, target, origin, chat, loads, version, output }) {
  await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:(()=>{
    let state=BookmarkModel.emptyState();for(const url of ${JSON.stringify([chat(1), chat(3)])})state=BookmarkModel.addBookmark(state,{url,title:'Upgrade fixture'});return state;
  })()})`);
  const original = await worker(`chrome.tabs.create({url:${JSON.stringify(chat(1))},active:false})`);
  await until(() => worker(`chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks.find(b=>b.url===${JSON.stringify(chat(1))})?.replyState?.phase)`), phase => phase === 'complete', 'old content acknowledgement');
  const beforeLoads = { ...loads };
  await worker('setTimeout(()=>chrome.runtime.reload(),100);true');
  const replacement = await until(async () => (await send('Target.getTargets')).targetInfos.find(t => t.type === 'service_worker' && t.url === target.url && t.targetId !== target.targetId), Boolean, 'replacement extension worker');
  worker = runtime((await send('Target.attachToTarget', { targetId: replacement.targetId, flatten: true })).sessionId);
  await until(() => worker('typeof sessionRefresh !== "undefined"'), Boolean, 'replacement services');
  const missing = await worker(`Promise.all(['version','rescan'].map(async action=>{
    try{return {action,receipt:await chrome.tabs.sendMessage(${original.id},{channel:'session-bookmarks-refresh',action,id:BookmarkModel.normalizeURL(${JSON.stringify(chat(1))}).id},{frameId:0})};}
    catch(error){return {action,error:error.message};}
  }))`);
  assert.ok(missing.every(item => /receiving end does not exist/i.test(item.error)), JSON.stringify(missing));
  assert.equal(loads[chat(1)], beforeLoads[chat(1)], 'extension reload must not automatically reload saved pages');
  await worker(`(async()=>{
    globalThis.upgradeTrace={reloads:[],created:[],removed:[],receipts:[],errors:[]};
    for(const method of ['reload','create','remove']){const original=chrome.tabs[method].bind(chrome.tabs);chrome.tabs[method]=async(...args)=>{
      const result=await original(...args);upgradeTrace[method==='reload'?'reloads':method==='create'?'created':'removed'].push(method==='create'?result.id:args[0]);return result;};}
    const send=chrome.tabs.sendMessage.bind(chrome.tabs);chrome.tabs.sendMessage=async(...args)=>{try{
      const receipt=await send(...args);upgradeTrace.receipts.push({tabId:args[0],channel:args[1].channel,action:args[1].action,receipt});return receipt;
    }catch(error){upgradeTrace.errors.push({tabId:args[0],channel:args[1].channel,action:args[1].action,error:error.message});throw error;}};
    const run=sessionRefresh.run;sessionRefresh.run=async(...args)=>globalThis.upgradeResult=await run(...args);
  })()`);
  const panelTarget = await send('Target.createTarget', { url: `${origin}/panel.html` });
  const panel = runtime((await send('Target.attachToTarget', { targetId: panelTarget.targetId, flatten: true })).sessionId);
  await until(() => panel('document.querySelectorAll(".bookmark").length'), n => n === 2, 'upgrade panel');
  await panel('document.querySelector("#settings-toggle").click()');
  const beforeTabs = await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))');
  await panel('document.querySelector("#refresh-sessions").click();document.querySelector("#refresh-sessions").click()');
  await until(() => worker('globalThis.upgradeResult || null'), Boolean, 'upgrade refresh result');
  const evidence = await worker(`(async()=>({result:upgradeResult,trace:upgradeTrace,tabs:await chrome.tabs.query({}),saved:(await chrome.storage.local.get('sessionBookmarks')).sessionBookmarks,version:chrome.runtime.getManifest().version}))()`);
  const report = { mode: 'isolated headless Edge; actual chrome.runtime.reload; local HTTPS; real missing receiver and production acknowledgement', browser: version.product, missing, original, beforeLoads, loads, ...evidence };
  await fs.writeFile(path.join(output, 'upgrade-report.json'), JSON.stringify(report, null, 2));
  assert.deepEqual([evidence.result.success, evidence.result.failed, evidence.result.skipped], [2, 0, 0]);
  assert.deepEqual(evidence.trace.reloads, [original.id]);
  assert.deepEqual(evidence.result.cleanup, { created: 1, closed: 1, retained: 0, failed: 0, leakedTabIds: [] });
  assert.deepEqual(evidence.trace.removed, evidence.trace.created);
  assert.deepEqual(evidence.tabs.map(t => t.id), beforeTabs);
  const preserved = evidence.tabs.find(t => t.id === original.id);
  assert.equal(preserved.url, chat(1)); assert.equal(preserved.windowId, original.windowId);
  assert.equal(loads[chat(1)] - beforeLoads[chat(1)], 1); assert.equal(loads[chat(3)], 1);
  assert.deepEqual(evidence.trace.errors.filter(e => e.tabId === original.id && e.channel === 'session-bookmarks-refresh').map(e => e.action).slice(0, 2), ['version', 'rescan']);
  const ack = evidence.trace.receipts.find(item => item.tabId === original.id && item.receipt?.version === evidence.version && item.receipt.initialized);
  assert.ok(ack, 'new production script must confirm persisted state');
  assert.equal(ack.receipt.replyState.phase, 'complete');
  assert.ok(evidence.saved.bookmarks.every(b => b.replyState?.phase === 'complete'));
  report.passed = true;
  await fs.writeFile(path.join(output, 'upgrade-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: true, result: report.result, reloads: report.trace.reloads, missing }));
  return report;
}
module.exports = { run };
if (require.main === module) {
  process.env.WORKBENCH_REFRESH_UPGRADE = '1';
  require('./session-refresh-mv3.cjs');
}
