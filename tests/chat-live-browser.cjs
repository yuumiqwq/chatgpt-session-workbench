'use strict';
const CURRENT_VERSION = require('../manifest.json').version;
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Production scripts, Chrome transport and storage, with local ordinary Chat DOM responses.
// No user browser profile, credentials, private API or real conversation is accessed.
module.exports = async ({ send, command, evaluate, waitFor, socket, output, version }) => {
  const contexts = [];
  const captureContext = e => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.executionContextCreated') contexts.push({ sessionId: m.sessionId, context: m.params.context });
  };
  socket.addEventListener('message', captureContext);
  const runtime = session => async expression => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, session);
    if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const until = async (read, expression) => {
    for (let i = 0; i < 120; i++) { const value = await read(expression); if (value) return value; await sleep(30); }
    throw Error(`Timed out: ${expression}`);
  };
  let worker;
  for (let i = 0; i < 60 && !worker; i++) {
    worker = (await send('Target.getTargets')).targetInfos.find(t => t.type === 'service_worker' && t.url.endsWith('/background.js'));
    if (!worker) await sleep(100);
  }
  assert.ok(worker);
  const { sessionId: workerSession } = await send('Target.attachToTarget', { targetId: worker.targetId, flatten: true });
  const inWorker = runtime(workerSession);
  await until(inWorker, 'typeof repository !== "undefined"');
  const chat = 'https://chatgpt.com/c/12345678-abcd-4000-8000-123456789abc';
  const other = 'https://chatgpt.com/c/87654321-abcd-4000-8000-123456789abc';
  await inWorker(`chrome.storage.local.set({sessionBookmarks:[${JSON.stringify(chat)},${JSON.stringify(other)}].reduce((s,url,i)=>BookmarkModel.addBookmark(s,{url,title:'普通 Chat '+i}),BookmarkModel.emptyState())})`);
  await inWorker(`globalThis.writes=[];chrome.storage.onChanged.addListener((c,a)=>{if(a==='local'&&c.sessionBookmarks)writes.push({at:Date.now(),state:c.sessionBookmarks.newValue})});`);
  const html = `<!doctype html><meta charset="utf-8"><title>Ordinary Chat fixture</title>
    <style>body{font:16px sans-serif}.whitespace-pre-wrap{white-space:pre-wrap}#prompt-textarea{min-height:36px}button{padding:10px}</style>
    <main id="transcript"></main><form><div id="prompt-textarea" contenteditable="true"><p></p></div><button data-testid="send-button" type="submit">发送</button></form>
    <script>
    globalThis.message=(id,author,text,status)=>{
      const a=document.createElement('article');a.dataset.testid='conversation-turn-'+id;
      const m=document.createElement('div');m.dataset.messageAuthorRole=author;m.dataset.messageId=id;
      if(status)m.dataset.messageStatus=status;
      const b=document.createElement('div');b.className='whitespace-pre-wrap';b.textContent=text;m.append(b);a.append(m);transcript.append(a);return a;
    };
    globalThis.user=message('u1','user','历史用户');
    globalThis.answer=message('a1','assistant','初始输出','in_progress');
    globalThis.complete=()=>{answer.querySelector('[data-message-id]').dataset.messageStatus='complete'};
    globalThis.begin=()=>{
      const c=document.querySelector('#prompt-textarea');c.innerHTML='<p>中文</p><p>Café 😀</p>';
      document.querySelector('[data-testid="send-button"]').click();c.innerHTML='<p></p>';
      document.querySelector('form').dispatchEvent(new SubmitEvent('submit',{bubbles:true,cancelable:true}));
    };
    document.querySelector('form').addEventListener('submit',e=>e.preventDefault());
    </script>`;
  const interceptErrors = [];
  const intercept = e => {
    const m = JSON.parse(e.data);
    if (m.method === 'Fetch.requestPaused') send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }], body: Buffer.from(html).toString('base64') }, m.sessionId).catch(error => interceptErrors.push(error.message));
  };
  socket.addEventListener('message', intercept);
  await command('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  await command('Page.navigate', { url: chat });
  await waitFor('document.querySelector("#session-bookmarks-quick")');
  const origin = worker.url.slice(0, worker.url.lastIndexOf('/'));
  const target = await send('Target.createTarget', { url: `${origin}/panel.html` });
  const { sessionId: panelSession } = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  const inPanel = runtime(panelSession);
  await until(inPanel, 'document.querySelectorAll(".bookmark").length===2');
  await inPanel('if(document.querySelector("#tutorial")?.open)document.querySelector("#tutorial-skip").click()');
  const id = `chatgpt:${chat.split('/').at(-1)}`, otherId = `chatgpt:${other.split('/').at(-1)}`;
  const marker = `document.querySelector('[data-bookmark-id="${id}"] .reply-marker')`;
  const otherMarker = `document.querySelector('[data-bookmark-id="${otherId}"] .reply-marker')`;
  const state = `chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks.find(b=>b.id==='${id}').replyState)`;
  const otherState = `chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks.find(b=>b.id==='${otherId}').replyState)`;
  const results = [], latencies = [];
  await until(inWorker, `${state}.then(s=>s?.phase==='generating')`);
  await evaluate('complete()');
  await until(inPanel, `${marker}?.textContent==='!'`);
  results.push('observed generation -> completed -> real panel red marker');
  // Duplicate old page is in a different browser window, with its own content world.
  async function openChat(url) {
    const t = await send('Target.createTarget', { url: 'about:blank', newWindow: true });
    const { sessionId } = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId);
    await send('Page.navigate', { url }, sessionId);
    const read = runtime(sessionId);
    await until(read, 'document.querySelector("#session-bookmarks-quick")');
    return { ...t, sessionId, read };
  }
  const duplicate = await openChat(chat);
  await duplicate.read('complete()'); await sleep(600);
  const second = await openChat(other);
  await second.read('complete()'); await until(inPanel, `${otherMarker}?.textContent==='!'`);
  const otherBefore = await inWorker(otherState);
  // Failure and drafts are only observation triggers.
  await evaluate('begin()'); await sleep(400);
  assert.equal(await inPanel(`${marker}?.textContent`), '!');
  results.push('failed send and cleared composer alone keep red marker');
  // The old user leaves before the send; then the assistant leaves while a placeholder hydrates.
  await evaluate('user.remove()'); await sleep(150);
  await evaluate("begin();answer.remove();globalThis.next=message('u2','user','')"); await sleep(350);
  assert.equal(await inPanel(`${marker}?.textContent`), '!');
  const at = await evaluate("next.querySelector('.whitespace-pre-wrap').innerHTML='<p>中文</p><p>Café 😀</p>';Date.now()");
  await until(inPanel, `!${marker}`); latencies.push(Date.now() - at);
  assert.ok(latencies.at(-1) < 1000);
  assert.equal((await inWorker(state)).userMessageId, 'u2');
  assert.deepEqual(await inWorker(otherState), otherBefore);
  results.push('NFC multiline hydrated user clears red without refresh after predecessor virtualization');
  // A live old content world retries after storage notification and a DOM mutation.
  await duplicate.read("answer.querySelector('[data-message-id]').dataset.messageStatus='in_progress'"); await sleep(200);
  await duplicate.read('complete()'); await sleep(600);
  assert.equal(await inPanel(`${marker}?.textContent || ''`), '');
  assert.equal((await inWorker(state)).userMessageId, 'u2');
  results.push('stale duplicate in another window cannot restore red; other conversation unchanged');
  await evaluate("globalThis.answer=message('a2','assistant','权限请求');const c=document.createElement('div');c.id='permission';c.innerHTML='<button>允许一次</button><button>拒绝</button>';answer.querySelector('[data-message-id]').append(c)");
  await until(inPanel, `${marker}?.textContent==='?'`);
  const permissionAt = await evaluate("for(const b of document.querySelectorAll('#permission button'))b.setAttribute('aria-disabled','true');Date.now()");
  await until(inPanel, `!${marker}`); latencies.push(Date.now() - permissionAt);
  assert.ok(latencies.at(-1) < 1000);
  await evaluate("for(const b of document.querySelectorAll('#permission button'))b.removeAttribute('aria-disabled')");
  await until(inPanel, `${marker}?.textContent==='?'`);
  await evaluate("message('u3','user','继续')");
  await until(inPanel, `!${marker}`);
  results.push('permission shows green; aria-disabled resolution and next committed user each clear it');
  await evaluate("globalThis.answer=message('a3','assistant','生成');const s=document.createElement('button');s.id='stop';s.dataset.testid='stop-button';s.textContent='停止';document.body.append(s)");
  await until(inWorker, `${state}.then(s=>s?.phase==='generating')`);
  await evaluate('document.querySelector("#stop").remove()');
  for (let i = 0; i < 5; i++) {
    await evaluate("answer.querySelector('.whitespace-pre-wrap').textContent+='变化'"); await sleep(130);
    assert.equal(await inPanel(`${marker}?.textContent || ''`), '');
  }
  await until(inPanel, `${marker}?.textContent==='!'`);
  results.push('stop removed + changing response remains candidate; quiet response completes');
  // SPA old nodes and historical nodes with no busy/completion signal stay unmarked.
  const third = 'https://chatgpt.com/c/aaaaaaaa-abcd-4000-8000-123456789abc';
  await inWorker(`repository.dispatch('capture',{url:${JSON.stringify(third)},title:'SPA'})`);
  await evaluate(`history.pushState({},'',${JSON.stringify(third)})`); await sleep(600);
  const thirdState = `chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks.find(b=>b.url===${JSON.stringify(third)}).replyState)`;
  assert.equal(await inWorker(thirdState), undefined);
  await evaluate("transcript.replaceChildren();message('history-user','user','旧记录');message('history-answer','assistant','旧回复，没有完成信号')"); await sleep(650);
  assert.notEqual((await inWorker(thirdState))?.phase, 'complete');
  results.push('SPA retained nodes and unconfirmed historical assistant do not become new completion');
  let diagnostics;
  if (process.env.DIAGNOSTICS_044 === '1') {
    const extensionId = origin.split('://')[1];
    let isolated;
    for (const context of contexts.filter(c => !c.context.auxData?.isDefault)) {
      try {
        const r = await send('Runtime.evaluate', { contextId: context.context.id,
          expression: `globalThis.chrome?.runtime?.id === ${JSON.stringify(extensionId)} && typeof BookmarkDiagnostics !== 'undefined'`, returnByValue: true }, context.sessionId);
        if (r.result?.value) { isolated = context; break; }
      } catch { /* A navigation can have destroyed an earlier context. */ }
    }
    assert.ok(isolated, 'actual extension content isolated world found');
    const inContent = async expression => {
      const r = await send('Runtime.evaluate', { contextId: isolated.context.id, expression, returnByValue: true, awaitPromise: true }, isolated.sessionId);
      if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails));
      return r.result.value;
    };
    await inContent(`globalThis.diagSenders=[];chrome.runtime.onMessage.addListener((m,s)=>{if(m.channel==='session-bookmarks-diagnostics')diagSenders.push({id:s.id,url:s.url,hasTab:!!s.tab});return false;})`);
    // The comprehensive collector remains an internal tool; the public action copies the journal only.
    const incident = await inPanel(`chrome.runtime.sendMessage({channel:'session-bookmarks',action:'collect-diagnostics'})`);
    assert.equal(incident.ok, true); assert.equal(incident.diagnostic.type, 'refresh-incident');
    assert.equal((await inContent('diagSenders')).length, 0);
    const received = { ok: true, diagnostic: await inWorker('BookmarkDiagnostics.collect({browser:chrome,repository,codexStatus,model:BookmarkModel})') };
    assert.ok(received.diagnostic.tabs.length >= 3);
    assert.ok(received.diagnostic.tabs.every(t => t.status === 'ok' && t.version === CURRENT_VERSION && t.collector === 'running'));
    const senders = await inContent('diagSenders');
    assert.ok(senders.length > 0);
    assert.ok(senders.every(s => s.id === extensionId && s.url === `${origin}/background.js` && !s.hasTab));
    assert.equal(await inContent(`new Promise(resolve=>chrome.runtime.sendMessage({channel:'session-bookmarks',action:'collect-diagnostics'},r=>{void chrome.runtime.lastError;resolve(r===undefined)}))`), true);
    const requestsBefore = senders.length;
    const wrongSender = await inPanel(`chrome.tabs.query({url:'https://chatgpt.com/*'}).then(async tabs=>{try{return await chrome.tabs.sendMessage(tabs[0].id,{channel:'session-bookmarks-diagnostics',action:'read'},{frameId:0})??null}catch{return null}})`);
    assert.equal(wrongSender, null);
    results.push('public diagnostics reads journal without page probes; internal collector retains authenticated worker -> content probes; panel direct probe and content collection rejected');

    // Delay only the test worker response so payload arrives after transient
    // activation expires. The page code and Clipboard API remain production.
    await inWorker(`globalThis.realCollect=BookmarkDiagnostics.collectIncident;globalThis.BookmarkDiagnostics={...BookmarkDiagnostics,collectIncident:async options=>{const value=await realCollect(options);await new Promise(r=>setTimeout(r,5500));return value}}`);
    await send('Page.bringToFront', {}, panelSession);
    await inPanel(`document.querySelector('#settings-toggle').click();globalThis.copyProbe={};const originalWrite=navigator.clipboard.write.bind(navigator.clipboard);navigator.clipboard.write=items=>{copyProbe.startedAt=Date.now();copyProbe.activeAtStart=navigator.userActivation.isActive;return originalWrite(items).then(()=>{copyProbe.finishedAt=Date.now();copyProbe.activeAtFinish=navigator.userActivation.isActive;copyProbe.ok=true},error=>{copyProbe.error=error.name;throw error})}`);
    const point = await inPanel(`(()=>{const r=document.querySelector('#copy-diagnostics').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point }, panelSession);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point }, panelSession);
    await sleep(6500);
    const copy = await inPanel('copyProbe');
    assert.equal(copy.activeAtStart, true); assert.equal(copy.ok, true, JSON.stringify(copy));
    assert.ok(copy.finishedAt - copy.startedAt >= 5500);
    assert.equal(copy.activeAtFinish, false);
    // Reading is test-only and is granted only to this isolated profile, after
    // the production write already succeeded without extra permissions.
    await send('Browser.grantPermissions', { origin, permissions: ['clipboardReadWrite'] });
    const copied = await inPanel('navigator.clipboard.readText()');
    const parsed = JSON.parse(copied);
    assert.equal(parsed.version, CURRENT_VERSION); assert.equal(parsed.type, 'refresh-incident'); assert.equal(parsed.tabs, undefined);
    assert.ok(!/\"(?:text|content|cookies|token|stack|title)\"\s*:/.test(copied));
    await send('Browser.resetPermissions');
    await inWorker('globalThis.BookmarkDiagnostics={...BookmarkDiagnostics,collectIncident:realCollect}');
    diagnostics = { senderURL: senders[0].url, contentVersion: received.diagnostic.tabs[0].version,
      pageCount: received.diagnostic.tabs.length, clipboard: copy, copiedSchema: parsed.schema,
      explicitTestRequestsBeforeCopy: requestsBefore, writePermissionAdded: false, readbackPermission: 'isolated-test-only' };
    results.push('production clipboard.write invoked with active gesture and Promise<Blob>; real write and JSON readback after 5.5s with expired activation');
  }
  assert.deepEqual(await inWorker(otherState), otherBefore);
  assert.deepEqual(interceptErrors, []);
  const report = { browser: version.product, mode: 'isolated MV3 + ordinary Chat DOM fixture + real runtime/storage/panel',
    cases: results.length, results, clearLatencyMs: latencies, diagnostics, realUserSessionTested: false };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  socket.removeEventListener('message', intercept);
  socket.removeEventListener('message', captureContext);
};
