'use strict';
const CURRENT_VERSION = require('../manifest.json').version;
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function worker(initial,withAlarms=false) {
  const root = path.join(__dirname, '..');
  const listeners = {};
  const behavior = [];
  const values = initial === undefined ? {} : { sessionBookmarks: structuredClone(initial) };
  values.sessionBookmarksRefreshCadence = { schema: 2, entries: [], notBefore: 0 };
  const writes = [], liveTabs = new Map([[1, { id: 1, windowId: 1, url: chat, title: '网页标题' }]]);
  const chrome = {
    scripting: { async executeScript({target}) { return [{frameId:0,documentId:liveTabs.get(target.tabId)?.documentId || 'browser-document',result:liveTabs.get(target.tabId)?.url}]; } },
    tabs: { async get(id) { const tab=liveTabs.get(id); if(!tab) throw Error('tab missing'); return {...tab}; },
      onActivated: { addListener: fn => { listeners.activated = fn; } },
      onUpdated: { addListener: fn => { listeners.updated = fn; } },
      onRemoved: { addListener: fn => { listeners.removed = fn; } } },
    windows: { onRemoved: { addListener: fn => { listeners.windowRemoved = fn; } },
      onCreated: { addListener: fn => { listeners.windowCreated = fn; } },
      onBoundsChanged: { addListener: fn => { listeners.windowBounds = fn; } },
      onFocusChanged: { addListener: fn => { listeners.windowFocus = fn; } } },
    runtime: {
      id: 'extension-test', getURL: file => `chrome-extension://extension-test/${file}`,
      onInstalled: { addListener: fn => { listeners.installed = fn; } },
      onStartup: { addListener: fn => { listeners.startup = fn; } },
      onConnect: { addListener: fn => { listeners.connect = fn; } },
      onMessage: { addListener: fn => { listeners.message = fn; } }
    },
    sidePanel: { async setPanelBehavior(options) { behavior.push(options); } },
    storage: { local: { async get() { return structuredClone(values); }, async set(data) { writes.push(structuredClone(data)); Object.assign(values, structuredClone(data)); } } }
  };
  if(withAlarms)chrome.alarms={onAlarm:{addListener:fn=>{listeners.alarm=fn;}},async create(){}};
  const context = vm.createContext({ chrome, console, crypto, URL, setTimeout, clearTimeout, structuredClone });
  context.importScripts = (...files) => files.forEach(file => vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context));
  vm.runInContext(fs.readFileSync(path.join(root, 'background.js'), 'utf8'), context);
  return { chrome, listeners, behavior, values, writes, liveTabs, ready: vm.runInContext('defaultWorkbench.ready', context),
    defaultGet: chrome.tabs.get, evaluate: expression => vm.runInContext(expression, context) };
}

test('a lifecycle protection failure does not stop the periodic reply collector',async()=>{
 const w=worker(undefined,true);
 w.evaluate("collectionLifecycle.sync=async()=>{throw Error('session storage unavailable')};receivers.scan=async()=>{globalThis.alarmScans=(globalThis.alarmScans||0)+1}");
 w.listeners.alarm({name:'session-bookmarks-receivers'});await new Promise(resolve=>setImmediate(resolve));
 assert.equal(w.evaluate('alarmScans'),1);
});

test('后台启动、安装与浏览器启动均设置工具栏打开原生侧栏', async () => {
  const w = worker();
  w.chrome.tabs.query = async () => [];
  await w.listeners.installed(); await w.listeners.startup();
  assert.equal(w.behavior.length, 3);
  assert.ok(w.behavior.every(b => b.openPanelOnActionClick === true));
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.permissions, ['storage', 'alarms', 'tabs', 'sidePanel', 'tabGroups', 'nativeMessaging', 'scripting']);
  assert.equal(manifest.side_panel.default_path, 'panel.html');
  assert.equal(manifest.action.default_popup, undefined);
  assert.deepEqual(manifest.host_permissions, ['https://chatgpt.com/*']);
  assert.deepEqual(manifest.content_scripts, [{matches:['https://chatgpt.com/*'],js:['network-metadata.js','work-execution.js','work-execution-page.js','annotation-recovery.js'],run_at:'document_start',world:'MAIN',all_frames:false},
    { matches: ['https://chatgpt.com/*'], js: ['work-execution.js', 'model.js', 'libraries.js', 'collection-lifecycle.js', 'chatgpt-dom.js', 'statistics.js', 'onboarding.js', 'quick-button.js', 'quick-guide.js', 'diagnostics.js', 'content.js'], run_at: 'document_idle', all_frames: false },
    { matches: ['https://chatgpt.com/*'], exclude_matches: ['https://chatgpt.com/settings*'], js: ['dots-unread.js'], run_at: 'document_idle', all_frames: false }]);
});

test('manual Dots never probes on ready, legacy invalidation, tab events, installation or startup',async()=>{
 const w=worker();panel(w,8,null);const calls=[];
 w.chrome.tabs.query=async()=>[];w.chrome.tabs.sendMessage=async(id,m)=>{calls.push(m.channel);return {};};
 for(const method of ['create','reload','update'])w.chrome.tabs[method]=async()=>assert.fail('automatic '+method);
 w.values.sessionBookmarksDots={eligible:true};w.values.sessionBookmarksDotsQualification={plan:'pro'};
 const sender={id:w.chrome.runtime.id,url:w.chrome.runtime.getURL('panel.html')};
 const request=(action,payload={})=>new Promise(resolve=>w.listeners.message({channel:'session-bookmarks',action,payload:{windowId:8,...payload}},sender,resolve));
 assert.equal((await request('dots-get')).snapshot.eligible,false);
 for(const enabled of [true,false]){
  assert.equal((await request('dots-pro-set',{enabled})).snapshot.eligible,enabled);
  w.listeners.activated({tabId:1,windowId:8});w.listeners.updated(1,{status:'loading'},w.liveTabs.get(1));w.listeners.updated(1,{status:'complete'},w.liveTabs.get(1));
  assert.equal(w.listeners.message({channel:'session-bookmarks-dots',action:'invalidate'},contentSender(),()=>assert.fail()),false);
  await w.listeners.startup();await w.listeners.installed({reason:'update'});
  await w.evaluate('Promise.all([openedRefresh.tick(),closedWatch.tick()])');
  assert.equal((await request('dots-get')).snapshot.eligible,enabled);
 }
 assert.ok(!calls.includes('session-bookmarks-dots'));
 assert.ok(!fs.readFileSync(path.join(__dirname,'../manifest.json'),'utf8').includes('dots-native'));
});

test('explicit Pro window reserves its pending tip before preference broadcasts; failed save and hidden owner recover without replaying shown',async()=>{
 const w=worker();panel(w,1,null);panel(w,2,null);w.chrome.tabs.query=async()=>[];
 const sender={id:w.chrome.runtime.id,url:w.chrome.runtime.getURL('panel.html')};
 const request=(action,windowId,extra={})=>new Promise(resolve=>w.listeners.message({channel:'session-bookmarks',action,payload:{windowId,...extra}},sender,resolve));
 let competing;const save=w.chrome.storage.local.set;
 w.chrome.storage.local.set=async value=>{await save(value);if(value.sessionBookmarksManualPro===true)competing=request('dots-get',2);};
 const enabled=await request('dots-pro-set',1,{enabled:true});assert.equal(enabled.guide.show,true);
 assert.equal((await competing).guide.show,false);assert.equal(w.values.sessionBookmarksDotsGuide.windowId,1);
 const acknowledgement=await request('dots-guide-shown',1,{token:enabled.guide.token});assert.equal(acknowledgement.shown,true);
 await request('dots-pro-set',1,{enabled:false});assert.equal((await request('dots-pro-set',1,{enabled:true})).guide.show,false);
 delete w.values.sessionBookmarksDotsGuide;
 w.chrome.storage.local.set=async value=>{if(value.sessionBookmarksManualPro===true)throw Error('write failed');await save(value);};
 await save({sessionBookmarksManualPro:false});assert.equal((await request('dots-pro-set',1,{enabled:true})).ok,false);
 assert.equal(w.values.sessionBookmarksDotsGuide.status,'pending');
});

test('manual tutorial acknowledgement only consumes the one-shot after the actual current Dots step and retains prior shown',async()=>{
 const w=worker();panel(w,1,null);w.chrome.tabs.query=async()=>[];
 const sender={id:w.chrome.runtime.id,url:w.chrome.runtime.getURL('panel.html')};
 const acknowledge=runId=>new Promise(resolve=>w.listeners.message({channel:'session-bookmarks',action:'dots-guide-shown',payload:{windowId:1,runId}},sender,resolve));
 w.values.sessionBookmarksOnboarding={version:3,status:'active',runId:'manual',windowId:1,step:0,part:0,hint:'off',claim:null,includeDots:true};
 assert.equal((await acknowledge('manual')).shown,false);assert.equal(w.values.sessionBookmarksDotsGuide,undefined);
 w.values.sessionBookmarksOnboarding.step=3;assert.equal((await acknowledge('old-run')).shown,false);
 assert.equal((await acknowledge('manual')).shown,true);const saved=structuredClone(w.values.sessionBookmarksDotsGuide);
 assert.equal((await acknowledge('manual')).shown,true);assert.deepEqual(w.values.sessionBookmarksDotsGuide,saved);
});


test('后台只接受本扩展侧栏的消息', () => {
  const w = worker(); const message = { channel: 'session-bookmarks', action: 'load' };
  for (const sender of [{ id: 'other', url: w.chrome.runtime.getURL('panel.html') }, { id: 'extension-test', url: 'https://chatgpt.com/' }]) {
    assert.equal(w.listeners.message(message, sender, () => assert.fail('不应响应')), false);
  }
});

test('passive unread messages isolate late responses and reject legacy/foreign/permission-shaped payloads without navigation',async()=>{
 const w=worker();w.values.sessionBookmarksManualPro=true;
 for(const method of ['create','reload','update'])w.chrome.tabs[method]=async()=>assert.fail('no count navigation');
 const sender=contentSender(),message=n=>({channel:'session-bookmarks-dots-unread',action:'observe',documentURL:sender.url,unread:n});
 const request=n=>new Promise(resolve=>w.listeners.message(message(n),sender,resolve));
 let release;w.chrome.tabs.get=async()=>{await new Promise(r=>release=r);return {...w.liveTabs.get(1)};};
 const old=request(7);await new Promise(setImmediate);w.chrome.tabs.get=w.defaultGet;
 assert.equal((await request(9)).accepted,true);release();assert.equal((await old).accepted,false);
 assert.equal((await w.evaluate('dots.refresh(1)')).unread,9);
 for(const [m,s] of [[{...message(1),action:'invalidate'},sender],[message('9'),sender],
  [message(3),{...sender,url:'https://chatgpt.com/settings/account'}],[message(3),{...sender,frameId:1}]]){
   assert.equal(w.listeners.message(m,s,()=>assert.fail('rejected count message')),false);
 }
 w.listeners.updated(1,{status:'loading'},w.liveTabs.get(1));await new Promise(setImmediate);
 assert.equal((await w.evaluate('dots.refresh(1)')).unread,null);
});

test('058 late concurrent install seeds exactly once; tutorial restart and imports never recreate demos', async () => {
  const w = worker(); panel(w, 1, null);
  const sender = { id: w.chrome.runtime.id, url: w.chrome.runtime.getURL('panel.html') };
  const request = (action, payload) => new Promise(resolve => w.listeners.message({ channel: 'session-bookmarks', action, payload }, sender, resolve));
  assert.equal((await request('load')).state.bookmarks.length, 0);
  await Promise.all([w.listeners.installed({ reason: 'install' }), w.listeners.installed({ reason: 'install' })]);
  assert.equal(w.values.sessionBookmarks.bookmarks.length, 2);
  assert.equal(w.writes.filter(data => data.sessionBookmarks).length, 1);
  for (const b of w.values.sessionBookmarks.bookmarks) await request('remove', { id: b.id });
  await request('tutorial-restart', { windowId: 1 }); await w.listeners.installed({ reason: 'install' });
  assert.equal(w.values.sessionBookmarks.bookmarks.length, 0);
  assert.equal(w.values.sessionBookmarksDailyStats, undefined);
  const existing = worker(require('../model.js').emptyState());
  await existing.listeners.installed({ reason: 'install' });
  assert.equal(existing.values.sessionBookmarks.bookmarks.length, 0);
});

test('058 production refresh excludes demos without collecting status or touching daily statistics', async () => {
  const M = require('../model.js'), { event } = require('./dom-fixture.cjs');
  const w = worker(M.demoState(1)); panel(w, 1, null);
  const before = structuredClone(w.values);
  w.chrome.tabs.onActivated = event(); w.chrome.tabs.onRemoved = event();
  w.chrome.tabs.query = async () => [];
  w.chrome.tabs.create = async () => assert.fail('demo must not open tabs');
  const sender = { id: w.chrome.runtime.id, url: w.chrome.runtime.getURL('panel.html') };
  const result = await new Promise(resolve => w.listeners.message({ channel: 'session-bookmarks', action: 'refresh-sessions', payload: { windowId: 1, scope: 'all' } }, sender, resolve));
  assert.equal(result.ok, true);
  assert.deepEqual([result.success, result.failed, result.skipped, result.details.length], [0, 0, 0, 0]);
  const { sessionBookmarksRefresh, sessionBookmarksClosedWatch, ...library } = w.values;
  assert.deepEqual(library, before);
  assert.equal(sessionBookmarksRefresh.status, 'complete');
  assert.deepEqual(sessionBookmarksRefresh.details, []);
  assert.deepEqual(sessionBookmarksClosedWatch.jobs, []);
  assert.ok(w.writes.every(write => Object.keys(write).every(key => ['sessionBookmarksRefresh', 'sessionBookmarksClosedWatch'].includes(key))));
});

test('侧栏合法消息异步返回真实存储结果及校验错误', async () => {
  const w = worker();
  const sender = { id: 'extension-test', url: w.chrome.runtime.getURL('panel.html') };
  const dispatch = (action, payload) => new Promise(resolve => {
    assert.equal(w.listeners.message({ channel: 'session-bookmarks', action, payload }, sender, resolve), true);
  });
  assert.equal((await dispatch('load')).state.bookmarks.length, 0);
  const fromTab = await new Promise(resolve => {
    assert.equal(w.listeners.message({channel:'session-bookmarks',action:'load'}, {...sender,frameId:0,documentId:'browser-document',tab:{id:1,url:sender.url}}, resolve), true);
  });
  assert.equal(fromTab.ok, true);
  assert.equal((await dispatch('category-create', { name: '类别' })).state.categories.length, 1);
  const rejected = await dispatch('add', { title: '危险链接', url: 'javascript:alert(1)' });
  assert.equal(rejected.ok, false);
  assert.equal((await dispatch('load')).state.bookmarks.length, 0);
});

const chat = 'https://chatgpt.com/c/12345678-abcd-4000-8000-123456789abc';
const other = 'https://chatgpt.com/g/g-test/c/87654321-abcd-4000-8000-123456789abc';
const contentSender = () => ({ id: 'extension-test', frameId: 0, documentId: 'browser-document', url: chat, tab: { id: 1, windowId: 1, url: chat, title: '网页标题' } });

test('worker-scheduled reads wake hidden tabs but do not outlive navigation, freeze or closure',async()=>{
 const id=require('../model.js').normalizeURL(chat).id;
 for(const mode of ['background','navigated','frozen','closed']){
  const w=worker(),sender=contentSender();w.liveTabs.get(1).active=false;
  const result=new Promise(resolve=>assert.equal(w.listeners.message({channel:'session-bookmarks-receiver',action:'sample-after',id},sender,resolve),true));
  if(mode==='navigated')w.liveTabs.get(1).url='https://chatgpt.com/c/99999999-abcd-4000-8000-123456789abc';
  if(mode==='frozen')w.liveTabs.get(1).frozen=true;
  if(mode==='closed')w.liveTabs.delete(1);
  assert.equal((await result).ok,mode==='background');assert.equal(w.writes.length,0);
 }
});
const quick = (w, action, sender = contentSender(), extra = {}) => new Promise(resolve => {
  if(w.chrome.tabs.get===w.defaultGet) w.liveTabs.set(sender.tab.id,{...sender.tab});
  assert.equal(w.listeners.message({ channel: 'session-bookmarks-quick', action, url: sender.tab.url, ...extra }, sender, result => resolve(structuredClone(result))), true);
});

test('reply rechecks live route inside the repository queue and again before storage commit', async () => {
  for (const navigatesAt of [2, 3]) {
    const w = worker(); await quick(w, 'quick-add');
    let reads = 0;
    w.chrome.tabs.get = async () => ({ id: 1, url: ++reads >= navigatesAt ? other : chat });
    const M = require('../model.js');
    const message = { channel: 'session-bookmarks-reply', action: 'reply-observe', id: M.normalizeURL(chat).id,
      observation: { author: 'assistant', phase: 'complete', messageId: 'a1', userMessageId: 'u1', userMessageIds: ['u1'], observedAt: Date.now(), baseRevision: 0 } };
    const result = await new Promise(resolve => w.listeners.message(message, contentSender(), r => resolve(structuredClone(r))));
    assert.deepEqual(result, { ok: false, reason: 'reply-route-changed' });
    assert.equal(w.writes.length, 1);
    assert.equal(w.values.sessionBookmarks.bookmarks[0].replyState, undefined);
  }
});

test('reply channel authenticates top-level current ChatGPT conversation and limits responses/actions', async () => {
  const w = worker(); await quick(w, 'quick-add');
  const id = require('../model.js').normalizeURL(chat).id;
  const message = { channel: 'session-bookmarks-reply', action: 'reply-observe', id,
    observation: { author: 'assistant', phase: 'complete', messageId: 'a1', userMessageId: 'u1', userMessageIds: ['u1'], observedAt: Date.now(), baseRevision: 0, text: 'not retained' } };
  const reply = (m = message, sender = contentSender()) => new Promise(resolve => assert.equal(w.listeners.message(m, sender, r => resolve(structuredClone(r))), true));
  const valid = contentSender();
  for (const sender of [{ ...valid, id: 'other' }, { ...valid, frameId: 2 }, { ...valid, url: 'https://evil.test' }, { ...valid, tab: undefined }]) {
    assert.equal(w.listeners.message(message, sender, () => assert.fail()), false);
  }
  for (const action of ['export', 'remove', 'quick-add', 'restore']) assert.equal(w.listeners.message({ ...message, action }, valid, () => assert.fail()), false);
  assert.deepEqual(await reply({ ...message, id: id.replace('12345678', '99999999') }), { ok: false, reason: 'reply-route-changed' });
  const accepted = await reply();
  assert.equal(accepted.ok, true); assert.equal(accepted.bookmarked, true); assert.equal(accepted.revision, 1);
  assert.equal(accepted.accepted, true); assert.equal(accepted.synchronized, true);
  assert.deepEqual(Object.keys(accepted.current).sort(), ['author', 'messageId', 'observedAt', 'phase', 'revision', 'userMessageId']);
  assert.equal(accepted.current.phase, 'complete');
  assert.doesNotMatch(JSON.stringify(w.values), /not retained/);
  const duplicate = await reply(); assert.equal(duplicate.accepted, false); assert.equal(duplicate.synchronized, true);
  assert.equal(w.writes.length, 2);
  w.chrome.tabs.get = async () => ({ id: 1, url: chat, pendingUrl: other });
  assert.deepEqual(await reply(), { ok: false, reason: 'reply-route-changed' }); assert.equal(w.writes.length, 2);
  assert.equal(w.listeners.message({ channel: 'session-bookmarks', action: 'reply-observe' }, { id: w.chrome.runtime.id, url: w.chrome.runtime.getURL('panel.html') }, () => assert.fail()), false);
});

test('065 startup, install and update defer pending checks; and owned popup window events do not notify tutorial UI', async () => {
  const w = worker();
  w.evaluate(`globalThis.calls={startup:0,focus:0,bounds:0,created:0,ui:0};
    closedWatch.startup=async()=>{calls.startup++};
    closedWatch.ownsWindow=id=>id===999;
    closedWatch.windowChanged=async(w,focused)=>{focused?calls.focus++:calls.bounds++};
    closedWatch.windowCreated=async()=>{calls.created++};
    onboarding.ownerWindow=async()=>{calls.ui++;return null};`);
  await w.listeners.startup();
  await w.listeners.installed({ reason: 'update' }); assert.equal(w.evaluate('calls.startup'), 2);
  await w.listeners.installed({ reason: 'install' });
  w.listeners.windowFocus(999); w.listeners.windowFocus(-1); w.listeners.windowFocus(8);
  w.listeners.windowBounds({ id: 999, state: 'normal' }); w.listeners.windowCreated({ id: 8, type: 'normal' });
  assert.deepEqual(JSON.parse(w.evaluate('JSON.stringify(calls)')), { startup: 3, focus: 2, bounds: 1, created: 1, ui: 1 });
});

test('065 a live-validated generating write may finish across close; completion and unvalidated writes may not', async () => {
  const M = require('../model.js'), { flush } = require('./dom-fixture.cjs');
  for (const [phase, closesAt, accepted] of [['generating', 2, true], ['complete', 2, false], ['generating', 1, false]]) {
    const initial = M.addBookmark(M.emptyState(), { url: chat, title: 'Race fixture' }), w = worker(initial);
    let open = true, reads = 0;
    w.chrome.tabs.query = async () => open ? [{ id: 1, url: chat, windowId: 1 }] : [];
    await flush();
    assert.equal(w.values.sessionBookmarksClosedWatch.live.length, 1);
    w.chrome.tabs.get = async () => {
      if (++reads === closesAt) { open = false; w.listeners.removed(1, { windowId: 1 }); }
      if (!open) throw Error('closed'); return { id: 1, url: chat, windowId: 1 };
    };
    const message = { channel: 'session-bookmarks-reply', action: 'reply-observe', id: M.normalizeURL(chat).id,
      observation: { author: 'assistant', phase, messageId: 'a1', userMessageId: 'u1', userMessageIds: ['u1'], observedAt: Date.now(), baseRevision: 0 } };
    const result = await new Promise(resolve => w.listeners.message(message, contentSender(), r => resolve(structuredClone(r))));
    await flush(); assert.equal(result.ok, accepted);
    assert.equal(w.values.sessionBookmarksClosedWatch.jobs.length, accepted ? 1 : 0);
    assert.equal(w.values.sessionBookmarks.bookmarks[0].replyState?.phase, accepted ? 'generating' : undefined);
  }
});

test('快捷查询零写入、添加固定未分类且仅返回布尔状态，并发重复添加不修改', async () => {
  const w = worker();
  assert.deepEqual(await quick(w, 'quick-check'), { ok: true, bookmarked: false });
  assert.equal(w.writes.length, 0);
  const responses = await Promise.all([quick(w, 'quick-add', contentSender(), { payload: { title: '伪造标题', url: other, categoryId: 'x', projectId: 'y' } }), quick(w, 'quick-add')]);
  for (const response of responses) assert.deepEqual(response, { ok: true, bookmarked: true });
  const entry = w.values.sessionBookmarks.bookmarks[0];
  assert.equal(entry.url, chat); assert.equal(entry.title, '网页标题');
  assert.equal(entry.categoryId, null); assert.equal(entry.projectId, null);
  assert.equal(w.writes.length, 1);
  assert.deepEqual(await quick(w, 'quick-check'), { ok: true, bookmarked: true });
});

test('已有类别、项目、标题及时间在重复快捷收藏后逐字段保留', async () => {
  const M = require('../model.js');
  let state = M.createCategory(M.emptyState(), { id: 'a', name: '保留类别' });
  state = M.addBookmark(state, { url: chat, title: '保留标题', categoryId: 'a' }, 10);
  state = M.addBookmark(state, { url: other, title: '另一条', categoryId: 'a' }, 20);
  state = M.createProject(state, { id: 'p', name: '保留项目', sourceId: state.bookmarks[0].id, targetId: state.bookmarks[1].id }, 30);
  const w = worker(state);
  assert.deepEqual(await quick(w, 'quick-add'), { ok: true, bookmarked: true });
  assert.deepEqual(w.values.sessionBookmarks, state); assert.equal(w.writes.length, 0);
  const legacy = { version: 1, projects: state.categories, bookmarks: state.bookmarks.map(b => ({ ...b, projectId: 'a' })) };
  const old = worker(legacy);
  await quick(old, 'quick-add'); assert.equal(old.writes.length, 0);
  assert.deepEqual(old.values.sessionBookmarks, legacy);
});

test('拒绝伪造 sender、子帧、协议域名路径绕过、任意操作和过时路由', async () => {
  const w = worker();
  await w.ready;
  const valid = contentSender();
  const invalid = [
    { ...valid, id: 'other' }, { ...valid, frameId: 1 }, { ...valid, frameId: undefined },
    { ...valid, tab: undefined }, { ...valid, tab: { url: chat } },
    { ...valid, url: 'https://evil.test/' }, { ...valid, url: 'http://chatgpt.com/' },
    ...['http://chatgpt.com/c/12345678-abcd-4000-8000-123456789abc', 'https://chatgpt.com.evil.test/', 'https://evil.test@chatgpt.com/c/12345678-abcd-4000-8000-123456789abc', 'javascript:alert(1)', 'codex://threads/12345678-abcd-4000-8000-123456789abc', 'https://chatgpt.com/', 'https://chatgpt.com/x/../c/12345678-abcd-4000-8000-123456789abc'].map(url => ({ ...valid, tab: { id: 1, url } }))
  ];
  for (const sender of invalid) assert.equal(w.listeners.message({ channel: 'session-bookmarks-quick', action: 'quick-add', url: chat }, sender, () => assert.fail()), false);
  for (const action of ['load', 'export', 'restore', 'remove', 'category-create', '__proto__', undefined]) assert.equal(w.listeners.message({ channel: 'session-bookmarks-quick', action, url: chat }, valid, () => assert.fail()), false);
  for (const url of ['https://evil.test/', 'codex://threads/12345678-abcd-4000-8000-123456789abc', undefined]) assert.equal(w.listeners.message({ channel: 'session-bookmarks-quick', action: 'quick-add', url }, valid, () => assert.fail()), false);
  const mismatch = await new Promise(resolve => assert.equal(w.listeners.message({channel:'session-bookmarks-quick',action:'quick-add',url:other},valid,r=>resolve(structuredClone(r))),true));
  assert.equal(mismatch.ok,false); assert.equal(mismatch.code,'QUICK_ROUTE_CHANGED');
  assert.equal(w.listeners.message({ channel: 'session-bookmarks', action: 'export' }, valid, () => assert.fail()), false);
  assert.equal(w.writes.length, 0);
});

test('快捷保存损坏数据时不写入，错误不包含私人数据', async () => {
  const raw = { version: 1, projects: [], bookmarks: [{ title: '私人名称', url: 'bad' }] };
  const w = worker(raw);
  const result = await quick(w, 'quick-add');
  assert.equal(result.ok, false); assert.doesNotMatch(result.error, /私人名称/);
  assert.deepEqual(w.values.sessionBookmarks, raw); assert.equal(w.writes.length, 0);
});

function panel(w, windowId, categoryId, sender = { id: w.chrome.runtime.id, url: w.chrome.runtime.getURL('panel.html') }, name = 'session-bookmarks-panel') {
  let message = () => {}, disconnect = () => {};
  const port = { name, sender, onMessage: { addListener(fn) { message = fn; } }, onDisconnect: { addListener(fn) { disconnect = fn; } } };
  w.listeners.connect(port);
  let visible = true;
  const select = (category, window = windowId) => message({ windowId: window, categoryId: category, visible });
  select(categoryId);
  return { select, setVisible(value) { visible = value; select(categoryId); }, close: () => disconnect() };
}
function categorized() {
  const M = require('../model.js');
  return M.createCategory(M.createCategory(M.emptyState(), { id: 'a', name: '甲' }), { id: 'b', name: '乙' });
}

test('manual libraries preserve the default, isolate bookmarks and archives, and reject stale panel writes', async () => {
  const M = require('../model.js');
  const first = M.addBookmark(categorized(), { url: chat, title: '默认库收藏', categoryId: 'a' });
  const w = worker(first);
  await w.ready;
  const sender = { id: w.chrome.runtime.id, url: w.chrome.runtime.getURL('panel.html') };
  const request = (action, payload, libraryRevision = 0) => new Promise(resolve => {
    w.listeners.message({ channel: 'session-bookmarks', action, payload, libraryRevision }, sender, resolve);
  });
  const created = await request('library-create', { name: '第二个账号' });
  assert.equal(created.ok, true);
  assert.equal(created.registry.items[0].name, '默认库');
  assert.equal((await request('load', {}, 1)).state.bookmarks.length, 0);
  assert.equal((await request('add', { url: other, title: '过时请求' })).ok, false);
  assert.equal((await request('add', { url: other, title: '新库收藏' }, 1)).ok, true);
  await request('remove', { id: M.normalizeURL(other).id }, 1);
  assert.equal((await request('archive-load', {}, 1)).archive.length, 1);
  await request('library-select', { id: 'default' }, 1);
  assert.equal((await request('load', {}, 2)).state.bookmarks[0].title, '默认库收藏');
  assert.equal((await request('archive-load', {}, 2)).archive.length, 0);
  assert.deepEqual(w.values.sessionBookmarks, first);
  await request('library-select', { id: created.registry.activeId }, 2);
  assert.equal((await request('archive-load', {}, 3)).archive[0].title, '新库收藏');
});

test('Dots request arriving before panel registration gets an explicit no-effect response', async () => {
  const w = worker(), sender = { id: w.chrome.runtime.id, url: w.chrome.runtime.getURL('panel.html'), documentId: 'panel-document' };
  let reply;
  w.chrome.tabs.create = async () => assert.fail('unregistered request must have no effect');
  await w.ready;
  w.listeners.message({ channel: 'session-bookmarks', action: 'dots-open', payload: { windowId: 7 } },sender,value => { reply = value; });
  assert.equal(reply?.code,'panel-not-registered');
  assert.equal(reply?.ok,false);
});

test('070 geometry reads only the active ChatGPT tab belonging to the requesting panel', async () => {
  const w = worker(), sender = { id: w.chrome.runtime.id, url: w.chrome.runtime.getURL('panel.html'), documentId: 'geometry-panel' };
  const connected = panel(w, 7, null, sender), calls = [];
  let tabs = [{ id: 9, windowId: 7, active: true, url: chat }], geometry = { centerY: 126, innerHeight: 900, devicePixelRatio: 1.25 };
  w.chrome.tabs.query = async query => { assert.deepEqual(JSON.parse(JSON.stringify(query)), { active: true, windowId: 7 }); return structuredClone(tabs); };
  w.chrome.tabs.sendMessage = async (...args) => { calls.push(args); return { geometry, ignoredPrivateField: 'not forwarded' }; };
  const message = { channel: 'session-bookmarks', action: 'tutorial-geometry', payload: { windowId: 7 } };
  const read = () => new Promise(resolve => assert.equal(w.listeners.message(message, sender, result => resolve(structuredClone(result))), true));
  assert.deepEqual(await read(), { ok: true, geometry });
  assert.equal(calls.length, 1); assert.equal(calls[0][0], 9); assert.equal(calls[0][1].action, 'quick-geometry');
  assert.equal(calls[0][2].frameId, 0);
  for (const change of [{ windowId: 8 }, { active: false }, { url: 'https://example.test/' }, { pendingUrl: 'https://example.test/' }]) {
    tabs = [{ id: 9, windowId: 7, active: true, url: chat, ...change }];
    assert.equal((await read()).geometry, null);
  }
  tabs = [{ id: 9, windowId: 7, active: true, url: chat }];
  w.chrome.tabs.sendMessage = async () => { tabs[0].id = 10; return { geometry }; };
  assert.equal((await read()).geometry, null);
  w.chrome.tabs.sendMessage = async () => ({ geometry }); geometry = { ...geometry, devicePixelRatio: 0 };
  assert.equal((await read()).geometry, null);
  assert.equal(w.listeners.message(message, { ...sender, documentId: 'another' }, () => assert.fail()), false);
  connected.close();
});

test('教程安装/升级种子与可信面板绑定；网页只接受本扩展顶层同会话消息', async () => {
  const O = require('../onboarding.js'), w = worker();
  await w.listeners.installed({ reason: 'install' }); assert.equal(w.values[O.KEY].status, 'pending');
  const sender = { id: w.chrome.runtime.id, url: w.chrome.runtime.getURL('panel.html'), documentId: 'owner' };
  const connected = panel(w, 1, 'a', sender);
  const send = (message, from = sender) => new Promise(resolve => assert.equal(w.listeners.message(message, from, r => resolve(structuredClone(r))), true));
  const open = { channel: 'session-bookmarks', action: 'tutorial-open', payload: { windowId: 1 } };
  for (const from of [{ ...sender, documentId: 'other' }, { ...sender, url: chat }, { ...sender, tab: { windowId: 2 } }]) {
    assert.equal(w.listeners.message(open, from, () => assert.fail()), false);
  }
  assert.equal(w.listeners.message({ ...open, payload: { windowId: 2 } }, sender, () => assert.fail()), false);
  const view = await send(open); assert.equal(view.show, true);
  await send({ ...open, action: 'tutorial-step', payload: { windowId: 1, runId: view.runId, expectedStep: 0, step: 1 } });
  connected.setVisible(false);
  w.chrome.tabs.get = async () => ({ id: 1, windowId: 1, active: true, url: chat });
  const message = { channel: O.CHANNEL, action: 'hint-claim', url: chat }, valid = contentSender();
  for (const from of [{ ...valid, id: 'other' }, { ...valid, frameId: 1 }, { ...valid, url: other }, { ...valid, tab: { ...valid.tab, url: other } }, { ...valid, tab: undefined }]) {
    assert.equal(w.listeners.message(message, from, () => assert.fail()), false);
  }
  for (const action of ['tutorial-restart', 'remove', 'load']) assert.equal(w.listeners.message({ ...message, action }, valid, () => assert.fail()), false);
  const claim = await send(message, valid); assert.equal(claim.show, true); assert.equal(claim.confirmed, false);
  assert.equal((await send({ ...message, action: 'hint-shown', runId: claim.runId, token: claim.token }, valid)).confirmed, true);
  assert.deepEqual(w.values.sessionBookmarks.bookmarks.map(b => b.title), ['示例1', '示例2']);
  const upgrade = worker(); await upgrade.listeners.installed({ reason: 'update' }); assert.equal(upgrade.values[O.KEY].status, 'existing');
});

test('058 page return opens the side panel during message dispatch, retry preserves tutorial run', async () => {
  const O=require('../onboarding.js'),w=worker();await w.listeners.installed({reason:'install'});
  const owner=panel(w,1,'a'), sender={id:w.chrome.runtime.id,url:w.chrome.runtime.getURL('panel.html')};
  w.chrome.tabs.get=async()=>({id:1,windowId:1,active:true,url:chat});
  w.chrome.tabs.query=async()=>[{id:1,windowId:1,active:true,url:chat}];
  w.chrome.tabs.sendMessage=async()=>({ready:true});
  const request=(action,payload)=>new Promise(resolve=>w.listeners.message({channel:'session-bookmarks',action,payload},sender,resolve));
  const view=await request('tutorial-open',{windowId:1});
  await request('tutorial-step',{windowId:1,runId:view.runId,expectedStep:0,step:1});
  const transferred=await request('tutorial-handoff',{windowId:1,runId:view.runId,expectedStep:1});assert.equal(transferred.handoff,true);
  owner.close();
  const hint=(action,extra={})=>new Promise(resolve=>w.listeners.message({channel:O.CHANNEL,action,url:chat,...extra},contentSender(),resolve));
  const claim=await hint('hint-claim');let opened=0;
  w.chrome.sidePanel.open=()=>{opened++;return Promise.reject(Error('fixture open failed'));};
  const failed=hint('hint-return',{...claim,step:2});assert.equal(opened,1);
  assert.equal((await failed).ok,false);assert.equal(w.values[O.KEY].step,1);
  w.chrome.sidePanel.open=()=>{opened++;return Promise.resolve();};
  const success=hint('hint-return',{...claim,step:2});assert.equal(opened,2);
  assert.equal((await success).returned,true);assert.equal(w.values[O.KEY].step,2);assert.equal(w.values[O.KEY].runId,view.runId);
});

test('所有连接的可见性参与教程资格，隐藏/关闭只通知所属窗口活跃页，重新可见撤回提示', async () => {
  const { flush } = require('./dom-fixture.cjs'); const O = require('../onboarding.js'), w = worker(categorized());
  const sent = [], queries = [];
  w.chrome.tabs.get = async () => ({ id: 1, windowId: 1, active: true, url: chat });
  w.chrome.tabs.query = async q => { queries.push(structuredClone(q)); return [{ id: q.windowId, windowId: q.windowId, active: true, url: chat }]; };
  w.chrome.tabs.sendMessage = async (id, message) => sent.push({ id, action: message.action });
  await w.listeners.installed({ reason: 'install' });
  const owner = panel(w, 1, 'a'), replacement = panel(w, 1, 'b'), otherWindow = panel(w, 2, 'a');
  const sender = { id: w.chrome.runtime.id, url: w.chrome.runtime.getURL('panel.html') };
  const request = (action, payload) => new Promise(resolve => w.listeners.message({ channel: 'session-bookmarks', action, payload }, sender, resolve));
  const view = await request('tutorial-open', { windowId: 1 });
  await request('tutorial-step', { windowId: 1, runId: view.runId, expectedStep: 0, step: 1 }); await flush();
  const hint = (action, extra = {}) => new Promise(resolve => w.listeners.message({ channel: O.CHANNEL, action, url: chat, ...extra }, contentSender(), resolve));
  owner.setVisible(false); await flush(); assert.equal((await hint('hint-claim')).show, false);
  replacement.setVisible(false); await flush();
  await quick(w, 'quick-add'); assert.equal(w.values.sessionBookmarks.bookmarks[0].categoryId, null);
  const otherSender = contentSender(); otherSender.tab.windowId = 2; otherSender.url = otherSender.tab.url = other;
  const previousGet=w.chrome.tabs.get; w.chrome.tabs.get=async()=>({...otherSender.tab});
  await quick(w, 'quick-add', otherSender); w.chrome.tabs.get=previousGet; assert.equal(w.values.sessionBookmarks.bookmarks[0].categoryId, 'a');
  const claim = await hint('hint-claim'); assert.equal(claim.show, true);
  replacement.setVisible(true); await flush(); assert.equal((await hint('hint-status', claim)).show, false);
  replacement.close(); await flush(); assert.equal((await hint('hint-status', claim)).show, true);
  const before = sent.length; otherWindow.setVisible(false); otherWindow.close(); await flush(); assert.equal(sent.length, before);
  assert.ok(sent.length > 0); assert.ok(sent.every(item => item.id === 1 && item.action === 'hint-probe'));
  assert.ok(queries.filter(q => Object.keys(q).length).every(q => q.windowId === 1 && q.active === true));
  owner.close();
});
for (const selected of ['a', 'b', 'all', 'unfiled', 'deleted', {}, null, 'a!']) test(`活动面板选择 ${JSON.stringify(selected)}，快速收藏仅使用有效类别`, async () => {
  const w = worker(categorized()); panel(w, 1, selected);
  await quick(w, 'quick-check'); assert.equal(w.writes.length, 0);
  await quick(w, 'quick-add');
  const b = w.values.sessionBookmarks.bookmarks[0];
  assert.equal(b.categoryId, ['a','b'].includes(selected) ? selected : null);
  assert.equal(b.projectId, null);
});
test('面板按窗口登记、切换即时生效、关闭撤销，旧断开不撤销刷新后的连接', async () => {
  const w = worker(categorized()); const old = panel(w, 1, 'a'); panel(w, 2, 'b');
  const fresh = panel(w, 1, 'b'); old.select('a'); old.close();
  await quick(w, 'quick-add'); assert.equal(w.values.sessionBookmarks.bookmarks[0].categoryId, 'b');
  fresh.select('a');
  const sender = contentSender(); sender.tab.url = other; sender.url = other;
  await quick(w, 'quick-add', sender); assert.equal(w.values.sessionBookmarks.bookmarks[0].categoryId, 'a');
  const before = structuredClone(w.values); fresh.select('b'); await quick(w, 'quick-add', sender);
  assert.deepEqual(w.values, before);
  fresh.close(); fresh.select('a');
  const third = 'https://chatgpt.com/c/aaaaaaaa-abcd-4000-8000-123456789abc'; sender.url = sender.tab.url = third;
  await quick(w, 'quick-add', sender); assert.equal(w.values.sessionBookmarks.bookmarks[0].categoryId, null);
  sender.tab.windowId = 2; sender.url = sender.tab.url = 'https://chatgpt.com/c/bbbbbbbb-abcd-4000-8000-123456789abc';
  await quick(w, 'quick-add', sender); assert.equal(w.values.sessionBookmarks.bookmarks[0].categoryId, 'b');
});
test('没有当前窗口连接、后台重启或删除了选择类别时回退未分类，历史选择不证明打开', async () => {
  for (const scenario of ['other-window', 'restart', 'deleted']) {
    const w = worker(categorized()); w.values.sessionBookmarksSelectedCategory = 'a';
    if (scenario === 'other-window') panel(w, 2, 'a');
    if (scenario === 'deleted') { panel(w, 1, 'a'); w.values.sessionBookmarks.categories = w.values.sessionBookmarks.categories.filter(c => c.id !== 'a'); }
    await quick(w, 'quick-add'); assert.equal(w.values.sessionBookmarks.bookmarks[0].categoryId, null);
  }
});
test('拒绝外部页面与伪造面板来源、无效窗口，以及连接切换窗口', async () => {
  for (const [sender, name, windowId] of [
    [{id:'other',url:'chrome-extension://extension-test/panel.html'}, 'session-bookmarks-panel', 1],
    [{id:'extension-test',url:chat}, 'session-bookmarks-panel', 1],
    [{id:'extension-test',url:'chrome-extension://extension-test/panel.html'}, 'wrong', 1],
    [{id:'extension-test',url:'chrome-extension://extension-test/panel.html'}, 'session-bookmarks-panel', -1]
  ]) {
    const w = worker(categorized()); panel(w, windowId, 'a', sender, name); await quick(w, 'quick-add');
    assert.equal(w.values.sessionBookmarks.bookmarks[0].categoryId, null);
  }
  const w = worker(categorized()); const p = panel(w, 2, 'a'); p.select('b', 1);
  await quick(w, 'quick-add'); assert.equal(w.values.sessionBookmarks.bookmarks[0].categoryId, null);
});

test('统计独立入口仅接收顶层 ChatGPT 的数值事件，主页可启用且与收藏存储分离', async () => {
  const w = worker(); const key = 'sessionBookmarksDailyStats';
  const send = (message, sender = contentSender()) => new Promise(resolve => assert.equal(w.listeners.message(message, sender, result => resolve(structuredClone(result))), true));
  const startedAt = Date.now();
  const start = { channel: 'session-bookmarks-statistics', action: 'stats-start', startedAt };
  const home = contentSender(); home.url = home.tab.url = 'https://chatgpt.com/';
  w.chrome.tabs.get = async () => ({ id: 1, url: home.url });
  assert.equal((await send(start, home)).ok, true);
  const record = { channel: start.channel, action: 'stats-record', event: { transactionId: 'tx', messageId: 'msg', sentAt: Date.now(), characters: 8 } };
  assert.equal((await send(record, home)).recorded, true);
  assert.equal((await send(record, home)).recorded, false);
  assert.equal(w.values.sessionBookmarks, undefined); assert.equal(w.values[key].events.length, 1);
  for (const sender of [{ ...home, id: 'other' }, { ...home, frameId: 1 }, { ...home, tab: undefined },
    { ...home, url: 'http://chatgpt.com/' }, { ...home, url: 'https://evil.test@chatgpt.com/' }]) {
    assert.equal(w.listeners.message(record, sender, () => assert.fail()), false);
  }
  for (const action of ['stats-today', 'load', 'restore', 'auto-group-set', 'group-created-tab']) {
    assert.equal(w.listeners.message({ ...start, action }, home, () => assert.fail()), false);
  }
  const before = structuredClone(w.values);
  assert.equal((await send({ ...record, event: { ...record.event, text: 'rejected plaintext' } }, home)).ok, false);
  assert.deepEqual(w.values, before);
  w.chrome.tabs.get = async () => ({ url: home.url, pendingUrl: 'https://example.com' });
  assert.equal((await send(record, home)).ok, false);
  const panelSender = { id: w.chrome.runtime.id, url: w.chrome.runtime.getURL('panel.html') };
  const totals = await send({ channel: 'session-bookmarks', action: 'stats-today' }, panelSender);
  assert.equal(totals.ok, true); assert.equal(totals.available, false); assert.equal(totals.events, undefined);
  assert.equal(w.listeners.message({ channel: 'session-bookmarks', action: 'stats-record', payload: record.event }, panelSender, () => assert.fail()), false);
});

test('后台分组与设置仅接受可信面板，URL/window 取真实标签，不开放网页调用', async () => {
  const w = worker(); const grouped = [], renamed = [];
  w.chrome.tabs.get = async id => ({ id, url: chat, windowId: 7, groupId: -1 });
  w.chrome.tabs.group = async options => { grouped.push(structuredClone(options)); return 9; };
  w.chrome.tabGroups = { async query() { return []; }, async update(id, options) { renamed.push([id, structuredClone(options)]); } };
  await w.ready;
  const sender = { id: w.chrome.runtime.id, url: w.chrome.runtime.getURL('panel.html') };
  const dispatch = (action, payload) => new Promise(resolve => assert.equal(w.listeners.message({ channel: 'session-bookmarks', action, payload }, sender, result => resolve(structuredClone(result))), true));
  for (const action of ['group-created-tab', 'auto-group-get', 'auto-group-set']) {
    assert.equal(w.listeners.message({ channel: 'session-bookmarks', action, payload: { tabId: 1, enabled: false } }, contentSender(), () => assert.fail()), false);
  }
  assert.deepEqual(await dispatch('auto-group-get'), { ok: true, enabled: true });
  assert.deepEqual(await dispatch('group-created-tab', { tabId: 1, windowId: 999, url: 'https://example.com' }), { ok: true, grouped: true });
  assert.deepEqual(grouped, [{ tabIds: [1], createProperties: { windowId: 7 } }]);
  assert.deepEqual(renamed, [[9, { title: 'chatgpt' }]]);
  await dispatch('auto-group-set', { enabled: false });
  assert.deepEqual(await dispatch('auto-group-get'), { ok: true, enabled: false });
  await dispatch('group-created-tab', { tabId: 2 }); assert.equal(grouped.length, 1);
  w.chrome.tabs.get = async id => ({ id, url: 'https://example.com', windowId: 7 });
  assert.deepEqual(await dispatch('group-created-tab', { tabId: 3 }), { ok: true, grouped: false });
  await dispatch('auto-group-set', { enabled: true });
  assert.deepEqual(await dispatch('group-created-tab', { tabId: 3 }), { ok: false, error: '页面已打开，自动分组失败。' });
  w.chrome.tabs.get = async id => ({ id, url: chat, windowId: 7, groupId: -1 });
  assert.equal((await dispatch('group-created-tab', { tabId: 4, createdURL: other })).ok, false);
  assert.equal((await dispatch('group-created-tab', { tabId: 4, createdURL: 'https://example.com/' })).ok, false);
  assert.equal(w.values.sessionBookmarks, undefined);
});

test('048 refresh requires an authenticated live panel and preserves previously saved replies', async () => {
  const { event } = require('./dom-fixture.cjs');
  const M = require('../model.js');
  let initial = M.addBookmark(M.emptyState(), { url: chat, title: '已收藏' });
  initial = M.observeReply(initial, { id: initial.bookmarks[0].id, author: 'assistant', phase: 'complete', messageId: 'saved', userMessageId: 'turn', userMessageIds: ['turn'], observedAt: 100, baseRevision: 0 }, 100);
  const w = worker(initial); panel(w, 1, null);
  const before = structuredClone(w.values.sessionBookmarks), reloads = [];
  w.chrome.runtime.getManifest = () => ({ version: CURRENT_VERSION });
  w.chrome.tabs.onUpdated = event(); w.chrome.tabs.onRemoved = event(); w.chrome.tabs.onActivated = event();
  w.chrome.tabs.query = async () => [{ id: 10, windowId: 1, url: chat, status: 'complete' }];
  w.chrome.tabs.get = async () => ({ id: 10, windowId: 1, url: chat, status: 'complete' });
  w.chrome.tabs.reload = async id => { reloads.push(id); await w.chrome.tabs.onUpdated.emit(id, { status: 'complete' }); };
  w.chrome.windows.get=async()=>({focused:false});
  w.chrome.tabs.sendMessage = async (id,m) => ({ version: CURRENT_VERSION, url: chat, id: M.normalizeURL(chat).id, initialized: true,documentId:'doc',routeEpoch:1,sampledAt:Date.now(),requestId:m.requestId,storedRevision:1,
    replyState: initial.bookmarks[0].replyState });
  const message = { channel: 'session-bookmarks', action: 'refresh-sessions', payload: { windowId: 1, scope: 'all' } };
  const sender = { id: w.chrome.runtime.id, url: w.chrome.runtime.getURL('panel.html') };
  await w.ready;
  assert.equal(w.listeners.message(message, { ...sender, url: chat }, () => assert.fail()), false);
  assert.equal(w.listeners.message({ ...message, payload: { windowId: 2, scope: 'all' } }, sender, () => assert.fail()), false);
  const result = await new Promise(resolve => assert.equal(w.listeners.message(message, sender, resolve), true));
  assert.deepEqual([result.ok, result.success, result.failed, result.skipped], [true, 1, 0, 0]);
  assert.deepEqual(reloads, []); assert.deepEqual(w.values.sessionBookmarks, before); assert.equal(w.writes.filter(value => value.sessionBookmarks).length, 0);
});

test('071 quick add reads the fresh SPA tab instead of rejecting its stale sender snapshot', async()=>{
 const w=worker(),sender=contentSender();
 w.chrome.tabs.get=async()=>({...sender.tab,url:other,title:'Fresh SPA title'});
 const result=await new Promise(resolve=>assert.equal(w.listeners.message({channel:'session-bookmarks-quick',action:'quick-add',url:other},sender,r=>resolve(structuredClone(r))),true));
 assert.deepEqual(result,{ok:true,bookmarked:true});
 assert.equal(w.values.sessionBookmarks.bookmarks[0].url,require('../model.js').normalizeURL(other).url);
 assert.equal(w.values.sessionBookmarks.bookmarks[0].title,'Fresh SPA title');
 assert.equal(w.writes.length,1);
});
test('071 quick add revalidates navigation immediately before saving', async()=>{
 const w=worker(),sender=contentSender();let reads=0;
 w.chrome.tabs.get=async()=>({...sender.tab,url:++reads>=3?other:chat});
 const result=await new Promise(resolve=>assert.equal(w.listeners.message({channel:'session-bookmarks-quick',action:'quick-add',url:chat},sender,r=>resolve(structuredClone(r))),true));
 assert.equal(result.ok,false);assert.equal(result.code,'QUICK_ROUTE_CHANGED');
 assert.equal(w.writes.length,0);assert.equal(w.values.sessionBookmarks,undefined);
});
test('071 failed quick save preserves actual error reason and original library', async()=>{
 const w=worker(categorized()),before=structuredClone(w.values);
 w.chrome.storage.local.set=async()=>{throw Error('fixture storage refused');};
 const result=await quick(w,'quick-add');
 assert.equal(result.ok,false);assert.equal(result.code,'QUICK_STORAGE_FAILED');assert.equal(result.error,'fixture storage refused');
 assert.deepEqual(w.values,before);
});

test('unified unbookmarked observation has no recovery side effects',async()=>{
 const w=worker();let changed=0,canceled=0;
 w.evaluate('closedWatch.sourceChanged=async()=>{globalThis.manualChanged=(globalThis.manualChanged||0)+1;};closedWatch.cancelSource=async()=>{globalThis.manualCanceled=(globalThis.manualCanceled||0)+1;};');
 const sender={id:w.chrome.runtime.id,frameId:0,tab:{id:1,url:chat},url:chat};
 await new Promise(resolve=>w.listeners.message({channel:'session-bookmarks-reply',action:'reply-observe',id:require('../model.js').normalizeURL(chat).id,observation:{author:'assistant',phase:'complete',messageId:'a',userMessageId:'u',userMessageIds:['u'],observedAt:Date.now(),baseRevision:0}},sender,resolve));
 assert.equal(w.evaluate('globalThis.manualChanged||0'),0);assert.equal(w.evaluate('globalThis.manualCanceled||0'),0);
});

for(const stale of ['https://chatgpt.com/',other])test('028 SPA reply and receiver notice use live route despite stale sender '+stale,async()=>{
 const M=require('../model.js'),state=M.addBookmark(M.emptyState(),{url:chat,title:'Current'}),w=worker(state),sender={...contentSender(),url:stale,tab:{...contentSender().tab,url:stale}};const id=M.normalizeURL(chat).id;
 const request=(channel,action,extra={})=>new Promise(resolve=>{const accepted=w.listeners.message({channel,action,id,...extra},sender,resolve);if(!accepted)resolve({accepted:false});});
 assert.equal((await request('session-bookmarks-reply','reply-check')).ok,true);
 w.evaluate('globalThis.notices=[];receivers.changed=async id=>notices.push(id);');assert.equal((await request('session-bookmarks-receiver','changed')).ok,true);assert.deepEqual(Array.from(w.evaluate('notices')),[1]);
 assert.equal((await request('session-bookmarks-reply','reply-observe',{observation:{author:'assistant',phase:'complete',messageId:'new-a',userMessageId:null,userMessageIds:[],baseRevision:0,observedAt:Date.now()}})).accepted,true);
});

test('browser document identity rejects same-URL replaced and identity-less writers without side effects',async()=>{
 const M=require('../model.js'),state=M.addBookmark(M.emptyState(),{url:chat,title:'Current'}),w=worker(state),sender=contentSender();
 w.evaluate('closedWatch.sourceChanged=async()=>{globalThis.sourceEffects=(globalThis.sourceEffects||0)+1;};');
 const message={channel:'session-bookmarks-reply',action:'reply-observe',id:M.normalizeURL(chat).id,observation:{author:'assistant',phase:'complete',messageId:'a',userMessageId:'u',userMessageIds:['u'],baseRevision:0,observedAt:Date.now()}};
 w.liveTabs.get(1).documentId='replacement';
 for(const from of [sender,{...sender,documentId:undefined}]){
  const r=await new Promise(resolve=>w.listeners.message(message,from,resolve));assert.equal(r.ok,false);
 }
 assert.equal(w.values.sessionBookmarks.bookmarks[0].replyState,undefined);assert.equal(w.evaluate('globalThis.sourceEffects||0'),0);
});

test('final asynchronous source authorization cannot outlive its captured epoch',async()=>{
 const M=require('../model.js'),state=M.addBookmark(M.emptyState(),{url:chat,title:'Current'}),w=worker(state);
 w.evaluate('globalThis.authCalls=0;closedWatch.authorizeObservation=async()=>{if(++globalThis.authCalls===4)invalidateReplySource(1);};');
 const result=await new Promise(resolve=>w.listeners.message({channel:'session-bookmarks-reply',action:'reply-observe',id:M.normalizeURL(chat).id,observation:{author:'assistant',phase:'complete',messageId:'a',userMessageId:'u',userMessageIds:['u'],observedAt:Date.now(),baseRevision:0}},contentSender(),resolve));
 assert.equal(w.evaluate('globalThis.authCalls'),4);assert.equal(result.ok,false);assert.equal(w.values.sessionBookmarks.bookmarks[0].replyState,undefined);
});
