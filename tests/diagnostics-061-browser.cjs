'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const url = 'https://chatgpt.com/c/00000061-abcd-4000-8000-123456789abc';

async function run({ send, runtime, until, worker, origin, version, output, socket }) {
  const baseline = process.env.WORKBENCH_PERF_BASELINE === '1';
  const originalTabs = await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))');
  await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},
    sessionBookmarks:BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:${JSON.stringify(url)},title:'Local 061 fixture'})})`);
  const tab = await worker(`chrome.tabs.create({url:${JSON.stringify(url)},active:false})`);
  const target = await until(async () => (await send('Target.getTargets')).targetInfos.find(t => t.url === url), Boolean, 'local page');
  const session = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
  const contexts = [];
  const capture = event => { const message = JSON.parse(event.data); if (message.sessionId === session && message.method === 'Runtime.executionContextCreated') contexts.push(message.params.context); };
  socket.addEventListener('message', capture);
  await send('Runtime.enable', {}, session);
  const page = runtime(session);
  let contextId;
  await until(async () => {
    for (const context of contexts) {
      const result = await send('Runtime.evaluate', { expression: 'typeof BookmarkChatDOM', contextId: context.id, returnByValue: true }, session);
      if (result.result?.value === 'object') return context.id;
    }
    return null;
  }, Boolean, 'extension isolated world').then(id => { contextId = id; });
  const content = async expression => {
    const result = await send('Runtime.evaluate', { expression, contextId, awaitPromise: true, returnByValue: true }, session);
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  await content(`globalThis.transport061=[];{const send=chrome.runtime.sendMessage.bind(chrome.runtime);chrome.runtime.sendMessage=async message=>{
    const result=await send(message);if(message.channel==='session-bookmarks-reply'){transport061.push({action:message.action,phase:message.observation?.phase,
      revision:message.observation?.baseRevision,ok:result?.ok,error:result?.error,accepted:result?.accepted,current:result?.current});if(transport061.length>12)transport061.shift();}return result;};}`);
  await content(`globalThis.perf061={};for(const name of ['messages','replyFingerprint']){const original=BookmarkChatDOM[name];BookmarkChatDOM[name]=function(...args){const start=performance.now();try{return original(...args)}finally{const s=perf061[name]||={calls:0,ms:0};s.calls++;s.ms+=performance.now()-start;}}}`);
  // Retain the initially hydrated fixture turn as chronological evidence. The
  // production collector intentionally rejects unrelated replacement histories.
  await page(`(()=>{const main=document.querySelector('main');for(let i=0;i<200;i++){
    const article=document.createElement('article');article.innerHTML='<div data-message-author-role="user" data-message-id="user-'+i+'">local user</div><div data-message-author-role="assistant" data-message-id="answer-'+i+'" data-message-status="complete">local history</div>';main.append(article);}
    const tail=main.lastElementChild.lastElementChild;tail.dataset.messageStatus='in_progress';tail.replaceChildren();
    for(let i=0;i<1800;i++){const span=document.createElement('span');span.textContent='local synthetic streaming text '.repeat(5);tail.append(span);}
    window.stream061=tail;window.longTasks061=[];new PerformanceObserver(list=>longTasks061.push(...list.getEntries().map(e=>e.duration))).observe({type:'longtask',buffered:false});})()`);
  const readState = () => worker("chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks[0].replyState)");
  await until(readState, s => s?.phase === 'generating', 'generating state');
  await content('globalThis.perf061={}');
  await page(`new Promise(resolve=>{let ticks=0;const start=performance.now();const timer=setInterval(()=>{
    stream061.lastChild.firstChild.data='local synthetic streamed token '+ticks;if(++ticks===200){clearInterval(timer);window.streamResult061={ticks,wallMs:performance.now()-start,characters:stream061.textContent.length};resolve();}},20);})`);
  const performance = { ...(await content('perf061')), ...(await page('streamResult061')), longTasks: await page('longTasks061') };
  assert.ok((performance.messages?.calls || 0) > 0);
  if (baseline) assert.ok(performance.replyFingerprint.calls > 0);
  else assert.equal(performance.replyFingerprint?.calls || 0, 0);
  assert.equal((await readState()).phase, 'generating');
  await page("stream061.dataset.messageStatus='complete'");
  try { await until(readState, s => s?.phase === 'complete', 'quiet completion'); }
  catch (error) {
    await fs.writeFile(path.join(output, 'completion-debug.json'), JSON.stringify(await content(`({transport:transport061,perf:perf061,
      observed:BookmarkChatDOM.reply(document),busy:BookmarkChatDOM.generationActive(document),
      stage:document.documentElement.getAttribute('data-workbench-stage'),reason:document.documentElement.getAttribute('data-workbench-reason')})`), null, 2));
    throw error;
  }
  const completionFingerprint = await content('perf061.replyFingerprint');
  assert.ok(completionFingerprint.calls > 0);
  const network = await page(`(async()=>({fetchNative:/\\[native code\\]/.test(String(fetch)),webSocketNative:/\\[native code\\]/.test(String(WebSocket)),
    xhrNative:/\\[native code\\]/.test(String(XMLHttpRequest)),pageServiceWorkers:(await navigator.serviceWorker.getRegistrations()).length}))()`);
  assert.deepEqual(network, { fetchNative: true, webSocketNative: true, xhrNative: true, pageServiceWorkers: 0 });
  const report = { passed: true, browser: version.product, mode: 'isolated headless Edge / MV3 / local synthetic HTTPS; no user sessions or messages',
    baseline, performance, completionFingerprint, network, realDisconnectReproduced: false };

  if (!baseline) {
    // Create actual persisted refresh failures using local navigation and data-less fixtures.
    const refreshed = await worker(`(async()=>{const state=BookmarkModel.emptyState();state.bookmarks=[97,98].map(n=>({id:'chatgpt:'+String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc',kind:'chatgpt',url:'https://chatgpt.com/c/'+String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc'}));return BookmarkSessionRefresh.createService({browser:chrome,repository:{dispatch:async()=>({state})},codexStatus,timeoutMs:600,pollMs:40}).run();})()`);
    assert.ok(refreshed.failed + refreshed.skipped > 0);
    const panelTarget = await send('Target.createTarget', { url: `${origin}/panel.html` });
    const panelSession = (await send('Target.attachToTarget', { targetId: panelTarget.targetId, flatten: true })).sessionId;
    const panel = runtime(panelSession);
    await until(() => panel("document.querySelector('#copy-diagnostics')?.disabled"), v => v === false, 'panel ready');
    await pause(500);
    const before = await worker('chrome.storage.local.get(null)');
    const collected = await panel("chrome.runtime.sendMessage({channel:'session-bookmarks',action:'collect-diagnostics'})");
    assert.equal(collected.ok, true); assert.equal(collected.diagnostic.type, 'marker-state');
    assert.equal(collected.diagnostic.refreshIncident.status, 'anomalies');
    assert.ok(collected.diagnostic.refreshIncident.details.every(d => ['failed','skipped'].includes(d.result)));
    assert.deepEqual(await worker('chrome.storage.local.get(null)'), before);
    await fs.writeFile(path.join(output, 'incident-sample.json'), JSON.stringify(collected.diagnostic, null, 2));
    // Only test instrumentation delays the worker result; the ClipboardItem and click handler are production code.
    await worker(`globalThis.realCollect061=BookmarkDiagnostics.collect;globalThis.collectCalls061=0;
      globalThis.BookmarkDiagnostics={...BookmarkDiagnostics,collect:async options=>{
        collectCalls061++;const value=await realCollect061(options);
        await new Promise(r=>setTimeout(r,5500));return value}}`);
    await send('Page.bringToFront', {}, panelSession);
    await panel("document.querySelector('#settings-toggle').click();globalThis.clip061={};const original=navigator.clipboard.write.bind(navigator.clipboard);navigator.clipboard.write=items=>{clip061.activeAtStart=navigator.userActivation.isActive;clip061.startedAt=Date.now();return original(items).then(()=>{clip061.ok=true;clip061.activeAtFinish=navigator.userActivation.isActive;clip061.finishedAt=Date.now()},e=>{clip061.error=e.name;throw e})}");
    const point = await panel("(()=>{const r=document.querySelector('#copy-diagnostics').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point }, panelSession);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point }, panelSession);
    const clipboard = await until(() => panel('clip061'), v => v.ok || v.error, 'clipboard after delayed snapshot');
    assert.equal(clipboard.ok, true, JSON.stringify(clipboard)); assert.equal(clipboard.activeAtStart, true); assert.equal(clipboard.activeAtFinish, false);
    assert.ok(clipboard.finishedAt - clipboard.startedAt >= 5500);
    assert.equal(await worker('collectCalls061'), 1);
    await send('Browser.grantPermissions', { origin, permissions: ['clipboardReadWrite'] });
    const copied = await panel('navigator.clipboard.readText()');
    await send('Browser.resetPermissions');
    const parsed = JSON.parse(copied); assert.equal(parsed.type, 'marker-state'); assert.deepEqual(parsed.refreshIncident.details, collected.diagnostic.refreshIncident.details);
    assert.equal(parsed.tabs[0].tail.phase, 'complete'); assert.equal(parsed.panel.rows[0].actual, 'red');
    assert.ok(copied.length <= 48000); assert.doesNotMatch(copied, /local user|streamed token/);
    assert.deepEqual(await worker('chrome.storage.local.get(null)'), before);
    report.incident = { sample: 'incident-sample.json', lines: copied.split('\n').length, characters: copied.length, summary: parsed.refreshIncident.summary,
      clipboard, collectionCalls: await worker('collectCalls061'), storageUnchanged: true, liveProbes: parsed.tabs.length, writePermissionAdded: false, readbackPermission: 'test profile only' };
    await worker('globalThis.BookmarkDiagnostics={...BookmarkDiagnostics,collect:realCollect061}');
    await send('Target.closeTarget', { targetId: panelTarget.targetId });
  }
  await worker(`chrome.tabs.remove(${tab.id})`);
  assert.deepEqual(await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))'), originalTabs);
  socket.removeEventListener('message', capture);
  report.ownedTabsClosed = true;
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  return report;
}
module.exports = { run };
if (require.main === module) { process.env.WORKBENCH_DIAGNOSTICS_061 = '1'; require('./session-refresh-mv3.cjs'); }
