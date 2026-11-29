'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const EXPECTED = '交给dots正在跟进的事宜也可以创建为会话。\n由于dots跟进的事宜常常不止一项，同一个dots可以创建为多个会话。';
module.exports.run = async ({ send, runtime, until, worker, origin, version, output }) => {
  const O='sessionBookmarksOnboarding',G='sessionBookmarksDotsGuide',P='sessionBookmarksManualPro';
  await worker('chrome.storage.local.set({'+JSON.stringify(O)+':{version:3,status:"existing",runId:null,step:0,part:0,windowId:null,hint:"off",claim:null},'+JSON.stringify(P)+':false,sessionBookmarks:BookmarkModel.emptyState()})');
  await worker('globalThis.guideNavigation=[];for(const method of ["create","reload"]){const original=chrome.tabs[method].bind(chrome.tabs);chrome.tabs[method]=(...args)=>{guideNavigation.push({method,args});return original(...args)}};true');
  let panel, session, evaluate;
  const read=key=>worker('chrome.storage.local.get('+JSON.stringify(key)+').then(s=>s['+JSON.stringify(key)+'])');
  const open=async()=>{
    panel=await send('Target.createTarget',{url:origin+'/panel.html'});
    session=(await send('Target.attachToTarget',{targetId:panel.targetId,flatten:true})).sessionId;evaluate=runtime(session);
    await send('Page.bringToFront',{},session);
    await until(()=>evaluate('!!document.querySelector("#tutorial")&&!document.querySelector("#add-codex").disabled&&!document.querySelector("#dots-pro").disabled'),Boolean,'panel ready');
  };
  const close=()=>send('Target.closeTarget',{targetId:panel.targetId});
  const click=id=>evaluate('document.querySelector('+JSON.stringify('#'+id)+').click()');
  const at=(step,part=0)=>until(()=>evaluate('({step:document.querySelector("#tutorial")?.dataset.step,part:document.querySelector("#tutorial")?.dataset.part,open:document.querySelector("#tutorial")?.open,busy:document.querySelector("#tutorial-next")?.disabled})'),v=>v.open&&!v.busy&&v.step===step&&v.part===String(part),step+':'+part);
  const next=async(step,part=0)=>{await click('tutorial-next');await at(step,part);};
  const visible=id=>evaluate('document.querySelector('+JSON.stringify('#'+id)+').open');
  const shot=async name=>{const image=await send('Page.captureScreenshot',{format:'png'},session);await fs.writeFile(path.join(output,name),Buffer.from(image.data,'base64'));};
  await open();assert.equal(await visible('dots-guide'),false);assert.equal(await read(G),undefined);
  await click('settings-toggle');await click('dots-pro');
  await until(()=>read(P),v=>v===true,'manual Pro saved');
  await until(()=>read(G),v=>v?.status==='claimed','explicit window reserved');
  assert.equal(await visible('settings'),true);assert.equal(await visible('dots-guide'),false);
  await close();await open();await until(()=>visible('dots-guide'),Boolean,'enabled pending tip resumes after panel close');
  assert.equal(await evaluate('document.querySelector("#dots-guide-text").textContent'),EXPECTED);
  const firstShown=await until(()=>read(G),v=>v?.status==='shown','visible tip consumed');
  await shot('first-pro-dots.png');
  await evaluate('document.querySelector("#dots-guide .tutorial-actions button").click()');
  await until(()=>visible('dots-guide'),v=>!v,'dismiss one shot');
  await close();await open();assert.equal(await visible('dots-guide'),false);
  await click('settings-toggle');await click('tutorial-button');await at('collect');
  assert.equal(await evaluate('document.querySelector("#tutorial-progress").textContent'),'1 / 10');
  const firstRun=await read(O);assert.equal(firstRun.includeDots,true);
  await next('quick');assert.equal(await evaluate('document.querySelector("#tutorial-progress").textContent'),'2 / 10');
  await next('codex');await next('codex',1);await next('dots');
  assert.equal(await evaluate('document.querySelector("#tutorial-progress").textContent'),'4 / 10');
  assert.equal(await visible('dots-guide'),false);assert.deepEqual(await read(G),firstShown);
  await shot('manual-replay-dots.png');
  await send('Page.reload',{},session);await at('dots');assert.equal((await read(O)).runId,firstRun.runId);
  await click('tutorial-previous');await at('codex',1);await next('dots');await next('organize');
  for(const step of ['open','close','new','markers','remove']) await next(step);
  await click('tutorial-next');await until(()=>read(O),v=>v.status==='completed','manual tour completed');
  assert.equal(await visible('dots-guide'),false);assert.deepEqual(await read(G),firstShown);
  await close();await open();assert.equal(await visible('tutorial'),false);assert.equal(await visible('dots-guide'),false);
  await click('settings-toggle');await click('dots-pro');await until(()=>read(P),v=>v===false,'manual opt out');
  await click('tutorial-button');await at('collect');assert.equal(await evaluate('document.querySelector("#tutorial-progress").textContent'),'1 / 9');
  await next('quick');await next('codex');await next('codex',1);await next('organize');
  assert.equal(await evaluate('document.querySelector("#tutorial-progress").textContent'),'4 / 9');
  await click('tutorial-skip');await until(()=>read(O),v=>v.status==='skipped','skip persists');
  assert.equal(await visible('dots-guide'),false);assert.deepEqual(await read(G),firstShown);
  const windowId=await evaluate('chrome.windows.getCurrent().then(w=>w.id)');await close();
  // A prior manual run with Pro already enabled but no delivered Dots tip.
  await worker('chrome.storage.local.remove('+JSON.stringify(G)+')');
  await worker('chrome.storage.local.set({'+JSON.stringify(P)+':true,'+JSON.stringify(O)+':{version:3,status:"active",runId:"unseen-manual",windowId:'+windowId+',step:2,part:1,hint:"done",claim:null,includeDots:true}})');
  await open();await at('codex',1);await until(()=>read(G),v=>v?.status==='claimed','unseen main tour retains pending tip');
  assert.equal(await visible('dots-guide'),false);
  await next('dots');await until(()=>read(G),v=>v?.status==='shown','actual main Dots display consumes one shot');
  assert.equal(await visible('dots-guide'),false);
  await worker('chrome.storage.local.set({'+JSON.stringify(P)+':false})');
  await until(()=>evaluate('document.querySelector("#add-dots").hidden'),Boolean,'cross-window opt out hides anchor');
  await next('organize');await click('tutorial-skip');await until(()=>read(O),v=>v.status==='skipped','unseen manual skip after Dots');
  assert.equal(await visible('dots-guide'),false);assert.equal(await read(P),false);
  const navigation=await worker('guideNavigation');
  assert.ok(!navigation.some(n=>n.method==='reload'||n.args[0]?.url?.includes('/settings')),'no account probe or automatic reload');
  const report={passed:true,version:await worker('chrome.runtime.getManifest().version'),browser:version.product,
    source:'isolated Edge MV3, synthetic extension state and local HTTPS; no real account or user browser',
    firstManualOptIn:true,settingsDeferral:true,pendingPanelReopen:true,shownNeverAutoReplays:true,
    manualTrueIncludesDotsDespiteShown:true,manualFalseSkipsDots:true,forwardBackwardAndReload:true,
    completeAndSkipPersist:true,mainDotsConsumesUnseenOnlyWhenDisplayed:true,optOutMidRunNavigable:true,
    noDoublePopup:true,noSettingsProbe:true,navigation};
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));return report;
};
