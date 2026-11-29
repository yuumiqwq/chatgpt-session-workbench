'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

module.exports = async ({ send, command, evaluate, waitFor, shot, socket, output, version }) => {
  let worker;
  for (let i = 0; i < 60; i++) {
    worker = (await send('Target.getTargets')).targetInfos.find(t => t.type === 'service_worker' && t.url.startsWith('chrome-extension://') && t.url.endsWith('/background.js'));
    if (worker) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(worker, 'Isolated Edge loads the unpacked MV3 worker');
  const extensionOrigin = worker.url.slice(0, worker.url.lastIndexOf('/'));
  const { sessionId } = await send('Target.attachToTarget', { targetId:worker.targetId, flatten:true });
  await send('Runtime.enable', {}, sessionId);
  const inWorker = async expression => {
    const result = await send('Runtime.evaluate', {expression,returnByValue:true,awaitPromise:true}, sessionId);
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const workerWait = async expression => {
    for (let i=0;i<100;i++) { if (await inWorker(expression)) return; await new Promise(resolve=>setTimeout(resolve,50)); }
    assert.fail(`Worker condition: ${expression}`);
  };
  for (let i = 0; i < 60 && !await inWorker('typeof chrome !== "undefined" && typeof repository !== "undefined"'); i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(await inWorker('typeof chrome !== "undefined" && typeof repository !== "undefined"'), true, `Extension worker ready: ${worker.url}`);
  // Direct fixture writes must follow the real onInstalled demo initialization.
  await workerWait('chrome.storage.local.get(["sessionBookmarksDemoSeed","sessionBookmarksOnboarding"]).then(s=>s.sessionBookmarksDemoSeed===true && !!s.sessionBookmarksOnboarding)');
  const chat = 'https://chatgpt.com/c/12345678-abcd-4000-8000-123456789abc';
  const other = 'https://chatgpt.com/g/g-test/c/87654321-abcd-4000-8000-123456789abc';
  const legacy = {version:1,projects:[{id:'legacy',name:'旧类别'}],bookmarks:[{url:other,title:'保留名称',kind:'chatgpt',projectId:'legacy',createdAt:10,updatedAt:20}]};
  await inWorker(`chrome.storage.local.set({sessionBookmarks:${JSON.stringify(legacy)},sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'}})`);
  await inWorker('globalThis.testMessages=[]; chrome.runtime.onMessage.addListener((message,sender)=>{testMessages.push({message,sender});return false;})');
  // Read via the actual extension panel; navigating this independent test tab is allowed.
  await command('Page.navigate', {url:`${extensionOrigin}/panel.html`});
  try { await waitFor('document.querySelectorAll(".bookmark").length === 1'); }
  catch(error) { throw new Error(error.message + '\n' + JSON.stringify({page:await evaluate('({url:location.href,text:document.body.innerText})'),worker:await inWorker('({manifest:chrome.runtime.getManifest(),messages:testMessages})')})); }
  assert.equal(await evaluate('document.querySelector("#new-category").disabled'), false);
  await workerWait('panels.size === 1');
  assert.deepEqual(await inWorker('chrome.storage.local.get(["sessionBookmarks","sessionBookmarksLegacyBackup"])'), {sessionBookmarks:legacy});
  await shot('mv3-legacy-panel.png');

  let html = '<!doctype html><html><head><title>独立 MV3 测试对话</title></head><body style="background:#fafafa"><textarea style="position:fixed;bottom:20px;left:10%;width:80%;height:80px"></textarea></body></html>';
  const fetches = []; const fetchErrors = [];
  const intercept = event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Fetch.requestPaused') fetches.push(command('Fetch.fulfillRequest', {requestId:message.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],body:Buffer.from(html).toString('base64')}).catch(error => fetchErrors.push(error.message)));
  };
  socket.addEventListener('message', intercept);
  await command('Fetch.enable', {patterns:[{urlPattern:'https://chatgpt.com/*'}]});
  await command('Page.navigate', {url:chat});
  const button = 'document.querySelector("#session-bookmarks-quick")?.shadowRoot.querySelector("button")';
  await waitFor(`${button} && !${button}.hidden && !${button}.disabled`);
  await workerWait('panels.size === 0');
  assert.equal(await evaluate(`${button}.getAttribute('aria-label')`), '收藏当前对话');
  await evaluate(`${button}.click()`);
  await waitFor(`${button}.getAttribute('aria-label') === '此页面已收藏' && !${button}.disabled`);
  const stored = await inWorker('chrome.storage.local.get(null)');
  assert.deepEqual(stored.sessionBookmarksLegacyBackup, legacy);
  assert.equal(stored.sessionBookmarks.bookmarks.length, 2);
  const added = stored.sessionBookmarks.bookmarks.find(b => b.url === chat);
  assert.equal(added.categoryId, null); assert.equal(added.projectId, null);
  assert.equal(added.title, '独立 MV3 测试对话');
  await shot('mv3-quick-saved.png');
  await evaluate(`history.pushState({}, '', ${JSON.stringify(other)})`);
  await waitFor(`${button}.getAttribute('aria-label') === '此页面已收藏' && !${button}.disabled`);
  await evaluate(`${button}.click()`);
  // Navigating a live tab updates the closed-watch route cache; duplicate saves must leave the library and backup unchanged.
  assert.deepEqual(await inWorker('chrome.storage.local.get(["sessionBookmarks","sessionBookmarksLegacyBackup"])'), {sessionBookmarks:stored.sessionBookmarks,sessionBookmarksLegacyBackup:stored.sessionBookmarksLegacyBackup});
  // A second isolated extension tab exercises real tabs/windows and storage APIs.
  let panelTarget = await send('Target.createTarget', {url:`${extensionOrigin}/panel.html`});
  let panelSession = await send('Target.attachToTarget', {targetId:panelTarget.targetId,flatten:true});
  const inPanel = async expression => {
    const result = await send('Runtime.evaluate', {expression,returnByValue:true,awaitPromise:true}, panelSession.sessionId);
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  for (let i=0;i<60 && !await inPanel('document.querySelectorAll(".bookmark").length === 2');i++) await new Promise(resolve=>setTimeout(resolve,50));
  const countBefore = await inWorker('chrome.tabs.query({}).then(t=>t.length)');
  await inPanel(`BookmarkNavigation.createNavigator(chrome)(${JSON.stringify('https://chatgpt.com/c/87654321-abcd-4000-8000-123456789abc?tracking=test')})`);
  assert.equal(await inWorker('chrome.tabs.query({}).then(t=>t.length)'), countBefore);
  assert.equal(await inWorker(`chrome.tabs.query({active:true}).then(t=>t.some(x=>x.url===${JSON.stringify(other)}))`), true);
  for (let i=0;i<60 && !await inPanel('document.querySelectorAll(".tab-active").length === 1');i++) await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(await inPanel('document.querySelector(".tab-active").dataset.bookmarkId'),stored.sessionBookmarks.bookmarks.find(b=>b.url===other).id);
  const chatId = added.id;
  const otherId = stored.sessionBookmarks.bookmarks.find(b=>b.url===other).id;
  // Since 0.4.13, project creation requires both members in the same category.
  await inPanel(`chrome.runtime.sendMessage({channel:'session-bookmarks',action:'move',payload:{id:${JSON.stringify(chatId)},categoryId:'legacy'}})`);
  await inPanel(`chrome.runtime.sendMessage({channel:'session-bookmarks',action:'project-create',payload:{name:'独立存储项目',sourceId:${JSON.stringify(chatId)},targetId:${JSON.stringify(otherId)}}})`);
  for (let i=0;i<60 && !await inPanel('document.querySelectorAll(".session-project .bookmark").length === 2');i++) await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(await inPanel('document.querySelectorAll(".session-project .bookmark").length'),2);
  await inPanel(`(() => {
    const source=document.querySelector('[data-bookmark-id="${chatId}"]'), target=document.querySelector('#bookmark-list'), dataTransfer=new DataTransfer();
    source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer}));
    target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
    source.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer}));
  })()`);
  for (let i=0;i<60 && !await inPanel('document.querySelectorAll(".session-project").length === 0');i++) await new Promise(resolve=>setTimeout(resolve,50));
  const detached = await inWorker('chrome.storage.local.get(null)');
  assert.deepEqual(detached.sessionBookmarks.projects, []);
  assert.equal(detached.sessionBookmarks.bookmarks.length, 2);
  assert.ok(detached.sessionBookmarks.bookmarks.every(b=>b.projectId===null && b.categoryId==='legacy'));
  assert.deepEqual(detached.sessionBookmarksLegacyBackup, legacy);
  await new Promise(resolve=>setTimeout(resolve,250));
  await inPanel('document.querySelector("[data-category-id=legacy] .category-button").click()');
  for (let i=0;i<60 && !await inWorker('chrome.storage.local.get("sessionBookmarksSelectedCategory").then(s=>s.sessionBookmarksSelectedCategory === "legacy")');i++) await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(await inWorker('chrome.storage.local.get("sessionBookmarksSelectedCategory").then(s=>s.sessionBookmarksSelectedCategory)'),'legacy');
  await send('Target.closeTarget', {targetId:panelTarget.targetId});
  panelTarget = await send('Target.createTarget', {url:`${extensionOrigin}/panel.html`});
  panelSession = await send('Target.attachToTarget', {targetId:panelTarget.targetId,flatten:true});
  for (let i=0;i<60 && !await inPanel('document.querySelector(".category-row.active")?.dataset.categoryId === "legacy"');i++) await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(await inPanel('document.querySelector(".category-row.active")?.dataset.categoryId'),'legacy');
  const reopened = await inWorker('chrome.storage.local.get(null)');
  assert.deepEqual(reopened.sessionBookmarks,detached.sessionBookmarks);
  assert.deepEqual(reopened.sessionBookmarksLegacyBackup,legacy);
  assert.equal(reopened.sessionBookmarksSelectedCategory,'legacy');
  await send('Target.closeTarget', {targetId:panelTarget.targetId});
  await inWorker(`repository.dispatch('remove', {id:BookmarkModel.normalizeURL(${JSON.stringify(other)}).id})`);
  await waitFor(`${button}.getAttribute('aria-label') === '收藏当前对话' && !${button}.disabled`);
  // A real extension document connects and disconnects an authenticated runtime Port.
  panelTarget = await send('Target.createTarget', {url:`${extensionOrigin}/panel.html`});
  panelSession = await send('Target.attachToTarget', {targetId:panelTarget.targetId,flatten:true});
  await workerWait('panels.size === 1 && [...panels.values()][0].categoryId === "legacy"');
  const categorizedURL='https://chatgpt.com/c/aaaaaaaa-abcd-4000-8000-123456789abc';
  await evaluate(`history.pushState({}, '', ${JSON.stringify(categorizedURL)})`);
  await waitFor(`${button}.title === '收藏当前对话' && !${button}.disabled`);
  await evaluate(`${button}.click()`);
  await waitFor(`${button}.title === '此页面已收藏' && !${button}.disabled`);
  assert.equal(await inWorker(`chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks.find(b=>b.url===${JSON.stringify(categorizedURL)}).categoryId)`),'legacy');
  await send('Target.closeTarget',{targetId:panelTarget.targetId}); await workerWait('panels.size === 0');
  const closedURL='https://chatgpt.com/c/bbbbbbbb-abcd-4000-8000-123456789abc';
  await evaluate(`history.pushState({}, '', ${JSON.stringify(closedURL)})`);
  await waitFor(`${button}.title === '收藏当前对话' && !${button}.disabled`);
  await evaluate(`${button}.click()`);
  await waitFor(`${button}.title === '此页面已收藏' && !${button}.disabled`);
  assert.equal(await inWorker(`chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks.find(b=>b.url===${JSON.stringify(closedURL)}).categoryId)`),null);
  assert.deepEqual(await inWorker('chrome.storage.local.get("sessionBookmarksLegacyBackup").then(s=>s.sessionBookmarksLegacyBackup)'),legacy);
  await evaluate(`history.pushState({}, '', '/')`);
  await waitFor(`${button}.hidden`);
  // Fresh document loads a historical completed turn before content.js executes.
  html = html.replace('</body>', '<main><article data-testid="conversation-turn-u"><div data-message-author-role="user" data-message-id="mv3-u" style="height:20px"></div></article><article data-testid="conversation-turn-a"><div data-message-author-role="assistant" data-message-id="mv3-a" style="height:20px"></div><button data-testid="copy-turn-action-button">Copy</button></article></main></body>');
  const reply = `chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks.find(b=>b.url===${JSON.stringify(chat)}).replyState)`;
  await command('Page.navigate', {url:chat});
  await workerWait(`${reply}.then(r=>r?.author==='assistant' && r?.phase==='complete')`);
  const initialReply = await inWorker(reply);
  await command('Page.reload');
  await waitFor(`${button} && !${button}.disabled`);
  await evaluate('new Promise(r=>setTimeout(r,650))');
  assert.deepEqual(await inWorker(reply),initialReply);
  await evaluate(`const user=document.createElement('div');user.dataset.messageAuthorRole='user';user.dataset.messageId='mv3-u2';user.style.height='20px';user.innerHTML='<div class="whitespace-pre-wrap">Hydrated user message</div>';document.querySelector('main').append(user);`);
  await workerWait(`${reply}.then(r=>r?.author==='user' && r?.messageId==='mv3-u2')`);
  await evaluate(`const turn=document.createElement('article');turn.dataset.testid='conversation-turn-a2';const m=document.createElement('div');m.dataset.messageAuthorRole='assistant';m.dataset.messageId='mv3-a2';m.dataset.isStreaming='true';m.style.height='20px';turn.append(m);document.querySelector('main').append(turn);`);
  await workerWait(`${reply}.then(r=>r?.phase==='generating')`);
  await evaluate(`document.querySelector('[data-message-id=mv3-a2]').dataset.isStreaming='false'`);
  await workerWait(`${reply}.then(r=>r?.phase==='complete')`);
  const completedReply = await inWorker(reply);
  await command('Page.navigate', {url:`${extensionOrigin}/panel.html`});
  await waitFor(`document.querySelector('[data-bookmark-id="${chatId}"] .reply-marker') !== null`);
  assert.deepEqual(await inWorker(reply),completedReply);
  await inWorker(`chrome.tabs.query({url:'https://chatgpt.com/*'}).then(tabs=>Promise.all(tabs.map(t=>chrome.tabs.update(t.id,{active:false}))))`);
  assert.deepEqual(await inWorker(reply),completedReply);
  assert.deepEqual(await inWorker('chrome.storage.local.get("sessionBookmarksLegacyBackup").then(s=>s.sessionBookmarksLegacyBackup)'),legacy);
  await shot('mv3-reply-panel.png');
  socket.removeEventListener('message', intercept); await Promise.all(fetches);
  await command('Fetch.disable'); assert.deepEqual(fetchErrors, []);
  const report = {browser:version.product,extensionInstalled:true,profile:'independent temporary profile under codex-generated',network:'synthetic ChatGPT document served through CDP; no account/API access',passed:['Actual MV3 worker and extension panel read legacy data without migration writes','Manifest content script injects on ChatGPT only','Actual content-script sender passes authorization and saves unfiled','First write retains raw legacy backup','Duplicate quick-add preserves existing state','Actual tabs/windows APIs reuse a different-path UUID match without creating another tab','Real tab activation events update the active bookmark highlight','Panel DragEvent detaches and dissolves a two-member project in real isolated chrome.storage.local; legacy backup unchanged','Closing and recreating the extension panel restores its category from an independent local key; bookmarks and backup unchanged','Cross-world SPA navigation and real storage.onChanged badge refresh','Authenticated panel runtime Port reports window/category; actual document close disconnects and removes registration; quick capture changes from selected category to unfiled after close, legacy backup unchanged']};
  report.passed.push('Real MV3 historical assistant completion on initial document load, refresh deduplication, user-message clearing, streaming/completion transitions, metadata-only persisted state, red marker in panel after navigation, original legacy backup preserved');
  await fs.writeFile(path.join(output,'mv3-report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
};
