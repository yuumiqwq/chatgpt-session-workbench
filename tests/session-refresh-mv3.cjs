/* node tests/session-refresh-mv3.cjs: isolated headless MV3 against a local HTTPS fixture. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const https = require('node:https');
const { spawn, spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const extensionRoot = path.resolve(process.env.WORKBENCH_EXTENSION_ROOT || root);
const output = path.resolve(process.env.WORKBENCH_BROWSER_OUTPUT || path.join(root, 'codex-generated/task-050/browser'));
const profile = path.join(output, `edge-test-${process.pid}`);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const chat = n => `https://chatgpt.com/c/${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
const dots = 'https://chatgpt.com/dots/home';
const codex = 'codex://threads/11111111-2222-3333-4444-555555555555';
const loads = {}, pending = new Map(), connections = new Set(), exceptions = [];
let browser, socket, server, sequence = 0, worker, report;
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(Error(`CDP timeout: ${method}`)); }, 45000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
const runtime = sessionId => async expression => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId).catch(error => { throw Error(`${error.message}: ${expression.slice(0, 240)}`); });
  if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
};
async function until(read, predicate, label, timeout = 35000) {
  const end = Date.now() + timeout;
  let value;
  while (Date.now() < end) { value = await read(); if (predicate(value)) return value; await sleep(75); }
  throw Error(`${label}: ${JSON.stringify(value)}`);
}
async function main() {
  await fs.mkdir(profile, { recursive: true });
  const git = spawnSync('where.exe', ['git'], { encoding: 'utf8', windowsHide: true }).stdout?.trim().split(/\r?\n/)[0];
  const openssl = process.env.OPENSSL_PATH || (git ? path.resolve(path.dirname(git), '../usr/bin/openssl.exe') : 'openssl');
  const key = path.join(output, 'localhost-key.pem'), cert = path.join(output, 'localhost-cert.pem');
  const generated = spawnSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
    '-keyout', key, '-out', cert, '-subj', '/CN=chatgpt.com', '-addext', 'subjectAltName=DNS:chatgpt.com'], { windowsHide: true, encoding: 'utf8' });
  assert.equal(generated.status, 0, generated.error?.message || generated.stderr);
  server = https.createServer({ key: await fs.readFile(key), cert: await fs.readFile(cert) }, (req, res) => {
    if(process.env.WORKBENCH_SUPPLEMENTAL_PERMISSION==='1' && require('./work-supplemental-permission-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_HISTORY_REPLAY==='1' && require('./work-history-replay-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_REPLACED_DOCUMENT==='1' && require('./replaced-document-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_WORK_UNMOUNTED==='1' && require('./work-unmounted-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_LOCAL_CONVERSATION_SCOPE==='1' && require('./local-conversation-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_FROZEN_COLLECTION==='1' && require('./frozen-collection-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_AUTOMATIC_OPEN_SCOPE==='1' && require('./automatic-open-scope-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_RECOVERY_VIEWPORT==='1' && require('./recovery-viewport-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_SAVED_HEAD==='1' && require('./saved-head-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_WORK_EXECUTION==='1' && require('./work-execution-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_BACKGROUND_COLLECTION==='1' && require('./background-collection-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_BACKGROUND_RECONCILE==='1' && require('./background-reconcile-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_LOCAL_SEND==='1' && require('./local-send-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_REPOSITORY_REVIEW==='1' && require('./whole-repository-review-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_ACTIVITY_REVIEW==='1' && require('./activity-review-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_COMPLETION_HANDOFF==='1' && require('./completion-handoff-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_DEPARTED_UNBOUND==='1' && require('./departed-unbound-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_SUCCESSOR_ACTIVITY==='1' && require('./successor-activity-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_DEPARTED_ACTIVITY==='1' && require('./departed-activity-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_OPENED_ARCHIVE==='1' && require('./opened-archive-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_REFRESH_038==='1' && require('./completed-refresh-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_MANUAL_SELECTION==='1' && require('./manual-refresh-selection-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_ORPHAN_RECOVERY==='1' && require('./orphan-recovery-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_MARKER_RELIABILITY==='1' && require('./marker-reliability-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_WORK_COMPOSER_STOP==='1' && require('./work-composer-stop-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_AUTO_RESTORE==='1' && require('./bookmark-open-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_CURRENT_SELECTION==='1' && require('./current-selection-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_SAME_TURN_REORDER==='1' && require('./same-turn-reorder-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_R7_COMPLETION==='1' && require('./r7-completion-browser.cjs').serve(req,res))return;
    if(process.env.WORKBENCH_RED_WINDOW_FIXES==='1' && require('./red-window-browser.cjs').serve(req,res))return;
    if (process.env.WORKBENCH_MARKER_ACTIVITY === '1' && require('./marker-activity-browser.cjs').serve(req,res)) return;
    if (process.env.WORKBENCH_DURABLE_MONITOR === '1' && require('./durable-monitor-browser.cjs').serve(req,res)) return;
    if (process.env.WORKBENCH_NEWREPLY_CLEAR === '1' && require('./newreply-clear-browser.cjs').serve(req,res)) return;
    if (process.env.WORKBENCH_WORK_RECEIPTS === '1' && require('./work-receipts-browser.cjs').serve(req,res)) return;
    if (process.env.WORKBENCH_MANUAL_RECEIPTS === '1' && require('./manual-receipts-browser.cjs').serve(req,res)) return;
    if (process.env.WORKBENCH_BACKGROUND_RECOVERY === '1' && require('./background-recovery-browser.cjs').serve(req,res)) return;
    if (process.env.WORKBENCH_QUIET_RECHECK === '1' && require('./quiet-recheck-browser.cjs').serve(req,res)) return;
    if (process.env.WORKBENCH_RECEIVER_ARCHIVE === '1' && require('./receiver-archive-browser.cjs').serve(req, res)) return;
    if (process.env.WORKBENCH_ACTIVE_REFRESH === '1' && require('./active-refresh-browser.cjs').serve(req,res)) return;
    if (process.env.WORKBENCH_FRESHNESS === '1' && require('./dots-freshness-browser.cjs').serve(req,res)) return;
    if (process.env.WORKBENCH_REVIEW === '1' && require('./repository-review-browser.cjs').serve(req,res)) return;
    if (process.env.WORKBENCH_MANUAL_PRO === '1' && require('./refresh-manual-pro-browser.cjs').serve(req,res)) return;
    if (process.env.WORKBENCH_MARKERS === '1' && require('./markers-browser.cjs').serve(req, res)) return;
    if (process.env.WORKBENCH_REPLY_063 === '1' && require('./reply-sync-063-browser.cjs').serve(req, res)) return;
    if (process.env.WORKBENCH_STREAMING_059 === '1' && require('./reply-streaming-059-browser.cjs').serve(req, res)) return;
    if (process.env.WORKBENCH_REFRESH_059 === '1' && require('./session-refresh-059-browser.cjs').serve(req, res)) return;
    const url = `https://chatgpt.com${req.url}`;
    if (req.url === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    loads[url] = (loads[url] || 0) + 1;
    if (process.env.WORKBENCH_REFRESH_HYDRATION_067 === '1' && [chat(91), chat(92)].includes(url)) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      const answer = '<article><div data-message-author-role="assistant" data-message-id="delayed-assistant" data-message-status="complete">' +
        'Delayed assistant reply<button aria-label="复制">复制</button></div></article>';
      const delayed = url === chat(91) ? '<script>setTimeout(()=>document.querySelector("main").insertAdjacentHTML("beforeend", ' + JSON.stringify(answer) + '), 950)</script>' : '';
      res.end('<!doctype html><meta charset="utf-8"><title>Hydration 067 fixture</title>' +
        '<main><article><div data-message-author-role="user" data-message-id="hydration-user">User asks</div></article></main>' + delayed);
      return;
    }
    if (url === chat(97)) { res.writeHead(302, { location: '/auth/login' }); res.end(); return; }
    if (url === chat(96)) return; // An unfinished navigation must still release its owned tab.
    const noData = url === chat(98) || req.url === '/auth/login';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!doctype html><meta charset="utf-8"><title>Local refresh fixture</title>
      ${process.env.WORKBENCH_DOTS_AUTO === '1' && ['/auto-shell','/settings/account'].includes(req.url) ? '' : '<nav aria-label="首页"><button data-sidebar-destination="builtin:orbit" data-sidebar-cycle-item><span class="text-fade-truncate">fixture dot</span></button></nav>'}
      ${process.env.WORKBENCH_DOTS_AUTO === '1' && req.url === '/settings/account' ? '<div class="@container/settings-row"><div>账户状态</div><div><span class="text-sm text-secondary">pro</span></div></div>' : ''}
      <main>${noData ? '' : '<article><div data-message-author-role="user" data-message-id="saved-user">Local user</div></article><article><div data-message-author-role="assistant" data-message-id="saved-answer" data-message-status="complete">Local answer<button aria-label="复制">复制</button></div></article>'}
      ${url === chat(2) ? '<button data-testid="stop-button">停止</button>' : ''}</main>`);
  });
  server.on('connection', connection => { connections.add(connection); connection.on('close', () => connections.delete(connection)); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  browser = spawn(process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    ...(process.env.WORKBENCH_REAL_THROTTLE === '1' ? [] : ['--disable-background-timer-throttling', '--disable-renderer-backgrounding']), '--remote-debugging-port=0',
    '--ignore-certificate-errors', '--proxy-server=direct://', '--proxy-bypass-list=*',
    `--host-resolver-rules=MAP chatgpt.com 127.0.0.1:${port}, MAP example.test 127.0.0.1:${port}`, `--user-data-dir=${profile}`,
    `--load-extension=${extensionRoot}`, `--disable-extensions-except=${extensionRoot}`, 'about:blank'
  ], { windowsHide: true, stdio: 'ignore' });
  await new Promise((resolve, reject) => { browser.once('spawn', resolve); browser.once('error', reject); });
  const devtools = await until(async () => { try { return (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); } catch { return null; } }, Boolean, 'browser startup');
  socket = new WebSocket(`ws://127.0.0.1:${devtools[0]}${devtools[1]}`);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  socket.addEventListener('message', event => {
    const m = JSON.parse(event.data), item = pending.get(m.id);
    if (item) { pending.delete(m.id); clearTimeout(item.timer); if (m.error) item.reject(Error(m.error.message)); else item.resolve(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails);
  });
  const version = await send('Browser.getVersion');
  const manifest=JSON.parse(await fs.readFile(path.join(extensionRoot,'manifest.json'),'utf8'));
  const nameKey=/^__MSG_(\w+)__$/.exec(manifest.name)?.[1];
  const extensionName=nameKey?JSON.parse(await fs.readFile(path.join(extensionRoot,'_locales',manifest.default_locale,'messages.json'),'utf8'))[nameKey].message:manifest.name;
  const target = await until(async () => {
    for(const candidate of (await send('Target.getTargets')).targetInfos.filter(t=>t.type==='service_worker'&&t.url.endsWith('/background.js'))) {
      const session=(await send('Target.attachToTarget',{targetId:candidate.targetId,flatten:true})).sessionId;
      try {
        await send('Runtime.enable',{},session);await send('Runtime.runIfWaitingForDebugger',{},session);
        if(await runtime(session)(`globalThis.chrome?.runtime?.getManifest?.()?.name===${JSON.stringify(extensionName)}`))return candidate;
      } finally {await send('Target.detachFromTarget',{sessionId:session});}
    }
    return null;
  },Boolean,'intended MV3 worker');
  const workerSession = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
  worker = runtime(workerSession);
  const origin = target.url.slice(0, target.url.lastIndexOf('/'));
  await until(() => worker('typeof sessionRefresh !== "undefined"'), Boolean, 'worker initialization');
  // Fixture setup writes storage directly; wait for the real installation writes
  // to finish so that demo seeding cannot overwrite those out-of-queue fixtures.
  await until(() => worker("chrome.storage.local.get(['sessionBookmarksDemoSeed','sessionBookmarksOnboarding']).then(s=>s.sessionBookmarksDemoSeed===true && !!s.sessionBookmarksOnboarding)"), Boolean, 'installation initialization');
  if (process.env.WORKBENCH_LIBRARIES === '1') {
    report = await require('./libraries-browser.cjs').run({ send, runtime, until, worker, origin, chat, version });
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
    return;
  }
  if(process.env.WORKBENCH_SUPPLEMENTAL_PERMISSION==='1'){
    report=await require('./work-supplemental-permission-browser.cjs').run({send,runtime,until,worker,origin,version,output});
    assert.deepEqual(exceptions,[]);report={...report,passed:true,exceptions};
    await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));return;
  }
  if(process.env.WORKBENCH_HISTORY_REPLAY==='1'){report=await require('./work-history-replay-browser.cjs').run({send,runtime,until,worker,target,origin,output,version,extensionRoot});return;}
  if(process.env.WORKBENCH_REPLACED_DOCUMENT==='1'){report=await require('./replaced-document-browser.cjs').run({send,runtime,until,worker,target,origin,output,version,extensionRoot});return;}
  if(process.env.WORKBENCH_WORK_UNMOUNTED==='1'){report=await require('./work-unmounted-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_LOCAL_CONVERSATION_SCOPE==='1'){report=await require('./local-conversation-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_FROZEN_COLLECTION==='1'){report=await require('./frozen-collection-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_AUTOMATIC_OPEN_SCOPE==='1'){report=await require('./automatic-open-scope-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_SAVED_HEAD==='1'){report=await require('./saved-head-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_RECOVERY_VIEWPORT==='1'){report=await require('./recovery-viewport-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_CODEX_MARKERS==='1'){report=await require('./codex-markers-browser.cjs').run({send,runtime,until,worker,workerSession,socket,origin,output,version});return;}
  if(process.env.WORKBENCH_CODEX_ONBOARDING==='1'){report=await require('./codex-onboarding-browser.cjs').run({send,runtime,until,worker,origin,output,version,extensionRoot});return;}
  if(process.env.WORKBENCH_WORK_EXECUTION==='1'){report=await require('./work-execution-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_BACKGROUND_COLLECTION==='1'){report=await require('./background-collection-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_BACKGROUND_RECONCILE==='1'){report=await require('./background-reconcile-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_LOCAL_SEND==='1'){report=await require('./local-send-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_REPOSITORY_REVIEW==='1'){report=await require('./whole-repository-review-browser.cjs').run({send,runtime,until,worker,origin,output,version,target});return;}
  if(process.env.WORKBENCH_ACTIVITY_REVIEW==='1'){report=await require('./activity-review-browser.cjs').run({send,runtime,until,worker,origin,output,version,target});return;}
  if(process.env.WORKBENCH_COMPLETION_HANDOFF==='1'){report=await require('./completion-handoff-browser.cjs').run({send,runtime,until,worker,origin,output,version,target});return;}
  if(process.env.WORKBENCH_DEPARTED_UNBOUND==='1'){report=await require('./departed-unbound-browser.cjs').run({send,runtime,until,worker,origin,output,version,target});return;}
  if(process.env.WORKBENCH_SUCCESSOR_ACTIVITY==='1'){report=await require('./successor-activity-browser.cjs').run({send,runtime,until,worker,origin,output,version,target});return;}
  if(process.env.WORKBENCH_DEPARTED_ACTIVITY==='1'){report=await require('./departed-activity-browser.cjs').run({send,runtime,until,worker,origin,output,version,target});return;}
  if(process.env.WORKBENCH_OPENED_ARCHIVE==='1'){report=await require('./opened-archive-browser.cjs').run({send,runtime,until,worker,origin,output,version,target});return;}
  if(process.env.WORKBENCH_REFRESH_038==='1'){report=await require('./completed-refresh-browser.cjs').run({send,runtime,until,worker,origin,output,version,target});return;}
  if(process.env.WORKBENCH_ORPHAN_RECOVERY==='1'){report=await require('./orphan-recovery-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_MANUAL_SELECTION==='1'){report=await require('./manual-refresh-selection-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_PANEL_MARKER==='1'){report=await require('./panel-marker-browser.cjs').run({send,runtime,until,worker,origin,output,version,target,workerSession});return;}
  if(process.env.WORKBENCH_MARKER_RELIABILITY==='1'){report=await require('./marker-reliability-browser.cjs').run({send,runtime,until,worker,origin,output,version,target,workerSession});return;}
  if(process.env.WORKBENCH_WORK_COMPOSER_STOP==='1'){report=await require('./work-composer-stop-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_AUTO_RESTORE==='1'){report=await require('./bookmark-open-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_CURRENT_SELECTION==='1'){report=await require('./current-selection-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_SAME_TURN_REORDER==='1'){report=await require('./same-turn-reorder-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_R7_COMPLETION==='1'){report=await require('./r7-completion-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if(process.env.WORKBENCH_RED_WINDOW_FIXES==='1'){report=await require('./red-window-browser.cjs').run({send,runtime,until,worker,origin,output,version});return;}
  if (process.env.WORKBENCH_MARKER_ACTIVITY === '1') { report=await require('./marker-activity-browser.cjs').run({send,runtime,until,worker,origin,output,version}); return; }
  if (process.env.WORKBENCH_DURABLE_MONITOR === '1') { report=await require('./durable-monitor-browser.cjs').run({send,runtime,until,worker,origin,output,version,target,workerSession}); return; }
  if (process.env.WORKBENCH_NEWREPLY_CLEAR === '1') { report=await require('./newreply-clear-browser.cjs').run({send,runtime,until,worker,origin,output,version}); return; }
  if (process.env.WORKBENCH_WORK_RECEIPTS === '1') { report=await require('./work-receipts-browser.cjs').run({send,runtime,until,worker,origin,output,version}); return; }
  if (process.env.WORKBENCH_MANUAL_RECEIPTS === '1') { report=await require('./manual-receipts-browser.cjs').run({send,runtime,until,worker,origin,output,version}); return; }
  if (process.env.WORKBENCH_BACKGROUND_RECOVERY === '1') { report=await require('./background-recovery-browser.cjs').run({send,runtime,until,worker,origin,output,version}); return; }
  if (process.env.WORKBENCH_QUIET_RECHECK === '1') { report=await require('./quiet-recheck-browser.cjs').run({send,runtime,until,worker,origin,output,version}); return; }
  if (process.env.WORKBENCH_RECEIVER_ARCHIVE === '1') {
    report = await require('./receiver-archive-browser.cjs').run({ send, runtime, until, worker, target, origin, version, output, socket, extensionRoot, root, setWorker: value => { worker = value; } });
    console.log(JSON.stringify(report)); return;
  }
  if(process.env.WORKBENCH_ACTIVE_REFRESH==='1'){
    report=await require('./active-refresh-browser.cjs').run({send,runtime,until,worker,origin,version,output});
    console.log(JSON.stringify({passed:report.passed,version:report.version}));return;
  }
  if(process.env.WORKBENCH_FRESHNESS==='1'){
    report=await require('./dots-freshness-browser.cjs').run({send,runtime,until,worker,origin,version,output});
    console.log(JSON.stringify({passed:report.passed,version:report.version}));return;
  }
  if (process.env.WORKBENCH_REVIEW === '1') {
    report = await require('./repository-review-browser.cjs').run({send,runtime,until,worker,origin,version,output});
    console.log(JSON.stringify({passed:report.passed,version:report.version}));return;
  }
  if (process.env.WORKBENCH_MARKERS === '1') {
    report = await require('./markers-browser.cjs').run({ send, runtime, until, worker, origin, version, output });
    return;
  }
  if (process.env.WORKBENCH_MANUAL_PRO === '1') {
    report = await require('./refresh-manual-pro-browser.cjs').run({ send,runtime,until,worker,origin,version,output });
    console.log(JSON.stringify({passed:report.passed,version:report.version}));return;
  }
  if (process.env.WORKBENCH_REFRESH_HYDRATION_067 === '1') {
    report = await require('./refresh-hydration-067-browser.cjs').run({ worker, chat, version, output, loads });
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ passed: report.passed, success: report.success, skipped: report.skipped }));
    return;
  }
  if (process.env.WORKBENCH_DIAGNOSTICS_061 === '1') {
    report = await require('./diagnostics-061-browser.cjs').run({ send, runtime, until, worker, origin, version, output, socket });
    return;
  }
  if (process.env.WORKBENCH_REMOVED_062 === '1') {
    report = await require('./removed-mv3.cjs').run({ send, runtime, until, worker, origin, version, output, loads });
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ ...report, exceptions }, null, 2));
    assert.deepEqual(exceptions, []);
    console.log(JSON.stringify(report)); return;
  }
  if (process.env.WORKBENCH_REPLY_063 === '1') {
    report = await require('./reply-sync-063-browser.cjs').run({ send, runtime, until, worker, origin, version, output, socket });
    return;
  }
  if (process.env.WORKBENCH_STREAMING_059 === '1') {
    report = await require('./reply-streaming-059-browser.cjs').run({ send, runtime, until, worker, origin, version, output });
    return;
  }
  if (process.env.WORKBENCH_REFRESH_LEGACY === '1') {
    report = await require('./session-refresh-legacy-browser.cjs').run({ send, runtime, until, worker, chat, version, output });
    return;
  }
  if (process.env.WORKBENCH_REFRESH_059 === '1') {
    report = await require('./session-refresh-059-browser.cjs').run({ send, runtime, until, worker, origin, version, output });
    return;
  }
  if (process.env.WORKBENCH_DOTS_GUIDE_069 === '1') {
    report = await require('./dots-guide-069-browser.cjs').run({ send, runtime, until, worker, origin, version, output });
    console.log(JSON.stringify({ passed: report.passed, manualDotsReplay: report.manualTrueIncludesDotsDespiteShown }));
    return;
  }
  if (process.env.WORKBENCH_SETTINGS_073 === '1') {
    report = await require('./settings-and-open-refresh-073-browser.cjs').run({ send, runtime, until, worker, origin, chat, version, output });
    console.log(JSON.stringify({passed:report.passed,layouts:report.layouts.length,foregroundProtected:report.foregroundProtected,exportImport:report.exportImportRoundtrip}));
    return;
  }
  if (process.env.WORKBENCH_TUTORIAL === '1') {
    report = await require('./tutorial-mv3.cjs').run({ send, runtime, until, worker, origin, version, output });
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ passed: report.passed, steps: report.steps.length, layouts: report.layouts.length }));
    return;
  }
  if (process.env.WORKBENCH_REFRESH_UPGRADE === '1') {
    report = await require('./session-refresh-upgrade-browser.cjs').run({ send, runtime, until, worker, target, origin, chat, loads, version, output });
    return;
  }
  if (process.env.WORKBENCH_REFRESH_RECOVERY === '1') {
    report = await require('./session-refresh-recovery-browser.cjs').run({ send, runtime, until, worker, target, origin, chat, loads, version, output, replaceWorker: value => { worker = value; } });
    return;
  }
  await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:(()=>{
    let state=BookmarkModel.emptyState();
    for(let n=1;n<=7;n++)state=BookmarkModel.addBookmark(state,{url:'https://chatgpt.com/c/'+String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc',title:'Local '+n});
    for(let n=1;n<=2;n++)state=BookmarkModel.addBookmark(state,{kind:'dots',id:'dots:'+String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc',url:${JSON.stringify(dots)},title:'Dots '+n});
    return BookmarkModel.addBookmark(state,{url:${JSON.stringify(codex)},title:'Codex fixture'});
  })()})`);
  const originalIds = await worker(`Promise.all([${JSON.stringify(chat(1))},${JSON.stringify(chat(2))}].map(url=>chrome.tabs.create({url,active:false}))).then(t=>t.map(x=>x.id))`);
  await until(() => worker(`chrome.storage.local.get('sessionBookmarks').then(s=>${JSON.stringify([chat(1), chat(2)])}.map(url=>s.sessionBookmarks.bookmarks.find(b=>b.url===url)?.replyState?.phase))`), value => value[0] === 'complete' && value[1] === 'generating', 'production content persistence');
  const panelTarget = await send('Target.createTarget', { url: `${origin}/panel.html` });
  const panelSession = (await send('Target.attachToTarget', { targetId: panelTarget.targetId, flatten: true })).sessionId;
  const panel = runtime(panelSession);
  await send('Runtime.enable', {}, panelSession);
  await until(() => panel('document.querySelectorAll(".bookmark").length'), n => n === 10, 'panel bookmarks');
  await panel('document.querySelector("#settings-toggle").click()');
  const layouts = [];
  for (const width of [260, 320, 380, 520]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 568, deviceScaleFactor: 1, mobile: false }, panelSession);
    const layout = await panel(`({width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,
      scope:!!document.querySelector('#refresh-scope'),buttons:document.querySelectorAll('.session-refresh button').length,
      text:document.querySelector('#refresh-sessions').textContent,
      clipped:document.querySelector('#refresh-sessions').scrollWidth>document.querySelector('#refresh-sessions').clientWidth})`);
    assert.equal(layout.overflow, false); assert.equal(layout.scope, false); assert.equal(layout.buttons, 1);
    assert.equal(layout.text, '刷新全部已收藏会话'); assert.equal(layout.clipped, false); layouts.push(layout);
    const png = await send('Page.captureScreenshot', { format: 'png' }, panelSession);
    await fs.writeFile(path.join(output, `settings-${width}.png`), Buffer.from(png.data, 'base64'));
  }
  // Observe real Chrome APIs without substituting their results. Only Native Host data is synthetic here.
  await worker(`globalThis.trace={created:[],removed:[],reloads:[],native:0,receipts:[],live:[],maximum:0};
    const run=sessionRefresh.run;sessionRefresh.run=async(...args)=>globalThis.lastRefresh=await run(...args);
    for(const method of ['create','remove','reload']){const original=chrome.tabs[method].bind(chrome.tabs);chrome.tabs[method]=async(...args)=>{
      const result=await original(...args);
      if(method==='create'){trace.created.push({...args[0],id:result.id});trace.live.push(result.id);trace.maximum=Math.max(trace.maximum,trace.live.length);}
      else if(method==='remove'){trace.removed.push(args[0]);trace.live=trace.live.filter(id=>id!==args[0]);}else trace.reloads.push(args[0]);return result;};}
    const send=chrome.tabs.sendMessage.bind(chrome.tabs);chrome.tabs.sendMessage=async(...args)=>{const r=await send(...args);if(args[1].channel==='session-bookmarks-refresh')trace.receipts.push({tabId:args[0],action:args[1].action,receipt:r});return r;};
    codexStatus.refresh=async()=>{trace.native++;return {connected:true,threads:[{threadId:'11111111-2222-3333-4444-555555555555',author:'assistant',phase:'complete'}]};};`);
  const beforeLoads = { ...loads }, beforeTabs = await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))');
  await panel('document.querySelector("#refresh-sessions").click();document.querySelector("#refresh-sessions").click()');
  await until(() => panel('document.querySelector("#refresh-sessions").disabled'), disabled => !disabled, 'UI refresh completion');
  const result = await worker('lastRefresh'), trace = await worker('trace');
  report = { browser: version.product, mode: 'isolated headless Edge; local HTTPS via profile-only DNS mapping; unmodified production extension; real tabs/messages/storage',
    nativeHost: 'synthetic snapshot here; compiled executable tested separately by npm test', realLogin: 'not accessed or verified', result, trace, beforeLoads, loads: { ...loads }, layouts };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  assert.deepEqual([result.success, result.failed, result.skipped], [8, 0, 2]);
  assert.deepEqual(result.cleanup, { created: 5, closed: 5, retained: 0, failed: 0, leakedTabIds: [] });
  assert.deepEqual(trace.reloads, [originalIds[0]]); assert.equal(trace.native, 1);
  assert.ok(trace.maximum <= 4 && trace.maximum >= 2); assert.ok(trace.created.every(t => t.active === false));
  assert.equal(loads[chat(1)] - beforeLoads[chat(1)], 1); assert.equal(loads[chat(2)], beforeLoads[chat(2)]);
  for (let n = 3; n <= 7; n++) assert.equal(loads[chat(n)], 1, `one initial load for ${chat(n)}`);
  assert.equal(loads[dots], undefined);
  assert.deepEqual(await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))'), beforeTabs);
  const saved = await worker("chrome.storage.local.get(['sessionBookmarks','sessionBookmarksRefreshDots'])");
  assert.ok(saved.sessionBookmarks.bookmarks.filter(b => b.kind === 'chatgpt').every(b => ['complete', 'generating'].includes(b.replyState?.phase)));
  assert.equal(saved.sessionBookmarksRefreshDots, undefined);
  // Real navigation failure and data-less documents exercise cleanup independently of the successful run.
  const failures = await worker(`(async()=>{
    let state=BookmarkModel.emptyState();for(const url of ${JSON.stringify([chat(96), chat(97), chat(98)])}){state=BookmarkModel.addBookmark(state,{url,title:'Failure fixture'});await repository.dispatch('add',{url,title:'Failure fixture'});}
    return BookmarkSessionRefresh.createService({browser:chrome,repository:{dispatch:async()=>({state})},codexStatus,timeoutMs:1800,pollMs:50}).run();})()`);
  assert.deepEqual([failures.success, failures.failed, failures.skipped], [0, 2, 1]);
  assert.deepEqual(failures.cleanup, { created: 3, closed: 3, retained: 0, failed: 0, leakedTabIds: [] });
  assert.deepEqual(await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))'), beforeTabs);
  assert.deepEqual(exceptions, []);
  report.failures = failures; report.productionRepliesPersisted = true; report.originalTabsPreserved = true;
  report.exceptions = exceptions; report.passed = true;
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ browser: version.product, passed: true, result, failures, maximum: trace.maximum }));
}
main().catch(async error => {
  console.error(error); process.exitCode = 1;
  const debug = { error: error.stack, loads, report };
  if (worker) try { debug.worker = await worker('(async()=>({lastRefresh:globalThis.lastRefresh,trace:globalThis.trace,tabs:await chrome.tabs.query({}),saved:await chrome.storage.local.get(null)}))()'); } catch {}
  if (socket?.readyState === WebSocket.OPEN) try {
    debug.pages = [];
    for (const target of (await send('Target.getTargets')).targetInfos.filter(t => t.type === 'page' && t.url.startsWith('https://chatgpt.com/'))) {
      const attached = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
      debug.pages.push(await runtime(attached.sessionId)('({url:location.href,html:document.documentElement.outerHTML})'));
    }
  } catch {}
  await fs.writeFile(path.join(output, 'failure.json'), JSON.stringify(debug, null, 2));
}).finally(async () => {
  if (socket?.readyState === WebSocket.OPEN) { try { await send('Browser.close'); } catch {} socket.close(); }
  if (browser && browser.exitCode === null) { await Promise.race([new Promise(resolve => browser.once('exit', resolve)), sleep(2000)]); if (browser.exitCode === null) browser.kill(); }
  for (const item of pending.values()) clearTimeout(item.timer);
  for (const connection of connections) connection.destroy();
  if (server) await new Promise(resolve => server.close(resolve));
  if (path.dirname(profile) === output && path.basename(profile).startsWith('edge-test-')) await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
