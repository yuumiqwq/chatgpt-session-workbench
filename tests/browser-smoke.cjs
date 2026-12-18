/* Optional: node tests/browser-smoke.cjs. Uses an isolated headless Edge profile. */
'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const output = process.env.WORKBENCH_BROWSER_OUTPUT ? path.resolve(process.env.WORKBENCH_BROWSER_OUTPUT) : path.join(root, 'codex-generated', ...(process.env.SESSION_REFRESH_048 === '1' ? ['task-049', 'browser'] : process.env.SESSION_REFRESH_047 === '1' ? ['task-048', 'browser'] : process.env.DOTS_UI_046 === '1' ? ['task-046', 'browser'] : process.env.DIAGNOSTICS_044 === '1' ? ['task-044', 'mv3-diagnostics'] : process.env.REPLY_LIVE_ONLY === '1' ? ['task-042', process.env.REPLY_CHAT_ONLY === '1' ? 'ordinary-chat-live' : 'reply-live', ...(process.env.REPLY_BASELINE ? [process.env.REPLY_BASELINE === 'hydrate' ? 'before-hydration' : 'before'] : [])] : process.env.TOOLBAR_ONLY === '1' ?
  ['task-042', process.env.TOOLBAR_BASELINE === '1' ? 'toolbar-before' : 'toolbar-after'] : []));
const profile = path.join(output, `edge-test-${process.pid}`);
const executable = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let edge;
let socket;
let id = 0;
const pending = new Map();
const exceptions = [];
const results = [];
const interceptedDrags = [];
async function connect(url) {
  socket = new WebSocket(url);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  socket.addEventListener('message', event => {
    const msg = JSON.parse(event.data);
    if (msg.id) {
      const item = pending.get(msg.id); if (!item) return;
      pending.delete(msg.id); clearTimeout(item.timeout);
      if (msg.error) item.reject(new Error(msg.error.message)); else item.resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') exceptions.push(msg.params.exceptionDetails);
    else if (msg.method === 'Input.dragIntercepted') interceptedDrags.push(msg.params.data);
  });
}
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const callId = ++id;
    const timeout = setTimeout(() => { pending.delete(callId); reject(new Error(`Timeout: ${method}`)); }, 12000);
    pending.set(callId, { resolve, reject, timeout });
    socket.send(JSON.stringify({ id: callId, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function main() {
  await fs.mkdir(profile, { recursive: true });
  const extensionRoot = process.env.REPLY_EXTENSION_ROOT || root;
  edge = spawn(executable, ['--headless=new', ...(process.env.ANNOTATION_RECOVERY === '1' ? ['--edge-skip-compat-layer-relaunch'] : []), '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', ...(process.env.REPLY_LIVE_ONLY === '1' ? ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] : []), '--remote-debugging-port=0', `--user-data-dir=${profile}`, ...(process.env.MV3_ONLY === '1' || process.env.REPLY_LIVE_ONLY === '1' || (process.env.SESSION_REFRESH_047 === '1' || process.env.SESSION_REFRESH_048 === '1') ? [`--load-extension=${extensionRoot}`, `--disable-extensions-except=${extensionRoot}`] : []), 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const spawned = new Promise((resolve, reject) => { edge.once('spawn', resolve); edge.once('error', reject); });
  await spawned;
  let port;
  for (let i = 0; i < 100; i++) {
    try { port = (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n'); break; } catch { await sleep(100); }
  }
  assert.ok(port, 'Headless Edge started');
  await connect(`ws://127.0.0.1:${port[0]}${port[1]}`);
  const version = await send('Browser.getVersion');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const command = (method, params) => send(method, params, sessionId);
  const evaluate = async expression => {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = async expression => {
    for (let i = 0; i < 60; i++) { if (await evaluate(expression)) return; await sleep(50); }
    throw new Error(`UI condition failed: ${expression}
${JSON.stringify({exceptions,status:await evaluate('document.querySelector("#status")?.textContent')})}`);
  };
  const click = async selector => { await evaluate(`(() => { const node = document.querySelector(${JSON.stringify(selector)}); node.focus(); node.click(); })()`); await sleep(80); };
  const fill = async (selector, value) => evaluate(`(() => {const node = document.querySelector(${JSON.stringify(selector)}); node.value = ${JSON.stringify(value)}; node.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  const mouseClick = async selector => {
    const point = await evaluate(`(() => {const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
    await command('Input.dispatchMouseEvent', {type:'mousePressed',button:'left',clickCount:1,...point});
    await command('Input.dispatchMouseEvent', {type:'mouseReleased',button:'left',clickCount:1,...point});
    await sleep(80);
  };
  const shot = async name => {
    const result = await command('Page.captureScreenshot', { format: 'png' });
    await fs.writeFile(path.join(output, name), Buffer.from(result.data, 'base64'));
  };
  if (process.env.ANNOTATION_RECOVERY === '1') {
    await command('Page.enable'); await command('Runtime.enable');
    await require('./annotation-recovery-browser.cjs')({ command, evaluate, waitFor, socket });
    assert.deepEqual(exceptions, []); return;
  }
  if (process.env.INTERACTION_058 === '1') {
    await command('Page.enable'); await command('Runtime.enable');
    await require('./interaction-browser.cjs')({ command, evaluate, waitFor, shot, root, output, version });
    assert.deepEqual(exceptions, []); return;
  }
  await command('Page.enable'); await command('Runtime.enable');
  if (process.env.DOTS_UI_046 === '1') {
    await require('./dots-ui-browser.cjs')({ command, evaluate, waitFor, shot, root, output, version });
    assert.deepEqual(exceptions, []); return;
  }
  if (process.env.REPLY_LIVE_ONLY === '1') {
    await require(process.env.REPLY_CHAT_ONLY === '1' ? './chat-live-browser.cjs' : './reply-live-browser.cjs')({ send, command, evaluate, waitFor, shot, socket, root, output, version });
    assert.deepEqual(exceptions, []); return;
  }
  if (process.env.TOOLBAR_ONLY === '1') {
    await require('./toolbar-browser.cjs')({ command, evaluate, waitFor, shot, root, output, version });
    assert.deepEqual(exceptions, []); return;
  }
  if (process.env.MV3_ONLY === '1') {
    await require('./mv3-browser.cjs')({ send, command, evaluate, waitFor, shot, socket, root, output, version });
    assert.deepEqual(exceptions, []); return;
  }
  if (process.env.CONTENT_ONLY === '1') {
    await require('./content-browser.cjs')({ command, evaluate, waitFor, shot, viewport: (width,height) => command('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:1,mobile:false}), socket, root, results });
    assert.deepEqual(exceptions, []); console.log(JSON.stringify(results)); return;
  }
  const url = pathToFileURL(path.join(root, 'panel.html')).href;
  await command('Page.navigate', { url });
  await waitFor(`document.querySelector('#empty-text')?.textContent === '还没有收藏'`);
  await waitFor('document.readyState === "complete"');
  for (const [width, height] of [[320, 568], [380, 800], [260, 568], [520, 720]]) {
    await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, `no overflow at ${width}: ${JSON.stringify(await evaluate('({width:innerWidth,scroll:document.documentElement.scrollWidth,wide:[...document.querySelectorAll("body *")].filter(n=>n.getBoundingClientRect().right>innerWidth).map(n=>({tag:n.tagName,id:n.id,width:n.getBoundingClientRect().width,right:n.getBoundingClientRect().right}))})'))}`);
    assert.equal(await evaluate('document.querySelectorAll(".bookmark").length'), 0);
    await shot(`empty-${width}.png`);
  }
  assert.equal(await evaluate('document.querySelector("#add-current").disabled'), true);
  results.push('Static file empty state: 260, 320, 380, 520 px; no overflow or sample data');

  // Exercise real panel/model/repository code against a deterministic in-memory Chrome adapter.
  const model = await fs.readFile(path.join(root, 'model.js'), 'utf8');
  const repository = await fs.readFile(path.join(root, 'repository.js'), 'utf8');
  const fixtureURL = 'https://chatgpt.com/c/12345678-abcd-4000-8000-123456789abc';
  const legacy = { version: 1, projects: [{ id: 'work', name: '工作流优化' }], bookmarks: [{ id: 'chatgpt:12345678-abcd-4000-8000-123456789abc', kind: 'chatgpt', url: fixtureURL, title: '已有收藏', projectId: 'work', createdAt: 10, updatedAt: 10 }] };
  const recovered = { version: 1, projects: Array.from({length:5}, (_, i) => ({id:`p${i}`, name:`类别${i}`})), bookmarks: Array.from({length:10}, (_, i) => ({...legacy.bookmarks[0], url:`https://chatgpt.com/c/${String(i).padStart(8, '0')}-abcd-4000-8000-123456789abc`, projectId:`p${i%5}`})) };
  const mismatch = await command('Page.addScriptToEvaluateOnNewDocument', { source: `
    globalThis.legacyCalls = [];
    Object.defineProperty(globalThis, 'chrome', { configurable:true, value: {
      runtime: { id:'old-worker', async sendMessage(message) { legacyCalls.push(message.action); return message.action === 'export' ? {ok:true,backup:${JSON.stringify(recovered)}} : {ok:true,state:${JSON.stringify(recovered)},rejected:0}; } },
      storage: {local:{async get(){return {};},async set(){}},onChanged:{addListener(){}}}
    }});` });
  await command('Page.reload');
  await waitFor('document.querySelectorAll(".bookmark").length === 10');
  assert.equal(await evaluate('document.querySelectorAll(".category-row").length'), 5);
  assert.equal(await evaluate('document.querySelector("#list-count").textContent'), '10');
  assert.equal(await evaluate('document.querySelector("#status").textContent'), '扩展需重新加载');
  assert.equal(await evaluate('document.querySelector("#add-current").disabled && document.querySelector("#import-button").disabled'), true);
  await click('#filter-unfiled'); assert.equal(await evaluate('document.querySelectorAll(".bookmark").length'), 0);
  await click('#filter-all'); assert.equal(await evaluate('document.querySelectorAll(".bookmark").length'), 10);
  assert.deepEqual(await evaluate('legacyCalls'), ['load']);
  assert.deepEqual(await evaluate('chrome.runtime.sendMessage({action:"export"}).then(r=>r.backup)'), recovered);
  await shot('legacy-worker-recovered.png');
  await command('Page.removeScriptToEvaluateOnNewDocument', { identifier: mismatch.identifier });
  results.push('v2 panel + v1 worker: 10 bookmarks / 5 categories render without errors, unfiled has 0, raw export and blocked writes');
  const init = `${model}\n${repository}\n(() => {
    const key = 'isolated-bookmark-fixture';
    let saved = JSON.parse(sessionStorage.getItem(key) || ${JSON.stringify(JSON.stringify(legacy))});
    let backup = JSON.parse(sessionStorage.getItem(key + '-backup') || 'null');
    const auxiliary = JSON.parse(sessionStorage.getItem(key + '-auxiliary') || '{}');
    let selection = sessionStorage.getItem(key + '-selection');
    const tabEvents = () => {const handlers=new Set();return {addListener(fn){handlers.add(fn);},removeListener(fn){handlers.delete(fn);},emit(...args){handlers.forEach(fn=>fn(...args));}};};
    globalThis.testFocusedWindow = 1; globalThis.testPanelWindow = 1; globalThis.testActiveTabs = null; globalThis.testPanelReports = [];
    let failNext = false; let delayNext = false; const listeners = [];
    const local = { async get(keys) { const stored={...auxiliary,...(selection !== null ? {sessionBookmarksSelectedCategory:selection} : {}), sessionBookmarks: structuredClone(saved), ...(backup ? {sessionBookmarksLegacyBackup:structuredClone(backup)} : {})}; if(keys === 'sessionBookmarksSelectedCategory' && globalThis.delaySelectionRead) { globalThis.delaySelectionRead=false; await new Promise(r=>globalThis.releaseSelectionRead=r); } return structuredClone(keys == null ? stored : Object.fromEntries([keys].flat().filter(k=>Object.hasOwn(stored,k)).map(k=>[k,stored[k]]))); }, async set(value) {
      if (delayNext) { delayNext = false; await new Promise(r => {globalThis.releaseTestWrite = r;}); }
      if (failNext) { failNext = false; throw Error('测试存储失败'); }
      if (Object.hasOwn(value, 'sessionBookmarksSelectedCategory')) {selection=value.sessionBookmarksSelectedCategory;sessionStorage.setItem(key+'-selection',selection);return;}
      if (Object.hasOwn(value, 'sessionBookmarks')) {saved = structuredClone(value.sessionBookmarks); sessionStorage.setItem(key, JSON.stringify(saved));}
      for(const name of Object.keys(value)) if(!['sessionBookmarks','sessionBookmarksLegacyBackup'].includes(name)) auxiliary[name]=structuredClone(value[name]);
      sessionStorage.setItem(key+'-auxiliary',JSON.stringify(auxiliary));
      if (Object.hasOwn(value, 'sessionBookmarksLegacyBackup')) { backup = structuredClone(value.sessionBookmarksLegacyBackup); sessionStorage.setItem(key + '-backup', JSON.stringify(backup)); }
      const changes=Object.fromEntries(Object.keys(value).map(name=>[name,{newValue:value[name]}]));
      queueMicrotask(() => listeners.forEach(fn => fn(changes, 'local')));
    }};
    const repo = BookmarkRepository.createRepository(local);
    Object.defineProperty(globalThis, 'chrome', { configurable:true, value: {
      runtime: { id:'test-adapter', connect(){return {postMessage(m){testPanelReports.push(m);},onDisconnect:tabEvents(),disconnect(){this.onDisconnect.emit();}};}, async sendMessage(message) { try {
        // This layout fixture acknowledges grouping; background/API behavior is covered by node:test.
        if (message.action === 'group-created-tab') return {ok:true,grouped:sessionStorage.getItem(key+'-auto-group') !== 'false'};
        if (message.action === 'auto-group-get') return {ok:true,enabled:sessionStorage.getItem(key+'-auto-group') !== 'false'};
        if (message.action === 'auto-group-set') { sessionStorage.setItem(key+'-auto-group',String(message.payload.enabled)); return {ok:true,enabled:message.payload.enabled}; }
        if (message.action === 'stats-today') return {ok:true,...BookmarkStatistics.closedPeriod(Date.now()),available:false};
        return {ok:true, ...await repo.dispatch(message.action, message.payload)};
      } catch(error) {return {ok:false, error:error.message};} } },
      storage: {local, onChanged:{addListener(fn) {listeners.push(fn);}}},
      tabs: {
        onCreated:tabEvents(),onUpdated:tabEvents(),onRemoved:tabEvents(),onActivated:tabEvents(),
        async query(options) {if (options.active) {if(testTabError==='query') throw Error('测试查询失败'); return testActiveTabs === null ? [{windowId:1,url:${JSON.stringify(fixtureURL)}, title:'测试：网页会话'}] : structuredClone(testActiveTabs.filter(t=>t.active && t.windowId===options.windowId));} testTabCalls.push(['query',options]); if(testTabError==='query') throw Error('测试查询失败'); return structuredClone(testTabs);},
        async get(id) {return structuredClone(testTabs.find(t=>t.id===id));},
        async remove(id) {testTabCalls.push(['remove',id]); testTabs=testTabs.filter(t=>t.id!==id);chrome.tabs.onRemoved.emit(id);},
        async update(id, options) {testTabCalls.push(['update',id,options]); if(testTabError==='update') throw Error('测试激活失败');},
        async create(options) {testTabCalls.push(['create',options]); if(testTabError==='create') throw Error('测试新建失败'); const tab={id:99,windowId:1,...options}; testTabs.push(tab); return tab;}
      },
      windows: {async getCurrent(){return {id:testPanelWindow};},onFocusChanged:tabEvents(),async getLastFocused(){return {id:testFocusedWindow};},async update(id, options) {testTabCalls.push(['focus',id,options]); if(testTabError==='focus') throw Error('测试窗口失败');}}

    }});
    globalThis.testTabs = []; globalThis.testTabCalls = []; globalThis.testTabError = '';
    globalThis.readTestState = () => structuredClone(saved);
    globalThis.readTestContent = () => {const {archiveRevision,...content}=saved;return structuredClone(content);};
    globalThis.readTestSelection = () => selection;
    globalThis.readTestBackup = () => structuredClone(backup);
    globalThis.testDispatch = (action, payload) => repo.dispatch(action, payload);
    globalThis.failTestWrite = () => {failNext = true;};
    globalThis.delayTestWrite = () => {delayNext = true;};
    globalThis.setTestRaw = value => local.set({sessionBookmarks:value});
  })();`;
  const adapter = await command('Page.addScriptToEvaluateOnNewDocument', { source: init });
  await command('Page.reload');
  await waitFor('document.querySelector("#new-category") && !document.querySelector("#new-category").disabled');
  assert.deepEqual(await evaluate('readTestState()'), legacy);
  assert.equal(await evaluate('document.querySelectorAll(".bookmark").length'), 1);
  assert.equal(await evaluate('readTestBackup()'), null);
  results.push('Version 1 loads into v2 UI without writing storage');

  if (process.env.ARCHIVE_PARITY === '1') {
    await require('./archive-parity-browser.cjs')({ command, evaluate, waitFor, shot, click, root, output, results });
    assert.deepEqual(exceptions, []); console.log(JSON.stringify(results)); return;
  }

  const viewport = async (width, height = 720) => command('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:false});
  const layout = async () => {
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
    assert.equal(await evaluate('getComputedStyle(document.documentElement).fontSize'), '15px');
    assert.equal(await evaluate('document.querySelector(".header, .brand, #backup-toggle") === null'), true);
    assert.equal(await evaluate(`(() => { const nodes = ['add-current','add-codex','settings-toggle'].map(id=>document.getElementById(id)); const [a,b,c] = nodes.map(n=>n.getBoundingClientRect()), search=document.querySelector('.search').getBoundingClientRect(); return a.top === b.top && a.right <= b.left && c.bottom < a.top && search.right <= c.left && c.right <= innerWidth && c.width >= 42 && nodes.every(n=>n.scrollWidth <= n.clientWidth && n.getBoundingClientRect().height >= 44); })()`), true);
    assert.equal(await evaluate(`(() => { const rows = [...document.querySelectorAll('.category-row')].map(n=>n.getBoundingClientRect()); return rows.length < 2 || (rows[0].top === rows[1].top && rows[0].right < rows[1].left && rows.every(r=>r.right <= innerWidth)); })()`), true);
    assert.equal(await evaluate('document.querySelector("#filter-all").getBoundingClientRect().height === 32'), true);
    assert.equal(await evaluate('document.querySelectorAll("#category-list .category-row").length === readTestState().categories.length'), true);
    assert.equal(await evaluate(`Array.from(document.querySelectorAll('dialog[open]')).every(n => n.scrollWidth <= n.clientWidth)`), true);
  };
  const drag = async (source, target, position = 'middle', screenshot) => {
    const feedback = await evaluate(`(() => {
      const source = document.querySelector(${JSON.stringify(source)}), target = document.querySelector(${JSON.stringify(target)});
      if (!source || !target) throw Error('Missing drag target');
      const dataTransfer = new DataTransfer();
      const rect = target.getBoundingClientRect();
      const clientY = rect.top + rect.height * ${position === 'before' ? 0.15 : position === 'after' ? 0.85 : 0.5};
      const clientX = rect.left + rect.width * ${position === 'before' ? 0.15 : position === 'after' ? 0.85 : 0.5};
      source.dispatchEvent(new DragEvent('dragstart', {bubbles:true, cancelable:true, dataTransfer}));
      target.dispatchEvent(new DragEvent('dragover', {bubbles:true, cancelable:true, dataTransfer, clientX, clientY}));
      globalThis.testDrop = () => {target.dispatchEvent(new DragEvent('drop', {bubbles:true, cancelable:true, dataTransfer, clientX, clientY})); source.dispatchEvent(new DragEvent('dragend', {bubbles:true, dataTransfer}));};
      return target.closest('.drop-target')?.className || target.className;
    })()`);
    if (screenshot) await shot(screenshot);
    await evaluate('testDrop()'); await sleep(300);
    return feedback;
  };
  const cat = id => `.category-row[data-category-id="${id}"]`;
  const item = id => `.bookmark[data-bookmark-id="${id}"]`;
  const group = id => `.session-project[data-project-id="${id}"]`;
  await viewport(260, 568);
  for (const selector of ['#add-current','#add-codex','#settings-toggle']) {
    await mouseClick(selector);
    if(selector === "#add-current") {assert.equal(await evaluate('document.querySelector("#add-current").title'), "此页面已收藏"); assert.equal(await evaluate('document.querySelector("#editor").open'), false); continue;}
    assert.equal(await evaluate(`document.querySelector('${selector === '#settings-toggle' ? '#settings' : '#editor'}').open`), true);
    await click(selector === '#settings-toggle' ? '#settings-close' : '#cancel-button');
  }
  results.push('All three top actions are usable with actual mouse input at 260 px');
  const inlineCategory = async name => {
    await click('#inline-category-toggle'); await fill('#inline-category-name', name); await click('#inline-category-create');
    await waitFor('document.querySelector(".inline-category").hidden');
    return evaluate('document.querySelector("[name=category]").value');
  };
  await viewport(320, 568);
  await click('.bookmark [aria-label^="编辑收藏"]');
  await fill('[name="title"]', '保留的当前对话名称');
  const secondCategory = await inlineCategory('研究');
  assert.deepEqual(await evaluate('readTestBackup()'), legacy);
  assert.equal(await evaluate('readTestState().version'), 2);
  assert.equal(await evaluate('document.querySelector("[name=title]").value'), '保留的当前对话名称');
  await click('#save-button');
  assert.equal(await evaluate('readTestState().bookmarks.length'), 1);
  assert.equal(await evaluate('readTestState().bookmarks[0].categoryId'), secondCategory);
  await click('#add-current'); assert.equal(await evaluate('document.querySelector("#editor").open'),false);
  assert.equal(await evaluate('readTestState().bookmarks.length'), 1);

  const codexURL = 'codex://threads/87654321-abcd-4000-8000-123456789abc';
  const codexId = 'codex:87654321-abcd-4000-8000-123456789abc';
  const chatId = legacy.bookmarks[0].id;
  await click('#add-codex'); await fill('[name=url]', 'javascript:alert(1)'); await fill('[name=title]', '测试'); await click('#save-button');
  assert.equal(await evaluate('!!document.querySelector("#dialog-error").textContent'), true);
  await fill('[name=url]', codexURL);
  await fill('[name=title]', '<img src=x onerror=alert(1)> 这是一条很长的测试收藏名称，用于检查窄侧栏的换行和对齐');
  await click('#inline-category-toggle'); await fill('#inline-category-name', 'Codex 分类');
  await evaluate('failTestWrite()'); await click('#inline-category-create');
  assert.equal(await evaluate('document.querySelector(".inline-error").textContent'), '测试存储失败');
  assert.equal(await evaluate('document.querySelector("[name=url]").value'), codexURL);
  await evaluate('delayTestWrite()');
  await evaluate(`document.querySelector('#inline-category-create').click(); document.querySelector('#inline-category-create').click(); document.querySelector('#editor-form').requestSubmit();`);
  assert.equal(await evaluate('document.querySelector("#cancel-button").disabled'), true);
  await evaluate(`globalThis.dialogEvents = []; for (const type of ['cancel','close','keydown']) document.querySelector('#editor').addEventListener(type, e => dialogEvents.push({type, prevented:e.defaultPrevented, key:e.key}));`);
  await command('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 });
  assert.equal(await evaluate('document.querySelector("#editor").open'), true, JSON.stringify(await evaluate('({events:dialogEvents, release:typeof releaseTestWrite, disabled:document.querySelector("#cancel-button").disabled})')));
  await evaluate('releaseTestWrite()');
  await waitFor('document.querySelector(".inline-category").hidden');
  const thirdCategory = await evaluate('document.querySelector("[name=category]").value');
  assert.equal(await evaluate('readTestState().categories.filter(c => c.name === "Codex 分类").length'), 1);
  assert.equal(await evaluate('document.querySelector("[name=url]").value'), codexURL);
  await click('#save-button');
  await waitFor('readTestState().bookmarks.length === 2');
  assert.equal(await evaluate('document.querySelectorAll(".bookmark img").length'), 0);
  assert.equal(await evaluate(`document.querySelector('a[href^="codex:"]').getAttribute('href')`), codexURL);
  assert.equal(await evaluate(`document.querySelector('a[href^="codex:"]').onclick`), null);
  results.push('Current/Codex inline category creation preserves inputs; duplicate capture, failed writes, double-click and Escape during save');

  assert.match(await drag(cat(thirdCategory), cat('work'), 'before', 'category-drag.png'), /drop-before/);
  assert.equal(await evaluate('readTestState().categories[0].id'), thirdCategory);
  const dragPoints = await evaluate(`(() => { const a=document.querySelector('${cat(thirdCategory)} .category-button').getBoundingClientRect(), b=document.querySelector('${cat('work')}').getBoundingClientRect(); return {start:{x:a.left+12,y:a.top+a.height/2},end:{x:b.right-8,y:b.top+b.height/2}}; })()`);
  await command('Input.setInterceptDrags', {enabled:true});
  await command('Input.dispatchMouseEvent', {type:'mouseMoved',...dragPoints.start});
  await command('Input.dispatchMouseEvent', {type:'mousePressed',button:'left',clickCount:1,...dragPoints.start});
  for (let step=1;step<=12;step++) await command('Input.dispatchMouseEvent', {type:'mouseMoved',button:'left',buttons:1,x:dragPoints.start.x+(dragPoints.end.x-dragPoints.start.x)*step/12,y:dragPoints.start.y+(dragPoints.end.y-dragPoints.start.y)*step/12});
  assert.ok(interceptedDrags.length, 'Mouse movement starts native HTML5 drag');
  const dragData = interceptedDrags.at(-1);
  for (const type of ['dragEnter','dragOver','drop']) await command('Input.dispatchDragEvent', {type,...dragPoints.end,data:dragData});
  await command('Input.dispatchMouseEvent', {type:'mouseReleased',button:'left',clickCount:1,...dragPoints.end});
  await command('Input.setInterceptDrags', {enabled:false});
  await waitFor(`readTestState().categories[1].id === ${JSON.stringify(thirdCategory)}`);
  await sleep(250);
  await click(`${cat(thirdCategory)} [aria-label^="编辑类别"]`);
  assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("#category-menu button"), b=>b.textContent)'), ['重命名','删除']);
  await evaluate('document.querySelector("#category-menu").hidePopover()');
  await command('Page.reload'); await waitFor('document.querySelector("#new-category") && !document.querySelector("#new-category").disabled');
  assert.equal(await evaluate('document.querySelectorAll(".category-row")[1].dataset.categoryId'), thirdCategory);
  await drag(cat(thirdCategory), cat('work'), 'before');
  assert.equal(await evaluate('readTestState().categories[0].id'), thirdCategory);
  results.push('Synthetic and native DragEvent category sorting persists after reload; menu has rename/delete only');

  assert.match(await drag(item(codexId), cat(secondCategory)), /drop-target/);
  assert.equal(await evaluate(`readTestState().bookmarks.find(b=>b.id===${JSON.stringify(codexId)}).categoryId`), secondCategory);
  await drag(item(codexId), '#filter-unfiled');
  assert.equal(await evaluate(`readTestState().bookmarks.find(b=>b.id===${JSON.stringify(codexId)}).categoryId`), null);
  assert.equal(await evaluate(`readTestState().bookmarks.find(b=>b.id===${JSON.stringify(codexId)}).projectId`), null);
  const beforeAll = await evaluate('readTestState()');
  assert.doesNotMatch(await drag(item(codexId), '#filter-all'), /drop-target/);
  assert.deepEqual(await evaluate('readTestState()'), beforeAll);
  const beforeURL = await evaluate('location.href');
  assert.equal(await evaluate(`(() => { const dataTransfer = new DataTransfer(); dataTransfer.setData('text/uri-list', 'https://example.com'); const event = new DragEvent('drop', {bubbles:true,cancelable:true,dataTransfer}); document.body.dispatchEvent(event); return event.defaultPrevented; })()`), true);
  assert.equal(await evaluate('location.href'), beforeURL);
  results.push('Session category/unfiled drops preserve metadata; All rejects drops and external link navigation is prevented');

  await drag(item(codexId), item(chatId));
  assert.equal(await evaluate('document.querySelector("#editor").open'), false);
  assert.deepEqual(await evaluate('readTestState()'), beforeAll);
  await drag(item(codexId), cat(secondCategory));
  await drag(item(codexId), item(chatId));
  assert.equal(await evaluate('document.querySelector("#dialog-title").textContent'), '新建项目');
  assert.equal(await evaluate('readTestState().projects.length'), 0);
  await click('#cancel-button');
  assert.equal(await evaluate('readTestState().projects.length'), 0);
  await drag(item(codexId), item(chatId));
  await fill('[name=project-name]', '会话研究项目'); await click('#save-button');
  await waitFor('readTestState().projects.length === 1');
  const firstProject = await evaluate('readTestState().projects[0].id');
  assert.equal(await evaluate('readTestState().projects[0].categoryId'), secondCategory);
  assert.equal(await evaluate('document.querySelectorAll(".session-project .bookmark").length'), 2);
  const thirdURL = 'codex://threads/aaaaaaaa-abcd-4000-8000-123456789abc';
  const thirdId = 'codex:aaaaaaaa-abcd-4000-8000-123456789abc';
  await click('#add-codex'); await fill('[name=url]', thirdURL); await fill('[name=title]', '第三条独立会话'); await fill('[name=category]', thirdCategory); await click('#save-button');
  assert.doesNotMatch(await drag(item(thirdId), `${group(firstProject)} legend`), /drop-target/);
  await drag(item(thirdId), cat(secondCategory));
  assert.match(await drag(item(thirdId), `${group(firstProject)} legend`, 'middle', 'project-drop.png'), /drop-target/);
  assert.equal(await evaluate('readTestState().bookmarks.every(b=>b.projectId === readTestState().projects[0].id)'), true);
  await click(`${group(firstProject)} [aria-label^="编辑项目"]`); await click('#project-rename'); await fill('[name=project-name]', '用于检查窄侧栏换行的较长项目名称'); await click('#save-button');
  for (const width of [260,320,380,520]) {
    await viewport(width, width <= 320 ? 568 : 800); await layout(); await shot(`grouped-${width}.png`);
    assert.equal(await evaluate('document.querySelector(".session-project").scrollWidth <= document.querySelector(".session-project").clientWidth'), true);
    await click('#settings-toggle'); await layout(); await shot(`settings-${width}.png`); await click('#settings-close');
  }
  results.push('Same-category session fusion and join; cross-category rejection, rename and 260/320/380/520 grouped/settings layouts');

  await viewport(320, 720);
  await click(`${item(thirdId)} [aria-label^="编辑收藏"]`);
  await fill('[name=title]', '编辑时保留的名称');
  await click('#bookmark-project-action'); await click('#save-button');
  assert.equal(await evaluate(`readTestState().bookmarks.find(b=>b.id===${JSON.stringify(thirdId)}).projectId`), null);
  await drag(item(thirdId), cat(thirdCategory));
  await drag(item(chatId), item(thirdId));
  assert.equal(await evaluate('document.querySelector("#editor").open'), false);
  assert.equal(await evaluate('readTestState().projects.length'), 0);
  assert.equal(await evaluate(`readTestState().bookmarks.find(b=>b.id===${JSON.stringify(chatId)}).categoryId`), secondCategory);
  await drag(item(chatId), cat(thirdCategory));
  await drag(item(chatId), item(thirdId)); await fill('[name=project-name]', '同类别合并'); await click('#save-button');
  assert.equal(await evaluate('readTestState().projects.length'), 1);
  assert.equal(await evaluate(`readTestState().bookmarks.find(b=>b.id===${JSON.stringify(codexId)}).projectId`), null);
  const secondProject = await evaluate(`readTestState().bookmarks.find(b=>b.id===${JSON.stringify(thirdId)}).projectId`);
  assert.equal(await evaluate(`readTestState().projects.find(p=>p.id===${JSON.stringify(secondProject)}).categoryId`), thirdCategory);
  assert.doesNotMatch(await drag(item(codexId), group(secondProject)), /drop-target/);
  await drag(item(codexId), cat(thirdCategory));
  await drag(item(codexId), group(secondProject));
  assert.equal(await evaluate('readTestState().projects.length'), 1);
  assert.equal(await evaluate('readTestState().projects[0].id'), secondProject);
  await click(`${group(secondProject)} [aria-label^="编辑项目"]`); await click('#project-dissolve'); await click('#save-button');
  assert.equal(await evaluate('readTestState().projects.length'), 0);
  assert.equal(await evaluate('readTestState().bookmarks.every(b=>b.projectId===null)'), true);
  assert.equal(await evaluate('readTestState().bookmarks.length'), 3);
  results.push('Drop onto another row detaches without merging; explicit category move, same-category fusion and automatic dissolution');

  await click(`${item(codexId)} [aria-label^="编辑收藏"]`);
  await fill('[name=title]', '编辑中保留名称');
  await inlineCategory('编辑表单中的新类别');
  await evaluate(`testDispatch('category-create', {name:'另一侧栏创建的类别'})`);
  await waitFor('Array.from(document.querySelector("[name=category]").options).some(o=>o.textContent === "另一侧栏创建的类别")');
  assert.equal(await evaluate('document.querySelector("[name=title]").value'), '编辑中保留名称');
  assert.equal(await evaluate('document.querySelector("[name=url]").value'), codexURL);
  for (const width of [260,320,380,520]) {
    await viewport(width, 720); await click('#inline-category-toggle'); await fill('#inline-category-name', '尚未提交的类别名称');
    await layout(); await shot(`editor-${width}.png`); await click('#inline-category-cancel');
  }
  await click('#save-button');
  assert.equal(await evaluate(`readTestState().bookmarks.find(b=>b.id===${JSON.stringify(codexId)}).title`), '编辑中保留名称');
  await fill('#search', '不存在的标题');
  await waitFor('document.querySelector("#empty-text").textContent === "没有匹配的收藏"');
  assert.equal(await evaluate('document.querySelector("#empty-text").textContent'), '没有匹配的收藏');
  await fill('#search', '');
  await waitFor('document.querySelector("#empty-text").textContent !== "没有匹配的收藏"');
  await click('#new-category');
  await command('Input.dispatchKeyEvent', {type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await command('Input.dispatchKeyEvent', {type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  assert.equal(await evaluate('document.querySelector("#editor").open'), false);
  assert.equal(await evaluate('document.activeElement.id'), 'new-category');
  results.push('Edit inline category creation, external updates preserve form text, search, Escape/focus and all four editor widths');

  await click(`${cat('work')} [aria-label^="编辑类别"]`); await click('#category-rename'); await fill('[name=category-name]', '工作流优化已改名'); await click('#save-button');
  assert.equal(await evaluate('readTestState().categories.find(c=>c.id==="work").name'), '工作流优化已改名');
  assert.equal(await evaluate('document.activeElement.dataset.focusKey'), 'category-edit:work');
  await drag(item(chatId), cat('work'));
  await click(`${cat('work')} [aria-label^="编辑类别"]`); await click('#category-delete'); await click('#save-button');
  assert.equal(await evaluate(`readTestState().bookmarks.find(b=>b.id===${JSON.stringify(chatId)}).categoryId`), null);
  await click('#filter-unfiled'); assert.equal(await evaluate('document.querySelectorAll(".bookmark").length'), 1); await click('#filter-all');

  // Bookmark details no longer offer project creation; drag still creates the export fixture.
  await click(`${item(chatId)} [aria-label^="编辑收藏"]`); await fill('[name=title]', '编辑后保留的名称');
  assert.equal(await evaluate('document.querySelector("#bookmark-project-action")'), null);
  assert.equal(await evaluate('document.querySelector("[name=project-target]")'), null);
  await click('#save-button');
  assert.equal(await evaluate('readTestState().projects.length'), 0);
  await drag(item(chatId), cat(await evaluate(`readTestState().bookmarks.find(b=>b.id===${JSON.stringify(codexId)}).categoryId`)));
  await drag(item(chatId), item(codexId)); await fill('[name=project-name]', '拖放建立项目'); await click('#save-button');
  assert.equal(await evaluate('readTestState().projects.length'), 1);
  assert.equal(await evaluate(`readTestState().bookmarks.find(b=>b.id===${JSON.stringify(chatId)}).title`), '编辑后保留的名称');
  const downloads = await fs.mkdtemp(path.join(output, 'downloads-'));
  const downloadBackup = async () => {
    const destination = await fs.mkdtemp(path.join(downloads, 'backup-'));
    await send('Browser.setDownloadBehavior', {behavior:'allow',downloadPath:destination});
    await click('#settings-toggle'); await click('#export-button');
    let backup;
    for(let i=0;i<60;i++) {backup=(await fs.readdir(destination)).find(n=>n.endsWith('.json')); if(backup)break; await sleep(100);}
    assert.ok(backup); return JSON.parse(await fs.readFile(path.join(destination,backup),'utf8'));
  };
  const importFile = async raw => {
    await click('#settings-toggle');
    // Exercise the settings button without opening an OS file picker.
    await evaluate(`document.querySelector('#import-file').click = () => {globalThis.importPickerRequested = true;}`);
    await click('#import-button'); assert.equal(await evaluate('importPickerRequested'), true);
    await evaluate(`(() => {const transfer=new DataTransfer(); transfer.items.add(new File([${JSON.stringify(JSON.stringify(raw))}], 'test.json', {type:'application/json'})); const input=document.querySelector('#import-file'); input.files=transfer.files; input.dispatchEvent(new Event('change'));})()`);
    await waitFor('document.querySelector("#editor").open');
  };
  const exported = await downloadBackup();
  assert.equal(exported.version, 2); assert.equal(exported.bookmarks.length, 3); assert.equal(exported.projects.length, 1);
  await click(`${item(codexId)} [aria-label^="编辑收藏"]`); await click('#delete-button');
  assert.equal(await evaluate('document.querySelector("#editor").open'), false);
  assert.equal(await evaluate('readTestState().bookmarks.length'), 2);
  await importFile(exported); await click('#save-button'); await waitFor('readTestState().bookmarks.length === 3');
  await importFile(exported); await fill('[name=mode]', 'restore'); await click('#save-button');
  assert.equal(await evaluate('document.querySelector("#dialog-title").textContent'), '替换全部收藏');
  await click('#save-button'); assert.deepEqual(await evaluate('readTestContent()'), exported);
  await importFile(legacy); await fill('[name=mode]', 'restore'); await click('#save-button'); await click('#save-button');
  assert.equal(await evaluate('readTestState().categories[0].name'), '工作流优化');
  assert.equal(await evaluate('readTestState().bookmarks.length'), 1);
  const corrupt = {...legacy, bookmarks:[...legacy.bookmarks, {url:'bad'}]};
  await evaluate(`setTestRaw(${JSON.stringify(corrupt)})`); await waitFor('document.querySelector("#new-category").disabled');
  assert.deepEqual(await downloadBackup(), { ...corrupt, archive: await evaluate('chrome.storage.local.get("sessionBookmarksRemoved").then(s=>s.sessionBookmarksRemoved.archive)') });
  await importFile(exported); assert.equal(await evaluate('document.querySelector("[name=mode]").value'), 'restore'); await click('#save-button'); await click('#save-button');
  await waitFor('!document.querySelector("#new-category").disabled');
  assert.deepEqual(await evaluate('readTestContent()'), exported);
  results.push('Settings JSON export/merge/confirmed restore, legacy import, raw damaged-data export and repair');
  for (const width of [260,320,380,520]) {await viewport(width, width<=320?568:800); await layout(); await shot(`final-${width}.png`);}
  await require('./panel-browser.cjs')({command,evaluate,waitFor,shot,viewport,layout,click,drag,results});
  await require('./panel-state-browser.cjs')({command,evaluate,waitFor,shot,viewport,layout,click,results});
  await require('./panel-feedback-browser.cjs')({command,evaluate,waitFor,shot,viewport,layout,click,mouseClick,drag,results});
  await require('./panel-order-browser.cjs')({evaluate,waitFor,shot,viewport,layout,click,fill,results});
  await require('./reply-panel-browser.cjs')({evaluate,waitFor,shot,viewport,layout,click,results});
  const panelGeometry = await require('./panel-spacing-browser.cjs')({command,evaluate,waitFor,shot,click,results,output});
  await command('Page.removeScriptToEvaluateOnNewDocument', { identifier: adapter.identifier });
  await require('./content-browser.cjs')({ command, evaluate, waitFor, shot, viewport, socket, root, results, panelGeometry });
  assert.deepEqual(exceptions, []);
  const report = { browser: version.product, userAgent: version.userAgent, extensionInstalled: false, mode: 'file rendering + mocked Chrome adapter', passed: results, exceptions };
  await fs.writeFile(path.join(output, 'browser-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
if (['SESSION_REFRESH_047', 'SESSION_REFRESH_048', 'SESSION_REFRESH_049'].some(key => process.env[key] === '1')) {
  require('./session-refresh-mv3.cjs');
} else main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (socket?.readyState === WebSocket.OPEN) { try { await send('Browser.close'); } catch {} socket.close(); }
  if (edge && edge.exitCode === null) { await Promise.race([new Promise(resolve => edge.once('exit', resolve)), sleep(3000)]); if (edge.exitCode === null) edge.kill(); }
  for (const item of pending.values()) clearTimeout(item.timeout);
  // This path is created above, bounded to this project's generated directory.
  if (path.dirname(profile) === output && path.basename(profile).startsWith('edge-test-')) {
    try { await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
});
