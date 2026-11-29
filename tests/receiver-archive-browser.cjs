'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const uuid = n => `${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
const chat = n => `https://chatgpt.com/c/${uuid(n)}`;
const url = chat(75), id = `chatgpt:${uuid(75)}`;
let requests = 0;
function serve(req, res) {
  if (req.url !== `/c/${uuid(75)}`) return false;
  requests++;
  return require('./markers-browser.cjs').serve(req, res);
}
async function run({ send, runtime, until, worker, target, origin, version, output, socket, extensionRoot, root, setWorker }) {
  const baseline = process.env.WORKBENCH_BASELINE === '1';
  const report = { browser: version.product, baseline, startingVersion: await worker('chrome.runtime.getManifest().version'), phases: [] };
  assert.equal(report.startingVersion, '0.4.22');
  await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarksSelectedCategory:'all',
    sessionBookmarks:BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:${JSON.stringify(url)},title:'Upgrade active page'})})`);
  const tab = await worker(`chrome.tabs.create({url:${JSON.stringify(url)},active:true})`);
  const pageTarget = await until(async () => (await send('Target.getTargets')).targetInfos.find(t => t.type === 'page' && t.url === url), Boolean, 'chat page');
  const pageSession = (await send('Target.attachToTarget', { targetId: pageTarget.targetId, flatten: true })).sessionId;
  const page = runtime(pageSession);
  await until(() => page('typeof turn'), value => value === 'function', 'fixture');
  await page(`turn(2,'complete');document.querySelector('[data-talvt-turn-state]').insertAdjacentHTML('beforeend','<button aria-label="复制">复制</button>')`);
  const read = () => worker(`chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks.find(b=>b.id===${JSON.stringify(id)})?.replyState)`);
  const old = await until(read, value => value?.phase === 'complete', 'old complete state');
  report.old = old;
  const saved = await worker(`chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks)`);
  // Hold the old record outside storage until the replacement worker is instrumented.
  // This prevents the update event from winning the test's intentionally missing-receiver window.
  await worker('chrome.storage.local.set({sessionBookmarks:BookmarkModel.emptyState()})');
  const before = await page('({timeOrigin:performance.timeOrigin,url:location.href,loads:performance.getEntriesByType("navigation").length})');
  if (!baseline) {
    assert.notEqual(extensionRoot, root, 'upgrade only modifies the isolated staged extension');
    for (const file of ['background.js', 'content.js', 'diagnostics.js', 'manifest.json', 'model.js', 'opened-refresh.js', 'panel.js', 'panel.css', 'repository.js', 'receiver-recovery.js']) {
      await fs.copyFile(path.join(root, file), path.join(extensionRoot, file));
    }
  }
  await worker('setTimeout(()=>chrome.runtime.reload(),100);true');
  const replacement = await until(async () => (await send('Target.getTargets')).targetInfos.find(t => t.type === 'service_worker' && t.url === target.url && t.targetId !== target.targetId), Boolean, 'updated worker');
  worker = runtime((await send('Target.attachToTarget', { targetId: replacement.targetId, flatten: true })).sessionId);
  setWorker(worker);
  await until(() => worker('typeof repository'), value => value === 'object', 'updated repository');
  report.version = await worker('chrome.runtime.getManifest().version');
  report.missing = await worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-refresh',action:'health'},{frameId:0}).then(r=>({receipt:r}),e=>({error:e.message}))`);
  assert.match(report.missing.error, /receiving end does not exist/i);
  await page(`turn(3,'in_progress',true);document.querySelector('main').insertAdjacentHTML('beforeend','<button data-testid="stop-button" style="background:pink">停止</button>');document.querySelector('textarea').value='draft survives upgrade';window.fixtureIdentity='same-document'`);
  if (!baseline) await worker(`(()=>{
    globalThis.recoveryTrace={injections:[],reloads:[],updates:[]};
    const execute=chrome.scripting.executeScript.bind(chrome.scripting);globalThis.releaseInjection=null;
    let held=true;chrome.scripting.executeScript=async options=>{recoveryTrace.injections.push({target:options.target,files:options.files||null});
      if(held){held=false;await new Promise(resolve=>globalThis.releaseInjection=resolve);}return execute(options);};
    for(const method of ['reload','update']){const original=chrome.tabs[method].bind(chrome.tabs);chrome.tabs[method]=async(...args)=>{
      recoveryTrace[method==='reload'?'reloads':'updates'].push(args);return original(...args);};}
  })()`);
  await worker(`chrome.storage.local.set({sessionBookmarks:${JSON.stringify(saved)}})`);
  // The chat remains selected in its original window while the panel uses a separate test window.
  const panelWindow = await worker(`chrome.windows.create({url:${JSON.stringify(origin + '/panel.html')},focused:false,width:1000,height:800})`);
  const panelTarget = await until(async () => (await send('Target.getTargets')).targetInfos.find(t => t.url === `${origin}/panel.html`), Boolean, 'panel target');
  const panelSession = (await send('Target.attachToTarget', { targetId: panelTarget.targetId, flatten: true })).sessionId;
  const panel = runtime(panelSession);
  await until(() => panel('document.querySelectorAll(".bookmark").length'), n => n === 1, 'saved panel row');
  const visual = () => panel(`(()=>{const row=document.querySelector('[data-bookmark-id="${id}"]');return {red:row?.querySelector('.reply-marker')?.textContent||null,unknown:!!row?.querySelector('.receiver-unavailable'),title:row?.querySelector('.bookmark-link')?.title}})()`);
  if (!baseline) await until(() => worker('typeof releaseInjection'), value => value === 'function', 'blocked injection');
  report.disconnected = await visual();
  report.selectedDuringLoss = await worker(`chrome.tabs.get(${tab.id}).then(t=>({active:t.active,windowId:t.windowId}))`);
  assert.equal(report.selectedDuringLoss.active, true);
  await fs.writeFile(path.join(output, 'disconnected.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, panelSession)).data, 'base64'));
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  assert.equal(report.disconnected.red, '!', 'transport loss alone retains confirmed completion');
  assert.equal(report.disconnected.unknown, false);
  if (baseline) throw Error('baseline unexpectedly satisfied receiver recovery');
  await worker('releaseInjection();true');
  const recovered = await until(() => worker(`receivers.health(${tab.id})`), r => r?.status === 'available', 'recovered receiver');
  assert.ok(recovered.history.some(e => e.reason === 'receiver-unavailable'));
  assert.ok(recovered.history.some(e => e.reason === 'recovered'));
  await until(read, r => r?.phase === 'generating', 'generating acknowledgement');
  await until(visual, r => !r.unknown && r.red === null, 'generating panel');
  report.phases.push({ phase: 'generating', visual: await visual(), saved: await read() });
  await page(`document.querySelector('[data-testid="stop-button"]').remove();permission()`);
  await until(read, r => r?.phase === 'awaiting_permission', 'permission acknowledgement');
  await until(visual, r => r.red === '?', 'permission panel');
  report.phases.push({ phase: 'awaiting_permission', visual: await visual() });
  await page(`document.querySelectorAll('#permission button').forEach(b=>b.disabled=true)`);
  await until(read, r => r?.phase === 'generating', 'resumed generation');
  await page(`document.querySelector('#permission').remove();document.querySelector('[data-talvt-turn-state]').dataset.talvtTurnState='complete'`);
  await until(read, r => r?.phase === 'complete', 'completed acknowledgement');
  await until(visual, r => r.red === '!' && !r.unknown, 'completed red restored');
  report.phases.push({ phase: 'complete', visual: await visual() });
  const after = await page('({timeOrigin:performance.timeOrigin,url:location.href,loads:performance.getEntriesByType("navigation").length,draft:document.querySelector("textarea").value,identity:fixtureIdentity})');
  assert.equal(after.timeOrigin, before.timeOrigin); assert.equal(after.url, before.url);
  assert.equal(after.draft, 'draft survives upgrade'); assert.equal(after.identity, 'same-document'); assert.equal(requests, 1);
  report.document = { before, after, requests };
  const injectedDocument = recovered.browserDocumentId;
  await worker(`chrome.scripting.executeScript({target:{tabId:${tab.id},documentIds:[${JSON.stringify(injectedDocument)}]},files:['content.js']})`);
  assert.equal(await page('document.querySelectorAll("#session-bookmarks-quick").length'), 1);
  report.recovery = await worker(`BookmarkDiagnostics.collect({browser:chrome,repository,codexStatus,model:BookmarkModel,backgroundVersion:BACKGROUND_VERSION,targetId:${JSON.stringify(id)},receiverHealth:id=>receivers.health(id)})`);
  report.trace = await worker('recoveryTrace'); assert.deepEqual(report.trace.reloads, []); assert.deepEqual(report.trace.updates, []);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));

  async function click(selector) {
    const point = await panel(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point }, panelSession);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point }, panelSession);
  }
  await send('Page.bringToFront', {}, panelSession);
  await worker(`(async()=>{await repository.dispatch('category-create',{name:'Restore target'});await repository.dispatch('remove',{id:${JSON.stringify(id)}});})()`);
  const category = await worker(`repository.dispatch('load').then(r=>r.state.categories[0].id)`);
  await click('#filter-removed'); await until(() => panel('document.querySelectorAll(".archived-bookmark").length'), n => n === 1, 'archived row');
  report.archiveHeight = await panel('document.querySelector(".archived-bookmark").getBoundingClientRect().height');
  const archive = await worker(`repository.dispatch('archive-load').then(r=>r.archive)`);
  await click(`[data-focus-key="archive-edit:${archive[0].id}"]`);
  assert.equal(await panel('document.querySelector("#delete-button").textContent'), '恢复');
  assert.equal(await panel('getComputedStyle(document.querySelector("#delete-button")).color'), 'rgb(39, 128, 69)');
  await panel(`document.querySelector('[name="title"]').value='Edited recovery';document.querySelector('[name="category"]').value=${JSON.stringify(category)}`);
  // Fail the actual storage transaction once; the dialog must retain its current inputs.
  await worker(`(()=>{const set=chrome.storage.local.set.bind(chrome.storage.local);let fail=true;chrome.storage.local.set=async value=>{if(fail&&value.sessionBookmarksRemovedPending){fail=false;throw Error('browser fixture quota');}return set(value);};})()`);
  await click('#delete-button'); await until(() => panel('document.querySelector("#dialog-error").textContent'), t => /quota/.test(t), 'retryable transaction failure');
  assert.equal((await worker(`repository.dispatch('archive-load').then(r=>r.archive)`)).length, 1);
  assert.equal(await panel('document.querySelector("#editor").open'), true);
  await click('#delete-button'); await until(() => panel('document.querySelector("#editor").open'), value => value === false, 'restored dialog');
  await until(() => panel('document.querySelector(".bookmark-title")?.textContent'), value => value === 'Edited recovery', 'restored row revealed');
  assert.equal(await worker(`chrome.storage.local.get('sessionBookmarksSelectedCategory').then(s=>s.sessionBookmarksSelectedCategory)`), category);
  assert.equal((await worker(`repository.dispatch('archive-load').then(r=>r.archive)`)).length, 0);
  report.archiveDetail = { editedTitle: 'Edited recovery', category, retry: true };
  report.normalHeight = await panel('document.querySelector(".bookmark").getBoundingClientRect().height');
  assert.equal(report.archiveHeight, report.normalHeight);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  await worker(`repository.dispatch('remove',{id:${JSON.stringify(id)}})`);
  await click('#filter-removed'); await until(() => panel('document.querySelectorAll(".archived-bookmark").length'), n => n === 1, 'archive to drag');
  await send('Input.setInterceptDrags', { enabled: true }, panelSession);
  await panel(`globalThis.dragEvents=[];for(const type of ['mousedown','dragstart','dragend'])document.addEventListener(type,e=>dragEvents.push({type,trusted:e.isTrusted,target:e.target.tagName,prevented:e.defaultPrevented}),true)`);
  const points = await panel(`(()=>{const a=document.querySelector('.archived-bookmark').getBoundingClientRect(),b=document.querySelector('[data-category-id="${category}"]').getBoundingClientRect();return {from:{x:a.x+15,y:a.y+a.height/2},to:{x:b.x+b.width/2,y:b.y+b.height/2}}})()`);
  let listener, timer;
  const intercepted = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(Error('native drag was not intercepted')), 5000);
    listener = e => { const event = JSON.parse(e.data); if (event.method === 'Input.dragIntercepted') { clearTimeout(timer); resolve(event.params.data); } };
    socket.addEventListener('message', listener);
  });
  try {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...points.from }, panelSession);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...points.from }, panelSession);
    for (const fraction of [0.1, 0.3, 0.6, 1]) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1,
        x: points.from.x + (points.to.x - points.from.x) * fraction, y: points.from.y + (points.to.y - points.from.y) * fraction }, panelSession);
    }
    const data = await intercepted;
    report.drag = data.items.find(item => item.mimeType === 'application/x-session-bookmark');
    assert.equal(JSON.parse(report.drag.data).kind, 'archive');
    for (const type of ['dragEnter', 'dragOver', 'drop']) await send('Input.dispatchDragEvent', { type, data, ...points.to }, panelSession);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, ...points.to }, panelSession);
  } finally {
    clearTimeout(timer); socket.removeEventListener('message', listener); await send('Input.setInterceptDrags', { enabled: false }, panelSession);
    await fs.writeFile(path.join(output, 'drag-events.json'), JSON.stringify({ points, events: await panel('dragEvents') }, null, 2));
  }
  await until(() => panel('document.querySelector("#list-title").textContent'), value => value === 'Restore target', 'drag destination selected');
  await until(() => panel('document.querySelector(".bookmark-title")?.textContent'), value => value === 'Edited recovery', 'drag restored row');
  assert.equal((await worker(`repository.dispatch('archive-load').then(r=>r.archive)`)).length, 0);
  // A competing saved URL is never overwritten by archive recovery.
  await new Promise(resolve => setTimeout(resolve, 250));
  await worker(`(async()=>{await repository.dispatch('remove',{id:${JSON.stringify(id)}});await repository.dispatch('add',{url:${JSON.stringify(url)},title:'Existing winner'});})()`);
  await click('#filter-removed'); await until(() => panel('document.querySelectorAll(".archived-bookmark").length'), n => n === 1, 'conflicting archive');
  const conflictId = await worker(`repository.dispatch('archive-load').then(r=>r.archive[0].id)`);
  await click(`[data-focus-key="archive-edit:${conflictId}"]`); await click('#delete-button');
  await until(() => panel('document.querySelector("#dialog-error").textContent'), text => /已收藏/.test(text), 'duplicate conflict');
  assert.equal(await worker(`repository.dispatch('load').then(r=>r.state.bookmarks[0].title)`), 'Existing winner');
  assert.equal((await worker(`repository.dispatch('archive-load').then(r=>r.archive)`)).length, 1);
  await click('#cancel-button');
  // Dots aliases intentionally share one URL and must restore alongside an existing alias.
  await worker(`(async()=>{
    let state=(await repository.dispatch('load')).state;
    for(const n of [901,902])state=BookmarkModel.addBookmark(state,{kind:'dots',id:'dots:'+String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc',url:'https://chatgpt.com/dots/home',title:'Dots alias '+n});
    await chrome.storage.local.set({sessionBookmarks:state});
    await repository.dispatch('remove',{id:'dots:00000902-abcd-4000-8000-123456789abc'});
  })()`);
  const dotsArchive = await worker(`repository.dispatch('archive-load').then(r=>r.archive.find(a=>a.url==='https://chatgpt.com/dots/home').id)`);
  await until(() => panel(`!!document.querySelector('[data-focus-key="archive-edit:${dotsArchive}"]')`), Boolean, 'Dots archive detail');
  await click(`[data-focus-key="archive-edit:${dotsArchive}"]`); await click('#delete-button');
  await until(() => panel('document.querySelector("#editor").open'), value => value === false, 'Dots alias restored');
  report.dotsAliases = await worker(`repository.dispatch('load').then(r=>r.state.bookmarks.filter(b=>b.kind==='dots').map(b=>({id:b.id,title:b.title,url:b.url})))`);
  assert.equal(report.dotsAliases.length, 2); assert.equal(new Set(report.dotsAliases.map(b => b.id)).size, 2);
  await click('#filter-removed');
  // Keep the existing virtual list contract under a large, mixed-title history.
  await worker(`chrome.storage.local.set({sessionBookmarksRemoved:{version:1,archiveRevision:'virtual',archive:Array.from({length:300},(_,i)=>({id:'archive:'+String(i).padStart(8,'0')+'-abcd-4000-8000-123456789abc',url:'https://chatgpt.com/c/'+String(i).padStart(8,'0')+'-abcd-4000-8000-123456789abc',title:i%2?'Long '.repeat(30):'Short '+i,categoryName:'Unfiled',removedAt:i}))},sessionBookmarks:{...${JSON.stringify(saved)},archiveRevision:'virtual'}})`);
  await until(() => panel('document.querySelector("#list-count").textContent'), n => n === '300', 'virtual archive');
  await panel(`document.querySelector('#bookmark-list').scrollTop=5000;document.querySelector('#bookmark-list').dispatchEvent(new Event('scroll'))`);
  await until(() => panel('Number(document.querySelector(".archived-bookmark")?.dataset.archiveIndex)'), n => n > 30, 'virtual scroll');
  report.virtual = await panel(`(()=>{const list=document.querySelector('#bookmark-list'),row=document.querySelector('.archived-bookmark');row.querySelector('.icon-button').focus({preventScroll:true});return {top:list.scrollTop,count:document.querySelectorAll('.archived-bookmark').length,focus:document.activeElement.dataset.focusKey}})()`);
  await worker(`repository.dispatch('add',{url:${JSON.stringify(chat(800))},title:'Unrelated storage change'})`);
  await panel('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  const retained = await panel(`({top:document.querySelector('#bookmark-list').scrollTop,focus:document.activeElement.dataset.focusKey})`);
  assert.equal(retained.top, report.virtual.top); assert.equal(retained.focus, report.virtual.focus); assert.ok(report.virtual.count < 50);
  await fs.writeFile(path.join(output, 'archive.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, panelSession)).data, 'base64'));
  report.passed = true; report.panelWindowId = panelWindow.id;
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  return { passed: true, version: report.version, phases: report.phases.map(p => p.phase), actualUpgrade: true, reloads: report.trace.reloads, archiveDetail: true, nativeDrag: true, conflict: true, virtual: report.virtual };
}
module.exports = { run, serve };
if (require.main === module) { process.env.WORKBENCH_RECEIVER_ARCHIVE = '1'; require('./session-refresh-mv3.cjs'); }
