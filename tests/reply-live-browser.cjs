'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

module.exports = async ({ send, command, evaluate, waitFor, socket, output, version }) => {
  let worker;
  for (let i = 0; i < 60 && !worker; i++) {
    worker = (await send('Target.getTargets')).targetInfos.find(t => t.type === 'service_worker' && t.url.endsWith('/background.js'));
    if (!worker) await sleep(100);
  }
  assert.ok(worker, 'production MV3 worker loaded in isolated profile');
  const { sessionId: workerSession } = await send('Target.attachToTarget', { targetId: worker.targetId, flatten: true });
  const runtime = session => async expression => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, session);
    if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const inWorker = runtime(workerSession);
  const until = async (read, expression) => {
    for (let i = 0; i < 100; i++) { const value = await read(expression); if (value) return value; await sleep(30); }
    throw Error(`Timed out: ${expression}`);
  };
  const chat = 'https://chatgpt.com/c/12345678-abcd-4000-8000-123456789abc';
  await until(inWorker, 'typeof repository !== "undefined"');
  await inWorker(`chrome.storage.local.set({sessionBookmarks:BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:${JSON.stringify(chat)},title:'异步发送隔离测试'})})`);
  await inWorker(`globalThis.replyWrites=[];globalThis.replyRequests=[];
    chrome.storage.onChanged.addListener((c,a)=>{if(a==='local'&&c.sessionBookmarks)replyWrites.push({at:Date.now(),state:c.sessionBookmarks.newValue.bookmarks[0]?.replyState})});
    chrome.runtime.onMessage.addListener(m=>{if(m.channel==='session-bookmarks-reply')replyRequests.push({at:Date.now(),...m});return false;})`);
  // All ChatGPT requests in this synthetic target are fulfilled locally, before network.
  const html = `<!doctype html><meta charset="utf-8"><title>独立 Chat DOM 测试</title>
    <style>body{font:16px sans-serif}h4{margin:10px}#composer{min-height:30px;border:1px solid gray}button{padding:10px}</style>
    <main id="transcript"></main><form id="form"><div id="composer" class="ProseMirror" contenteditable="true" data-composer-markdown role="textbox" aria-label="询问 ChatGPT">中文第二行</div><button id="send" aria-label="发送消息" type="submit">发送</button></form>
    <script>
    const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc';
    globalThis.turn=(n,text,assistant=false)=>{
      const outer=document.createElement('div');outer.dataset.turnKey=uuid(n);
      outer.innerHTML='<div data-content-search-turn-key="fallback-turn-'+n+'"><div><div data-talvt-turn-state="in_progress"><div class="content"><div><h4>你说：</h4><div class="group/user-message"><div class="w-full" data-content-search-unit-key="fallback-turn-'+n+':0:user"><div class="group/user-message"><div data-user-message-bubble="true"><div class="text"></div></div></div></div></div></div></div></div></div></div>';
      outer.querySelector('.text').textContent=text;document.querySelector('#transcript').append(outer);
      if(assistant)finish(outer);return outer;
    };
    globalThis.finish=outer=>{
      const block=document.createElement('div');block.style.display='contents';block.innerHTML='<span hidden data-chatgpt-agent-turn-start></span><div>合成助手输出</div>';
      outer.querySelector('.content').append(block);outer.querySelector('[data-talvt-turn-state]').setAttribute('data-talvt-turn-state','complete');
    };
    globalThis.current=turn(1,'历史用户',true);
    document.querySelector('#form').addEventListener('submit',e=>e.preventDefault());
    globalThis.startSend=(n,text)=>{
      const input=document.querySelector('#composer');input.textContent=text;
      document.querySelector('#send').click();input.textContent='';
      ${process.env.REPLY_BASELINE === 'hydrate' ? '' : "document.querySelector('#form').dispatchEvent(new SubmitEvent('submit',{bubbles:true,cancelable:true,submitter:document.querySelector('#send')}));"}
      globalThis.old=current;current.remove();current=turn(n,'');globalThis.mountedAt=Date.now();
    };
    globalThis.hydrate=text=>{current.querySelector('.text').innerHTML='<div></div><p></p>';current.querySelector('.text div').textContent=text;globalThis.hydratedAt=Date.now();};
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
  await send('Emulation.setDeviceMetricsOverride', { width: 380, height: 700, deviceScaleFactor: 1, mobile: false }, panelSession);
  await until(inPanel, 'document.querySelector(".reply-marker")?.textContent==="!"');
  await inPanel('if(document.querySelector("#tutorial")?.open)document.querySelector("#tutorial-skip").click()');
  await until(inPanel, '!document.querySelector("#tutorial")?.open');
  await inPanel(`globalThis.markers=[];new MutationObserver(()=>{const value=document.querySelector('.reply-marker')?.textContent||'';if(markers.at(-1)?.value!==value)markers.push({at:Date.now(),value});}).observe(document.querySelector('#bookmark-list'),{subtree:true,childList:true,characterData:true});`);
  const screenshot = async name => {
    const r = await send('Page.captureScreenshot', { format: 'png' }, panelSession);
    await fs.writeFile(path.join(output, name + '.png'), Buffer.from(r.data, 'base64'));
  };
  const state = `chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks[0].replyState)`;
  const results = [];
  await screenshot('01-completed');
  // A failed send has no user-message DOM confirmation.
  await evaluate('document.querySelector("#send").click()'); await sleep(350);
  assert.equal(await inPanel('document.querySelector(".reply-marker")?.textContent'), '!');
  for (const n of [2, 3]) {
    await evaluate(`startSend(${n},${JSON.stringify(`中文\n第二行${n}`)})`); await sleep(350);
    if (process.env.REPLY_BASELINE === '1') {
      await screenshot('baseline-empty-node');
      await fs.writeFile(path.join(output, 'baseline.json'), JSON.stringify({ state: await inWorker(state), requests: await inWorker('replyRequests'), writes: await inWorker('replyWrites'), marker: await inPanel('document.querySelector(".reply-marker")?.textContent || ""') }, null, 2));
    }
    assert.equal(await inPanel('document.querySelector(".reply-marker")?.textContent'), '!', 'empty placeholder does not clear');
    await evaluate(`hydrate(${JSON.stringify(`中文\n第二行${n}`)})`);
    const hydratedAt = await evaluate('hydratedAt');
    let cleared = false;
    try { await until(inPanel, '!document.querySelector(".reply-marker")'); cleared = true; } catch (error) {
      await screenshot('failure-after-hydration');
      await fs.writeFile(path.join(output, 'failure.json'), JSON.stringify({ error: error.message, state: await inWorker(state), requests: await inWorker('replyRequests'), writes: await inWorker('replyWrites'), hydratedAt }, null, 2));
      throw error;
    }
    const panelAt = await inPanel('markers.findLast(m=>m.value==="").at');
    const written = await inWorker('replyWrites.findLast(w=>w.state?.author==="user")');
    assert.equal(written.state.author, 'user');
    assert.ok(panelAt - hydratedAt < 300, `clear uses the short mutation batch: ${panelAt - hydratedAt}ms`);
    results.push({ turn: n, cleared, storageLatencyMs: written.at - hydratedAt, panelLatencyMs: panelAt - hydratedAt });
    await screenshot(`0${n}-sent-cleared`);
    await evaluate('document.querySelector("#transcript").append(old)'); await sleep(400);
    assert.equal(await inPanel('document.querySelector(".reply-marker")?.textContent || ""'), '', 'old completed React node cannot restore red');
    await evaluate('old.remove()');
    await evaluate('finish(current)');
    await until(inPanel, 'document.querySelector(".reply-marker")?.textContent==="!"');
  }
  await evaluate(`current.querySelector('[data-talvt-turn-state]').setAttribute('data-talvt-turn-state','in_progress');const card=document.createElement('div');card.id='permission';card.innerHTML='<button>允许一次</button><button>拒绝</button>';current.querySelector('.content').append(card);`);
  await until(inPanel, 'document.querySelector(".reply-marker")?.textContent==="?"');
  await screenshot('04-permission');
  const permissionAt = await evaluate(`document.querySelector('#permission').remove();current.querySelector('[data-talvt-turn-state]').setAttribute('data-talvt-turn-state','pending');Date.now()`);
  await until(inPanel, '!document.querySelector(".reply-marker")');
  const permissionLatencyMs = await inPanel('markers.findLast(m=>m.value==="").at') - permissionAt;
  assert.ok(permissionLatencyMs < 300);
  assert.equal((await inWorker(state)).phase, 'unknown');
  await screenshot('05-permission-cleared');
  assert.equal(await evaluate('location.href'), chat, 'no navigation/reload needed');
  assert.deepEqual(interceptErrors, []);
  const report = { browser: version.product, mode: 'isolated unpacked MV3; production content/background/panel; real isolated local storage; synthetic intercepted Chat DOM',
    results, permissionLatencyMs, writes: await inWorker('replyWrites'), requests: await inWorker('replyRequests'), markers: await inPanel('markers'), realUserSessionTested: false };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ browser: report.browser, results, permissionLatencyMs }, null, 2));
  socket.removeEventListener('message', intercept);
};
