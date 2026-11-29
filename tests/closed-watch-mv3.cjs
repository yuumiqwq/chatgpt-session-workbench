/* Isolated Edge (optionally headed); production MV3 scripts and local HTTPS only. */
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises');
const path = require('node:path'), https = require('node:https');
const { spawn, spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..'), output = path.resolve(process.env.WORKBENCH_BROWSER_OUTPUT || path.join(root, 'codex-generated/closed-watch-mv3'));
assert.ok(output.startsWith(path.join(root, 'codex-generated') + path.sep), 'all browser artifacts stay inside this worktree');
const profile = path.join(output, `edge-test-${process.pid}`);
const headed = process.env.WORKBENCH_CLOSED_WATCH_HEADED === '1';
const chat = n => `https://chatgpt.com/c/${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
const KEY = 'sessionBookmarksClosedWatch', ALARM = 'session-bookmarks-closed-watch';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const modes = new Map(), loads = [], evidence = [], pending = new Map(), connections = new Set();
const delayedResponses = new Map();
const workerVersions = new Map();
let browser, socket, server, worker, workerTarget, workerSession, sequence = 0, report, port;
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(Error(`CDP timeout ${method}`)); }, 45000);
  pending.set(id, { resolve, reject, timer });
  socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
const runtime = sessionId => async expression => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
  if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails)); return result.result.value;
};
async function until(read, predicate, label, timeout = 35000) {
  const end = Date.now() + timeout; let value;
  while (Date.now() < end) { value = await read(); if (predicate(value)) return value; await sleep(100); }
  throw Error(`${label}: ${JSON.stringify(value)}`);
}
async function connectWorker(except) {
  workerTarget = await until(async () => (await send('Target.getTargets')).targetInfos.find(t =>
    t.type === 'service_worker' && t.url.endsWith('/background.js') && t.targetId !== except), Boolean, 'worker target');
  workerSession = (await send('Target.attachToTarget', { targetId: workerTarget.targetId, flatten: true })).sessionId;
  worker = runtime(workerSession);
  await until(() => worker('typeof closedWatch !== "undefined"'), Boolean, 'production services');
  await worker('closedWatch.recover()');
  await worker(`globalThis.__windowTrace=[];
    chrome.windows.onFocusChanged.addListener(id=>__windowTrace.push({at:Date.now(),event:'focus',id}));
    chrome.windows.onBoundsChanged.addListener(w=>__windowTrace.push({at:Date.now(),event:'bounds',id:w.id,state:w.state,focused:w.focused}));true`);
}
async function reload() {
  const old = workerTarget.targetId;
  await worker('setTimeout(()=>chrome.runtime.reload(),50);true');
  await connectWorker(old);
}
async function launch({ restore = false } = {}) {
  await fs.rm(path.join(profile, 'DevToolsActivePort'), { force: true });
  browser = spawn(process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', [
    ...(headed ? ['--start-minimized'] : ['--headless=new', '--disable-gpu']),
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--remote-debugging-port=0',
    '--ignore-certificate-errors', '--proxy-server=direct://', '--proxy-bypass-list=*',
    `--host-resolver-rules=MAP chatgpt.com 127.0.0.1:${port}`,
    `--user-data-dir=${profile}`, `--load-extension=${root}`, `--disable-extensions-except=${root}`,
    ...(restore ? ['--restore-last-session'] : []), 'about:blank'
  ], { windowsHide: true, stdio: 'ignore' });
  await new Promise((resolve, reject) => { browser.once('spawn', resolve); browser.once('error', reject); });
  const devtools = await until(async () => { try { return (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); } catch { return null; } }, Boolean, 'Edge launch');
  socket = new WebSocket(`ws://127.0.0.1:${devtools[0]}${devtools[1]}`);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data), item = pending.get(message.id);
    if (item) { pending.delete(message.id); clearTimeout(item.timer); message.error ? item.reject(Error(message.error.message)) : item.resolve(message.result); }
    else if (message.method === 'ServiceWorker.workerVersionUpdated') for (const version of message.params.versions) workerVersions.set(version.versionId, version);
  });
  await connectWorker();
  await until(() => worker("chrome.storage.local.get('sessionBookmarksDemoSeed').then(s=>s.sessionBookmarksDemoSeed)"), Boolean, 'install completion');
  await ensureNormalWindow();
}
async function ensureNormalWindow() {
  return worker(`(async()=>{
    const ws=await chrome.windows.getAll({windowTypes:['normal'],populate:true});
    const w=ws.find(w=>w.type==='normal');
    if(!w)return (await chrome.windows.create({url:'about:blank',type:'normal',focused:false,state:'minimized'})).id;
    if(!w.tabs.some(t=>t.url==='about:blank'))await chrome.tabs.create({url:'about:blank',windowId:w.id,active:false});
    return w.id;
  })()`);
}
async function stop() {
  if (socket?.readyState === WebSocket.OPEN) { await send('Browser.close'); socket.close(); }
  if (browser && browser.exitCode === null) {
    await Promise.race([new Promise(resolve => browser.once('exit', resolve)), sleep(3000)]);
    if (browser.exitCode === null) browser.kill();
  }
}
const snapshot = () => worker(`chrome.storage.local.get('${KEY}').then(s=>s.${KEY})`);
const bookmark = n => worker(`repository.dispatch('load').then(s=>s.state.bookmarks.find(b=>b.url===${JSON.stringify(chat(n))}))`);
async function reset() {
  await ensureNormalWindow();
  await worker(`closedWatch.withManualRun(async()=>{const tabs=await chrome.tabs.query({});
    for(const t of tabs)if(t.url?.startsWith('https://chatgpt.com/')||t.url?.includes('#workbench-refresh-closed-'))await chrome.tabs.remove(t.id);
    await repository.dispatch('restore',BookmarkModel.emptyState());
    await new Promise(resolve=>setTimeout(resolve,150));await closedWatch.reconcile();await chrome.storage.local.remove(['${KEY}','sessionBookmarksRefreshCadence']);})`);
  await reload();
}
async function seed(n, mode = 'generating') {
  modes.set(n, mode);
  await worker(`repository.dispatch('add',{url:${JSON.stringify(chat(n))},title:'Local fixture'})`);
}
async function open(n) {
  const windowId = await ensureNormalWindow();
  const tab = await worker(`chrome.tabs.create({url:${JSON.stringify(chat(n))},active:false,windowId:${windowId}})`);
  await until(() => bookmark(n), b => b?.replyState?.phase === (modes.get(n) === 'generating' ? 'generating' : 'complete'), 'real content acknowledgement');
  await until(snapshot, s => s.live.some(t => t.tabId === tab.id), 'real tab tracked');
  return tab;
}
async function close(tab) { await worker(`chrome.tabs.remove(${tab.id})`); }
async function queued() { return until(snapshot, s => s.jobs.length === 1, 'queued close'); }
async function wakeFreshWorker() {
  const oldTarget=workerTarget.targetId;
  const origin=workerTarget.url.slice(0,workerTarget.url.lastIndexOf('/'));
  const page=await send('Target.createTarget',{url:origin+'/panel.html'});
  const session=(await send('Target.attachToTarget',{targetId:page.targetId,flatten:true})).sessionId;
  await send('ServiceWorker.enable',{},session);
  const running=await until(async()=>[...workerVersions.values()].find(v=>v.scriptURL===workerTarget.url&&v.runningStatus==='running'),Boolean,'worker version');
  await send('Target.detachFromTarget',{sessionId:workerSession});
  await send('ServiceWorker.stopWorker',{versionId:running.versionId},session);
  await until(async()=>!(await send('Target.getTargets')).targetInfos.some(t=>t.targetId===oldTarget),Boolean,'stopped worker target');
  await runtime(session)("chrome.runtime.sendMessage({channel:'session-bookmarks',action:'load'})");
  await connectWorker(oldTarget);await send('Target.closeTarget',{targetId:page.targetId});
}
async function dueAfterReload() {
  await worker(`(async()=>{const s=(await chrome.storage.local.get('${KEY}')).${KEY};for(const j of s.jobs)j.dueAt=Date.now()-1;await chrome.storage.local.set({${KEY}:s});})()`);
  await worker('chrome.storage.local.set({sessionBookmarksRefreshCadence:{schema:2,entries:[],notBefore:0}})');
  await wakeFreshWorker();
  await worker('void closedWatch.tick();true');
}
async function finished(attempts = 1) {
  return until(snapshot, s => !s.leases.length && s.history.some(h => h.attempts >= attempts && typeof h.verified === 'boolean'), 'check cleanup', 35000);
}
function note(name, data = {}) { evidence.push({ name, ...data }); console.log(JSON.stringify({ passed: name, ...data })); }

async function main() {
  await fs.mkdir(profile, { recursive: true });
  const git = spawnSync('where.exe', ['git'], { encoding: 'utf8', windowsHide: true }).stdout.trim().split(/\r?\n/)[0];
  const openssl = process.env.OPENSSL_PATH || path.resolve(path.dirname(git), '../usr/bin/openssl.exe');
  const key = path.join(output, 'key.pem'), cert = path.join(output, 'cert.pem');
  assert.equal(spawnSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-keyout', key, '-out', cert,
    '-subj', '/CN=chatgpt.com', '-addext', 'subjectAltName=DNS:chatgpt.com'], { windowsHide: true, encoding: 'utf8' }).status, 0);
  server = https.createServer({ key: await fs.readFile(key), cert: await fs.readFile(cert) }, (req, res) => {
    const n = Number(/^\/c\/(\d+)-/.exec(req.url)?.[1]), requestedMode = modes.get(n) || 'complete';
    const mode = requestedMode === 'deferred-generating' ? 'generating' : requestedMode;
    if (!n) { res.writeHead(204); res.end(); return; }
    loads.push({ n, mode, at: Date.now() });
    if (mode === 'hang') return;
    const respond = () => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!doctype html><meta charset="utf-8"><title>Local fixture</title><main>${mode === 'noData' ? '' :
      `<article><div data-message-author-role="user" data-message-id="saved-user">Local user</div></article>
       <article><div data-message-author-role="assistant" data-message-id="saved-answer" data-message-status="${mode === 'generating' ? 'in_progress' : 'complete'}">Local answer${mode === 'complete' ? '<button aria-label="复制">复制</button>' : ''}</div></article>
       ${mode === 'generating' ? '<button data-testid="stop-button">停止</button>' : ''}`}</main>`);
    };
    if (requestedMode === 'deferred-generating') delayedResponses.set(n, respond); else respond();
  });
  server.on('connection', connection => { connections.add(connection); connection.on('close', () => connections.delete(connection)); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); port = server.address().port;
  await launch(); const version = await send('Browser.getVersion');

  if (process.env.WORKBENCH_CLOSED_WATCH_PROBE === '1') {
    await reset(); await seed(299); const original = await open(299);
    const before = await worker('chrome.tabs.query({})');
    const popup = await worker(`chrome.windows.create({url:${JSON.stringify(chat(299) + '#workbench-refresh-probe')},focused:false,state:'minimized',type:'popup'})`);
    note('popup-create-return', { popup });
    const beforeMinimize = await worker(`chrome.windows.get(${popup.id},{populate:true})`);
    if (beforeMinimize.state !== 'minimized') {
      await worker(`chrome.windows.update(${popup.id},{state:'minimized'})`);
      note('popup-explicit-minimize', { beforeMinimize, after: await worker(`chrome.windows.get(${popup.id})`) });
    }
    const tab = popup.tabs[0];
    await until(() => worker(`chrome.tabs.get(${tab.id})`), t => t.status === 'complete', 'minimized popup load');
    const receipt = await until(() => worker(`chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-refresh',action:'rescan',id:${JSON.stringify('chatgpt:' + chat(299).split('/').at(-1))},temporary:true,requestId:'popup-probe-'+Date.now()},{frameId:0}).catch(()=>null)`), r => r?.initialized && r.replyState?.phase === 'generating', 'real content script receipt');
    const observed = await worker(`chrome.windows.get(${popup.id},{populate:true})`);
    assert.equal(observed.focused, false); assert.equal(observed.state, 'minimized'); assert.equal(observed.type, 'popup');
    assert.equal(observed.tabs[0].active, true); assert.equal(receipt.storedRevision, receipt.replyState.revision);
    await worker(`chrome.windows.remove(${popup.id})`);
    assert.deepEqual((await worker('chrome.tabs.query({})')).map(t=>t.id).sort(), before.map(t=>t.id).sort());
    note('minimized-unfocused-popup-full-dom-and-content-receipt', { observed, receipt, originalTabId: original.id });
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({passed:true,headed,browser:version.product,evidence,
      visibility:'Real Windows Edge process; browser API states verified. Taskbar/AltTab and transient flash not visually assessed; no claim of invisibility.'},null,2));
    return;
  }

  if (process.env.WORKBENCH_CLOSED_WATCH_POPUP_ONLY === '1') {
    await reset(); await seed(296); const source = await open(296); await close(source); await queued();
    const journal = await worker("chrome.storage.local.get('sessionBookmarksRefresh')");
    const realTabs = (await worker('chrome.tabs.query({})')).map(t=>t.id);
    modes.set(296,'deferred-generating'); await dueAfterReload();
    const lease = (await until(snapshot,s=>s.leases[0]?.ready,'production minimized lease')).leases[0];
    await until(async()=>delayedResponses.has(296),Boolean,'full page request after minimization');
    const window = await worker(`chrome.windows.get(${lease.windowId},{populate:true})`);
    assert.equal(window.state,'minimized'); assert.equal(window.focused,false); assert.equal(window.type,'popup');
    assert.equal(window.tabs.length,1); assert.equal(window.tabs[0].active,true);
    delayedResponses.get(296)(); modes.set(296,'generating');
    const done = await finished();
    const receipt = done.history.find(h=>h.id===lease.id&&h.verified&&h.reason==='still-generating'); assert.ok(receipt);
    assert.deepEqual((await worker('chrome.tabs.query({})')).map(t=>t.id).sort(),realTabs.sort());
    assert.equal(await worker(`chrome.windows.get(${lease.windowId}).then(()=>true,()=>false)`),false);
    assert.deepEqual(await worker("chrome.storage.local.get('sessionBookmarksRefresh')"),journal);
    note('headed-production-minimized-popup-real-dom-ack-and-owned-window-cleanup',{window,receipt,bookmark:await bookmark(296)});
    await fs.writeFile(path.join(output,'report.json'),JSON.stringify({passed:true,browser:version.product,headed,
      mode:'production minimized popup; full local HTTPS document, real content-script acknowledgement and own-window cleanup; no throttling overrides',evidence,
      visibility:'Window API state verified in real Windows Edge; taskbar/AltTab and transient flash not visually assessed.',realAccountAcceptance:false},null,2));return;
  }

  await reset(); await seed(201, 'complete'); const completed = await open(201); await close(completed);
  await sleep(300); assert.equal((await snapshot()).jobs.length, 0);
  note('completed-close-does-not-poll');

  await reset(); await seed(202); const a = await open(202), b = await open(202);
  await close(a); await sleep(300); assert.equal((await snapshot()).jobs.length, 0);
  await close(b); const q = await queued(); assert.ok(q.jobs[0].dueAt - Date.now() > 178000);
  const reopened = await open(202); assert.equal((await snapshot()).jobs.length, 0);
  await close(reopened); await queued();
  await worker(`repository.dispatch('remove',{id:BookmarkClosedWatch.pageId(${JSON.stringify(chat(202))})})`);
  await until(snapshot, s => !s.jobs.length, 'removed bookmark stops');
  note('duplicate-last-close-reopen-and-removal');

  await reset(); await seed(203); const noData = await open(203); await close(noData); await queued();
  const before = (await bookmark(203)).replyState; modes.set(203, 'noData');
  await dueAfterReload(); const failed = await finished();
  assert.equal(failed.jobs.length, 1); assert.deepEqual((await bookmark(203)).replyState, before);
  assert.ok(failed.history.some(h => h.reason === 'no-data' && !h.verified));
  assert.equal((await worker('chrome.tabs.query({})')).filter(t => t.url?.includes('workbench-refresh-closed')).length, 0);
  note('real-no-data-preserves-generating-and-cleans', { attempts: failed.jobs[0].attempts });

  await reset(); await seed(204); const interrupted = await open(204); await close(interrupted); await queued(); modes.set(204, 'hang');
  await dueAfterReload();
  const lease = (await until(snapshot, s => s.leases.some(l => l.tabId !== null), 'pending owned tab')).leases[0];
  await reload();
  assert.equal(await worker(`chrome.tabs.query({}).then(t=>t.some(t=>t.id===${lease.tabId}))`), false);
  assert.equal((await snapshot()).jobs.length, 1);
  note('actual-extension-reload-recovers-owned-navigation');

  await reset(); await seed(205); const adoptedSource = await open(205); await close(adoptedSource); await queued(); modes.set(205, 'noData');
  await dueAfterReload();
  const own = (await until(snapshot, s => s.leases.some(l => l.tabId !== null), 'takeover temporary')).leases[0];
  const target = await until(async () => (await send('Target.getTargets')).targetInfos.find(t => t.type === 'page' && t.url.includes(own.marker)), Boolean, 'takeover page');
  const session = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
  await until(() => runtime(session)('document.documentElement.getAttribute("data-workbench-collector")'), v => v === 'running', 'content script');
  await worker(`chrome.windows.update(${own.windowId},{state:'normal',focused:false})`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 300, y: 300, button: 'left', clickCount: 1 }, session);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 300, y: 300, button: 'left', clickCount: 1 }, session);
  await until(snapshot, s => !s.leases.length && !s.jobs.length, 'takeover retained');
  assert.equal(await worker(`chrome.tabs.query({}).then(t=>t.some(t=>t.id===${own.tabId}))`), true);
  note('restored-popup-and-trusted-real-input-retain-temporary-tab');

  await reset(); await seed(206); const manualSource = await open(206); await close(manualSource); await queued();
  await worker(`sessionRefresh.run()`); const journal = await worker("chrome.storage.local.get('sessionBookmarksRefresh').then(s=>s.sessionBookmarksRefresh)");
  assert.equal(journal.status, 'complete'); await dueAfterReload(); const automatic = await finished();
  assert.ok(automatic.history.some(h=>h.id==='chatgpt:'+chat(206).split('/').at(-1)&&h.reason==='still-generating'&&h.verified));
  assert.deepEqual(await worker("chrome.storage.local.get('sessionBookmarksRefresh').then(s=>s.sessionBookmarksRefresh)"), journal);
  note('manual-journal-unchanged-by-real-automatic-check');

  await reset(); await seed(208); const suspended = await open(208); await close(suspended); const savedQueue = await queued();
  const origin = workerTarget.url.slice(0, workerTarget.url.lastIndexOf('/'));
  const wakePage = await send('Target.createTarget', { url: `${origin}/panel.html` });
  const wakeSession = (await send('Target.attachToTarget', { targetId: wakePage.targetId, flatten: true })).sessionId;
  await send('ServiceWorker.enable', {}, wakeSession);
  const runningVersion = await until(async () => [...workerVersions.values()].find(v => v.scriptURL === workerTarget.url && v.runningStatus === 'running'), Boolean, 'running service worker version');
  const stoppedTarget = workerTarget.targetId;
  await worker("globalThis.__closedWatchTestContext='before-stop';true");
  await send('Target.detachFromTarget', { sessionId: workerSession });
  await send('ServiceWorker.stopWorker', { versionId: runningVersion.versionId }, wakeSession);
  await until(async()=>!(await send('Target.getTargets')).targetInfos.some(t=>t.targetId===stoppedTarget),Boolean,'stopped production worker target');
  await runtime(wakeSession)("chrome.runtime.sendMessage({channel:'session-bookmarks',action:'load'})");
  await connectWorker(stoppedTarget);
  assert.equal(await worker('globalThis.__closedWatchTestContext === undefined'), true, 'a fresh JS context proves the worker was replaced');
  assert.equal((await snapshot()).jobs[0].dueAt, savedQueue.jobs[0].dueAt);
  await send('Target.closeTarget', { targetId: wakePage.targetId });
  note('actual-worker-termination-and-message-wakeup-preserve-deadline');

  // Genuine browser startup defers overdue and future work, without catch-up navigation.
  for(const overdue of [false,true]) {
    await reset();const n=overdue?210:209;await seed(n);const source=await open(n);await close(source);const before=await queued();
    if(overdue)await worker("(async()=>{const s=(await chrome.storage.local.get('"+KEY+"'))["+JSON.stringify(KEY)+"];s.jobs[0].dueAt=Date.now()-60000;await chrome.storage.local.set({["+JSON.stringify(KEY)+"]:s})})()");
    const restartedAt=Date.now();await stop();await launch();await sleep(1500);const after=await snapshot();
    assert.equal(after.jobs[0].attempts,0);assert.equal(after.leases.length,0);assert.ok(after.jobs[0].dueAt>=restartedAt+175000);
    note(overdue?'startup-overdue-deferred':'startup-future-deferred',{restartedAt,after});
  }

  await reset(); await seed(211); const restoreSource = await open(211);
  const restoreLoads = loads.filter(l=>l.n===211).length;
  await stop(); await launch({ restore: true });
  await until(() => worker('chrome.tabs.query({})'), tabs => tabs.some(t=>t.url === chat(211)), 'actual restored real tab');
  await sleep(11000);
  const restored = await snapshot(); assert.equal(restored.jobs.length, 0); assert.equal(restored.leases.length, 0);
  assert.ok(loads.filter(l=>l.n===211).length <= restoreLoads + 1, 'session restore has no duplicate checker navigation');
  assert.ok(!restored.history.some(h => h.id === 'chatgpt:' + chat(211).split('/').at(-1) && h.attempts));
  note('actual-session-restored-real-tab-cancels-startup-check', { oldTabId: restoreSource.id });

  // Exercise the no-normal-window branch using real APIs; the entry invocation is explicit, not a fabricated runtime event.
  await reset(); await seed(212); const noWindowSource = await open(212); await close(noWindowSource); await queued();
  const sentinel = await worker("chrome.windows.create({url:'about:blank',type:'popup',state:'minimized',focused:false})");
  await worker(`chrome.windows.update(${sentinel.id},{state:'minimized'})`);
  await worker("chrome.windows.getAll({windowTypes:['normal']}).then(async ws=>{for(const w of ws)await chrome.windows.remove(w.id)})");
  await reload(); await worker('closedWatch.startup()');
  assert.equal((await snapshot()).startup, null);
  assert.equal((await snapshot()).jobs[0].attempts, 0);
  await worker("chrome.windows.create({url:'about:blank',type:'normal',state:'minimized',focused:false})");
  await sleep(300);assert.equal((await snapshot()).jobs[0].attempts,0);
  await dueAfterReload();await finished();
  await worker(`chrome.windows.remove(${sentinel.id})`);
  note('real-window-api-no-normal-window-then-first-window', { entry:'explicit service.startup invocation' });

  await reset(); await seed(213); const restoredPopupSource = await open(213); await close(restoredPopupSource); await queued(); modes.set(213, 'noData');
  await dueAfterReload();
  const restoreLease = (await until(snapshot,s=>s.leases[0]?.ready,'ready minimized popup')).leases[0];
  await until(()=>worker(`chrome.tabs.get(${restoreLease.tabId})`),t=>t.url?.startsWith(chat(213))&&t.status==='complete','popup document before restore');
  const minimizedWindow = await worker(`chrome.windows.get(${restoreLease.windowId},{populate:true})`);
  assert.equal(minimizedWindow.state,'minimized'); assert.equal(minimizedWindow.focused,false); assert.equal(minimizedWindow.tabs[0].active,true);
  await worker(`chrome.windows.update(${restoreLease.windowId},{state:'normal',focused:false})`);
  await until(snapshot,s=>!s.leases.length&&!s.jobs.length,'restoration transfers ownership');
  assert.equal(await worker(`chrome.tabs.get(${restoreLease.tabId}).then(()=>true,()=>false)`),true);
  note('real-popup-minimized-active-tab-and-window-restore-takeover', { minimizedWindow });

  await reset(); await seed(214); const closedPopupSource = await open(214); await close(closedPopupSource); await queued(); modes.set(214,'hang');
  await dueAfterReload(); const closeLease = (await until(snapshot,s=>s.leases[0]?.ready,'external window close lease')).leases[0];
  await worker(`chrome.windows.remove(${closeLease.windowId})`);
  const externalClose = await until(snapshot,s=>!s.leases.length&&s.history.some(h=>h.reason==='check-window-closed'),'window close logged');
  assert.equal(externalClose.jobs.length,1); assert.equal(externalClose.jobs[0].attempts,1);
  note('real-owned-window-external-close-logged-without-reentrant-check');

  if (process.env.WORKBENCH_CLOSED_WATCH_FAST === '1') {
    report = { passed: true, browser: version.product, mode: 'final-source regression; accelerated deadlines explicitly set only for failure/recovery cases',
      headed, realAccountAcceptance: false, evidence };
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); return;
  }

  await reset(); await seed(207); const cadenceSource = await open(207); await close(cadenceSource); const cadenceQueue = await queued();
  const originalDeadline = cadenceQueue.jobs[0].dueAt;
  // Actual full browser process restart with the same isolated E: profile.
  await sleep(500); await stop(); await launch();
  const first = await until(snapshot, s => s.jobs[0]?.attempts === 1 && !s.leases.length, 'first real three-minute alarm', 195000);
  const firstLoad = loads.filter(l => l.n === 207).at(-1);
  assert.ok(firstLoad.at >= originalDeadline - 500);
  const secondDeadline = first.jobs[0].dueAt; assert.ok(secondDeadline - firstLoad.at >= 179000);
  modes.set(207, 'complete');
  note('first-alarm-generating-schedules-next-three-minute-period', { firstLoad, secondDeadline });
  console.log(JSON.stringify({waitingFor:'second real three-minute alarm',secondDeadline}));
  const second = await until(snapshot, s => !s.jobs.length && !s.leases.length && s.history.some(h => h.reason === 'assistant-complete' && h.verified),
    'second real three-minute alarm', 190000);
  const secondLoad = loads.filter(l => l.n === 207).at(-1); assert.ok(secondLoad.at >= secondDeadline - 500);
  assert.equal(loads.filter(l => l.n === 207).length, 3, 'one user load and two temporary loads, with no extra reload');
  const saved = await bookmark(207); assert.equal(saved.replyState.phase, 'complete');
  assert.equal(await worker(`repository.dispatch('load').then(s=>BookmarkModel.awaitingReply(s.state.bookmarks.find(b=>b.id===${JSON.stringify(saved.id)})))`), true);
  assert.equal(await worker(`chrome.alarms.get('${ALARM}').then(a=>!!a)`), false);
  note('second-real-three-minute-alarm-complete-stops', { secondLoad, redMarker: true });
  report = { passed: true, browser: version.product, headed, mode: 'isolated Edge MV3 + local HTTPS; no background throttling override', realAccountAcceptance: false,
    actualCadence: { originalDeadline, firstLoad, secondDeadline, secondLoad }, evidence, finalState: second };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
}
main().catch(async error => {
  process.exitCode = 1; console.error(error);
  const failure = { error: error.stack, evidence, loads };
  try { failure.storage = await worker('chrome.storage.local.get(null)'); failure.tabs = await worker('chrome.tabs.query({})');
    failure.windows = await worker('chrome.windows.getAll({populate:true})'); failure.windowTrace = await worker('globalThis.__windowTrace'); } catch {}
  await fs.writeFile(path.join(output, 'failure.json'), JSON.stringify(failure, null, 2));
}).finally(async () => {
  try { await stop(); } catch {}
  for (const item of pending.values()) clearTimeout(item.timer);
  for (const connection of connections) connection.destroy();
  if (server) await new Promise(resolve => server.close(resolve));
  if (path.dirname(profile) === output && path.basename(profile).startsWith('edge-test-')) await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
